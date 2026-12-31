// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://polemicagame.com/game" }
/**
 * Кнопка «В поиск» после конца игры и машина «выйти из игры → Играть».
 *
 * Мутационный критерий (§процесс): каждый тест валит конкретную поломку —
 * снятый гейт условия показа, тавтологию текста кнопки, бесконечный бюджет,
 * вечное молчание в фоне, пережившую страницу метку.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

let domSubscriber: (() => void) | null = null;
let immediate: (() => void) | null = null;

vi.mock("@core/dom", () => ({
  onDomChangeImmediate: vi.fn((cb: () => void) => {
    immediate = cb;
    return () => { immediate = null; };
  }),
  onDomChange: vi.fn((cb: () => void) => {
    domSubscriber = cb;
    return () => {
      domSubscriber = null;
    };
  }),
  safeClick: vi.fn(),
  isVisible: vi.fn(() => true),
}));
vi.mock("@core/log", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@core/toast", () => ({ showToast: vi.fn(), clearToasts: vi.fn() }));
vi.mock("@core/settings", () => ({ setSettings: vi.fn(async () => {}) }));
const extensionUrl = vi.hoisted(() => vi.fn(() => "chrome-extension://test/"));
vi.mock("@core/env", () => ({ browser: { runtime: { getURL: extensionUrl } } }));

/** Захват ответчика пробы + управляемый сторож живого матча. */
let messageHandler: ((msg: unknown) => unknown) | null = null;
vi.mock("@core/messaging", () => ({
  onMessage: vi.fn((h: (msg: unknown) => unknown) => {
    messageHandler = h;
    return () => {
      messageHandler = null;
    };
  }),
  sendRuntime: vi.fn(async () => ({ live: false })),
}));

import {
  BUTTON_ID,
  POSTGAME_PENDING_KEY,
  jamReload,
  noteTrustedInput,
  BAR_ID,
  QUEUES_ID,
  postgameSearchFeature,
  setDirectPostgamePort,
  notePostgameWarmExpired,
  canPostgameDirectAct,
  notePostgameDirectResult,
  postgameDirectResumeFinished,
  type DirectPostgamePort,
} from "@content/features/postgame-search";
import { log } from "@core/log";
import { setSettings } from "@core/settings";
import { showToast } from "@core/toast";
import { safeClick } from "@core/dom";
import { sendRuntime } from "@core/messaging";
import type { Settings } from "@shared/types";

const ctx = { settings: { postgame_requeue_enabled: true } as Settings };

const infoHas = (needle: string) =>
  vi.mocked(log.info).mock.calls.some((args) => args.some((a) => String(a).includes(needle)));
const warnHas = (needle: string) =>
  vi.mocked(log.warn).mock.calls.some((args) => args.some((a) => String(a).includes(needle)));

/** Экран завершённой игры (роллер): размеры — как в selectors.test.ts. */
function endedScreen(classes = "ended ended-mafia"): HTMLElement {
  const roller = document.createElement("div");
  roller.className = "roller";
  const el = document.createElement("div");
  el.className = classes;
  Object.defineProperties(el, {
    offsetWidth: { configurable: true, value: 300 },
    offsetHeight: { configurable: true, value: 200 },
  });
  roller.append(el);
  document.body.append(roller);
  return el;
}

/**
 * Плитка игрока в комнате. `state` — класс выбытия сайта
 * (state-killed | state-voted | state-disqualified) или "" для живого.
 */
function playerTile(mine: boolean, state = ""): void {
  const tile = document.createElement("div");
  tile.className = `player${mine ? " my-player" : ""}`;
  tile.innerHTML = state
    ? `<span class="state not-transparent ${state}"><span class="state__text">Ночь 2 ☠ Убит</span></span>`
    : "";
  document.body.append(tile);
}

/** Идущий матч (непустая стадия) — как в комнате во время игры. */
function runningStage(): void {
  const stage = document.createElement("div");
  stage.className = "stage";
  stage.innerHTML = `<div class="stage__name">День 3</div>`;
  document.body.append(stage);
}

/** Решающий блок страницы поиска («Продолжить игру» / «Покинуть игру»). */
function decideBlock(quitLabel = "Покинуть игру"): void {
  const div = document.createElement("div");
  div.className = "p-play__profile-game--decide";
  div.innerHTML = `
    <button type="button" class="p-play__profile-agree">Продолжить игру</button>
    <button type="button" class="p-play__profile-quit">${quitLabel}</button>`;
  document.body.append(div);
}

/** Модалка подтверждения выхода. */
function confirmQuitModal(label = "Покинуть лобби"): void {
  const div = document.createElement("div");
  div.className = "confirmQuit";
  div.innerHTML = `<button class="confirmQuit__content-btn">${label}</button>`;
  document.body.append(div);
}

/**
 * Модалка сайта «Вы уже играете» (второй путь выхода). `warning` — вариант
 * с угрозой блокировки (isWarning), который автокликать нельзя.
 */
function inProgressModal(warning = false, finishLabel = "Завершить последнюю игру"): void {
  const div = document.createElement("div");
  div.className = "modal modal-game-in-progress";
  Object.defineProperties(div, {
    offsetWidth: { configurable: true, value: 740 },
    offsetHeight: { configurable: true, value: 300 },
  });
  div.innerHTML = `
    <div class="modal-game-in-progress__wrapper">
      <div class="modal-game-in-progress__header"><span>Вы уже играете</span>
        <p>${
          warning
            ? "Если вы досрочно покинете игру из любого режима, за исключением лобби - вы получите автоматическую блокировку"
            : "Возможно вы уже играете в другой вкладке, либо на другом устройстве."
        }</p>
      </div>
      <div class="modal-game-in-progress__body">
        <button class="button button-orange">Вернуться в игру</button>
        <button class="button button-grey">${finishLabel}</button>
      </div>
    </div>`;
  document.body.append(div);
}

/** Кнопка «Играть». */
function playButton(disabled = false): void {
  const btn = document.createElement("button");
  btn.className = "p-play__profile-button";
  btn.textContent = "Играть";
  if (disabled) btn.setAttribute("disabled", "");
  document.body.append(btn);
}

/** Видимая ЧУЖАЯ модалка (родовая обёртка с размерами). */
function foreignModal(): void {
  const div = document.createElement("div");
  div.className = "modal";
  Object.defineProperties(div, {
    offsetWidth: { configurable: true, value: 300 },
    offsetHeight: { configurable: true, value: 200 },
  });
  document.body.append(div);
}

/** Свежий мост в sessionStorage (как его пишет клик по кнопке). */
function plantMark(ageMs = 0, extra: Record<string, unknown> = {}): void {
  const at = Date.now() - ageMs;
  sessionStorage.setItem(
    POSTGAME_PENDING_KEY,
    JSON.stringify({ issuedAt: at, refreshedAt: at, ...extra }),
  );
}

/** Лоадер на месте кнопки «Играть». */
function playLoader(): HTMLElement {
  const div = document.createElement("div");
  div.className = "p-play__profile-game p-play__profile-game--search p-play__profile-game-loader-gradient";
  document.body.append(div);
  return div;
}

function enableOnSearch(): void {
  history.replaceState(null, "", "/game-search");
  postgameSearchFeature.enable(ctx);
}

const clicked = (): Element[] => vi.mocked(safeClick).mock.calls.map((c) => c[0] as Element);

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = "";
  history.replaceState(null, "", "/game");
  vi.useFakeTimers();
  // Не с нуля: бэкофф сравнивает Date.now() с нулевой отметкой.
  vi.setSystemTime(new Date(1_800_000_000_000));
  // Кнопка «В поиск» приводит с собой панель очередей, а та сама зовёт fetch.
  // Без заглушки каждый показ кнопки уходил запросом на ЖИВОЙ сайт (12 за
  // прогон), и ответы, прилетавшие во время чужих тестов, оставляли таймеры
  // сетевого стека на их фейковых часах — отсюда «плавающее» падение проверки
  // «после disable таймеров нет» (19.11.2026, см. tests/setup/no-network.ts).
  // Блоки, которым важен ответ, ставят свою заглушку поверх.
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true, json: async () => ({ queues: { standard: { players: 1 } } }),
  })));
});

let realJamReload: () => void;

beforeEach(() => {
  realJamReload = jamReload.run;
  jamReload.run = vi.fn();
});

afterEach(() => {
  jamReload.run = realJamReload;
  postgameSearchFeature.disable();
  domSubscriber = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("комната: условия показа кнопки", () => {
  test("победа мафии → кнопка есть, рендер идемпотентен", () => {
    endedScreen("ended ended-mafia");
    postgameSearchFeature.enable(ctx);
    expect(document.getElementById(BUTTON_ID)).not.toBeNull();
    domSubscriber?.();
    domSubscriber?.();
    // Мутант «безусловный append на каждый тик» — инвариант §4 п.1.
    expect(document.querySelectorAll(`#${BUTTON_ID}`)).toHaveLength(1);
  });

  test("пауза и промах мафии кнопку НЕ показывают", () => {
    endedScreen("ended ended-pause");
    postgameSearchFeature.enable(ctx);
    expect(document.getElementById(BUTTON_ID)).toBeNull();
    document.body.innerHTML = "";
    endedScreen("ended ended-mafia-missed");
    domSubscriber?.();
    expect(document.getElementById(BUTTON_ID)).toBeNull();
  });

  test("живой матч без ended-экрана кнопку не показывает, конец игры — показывает, уход экрана — убирает", () => {
    postgameSearchFeature.enable(ctx);
    expect(document.getElementById(BUTTON_ID)).toBeNull();
    const el = endedScreen("ended ended-civilian");
    domSubscriber?.();
    expect(document.getElementById(BUTTON_ID)).not.toBeNull();
    el.remove();
    domSubscriber?.();
    expect(document.getElementById(BUTTON_ID)).toBeNull();
  });

  test.each([
    ["state-voted", "заголосован"],
    ["state-killed", "убит ночью"],
    ["state-disqualified", "дисквалифицирован"],
  ])("выбывший игрок (%s, %s) видит кнопку посреди идущего матча", (state) => {
    // Жалоба 07.08.2026: сайт НЕ уводит выбывшего из комнаты и не даёт ему
    // ?role=viewer — он сидит мёртвым, а кнопки не было.
    runningStage();
    playerTile(true, state);
    postgameSearchFeature.enable(ctx);
    expect(document.getElementById(BUTTON_ID)).not.toBeNull();
    expect(infoHas("игрок выбыл из матча")).toBe(true);
  });

  test("выбыл СОСЕД, а не я — кнопки нет: мой матч продолжается", () => {
    // Мутант «селектор без .my-player»: кнопка вылезала бы живому игроку
    // при первой же смерти за столом — прямой путь сорвать чужую игру.
    runningStage();
    playerTile(true);
    playerTile(false, "state-killed");
    postgameSearchFeature.enable(ctx);
    expect(document.getElementById(BUTTON_ID)).toBeNull();
  });

  test("выбывший не считается «живым матчем» — иначе сторож запретит ему выход", () => {
    runningStage();
    playerTile(true, "state-voted");
    postgameSearchFeature.enable(ctx);
    const probe = messageHandler?.({ type: "postgame_live_probe" }) as Promise<{ live: boolean }>;
    return expect(probe).resolves.toEqual({ live: false });
  });

  test("живой игрок в идущем матче — «живой матч» для сторожа", () => {
    runningStage();
    playerTile(true);
    postgameSearchFeature.enable(ctx);
    const probe = messageHandler?.({ type: "postgame_live_probe" }) as Promise<{ live: boolean }>;
    return expect(probe).resolves.toEqual({ live: true });
  });

  test("мост выбывшего — обычный свежий мост, без флага перезагрузки", () => {
    runningStage();
    playerTile(true, "state-killed");
    postgameSearchFeature.enable(ctx);
    document.getElementById(BUTTON_ID)?.dispatchEvent(new MouseEvent("click"));
    const mark = JSON.parse(sessionStorage.getItem(POSTGAME_PENDING_KEY) as string);
    expect(mark.issuedAt).toBe(Date.now());
    expect(mark.reloaded).toBe(false);
  });

  test("режим зрителя (role=viewer) → кнопка есть и без ended-экрана", () => {
    history.replaceState(null, "", "/game?role=viewer&game_id=123");
    postgameSearchFeature.enable(ctx);
    expect(document.getElementById(BUTTON_ID)).not.toBeNull();
  });

  test("клик по кнопке кладёт мост в sessionStorage и логирует уход", () => {
    endedScreen();
    postgameSearchFeature.enable(ctx);
    document.getElementById(BUTTON_ID)?.dispatchEvent(new MouseEvent("click"));
    const raw = sessionStorage.getItem(POSTGAME_PENDING_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string).issuedAt).toBe(Date.now());
    expect(infoHas("кнопка «В поиск» нажата")).toBe(true);
  });

  test("stream window стримера: кнопки нет даже на экране победы (блокер A)", () => {
    // Сайт сам открывает живому игроку окно захвата с ?role=viewer:
    // window.open(..., "streamWindow"). Кнопка там — мусор в эфире и
    // мисклик-выход из идущего матча.
    const original = window.name;
    try {
      window.name = "streamWindow";
      history.replaceState(null, "", "/game?role=viewer&game_id=123");
      endedScreen();
      postgameSearchFeature.enable(ctx);
      domSubscriber?.();
      expect(document.getElementById(BUTTON_ID)).toBeNull();
    } finally {
      window.name = original;
    }
  });

  test("выключенная настройка — кнопки нет", () => {
    endedScreen();
    postgameSearchFeature.enable({
      settings: { postgame_requeue_enabled: false } as Settings,
    });
    domSubscriber?.();
    expect(document.getElementById(BUTTON_ID)).toBeNull();
  });
});

describe("поиск: машина «выйти из игры → Играть»", () => {
  test("мост + решающий блок → сторож → «Покинуть игру» → модалка → «Покинуть лобби» → «Играть»", async () => {
    plantMark();
    decideBlock();
    // Скрытая родовая обёртка модалки сидит в DOM всегда (v-show сайта):
    // сторож чужих модалок обязан смотреть на РАЗМЕРЫ, не на присутствие.
    const hiddenShell = document.createElement("div");
    hiddenShell.className = "basemodal";
    document.body.append(hiddenShell);
    enableOnSearch();
    expect(infoHas("мост «В поиск» из комнаты")).toBe(true);
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY), "метка одноразовая").toBeNull();
    // Квит уходит только ПОСЛЕ ответа сторожа живого матча (он асинхронный).
    expect(clicked()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(vi.mocked(sendRuntime)).toHaveBeenCalledWith({ type: "postgame_live_query" });
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");

    // Сайт открыл модалку подтверждения.
    confirmQuitModal();
    await vi.advanceTimersByTimeAsync(1400);
    domSubscriber?.();
    expect(clicked().at(-1)?.className).toBe("confirmQuit__content-btn");

    // POST прошёл: блок и модалка исчезли, рисуются очереди с «Играть».
    document.body.innerHTML = "";
    playButton();
    await vi.advanceTimersByTimeAsync(1400);
    domSubscriber?.();
    expect(clicked().at(-1)?.className).toBe("p-play__profile-button");
    expect(vi.mocked(showToast).mock.calls.some((c) => String(c[0]).includes("Снова встаю"))).toBe(
      true,
    );

    // Секундомер очереди — успех, эпизод закрыт.
    document.body.innerHTML = `
      <div class="p-play__profile-game--search"><div class="p-play__profile-game-search-time">0:03</div></div>`;
    domSubscriber?.();
    expect(infoHas("поиск запущен: секундомер очереди подтверждён")).toBe(true);
  });

  test("модалка подтверждается быстро: следующий шаг не ждёт секунду повтора", async () => {
    // Лог 07.08, 20:57: машина кликнула «Покинуть игру» и замолчала на
    // секунду с лишним — игрок успел дожать модалку и «Играть» сам, решив,
    // что расширение не работает. Новый шаг обязан идти сразу за прошлым.
    plantMark();
    decideBlock();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");

    document.body.innerHTML = "";
    confirmQuitModal();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(400);
    expect(clicked().at(-1)?.className, "модалку жмём в пределах ~0.3 с").toBe(
      "confirmQuit__content-btn",
    );
  });

  test("сайт оставляет подтверждение до ответа POST: один выход и продолжаем после ответа", async () => {
    plantMark();
    confirmQuitModal();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(5000);
    expect(clicked()).toHaveLength(1);
    document.body.innerHTML = "";
    playButton();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(400);
    expect(clicked().map(c => c.textContent)).toEqual(["Покинуть лобби", "Играть"]);
  });

  test("мгновенное приглашение завершает переход даже без секундомера", async () => {
    plantMark();
    playButton();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(8200);
    document.body.innerHTML = '<div class="p-play__profile-accept cursor-pointer">Принять игру</div>';
    immediate?.();
    await vi.advanceTimersByTimeAsync(100);
    document.body.innerHTML = "";
    decideBlock();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(3000);
    expect(clicked().map(c => c.textContent)).toEqual(["Играть"]);
  });

  test("повтор ТОГО ЖЕ шага по-прежнему ждёт секунду с лишним", async () => {
    // Обратная сторона: не долбить одну кнопку в упор.
    plantMark();
    decideBlock();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked().length).toBe(1);
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(600);
    expect(clicked().length, "второй клик по той же кнопке — не раньше 1.2 с").toBe(1);
    await vi.advanceTimersByTimeAsync(800);
    expect(clicked().length).toBe(2);
  });

  test("о начале выхода из игры говорим плашкой — молчащая машина выглядит сломанной", async () => {
    plantMark();
    decideBlock();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(200);
    expect(
      vi.mocked(showToast).mock.calls.some((c) => String(c[0]).includes("Выхожу из игры")),
    ).toBe(true);
  });

  test("второй путь: модалка «Вы уже играете» → жмём «Завершить последнюю игру»", async () => {
    // Сайт открывает её в ответ на «Играть», когда сервер сказал in_game и
    // режим разрешает искать из игры. Раньше машина считала её чужой и
    // сдавалась — ровно вопрос владельца 07.08.2026 про этот диалог.
    plantMark();
    inProgressModal();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(300);
    const clickedEl = clicked().at(-1) as HTMLElement | undefined;
    expect(clickedEl?.textContent).toBe("Завершить последнюю игру");
    expect(warnHas("открыта модалка сайта"), "это не чужая модалка").toBe(false);
  });

  test("«Вернуться в игру» не жмём никогда: это противоположность просьбе игрока", async () => {
    plantMark();
    inProgressModal(false, "Закончить игру"); // подпись выхода уехала
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("не нашлась кнопка завершения игры")).toBe(true);
  });

  test("угроза блокировки в модалке — автоклик запрещён, решает игрок", async () => {
    // Цена ошибки здесь — бан аккаунта, поэтому предохранитель fails-closed.
    plantMark();
    inProgressModal(true);
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("предупреждает о блокировке")).toBe(true);
  });

  test("сторож живого матча работает и на этой модалке", async () => {
    vi.mocked(sendRuntime).mockResolvedValueOnce({ live: true });
    plantMark();
    inProgressModal();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("в другой вкладке идёт ваш матч")).toBe(true);
  });

  test("настройка «оставить модалку игроку» действует и на «Вы уже играете»", async () => {
    plantMark();
    inProgressModal();
    history.replaceState(null, "", "/game-search");
    postgameSearchFeature.enable({
      settings: {
        postgame_requeue_enabled: true,
        postgame_skip_confirm_enabled: false,
      } as Settings,
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked()).toHaveLength(0);
    expect(infoHas("оставлена игроку (настройка)")).toBe(true);
  });

  test("без моста машина не делает НИЧЕГО", () => {
    decideBlock();
    enableOnSearch();
    vi.advanceTimersByTime(5000);
    domSubscriber?.();
    expect(clicked()).toHaveLength(0);
  });

  test("протухший мост (старше TTL) пропускается с причиной", () => {
    plantMark(60_000);
    decideBlock();
    enableOnSearch();
    expect(infoHas("метка устарела")).toBe(true);
    expect(clicked()).toHaveLength(0);
  });

  test("подпись «Покинуть игру» изменилась — ни одного клика, честный warn", async () => {
    // Мутант-тавтология: снять проверку текста — клик уйдёт по чужой кнопке.
    plantMark();
    decideBlock("Выйти навсегда");
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("подпись кнопки шага «Покинуть игру» не совпала")).toBe(true);
    expect(vi.mocked(showToast).mock.calls.some((c) => String(c[0]).includes("вручную"))).toBe(
      true,
    );
  });

  test("бюджет шага: три попытки и терминальный warn, не бесконечность", async () => {
    plantMark();
    decideBlock();
    enableOnSearch();
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(1400);
      domSubscriber?.();
    }
    expect(clicked().length).toBe(3);
    expect(warnHas("«Покинуть игру» не сработал за 3 попытки")).toBe(true);
  });

  test("чужая модалка (капча/«Ошибка!») останавливает машину насовсем", () => {
    plantMark();
    decideBlock();
    foreignModal();
    enableOnSearch();
    expect(clicked()).toHaveLength(0);
    expect(warnHas("открыта модалка сайта")).toBe(true);
  });

  test("модалка подтверждения выхода ЧУЖОЙ не считается", async () => {
    // Мутант «любая модалка = стоп»: наш же confirmQuit убил бы машину.
    plantMark();
    confirmQuitModal();
    const confirm = document.querySelector(".confirmQuit")!;
    foreignModal(); // настоящая родовая обёртка вокруг живого confirmQuit
    document.body.lastElementChild!.appendChild(confirm);
    enableOnSearch();
    // Модалка открыта НЕ нашим quit-шагом → сторож бегает и здесь.
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked().at(-1)?.className).toBe("confirmQuit__content-btn");
  });

  test("сторож и в confirm-ветке: модалку открыл сам игрок, матч жив — не подтверждаем", async () => {
    // Последний путь квита мимо пробы (контрольное ревью 07.08): игрок сам
    // кликнул «Покинуть игру» до нашего шага, модалка открыта, quitAttempts=0.
    vi.mocked(sendRuntime).mockResolvedValueOnce({ live: true });
    plantMark();
    confirmQuitModal();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("в другой вкладке идёт ваш матч")).toBe(true);
  });

  test("бэкофф после действий игрока: уступаем и продолжаем сами", async () => {
    plantMark();
    decideBlock();
    history.replaceState(null, "", "/game-search");
    postgameSearchFeature.enable(ctx);
    // Первый клик уходит после ответа сторожа; дальше игрок трогает клавиатуру.
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked().length).toBe(1);
    vi.mocked(safeClick).mockClear();
    vi.mocked(log.info).mockClear();

    noteTrustedInput();
    await vi.advanceTimersByTimeAsync(1400);
    domSubscriber?.();
    expect(clicked()).toHaveLength(0);
    expect(infoHas("игрок только что действовал сам")).toBe(true);
    // Бэкофф истёк — машина обязана проснуться БЕЗ единой мутации DOM
    // (повторы в пределах бюджета допустимы — важно само пробуждение).
    await vi.advanceTimersByTimeAsync(2_400);
    expect(clicked().length).toBeGreaterThanOrEqual(1);
  });

  test("«Играть» недоступна (не выбраны очереди) — решение за игроком", async () => {
    plantMark();
    playButton(true);
    enableOnSearch();
    // Выдержка статуса (8 с) идёт ДО терминального вердикта.
    await vi.advanceTimersByTimeAsync(8200);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("не выбраны очереди")).toBe(true);
  });

  test("терминальность giveUp: ожившая кнопка НЕ оживляет машину (ревью 07.08, H)", async () => {
    // Мутант «resetEpisode() удалён из giveUp» переживал старый набор:
    // «решение за игроком» обязано ОСТАВАТЬСЯ решением за игроком.
    plantMark();
    playButton(true);
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(8200);
    expect(warnHas("не выбраны очереди")).toBe(true);
    document.querySelector(".p-play__profile-button")?.removeAttribute("disabled");
    await vi.advanceTimersByTimeAsync(5000);
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(2000);
    expect(clicked()).toHaveLength(0);
  });

  test("выдержка статуса: «Играть» не трогаем, пока сайт не определится (8 с)", async () => {
    // Разбор лога 07.08 (18:29): мгновенный клик уходил при userInGame,
    // сервер отвечал in_game и сайт зажимал кнопку вечным лоадером. Владелец
    // шёл ровно с экрана победы — то есть короткой выдержки там мало.
    plantMark();
    playButton();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(3000);
    expect(clicked(), "три секунды — ещё рано").toHaveLength(0);
    expect(infoHas("ждём, пока сайт определит статус игрока")).toBe(true);
    await vi.advanceTimersByTimeAsync(5500);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-button");
  });

  test("выдержка статуса: за время ожидания появился решающий блок — идём в quit-флоу", async () => {
    plantMark();
    playButton();
    enableOnSearch();
    // 5 секунд — «Играть» на месте, но мы её не трогаем (умерший почти
    // наверняка ещё в игре, сайт просто ещё не знает).
    await vi.advanceTimersByTimeAsync(5000);
    expect(clicked()).toHaveLength(0);
    // Сайт узнал: решающий блок. Машина идёт по quit-пути, не по «Играть».
    decideBlock();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");
  });

  test("выдержка не нужна, если решающий блок уже видели: игрок разрулил его сам", async () => {
    // Мутант «decideSeen не ставится»: viewer-мост зря ждал бы 8 секунд
    // после того, как статус игрока УЖЕ был известен и разрешён человеком.
    plantMark();
    decideBlock();
    enableOnSearch(); // проба ушла, машина ждёт вердикта
    document.body.innerHTML = ""; // игрок сам вышел из игры быстрее нас
    playButton();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(500);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-button");
  });

  test("самолечение: вечный лоадер вместо «Играть» → один reload с перевзводом моста", async () => {
    plantMark();
    playLoader();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(5000);
    expect(vi.mocked(jamReload.run)).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4000);
    expect(vi.mocked(jamReload.run)).toHaveBeenCalledTimes(1);
    expect(warnHas("зажата лоадером")).toBe(true);
    const raw = sessionStorage.getItem(POSTGAME_PENDING_KEY);
    expect(raw, "мост перевзведён до перезагрузки").not.toBeNull();
    const mark = JSON.parse(raw as string);
    expect(mark.reloaded).toBe(true);
  });

  test("самолечение одноразовое: мост после перезагрузки второй reload не получает", async () => {
    plantMark(0, { reloaded: true });
    playLoader();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(9000);
    expect(vi.mocked(jamReload.run)).not.toHaveBeenCalled();
    expect(warnHas("не вернулась и после перезагрузки")).toBe(true);
  });

  test("настройка: модалку подтверждения можно оставить игроку", async () => {
    plantMark();
    decideBlock();
    history.replaceState(null, "", "/game-search");
    postgameSearchFeature.enable({
      settings: {
        postgame_requeue_enabled: true,
        postgame_skip_confirm_enabled: false,
      } as Settings,
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");

    // Модалка открыта — машина ЖДЁТ человека, не кликает.
    confirmQuitModal();
    await vi.advanceTimersByTimeAsync(5000);
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(5000);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");
    expect(
      vi.mocked(showToast).mock.calls.some((c) => String(c[0]).includes("Подтвердите выход")),
    ).toBe(true);
    // Обычный 30-секундный дедлайн НЕ убивает ожидание человека.
    await vi.advanceTimersByTimeAsync(25_000);
    domSubscriber?.();
    expect(warnHas("эпизод не завершился")).toBe(false);

    // Игрок подтвердил сам: модалки и блока нет, рисуется «Играть».
    document.body.innerHTML = "";
    playButton();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(1500);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-button");
  });

  test("ожидание модалки в фоне не крутит горячий цикл (ревью, раунд 3)", async () => {
    // Мутант «hidden планирует по БАЗОВОМУ дедлайну»: после 30 с задержка
    // уходит в минус, кламцается в 50 мс — 20 тиков/с до конца ожидания.
    plantMark();
    decideBlock();
    confirmQuitModal();
    history.replaceState(null, "", "/game-search");
    postgameSearchFeature.enable({
      settings: {
        postgame_requeue_enabled: true,
        postgame_skip_confirm_enabled: false,
      } as Settings,
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(infoHas("ждём подтверждения")).toBe(true);

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    // Тики считаем по обращениям к DOM: латчи логов молчат со второго раза,
    // а таймер всегда один — оба «счётчика» слепы к горячему циклу.
    const qs = vi.spyOn(document, "querySelector");
    try {
      // Уже за базовым дедлайном: тут мутант и разгоняется.
      await vi.advanceTimersByTimeAsync(31_000);
      qs.mockClear();
      domSubscriber?.(); // фоновая мутация сеет тик
      await vi.advanceTimersByTimeAsync(5_000);
      expect(
        qs.mock.calls.length,
        "в фоне машина не должна тикать десятки раз в секунду",
      ).toBeLessThan(10);
    } finally {
      qs.mockRestore();
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
    }
  });

  test("игрок закрыл модалку сам — не переоткрываем её (ревью, раунд 3)", async () => {
    // Мутант «сброс waitingForConfirm без проверки decide»: машина заново
    // кликала «Покинуть игру» и переоткрывала отвергнутое окно.
    plantMark();
    decideBlock();
    history.replaceState(null, "", "/game-search");
    postgameSearchFeature.enable({
      settings: {
        postgame_requeue_enabled: true,
        postgame_skip_confirm_enabled: false,
      } as Settings,
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked().length).toBe(1); // наш «Покинуть игру»
    confirmQuitModal();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(500);

    // Игрок закрыл модалку крестиком: решающий блок остался — он передумал.
    document.querySelector(".confirmQuit")?.remove();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(5_000);
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(clicked().length, "второго клика по «Покинуть игру» быть не должно").toBe(1);
    expect(warnHas("отменён игроком")).toBe(true);
  });

  test("смена настройки на лету будит машину, стоящую у модалки", async () => {
    plantMark();
    decideBlock();
    history.replaceState(null, "", "/game-search");
    const manual = {
      settings: {
        postgame_requeue_enabled: true,
        postgame_skip_confirm_enabled: false,
      } as Settings,
    };
    postgameSearchFeature.enable(manual);
    await vi.advanceTimersByTimeAsync(200);
    confirmQuitModal();
    domSubscriber?.();
    // Даём истечь ВСЕМ хвостовым таймерам (после quit-клика стоит 1.3 с):
    // иначе «пробуждение» пришло бы от них, и тест был бы вакуумным.
    await vi.advanceTimersByTimeAsync(3_000);
    const beforeFlip = clicked().length;

    // Игрок передумал и включил автопропуск, страница при этом статична.
    postgameSearchFeature.update?.({
      settings: {
        postgame_requeue_enabled: true,
        postgame_skip_confirm_enabled: true,
      } as Settings,
    });
    // Секунды достаточно: пробудить обязан сам update(), а не дедлайн (150 с).
    await vi.advanceTimersByTimeAsync(1_000);
    expect(clicked().length).toBe(beforeFlip + 1);
    expect(clicked().at(-1)?.className).toBe("confirmQuit__content-btn");
  });

  test("счёт «лоадер висит подряд» обнуляется на каждой фазе, а не копится", async () => {
    // Мутант «loaderSince не сбрасывается в decide/confirm»: транзиентные
    // лоадеры разных фаз складываются и дают преждевременную перезагрузку
    // посреди легитимного quit-флоу (ревью 07.08.2026, раунд 3).
    plantMark();
    playLoader();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(5_000); // лоадер коннекта: 5 с из 8
    expect(vi.mocked(jamReload.run)).not.toHaveBeenCalled();

    // Сайт узнал статус: решающий блок. Счёт лоадера обязан обнулиться.
    document.body.innerHTML = "";
    decideBlock();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");

    // Лоадер quit-POST: ещё 5 с. Суммарно 10 с — мутант перезагрузил бы.
    document.body.innerHTML = "";
    playLoader();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(vi.mocked(jamReload.run)).not.toHaveBeenCalled();
  });

  test("счёт лоадера обнуляется и после модалки подтверждения", async () => {
    plantMark();
    playLoader();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(5_000);

    document.body.innerHTML = "";
    confirmQuitModal();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked().at(-1)?.className).toBe("confirmQuit__content-btn");

    document.body.innerHTML = "";
    playLoader();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(vi.mocked(jamReload.run)).not.toHaveBeenCalled();
  });

  test("сторож: живой матч в другой вкладке — из игры не выходим (блокер A)", async () => {
    vi.mocked(sendRuntime).mockResolvedValueOnce({ live: true });
    plantMark();
    decideBlock();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(300);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("в другой вкладке идёт ваш матч")).toBe(true);
    // Терминально: решающий блок больше не трогаем до нового моста.
    await vi.advanceTimersByTimeAsync(5000);
    domSubscriber?.();
    expect(clicked()).toHaveLength(0);
  });

  test("сторож: канал мёртв (undefined) — fail-open, явный клик игрока важнее", async () => {
    vi.mocked(sendRuntime).mockResolvedValueOnce(undefined);
    plantMark();
    decideBlock();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");
  });

  test("сторож: ответ завис — таймаут канала, машина не умирает молча", async () => {
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(() => {}));
    plantMark();
    decideBlock();
    enableOnSearch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(clicked()).toHaveLength(0);
    // 3с таймаут + собственное пробуждение: fail-open и клик.
    await vi.advanceTimersByTimeAsync(3000);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");
  });

  test("замершая страница: дедлайн истекает сам, без мутаций, с тостом", () => {
    plantMark();
    enableOnSearch(); // на странице вообще нет ни блока, ни кнопки
    vi.advanceTimersByTime(31_000);
    expect(warnHas("эпизод не завершился за 30 с")).toBe(true);
    expect(vi.mocked(showToast).mock.calls.some((c) => String(c[0]).includes("вручную"))).toBe(
      true,
    );
  });

  test("фоновая вкладка не кликает, но дедлайн истекает и в фоне", () => {
    plantMark();
    decideBlock();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    try {
      enableOnSearch();
      vi.advanceTimersByTime(5000);
      domSubscriber?.();
      expect(clicked()).toHaveLength(0);
      expect(infoHas("вкладка в фоне")).toBe(true);
      vi.advanceTimersByTime(31_000);
      expect(warnHas("эпизод не завершился")).toBe(true);
    } finally {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
    }
  });

  test("ответчик пробы: живой матч ⇔ позитивные доказательства идущей игры", async () => {
    postgameSearchFeature.enable(ctx);
    const probe = async () =>
      (await messageHandler?.({ type: "postgame_live_probe" })) as { live: boolean };

    // Идущая стадия с текстом — живой.
    document.body.innerHTML = `<div class="stage"><div class="stage__name">Ночь</div></div>`;
    expect((await probe()).live).toBe(true);
    // Набор игроков — живой (увод сломал бы лобби остальным).
    document.body.innerHTML = `<div class="new-stage"><div class="new-stage__name">Идет набор</div></div>`;
    expect((await probe()).live).toBe(true);
    // Экран победы — НЕ живой: quit только что доигравшего безопасен.
    document.body.innerHTML = "";
    endedScreen("ended ended-mafia");
    expect((await probe()).live).toBe(false);
    // Мёртвая комната (экран ошибки, кейс vendettka) — НЕ живой: залежавшаяся
    // вкладка не имеет права блокировать легитимный выход умершего.
    document.body.innerHTML = `<div class="error"><div class="error__main-buttons"></div></div>`;
    expect((await probe()).live).toBe(false);
    // Зритель — НЕ живой (в т.ч. stream window).
    document.body.innerHTML = `<div class="stage"><div class="stage__name">День</div></div>`;
    history.replaceState(null, "", "/game?role=viewer&game_id=1");
    expect((await probe()).live).toBe(false);
    // Не игровая страница — НЕ живой.
    history.replaceState(null, "", "/game-search");
    document.body.innerHTML = `<div class="stage"><div class="stage__name">День</div></div>`;
    expect((await probe()).live).toBe(false);
  });

  test("SPA-вход на поиск потребляет мост, смена страницы сбрасывает эпизод", () => {
    postgameSearchFeature.enable(ctx); // мы в комнате
    plantMark();
    history.replaceState(null, "", "/game-search");
    decideBlock();
    domSubscriber?.();
    expect(infoHas("мост «В поиск» из комнаты")).toBe(true);
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY)).toBeNull();

    history.replaceState(null, "", "/");
    document.body.innerHTML = "";
    domSubscriber?.();
    expect(infoHas("эпизод «В поиск» сброшен: смена страницы")).toBe(true);
    // Возврат на поиск БЕЗ нового моста: машина обязана быть мёртвой.
    // Мутант «armed переживает смену маршрута» кликал бы по решающему блоку.
    history.replaceState(null, "", "/game-search");
    vi.mocked(safeClick).mockClear();
    decideBlock();
    vi.advanceTimersByTime(2000);
    domSubscriber?.();
    expect(clicked()).toHaveLength(0);
  });
});

describe("панель очередей у кнопки", () => {
  /** Ответ сервиса очередей — как на живом /api/search. */
  function serveQueues(standard: number): ReturnType<typeof vi.fn> {
    return vi.fn(async () => ({
      ok: true,
      json: async () => ({ queues: { standard: { players: standard } } }),
    }));
  }

  test.each([1, 3, 5] as const)("только автообновление раз в %i с: даже 9 не дают регистрации", async seconds => {
    const fetcher = serveQueues(9);
    vi.stubGlobal("fetch", fetcher);
    endedScreen();
    postgameSearchFeature.enable({ settings: { ...ctx.settings, postgame_auto_refresh: true,
      postgame_refresh_seconds: seconds, postgame_mode: "standard" } });
    await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY)).toBeNull();
    postgameSearchFeature.disable();
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test("ждёт девятого именно в отмеченной очереди, один переход", async () => {
    let standard = 8;
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({
      queues: { standard: { players: standard }, prime: { players: 9 } },
    }) }));
    vi.stubGlobal("fetch", fetcher);
    endedScreen();
    postgameSearchFeature.enable({ settings: { ...ctx.settings, postgame_auto_at_nine: true,
      postgame_refresh_seconds: 1, postgame_mode: "standard" } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY)).toBeNull();
    standard = 9;
    await vi.advanceTimersByTimeAsync(1000);
    expect(JSON.parse(sessionStorage.getItem(POSTGAME_PENDING_KEY)!)).toMatchObject({ auto: true, mode: "standard" });
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  test("ручной запуск не останавливает отдельное автообновление видимой панели", async () => {
    const fetcher = serveQueues(4);
    vi.stubGlobal("fetch", fetcher);
    endedScreen();
    postgameSearchFeature.enable({ settings: { ...ctx.settings, postgame_auto_refresh: true } });
    await vi.advanceTimersByTimeAsync(1);
    document.getElementById(BUTTON_ID)!.click();
    // В jsdom переход не происходит: наблюдаем ту же панель, как при отмене.
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test("авторегистрация не выходит из игры при неизвестном состоянии соседних вкладок", async () => {
    vi.mocked(sendRuntime).mockResolvedValueOnce(undefined);
    history.replaceState(null, "", "/game-search");
    plantMark(0, { auto: true, mode: "prime" });
    decideBlock();
    postgameSearchFeature.enable({ settings: { ...ctx.settings, postgame_auto_at_nine: true, postgame_mode: "prime" } });
    await vi.advanceTimersByTimeAsync(4000);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("не удалось проверить")).toBe(true);
  });

  test("выбирает Prime перед снятием другой галочки и нажимает «Играть» только после проверки", async () => {
    history.replaceState(null, "", "/game-search");
    plantMark(0, { mode: "prime" });
    playButton();
    const modes = document.createElement("div");
    modes.className = "p-play__profile-modes";
    modes.innerHTML = ["Обычный", "Prime"].map((title, i) =>
      `<label class="p-play__profile-modes-item"><input type="checkbox" ${i ? "" : "checked"} class="p-play__profile-modes-input"><span class="p-play__profile-modes-name">${title}</span></label>`,
    ).join("");
    document.body.append(modes);
    const [regular, prime] = modes.querySelectorAll("label");
    postgameSearchFeature.enable({ settings: { ...ctx.settings, postgame_mode: "prime" } });
    await vi.advanceTimersByTimeAsync(8100);
    expect(clicked()).toEqual([prime]);
    prime.querySelector("input")!.checked = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(clicked()).toEqual([prime, regular]);
    regular.querySelector("input")!.checked = false;
    await vi.advanceTimersByTimeAsync(250);
    expect(clicked()[2]).toBe(document.querySelector(".p-play__profile-button"));
  });

  test("быстрая смена режима: старый выбор не уходит до записи storage", async () => {
    let finish!: () => void;
    vi.mocked(setSettings).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    endedScreen();
    postgameSearchFeature.enable(ctx);
    const input = document.getElementById(QUEUES_ID)!.querySelectorAll("input")[2];
    input.checked = true;
    input.onchange!.call(input, { isTrusted: true } as Event);
    const go = document.getElementById(BUTTON_ID)!;
    go.click();
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY)).toBeNull();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    go.click();
    expect(JSON.parse(sessionStorage.getItem(POSTGAME_PENDING_KEY)!)).toMatchObject({ mode: "prime", auto: false });
  });

  const autoRating = { settings: { ...ctx.settings, postgame_auto_at_nine: true,
    postgame_auto_refresh: true, postgame_refresh_seconds: 1, postgame_mode: "polite" } } as const;

  function ratingSelected(): void {
    document.body.innerHTML = `<div class="p-play__profile-modes">
      <label class="p-play__profile-modes-item"><input type="checkbox" checked class="p-play__profile-modes-input">
        <span class="p-play__profile-modes-name">Рейтинг</span></label></div>`;
    playButton();
  }

  test("«Авто при 9»: после выхода нажимает «Играть», даже если стол уже собрался", async () => {
    let players = 9;
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ queues: { polite: { players } } }) }));
    vi.stubGlobal("fetch", fetcher);
    playerTile(true, "state-killed");
    postgameSearchFeature.enable(autoRating);
    await vi.advanceTimersByTimeAsync(1);
    expect(JSON.parse(sessionStorage.getItem(POSTGAME_PENDING_KEY)!)).toMatchObject({ auto: true, mode: "polite" });
    postgameSearchFeature.disable();

    players = 0;
    history.replaceState(null, "", "/game-search");
    document.body.innerHTML = "";
    decideBlock();
    postgameSearchFeature.enable(autoRating);
    await vi.advanceTimersByTimeAsync(100);
    confirmQuitModal();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(600);
    ratingSelected();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(100);
    expect(clicked().map(c => c.textContent)).toEqual(["Покинуть игру", "Покинуть лобби", "Играть"]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("«Авто при 9»: перед «Играть» по-прежнему проверяет матч в другой вкладке", async () => {
    vi.mocked(sendRuntime).mockResolvedValueOnce({ live: true });
    history.replaceState(null, "", "/game-search");
    plantMark(0, { auto: true, mode: "polite" });
    ratingSelected();
    postgameSearchFeature.enable(autoRating);
    await vi.advanceTimersByTimeAsync(9000);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("матч в другой вкладке")).toBe(true);
  });

  test("«Авто при 9»: смена режима во время перехода отменяет поиск", async () => {
    history.replaceState(null, "", "/game-search");
    plantMark(0, { auto: true, mode: "standard" });
    ratingSelected();
    postgameSearchFeature.enable(autoRating);
    await vi.advanceTimersByTimeAsync(9000);
    expect(clicked()).toHaveLength(0);
    expect(warnHas("настройки очереди изменились")).toBe(true);
  });

  test("появляется и исчезает вместе с кнопкой", async () => {
    vi.stubGlobal("fetch", serveQueues(3));
    endedScreen("ended ended-mafia");
    postgameSearchFeature.enable(ctx);
    const panel = document.getElementById(QUEUES_ID);
    expect(panel).not.toBeNull();
    await vi.waitFor(() => expect(panel!.textContent).toContain("Обычный 3"));

    document.body.innerHTML = "";
    domSubscriber?.();
    expect(document.getElementById(QUEUES_ID), "кнопки нет — и панели нет").toBeNull();
    vi.unstubAllGlobals();
  });

  test("нажатие даёт отклик, а не тихо блокирует кнопку", async () => {
    // Цифры при повторной загрузке те же, и без смены подписи человек не
    // понимает, сработал ли клик.
    let release: (() => void) | null = null;
    vi.stubGlobal("fetch", vi.fn(async () => {
      await new Promise<void>((r) => (release = r));
      return { ok: true, json: async () => ({ queues: { standard: { players: 5 } } }) };
    }));
    endedScreen("ended ended-mafia");
    postgameSearchFeature.enable(ctx);
    const refresh = document.querySelector<HTMLButtonElement>(`#${QUEUES_ID} button`)!;
    await vi.waitFor(() => expect(release).not.toBeNull());
    expect(refresh.textContent, "во время запроса подпись меняется").toBe("Обновляю…");
    expect(refresh.disabled).toBe(true);

    release!();
    await vi.waitFor(() => expect(refresh.disabled).toBe(false));
    expect(refresh.textContent).toContain("Обновить");
    vi.unstubAllGlobals();
  });

  test("панель сняли во время запроса — в неё уже не пишем", async () => {
    // Игрок ушёл со страницы конца игры, пока летел ответ. Запись в снятый
    // узел бесполезна, а следующий показ грузит заново.
    let release: (() => void) | null = null;
    vi.stubGlobal("fetch", vi.fn(async () => {
      await new Promise<void>((r) => (release = r));
      return { ok: true, json: async () => ({ queues: { standard: { players: 7 } } }) };
    }));
    endedScreen("ended ended-mafia");
    postgameSearchFeature.enable(ctx);
    const panel = document.getElementById(QUEUES_ID)!;
    await vi.waitFor(() => expect(release).not.toBeNull());

    document.body.innerHTML = "";
    domSubscriber?.();
    release!();
    // Ответ доезжает через несколько микрозадач (fetch → json → разбор):
    // двух await не хватало, и тест проходил даже без защиты.
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(panel.textContent, "в снятую панель ничего не дописано").not.toContain("Обычный 7");
    vi.unstubAllGlobals();
  });

  test("кнопка обновления подписана словом, а не одним значком", async () => {
    // Глиф рисуется системным шрифтом и на части машин выходит квадратиком —
    // промахнуться по единственной кнопке панели нельзя.
    vi.stubGlobal("fetch", serveQueues(1));
    endedScreen("ended ended-mafia");
    postgameSearchFeature.enable(ctx);
    const refresh = document.querySelector<HTMLButtonElement>(`#${QUEUES_ID} button`)!;
    // В покое, а не во время первой загрузки: там подпись своя.
    await vi.waitFor(() => expect(refresh.disabled).toBe(false));
    expect(refresh.textContent).toMatch(/Обновить/);
    vi.unstubAllGlobals();
  });
});

describe("плашки не лезут на камеры (скриншот 12.08.2026)", () => {
  test("очереди и кнопка стоят В ОДНОЙ строке, а не друг над другом", async () => {
    // Отдельная панель висела на 62px выше кнопки и на экранах пониже
    // садилась прямо на плитки игроков. Одна строка занимает ту же свободную
    // полосу, что и сама кнопка.
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ queues: { standard: { players: 1 } } }),
    })));
    endedScreen("ended ended-mafia");
    postgameSearchFeature.enable(ctx);

    const bar = document.getElementById(BAR_ID)!;
    expect(bar, "общая полоса существует").not.toBeNull();
    expect(document.getElementById(QUEUES_ID)?.parentElement).toBe(bar);
    expect(document.getElementById(BUTTON_ID)?.parentElement).toBe(bar);
    // Ни у панели, ни у кнопки своего позиционирования быть не должно —
    // иначе они снова разъедутся по высоте.
    expect(document.getElementById(QUEUES_ID)!.style.position).toBe("");
    expect(document.getElementById(BUTTON_ID)!.style.position).toBe("");
    vi.unstubAllGlobals();
  });

  test("полоса исчезает вместе с содержимым", async () => {
    // Пустой fixed-контейнер невидим, но перехватывал бы клики по игре.
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ queues: { standard: { players: 1 } } }),
    })));
    const screen = endedScreen("ended ended-mafia");
    postgameSearchFeature.enable(ctx);
    expect(document.getElementById(BAR_ID)).not.toBeNull();

    // Убираем ТОЛЬКО экран конца игры: стирать весь DOM нельзя — полоса
    // исчезала бы заодно, и тест проходил бы без всякой уборки.
    screen.remove();
    domSubscriber?.();
    expect(document.getElementById(BAR_ID), "пустой полосы на экране не остаётся").toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("postgame: cancellation and overlapping UI regressions", () => {
  test("old false live-match reply cannot override a fresh pending episode", async () => {
    let oldReply!: (value: { live: boolean }) => void;
    let newReply!: (value: { live: boolean }) => void;
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(resolve => { oldReply = resolve; }));
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(resolve => { newReply = resolve; }));
    plantMark(); decideBlock(); enableOnSearch(); await vi.advanceTimersByTimeAsync(0);
    postgameSearchFeature.disable(); document.body.innerHTML = "";
    plantMark(); decideBlock(); enableOnSearch(); await vi.advanceTimersByTimeAsync(0);
    oldReply({ live: false }); await vi.advanceTimersByTimeAsync(100);
    expect(clicked()).toHaveLength(0);
    newReply({ live: true }); await vi.advanceTimersByTimeAsync(100);
    expect(clicked()).toHaveLength(0); expect(warnHas("в другой вкладке идёт ваш матч")).toBe(true);
  });

  test("old true reply cannot replace a current false verdict and block a legitimate exit", async () => {
    let oldReply!: (value: { live: boolean }) => void;
    let newReply!: (value: { live: boolean }) => void;
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(resolve => { oldReply = resolve; }));
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(resolve => { newReply = resolve; }));
    plantMark(); decideBlock(); enableOnSearch(); await vi.advanceTimersByTimeAsync(0);
    postgameSearchFeature.disable(); document.body.innerHTML = "";
    plantMark(); decideBlock(); enableOnSearch(); await vi.advanceTimersByTimeAsync(0);
    newReply({ live: false }); await vi.advanceTimersByTimeAsync(100);
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");
    oldReply({ live: true }); await vi.advanceTimersByTimeAsync(100);
    expect(warnHas("в другой вкладке идёт ваш матч")).toBe(false);
    confirmQuitModal(); domSubscriber?.(); await vi.advanceTimersByTimeAsync(300);
    expect(clicked().at(-1)?.className).toBe("confirmQuit__content-btn");
  });

  test("a late live-match reply after disable cannot recreate a decision timer", async () => {
    let reply!: (value: { live: boolean }) => void;
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
    plantMark(); decideBlock(); enableOnSearch(); await vi.advanceTimersByTimeAsync(0);
    postgameSearchFeature.disable(); expect(vi.getTimerCount()).toBe(0);
    reply({ live: false }); await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0); expect(clicked()).toHaveLength(0);
  });

  test("stale room button cannot navigate after the ended screen changes before a DOM tick", () => {
    endedScreen(); postgameSearchFeature.enable(ctx);
    const button = document.getElementById(BUTTON_ID)!;
    document.querySelector(".roller")!.remove(); runningStage();
    button.click();
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY)).toBeNull();
    expect(document.getElementById(BUTTON_ID)).toBeNull();
  });

  test("stale room button rechecks its route before writing a handoff", () => {
    endedScreen(); postgameSearchFeature.enable(ctx); const button = document.getElementById(BUTTON_ID)!;
    history.replaceState(null, "", "/profile/7"); button.click();
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY)).toBeNull();
  });

  test("a setting change invalidates a still-mounted button before the next DOM tick", () => {
    endedScreen(); postgameSearchFeature.enable(ctx); const button = document.getElementById(BUTTON_ID)!;
    postgameSearchFeature.update?.({ settings: { postgame_requeue_enabled: false } as Settings }); button.click();
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY)).toBeNull();
  });

  test("an unrelated modal remains a stop gate beside the expected confirm", async () => {
    plantMark(); confirmQuitModal(); foreignModal(); enableOnSearch();
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked()).toHaveLength(0); expect(warnHas("открыта модалка сайта")).toBe(true);
  });

  test("an unrelated modal remains a stop gate beside the in-progress modal", async () => {
    plantMark(); inProgressModal(); foreignModal(); enableOnSearch();
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked()).toHaveLength(0); expect(warnHas("открыта модалка сайта")).toBe(true);
  });

  test("an expected modal's wrapper does not hide another nested alert", async () => {
    plantMark(); confirmQuitModal(); const confirm = document.querySelector(".confirmQuit")!;
    foreignModal(); const wrapper = document.body.lastElementChild!; wrapper.appendChild(confirm);
    foreignModal(); wrapper.appendChild(document.body.lastElementChild!);
    enableOnSearch(); await vi.advanceTimersByTimeAsync(200);
    expect(clicked()).toHaveLength(0); expect(warnHas("открыта модалка сайта")).toBe(true);
  });
});

describe("postgame: final exit authorization", () => {
  test.each(["pointerdown", "keydown"])("Firefox: %s до ответа фона запускает паузу перед подтверждением", async type => {
    extensionUrl.mockReturnValueOnce("moz-extension://test/");
    let answer!: (ok: boolean) => void;
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    plantMark();
    decideBlock();
    history.replaceState(null, "", "/game-search");
    const add = vi.spyOn(document, "addEventListener");
    const pending = postgameSearchFeature.enable(ctx);
    const listener = add.mock.calls.find(([name, , capture]) => name === type && capture === true)?.[1];
    add.mockRestore();
    await vi.advanceTimersByTimeAsync(500);
    expect(listener).toBeTypeOf("function");
    (listener as EventListener)({ isTrusted: true, target: document.querySelector(".p-play__profile-quit") } as Event);
    confirmQuitModal();
    answer(true);
    await pending;
    await vi.advanceTimersByTimeAsync(1900);
    expect(clicked()).toHaveLength(0);
    expect(infoHas("игрок только что действовал сам")).toBe(true);
    await vi.advanceTimersByTimeAsync(600);
    expect(clicked().at(-1)?.className).toBe("confirmQuit__content-btn");
  });

  test.each([
    ["pointerdown", "до ответа"],
    ["keydown", "до ответа"],
    ["pointerdown", "после ответа"],
    ["keydown", "после ответа"],
    ["pointerdown", "между тиками"],
  ])("Firefox: закрытие подтверждения (%s, %s) отменяет выход", async (type, when) => {
    extensionUrl.mockReturnValueOnce("moz-extension://test/");
    let answer!: (ok: boolean) => void;
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    plantMark();
    decideBlock();
    history.replaceState(null, "", "/game-search");
    const add = vi.spyOn(document, "addEventListener");
    const pending = postgameSearchFeature.enable(ctx);
    const listener = add.mock.calls.find(([name, , capture]) => name === type && capture === true)?.[1] as EventListener;
    add.mockRestore();
    const opening: Pick<Event, "isTrusted" | "target"> = {
      isTrusted: true, target: document.querySelector(".p-play__profile-quit"),
    };
    listener(opening as Event);
    if (when !== "между тиками") confirmQuitModal();
    if (when !== "до ответа") {
      answer(true);
      await pending;
    }
    if (when === "между тиками") confirmQuitModal();
    const modal = document.querySelector(".confirmQuit")!;
    const close = document.createElement("button");
    modal.append(close);
    const event: Pick<Event, "isTrusted" | "target"> = { isTrusted: true, target: type === "keydown" ? document : close };
    listener(event as Event);
    modal.remove();
    if (when === "до ответа") {
      answer(true);
      await pending;
    }
    await vi.advanceTimersByTimeAsync(5000);
    domSubscriber?.();
    expect(sessionStorage.getItem(POSTGAME_PENDING_KEY)).toBeNull();
    expect(clicked()).toHaveLength(0);
  });

  test("Firefox: отключение во время проверки платформы не оставляет таймер или подписку", async () => {
    extensionUrl.mockReturnValueOnce("moz-extension://test/");
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(() => {}));
    const pending = postgameSearchFeature.enable(ctx);
    postgameSearchFeature.disable();
    expect(vi.getTimerCount()).toBe(0);
    await pending;
    expect(domSubscriber).toBeNull();
    expect(messageHandler).toBeNull();
  });

  test("Firefox: если фон завис, выход остаётся ручным", async () => {
    extensionUrl.mockReturnValueOnce("moz-extension://test/");
    vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(() => {}));
    plantMark();
    inProgressModal();
    history.replaceState(null, "", "/game-search");
    const pending = postgameSearchFeature.enable(ctx);
    await vi.advanceTimersByTimeAsync(2000);
    await pending;
    expect(infoHas("ждём решения")).toBe(true);
    expect(clicked()).toHaveLength(0);
  });

  test.each([false, undefined, true])("Firefox: поддержка автоматического выхода %s", async supported => {
    extensionUrl.mockReturnValueOnce("moz-extension://test/");
    vi.mocked(sendRuntime).mockResolvedValueOnce(supported);
    plantMark();
    confirmQuitModal();
    history.replaceState(null, "", "/game-search");
    const saved = { settings: { ...ctx.settings, postgame_skip_confirm_enabled: true } };
    await postgameSearchFeature.enable(saved);
    expect(sendRuntime).toHaveBeenCalledWith({ type: "postgame_auto_exit_supported" });
    postgameSearchFeature.update?.(saved);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved.settings.postgame_skip_confirm_enabled).toBe(true);
    expect(clicked().length > 0).toBe(supported === true);
    if (!supported) expect(infoHas("ждём подтверждения")).toBe(true);
  });

  test.each([
    ["confirm quit", () => confirmQuitModal()],
    ["in-progress game", () => inProgressModal()],
  ] as const)("%s rechecks the live-match verdict after a long manual confirmation", async (_name, showModal) => {
    let reply!: (value: { live: boolean }) => void;
    vi.mocked(sendRuntime).mockReset()
      .mockResolvedValue({ live: false })
      .mockResolvedValueOnce({ live: false })
      .mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
    plantMark();
    decideBlock();
    history.replaceState(null, "", "/game-search");
    postgameSearchFeature.enable({
      settings: {
        postgame_requeue_enabled: true,
        postgame_skip_confirm_enabled: false,
      } as Settings,
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked()).toHaveLength(1);
    expect(clicked()[0].className).toBe("p-play__profile-quit");
    showModal();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(clicked()).toHaveLength(1);

    // A new match can begin in another tab while the user is deciding.
    // The old quit verdict has expired, so update must await a new reply.
    postgameSearchFeature.update?.({
      settings: {
        postgame_requeue_enabled: true,
        postgame_skip_confirm_enabled: true,
      } as Settings,
    });
    await vi.advanceTimersByTimeAsync(400);
    expect(sendRuntime).toHaveBeenCalledTimes(2);
    expect(clicked()).toHaveLength(1);
    reply({ live: true });
    await vi.advanceTimersByTimeAsync(200);
    expect(clicked()).toHaveLength(1);
    expect(warnHas("в другой вкладке идёт ваш матч")).toBe(true);
  });
});

describe("postgame: prepared search after a finished match", () => {
  let nextGame = 700_000;
  let port: DirectPostgamePort;

  const mark = (): Record<string, unknown> | null => {
    const raw = sessionStorage.getItem(POSTGAME_PENDING_KEY);
    return raw ? JSON.parse(raw) as Record<string, unknown> : null;
  };
  const button = (): HTMLButtonElement => document.getElementById(BUTTON_ID) as HTMLButtonElement;
  const result = (state: string, signalAt: number): void => {
    notePostgameDirectResult(state, signalAt, Date.now(), Date.now());
  };
  const prepareFinished = (options: Partial<Settings> = {}): number => {
    history.replaceState(null, "", `/game?game_id=${++nextGame}`);
    endedScreen();
    postgameSearchFeature.enable({ settings: { ...ctx.settings, ...options } as Settings });
    return Date.now();
  };
  const landOnSearch = (): void => {
    window.dispatchEvent(new Event("pagehide"));
    postgameSearchFeature.disable();
    document.body.innerHTML = "";
    decideBlock();
    playButton();
    history.replaceState(null, "", "/game-search");
    postgameSearchFeature.enable(ctx);
  };

  beforeEach(() => {
    vi.mocked(sendRuntime).mockReset().mockResolvedValue({ live: false });
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => new AbortController().signal);
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, json: async () => ({ queues: { standard: { players: 1 } } }),
    })));
    port = {
      prepare: vi.fn(), cancel: vi.fn(), start: vi.fn(() => true),
      resume: vi.fn(), enterGame: vi.fn(() => true), handoff: vi.fn(),
    };
    setDirectPostgamePort(port);
  });
  afterEach(() => {
    postgameSearchFeature.disable();
    setDirectPostgamePort(null);
    vi.unstubAllGlobals();
  });

  test("Firefox Android: бэкап с автоподтверждением не разрешает прямой выход", async () => {
    extensionUrl.mockReturnValueOnce("moz-extension://test/");
    vi.mocked(sendRuntime).mockResolvedValueOnce(false);
    history.replaceState(null, "", `/game?game_id=${++nextGame}`);
    endedScreen();
    const saved = { settings: { ...ctx.settings, postgame_skip_confirm_enabled: true } };
    await postgameSearchFeature.enable(saved);
    postgameSearchFeature.update?.(saved);
    domSubscriber?.();
    expect(button()).toBeTruthy();
    expect(port.prepare).not.toHaveBeenCalled();
    expect(canPostgameDirectAct(Date.now(), "quit")).toBe(false);
  });

  test("finished screen only prepares a connection; an explicit click starts the flow", async () => {
    const signalAt = prepareFinished();
    domSubscriber?.();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(100);
    expect(port.prepare).toHaveBeenCalledTimes(1);
    expect(port.start).not.toHaveBeenCalled();
    expect(sendRuntime).not.toHaveBeenCalled();
    expect(mark()).toBeNull();
    button().click();
    expect(port.start).toHaveBeenCalledExactlyOnceWith(signalAt + 100);
    expect(mark()).toMatchObject({ issuedAt: signalAt + 100 });
    expect(mark()?.direct).toBeUndefined();
    expect(button().disabled).toBe(true);
    button().click();
    expect(port.start).toHaveBeenCalledTimes(1);
  });

  test.each(["viewer", "viewer on the finished screen", "eliminated", "manual confirmation", "unknown identity"])(
    "%s keeps the existing handoff and never warms or starts fast search", scenario => {
      if (scenario === "viewer") history.replaceState(null, "", `/game?role=viewer&game_id=${++nextGame}`);
      else if (scenario === "viewer on the finished screen") {
        // Зритель досмотрел чужой матч: свой поиск может идти в другой вкладке.
        history.replaceState(null, "", `/game?role=viewer&game_id=${++nextGame}`);
        endedScreen();
      }
      else if (scenario === "eliminated") { playerTile(true, "state-killed"); runningStage(); }
      else endedScreen();
      const settings = { ...ctx.settings, postgame_skip_confirm_enabled: scenario !== "manual confirmation" } as Settings;
      postgameSearchFeature.enable({ settings });
      expect(button()).not.toBeNull();
      button().click();
      expect(port.prepare).not.toHaveBeenCalled();
      expect(port.start).not.toHaveBeenCalled();
      expect(mark()?.direct).toBeUndefined();
      expect(mark()?.issuedAt).toBe(Date.now());
    },
  );

  test("numeric DOM identity supports the site's plain /game route", () => {
    endedScreen();
    const game = document.createElement("div");
    game.setAttribute("data-game-id", String(++nextGame));
    document.body.append(game);
    postgameSearchFeature.enable(ctx);
    expect(port.prepare).toHaveBeenCalledOnce();
    button().click();
    expect(port.start).toHaveBeenCalledOnce();
  });

  test("conflicting route and DOM game ids do not prepare the unsafe path", () => {
    history.replaceState(null, "", `/game?game_id=${++nextGame}`);
    endedScreen();
    const game = document.createElement("div");
    game.setAttribute("data-game-id", String(nextGame + 1));
    document.body.append(game);
    postgameSearchFeature.enable(ctx);
    expect(port.prepare).not.toHaveBeenCalled();
    button().click();
    expect(port.start).not.toHaveBeenCalled();
  });

  test("a cold prepared client falls back before any direct quit is authorized", () => {
    vi.mocked(port.start).mockReturnValue(false);
    prepareFinished();
    button().click();
    expect(mark()?.direct).toBeUndefined();
    expect(port.cancel).toHaveBeenCalled();
    expect(sendRuntime).not.toHaveBeenCalled();
  });

  test("storage failure prevents a direct operation whose handoff could be lost", () => {
    prepareFinished();
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try { button().click(); expect(port.start).not.toHaveBeenCalled(); }
    finally { write.mockRestore(); }
  });

  test("quit grants persist quitting before the caller may send HTTP; each game gets one grant", async () => {
    const signalAt = prepareFinished();
    noteTrustedInput(); // initiating pointerdown belongs to this explicit click
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    expect(mark()).toMatchObject({ direct: true, stage: "quitting", signalAt });
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(false);
    expect(await canPostgameDirectAct(signalAt, "start")).toBe(false);
    expect(sendRuntime).toHaveBeenCalledTimes(1);
  });

  test.each(["query id", "DOM id", "finished screen", "hidden", "setting", "confirmation setting", "input"])(
    "late live:false cannot authorize quit after a change in %s", async change => {
      let reply!: (value: { live: boolean }) => void;
      vi.mocked(sendRuntime).mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
      const signalAt = prepareFinished();
      button().click();
      const authorization = canPostgameDirectAct(signalAt, "quit");
      if (change === "query id") history.replaceState(null, "", `/game?game_id=${++nextGame}`);
      if (change === "DOM id") {
        const game = document.createElement("div");
        game.setAttribute("data-game-id", String(nextGame + 1));
        document.body.append(game);
      }
      if (change === "finished screen") document.querySelector(".roller")!.remove();
      if (change === "hidden") Object.defineProperty(document, "hidden", { configurable: true, value: true });
      if (change === "setting") postgameSearchFeature.update?.({ settings: { ...ctx.settings, postgame_requeue_enabled: false } as Settings });
      if (change === "confirmation setting") postgameSearchFeature.update?.({ settings: { ...ctx.settings, postgame_skip_confirm_enabled: false } as Settings });
      if (change === "input") noteTrustedInput();
      reply({ live: false });
      expect(await authorization).toBe(false);
      expect(mark()?.stage).not.toBe("quitting");
      if (change === "hidden") Object.defineProperty(document, "hidden", { configurable: true, value: false });
    },
  );

  test("a live match in another tab denies direct quit", async () => {
    vi.mocked(sendRuntime).mockResolvedValueOnce({ live: true });
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(false);
    result("deferred", signalAt);
    expect(mark()).toBeNull();
    expect(port.cancel).toHaveBeenCalled();
    expect(clicked()).toHaveLength(0);
  });

  test("a silent live probe remains bounded and disable resolves pending authorization", async () => {
    vi.mocked(sendRuntime).mockImplementation(() => new Promise(() => {}));
    let signalAt = prepareFinished();
    button().click();
    const timed = canPostgameDirectAct(signalAt, "quit");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await timed).toBe(true); // same existing fail-open policy
    postgameSearchFeature.disable();
    document.body.innerHTML = "";
    signalAt = prepareFinished();
    button().click();
    const cancelled = canPostgameDirectAct(signalAt, "quit");
    postgameSearchFeature.disable();
    expect(await cancelled).toBe(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(vi.getTimerCount()).toBe(0);
  });

  test.each(["lost response", "quit-unknown"])("%s survives navigation as manual-only, without any repeat quit or search", async outcome => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    if (outcome === "quit-unknown") result(outcome, signalAt);
    landOnSearch();
    await vi.advanceTimersByTimeAsync(10_000);
    domSubscriber?.();
    expect(port.resume).not.toHaveBeenCalled();
    expect(clicked()).toHaveLength(0);
    expect(canPostgameDirectAct(signalAt, "resume")).toBe(false);
    expect(warnHas("результат выхода из игры неизвестен")).toBe(true);
    expect(mark()).toBeNull();
  });

  test("HTTP confirmation permits start only after another current authorization", async () => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    result("quit-confirmed", signalAt);
    expect(mark()).toMatchObject({ stage: "search", signalAt });
    vi.mocked(sendRuntime).mockResolvedValueOnce({ live: true });
    expect(await canPostgameDirectAct(signalAt, "start")).toBe(false);
    expect(sendRuntime).toHaveBeenCalledTimes(2);
    result("deferred", signalAt);
    expect(mark()).toBeNull();
  });

  test.each([false, true])("confirmed quit resumes safely after redirect (queue ACK=%s)", async queued => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    result("quit-confirmed", signalAt);
    if (queued) result("queued", signalAt);
    landOnSearch();
    expect(port.resume).toHaveBeenCalledExactlyOnceWith(signalAt, queued, nextGame);
    expect(clicked()).toHaveLength(0);
    expect(canPostgameDirectAct(signalAt, "resume")).toBe(true);
    postgameDirectResumeFinished("refused", signalAt);
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(clicked()).toHaveLength(0);
    expect(mark()).toBeNull();
  });

  test("deferred resume waits for foreground and does not authorize hidden work", async () => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    result("quit-confirmed", signalAt);
    landOnSearch();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    postgameDirectResumeFinished("deferred", signalAt);
    expect(canPostgameDirectAct(signalAt, "resume")).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(port.resume).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(300);
    expect(port.resume).toHaveBeenCalledTimes(2);
  });

  test.each(["found first", "ACK first"])("%s hands off the assigned game once", async order => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    result("quit-confirmed", signalAt);
    if (order === "ACK first") result("queued", signalAt);
    result("found", signalAt);
    await vi.advanceTimersByTimeAsync(50);
    expect(port.enterGame).toHaveBeenCalledTimes(1);
    expect(port.handoff).toHaveBeenCalledTimes(1);
    expect(mark()).toBeNull();
    result("queued", signalAt);
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(100);
    expect(port.enterGame).toHaveBeenCalledTimes(1);
    expect(port.resume).not.toHaveBeenCalled();
  });

  test("подтверждённая очередь: передача ДО навигации, уход в фон её не снимает", async () => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    result("quit-confirmed", signalAt);
    result("queued", signalAt);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(port.handoff).toHaveBeenCalledTimes(1);
    vi.mocked(port.cancel).mockClear();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    expect(port.cancel).not.toHaveBeenCalled();
  });

  test("истёкшее соединение на экране итога готовится заново — один раз за матч", async () => {
    prepareFinished();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(10);
    expect(port.prepare).toHaveBeenCalledTimes(1);
    notePostgameWarmExpired();
    await vi.advanceTimersByTimeAsync(10);
    domSubscriber?.();
    expect(port.prepare).toHaveBeenCalledTimes(2);
    notePostgameWarmExpired();
    await vi.advanceTimersByTimeAsync(10);
    domSubscriber?.();
    expect(port.prepare).toHaveBeenCalledTimes(2);
  });

  test("an unrelated result cannot advance or navigate the current finished game", async () => {
    const signalAt = prepareFinished();
    button().click();
    result("quit-confirmed", signalAt - 1);
    result("queued", signalAt - 1);
    await vi.advanceTimersByTimeAsync(100);
    expect(mark()?.direct).toBeUndefined();
    expect(port.enterGame).not.toHaveBeenCalled();
  });
  test("new input after a quit grant cancels intent without allowing another automatic quit", async () => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    noteTrustedInput();
    expect(mark()).toBeNull();
    domSubscriber?.();
    button().click();
    expect(port.start).toHaveBeenCalledTimes(1);
    expect(mark()).toBeNull();
    result("quit-confirmed", signalAt);
    expect(mark()).toBeNull();
  });

  test("a stalled direct episode terminates without an autonomous retry", async () => {
    prepareFinished();
    button().click();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(port.start).toHaveBeenCalledTimes(1);
    expect(port.resume).not.toHaveBeenCalled();
    expect(mark()).toBeNull();
    expect(vi.mocked(showToast).mock.calls.some(([message]) => message.includes("Не удалось подтвердить поиск"))).toBe(true);
  });

  test("failure before a quit grant keeps only the ordinary legacy handoff", async () => {
    const signalAt = prepareFinished();
    button().click();
    result("unavailable", signalAt);
    await vi.advanceTimersByTimeAsync(50);
    expect(mark()?.direct).toBeUndefined();
    landOnSearch();
    await vi.advanceTimersByTimeAsync(200);
    expect(port.resume).not.toHaveBeenCalled();
    expect(clicked().at(-1)?.className).toBe("p-play__profile-quit");
  });

  test("an invalid direct marker fails closed instead of becoming a legacy quit", async () => {
    plantMark(0, { direct: true, stage: "unexpected", signalAt: Date.now() });
    enableOnSearch();
    decideBlock();
    playButton();
    domSubscriber?.();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(port.resume).not.toHaveBeenCalled();
    expect(clicked()).toHaveLength(0);
    expect(mark()).toBeNull();
  });

  test("hiding between an authorized start and its retry cancels PAGE immediately", async () => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    result("quit-confirmed", signalAt);
    expect(await canPostgameDirectAct(signalAt, "start")).toBe(true);
    vi.mocked(port.cancel).mockClear();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(port.cancel).toHaveBeenCalledTimes(1);
    expect(await canPostgameDirectAct(signalAt, "start")).toBe(false);
    expect(mark()).toBeNull();
    result("queued", signalAt);
    await vi.advanceTimersByTimeAsync(150);
    expect(vi.getTimerCount()).toBe(0);
    expect(port.enterGame).not.toHaveBeenCalled();
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
  });

  test("pagehide preserves an unknown-quit checkpoint and removes delayed actions", async () => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(mark()).toMatchObject({ direct: true, stage: "quitting" });
    const notices = vi.mocked(showToast).mock.calls.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(port.start).toHaveBeenCalledTimes(1);
    expect(port.resume).not.toHaveBeenCalled();
    expect(vi.mocked(showToast).mock.calls).toHaveLength(notices);
    const back = new Event("pageshow");
    Object.defineProperty(back, "persisted", { value: true });
    window.dispatchEvent(back);
    await vi.advanceTimersByTimeAsync(300);
    expect(port.start).toHaveBeenCalledTimes(1);
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(false);
  });

  test("a settings-driven disable clears direct intent rather than reviving it on enable", async () => {
    const signalAt = prepareFinished();
    button().click();
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(true);
    postgameSearchFeature.disable();
    expect(mark()).toBeNull();
    postgameSearchFeature.enable(ctx);
    expect(await canPostgameDirectAct(signalAt, "quit")).toBe(false);
  });

});
