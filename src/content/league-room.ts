import { onDomChangeImmediate } from "@core/dom";
import { fetchActiveGames, ACTIVE_GAMES_TTL_MS } from "@core/polemica-api";
import { SITE } from "@core/selectors";
import { gameRouteKey, isGameRoomPath } from "@shared/routes";

// Режим принадлежит конкретному gameId. В POST-переходе в /game поля URL
// может не быть; GameInfoBlock печатает «#» + $store.state.gameId.
function currentId(header: Element | null): string | null {
  if (!isGameRoomPath(location.pathname)) return null;
  const query = new URLSearchParams(location.search).get("game_id");
  const path = /^\/game\/(\d+)\/?$/.exec(location.pathname)?.[1];
  const label = header?.textContent?.trim().match(/^#\s*([1-9]\d*)$/)?.[1];
  // Номер из URL может ещё принадлежать предыдущей комнате. Сам сайт
  // рендерит GameInfoBlock рядом с плитками и в мобильной раскладке.
  if (!label || (query !== null && query !== label) || (path && path !== label)) return null;
  return label;
}

let room: string | null = null;
let allowed = false;
let revision = 0;
let header: Element | null = null;
let previousRoom: { header: Element; id: string; route: string } | null = null;
let lastHref = "";
let route = "";
let nextRead = 0;
let offDom: (() => void) | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let routeFrame: number | null = null;
// Старые Firefox не посылают currententrychange на history.replaceState.
const navigation = (globalThis.window as (Window & { navigation?: EventTarget }) | undefined)?.navigation;
const listeners = new Set<() => void>();

/** У обработчиков кликов и сетевых ответов тоже проверяем живой номер. */
export function isLeagueRoom(): boolean {
  return allowed && lastHref === location.href && header?.isConnected === true && room === currentId(header);
}

function watchAddressBeforePaint() {
  routeFrame = null;
  if (lastHref !== location.href) check();
  if (allowed && !navigation) routeFrame = requestAnimationFrame(watchAddressBeforePaint);
}

function publish(next: boolean) {
  if (next === allowed) return;
  allowed = next;
  if (!navigation && next && routeFrame === null) routeFrame = requestAnimationFrame(watchAddressBeforePaint);
  if (!next && routeFrame !== null) {
    cancelAnimationFrame(routeFrame);
    routeFrame = null;
  }
  for (const fn of listeners) fn();
}

function check() {
  if (lastHref !== location.href) {
    const nextRoute = `${gameRouteKey(location)}|${new URLSearchParams(location.search).get("key") ?? ""}`;
    if (route !== nextRoute && header && room) previousRoom = { header, id: room, route };
    if (previousRoom?.route === nextRoute) previousRoom = null; // «Назад» до смены шапки
    route = nextRoute;
  }
  lastHref = location.href;
  if (previousRoom && !previousRoom.header.isConnected) previousRoom = null;
  header = isGameRoomPath(location.pathname) ? document.querySelector(SITE.gameIdBlock) : null;
  let id = currentId(header);
  // SPA ещё показывает старую шапку после перехода по приглашению (/game?key=…).
  if (previousRoom && previousRoom.header === header && previousRoom.id === id) id = null;
  else if (id) previousRoom = null;
  if (room !== id) {
    room = id;
    revision++;
    nextRead = 0;
    publish(false);
  }
  if (!id || Date.now() < nextRead) return;
  const gen = revision;
  nextRead = Infinity;
  void fetchActiveGames().then(games => {
    if (gen !== revision || !header?.isConnected || currentId(header) !== id) return;
    const matches = games.filter(g => g && typeof g === "object" && "gameId" in g &&
      Number.isSafeInteger(g.gameId) && g.gameId === Number(id));
    const game = matches[0];
    publish(matches.length === 1 && !!game && typeof game === "object" && "gameMode" in game && game.gameMode === "league");
  }).catch(() => {
    if (gen === revision) publish(false);
  }).finally(() => {
    if (gen === revision) nextRead = Date.now() + ACTIVE_GAMES_TTL_MS;
  });
}

export function watchLeagueRoom(fn: () => void): () => void {
  listeners.add(fn);
  if (!offDom) {
    // На смене комнаты старые окна снимаются ещё до отрисовки. Шумные
    // class/style индикаторов звука номер комнаты не меняют.
    offDom = onDomChangeImmediate(muts => {
      // Не пересканируем документ на мигания индикаторов/тик таймера.
      // Ещё не смонтированную шапку подберёт секундная страховка.
      if (header && (!header.isConnected || lastHref !== location.href ||
        muts.some(m => header!.contains(m.target)))) check();
    });
    navigation?.addEventListener("currententrychange", check);
    window.addEventListener("popstate", check);
    window.addEventListener("pageshow", check);
    timer = setInterval(check, 1000); // тихий DOM, SPA, повтор после ошибки списка
    check();
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size) return;
    offDom?.();
    offDom = null;
    navigation?.removeEventListener("currententrychange", check);
    window.removeEventListener("popstate", check);
    window.removeEventListener("pageshow", check);
    if (routeFrame !== null) cancelAnimationFrame(routeFrame);
    routeFrame = null;
    if (timer !== null) clearInterval(timer);
    timer = null;
    revision++;
    room = null;
    header = null;
    previousRoom = null;
    route = "";
    lastHref = "";
    allowed = false;
    nextRead = 0;
  };
}
