// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://polemicagame.com/game" }
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { firstNightMatch } from "../helpers/first-night-match";

/**
 * Проводка дросселя PERF-1 в подписчике player-notes (ревью 07.08.2026:
 * мутанты W1 «дроссель снят» и W8 «мутации не запускают проход» проходили
 * всю сюиту — чистые функции сторожились, вызов был на честном слове).
 * Наблюдаемое — счётчик document.querySelectorAll: полный проход всегда
 * делает QSA, отфильтрованный батч — ни одного.
 */
const seam = vi.hoisted(() => ({
  subs: [] as Array<(muts: MutationRecord[]) => void>,
  /** Ворота на «узнать свой id»: тест держит их, чтобы поймать окно гонки. */
  ownIdGate: null as Promise<void> | null,
  league: true,
  modeChanged: null as (() => void) | null,
}));

vi.mock("@content/league-room", () => ({
  isLeagueRoom: () => seam.league,
  watchLeagueRoom: (fn: () => void) => {
    seam.modeChanged = fn;
    return () => { seam.modeChanged = null; };
  },
}));

// Свой id — через шов, а не через модуль own-user: у того есть кэш на уровне
// модуля, общий для всех тестов файла, и «медленный резолв» в нём не
// воспроизвести (из-за этого первая версия теста ничего не сторожила).
vi.mock("@core/own-user", () => ({
  OWN_ID_KEY: "pn_own_user_id",
  getOwnUserId: async () => {
    if (seam.ownIdGate) await seam.ownIdGate;
    return 7;
  },
  ownNameFromTable: () =>
    document.querySelector(".player.my-player .info__name")?.textContent?.trim() || null,
  rememberOwnUserId: async () => {},
}));

vi.mock("@core/dom", () => ({ onDomChangeImmediate: vi.fn(() => () => undefined),
  onDomChange: vi.fn((cb: (muts: MutationRecord[]) => void) => {
    seam.subs.push(cb);
    return () => {
      seam.subs = seam.subs.filter((s) => s !== cb);
    };
  }),
  paintNickEl: vi.fn(),
  safeClick: vi.fn(),
  isVisible: vi.fn(() => true),
}));
const browserMock = vi.hoisted(() => ({
  storage: {
    local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
    sync: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  runtime: { id: "x", getManifest: () => ({ version: "9.5.0" }) },
}));
vi.mock("@core/env", () => ({ browser: browserMock }));
vi.mock("@core/log", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const msgSeam = vi.hoisted(() => ({
  handler: null as ((m: unknown) => void) | null,
  /** Все подписчики: в браузере сообщение получают все, а не последний. */
  all: new Set<(m: unknown) => void>(),
}));
vi.mock("@core/messaging", () => ({
  onMessage: vi.fn((cb: (m: unknown) => void) => {
    msgSeam.handler = cb;
    msgSeam.all.add(cb);
    return () => {
      msgSeam.all.delete(cb);
      if (msgSeam.handler === cb) msgSeam.handler = null;
    };
  }),
  sendRuntime: vi.fn(async () => ({ success: true })),
  broadcastToGameTabs: vi.fn(),
  sendToActiveTabStrict: vi.fn(),
}));
vi.mock("@core/toast", () => ({ showToast: vi.fn(), clearToasts: vi.fn() }));

import { playerNotesFeature,
  REBUILD_COOLDOWN_MS,
  REBUILD_LIMIT,
  isNightNow,
  throttleRebuild,
} from "@content/features/player-notes";
import { resetMatchBriefCache } from "@core/match-brief";
import {
  resetActiveGamesCacheForTest,
  resetRatingCacheForTest,
  resetRoleBreakdownCacheForTest,
} from "@core/polemica-api";
import { releaseOwnHistory } from "@core/crossover";
import type { Settings } from "@shared/types";
import {
  PlayerStatsStore,
  STATS_TTL_MS,
  type PlayerStatsEntry,
} from "@content/features/player-notes/player-stats";

const ctx = {
  settings: { statistics_enabled: true, nick_colors_enabled: true } as unknown as Settings,
};

function rec(init: { target: Node; added?: Node[]; type?: string }): MutationRecord {
  return {
    type: init.type ?? "childList",
    target: init.target,
    addedNodes: (init.added ?? []) as unknown as NodeList,
    removedNodes: [] as unknown as NodeList,
  } as unknown as MutationRecord;
}

const fire = (muts: MutationRecord[]) => seam.subs.forEach((s) => s(muts));

beforeEach(async () => {
  seam.league = true;
  // Модульные кэши сети живут дольше теста — сбрасываем на каждый.
  resetRatingCacheForTest();
  resetActiveGamesCacheForTest();
  document.body.innerHTML = `<div class="players"><div class="player" id="p1"><div class="inner"></div></div></div>`;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(1_800_000_000_000));
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })) as unknown as typeof fetch);
  await playerNotesFeature.enable(ctx);
});

afterEach(() => {
  playerNotesFeature.disable();
  seam.subs = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("сенсорное меню плитки", () => {
  const toggle = () => document.querySelector<HTMLButtonElement>(".pn-collapse-button")!;
  const item = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".pn-touch-menu button"))
    .find(button => button.textContent === name);
  beforeEach(() => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: vi.fn(), configurable: true });
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
    const tile = document.querySelector("#p1")!;
    tile.innerHTML = `<div class="player__info"><span class="info__name">Игрок</span></div>`;
    fire([rec({ target: document.body, added: [tile] })]);
  });
  afterEach(() => { Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal"); });

  test("статистика по касанию без открытия профиля, смена режима закрывает её до следующего кадра", () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    expect(toggle().parentElement?.dataset.pnCollapsed).toBe("true");
    toggle().click();
    expect(item("Последние игры")).toBeTruthy();
    expect(item("Пересечения")).toBeTruthy();
    item("Статистика")!.click();
    expect(document.querySelector("dialog [data-pn-stats]")?.textContent).toContain("Нет заметок");
    expect(open).not.toHaveBeenCalled();
    seam.league = false;
    seam.modeChanged?.();
    expect(document.querySelector("dialog")).toBeNull();
    toggle().click();
    expect(item("Статистика")).toBeUndefined();
    expect(item("Последние игры")).toBeUndefined();
    expect(item("Пересечения")).toBeUndefined();
    expect(item("Заметка")).toBeTruthy();
  });

  test("пересадка перед касанием: не открываем заметку прежнего игрока", () => {
    toggle().click();
    document.querySelector(".info__name")!.textContent = "Другой";
    item("Заметка")!.click();
    expect(document.querySelector("dialog, .polemica-note-modal")).toBeNull();
  });

  test("другая вкладка уже скрыла камеру: прежняя кнопка не включает её обратно", () => {
    const tile = document.querySelector("#p1")!;
    const camera = document.createElement("div");
    camera.className = "player__video-wrapper";
    tile.append(camera);
    playerNotesFeature.update!(ctx);
    toggle().click();
    const hide = item("Скрыть камеру")!;
    expect(hide).toBeTruthy();
    for (const [fn] of browserMock.storage.onChanged.addListener.mock.calls) {
      if (browserMock.storage.onChanged.removeListener.mock.calls.some(([off]) => off === fn)) continue;
      fn({ pn_hidden_players: { newValue: ["игрок"] } }, "local");
    }
    expect(document.querySelector("dialog")).toBeNull();
    hide.click();
    expect(camera.style.display).toBe("none");
  });

  test("iOS: игнорируемая громкость, отдельный звук, исходный muted камеры и очистка при disable", () => {
    const tile = document.querySelector("#p1")!;
    const media = document.createElement("div");
    media.className = "player__video-wrapper";
    const video = document.createElement("video");
    video.muted = true;
    const audio = document.createElement("audio");
    for (const el of [video, audio]) Object.defineProperty(el, "volume", { get: () => 1, set: () => {} });
    const quiet = document.createElement("audio");
    quiet.volume = 0.3;
    media.append(video, audio, quiet);
    tile.append(media);
    playerNotesFeature.update!(ctx);
    toggle().click();
    item("Выключить звук у себя")!.click();
    expect(audio.muted).toBe(true);
    expect(audio.dataset.pnMuted).toBe("true");
    expect(quiet.volume).toBe(0);
    playerNotesFeature.update!(ctx);
    playerNotesFeature.disable();
    expect(audio.muted).toBe(false);
    expect(video.muted).toBe(true);
    expect(quiet.volume).toBe(0.3);
    expect(media.querySelector("[data-pn-muted]")).toBeNull();
  });

  test("клавиатура не открывается сама, поворот и изменение видимой области сохраняют ввод; disable снимает подписки", () => {
    const viewport = Object.assign(new EventTarget(), { height: 600, offsetTop: 0, scale: 1 });
    vi.stubGlobal("visualViewport", viewport);
    toggle().click();
    item("Заметка")!.click();
    const overlay = document.querySelector<HTMLElement>(".polemica-note-modal")!;
    const field = overlay.querySelector("textarea")!;
    expect(document.activeElement).not.toBe(field);
    field.focus();
    field.value = "Черновик";
    viewport.height = 190;
    viewport.offsetTop = 42;
    viewport.dispatchEvent(new Event("resize"));
    expect(overlay.style.height).toBe("190px");
    expect(overlay.style.top).toBe("42px");
    expect(field.value).toBe("Черновик");
    playerNotesFeature.disable();
    viewport.height = 500;
    viewport.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("scroll"));
    expect(overlay.style.height).toBe("190px");
    expect(overlay.isConnected).toBe(false);
  });

  test("поздняя история не воскрешает закрытое окно, на компьютере снова доступен обычный ряд", async () => {
    toggle().click();
    item("Последние игры")!.click();
    item("Закрыть")!.click();
    await vi.advanceTimersByTimeAsync(10);
    expect(document.querySelector("dialog")).toBeNull();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    playerNotesFeature.update!(ctx);
    expect(toggle().parentElement?.dataset.pnCollapsed).toBe("false");
    expect(toggle().dataset.pnTouch).toBeUndefined();
  });
});

describe("проводка PERF-1", () => {
  const qsa = () => vi.spyOn(document, "querySelectorAll");

  test("при выходе из Лиги пропадают статистические кнопки и открытая подсказка, заметка остаётся", () => {
    const tile = document.querySelector("#p1")!;
    tile.innerHTML = `<div class="player__info"><span class="info__name">Игрок</span></div>`;
    fire([rec({ target: document.body, added: [tile] })]);
    const buttons = ".stats-button, .last-games-button, .pn-crossover-button";
    expect(tile.querySelectorAll(buttons)).toHaveLength(3);
    tile.querySelector(".stats-button")!.dispatchEvent(new MouseEvent("mouseenter"));
    expect(document.querySelector('[data-pn-shown="1"]')).not.toBeNull();
    seam.league = false;
    seam.modeChanged?.();
    expect(tile.querySelectorAll(buttons)).toHaveLength(0);
    expect(document.querySelector('[data-pn-shown="1"]')).toBeNull();
    expect(tile.querySelector(".note-button")).not.toBeNull();
  });

  test("identity-мутация (новая плитка) запускает проход НЕМЕДЛЕННО (W8)", () => {
    const spy = qsa();
    const tile = document.createElement("div");
    tile.className = "player";
    fire([rec({ target: document.body, added: [tile] })]);
    expect(spy.mock.calls.length, "проход обязан пройти без ожидания интервала").toBeGreaterThan(
      0,
    );
    spy.mockRestore();
  });

  test("шквал inner-мутаций дросселируется, а через секунду проход проходит (W1)", () => {
    const inner = document.querySelector("#p1 .inner") as Element;
    // Первый inner — проход разрешён (счётчик пуст).
    fire([rec({ target: inner })]);

    const spy = qsa();
    for (let i = 0; i < 10; i++) fire([rec({ target: inner })]);
    expect(spy.mock.calls.length, "внутри секунды повторных проходов нет").toBe(0);

    vi.advanceTimersByTime(1_100);
    fire([rec({ target: inner })]);
    expect(spy.mock.calls.length, "после секунды проход обязан пройти").toBeGreaterThan(0);
    spy.mockRestore();
  });

  test("ряд кнопок встаёт в КОНТЕЙНЕР угла перед плашкой, а не внутрь плашки", () => {
    // Жалоба владельца 08.08.2026: в лобби кнопки ложились на плашку
    // рейтинга сайта — она живёт в той же колонке, а наш ряд висел над
    // плашкой ника абсолютом. В потоке колонки пересечений нет.
    document.body.innerHTML = `
      <div class="players">
        <div class="player" id="p1">
          <div class="player__botleftmenu">
            <div class="mmr-label">6821</div>
            <div class="player__info info">
              <div class="player-number player-0">1</div>
              <span class="info__name">fj</span>
            </div>
          </div>
        </div>
      </div>`;
    const tile = document.querySelector("#p1") as HTMLElement;
    fire([rec({ target: document.body, added: [tile] })]);

    const host = document.querySelector(".player__botleftmenu") as HTMLElement;
    const icons = host.querySelector(":scope > .player-icons");
    expect(icons, "ряд кнопок обязан лежать в колонке угла").not.toBeNull();
    expect(
      document.querySelector(".player__info > .player-icons"),
      "внутри плашки ряда быть не должно — он ложился на рейтинг",
    ).toBeNull();
    // Порядок: кнопки ПЕРЕД плашкой ника (привычный вид «кнопки над ником»).
    const kids = Array.from(host.children);
    expect(kids.indexOf(icons as Element)).toBeLessThan(
      kids.indexOf(host.querySelector(".player__info") as Element),
    );
  });

  test("нет контейнера угла — ряд кнопок всё равно появляется (в плашке)", () => {
    // Фолбэк: сайт может отдать плитку без колонки (другой экран, редизайн).
    document.body.innerHTML = `
      <div class="players">
        <div class="player" id="p1">
          <div class="player__info info">
            <div class="player-number player-0">1</div>
            <span class="info__name">fj</span>
          </div>
        </div>
      </div>`;
    const tile = document.querySelector("#p1") as HTMLElement;
    fire([rec({ target: document.body, added: [tile] })]);
    expect(document.querySelector(".player__info > .player-icons")).not.toBeNull();
  });

  test("посторонние мутации не трогают DOM вовсе", () => {
    const foreign = document.createElement("section");
    document.body.appendChild(foreign);
    const spy = qsa();
    for (let i = 0; i < 20; i++) fire([rec({ target: foreign })]);
    expect(spy.mock.calls.length).toBe(0);
    spy.mockRestore();
  });
});

describe("сторож шторма пересборки кнопок (жалоба 12.08.2026)", () => {
  test("обычный темп проходит целиком", () => {
    let state;
    for (let i = 0; i < REBUILD_LIMIT; i++) {
      const r = throttleRebuild(state, 1000 + i);
      expect(r.allowed, `пересборка ${i + 1} в пределах порога`).toBe(true);
      state = r.state;
    }
  });

  test("превышение порога включает паузу и сообщает о шторме", () => {
    let state;
    for (let i = 0; i < REBUILD_LIMIT; i++) state = throttleRebuild(state, 1000).state;
    const storm = throttleRebuild(state, 1000);
    expect(storm.allowed).toBe(false);
    expect(storm.stormed, "о шторме сообщаем — иначе в журнале снова тишина").toBe(true);

    // Пока пауза — молчим и больше НЕ жалуемся (одна строка на шторм).
    const during = throttleRebuild(storm.state, 1000 + REBUILD_COOLDOWN_MS - 1);
    expect(during.allowed).toBe(false);
    expect(during.stormed).toBe(false);
  });

  test("после паузы работа возобновляется", () => {
    let state;
    for (let i = 0; i < REBUILD_LIMIT; i++) state = throttleRebuild(state, 1000).state;
    const storm = throttleRebuild(state, 1000);
    const after = throttleRebuild(storm.state, 1000 + REBUILD_COOLDOWN_MS + 1);
    expect(after.allowed, "плитка не должна остаться без кнопок навсегда").toBe(true);
  });

  test("счётчик скользящий: редкие пересборки не копятся в шторм", () => {
    // Иначе за длинную игру любая плитка однажды упёрлась бы в порог и замерла.
    let state;
    for (let i = 0; i < REBUILD_LIMIT * 3; i++) {
      const r = throttleRebuild(state, 1000 + i * 1500);
      expect(r.allowed).toBe(true);
      state = r.state;
    }
  });
});

/**
 * Прогрев пересечений (просьба владельца 13.08.2026: «чтоб для пользователя
 * было моментально»).
 *
 * Сторожим здесь не «данные посчитались» — это дело crossover.test.ts, — а
 * ЦЕНУ: когда прогрев начинается, сколько историй тянет за один проход и
 * отпускает ли свою, когда стол уже посчитан. Ошибка в любом из трёх
 * превращает тихий фон в поток запросов.
 */
describe("прогрев пересечений", () => {
  /** Кого спрашивали в /profile/default/get-games (userId по порядку). */
  let asked: string[] = [];
  /** limit каждого запроса — страж мелкого прогрева (PERF26-3). */
  let askedLimits: number[] = [];

  /** Стол: своя плитка + соперники, свой id известен из шапки сайта. */
  function table(...opponents: string[]): void {
    // Класс фазы живёт на body и переживает смену разметки — сбрасываем явно,
    // иначе «ночь» предыдущего теста включила бы прогрев в следующем.
    document.body.className = "";
    document.body.innerHTML = `
      <div class="p-header__userCont"><a href="/profile/7">fj</a></div>
      <div class="players">
        <div class="player my-player" id="me">
          <div class="player__info info"><span class="info__name">fj</span></div>
        </div>
        ${opponents
          .map(
            (name, i) => `
          <div class="player" id="p${i}">
            <div class="player__info info"><span class="info__name">${name}</span></div>
          </div>`,
          )
          .join("")}
      </div>`;
  }

  function serveSite(): void {
    asked = [];
    askedLimits = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/ratings/default/get-list")) {
          return {
            ok: true,
            json: async () => [
              { user_id: 7, username: "fj" },
              { user_id: 11, username: "Alpha" },
              { user_id: 12, username: "Beta" },
              { user_id: 13, username: "Gamma" },
            ],
          };
        }
        if (url.includes("/profile/default/get-games")) {
          const u = new URL(url);
          asked.push(u.searchParams.get("userId") ?? "");
          askedLimits.push(Number(u.searchParams.get("limit") ?? 0));
          return { ok: true, json: async () => ({ rows: [], totalCount: 0 }) };
        }
        return { ok: false, status: 404 };
      }) as unknown as typeof fetch,
    );
  }

  /** Прогнать проход по плиткам и дать асинхронным хвостам доехать. */
  async function pass(): Promise<void> {
    const tile = document.querySelector(".player") as HTMLElement;
    fire([rec({ target: document.body, added: [tile] })]);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(1);
  }

  beforeEach(async () => {
    playerNotesFeature.disable();
    // Общий кэж своей истории (@core/crossover) — модульный синглтон:
    // без сброса история «переезжает» между тестами.
    releaseOwnHistory();
    // Кэши @core/polemica-api модульные и живут 5 минут, а тесты ещё и
    // отматывают часы назад: без сброса первый же прогретый рейтинг
    // замораживался на весь файл, и порядок тестов начинал значить
    // (adversarial 28.08.2026).
    resetRatingCacheForTest();
    resetActiveGamesCacheForTest();
    seam.subs = [];
    seam.ownIdGate = null;
    serveSite();
    await playerNotesFeature.enable({
      settings: { statistics_enabled: true, btn_crossover_enabled: true } as unknown as Settings,
    });
  });

  test("прогрев тянет МЕЛКУЮ страницу — полные 2000 остаются живому ховеру (PERF26-3)", async () => {
    table("Alpha");
    document.body.classList.add("night");
    await pass();
    await vi.advanceTimersByTimeAsync(50);
    // Все ночные запросы историй — с малым limit: стол завсегдатаев ночью
    // стоил до 4×2000 строк на игрока.
    const gameLimits = askedLimits.filter((l) => l > 0);
    expect(gameLimits.length).toBeGreaterThan(0);
    // Своя история — одним большим запросом (9.44.0: −45% времени), чужая в
    // прогреве — мелкой страницей; ховер докачает точную.
    expect(gameLimits, "своя история — один запрос на всю глубину").toContain(8000);
    const theirLimit = askedLimits[askedLimits.length - 1];
    expect(theirLimit, "чужая история в прогреве — мелкая страница").toBe(200);
  });

  test("днём прогрев молчит", async () => {
    // Днём игрок говорит и смотрит на стол — фоновые истории ему ни к чему,
    // да и ночь ещё придёт.
    document.body.classList.remove("night");
    table("Alpha", "Beta");
    await pass();
    expect(asked, "ни одной истории до первой ночи").toEqual([]);
  });

  test("ночью считает по ОДНОМУ игроку за проход", async () => {
    // Залп из десяти историй разом — это и грубо к серверу, и медленнее для
    // того единственного, на кого сейчас навели курсор.
    table("Alpha", "Beta", "Gamma");
    document.body.classList.add("night");

    await pass();
    // Своя история (id 7) + ровно один соперник.
    expect(asked.filter((id) => id !== "7"), "за проход — один соперник").toHaveLength(1);

    await pass();
    expect(asked.filter((id) => id !== "7"), "следующий проход берёт следующего").toHaveLength(2);
  });

  test("себя не прогреваем", async () => {
    // «Пересечения с собой» — это просто все свои игры; лишний запрос ни о чём.
    table();
    document.body.classList.add("night");
    await pass();
    expect(asked, "за столом только я — тянуть нечего").toEqual([]);
  });

  test("стол посчитан — своя история ПЕРЕИСПОЛЬЗУЕТСЯ, а не выбивается проходом", async () => {
    // Контракт сменён 26.08.2026 (adversarial по перф-волне, №4/№5): release
    // из 2-секундного прохода выбивал общий кэж из-под ховер-апгрейда и
    // профильных карточек — теперь память отпускает TTL общего кэша, и
    // подсевший позже игрок НЕ заставляет качать свою историю заново.
    table("Alpha");
    document.body.classList.add("night");
    await pass();
    expect(asked.filter((id) => id === "7"), "своя история загружена").toHaveLength(1);

    await pass(); // стол прогрет — кэш живёт

    const late = document.createElement("div");
    late.className = "player";
    late.innerHTML = `<div class="player__info info"><span class="info__name">Beta</span></div>`;
    document.querySelector(".players")!.appendChild(late);
    await pass();
    expect(
      asked.filter((id) => id === "7").length,
      "для нового игрока своя история взята из общего кэша",
    ).toBe(1);
  });

  test("второе наведение ЖДЁТ первый запрос, а не заводит свой", async () => {
    // Замечание владельца 13.08.2026. Реестр «в полёте» был, но между
    // проверкой реестра и записью в него стоял await (свой id) — и два
    // наведения подряд успевали проскочить оба, подняв по паре историй
    // каждое. Держим ворота на резолве ника: пока он висит, оба наведения
    // как раз и оказываются «внутри окна».
    let open = () => {};
    // В комнате шапки сайта нет, и свой id добывается запросом — вот оно,
    // окно между «проверил реестр» и «записал в реестр».
    seam.ownIdGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    table("Alpha");
    await pass();

    // Именно на плитке СОПЕРНИКА: на своей кнопка тоже есть, и наведение на
    // неё ничего бы не проверило (первая версия теста так и промахнулась).
    const button = document.querySelector("#p0 .pn-crossover-button") as HTMLElement;
    expect(button, "кнопка пересечений обязана быть на плитке соперника").not.toBeNull();
    button.dispatchEvent(new MouseEvent("mouseenter"));
    await vi.advanceTimersByTimeAsync(400);
    button.dispatchEvent(new MouseEvent("mouseleave"));
    button.dispatchEvent(new MouseEvent("mouseenter"));
    await vi.advanceTimersByTimeAsync(400);

    open();
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked.filter((id) => id === "11"), "история соперника запрошена один раз").toHaveLength(
      1,
    );
  });

  test("ночь определяется по классу фазы у body", () => {
    document.body.classList.remove("night");
    expect(isNightNow()).toBe(false);
    document.body.classList.add("night");
    expect(isNightNow()).toBe(true);
  });
});

/**
 * Окно «последние игры»: длина списка и пометка «ПУ» (просьба владельца
 * 13.08.2026, скриншот с пометками от руки).
 *
 * Пометка — это УТВЕРЖДЕНИЕ про человека, поэтому сторожим границу «знаем /
 * не знаем» и то, что настройка действительно управляет запросами: разбор
 * каждого матча стоит отдельного запроса.
 */
describe("окно последних игр", () => {
  let urls: string[] = [];

  /** Сайт: рейтинг, список игр и разборы матчей (id → кто первый убитый). */
  function serveGames(rows: unknown[], firstKilled: Record<string, string>, historyGate?: Promise<void>): void {
    urls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes("/ratings/default/get-list")) {
          return {
            ok: true,
            json: async () => [
              { user_id: 7, username: "fj" },
              { user_id: 11, username: "Alpha" },
            ],
          };
        }
        if (url.includes("/profile/default/get-games")) {
          await historyGate;
          return { ok: true, json: async () => ({ rows, totalCount: rows.length }) };
        }
        const match = /\/match\/(\d+)/.exec(url);
        if (match) {
          const who = firstKilled[match[1]];
          if (who === undefined) return { ok: false, status: 500 };
          return {
            ok: true,
            text: async () =>
              `<Gamestats :game-data='${JSON.stringify(firstNightMatch(Number(match[1]), Number(who)))}'></Gamestats>`,
          };
        }
        return { ok: false, status: 404 };
      }) as unknown as typeof fetch,
    );
  }

  const game = (id: number) => ({
    id,
    role: { type: "civilian" },
    result: { code: "fail" },
    mmr: { mmr_diff: -28 },
  });

  function board(): void {
    document.body.className = "";
    document.body.innerHTML = `
      <div class="p-header__userCont"><a href="/profile/7">fj</a></div>
      <div class="players">
        <div class="player" id="p0">
          <div class="player__info info"><span class="info__name">Alpha</span></div>
        </div>
      </div>`;
  }

  /** Навести курсор на «последние игры» и дождаться содержимого тултипа. */
  async function hover(): Promise<string> {
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    await vi.advanceTimersByTimeAsync(1);
    const button = document.querySelector("#p0 .last-games-button") as HTMLElement;
    // Ссылку на тултип берём ДО наведения: показ уносит его порталом в body.
    const tip = button.querySelector(".pn-tooltip") as HTMLElement;
    button.dispatchEvent(new MouseEvent("mouseenter"));
    // С «ПУ» окно ждёт задержку намерения: мазок курсором по столу не должен
    // поднимать разбор каждой игры у каждого игрока.
    await vi.advanceTimersByTimeAsync(400);
    for (let i = 0; i < 4; i++) await vi.advanceTimersByTimeAsync(1);
    return tip.innerHTML;
  }

  async function start(settings: Record<string, unknown>): Promise<void> {
    // Разборы матчей кэшируются на уровне модуля и переживают тест: без
    // сброса соседний тест видел бы чужую пометку.
    resetMatchBriefCache();
    playerNotesFeature.disable();
    seam.subs = [];
    seam.ownIdGate = null;
    await playerNotesFeature.enable({
      settings: { statistics_enabled: true, btn_last_games_enabled: true, ...settings } as never,
    });
    board();
  }

  test("ночной прогрев НЕ отравляет кэш: «ПУ» остаётся на месте", async () => {
    // Блокер 27.08.2026: прогрев пересечений клал свой список игр в кэш
    // окна — готовый, но БЕЗ разбора матчей. Ховер брал его как готовый,
    // разбор не запрашивался, и «ПУ» молча пропадал на всё время жизни кэша.
    serveGames([game(101), game(102)], { "101": "11", "102": "99" });
    await start({
      last_games_count: "8",
      last_games_first_killed: true,
      btn_crossover_enabled: true,
    });
    // Ночь = прогрев историй соперников при первом же проходе по столу.
    document.body.classList.add("night");
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    await vi.advanceTimersByTimeAsync(50);
    expect(await hover(), "разбор всё равно состоялся").toContain("ПУ");
  });

  test("«ПУ» стоит ровно там, где первым убили именно его", async () => {
    serveGames([game(101), game(102)], { "101": "11", "102": "99" });
    await start({ last_games_count: "8", last_games_first_killed: true });
    const html = await hover();
    expect(html.match(/ПУ/g) ?? [], "одна игра из двух — его").toHaveLength(1);
  });

  test("список приехал после выхода из Лиги: ни разборов ПУ, ни кэша без пометок", async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    serveGames([game(101)], { "101": "11" }, gate);
    await start({ last_games_first_killed: true });
    await hover();
    expect(urls.filter(url => url.includes("/get-games"))).toHaveLength(1);
    seam.league = false;
    seam.modeChanged?.();
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(urls.some(url => url.includes("/match/"))).toBe(false);
    seam.league = true;
    seam.modeChanged?.();
    expect(await hover()).toContain("ПУ");
    expect(urls.filter(url => url.includes("/get-games"))).toHaveLength(2);
  });

  test("список показывается ДО разборов, «ПУ» дорисовывается поверх (замер 27.08)", async () => {
    // Раньше UI ждал обе стадии подряд (список + ~0.57 с разборов). Разборы
    // держим на гейте — так «ещё в полёте» наблюдаемо, а не вопрос тайминга.
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    urls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes("/ratings/default/get-list")) {
          return { ok: true, json: async () => [{ user_id: 11, username: "Alpha" }] };
        }
        if (url.includes("/profile/default/get-games")) {
          return { ok: true, json: async () => ({ rows: [game(101)], totalCount: 1 }) };
        }
        if (/\/match\/\d+/.test(url)) {
          await gate; // разбор матча «едет»
          return {
            ok: true,
            text: async () => `<Gamestats :game-data='${JSON.stringify(firstNightMatch(101, 11))}'></Gamestats>`,
          };
        }
        return { ok: false, status: 404 };
      }) as unknown as typeof fetch,
    );
    await start({ last_games_count: "8", last_games_first_killed: true });
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    await vi.advanceTimersByTimeAsync(1);
    const button = document.querySelector("#p0 .last-games-button") as HTMLElement;
    const tip = button.querySelector(".pn-tooltip") as HTMLElement;
    button.dispatchEvent(new MouseEvent("mouseenter"));
    await vi.advanceTimersByTimeAsync(400);
    for (let i = 0; i < 4; i++) await vi.advanceTimersByTimeAsync(1);
    const early = tip.innerHTML;
    expect(early, "игры уже видны, пока разборы в полёте").toContain("-28");
    expect(early, "а «ПУ» ещё нет — не ждём его").not.toContain("ПУ");
    // Разборы доехали — пометка появляется поверх БЕЗ нового наведения.
    release();
    for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(1);
    expect(tip.innerHTML, "дорисовалось прогрессивно").toContain("ПУ");
  });

  test("повторное наведение показывает кэш МГНОВЕННО, без 350 мс намерения", async () => {
    serveGames([game(101)], { "101": "11" });
    await start({ last_games_count: "8", last_games_first_killed: true });
    // Ссылку на тултип берём ДО первого наведения: показ уносит его порталом.
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    await vi.advanceTimersByTimeAsync(1);
    const button = document.querySelector("#p0 .last-games-button") as HTMLElement;
    const tip = button.querySelector(".pn-tooltip") as HTMLElement;
    button.dispatchEvent(new MouseEvent("mouseenter"));
    await vi.advanceTimersByTimeAsync(400);
    for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(1);
    expect(tip.innerHTML, "первый заход прогрел кэш").toContain("-28");

    button.dispatchEvent(new MouseEvent("mouseleave"));
    tip.innerHTML = "";
    button.dispatchEvent(new MouseEvent("mouseenter"));
    // НИ ОДНОГО тика таймеров: содержимое обязано быть уже на экране.
    expect(tip.innerHTML, "кэш-хит рисуется синхронно").toContain("-28");
    expect(tip.innerHTML).not.toContain("Загрузка");
  });

  test("матч не разобрался — пометки нет ВОВСЕ", async () => {
    // «Не ПУ» по неудаче было бы утверждением, которого мы не проверяли:
    // разбор не пришёл — значит мы просто не знаем.
    serveGames([game(101)], {});
    await start({ last_games_count: "8", last_games_first_killed: true });
    expect(await hover()).not.toContain("ПУ");
  });

  test("выключённая настройка не ходит за разборами матчей", async () => {
    // Это её единственный смысл: восемь игр — восемь лишних запросов.
    serveGames([game(101)], { "101": "11" });
    await start({ last_games_count: "8", last_games_first_killed: false });
    const html = await hover();
    expect(html).not.toContain("ПУ");
    expect(urls.filter((u) => u.includes("/match/")), "матчи не запрашивались").toEqual([]);
  });

  test("сколько игр просить — из настройки, а не из кода", async () => {
    // Проверяем ОБА значения: тест только на «4» проходил бы и с прежним
    // зашитым четырём (поймано мутантом при самопроверке).
    const limitAsked = () =>
      new URL(urls.find((u) => u.includes("get-games"))!).searchParams.get("limit");

    serveGames([game(101)], {});
    await start({ last_games_count: "8", last_games_first_killed: false });
    await hover();
    expect(limitAsked()).toBe("8");

    serveGames([game(101)], {});
    await start({ last_games_count: "4", last_games_first_killed: false });
    await hover();
    expect(limitAsked()).toBe("4");
  });

  test("мазок курсором по столу не поднимает разборы матчей", async () => {
    // С «ПУ» окно стоит запроса на каждую игру: без задержки намерения
    // проход мышью по десяти плиткам стоил бы под сотню запросов.
    serveGames([game(101)], { "101": "11" });
    await start({ last_games_count: "8", last_games_first_killed: true });
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    await vi.advanceTimersByTimeAsync(1);

    const button = document.querySelector("#p0 .last-games-button") as HTMLElement;
    button.dispatchEvent(new MouseEvent("mouseenter"));
    await vi.advanceTimersByTimeAsync(100);
    button.dispatchEvent(new MouseEvent("mouseleave"));
    await vi.advanceTimersByTimeAsync(500);
    expect(urls.filter((u) => u.includes("get-games")), "курсор ушёл — грузить нечего").toEqual([]);
  });

  test("без «ПУ» окно открывается сразу, как раньше", async () => {
    // Дешёвое окно (один запрос) ждать не должно — задержка тут была бы
    // регрессом вида «стало медленнее, чем было».
    serveGames([game(101)], {});
    await start({ last_games_count: "4", last_games_first_killed: false });
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    await vi.advanceTimersByTimeAsync(1);

    const button = document.querySelector("#p0 .last-games-button") as HTMLElement;
    button.dispatchEvent(new MouseEvent("mouseenter"));
    for (let i = 0; i < 4; i++) await vi.advanceTimersByTimeAsync(1);
    expect(urls.some((u) => u.includes("get-games")), "запрос ушёл без ожидания").toBe(true);
  });
});

/**
 * Цветовая схема кнопок (просьба владельца 13.08.2026: белая по умолчанию,
 * прежняя синяя отдельным пунктом, плюс «своя»).
 *
 * Сторожим проводку: палитра живёт в shared, а перекраска — в content, и
 * между ними легко потерять именно «свой цвет» (единственное значение,
 * которое приходит не из палитры).
 */
describe("цвет кнопок игрока", () => {
  async function board(settings: Record<string, unknown>): Promise<HTMLElement> {
    playerNotesFeature.disable();
    seam.subs = [];
    await playerNotesFeature.enable({
      settings: { statistics_enabled: true, btn_stats_enabled: true, ...settings } as never,
    });
    document.body.className = "";
    document.body.innerHTML = `
      <div class="players"><div class="player" id="p0">
        <div class="player__info info"><span class="info__name">Alpha</span></div>
      </div></div>`;
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    await vi.advanceTimersByTimeAsync(1);
    return document.querySelector("#p0 .stats-button") as HTMLElement;
  }

  test("по умолчанию кнопки белые", async () => {
    const button = await board({});
    expect(button.style.color).toBe("rgb(255, 255, 255)");
  });

  test("«своя тема» красит в выбранный цвет", async () => {
    const button = await board({ stats_button_theme: "custom", stats_button_color: "#12ab34" });
    expect(button.style.color).toBe("rgb(18, 171, 52)");
  });

  test("смена темы в попапе перекрашивает уже нарисованные кнопки", async () => {
    // Иначе цвет применялся бы только к кнопкам следующей игры.
    const button = await board({});
    playerNotesFeature.update?.({
      settings: { statistics_enabled: true, btn_stats_enabled: true, stats_button_theme: "classic" },
    } as never);
    expect(button.style.color).toBe("rgb(66, 103, 178)");
  });
});

/**
 * Точка «есть заметка» (просьба владельца 15.08.2026: дать выключить тем,
 * кому она не нужна).
 */
describe("тумблер точки «есть заметка»", () => {
  async function boardWithNote(enabled: boolean): Promise<void> {
    playerNotesFeature.disable();
    seam.subs = [];
    (browserMock.storage.local.get as ReturnType<typeof vi.fn>).mockImplementation(
      async (q: unknown) => {
        // Карта заметок: у Alpha заметка есть. pn_migrated обязателен, иначе
        // enable уйдёт в путь миграции из sync и карта потеряется в моках.
        if (q && typeof q === "object" && "playerNotes" in (q as object)) {
          return {
            playerNotes: { Alpha: { text: "чекает в нуля" } },
            tagCustomColors: [],
            pn_notes_migrated_v1: true,
          };
        }
        return {};
      },
    );
    await playerNotesFeature.enable({
      settings: {
        statistics_enabled: true,
        btn_note_enabled: true,
        note_indicator_enabled: enabled,
      } as never,
    });
    document.body.className = "";
    document.body.innerHTML = `
      <div class="players"><div class="player" id="p0">
        <div class="player__info info"><span class="info__name">Alpha</span></div>
      </div></div>`;
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    await vi.advanceTimersByTimeAsync(1);
  }

  test("включено — точка стоит у игрока с заметкой", async () => {
    await boardWithNote(true);
    expect(document.querySelector(".pn-note-dot"), "заметка есть — точка есть").not.toBeNull();
  });

  test("выключение ЧЕРЕЗ СООБЩЕНИЕ попапа снимает точку (жалоба 15.08.2026)", async () => {
    // Настройки приезжают двумя путями, и быстрый (сообщение) вливает их
    // раньше storage-пути — диф-проверка второго пути всегда пуста. Баг
    // выглядел так: тумблер выключен, а точка стоит.
    await boardWithNote(true);
    expect(document.querySelector(".pn-note-dot")).not.toBeNull();

    msgSeam.handler?.({
      type: "updateNotesSettings",
      settings: { note_indicator_enabled: false },
    });
    expect(document.querySelector(".pn-note-dot"), "точка снята быстрым путём").toBeNull();

    // И контрольный второй путь с ТЕМИ ЖЕ настройками (диф пуст) — точка
    // не воскресает и не остаётся при обратном включении.
    playerNotesFeature.update?.({
      settings: {
        statistics_enabled: true,
        btn_note_enabled: true,
        note_indicator_enabled: false,
      } as never,
    } as never);
    expect(document.querySelector(".pn-note-dot")).toBeNull();
  });

  test("выключено — точки нет, а при выключении на лету снимается", async () => {
    await boardWithNote(false);
    expect(document.querySelector(".pn-note-dot")).toBeNull();

    // Включили в попапе → точка появляется без пересборки.
    playerNotesFeature.update?.({
      settings: {
        statistics_enabled: true,
        btn_note_enabled: true,
        note_indicator_enabled: true,
      } as never,
    } as never);
    expect(document.querySelector(".pn-note-dot"), "включение вернуло точку").not.toBeNull();

    // И обратно: выключение обязано снять УЖЕ стоящую.
    playerNotesFeature.update?.({
      settings: {
        statistics_enabled: true,
        btn_note_enabled: true,
        note_indicator_enabled: false,
      } as never,
    } as never);
    expect(document.querySelector(".pn-note-dot"), "выключение сняло точку").toBeNull();
  });
});

describe("сворачивание ряда: ВСЕ кнопки, а не пара (жалоба владельца 29.08.2026)", () => {
  test("свёрнуто: на плитке с видео скрыт весь ряд, включая rotate/mute/hide", async () => {
    playerNotesFeature.disable();
    seam.subs = [];
    await playerNotesFeature.enable({
      settings: {
        statistics_enabled: true,
        tile_buttons_collapsed: true,
        camera_rotate_enabled: true,
        player_mute_enabled: true,
        btn_crossover_enabled: true,
      } as never,
    });
    document.body.innerHTML = `
      <div class="players">
        <div class="player" id="p1">
          <video class="video"></video>
          <div class="player__botleftmenu">
            <div class="player__info info">
              <div class="player-number player-0">1</div>
              <span class="info__name">fj</span>
            </div>
          </div>
        </div>
      </div>`;
    const tile = document.querySelector("#p1") as HTMLElement;
    fire([rec({ target: document.body, added: [tile] })]);
    // Второй проход: ensure-кнопки (rotate/mute) дозаезжают и обязаны тоже
    // подчиниться свёрнутости в том же едином пути синхронизации.
    fire([rec({ target: document.body, added: [tile] })]);

    const group = document.querySelector(".player-icons") as HTMLElement;
    expect(group, "ряд существует").not.toBeNull();
    // Прячет кнопки CSS-правило notes.css по этому атрибуту (inline display
    // проигрывал поимённым display:flex !important — жалоба 29.08.2026);
    // пара «атрибут ↔ правило» сторожится в collapse-toggle.test.ts.
    expect(group.getAttribute("data-pn-collapsed")).toBe("true");
    expect(
      group.querySelector(".pn-collapse-button"),
      "тумблер «⋯» есть и в свёрнутом ряду",
    ).not.toBeNull();
  });
});

describe("промах резолва id повторяется после паузы", () => {
  const site = { games: [] as unknown[] };
  const localGet = () => browserMock.storage.local.get as ReturnType<typeof vi.fn>;

  async function start(): Promise<() => Promise<void>> {
    site.games = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/games")) return { ok: true, json: async () => site.games };
        if (url.includes("/ratings/default/get-list")) return { ok: true, json: async () => [] };
        return { ok: false, status: 404 };
      }) as unknown as typeof fetch,
    );
    localGet().mockImplementation(async (q: unknown) => {
      if (q && typeof q === "object" && "playerNotes" in (q as object)) {
        return {
          playerNotes: { "u:55": { text: "держит линию" } },
          tagCustomColors: [],
          pn_notes_migrated_v1: true,
        };
      }
      return {};
    });
    await restart();
    document.body.className = "";
    document.body.innerHTML = `
      <div class="players"><div class="player" id="p0">
        <div class="player__info info"><span class="info__name">Gamma</span></div>
      </div></div>`;
    return async () => {
      fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
      for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(1);
    };
  }

  async function restart(): Promise<void> {
    playerNotesFeature.disable();
    seam.subs = [];
    resetRatingCacheForTest();
    resetActiveGamesCacheForTest();
    await playerNotesFeature.enable({
      settings: {
        statistics_enabled: true,
        btn_note_enabled: true,
        note_indicator_enabled: true,
        show_mmr: true,
        show_id: true,
      } as never,
    });
  }

  const seated = [{ players: [{ username: "Gamma", id: 55, mmr: 1500 }] }];

  test("первый клик без наведения открывает профиль по известному id вне топ-1000", async () => {
    try {
      const pass = await start();
      const open = vi.fn();
      vi.stubGlobal("open", open);
      site.games = seated;
      await pass();
      document.querySelector<HTMLElement>(".stats-button")!.click();
      expect(open).toHaveBeenCalledWith("https://polemicagame.com/profile/55", "_blank");
    } finally {
      localGet().mockImplementation(async () => ({}));
    }
  });

  test("id, появившийся после паузы, показывает заметку без перезагрузки", async () => {
    try {
      const pass = await start();
      await pass();
      expect(document.querySelector(".pn-note-dot"), "id ещё неизвестен").toBeNull();

      site.games = seated;
      await vi.advanceTimersByTimeAsync(20_000);
      resetActiveGamesCacheForTest();
      await pass();
      expect(document.querySelector(".pn-note-dot"), "внутри паузы повтора нет").toBeNull();

      await vi.advanceTimersByTimeAsync(41_000);
      await pass();
      expect(
        document.querySelector(".pn-note-dot"),
        "после паузы резолв повторён, заметка видна",
      ).not.toBeNull();
    } finally {
      localGet().mockImplementation(async () => ({}));
    }
  });

  test("игрок вне топ-1000 ушёл из игры: после TTL наведение держит статистику и точку заметки", async () => {
    // Головной сценарий фикса: id взят проходом по плиткам из /api/games, игрока нет
    // в рейтинге; после вылета и TTL наведение обязано показать статистику с устаревшим
    // MMR, а точка заметки u:55 остаться. Без rememberId в ensurePlayerIdsResolved
    // заглушка "рейтинг недоступен" затирает и то, и другое.
    try {
      const pass = await start();
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          if (url.includes("/api/games")) return { ok: true, json: async () => site.games };
          if (url.includes("/ratings/default/get-list")) return { ok: true, json: async () => [] };
          if (url.includes("/profile/default/get-role-statistic")) {
            return {
              ok: true,
              json: async () => [{ games_count: 10, wins_count: 5, first_killed_count: 1 }],
            };
          }
          if (url.includes("/profile/default/get-statistic")) return { ok: true, json: async () => ({}) };
          return { ok: false, status: 404 };
        }) as unknown as typeof fetch,
      );
      site.games = seated;
      await pass();
      expect(document.querySelector(".pn-note-dot"), "id взят из активных игр").not.toBeNull();

      site.games = [];
      resetActiveGamesCacheForTest();
      resetRoleBreakdownCacheForTest();
      await vi.advanceTimersByTimeAsync(STATS_TTL_MS + 1000);
      await pass();

      const statsButton = document.querySelector<HTMLElement>(".stats-button");
      expect(statsButton, "кнопка статистики есть").not.toBeNull();
      statsButton?.dispatchEvent(new Event("mouseenter"));
      for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(1);

      const tooltip = document.querySelector<HTMLElement>(
        '[data-pn-stats="1"][data-username="Gamma"]',
      );
      expect(tooltip?.innerHTML).toContain("MMR: 1500 (устар.)");
      expect(tooltip?.innerHTML).toContain("ID: 55");
      expect(document.querySelector(".pn-note-dot"), "точка заметки u:55 осталась").not.toBeNull();
    } finally {
      localGet().mockImplementation(async () => ({}));
    }
  });

  test("страница профиля: заглушка статистики не заслоняет id из URL", async () => {
    // lookupId берёт id статистики только годный: «—» заглушки «рейтинг недоступен» иначе
    // перекрыл бы id из URL профиля, и заметка u:55 на кнопке «Заметка» не нашлась бы.
    try {
      const pass = await start();
      await pass();
      // Наведение за столом: ни игр, ни рейтинга — в кэше статистики встаёт заглушка с id «—».
      const statsButton = document.querySelector<HTMLElement>(".stats-button");
      expect(statsButton, "кнопка статистики есть").not.toBeNull();
      statsButton?.dispatchEvent(new Event("mouseenter"));
      await vi.advanceTimersByTimeAsync(1_000);
      const tooltip = document.querySelector<HTMLElement>('[data-pn-stats="1"][data-username="Gamma"]');
      expect(tooltip?.innerHTML, "заглушка в кэше").toContain("Нет данных рейтинга");

      window.history.replaceState(null, "", "/profile/55");
      document.body.innerHTML = `<div class="profileinfo"><span class="profileinfo__main-info-username">Gamma</span></div>`;
      // Плиток нет, мутации профиля фильтр не пропускает: страницу добирает страховочный проход раз в 2 с.
      await vi.advanceTimersByTimeAsync(2_100);
      const btn = document.querySelector<HTMLElement>(".pn-profile-note-btn");
      expect(btn, "кнопка «Заметка» на профиле").not.toBeNull();
      expect(btn?.querySelector(".pn-note-dot"), "заметка u:55 найдена по id профиля").not.toBeNull();
    } finally {
      window.history.replaceState(null, "", "/game");
      localGet().mockImplementation(async () => ({}));
    }
  });
});

describe("stale MMR in the stats tooltip", () => {
  const entry = (extra: Partial<PlayerStatsEntry>): PlayerStatsEntry => ({
    mmr: 1500,
    totalGames: 10,
    id: 55,
    generalStats: { gamesCount: 10, winsCount: 5, firstKilledCount: 1, killpercent: 10, winrate: "50" },
    roleStats: {
      civilian: { winrate: "50" },
      sheriff: { winrate: "50" },
      mafia: { winrate: "50" },
      godfather: { winrate: "50" },
    },
    ...extra,
  });

  async function tooltipFor(stats: PlayerStatsEntry, showMmr: boolean): Promise<string> {
    vi.spyOn(PlayerStatsStore.prototype, "get").mockReturnValue(stats);
    playerNotesFeature.disable();
    seam.subs = [];
    await playerNotesFeature.enable({
      settings: { statistics_enabled: true, show_mmr: showMmr, show_id: true } as never,
    });
    document.body.innerHTML = `
      <div class="players"><div class="player" id="p0">
        <div class="player__info info"><span class="info__name">Gamma</span></div>
      </div></div>`;
    fire([rec({ target: document.body, added: [document.querySelector(".player") as Node] })]);
    for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(1);
    const tooltip = document.querySelector<HTMLElement>('[data-pn-stats="1"][data-username="Gamma"]');
    if (!tooltip) throw new Error("no stats tooltip rendered");
    return tooltip.innerHTML;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("a stale MMR keeps its number and gets the qualifier", async () => {
    const html = await tooltipFor(entry({ mmrStale: true }), true);
    expect(html).toContain("MMR: 1500 (устар.)");
    expect(html).toContain("ID: 55");
  });

  test("a fresh MMR has no qualifier", async () => {
    const html = await tooltipFor(entry({}), true);
    expect(html).toContain("MMR: 1500<br>");
    expect(html).not.toContain("устар.");
  });

  test("hidden MMR hides the qualifier too", async () => {
    const html = await tooltipFor(entry({ mmrStale: true }), false);
    expect(html).not.toContain("MMR:");
    expect(html).not.toContain("устар.");
    expect(html).toContain("ID: 55");
  });

  test("unavailable rating keeps its placeholder and invents no number", async () => {
    const html = await tooltipFor(entry({ mmrStale: true, ratingUnavailable: true }), true);
    expect(html).not.toContain("MMR:");
    expect(html).not.toContain("устар.");
  });
});

describe("свой ник на плитке (22.10.2026)", () => {
  const mountTile = () => {
    document.body.innerHTML = `
      <div class="players"><div class="player desktop-version" id="p1"><div class="player__botleftmenu">
        <div class="player__info info"><div class="player-number player-0">1</div>
        <span class="info__name">fj</span></div></div></div></div>`;
    return document.querySelector("#p1") as HTMLElement;
  };
  const reEnable = async (settings: Record<string, unknown>) => {
    playerNotesFeature.disable();
    browserMock.storage.local.get.mockImplementation((async () => ({
      playerNotes: { fj: { text: "", timestamp: 1, alias: "Паша" } },
      notes_migrated_to_local: true,
    })) as never);
    await playerNotesFeature.enable({ settings: { ...ctx.settings, ...settings } as unknown as Settings });
    await vi.advanceTimersByTimeAsync(0);
  };

  afterEach(() => {
    browserMock.storage.local.get.mockImplementation((async () => ({})) as never);
  });

  test("в игре — свой ник атрибутом, ник сайта в узле нетронут", async () => {
    await reEnable({});
    const tile = mountTile();
    fire([rec({ target: document.body, added: [tile] })]);
    const name = document.querySelector<HTMLElement>(".info__name")!;
    expect(name.getAttribute("data-pn-alias")).toBe("Паша");
    expect(name.textContent, "по тексту ищется заметка — менять нельзя").toBe("fj");
    expect(name.title).toBe("fj");
  });

  test("тумблер «Свои ники в игре» выключен — в игре ник сайта", async () => {
    await reEnable({ nick_aliases_enabled: false });
    const tile = mountTile();
    fire([rec({ target: document.body, added: [tile] })]);
    expect(document.querySelector(".info__name")!.hasAttribute("data-pn-alias")).toBe(false);
  });
});

describe("осуждёнка на плитке и эфир (ревью 22.10.2026)", () => {
  const mountTile = () => {
    document.body.innerHTML = `
      <div class="players"><div class="player desktop-version" id="p1"><div class="player__botleftmenu">
        <div class="player__info info"><div class="player-number player-0">1</div>
        <span class="info__name">fj</span></div></div></div></div>`;
    return document.querySelector("#p1") as HTMLElement;
  };

  afterEach(() => {
    browserMock.storage.local.get.mockImplementation((async () => ({})) as never);
  });

  test("интеграция OBS включена, эфир неизвестен — осуждёнку не ставим; «эфира нет» — ставим без прохода", async () => {
    playerNotesFeature.disable();
    browserMock.storage.local.get.mockImplementation((async () => ({
      playerNotes: { fj: { text: "", timestamp: 1, alias: "Грубость", aliasCondemned: true } },
      notes_migrated_to_local: true,
    })) as never);
    await playerNotesFeature.enable({ settings: { ...ctx.settings, obs_enabled: true } as unknown as Settings });
    await vi.advanceTimersByTimeAsync(0);
    const tile = mountTile();
    fire([rec({ target: document.body, added: [tile] })]);
    const name = document.querySelector<HTMLElement>(".info__name")!;
    expect(name.hasAttribute("data-pn-alias"), "первый кадр при неизвестном эфире").toBe(false);
    const broadcast = (m: unknown) => [...msgSeam.all].forEach((cb) => cb(m));
    broadcast({ type: "obs_event", eventType: "obs_stream_state", data: { streaming: false } });
    expect(name.getAttribute("data-pn-alias"), "эфира нет — сразу, не ждём прохода").toBe("Грубость");
    broadcast({ type: "obs_event", eventType: "obs_stream_state", data: { streaming: true } });
    expect(name.hasAttribute("data-pn-alias"), "эфир начался — сразу прячем").toBe(false);
  });
});
