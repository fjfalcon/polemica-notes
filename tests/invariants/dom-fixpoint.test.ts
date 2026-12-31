// @vitest-environment jsdom
/**
 * Исполняемый страж инварианта §4: «запись в DOM из подписчика onDomChange —
 * только идемпотентная» (решение владельца 26.08.2026).
 *
 * До этого файла инвариант был доктриной: блокер профильных карточек
 * (вечный цикл «вставка → самоудаление → мутация → вставка») прошёл мимо
 * ручных тестов, потому что они НЕ доигрывали мутацию, порождённую
 * самим обработчиком. Здесь конвейер настоящий: НЕмокнутый @core/dom с
 * живым MutationObserver — всё, что фича пишет в DOM, возвращается ей же
 * мутацией, как в бою.
 *
 * Механика: вкладка «скрыта» (document.hidden=true) — планирование в
 * @core/dom идёт чистыми setTimeout, и фейковые таймеры прокручивают
 * конвейер детерминированно. Фикспоинт = четыре тихих раунда подряд
 * (раунд ≈ 600 мс: больше и дросселя 250, и hidden-таймера 500).
 *
 * Канарейка в конце — страж самого стража: нарочно неидемпотентный
 * подписчик ОБЯЗАН детектироваться. Если харнес «зеленеет» на канарейке,
 * он сломан сам.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { firstNightMatch } from "../helpers/first-night-match";
import { sendRuntime } from "@core/messaging";
import { browser } from "@core/env";
import { postgameSearchFeature } from "@content/features/postgame-search";

vi.mock("@core/env", () => ({
  browser: {
    storage: {
      local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
      sync: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    runtime: { id: "test", getURL: (file: string) => `https://extension.invalid/${file}` },
  },
}));
vi.mock("@core/log", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@core/messaging", () => ({
  onMessage: vi.fn(() => () => undefined),
  sendRuntime: vi.fn(async () => ({ success: true })),
}));
vi.mock("@core/toast", () => ({ showToast: vi.fn(), clearToasts: vi.fn() }));
vi.mock("@core/own-user", () => ({ getOwnUserId: vi.fn(async () => 13509) }));
vi.mock("@core/crossover", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@core/crossover")>();
  return {
    ...orig,
    releaseOwnHistory: vi.fn(),
    getOwnHistory: vi.fn(async () => ({
      rows: [{ id: 10, role: "civilian", win: true, mmrAfter: 100, mmrDiff: 5 }],
      truncated: false,
    })),
    fetchFirstPage: vi.fn(async () => ({
      rows: [
        { id: 10, role: "mafia", win: false, mmrAfter: 90, mmrDiff: -5 },
        { id: 11, role: "civilian", win: true, mmrAfter: 95, mmrDiff: 5 },
      ],
      total: 2,
    })),
    completeHistory: vi.fn(async (_id: unknown, first: { rows: unknown[] }) => ({
      rows: first.rows,
      truncated: false,
    })),
  };
});

// Сеть «Сводки стола»: харнес не имеет права ходить на живой сайт.
vi.mock("@core/polemica-api", async (importOriginal) => {
  // Настоящие — ТОЛЬКО чистые помощники адресов аватара, поимённо: подмешанный
  // целиком модуль сделал бы настоящим любой будущий сетевой экспорт.
  const { avatarFileFromSrc, userAvatarUrl } = await importOriginal<typeof import("@core/polemica-api")>();
  return {
    avatarFileFromSrc,
    userAvatarUrl,
    fetchProfileCard: vi.fn(async (id: string) =>
      id === "11" ? { id: "11", username: "Альфа", avatar: "11/avatar.webp" } : null,
    ),
    ACTIVE_GAMES_TTL_MS: 15_000,
    fetchActiveGames: vi.fn(async () => [
      { gameId: 123, gameMode: "league", players: [{ username: "Альфа", id: 11, mmr: 2500 }, { username: "Бета", id: 22, mmr: 1900 }] },
    ]),
    findRatingPlayer: vi.fn(async () => undefined),
    fetchRatingList: vi.fn(async () => Array.from({ length: 11 }, (_, i) => ({
      user_id: i + 1, primeMember: i < 8 ? 1 : 0,
    }))),
    fetchRoleBreakdown: vi.fn(async () => ({
      civilian: { games_count: 30, wins_count: 18 },
      mafia: { games_count: 12, wins_count: 6 },
    })),
  };
});

// ВАЖНО: @core/dom НЕ мокается — конвейер настоящий.
import { domObserver, onDomChange, paintNickEl } from "@core/dom";
import { setNickAlias, watchAliasText } from "@content/features/player-notes/nick-alias";
import { syncCollapseState } from "@content/features/player-notes/collapse-toggle";
import { log } from "@core/log";
import { getOwnUserId } from "@core/own-user";
import { fetchActiveGames, fetchRoleBreakdown } from "@core/polemica-api";
import { lobbyPlayerSearchFeature, syncLobbyPlayerSearch } from "@content/features/lobby-player-search";
import { profileCrossoverFeature, syncProfileCrossoverRoute } from "@content/features/profile-crossover";
import { profileMmrChartFeature, syncProfileMmrRoute } from "@content/features/profile-mmr-chart";
import { classifyRoster, profileGameBadgesFeature } from "@content/features/profile-game-badges";
import { readRatedRows } from "@content/page/profile-games-page";
import { protocolEmojiFeature, symbolId } from "@content/features/protocol-emoji";
import { paymentTypoFeature } from "@content/features/payment-typo";
import { autoReadyFeature } from "@content/features/auto-ready";
import { tableSummaryFeature } from "@content/panels/table-summary-panel";
import { micSyncFeature } from "@content/features/mic-sync";
import { profilePhotoFeature } from "@content/features/profile-photo";
import { searchAvatarsFeature } from "@content/features/search-avatars";
import { searchCardAvatarFeature } from "@content/features/search-card-avatar";
import { hideRatingFeature } from "@content/features/hide-rating";
import { playerActionKeysFeature } from "@content/features/player-action-keys";
import { tiltButtonFeature } from "@content/features/tilt-button";
import { queueCountsRefreshFeature } from "@content/features/queue-counts-refresh";
import { roomQueueCountsFeature } from "@content/features/room-queue-counts";
import { matchStatsFeature } from "@content/features/match-stats";
import { BriefingFirstKilled } from "@content/features/player-notes/briefing-first-killed";
import type { FeatureContext } from "@core/feature";
import match673463 from "../fixtures/match_673463.json";

const ROUND_MS = 600;
const MAX_ROUNDS = 60;
const QUIET_ROUNDS = 4;

/**
 * Крутит конвейер до фикспоинта. Возвращает {settled, rounds} — ассерты
 * снаружи, чтобы канарейка могла утверждать ОБРАТНОЕ.
 */
async function driveToFixpoint(): Promise<{ settled: boolean; rounds: number }> {
  let seen = 0;
  const counter = new MutationObserver((m) => {
    seen += m.length;
  });
  counter.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
  });
  try {
    let quiet = 0;
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const before = seen;
      await vi.advanceTimersByTimeAsync(ROUND_MS);
      await Promise.resolve(); // микротаски MutationObserver
      if (seen === before) {
        quiet++;
        if (quiet >= QUIET_ROUNDS) return { settled: true, rounds: round };
      } else {
        quiet = 0;
      }
    }
    return { settled: false, rounds: MAX_ROUNDS };
  } finally {
    counter.disconnect();
  }
}

function mountProfileDom(): void {
  document.body.innerHTML =
    '<div class="profile__right">' +
    '<div class="profile__right-info"></div>' +
    '<div class="profile__right-tabs"></div>' +
    "</div>";
}

beforeEach(() => {
  vi.useFakeTimers();
  // Скрытая вкладка: @core/dom планирует чистыми setTimeout — конвейер
  // полностью под фейковыми таймерами.
  Object.defineProperty(document, "hidden", { value: true, configurable: true });
  document.body.innerHTML = "";
  (getOwnUserId as ReturnType<typeof vi.fn>).mockResolvedValue(13509);
});

afterEach(() => {
  postgameSearchFeature.disable();
  profileCrossoverFeature.disable();
  profileMmrChartFeature.disable();
  profileGameBadgesFeature.disable();
  protocolEmojiFeature.disable();
  paymentTypoFeature.disable();
  autoReadyFeature.disable();
  tableSummaryFeature.disable();
  micSyncFeature.disable();
  profilePhotoFeature.disable();
  searchAvatarsFeature.disable();
  searchCardAvatarFeature.disable();
  hideRatingFeature.disable();
  playerActionKeysFeature.disable();
  tiltButtonFeature.disable();
  lobbyPlayerSearchFeature.disable();
  queueCountsRefreshFeature.disable();
  roomQueueCountsFeature.disable();
  matchStatsFeature.disable();
  syncProfileCrossoverRoute(null);
  syncProfileMmrRoute(null);
  vi.useRealTimers();
});

test("сенсорная плитка: переключение между меню и рядом кнопок сходится", async () => {
  const group = document.createElement("div");
  group.append(document.createElement("button"));
  document.body.append(group);
  let touch = true;
  vi.stubGlobal("matchMedia", () => ({ matches: touch }));
  const paint = () => syncCollapseState(group, {
    isCollapsed: () => false, onToggle: vi.fn(), themeButton: vi.fn(), openMenu: vi.fn(),
  });
  const off = onDomChange(paint);
  try {
    paint();
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(group.querySelector("[data-pn-touch]")).not.toBeNull();
    touch = false;
    paint();
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(group.dataset.pnCollapsed).toBe("false");
  } finally {
    off();
    vi.unstubAllGlobals();
  }
});

test("Градиент: эмодзи и свой ник не зацикливают наблюдатель и не меняют ключ заметки", async () => {
  const el = document.createElement("span");
  el.className = "info__name";
  document.body.append(el);
  const original = document.createTextNode("Игрок 23 👩🏾‍💻");
  el.append(original);
  let alias = "Свой 🖐️";
  const paint = () => {
    const nick = el.textContent!;
    paintNickEl(el, "linear-gradient(red, blue)", nick);
    setNickAlias(el, alias, nick, "replace");
  };
  const visible = () => Array.from(el.querySelectorAll<HTMLElement>("[data-pn-part]"), n => n.dataset.pnPart).join("");
  const off = onDomChange(paint);
  const offText = watchAliasText();
  try {
    paint();
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(visible()).toBe(alias);
    expect(el.textContent).toBe(original.data);
    expect(el.contains(original)).toBe(true);
    el.textContent = "Новичок 🔥";
    await Promise.resolve();
    expect(el.hasAttribute("data-pn-alias")).toBe(false);
    expect(el.title).toBe("");
    expect(visible()).toBe("Новичок 🔥");
    el.replaceChildren(original);
    paint();
    alias = ""; // начало эфира
    paint();
    expect(visible()).toBe(original.data);
    expect(el.outerHTML).not.toContain("Свой");
    expect((await driveToFixpoint()).settled).toBe(true);
    original.data = "Другой 😃";
    await Promise.resolve();
    expect(visible()).toBe(original.data);
    expect((await driveToFixpoint()).settled).toBe(true);
    el.textContent = original.data; // Vue заменил узел, цвет и владелец прежние
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(visible()).toBe(original.data);
  } finally {
    off();
    offText();
  }
});

test("Экран оплаты: исправляется только подпись над «Тариф активирован» и «Играть»", async () => {
  window.history.replaceState(null, "", "/");
  const typo = "Оплатьа прошла успешно";
  const title = "<h1>Тариф активирован</h1>";
  const play = "<button>Играть</button>";
  const others = `<p>${typo}</p><p>Ошибка оплаты</p>
    <div contenteditable><p>${typo}</p>${title}${play}</div>
    <div><textarea>${typo}</textarea>${title}${play}</div>
    <p>Цитата: <em>${typo}</em><br>Тариф активирован</p>
    <div><p>Цитата: ${typo}</p>${title}${play}</div>`;
  document.body.innerHTML = `<aside>${others}</aside><main><p><span> ${typo}\n</span></p>${title}</main>`;
  const aside = document.querySelector("aside")!;
  const before = aside.innerHTML;
  const main = document.querySelector("main")!;
  const message = main.querySelector("span")!.firstChild!;
  paymentTypoFeature.enable({} as FeatureContext);
  expect(message.textContent).toBe(` ${typo}\n`);
  main.insertAdjacentHTML("beforeend", play);
  expect((await driveToFixpoint()).settled).toBe(true);
  expect(message.textContent).toBe(" Оплата прошла успешно\n");
  expect(aside.innerHTML).toBe(before);
  paymentTypoFeature.disable();
  expect(message.textContent).toBe(` ${typo}\n`);

  paymentTypoFeature.enable({} as FeatureContext);
  expect(message.textContent).toBe(" Оплата прошла успешно\n");
  message.textContent = "Платёж отменён";
  paymentTypoFeature.disable();
  expect(message.textContent).toBe("Платёж отменён");
});

test("Полоса очередей зрителя: выбор режима и шага не перерисовывает себя", async () => {
  window.history.replaceState(null, "", "/game?role=viewer");
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ queues: { polite: { players: 8 } } }) }));
  vi.stubGlobal("fetch", fetcher);
  try {
    postgameSearchFeature.enable({ settings: { postgame_requeue_enabled: true, postgame_mode: "polite",
      postgame_auto_at_nine: true, postgame_refresh_seconds: 1 } } as FeatureContext);
    expect((await driveToFixpoint()).settled).toBe(true);
    const root = document.getElementById("pn-postgame-queues")!;
    expect(root.querySelector("select")?.value).toBe("1");
    expect(root.querySelectorAll("input:checked")).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledTimes(1); // В фоне нет периодического опроса.
  } finally { vi.unstubAllGlobals(); }
});

test("Поиск по нику: весь состав, включая выбывших; два соседних поля в строке лобби", async () => {
  window.history.replaceState(null, "", "/");
  document.body.innerHTML = '<div class="p-main__hero"></div>';
  lobbyPlayerSearchFeature.enable({ settings: { lobby_player_history_enabled: true } } as FeatureContext);
  expect((await driveToFixpoint()).settled).toBe(true);
  expect(document.querySelector(".pn-lobby-player-search")).toBeNull();
  window.history.replaceState(null, "", "/game-search");
  document.body.innerHTML = '<div><div class="p-play__lobby-table"></div></div>';
  expect((await driveToFixpoint()).settled).toBe(true);
  const search = document.querySelector<HTMLFormElement>(".pn-lobby-player-search")!;
  const input = search.querySelector("input")!;
  const output = search.querySelector('[role="status"]')!;
  const games = vi.mocked(fetchActiveGames);
  const type = (query: string) => {
    input.value = query;
    input.dispatchEvent(new Event("input"));
  };
  games.mockResolvedValueOnce([
    { gameId: 1, name: "Друзья", gameIsStarted: false, players: [{ username: "Альфа 2", quit: false }] },
    { gameId: 2, gameIsStarted: true, players: [{ username: "Альфа", quit: false }, { username: "Альфа 3", quit: true }] },
  ]);
  type(" аЛьФА ");
  await vi.advanceTimersByTimeAsync(0);
  expect([...output.querySelectorAll("li")].map(el => el.textContent)).toEqual([
    "Альфа — Стол №2 · идёт игра", "Альфа 2 — Стол №1 · Друзья · набор",
    "Альфа 3 — Стол №2 · идёт игра · выбыл",
  ]);
  games.mockRejectedValueOnce(new Error("offline"));
  type("Аль");
  await vi.advanceTimersByTimeAsync(0);
  expect(output.textContent).toContain("Не удалось");
  type("Нет такого");
  await vi.advanceTimersByTimeAsync(0);
  expect(output.textContent).toContain("не найден");
  let resolveGames!: (games: unknown[]) => void;
  const pending = new Promise<unknown[]>(resolve => { resolveGames = resolve; });
  games.mockReturnValueOnce(pending).mockReturnValueOnce(pending);
  type("Бета");
  document.body.innerHTML = '<div><div class="p-play__lobby-table"></div></div>';
  // Ответ пришёл после замены контейнера, но до прохода общего наблюдателя.
  resolveGames([{ gameId: 3, players: [{ username: "Бета", quit: false }] }]);
  expect((await driveToFixpoint()).settled).toBe(true);
  const mounted = document.querySelector(".p-play__lobby-table")?.previousElementSibling;
  expect(mounted?.querySelector("input")?.value).toBe("Бета");
  expect(mounted?.querySelector('[role="status"]')?.textContent).toBe("Бета — Стол №3");
  const temporary = mounted!.querySelector("input")!;
  temporary.focus();
  temporary.setSelectionRange(1, 3);
  temporary.oninput!.call(temporary, { isTrusted: true } as InputEvent);
  const bar = document.createElement("div");
  bar.className = "p-play__lobby-search";
  bar.innerHTML = '<label><input class="p-play__lobby-search-input" value="ПЛ"></label><button>Создать лобби</button>';
  mounted!.before(bar);
  expect((await driveToFixpoint()).settled).toBe(true);
  const pair = bar.querySelectorAll("input");
  expect([...pair].map(el => el.value)).toEqual(["ПЛ", "Бета"]);
  expect(bar.children[1].matches(".pn-lobby-player-search")).toBe(true);
  expect(document.activeElement).toBe(pair[1]);
  expect([pair[1].selectionStart, pair[1].selectionEnd]).toEqual([1, 3]);
  pair[1].form!.dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.advanceTimersByTimeAsync(0);
  expect(sendRuntime).toHaveBeenCalledWith({ type: "lobby_player_history", action: "remember", nick: "Бета" });
  window.history.replaceState(null, "", "/game");
  syncLobbyPlayerSearch();
  expect(bar.contains(pair[0])).toBe(true);
  expect(pair[1].isConnected).toBe(false);
});

test("Лобби: часть своего ника находит выбывшего по id, тёзка и скрытый для эфира ник не проходят", async () => {
  const store = vi.mocked(browser.storage.local.get);
  store.mockImplementation(async () => ({
    pn_notes_migrated_v1: true,
    playerNotes: { "u:11": { nick: "Прежний", alias: "Мой Друг", text: "", aliasCondemned: true } },
    pn_lobby_player_history: ["дРуГ", "Клюква"],
  }));
  try {
    window.history.replaceState(null, "", "/game-search");
    document.body.innerHTML = '<div><div class="p-play__lobby-table"></div></div>';
    const settings = { lobby_player_history_enabled: true, obs_enabled: false };
    lobbyPlayerSearchFeature.enable({ settings } as FeatureContext);
    await driveToFixpoint();
    const form = document.querySelector<HTMLFormElement>(".pn-lobby-player-search")!;
    const input = form.querySelector("input")!;
    input.value = " ДрУг ";
    const roster = [{
      gameId: 7, players: [{ id: 11, username: "Новый", quit: true }, { id: 22, username: "Прежний" }],
    }];
    vi.mocked(fetchActiveGames).mockResolvedValueOnce(roster).mockResolvedValueOnce(roster).mockResolvedValueOnce(roster);
    input.oninput!.call(input, { isTrusted: true } as InputEvent);
    form.dispatchEvent(new FocusEvent("focusout")); // До ответа API.
    await vi.advanceTimersByTimeAsync(0);
    expect(form.querySelector('[role="status"]')?.textContent).toBe("Новый — Стол №7 · выбыл");
    form.addEventListener("pn-lobby-filter", e => e.preventDefault());
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(sendRuntime).toHaveBeenCalledWith({ type: "lobby_player_history", action: "remember", nick: "Новый" });
    await vi.advanceTimersByTimeAsync(0);
    expect(form.dataset.pnAliasPlayers).toBe('["id:11"]');
    input.oninput!.call(input, { isTrusted: true } as InputEvent);
    const buttons = form.querySelectorAll<HTMLButtonElement>(".pn-lobby-recent button");
    buttons[1].onclick!.call(buttons[1], { isTrusted: true } as PointerEvent);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.mocked(sendRuntime).mock.calls.filter(([m]) => "type" in m && m.type === "lobby_player_history").slice(-2))
      .toEqual([[{ type: "lobby_player_history", action: "remember", nick: "Новый" }],
        [{ type: "lobby_player_history", action: "remember", nick: "Клюква" }]]);
    input.value = " ДрУг ";
    input.oninput!.call(input, { isTrusted: true } as InputEvent);
    // Заменили таблицу: OBS включили до повторного монтажа, пока нет подсказок.
    document.body.replaceChildren();
    syncLobbyPlayerSearch();
    lobbyPlayerSearchFeature.update!({ settings: { ...settings, obs_enabled: true } } as FeatureContext);
    document.body.innerHTML = '<div><div class="p-play__lobby-table"></div></div>';
    syncLobbyPlayerSearch();
    const mounted = document.querySelector<HTMLFormElement>(".pn-lobby-player-search")!;
    expect(mounted.querySelector("input")?.value).toBe("");
    await driveToFixpoint();
    expect(mounted.querySelector("input")?.value).toBe("");
    expect(mounted.dataset.pnAliasPlayers).toBeUndefined();
    expect(mounted.querySelector(".pn-lobby-recent")?.textContent).toBe("Клюква");
  } finally {
    store.mockImplementation(async () => ({}));
  }
});

test("БЫЛ ПУ: только текущая договорка, одна надпись; пересадка и смена фазы её снимают", async () => {
  window.history.replaceState(null, "", "/game?game_id=12");
  document.body.innerHTML = `<div class="substage current">Ночь</div><div class="substage next">Знакомство мафии</div>
    <div class="player mobile-version"><div class="player__info"><span class="info__name">А</span></div></div>
    <div class="player judge-player"><div class="player__info"><span class="info__name">А</span></div></div>`;
  const fetcher = vi.fn(async () => ({ ok: true, text: async () => `:game-data='${JSON.stringify(firstNightMatch(11, 101))}'` }));
  vi.stubGlobal("fetch", fetcher);
  const marks = new BriefingFirstKilled(nick => nick === "А" ? 101 : 102, () => true);
  const off = onDomChange(() => marks.sync());
  const stage = document.querySelector(".current")!;
  try {
    marks.sync();
    expect(fetcher).not.toHaveBeenCalled();
    stage.textContent = "Ночь | Знакомство мафии";
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(document.querySelector(".player > .pn-briefing-pu")?.textContent).toBe("БЫЛ ПУ");
    expect(document.querySelector(".judge-player .pn-briefing-pu")).toBeNull();
    document.querySelector(".info__name")!.textContent = "Б";
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(document.querySelector(".pn-briefing-pu")).toBeNull();
    document.querySelector(".info__name")!.textContent = "А";
    await driveToFixpoint();
    stage.textContent = "Ночь | Ход мафии";
    marks.checkPhase();
    expect(document.querySelector(".pn-briefing-pu")).toBeNull();
  } finally {
    off();
    marks.clear();
  }
});

describe("§4 fixpoint: профильные карточки", () => {
  test("P и PRO стоят у своих строк; нулевой diff — рейтинг, null и лобби не запрашиваются", async () => {
    window.history.replaceState(null, "", "/profile#games");
    const games = [
      { id: 676746, type: "match", game_mode: { value: "league" }, mmr: { mmr_diff: 0 } },
      { id: 676362, type: "match", game_mode: { value: "league" }, mmr: { mmr_diff: 57 } },
      { id: 676648, type: "match", game_mode: { value: "league" }, mmr: null },
      { id: 5, type: "match", game_mode: { value: "lobby" }, mmr: { mmr_diff: 1 } },
    ];
    document.body.innerHTML = `<div class="profileGames"><table>${games.map(() =>
      '<tr class="profileGames__table-body-row"><td><div>Лига</div></td></tr>').join("")}</table></div>`;
    const root = document.querySelector(".profileGames")!;
    const rows = [...root.querySelectorAll("tr")];
    Object.assign(root, { __vue__: { columns: [{ key: "game_mode" }], readyList: games,
      _vnode: { children: rows.map((elm, i) => ({ elm, key: `profile-game-row-${games[i].id}-${i}` })) },
    } });
    const fetcher = vi.fn(async (url: string) => {
      const id = Number(url.split("/").pop());
      const players = Array.from({ length: 10 }, (_, i) => ({ id: i + (id === 676746 ? 1 : 2) }));
      return { ok: true, text: async () => `:game-data='${JSON.stringify({ id, players })}'` };
    });
    vi.stubGlobal("fetch", fetcher);
    profileGameBadgesFeature.enable({} as FeatureContext);
    const probe = document.querySelector<HTMLScriptElement>('script[src$="/profile-games-page.js"]')!;
    probe.dataset.pnRatedRows = JSON.stringify(readRatedRows(root));
    probe.dispatchEvent(new Event("load"));
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(rows.map(r => {
      const icon = r.querySelector<HTMLImageElement>("img.pn-profile-game-badge");
      return icon ? [icon.getAttribute("src"), icon.alt] : null;
    })).toEqual([
      ["/images/prime-black.svg", "Prime"], ["/images/subscription-star.svg", "Рейтинг (Pro)"], null, null,
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    profileGameBadgesFeature.disable();
    expect(document.querySelector(".pn-profile-game-badge")).toBeNull();
  });

  test("отсутствие в топ-1000 и неполный или дублированный состав не означают PRO", () => {
    const players = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }));
    const flags = new Map(players.slice(0, 7).map(p => [String(p.id), true]));
    flags.set("9", false);
    flags.set("10", false);
    expect(classifyRoster({ id: 1, players }, 1, flags)).toBeNull();
    flags.set("8", false);
    expect(classifyRoster({ id: 1, players }, 1, flags)).toBe("PRO");
    flags.set("8", true);
    flags.delete("9");
    flags.delete("10");
    expect(classifyRoster({ id: 1, players }, 1, flags)).toBe("P");
    expect(classifyRoster({ id: 1, players: players.slice(0, 9) }, 1, flags)).toBeNull();
    expect(classifyRoster({ id: 1, players: [...players.slice(0, 9), players[0]] }, 1, flags)).toBeNull();
  });
  test("чужой профиль: «Вместе с вами» рисуется и DOM затихает", async () => {
    mountProfileDom();
    window.history.replaceState(null, "", "/profile/993");
    const before = domObserver.subscriberCount();
    profileCrossoverFeature.enable({ settings: {} } as unknown as FeatureContext);
    // «Покрыт» в enrollment значит «сценарий гоняет ЖИВУЮ подписку»: импорт
    // без подписки — фикция покрытия (ревью 26.08.2026).
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    expect(document.querySelector(".pn-profile-crossover")?.textContent).toContain(
      "Совместных игр",
    );
  });

  test("СЦЕНАРИЙ БЛОКЕРА: свой профиль — карточка самоудаляется БЕЗ вечного цикла", async () => {
    // Ровно тот случай, что прошёл мимо ручных тестов: самоудаление рождает
    // мутацию, и старый apply() вставлял карточку заново — навсегда.
    mountProfileDom();
    window.history.replaceState(null, "", "/profile/13509");
    profileCrossoverFeature.enable({ settings: {} } as unknown as FeatureContext);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — вечный цикл вернулся`).toBe(true);
    expect(document.querySelector(".pn-profile-crossover")).toBeNull();
  });

  test("разлогин: обе карточки самоудаляются и затихают ВМЕСТЕ", async () => {
    (getOwnUserId as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    mountProfileDom();
    window.history.replaceState(null, "", "/profile/993");
    profileCrossoverFeature.enable({ settings: {} } as unknown as FeatureContext);
    profileMmrChartFeature.enable({ settings: {} } as unknown as FeatureContext);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов`).toBe(true);
    expect(document.querySelector(".pn-profile-crossover")).toBeNull();
    expect(document.querySelector(".pn-mmr-chart")).toBeNull();
  });

  test("свой профиль: график рисуется, кроссовер уходит — фикспоинт при обеих фичах", async () => {
    mountProfileDom();
    window.history.replaceState(null, "", "/profile/13509");
    const before = domObserver.subscriberCount();
    profileCrossoverFeature.enable({ settings: {} } as unknown as FeatureContext);
    profileMmrChartFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "обе фичи реально подписались").toBe(before + 2);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов`).toBe(true);
    expect(document.querySelector(".pn-mmr-chart")?.textContent).toContain("Путь MMR");
    expect(document.querySelector(".pn-profile-crossover")).toBeNull();
  });
});

describe("§4 fixpoint: единороги вместо сердец", () => {
  test("комната с протоколом ПУ: подмена один раз, чужие метки целы, DOM затихает", async () => {
    const SVG_NS = "http://www.w3.org/2000/svg";
    const XLINK_NS = "http://www.w3.org/1999/xlink";
    const makeUse = (href: string) => {
      const svg = document.createElementNS(SVG_NS, "svg");
      const use = document.createElementNS(SVG_NS, "use");
      use.setAttributeNS(XLINK_NS, "xlink:href", href);
      svg.appendChild(use);
      document.body.appendChild(svg);
      return use;
    };
    const heart = makeUse("/room/bundle/f59bacbc2885635c4d91.svg#guess-civ");
    const pistol = makeUse("/room/bundle/f59bacbc2885635c4d91.svg#guess-maf");
    const img = document.createElement("img");
    img.setAttribute("src", "/room/bundle/8bd3b0d043b384ffb24e.svg");
    document.body.appendChild(img);

    const before = domObserver.subscriberCount();
    void protocolEmojiFeature.enable({
      settings: { protocol_emoji_civ: "🦄", protocol_emoji_maf: "", protocol_emoji_vice: "" },
    } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    // Сама подмена пишет в DOM (href, контейнер символа) — эти мутации
    // возвращаются подписчику; фикспоинт докажет, что второй проход тих.
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    expect(heart.getAttribute("href")).toBe(`#${symbolId("civ")}`);
    expect(pistol.getAttributeNS(XLINK_NS, "href")).toContain("#guess-maf");
    expect(img.getAttribute("src")).toContain("data:image/svg+xml");
  });
});

describe("§4 fixpoint: панель ЛХ по клавишам", () => {
  test("свой лучший ход: панель рисуется один раз, DOM затихает; ЛХ кончился — панель ушла", async () => {
    window.history.replaceState(null, "", "/game/77");
    const guessTile = (seat: number) =>
      `<div class="player desktop-version"><div class="player-number player-${seat - 1}">${seat}</div>` +
      `<div class="player__actions">` +
      `<div class="player-action"><div class="player-action__content"><span>Оставить мафией</span></div></div>` +
      `<div class="player-action"><div class="player-action__content"><span>Оставить мирным</span></div></div>` +
      `</div></div>`;
    document.body.innerHTML = [1, 2, 3].map(guessTile).join("");
    const before = domObserver.subscriberCount();
    playerActionKeysFeature.enable({
      settings: { player_action_keys_enabled: true, player_action_guess: true },
    } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    expect(document.querySelectorAll("#pn-best-move-panel")).toHaveLength(1);
    // ЛХ оставлен: сайт убрал кнопки — панель уходит, и снова тишина.
    document.querySelectorAll(".player__actions").forEach((n) => n.remove());
    const r2 = await driveToFixpoint();
    expect(r2.settled).toBe(true);
    expect(document.getElementById("pn-best-move-panel")).toBeNull();
  });
});

describe("§4 fixpoint: «У меня тильт»", () => {
  test("карточка поиска: кнопка встаёт один раз за «Профилем», DOM тих", async () => {
    window.history.replaceState(null, "", "/game-search");
    document.body.innerHTML =
      '<div class="p-play__profile-main"><div class="p-play__profile-info">fj</div>' +
      '<button class="p-play__profile-btn" type="button">Профиль</button></div>';
    const before = domObserver.subscriberCount();
    tiltButtonFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    expect(document.querySelectorAll(".pn-tilt-btn")).toHaveLength(1);
  });
});

describe("§4 fixpoint: «↻ Обновить» счётчиков столов", () => {
  test("кнопка встаёт один раз за «Очередью»; старт и стоп поиска только прячут/показывают её, DOM тих", async () => {
    window.history.replaceState(null, "", "/game-search");
    const idle = '<div class="p-play-profile__wr"><button class="p-play__profile-button">Играть</button></div>';
    const searching =
      '<div class="p-play-profile__wr"><div class="p-play__profile-game p-play__profile-game--search">' +
      '<span class="p-play__profile-game-search-time">0:05</span></div></div>';
    document.body.innerHTML =
      `<div class="p-play__profile-panel">${idle}<button class="pn-queue-peek-button">Очередь</button></div>`;
    const before = domObserver.subscriberCount();
    queueCountsRefreshFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    const btn = () => document.querySelector<HTMLElement>(".pn-counts-refresh-button");
    let r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    expect(document.querySelectorAll(".pn-counts-refresh-button")).toHaveLength(1);
    expect(btn()!.previousElementSibling?.className).toBe("pn-queue-peek-button");
    expect(btn()!.style.display).toBe("");
    // Игрок нажал «Играть»: Vue подменил блок — кнопка прячется, не пересоздаётся.
    const kept = btn();
    document.querySelector(".p-play-profile__wr")!.outerHTML = searching;
    r = await driveToFixpoint();
    expect(r.settled).toBe(true);
    expect(btn()).toBe(kept);
    expect(btn()!.style.display).toBe("none");
    document.querySelector(".p-play-profile__wr")!.outerHTML = idle;
    r = await driveToFixpoint();
    expect(r.settled).toBe(true);
    expect(btn()!.style.display).toBe("");
  });
});

describe("§4 fixpoint: «А что там в очереди» в комнате", () => {
  test("кнопка встаёт в ряд контролов один раз; перерисовка ряда сайтом не рождает цикла", async () => {
    window.history.replaceState(null, "", "/game/5");
    document.body.innerHTML =
      '<div class="controls"><div class="right"><div class="button">cam</div></div></div>';
    const before = domObserver.subscriberCount();
    roomQueueCountsFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    let r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    expect(document.querySelectorAll(".pn-room-queue-btn")).toHaveLength(1);
    // Vue перерисовал ряд — кнопка возвращается один раз и DOM снова тих.
    document.querySelector(".controls")!.innerHTML = '<div class="right"><div class="button">cam</div></div>';
    r = await driveToFixpoint();
    expect(r.settled).toBe(true);
    expect(document.querySelectorAll(".pn-room-queue-btn")).toHaveLength(1);
  });
});

describe("§4 fixpoint: автонажатие «Готов»", () => {
  test("лобби с кнопкой: автоклик не рождает мутаций и DOM затихает", async () => {
    window.history.replaceState(null, "", "/game");
    document.body.innerHTML =
      '<div class="controls"><div class="button">Готов</div>' +
      '<div class="button active">Микрофон</div></div>';
    // Харнес НЕ мокает @core/dom (в этом его смысл), а jsdom не считает
    // вёрстку — честному isVisible нужна «геометрия» на самом узле.
    const readyBtn = document.querySelector<HTMLElement>(".controls .button")!;
    readyBtn.getBoundingClientRect = () => ({ width: 80, height: 32 }) as DOMRect;
    const before = domObserver.subscriberCount();
    void autoReadyFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    // Выдержка прошла; подписчика будит ПОСТОРОННЯЯ мутация (в бою лобби
    // мутирует постоянно — счётчик готовности, таймеры).
    await vi.advanceTimersByTimeAsync(1300);
    document.body.appendChild(document.createElement("i"));
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    // Клик реально ушёл (фича не просто промолчала всю выдержку).
    expect(vi.mocked(log.info).mock.calls.join(" ")).toContain("автоклик «Готов» отправлен");
  });
});

describe("§4 fixpoint: «Сводка стола»", () => {
  const summaryTile = (seat0: number, nick: string) =>
    `<div class="player desktop-version"><div class="player__botleftmenu"><div class="player__info">` +
    `<div class="player-number player-${seat0}">${seat0 + 1}</div>` +
    `<div class="info__name">${nick}</div></div></div></div>`;
  const summaryText = () => document.querySelector(".pn-table-summary-panel")?.textContent ?? "";
  const clearTable = () => {
    for (const el of Array.from(document.querySelectorAll(".player.desktop-version"))) el.remove();
  };

  test("стол из двух игроков: окно собирается, статистика приходит, DOM затихает", async () => {
    window.history.replaceState(null, "", "/game?game_id=123");
    document.body.innerHTML = `<span class="game-info-block__section game-id">#123</span>` + summaryTile(0, "Альфа") + summaryTile(1, "Бета");
    const before = domObserver.subscriberCount();
    void tableSummaryFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    // Окно и асинхронная загрузка пишут в DOM — всё в СВОЁМ контейнере;
    // фикспоинт доказывает, что подписчик не зацикливается на собственных записях.
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    const panelText = document.querySelector(".pn-table-summary-panel")?.textContent ?? "";
    expect(panelText).toContain("Альфа");
    expect(panelText).toContain("2500");
    expect(panelText, "винрейт за красных 18/30").toContain("60%");
    // Скрыть рейтинг: заголовок и ячейки MMR помечены, винрейт — нет.
    const marked = [...document.querySelectorAll(".pn-table-summary-panel [data-pn-rating]")];
    expect(marked.map((e) => e.textContent)).toContain("MMR");
    expect(marked.map((e) => e.textContent)).toContain("2500");
    expect(marked.some((e) => e.textContent?.includes("%"))).toBe(false);
    // Тот же DOM плиток при смене комнаты: старая сводка должна исчезнуть,
    // даже если состав и его подпись ещё не изменились.
    history.replaceState(null, "", "/game?game_id=124");
    document.querySelector(".game-id")!.textContent = "#124";
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(document.querySelector(".pn-table-summary-panel")).toBeNull();
  });

  test("стол опустел в комнате: окно показывает пустой стол, а не старый состав", async () => {
    window.history.replaceState(null, "", "/game?game_id=123");
    document.body.innerHTML = `<span class="game-info-block__section game-id">#123</span>` + summaryTile(0, "Альфа") + summaryTile(1, "Бета");
    void tableSummaryFeature.enable({ settings: {} } as unknown as FeatureContext);
    await driveToFixpoint();
    expect(summaryText()).toContain("Альфа");
    clearTable();
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    expect(summaryText(), "пустой стол").toContain("За столом пока никого");
    expect(summaryText(), "старый состав ушёл").not.toContain("Альфа");
  });

  test("поздний ответ статистики не возвращает строки опустевшего стола", async () => {
    const api = vi.mocked(fetchRoleBreakdown);
    const original = api.getMockImplementation();
    let release: (v: unknown) => void = () => undefined;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    api.mockImplementation(() => held as ReturnType<typeof fetchRoleBreakdown>);
    try {
      window.history.replaceState(null, "", "/game?game_id=123");
      document.body.innerHTML = `<span class="game-info-block__section game-id">#123</span>` + summaryTile(0, "Альфа") + summaryTile(1, "Бета");
      void tableSummaryFeature.enable({ settings: {} } as unknown as FeatureContext);
      await driveToFixpoint();
      expect(summaryText(), "статистика ещё грузится").toContain("…");
      clearTable();
      await driveToFixpoint();
      release({
        civilian: { games_count: 30, wins_count: 18 },
        mafia: { games_count: 12, wins_count: 6 },
      });
      const r = await driveToFixpoint();
      expect(r.settled, `DOM не затих за ${r.rounds} раундов`).toBe(true);
      expect(summaryText(), "старый состав не вернулся").not.toContain("Альфа");
      expect(summaryText(), "поздний винрейт не нарисован").not.toContain("60%");
      expect(summaryText()).toContain("За столом пока никого");
    } finally {
      if (original) api.mockImplementation(original);
    }
  });

  test("стол ещё не отрисован: окно не появляется", async () => {
    window.history.replaceState(null, "", "/game");
    void tableSummaryFeature.enable({ settings: {} } as unknown as FeatureContext);
    document.body.appendChild(document.createElement("i"));
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов`).toBe(true);
    expect(document.querySelector(".pn-table-summary-panel")).toBeNull();
  });
});

describe("§4 fixpoint: «Микрофон: OBS и игра»", () => {
  test("комната с кнопкой микрофона: плашка рисуется один раз и DOM затихает", async () => {
    window.history.replaceState(null, "", "/game");
    document.body.innerHTML =
      '<div class="controls"><div class="button preset-1 small desktop-version">' +
      '<img class="button__icon" src="/room/bundle/652f9184e845e10a12e5.svg"></div></div>';
    const before = domObserver.subscriberCount();
    void micSyncFeature.enable({
      settings: { mic_sync_enabled: true, obs_enabled: true, mic_sync_input: "Mic/Aux", mic_sync_hotkey: "" },
    } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    // sendRuntime харнеса отвечает success без данных → OBS «вкл», игра «вкл».
    expect(document.querySelector(".pn-mic-pill")?.textContent).toContain("OBS + игра");
  });
});

describe("§4 fixpoint: фото в профиле", () => {
  const mountLevelCard = (avatarSrc: string) => {
    document.body.innerHTML =
      `<img class="profileinfo__main-info-avatar" src="${avatarSrc}">` +
      '<div class="avatarlvl"><div class="avatarlvl__container">' +
      '<div class="avatarlvl__info">32 lvl</div><div class="avatarlvl__ellipse"></div>' +
      "</div></div>";
  };

  test("профиль с фото: фото встаёт один раз над уровнем и DOM затихает", async () => {
    window.history.replaceState(null, "", "/profile");
    mountLevelCard("/image/user-avatar?file_name=13509%2Favatar.webp&size=100x");
    const before = domObserver.subscriberCount();
    profilePhotoFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    // Посторонняя мутация будит подписчика повторно — вставка не повторяется.
    document.body.appendChild(document.createElement("i"));
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    const photos = document.querySelectorAll(".pn-profile-photo");
    expect(photos.length).toBe(1);
    expect(document.querySelector(".avatarlvl__container")?.firstElementChild).toBe(photos[0]);
  });

  test("профиль без фото (заглушка сайта): ничего не вставляется, DOM тих", async () => {
    window.history.replaceState(null, "", "/profile/993");
    mountLevelCard("/image/user-avatar?size=100x");
    profilePhotoFeature.enable({ settings: {} } as unknown as FeatureContext);
    document.body.appendChild(document.createElement("i"));
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов`).toBe(true);
    expect(document.querySelector(".pn-profile-photo")).toBeNull();
  });
});

describe("§4 fixpoint: аватарки в «Участниках»", () => {
  test("очередь: настоящий аватар подставлен один раз, строка без ника цела, DOM тих", async () => {
    window.history.replaceState(null, "", "/game-search");
    document.body.innerHTML =
      '<label class="p-play__profile-modes-item"><div class="p-play__participants">' +
      '<div class="participants"><div class="participants-items">' +
      '<a class="participants-item" href="/profile/11"><img class="participants-image" src="/image/user-avatar?size=100x">' +
      '<div class="participants-name"><span>Альфа</span></div></a>' +
      '<a class="participants-item" href="/profile/2"><img class="participants-image" src="/image/user-avatar?size=100x">' +
      '<div class="participants-name"><span></span></div></a>' +
      "</div></div></div></label>";
    const before = domObserver.subscriberCount();
    searchAvatarsFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    const [real, fake] = Array.from(document.querySelectorAll("img.participants-image"));
    expect(real.getAttribute("src")).toContain("file_name=11%2Favatar.webp");
    expect(fake.getAttribute("src")).toBe("/image/user-avatar?size=100x");
  });
});

describe("§4 fixpoint: картинка в карточке поиска", () => {
  test("карточка поиска: фото из шапки встаёт один раз слева от ника, DOM тих", async () => {
    window.history.replaceState(null, "", "/game-search");
    document.body.innerHTML =
      '<img class="p-header__userCont-user-avatar" src="/image/user-avatar?file_name=13509%2Favatar.webp&size=100x">' +
      '<div class="p-play__profile-content"><div class="p-play__profile-main">' +
      '<div class="p-play__profile-info"><div class="p-play__profile-name">fj</div></div>' +
      "</div></div>";
    const before = domObserver.subscriberCount();
    searchCardAvatarFeature.enable({ settings: { own_avatar_source: "site" } } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    document.body.appendChild(document.createElement("i"));
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    const nodes = document.querySelectorAll(".pn-search-avatar");
    expect(nodes.length).toBe(1);
    expect(document.querySelector(".p-play__profile-main")?.firstElementChild).toBe(nodes[0]);
  });
});

describe("§4 fixpoint: скрыть рейтинг", () => {
  test("колонка MMR истории игр и строка MMR разбора помечаются один раз, DOM тих", async () => {
    const head = ["Дата", "Тип игры", "Роль", "MMR", "Результат"]
      .map((t) => `<div class="profileGames__table-head-row-item">${t}</div>`)
      .join("");
    const bodyRow =
      '<div class="profileGames__table-body-row">' +
      Array.from({ length: 5 }, (_, i) => `<div class="profileGames__table-body-row-item">${i}</div>`).join("") +
      "</div>";
    document.body.innerHTML =
      `<div class="profileGames__table-head-row">${head}</div>` +
      `<div class="profileGames__table-body">${bodyRow}${bodyRow}</div>` +
      '<div class="game-stats-table"><div class="row"><div class="cell title">Итог</div></div>' +
      '<div class="row"><div class="cell title">MMR</div><div class="cell positive-mmr">+25</div></div></div>';
    const before = domObserver.subscriberCount();
    hideRatingFeature.enable({ settings: {} } as unknown as FeatureContext);
    expect(domObserver.subscriberCount(), "фича реально подписалась").toBe(before + 1);
    // Сайт дорисовал страницу истории — новая строка тоже получает метку.
    document.querySelector(".profileGames__table-body")?.insertAdjacentHTML("beforeend", bodyRow);
    const r = await driveToFixpoint();
    expect(r.settled, `DOM не затих за ${r.rounds} раундов — цикл подписчика`).toBe(true);
    expect(document.querySelectorAll("[data-pn-rating-site]").length).toBe(1 + 3 + 1);
  });
});

describe("§4 fixpoint: полный разбор", () => {
  test("три вида, перемонтирование таблицы сайта и выключение", async () => {
    history.replaceState(null, "", "/match/673463");
    document.body.innerHTML = '<div class="game-stats-header">Оригинал</div>';
    const mountTable = () => document.body.insertAdjacentHTML("beforeend",
      '<div class="game-stats-table"><div class="table">' +
        '<div class="row"><div class="cell title">Роль</div></div></div></div>');
    mountTable();
    const before = domObserver.subscriberCount();
    matchStatsFeature.enable({ settings: { match_stats_view: "hints" } } as FeatureContext);
    expect(domObserver.subscriberCount()).toBe(before + 1);
    document.dispatchEvent(new CustomEvent("gameDataParsed", { detail: match673463 }));
    expect((await driveToFixpoint()).settled).toBe(true);
    const first = document.querySelector(".pn-match-review")!;
    const firstView = first.shadowRoot!;
    expect(firstView.textContent).toContain("Переголосование 2");
    firstView.querySelector<HTMLButtonElement>('[data-pn-review-view="journal"]')!.click();
    firstView.querySelector<HTMLButtonElement>('[data-pn-review-day="4"]')!.click();
    const picker = firstView.querySelector("select")!;
    picker.value = "7";
    picker.dispatchEvent(new Event("change"));
    expect((await driveToFixpoint()).settled).toBe(true);
    expect(document.querySelector(".pn-match-review")).toBe(first);
    document.querySelector(".game-stats-table")!.remove();
    mountTable();
    expect((await driveToFixpoint()).settled).toBe(true);
    const panes = document.querySelectorAll(".pn-match-review");
    expect(panes).toHaveLength(1);
    expect(panes[0]).not.toBe(first);
    expect(panes[0].shadowRoot?.querySelector('[aria-pressed="true"]')?.textContent).toContain("Журнал");
    expect(panes[0].shadowRoot?.querySelector(".pn-mr-day-summary")?.textContent).toContain("День 4");
    expect(panes[0].shadowRoot?.querySelector("select")?.value).toBe("7");
    matchStatsFeature.disable();
    expect(document.querySelector(".pn-match-review")).toBeNull();
    expect(document.querySelector(".game-stats-header")?.textContent).toBe("Оригинал");
    expect(document.querySelector("[data-pn-review-replaced]")).toBeNull();
    expect(domObserver.subscriberCount()).toBe(before);
    sessionStorage.clear();
  });
});

describe("рантайм-сторож шторма (живой лог, не только тесты)", () => {
  test("минута безостановочных проходов вне комнаты — одна warn-строка", async () => {
    window.history.replaceState(null, "", "/profile/1");
    // Управляемые часы для performance.now: реальное время в фейк-таймерах
    // не течёт, а сторожу нужно «прожить» минуту.
    let clock = 0;
    const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const off = onDomChange(() => {
      document.body.appendChild(document.createElement("div")); // шторм
    });
    try {
      document.body.appendChild(document.createElement("span"));
      for (let i = 0; i < 130; i++) {
        clock += 600;
        await vi.advanceTimersByTimeAsync(600);
        await Promise.resolve();
      }
      const warns = (log.warn as ReturnType<typeof vi.fn>).mock.calls
        .map((c) => c.join(" "))
        .filter((line) => line.includes("не затихает"));
      expect(warns.length, "предупреждение о шторме — ровно одно (латч)").toBe(1);
    } finally {
      off();
      perfSpy.mockRestore();
    }
  });

  test("в игровой комнате шторм легитимен — сторож молчит", async () => {
    window.history.replaceState(null, "", "/game/123");
    let clock = 0;
    const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const off = onDomChange(() => {
      document.body.appendChild(document.createElement("div"));
    });
    try {
      document.body.appendChild(document.createElement("span"));
      for (let i = 0; i < 130; i++) {
        clock += 600;
        await vi.advanceTimersByTimeAsync(600);
        await Promise.resolve();
      }
      const warns = (log.warn as ReturnType<typeof vi.fn>).mock.calls
        .map((c) => c.join(" "))
        .filter((line) => line.includes("не затихает"));
      expect(warns).toHaveLength(0);
    } finally {
      off();
      perfSpy.mockRestore();
    }
  });
});

describe("канарейка: харнес обязан УМЕТЬ падать", () => {
  test("нарочно неидемпотентный подписчик детектируется как нефикспоинт", async () => {
    // Тот же класс, что блокер: каждая пачка мутаций — новая запись в DOM.
    const off = onDomChange(() => {
      document.body.appendChild(document.createElement("div"));
    });
    try {
      document.body.appendChild(document.createElement("span")); // затравка
      const r = await driveToFixpoint();
      expect(r.settled, "харнес «озеленил» вечный цикл — страж сломан").toBe(false);
    } finally {
      off();
    }
  });
});
