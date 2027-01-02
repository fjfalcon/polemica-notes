import { isSearchPath } from "@shared/routes";
import { DIRECT_HANDOFF_TTL_MS, previousGameId } from "../search-handoff";
import type { ResumeClient } from "./resume-search";

export interface SearchPanel extends ResumeClient {
  gameType?: string;
  socketInitialized?: boolean;
  socketConnectionRefused?: boolean;
  showQuitAskModal?: boolean;
  isQuitingFromGame?: boolean;
  leavingPage?: boolean;
  acceptingPhase?: { processing?: boolean };
  searchState?: { group?: { ready?: boolean } } | null;
  user?: { id?: number };
  $parent?: { $refs?: { gameSearchLobbyRef?: {
    inLobby?: boolean;
    tab?: string;
    lobbyListAbortController?: unknown;
    lobbyList?: Array<{ gameId: number; players: Array<{ id: number }> }>;
  } } };
  storeChangeUserInGame?(id: null): void;
  $watch?(read: () => string, changed: () => void): () => void;
}

type PanelEvent = "stale-room-cleared" | "group-pending" | "group-ready";

/** fetchLobbyList может записать несколько номеров за один проход. Vue
 * уведомит нас только о последнем. При любом другом столе сохраняем выбор сайта.
 * В свежем списке игрок может уже отсутствовать — это и есть зависшая отметка. */
function noOtherGame(panel: SearchPanel, id: number | undefined): boolean {
  const lobby = panel.$parent?.$refs?.gameSearchLobbyRef;
  const user = panel.user?.id;
  return typeof user === "number" && Number.isSafeInteger(user) && user > 0 &&
    !lobby?.inLobby && Array.isArray(lobby?.lobbyList) &&
    lobby.lobbyList.every(game => (id !== undefined && game.gameId === id) ||
      (Array.isArray(game.players) && !game.players.some(player => player.id === user)));
}

/** После отказа in_game сайт ставит true. Перепроверить страницу можно
 * только до начала поиска. Сам флаг и соединение здесь не меняем. */
export function idleAfterInGame(panel: SearchPanel, oldId: unknown): boolean {
  const id = previousGameId(oldId);
  const lobby = panel.$parent?.$refs?.gameSearchLobbyRef;
  // [] — также начальное состояние, состояние при смене вкладки и при
  // неудачной загрузке. Список трансляций не подтверждает отсутствие игры.
  return lobby?.tab === "lobby" && lobby.lobbyListAbortController === null &&
    !!lobby.lobbyList?.length && panel.gameType === "league" && panel.socket?.connected === true &&
    panel.sessionAccepted === true && panel.socketInitialized === true &&
    !panel.socketConnectionRefused && !panel.leavingPage && !panel.showQuitAskModal &&
    !panel.isQuitingFromGame && !panel.acceptingPhase?.processing && !panel.searchState?.group &&
    panel.isSearching === false && panel.isIniSearch === false && panel.isFoundGame === false &&
    (panel.userInGame === true || (id !== undefined && panel.userInGame === id)) &&
    noOtherGame(panel, id);
}

/**
 * На /game-search список столов и сокет приходят независимо. fetchLobbyList
 * ставит userInGame по /api/games, но пустой следующий список его не снимает.
 * Числовой ID старого стола закрывает даже searchState.group в шаблоне сайта.
 * Исправляем только локальную отметку, оставляя приём штатной кнопке.
 */
export function watchSearchPanel(
  panel: SearchPanel, signalAt: number, oldId: unknown, report: (event: PanelEvent) => void,
): (() => void) | undefined {
  const id = previousGameId(oldId);
  const socket = panel.socket;
  const deadline = signalAt + DIRECT_HANDOFF_TTL_MS;
  if (!id || !socket || !Number.isSafeInteger(signalAt) || signalAt > Date.now() ||
      deadline <= Date.now() || typeof panel.$watch !== "function" ||
      typeof panel.storeChangeUserInGame !== "function") return;

  let stopped = false;
  let unwatch: (() => void) | undefined;
  let lastGroup: boolean | undefined;
  let repairs = 0;
  const timer = setTimeout(stop, deadline - Date.now());
  function stop(): void {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    unwatch?.();
  }
  function state(): string {
    if (panel.socket !== socket || socket?.connected !== true || panel.sessionAccepted !== true ||
        panel.socketInitialized !== true ||
        panel.gameType !== "league" || panel.isSearching !== true || panel.isFoundGame !== false ||
        panel.isIniSearch || panel.socketConnectionRefused) return "end";
    // true — самостоятельный ответ in_game. Другой номер может быть уже новой игрой.
    const game = panel.userInGame;
    if (game != null && game !== id) return "end";
    if (panel.showQuitAskModal || panel.isQuitingFromGame) return "manual";
    if (game === id) return "stale";
    const ready = panel.searchState?.group?.ready;
    return ready === true ? "ready" : ready === false ? "pending" : "search";
  }
  const sync = (): void => {
    if (stopped) return;
    try {
      if (!isSearchPath(location.pathname) || Date.now() >= deadline || Date.now() < signalAt) return stop();
      const current = state();
      if (current === "end") return stop();
      if (current === "manual") return;
      if (current === "stale") {
        // Список обновляется каждые 4 с. Ограничиваем и число исправлений,
        // даже если контракт сайта изменится и он начнёт возвращать ID сразу.
        if (repairs >= 12 || !noOtherGame(panel, id)) return stop();
        panel.storeChangeUserInGame!(null);
        if (panel.userInGame != null) return stop();
        if (++repairs === 1) report("stale-room-cleared");
      }
      const ready = panel.searchState?.group?.ready;
      if (typeof ready === "boolean" && ready !== lastGroup) report(ready ? "group-ready" : "group-pending");
      lastGroup = ready;
    } catch { stop(); }
  };
  try {
    unwatch = panel.$watch(state, sync);
    sync();
  } catch { stop(); }
  return stop;
}
