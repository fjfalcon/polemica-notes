/**
 * Автозапись игр и клипы (стримерский пакет 26.08.2026).
 *
 * Запись — ЧУЖОЙ ресурс стримера, поэтому стражи жёсткие:
 *  • чужую (ручную) запись не присваиваем и не останавливаем;
 *  • свою останавливаем только когда игровых вкладок больше нет;
 *  • сохранение клипа при незапущенном буфере — честная ошибка, не тишина.
 *
 * Импортируется НАСТОЯЩИЙ background/index.ts с настоящим ObsClient
 * (двойник сокета по образцу obs-reconcile-budget.test.ts).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const store = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
const settings = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const wiring = vi.hoisted(() => ({
  updated: null as null | ((id: number, change: {url: string}) => void),
  onMessage: [] as ((msg: unknown, sender: unknown) => unknown)[],
  onAlarm: [] as ((a: { name: string; scheduledTime: number }) => void)[],
  /** Вкладки сайта и их ответ на probe «ты в комнате?». */
  // silent: канал отказывает МГНОВЕННО (орфан после обновления). hang: промис
  // не резолвится вовсе (заблокированный main thread) — другой сорт молчания,
  // ловится только пер-вкладочным таймаутом (adversarial 29.08.2026, Н-1/Н-5).
  siteTabs: [] as { id: number; inRoom?: boolean; live?: boolean; silent?: boolean; hang?: boolean; url?: string; discarded?: boolean }[],
}));

vi.mock("@core/env", () => ({
  browser: {
    storage: {
      local: {
        get: vi.fn(async (defaults: Record<string, unknown> | string[] | string) => {
          if (typeof defaults === "string") {
            return defaults in store.data ? { [defaults]: store.data[defaults] } : {};
          }
          if (Array.isArray(defaults)) {
            const out: Record<string, unknown> = {};
            for (const key of defaults) if (key in store.data) out[key] = store.data[key];
            return out;
          }
          const out: Record<string, unknown> = {};
          for (const [key, fallback] of Object.entries(defaults)) {
            out[key] = key in store.data ? store.data[key] : fallback;
          }
          return out;
        }),
        set: vi.fn(async (patch: Record<string, unknown>) => {
          Object.assign(store.data, patch);
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete store.data[key];
        }),
      },
      sync: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
    },
    alarms: {
      get: vi.fn(async () => null),
      create: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
      getAll: vi.fn(async () => []),
      onAlarm: { addListener: (fn: (typeof wiring.onAlarm)[number]) => wiring.onAlarm.push(fn) },
    },
    runtime: {
      onStartup: { addListener: vi.fn() },
      onInstalled: { addListener: vi.fn() },
      getURL: vi.fn(() => ""),
      sendMessage: vi.fn(async () => undefined),
    },
    tabs: {
      onUpdated: { addListener: (fn: typeof wiring.updated) => { wiring.updated = fn; } },
      onRemoved: { addListener: vi.fn() },
      query: vi.fn(async (q: { url?: string }) =>
        q.url === "*://*.polemicagame.com/*" || q.url === "*://*.polemicagame.com/game*"
          ? wiring.siteTabs.map((t) => ({ id: t.id, url: t.url, discarded: t.discarded }))
          : [],
      ),
      sendMessage: vi.fn(async () => undefined),
      update: vi.fn(async () => undefined),
    },
  },
}));
vi.mock("@core/log", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), setPersist: vi.fn() },
}));
vi.mock("@core/errors", () => ({ installErrorCapture: vi.fn() }));
vi.mock("@core/messaging", () => ({
  onMessage: vi.fn((fn: (typeof wiring.onMessage)[number]) => {
    wiring.onMessage.push(fn);
    return () => undefined;
  }),
  sendToTab: vi.fn((tabId: number, msg: { type?: string }) => {
    const tab = wiring.siteTabs.find((t) => t.id === tabId);
    if (tab?.hang) return new Promise(() => undefined); // висит вечно
    if (!tab || tab.silent) return Promise.resolve(undefined); // отказ канала
    if (msg?.type === "obs_room_probe") return Promise.resolve({ inRoom: tab.inRoom === true });
    if (msg?.type === "postgame_live_probe") return Promise.resolve({ live: tab.live === true });
    return Promise.resolve(undefined);
  }),
  sendRuntime: vi.fn(async () => undefined),
  broadcastToGameTabs: vi.fn(async () => undefined),
}));
vi.mock("@core/settings", () => ({
  getSettings: vi.fn(async () => settings.current),
  getSetting: vi.fn(async (key: string) => settings.current[key]),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("../../src/background/onboarding", () => ({ handleInstalled: vi.fn() }));
vi.mock("../../src/background/notes-coordinator", () => ({
  applyNoteOps: vi.fn(async () => undefined),
  mergeNotesViaCoordinator: vi.fn(async () => undefined),
}));

/** Двойник OBS: хендшейк + стейт записи/буфера/параметров профиля. */
class FakeObs {
  static last: FakeObs | null = null;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;

  recording = false;
  /** Запись в OBS на паузе. */
  paused = false;
  /** Когда начат текущий вывод; null — запись начата не двойником. */
  recordStartedAt: number | null = null;
  /** Прибавка к outputDuration в ответе (отрицательная — более новая и короткая запись). */
  durationShiftMs = 0;
  replayActive = false;
  /** Следующий StopRecord отказывает (обрыв связи в момент выхода). */
  failNextStop = false;
  /** Replay Buffer выключен в настройках OBS → StartReplayBuffer отказывает. */
  replayAllowed = true;
  params = new Map<string, string>([["Output/Mode", "Simple"]]);
  readonly requests: string[] = [];
  /** Когда OBS шлёт событие остановки на НАШ StopRecord: до ответа, после или не шлёт. */
  stopEvent: "none" | "before" | "after" = "none";
  /** Позднее событие остановки ПРЕЖНЕЙ записи приходит во время следующего StartRecord. */
  staleStopOnNextStart = false;
  /** Новый вывод останавливается, пока StartRecord ещё не ответил. */
  stopDuringNextStart = false;
  /** Соединение рвётся сразу после ответа на следующий StartRecord. */
  closeAfterNextStart = false;

  constructor(public readonly url: string) {
    FakeObs.last = this;
  }

  send(data: string): void {
    const msg = JSON.parse(data) as {
      op: number;
      d?: { requestType?: string; requestId?: number; requestData?: Record<string, unknown> };
    };
    if (msg.op === 1) {
      this.onmessage?.({ data: JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }) });
      return;
    }
    if (msg.op !== 6) return;
    const type = msg.d?.requestType ?? "";
    const rd = msg.d?.requestData ?? {};
    this.requests.push(type);
    let result = true;
    let responseData: Record<string, unknown> = {};
    switch (type) {
      case "GetSceneList":
        responseData = { scenes: [], currentProgramSceneName: "Сцена" };
        break;
      case "GetRecordStatus":
        responseData = {
          outputActive: this.recording,
          outputPaused: this.paused,
          outputDuration:
            this.recording && this.recordStartedAt !== null
              ? Date.now() - this.recordStartedAt + this.durationShiftMs
              : 0,
        };
        break;
      case "StartRecord":
        if (this.staleStopOnNextStart) {
          this.staleStopOnNextStart = false;
          this.emitStopped();
        }
        this.recording = true;
        this.recordStartedAt = Date.now();
        if (this.stopDuringNextStart) {
          this.stopDuringNextStart = false;
          this.recording = false;
          this.emitStopped();
        }
        break;
      case "StopRecord":
        if (this.failNextStop) {
          this.failNextStop = false;
          result = false;
          break;
        }
        this.recording = false;
        responseData = { outputPath: "/rec/игра.mkv" };
        if (this.stopEvent === "before") this.emitStopped();
        if (this.stopEvent === "after") setTimeout(() => this.emitStopped(), 0);
        break;
      case "GetReplayBufferStatus":
        responseData = { outputActive: this.replayActive };
        break;
      case "StartReplayBuffer":
        if (this.replayAllowed) this.replayActive = true;
        else result = false;
        break;
      case "StopReplayBuffer":
        this.replayActive = false;
        break;
      case "SaveReplayBuffer":
        result = this.replayActive;
        break;
      case "GetProfileParameter":
        responseData = {
          parameterValue:
            this.params.get(`${rd.parameterCategory}/${rd.parameterName}`) ?? null,
        };
        break;
      case "SetProfileParameter":
        this.params.set(`${rd.parameterCategory}/${rd.parameterName}`, String(rd.parameterValue));
        break;
      default:
        break;
    }
    this.onmessage?.({
      data: JSON.stringify({
        op: 7,
        d: {
          requestId: msg.d?.requestId,
          requestStatus: { result, comment: result ? undefined : "отказ OBS" },
          responseData,
        },
      }),
    });
    if (type === "StartRecord" && this.closeAfterNextStart) {
      this.closeAfterNextStart = false;
      this.close(1006);
    }
  }

  close(code = 1000, reason = ""): void {
    this.onclose?.({ code, reason });
  }

  hello(): void {
    this.onmessage?.({ data: JSON.stringify({ op: 0, d: { rpcVersion: 1 } }) });
  }

  /** Стример нажал «Остановить запись» в OBS. */
  recordStopped(): void {
    this.recording = false;
    this.emitStopped();
  }

  /** Событие RecordStateChanged: вывод записи остановлен. */
  emitStopped(): void {
    this.emitRecordState("OBS_WEBSOCKET_OUTPUT_STOPPED");
  }

  emitRecordState(outputState: string): void {
    this.onmessage?.({
      data: JSON.stringify({
        op: 5,
        d: {
          eventType: "RecordStateChanged",
          eventData: { outputActive: false, outputState },
        },
      }),
    });
  }
}

/** Флаг «запись наша»: время старта и соединение OBS, в котором она начата. */
const OURS = expect.objectContaining({ startedAt: expect.any(Number) });

async function flush(times = 40): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

/** Обрыв сокета и автопереподключение: новое соединение, тот же OBS (запись идёт дальше). */
async function reconnect(old: FakeObs): Promise<FakeObs> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    old.close(1006);
    for (let i = 0; i < 120 && FakeObs.last === old; i++) await vi.advanceTimersByTimeAsync(1_000);
  } finally {
    vi.useRealTimers();
  }
  const next = FakeObs.last;
  if (!next || next === old) throw new Error("background не переподключился");
  next.recording = old.recording;
  next.recordStartedAt = old.recordStartedAt;
  next.hello();
  await flush();
  return next;
}

async function bootConnected(): Promise<FakeObs> {
  vi.resetModules();
  await import("../../src/background/index");
  await flush();
  const socket = FakeObs.last;
  if (!socket) throw new Error("background не открыл сокет OBS");
  socket.hello();
  await flush();
  return socket;
}

/** Команда из вкладки: как её доставил бы content-скрипт. */
async function command(
  cmd: string,
  data?: Record<string, unknown>,
  tabId = 5,
): Promise<{ success: boolean; data?: Record<string, unknown>; error?: string }> {
  for (const fn of wiring.onMessage) {
    const res = fn({ type: "obs_command", command: cmd, data }, { tab: { id: tabId } });
    if (res !== undefined) return (await res) as never;
  }
  throw new Error("обработчик obs_command не найден");
}

beforeEach(() => {
  store.data = {};
  wiring.onMessage.length = 0;
  wiring.onAlarm.length = 0;
  wiring.siteTabs = [];
  settings.current = {
    extension_enabled: true,
    obs_enabled: true,
    obs_host: "ws://localhost:4455",
    obs_password: "",
    debug_logging_enabled: false,
  };
  FakeObs.last = null;
  vi.stubGlobal("WebSocket", FakeObs as unknown as typeof WebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("автозапись игр", () => {
  test.each(["record_stop", "навигация"])("замена записи на ручную при двух комнатах: %s", async path => {
    const obs = await bootConnected();
    await command("record_start");
    vi.useFakeTimers();
    try {
      wiring.siteTabs = [{ id: 8, hang: true }, { id: 9, inRoom: true }];
      if (path === "record_stop") void command("record_stop", undefined, 5);
      else wiring.updated!(5, { url: "https://polemicagame.com/game-search" });
      await vi.advanceTimersByTimeAsync(100);
      obs.recordStopped();
      obs.recording = true;
      obs.recordStartedAt = Date.now();
      await vi.advanceTimersByTimeAsync(1800);
      wiring.siteTabs = [];
      await command("record_stop", undefined, 9);
      expect(obs.requests).not.toContain("StopRecord");
      expect(obs.recording).toBe(true);
      expect(store.data.obs_auto_record_started).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });
  test("полная навигация через поиск разделяет записи, F5 в комнате сохраняет файл", async () => {
    const obs = await bootConnected();
    await command("record_start");
    wiring.updated!(5, { url: "https://polemicagame.com/game/1" });
    await flush();
    expect(obs.recording).toBe(true);
    wiring.updated!(5, { url: "https://polemicagame.com/game-search" });
    await command("record_start");
    expect(obs.requests.filter(x => x === "StartRecord" || x === "StopRecord"))
      .toEqual(["StartRecord", "StopRecord", "StartRecord"]);
  });

  test("ручная запись во время ожидания вкладки не останавливается", async () => {
    const obs = await bootConnected();
    await command("record_start");
    vi.useFakeTimers();
    try {
      wiring.siteTabs = [{ id: 8, hang: true }];
      const stopping = command("record_stop");
      await vi.advanceTimersByTimeAsync(100);
      obs.recordStopped();
      obs.recording = true;
      obs.recordStartedAt = Date.now();
      await vi.advanceTimersByTimeAsync(2000);
      expect((await stopping).data?.stopped).not.toBe(true);
      expect(obs.requests).not.toContain("StopRecord");
    } finally { vi.useRealTimers(); }
  });
  test("старт при простое: запись пошла и помечена НАШЕЙ", async () => {
    const obs = await bootConnected();
    const res = await command("record_start");
    expect(res.success).toBe(true);
    expect(res.data?.started).toBe(true);
    expect(obs.recording).toBe(true);
    expect(store.data.obs_auto_record_started).toEqual(OURS);
  });

  test("стример уже пишет сам — не присваиваем и потом НЕ останавливаем", async () => {
    const obs = await bootConnected();
    obs.recording = true; // запись включена руками до игры
    const start = await command("record_start");
    expect(start.data?.already).toBe(true);
    expect(store.data.obs_auto_record_started).toBeUndefined();

    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("not_ours");
    expect(obs.recording, "ручная запись стримера жива").toBe(true);
    expect(obs.requests).not.toContain("StopRecord");
  });

  test("своя запись останавливается на выходе из комнаты", async () => {
    const obs = await bootConnected();
    await command("record_start");
    const stop = await command("record_stop");
    expect(stop.data?.stopped).toBe(true);
    expect(stop.data?.path).toBe("/rec/игра.mkv");
    expect(obs.recording).toBe(false);
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });

  test("вторая игровая вкладка держит запись живой — по её СОБСТВЕННОМУ ответу", async () => {
    const obs = await bootConnected();
    await command("record_start", undefined, 5);
    // Другая вкладка отвечает «я в комнате» (в т.ч. на голом /game, который
    // url-паттерн не ловил, — adversarial OBS-5).
    wiring.siteTabs = [
      { id: 5, inRoom: false },
      { id: 9, inRoom: true },
    ];
    const stop = await command("record_stop", undefined, 5);
    expect(stop.data?.ignored).toBe("other_room_tabs");
    expect(obs.recording, "запись продолжается для второй вкладки").toBe(true);
    expect(store.data.obs_auto_record_started, "флаг не потерян").toEqual(OURS);
  });

  test("усыплённая (discarded) вкладка комнатой не считается — запись не сиротеет", async () => {
    const obs = await bootConnected();
    await command("record_start", undefined, 5);
    // До 29.08.2026 этот тест НАЗЫВАЛ вкладку молчащей, но мок отвечал
    // {inRoom:false} — настоящая тишина канала не моделировалась (арх-аудит
    // швов, SEAM-01). Теперь вкладка честно молчит И discarded.
    wiring.siteTabs = [
      { id: 9, silent: true, discarded: true, url: "https://polemicagame.com/game/1" },
    ];
    const stop = await command("record_stop", undefined, 5);
    expect(stop.data?.stopped).toBe(true);
    expect(obs.recording).toBe(false);
  });

  test("SEAM-01: осиротевшая после обновления вкладка (молчит, URL комнаты) держит запись", async () => {
    const obs = await bootConnected();
    await command("record_start", undefined, 5);
    // Автообновление посреди игры: старый content-скрипт ответить НЕ может,
    // но вкладка жива и стоит на игровой комнате — запись не останавливаем.
    wiring.siteTabs = [{ id: 9, silent: true, url: "https://polemicagame.com/game/777" }];
    const stop = await command("record_stop", undefined, 5);
    expect(stop.data?.ignored).toBe("other_room_tabs");
    expect(obs.recording, "запись пережила автообновление расширения").toBe(true);
  });

  test("молчащая вкладка ВНЕ комнаты (URL профиля) комнатой не считается", async () => {
    const obs = await bootConnected();
    await command("record_start", undefined, 5);
    wiring.siteTabs = [{ id: 9, silent: true, url: "https://polemicagame.com/profile/5" }];
    const stop = await command("record_stop", undefined, 5);
    expect(stop.data?.stopped).toBe(true);
    expect(obs.recording).toBe(false);
  });
});

describe("стражи владения записью (adversarial 26.08.2026)", () => {
  test("БЛОКЕР OBS-1: отказ StopRecord НЕ снимает флаг — запись не сиротеет", async () => {
    const obs = await bootConnected();
    await command("record_start");
    obs.failNextStop = true;
    const stop = await command("record_stop");
    expect(stop.success).toBe(false);
    expect(store.data.obs_auto_record_started, "флаг пережил неудачный стоп").toEqual(OURS);
    // Повторный стоп (следующий переход/сверка) добивает.
    const retry = await command("record_stop");
    expect(retry.data?.stopped).toBe(true);
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });

  test("OBS-4: гонка «стоп старой + старт новой» сериализована — новая игра ПИШЕТСЯ", async () => {
    const obs = await bootConnected();
    await command("record_start"); // первая игра
    // Комната → поиск → комната: обе команды в полёте одновременно.
    const [stop, start] = await Promise.all([
      command("record_stop"),
      command("record_start"),
    ]);
    expect(stop.data?.stopped).toBe(true);
    expect(start.data?.started, "старт дождался стопа, а не увидел «already»").toBe(true);
    expect(obs.recording, "новая игра записывается").toBe(true);
    expect(store.data.obs_auto_record_started).toEqual(OURS);
  });

  test("OBS-3: протухший флаг при ЧУЖОЙ записи чистится сверкой, чужое не трогается", async () => {
    const obs = await bootConnected();
    store.data.obs_auto_record_started = true; // осталось со вчера
    obs.recording = false; // нашей записи давно нет
    for (const fn of wiring.onAlarm) fn({ name: "polemica:obs-watchdog", scheduledTime: 0 });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.data.obs_auto_record_started, "протухший флаг снят").toBeUndefined();
    // Теперь стример пишет сам — record_stop обязан ответить not_ours.
    obs.recording = true;
    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("not_ours");
    expect(obs.recording).toBe(true);
  });

  test("OBS-2: вкладку закрыли без record_stop — watchdog доостанавливает сироту", async () => {
    const obs = await bootConnected();
    await command("record_start");
    wiring.siteTabs = []; // вкладка исчезла, record_stop не пришёл
    for (const fn of wiring.onAlarm) fn({ name: "polemica:obs-watchdog", scheduledTime: 0 });
    await new Promise((r) => setTimeout(r, 0));
    expect(obs.recording, "осиротевшая запись остановлена").toBe(false);
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });

  test("watchdog не трогает запись, пока хоть одна вкладка в комнате", async () => {
    const obs = await bootConnected();
    await command("record_start");
    wiring.siteTabs = [{ id: 7, inRoom: true }];
    for (const fn of wiring.onAlarm) fn({ name: "polemica:obs-watchdog", scheduledTime: 0 });
    await new Promise((r) => setTimeout(r, 0));
    expect(obs.recording).toBe(true);
    expect(store.data.obs_auto_record_started).toEqual(OURS);
  });

  test("OBS не подключён — новые команды отвечают по-русски, а не стектрейсом", async () => {
    vi.resetModules();
    await import("../../src/background/index");
    await flush();
    // hello не отправлен — клиент не подключён.
    const res = await command("record_start");
    expect(res.success).toBe(false);
    expect(res.error).toBe("OBS не подключён");
  });
});

describe("запись остановлена не нами", () => {
  test("стример остановил нашу и начал свою — выход из комнаты её не трогает", async () => {
    const obs = await bootConnected();
    await command("record_start");
    obs.recordStopped();
    await flush();
    obs.recording = true; // своя запись стримера, событие старта нам не важно
    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("not_ours");
    expect(obs.recording, "запись стримера жива").toBe(true);
    expect(obs.requests).not.toContain("StopRecord");
  });

  test("реконнект не возобновляет запись, остановленную не нами", async () => {
    const obs = await bootConnected();
    await command("record_start");
    obs.recordStopped();
    await flush();
    const res = await command("record_start", { reconnect: true });
    expect(res.data?.ignored).toBe("manual_stop");
    expect(obs.recording).toBe(false);
  });

  test("новый вход в комнату после такой остановки снова пишет", async () => {
    const obs = await bootConnected();
    await command("record_start");
    obs.recordStopped();
    await flush();
    const res = await command("record_start");
    expect(res.data?.started).toBe(true);
    expect(obs.recording).toBe(true);
    expect(store.data.obs_auto_record_started).toEqual(OURS);
  });

  test("OBS упал вместе с записью (события не было) — реконнект запись возобновляет", async () => {
    const obs = await bootConnected();
    await command("record_start");
    obs.recording = false;
    const res = await command("record_start", { reconnect: true });
    expect(res.data?.started).toBe(true);
    expect(obs.recording).toBe(true);
  });

  test("флаг из записи, стартовавшей во время StartRecord, устарел — новую метку не снимает", async () => {
    const obs = await bootConnected();
    obs.staleStopOnNextStart = true; // позднее событие прежней записи
    const start = await command("record_start");
    await new Promise((r) => setTimeout(r, 0));
    expect(start.data?.started).toBe(true);
    expect(store.data.obs_auto_record_started).toEqual(OURS);
    expect(store.data.obs_auto_record_manual_stop).toBeUndefined();
  });

  test("вход в комнату при неподключённом OBS снимает подавление: поздний коннект пишет новую игру", async () => {
    vi.resetModules();
    store.data.obs_auto_record_manual_stop = true; // осталось от прошлой комнаты
    await import("../../src/background/index");
    await flush();
    const obs = FakeObs.last;
    if (!obs) throw new Error("background не открыл сокет OBS");
    const entry = await command("record_start");
    expect(entry.success).toBe(false);
    expect(store.data.obs_auto_record_manual_stop).toBeUndefined();
    obs.hello();
    await flush();
    const res = await command("record_start", { reconnect: true });
    expect(res.data?.started).toBe(true);
    expect(obs.recording).toBe(true);
  });

  test.each([
    ["обычный вход", undefined],
    ["реконнект", { reconnect: true }],
  ])("`already` на подтверждённой своей записи (%s) подавление не ставит", async (_name, data) => {
    await bootConnected();
    await command("record_start");
    const res = await command("record_start", data, 9);
    expect(res.data?.already).toBe(true);
    expect(store.data.obs_auto_record_started).toEqual(OURS);
    expect(store.data.obs_auto_record_manual_stop).toBeUndefined();
  });
});

describe("свой StopRecord и его событие", () => {
  test.each(["эхо", "ручная замена"])("%s во время GetRecordStatus: сверяем новый вывод", async kind => {
    const obs = await bootConnected();
    vi.useFakeTimers();
    try {
      await command("record_start");
      await command("record_stop");
      await command("record_start");
      const receive = obs.onmessage!;
      let statuses = 0;
      obs.onmessage = event => {
        const msg = JSON.parse(event.data);
        if (msg.op === 7 && msg.d.responseData?.outputActive && ++statuses === 2) {
          setTimeout(() => receive(event), 20);
        } else receive(event);
      };
      wiring.siteTabs = [{ id: 9, inRoom: true }];
      await vi.advanceTimersByTimeAsync(200);
      wiring.updated!(5, { url: "https://polemicagame.com/game-search" });
      await vi.advanceTimersByTimeAsync(5);
      expect(statuses).toBe(2);
      obs.emitStopped();
      if (kind === "ручная замена") obs.recordStartedAt = Date.now();
      await vi.advanceTimersByTimeAsync(60_000);
      wiring.siteTabs = [];
      const end = await command("record_stop", undefined, 9);
      if (kind === "эхо") expect(end.data?.stopped).toBe(true);
      else expect(end.data?.ignored).toBe("not_ours");
      expect(obs.recording).toBe(kind === "ручная замена");
    } finally { vi.useRealTimers(); }
  });

  test.each([0, 200, 1300])("эхо предыдущего файла через %d мс во время опроса комнат", async delay => {
    const obs = await bootConnected();
    vi.useFakeTimers();
    try {
      await command("record_start");
      await command("record_stop");
      await command("record_start");
      wiring.siteTabs = [{ id: 8, hang: true }, { id: 9, inRoom: true }];
      wiring.updated!(5, { url: "https://polemicagame.com/game-search" });
      await vi.advanceTimersByTimeAsync(delay);
      obs.emitStopped();
      await vi.advanceTimersByTimeAsync(2000);
      expect(store.data.obs_auto_record_started).toEqual(OURS);
      wiring.siteTabs = [];
      expect((await command("record_stop")).data?.stopped).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  test("потерянное эхо прошлого файла не прикрывает ручную замену следующего", async () => {
    const obs = await bootConnected();
    vi.useFakeTimers();
    try {
      await command("record_start");
      await command("record_stop");
      await vi.advanceTimersByTimeAsync(300);
      await command("record_start");
      await vi.advanceTimersByTimeAsync(500);
      obs.recordStopped();
      obs.recording = true;
      obs.recordStartedAt = Date.now();
      await vi.advanceTimersByTimeAsync(60000);
      expect((await command("record_stop")).data?.ignored).toBe("not_ours");
      expect(obs.recording).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  test.each(["before", "after"] as const)("событие %s ответа — не ручная остановка", async (when) => {
    const obs = await bootConnected();
    await command("record_start");
    obs.stopEvent = when;
    const stop = await command("record_stop");
    await new Promise((r) => setTimeout(r, 0));
    await flush();
    expect(stop.data?.stopped).toBe(true);
    expect(store.data.obs_auto_record_manual_stop).toBeUndefined();
    const again = await command("record_start", { reconnect: true });
    expect(again.data?.started).toBe(true);
  });

  test("проваленный StopRecord не прикрывает последующую чужую остановку", async () => {
    const obs = await bootConnected();
    await command("record_start");
    obs.failNextStop = true;
    const stop = await command("record_stop");
    expect(stop.success).toBe(false);
    obs.recordStopped();
    await flush();
    expect(store.data.obs_auto_record_started).toBeUndefined();
    expect(store.data.obs_auto_record_manual_stop).toBe(true);
  });

  test.each(["before", "after"] as const)(
    "событие своей остановки %s ответа, затем новый старт: новая метка выживает",
    async (when) => {
      const obs = await bootConnected();
      await command("record_start");
      obs.stopEvent = when;
      await command("record_stop");
      const start = await command("record_start");
      await new Promise((r) => setTimeout(r, 0));
      await flush();
      expect(start.data?.started).toBe(true);
      expect(store.data.obs_auto_record_started).toEqual(OURS);
      expect(store.data.obs_auto_record_manual_stop).toBeUndefined();
      const stop = await command("record_stop");
      await new Promise((r) => setTimeout(r, 0));
      await flush();
      expect(stop.data?.stopped).toBe(true);
      expect(obs.recording).toBe(false);
    },
  );

  test("вывод остановлен во время StartRecord: метки нет, поздняя ручная запись цела", async () => {
    const obs = await bootConnected();
    obs.stopDuringNextStart = true;
    await command("record_start");
    await flush();
    expect(store.data.obs_auto_record_started).toBeUndefined();
    expect(store.data.obs_auto_record_manual_stop).toBe(true);
    obs.recording = true;
    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("not_ours");
    expect(obs.recording).toBe(true);
    expect(obs.requests).not.toContain("StopRecord");
  });
});

describe("подавление после ручной остановки", () => {
  test("обычный старт из другой вкладки снимает подавление и пишет один раз", async () => {
    const obs = await bootConnected();
    await command("record_start", undefined, 5);
    obs.recordStopped();
    await flush();
    const resumed = await command("record_start", { reconnect: true }, 5);
    expect(resumed.data?.ignored).toBe("manual_stop");
    const fresh = await command("record_start", undefined, 9);
    expect(fresh.data?.started).toBe(true);
    expect(store.data.obs_auto_record_manual_stop).toBeUndefined();
    const again = await command("record_start", { reconnect: true }, 5);
    expect(again.data?.already).toBe(true);
    expect(obs.requests.filter((r) => r === "StartRecord")).toHaveLength(2);
  });

  test("обычный старт во время записи стримера ничего не присваивает и ставит подавление", async () => {
    const obs = await bootConnected();
    await command("record_start");
    obs.recordStopped();
    await flush();
    obs.recording = true;
    const res = await command("record_start", undefined, 9);
    expect(res.data?.already).toBe(true);
    expect(store.data.obs_auto_record_manual_stop).toBe(true);
    expect(store.data.obs_auto_record_started).toBeUndefined();
    const stop = await command("record_stop", undefined, 9);
    expect(stop.data?.ignored).toBe("not_ours");
    expect(obs.recording).toBe(true);
  });
});

describe("владение после смены соединения", () => {
  test("реконнект, длительность сошлась: владение подтверждено, запись остановлена", async () => {
    const first = await bootConnected();
    await command("record_start");
    const obs = await reconnect(first);
    const stop = await command("record_stop");
    expect(stop.data?.stopped).toBe(true);
    expect(obs.recording).toBe(false);
    expect(obs.requests).toContain("StopRecord");
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });

  test("реконнект, длительность не сошлась (более новая запись): не подтверждено, запись идёт", async () => {
    const first = await bootConnected();
    await command("record_start");
    const obs = await reconnect(first);
    obs.durationShiftMs = -60_000;
    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("unconfirmed");
    expect(obs.recording, "запись осталась стримеру").toBe(true);
    expect(obs.requests).not.toContain("StopRecord");
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });

  test("реконнект, запись на паузе: не подтверждено, запись идёт", async () => {
    const first = await bootConnected();
    await command("record_start");
    const obs = await reconnect(first);
    obs.paused = true;
    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("unconfirmed");
    expect(obs.recording).toBe(true);
    expect(obs.requests).not.toContain("StopRecord");
  });

  test("своя запись на паузе не подтвердилась после реконнекта: после остановки стримером реконнект не пишет", async () => {
    const first = await bootConnected();
    await command("record_start");
    const obs = await reconnect(first);
    obs.paused = true;
    const res = await command("record_start", { reconnect: true });
    expect(res.data?.already).toBe(true);
    expect(store.data.obs_auto_record_started).toBeUndefined();
    obs.recordStopped();
    await flush();
    const again = await command("record_start", { reconnect: true });
    expect(again.data?.ignored).toBe("manual_stop");
    expect(obs.recording).toBe(false);
    expect(obs.requests).not.toContain("StartRecord");
  });

  test("запись стримера шла до входа в комнату: после её остановки реконнект не пишет", async () => {
    const obs = await bootConnected();
    obs.recording = true;
    const res = await command("record_start");
    expect(res.data?.already).toBe(true);
    obs.recordStopped();
    await flush();
    const again = await command("record_start", { reconnect: true });
    expect(again.data?.ignored).toBe("manual_stop");
    expect(obs.recording).toBe(false);
    expect(obs.requests).not.toContain("StartRecord");
  });

  test("подтверждено после реконнекта: метка переходит в новое соединение", async () => {
    const first = await bootConnected();
    await command("record_start");
    const before = store.data.obs_auto_record_started as { startedAt: number; session: string };
    const obs = await reconnect(first);
    wiring.siteTabs = [{ id: 7, inRoom: true }];
    for (const fn of wiring.onAlarm) fn({ name: "polemica:obs-watchdog", scheduledTime: 0 });
    await new Promise((r) => setTimeout(r, 0));
    await flush();
    const after = store.data.obs_auto_record_started as { startedAt: number; session: string };
    expect(after.startedAt).toBe(before.startedAt);
    expect(after.session).not.toBe(before.session);
    obs.recordStopped();
    await flush();
    expect(store.data.obs_auto_record_manual_stop).toBe(true);
  });

  test("событие остановки при метке другого соединения подавление не ставит", async () => {
    const obs = await bootConnected();
    store.data.obs_auto_record_started = { startedAt: Date.now(), session: "old" };
    obs.recordStopped();
    await flush();
    expect(store.data.obs_auto_record_started).toBeUndefined();
    expect(store.data.obs_auto_record_manual_stop).toBeUndefined();
  });

  test("RecordStateChanged, отличное от STOPPED, — не остановка", async () => {
    const obs = await bootConnected();
    await command("record_start");
    obs.recording = false;
    obs.emitRecordState("OBS_WEBSOCKET_OUTPUT_STOPPING");
    await flush();
    expect(store.data.obs_auto_record_started).toEqual(OURS);
    expect(store.data.obs_auto_record_manual_stop).toBeUndefined();
  });

  test("повторные obs_connected: старт после реконнекта идемпотентен", async () => {
    const first = await bootConnected();
    const obs = await reconnect(first);
    const a = await command("record_start", { reconnect: true });
    const b = await command("record_start", { reconnect: true });
    expect(a.data?.started).toBe(true);
    expect(b.data?.already).toBe(true);
    expect(obs.requests.filter((r) => r === "StartRecord")).toHaveLength(1);
  });

  test("выход из комнаты во время старта после реконнекта сериализован", async () => {
    const first = await bootConnected();
    const obs = await reconnect(first);
    const [start, stop] = await Promise.all([
      command("record_start", { reconnect: true }),
      command("record_stop"),
    ]);
    expect(start.data?.started).toBe(true);
    expect(stop.data?.stopped).toBe(true);
    expect(obs.recording).toBe(false);
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });

  test.each([
    ["`true` прежних версий", true],
    ["чужая сессия", { startedAt: 1, session: "old" }],
    ["время не число", { startedAt: Number.NaN, session: "old" }],
    ["нет сессии", { startedAt: 1 }],
  ])("метка без подтверждения (%s) запись не останавливает", async (_name, mark) => {
    const obs = await bootConnected();
    store.data.obs_auto_record_started = mark;
    obs.recording = true;
    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("unconfirmed");
    expect(obs.recording).toBe(true);
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });
});

describe("сверка длительности всегда, и в том же соединении (ревью раунд 2)", () => {
  type Mark = { startedAt: number; session: string };

  test.each([0, 60_000])("мгновенная замена автозаписи длительностью %d мс ручной отзывает метку", async elapsed => {
    const obs = await bootConnected();
    await command("record_start");
    const mark = store.data.obs_auto_record_started as Mark;
    store.data.obs_auto_record_started = { ...mark, startedAt: mark.startedAt - elapsed };
    obs.recordStopped();
    obs.recording = true; // своя запись стримера, только что начата
    obs.recordStartedAt = Date.now();
    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("not_ours");
    expect(obs.requests, "запись стримера не остановлена").not.toContain("StopRecord");
    expect(obs.recording).toBe(true);
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });

  test("`already` после реконнекта: метка переходит в новое соединение, остановка стримером ставит подавление", async () => {
    const first = await bootConnected();
    await command("record_start");
    const before = store.data.obs_auto_record_started as Mark;
    const obs = await reconnect(first);
    const res = await command("record_start", { reconnect: true });
    expect(res.data?.already).toBe(true);
    const after = store.data.obs_auto_record_started as Mark;
    expect(after.startedAt).toBe(before.startedAt);
    expect(after.session).not.toBe(before.session);
    obs.recordStopped();
    await flush();
    expect(store.data.obs_auto_record_manual_stop).toBe(true);
    const again = await command("record_start", { reconnect: true });
    expect(again.data?.ignored).toBe("manual_stop");
    expect(obs.requests, "запись не возобновлена против воли стримера").not.toContain("StartRecord");
  });

  test("`already` после реконнекта на чужой записи: метка снята, выход её не останавливает", async () => {
    const first = await bootConnected();
    await command("record_start");
    const obs = await reconnect(first);
    obs.durationShiftMs = -60_000; // идёт другая, более новая запись
    const res = await command("record_start", { reconnect: true });
    expect(res.data?.already).toBe(true);
    expect(store.data.obs_auto_record_started).toBeUndefined();
    const stop = await command("record_stop");
    expect(stop.data?.ignored).toBe("not_ours");
    expect(obs.recording).toBe(true);
    expect(obs.requests).not.toContain("StopRecord");
  });

  test.each([
    ["-4 с", -4_000, true],
    ["+4 с", 4_000, true],
    ["-6 с", -6_000, false],
    ["+6 с", 6_000, false],
  ])("граница допуска 5 с: расхождение %s", async (_name, shift, confirmed) => {
    const first = await bootConnected();
    await command("record_start");
    const obs = await reconnect(first);
    obs.durationShiftMs = shift;
    const stop = await command("record_stop");
    if (confirmed) {
      expect(stop.data?.stopped).toBe(true);
      expect(obs.recording).toBe(false);
    } else {
      expect(stop.data?.ignored).toBe("unconfirmed");
      expect(obs.recording).toBe(true);
      expect(obs.requests).not.toContain("StopRecord");
    }
  });

  test.each([
    ["60 с на двухчасовой записи (в пределах 1%)", -60_000, true],
    ["90 с на двухчасовой записи (больше 1%)", -90_000, false],
  ])("допуск растёт с длиной записи: %s", async (_name, shift, confirmed) => {
    const first = await bootConnected();
    await command("record_start");
    const twoHours = 7_200_000;
    const mark = store.data.obs_auto_record_started as Mark;
    store.data.obs_auto_record_started = { ...mark, startedAt: mark.startedAt - twoHours };
    first.recordStartedAt = (first.recordStartedAt ?? Date.now()) - twoHours;
    const obs = await reconnect(first);
    obs.durationShiftMs = shift;
    const stop = await command("record_stop");
    if (confirmed) {
      expect(stop.data?.stopped).toBe(true);
      expect(obs.recording).toBe(false);
    } else {
      expect(stop.data?.ignored).toBe("unconfirmed");
      expect(obs.recording).toBe(true);
    }
  });

  test("соединение оборвалось сразу после StartRecord: запись помечена и останавливается после реконнекта", async () => {
    const first = await bootConnected();
    first.closeAfterNextStart = true;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let start: Awaited<ReturnType<typeof command>>;
    try {
      start = await command("record_start");
      for (let i = 0; i < 120 && FakeObs.last === first; i++) await vi.advanceTimersByTimeAsync(1_000);
    } finally {
      vi.useRealTimers();
    }
    const obs = FakeObs.last;
    if (!obs || obs === first) throw new Error("background не переподключился");
    obs.recording = first.recording;
    obs.recordStartedAt = first.recordStartedAt;
    obs.hello();
    await flush();
    expect(start.data?.started).toBe(true);
    const stop = await command("record_stop");
    expect(obs.requests, "наша запись не осиротела").toContain("StopRecord");
    expect(stop.data?.stopped).toBe(true);
    expect(obs.recording).toBe(false);
    expect(store.data.obs_auto_record_started).toBeUndefined();
  });
});

describe("клипы (Replay Buffer)", () => {
  test("настройка: длина буфера в профиль (Simple) и старт буфера", async () => {
    const obs = await bootConnected();
    const res = await command("replay_setup", { seconds: 120 });
    expect(res.success).toBe(true);
    expect(obs.params.get("SimpleOutput/RecRBTime")).toBe("120");
    expect(obs.replayActive).toBe(true);
  });

  test("режим Advanced пишет параметр в свою категорию", async () => {
    const obs = await bootConnected();
    obs.params.set("Output/Mode", "Advanced");
    await command("replay_setup", { seconds: 300 });
    expect(obs.params.get("AdvOut/RecRBTime")).toBe("300");
    expect(obs.params.has("SimpleOutput/RecRBTime")).toBe(false);
  });

  test("смена длины при живом буфере перезапускает его", async () => {
    const obs = await bootConnected();
    await command("replay_setup", { seconds: 60 });
    obs.requests.length = 0;
    await command("replay_setup", { seconds: 180 });
    expect(obs.requests).toContain("StopReplayBuffer");
    expect(obs.requests).toContain("StartReplayBuffer");
    expect(obs.replayActive).toBe(true);
  });

  test("OBS-6: бут вкладки не перетирает длину, выставленную стримером руками", async () => {
    const obs = await bootConnected();
    await command("replay_setup", { seconds: 60 }); // наша первая настройка
    obs.params.set("SimpleOutput/RecRBTime", "300"); // стример поставил 5 минут сам
    obs.requests.length = 0;
    await command("replay_setup", { seconds: 60 }); // F5: настройка расширения та же
    expect(obs.params.get("SimpleOutput/RecRBTime"), "значение стримера не тронуто").toBe("300");
    expect(obs.requests).not.toContain("SetProfileParameter");
    expect(obs.requests, "и буфер не перезапущен — хвост эфира цел").not.toContain("StopReplayBuffer");
  });

  test("та же длина повторно — буфер НЕ перезапускается (хвост не теряем зря)", async () => {
    const obs = await bootConnected();
    await command("replay_setup", { seconds: 60 });
    obs.requests.length = 0;
    await command("replay_setup", { seconds: 60 });
    expect(obs.requests).not.toContain("StopReplayBuffer");
  });

  test("сохранение клипа при незапущенном буфере — честная ошибка про OBS", async () => {
    await bootConnected();
    const res = await command("replay_save");
    expect(res.success).toBe(false);
    expect(res.error).toContain("Replay Buffer");
  });

  test("буфер запущен — клип сохраняется", async () => {
    const obs = await bootConnected();
    await command("replay_setup", { seconds: 60 });
    const res = await command("replay_save");
    expect(res.success).toBe(true);
    expect(obs.requests).toContain("SaveReplayBuffer");
  });
});

describe("сторож живого матча (background, SEAM-02)", () => {
  async function liveQuery(tabId = 5): Promise<{ live: boolean }> {
    for (const fn of wiring.onMessage) {
      const res = fn({ type: "postgame_live_query" }, { tab: { id: tabId } });
      if (res !== undefined) return (await res) as { live: boolean };
    }
    throw new Error("обработчик postgame_live_query не найден");
  }

  test("ответившая живая вкладка блокирует, отсутствие вкладок — pass", async () => {
    await bootConnected();
    wiring.siteTabs = [{ id: 9, live: true, url: "https://polemicagame.com/game/1" }];
    expect((await liveQuery()).live).toBe(true);
    wiring.siteTabs = [];
    expect((await liveQuery()).live).toBe(false);
  });

  test("SEAM-02: осиротевшая вкладка на URL комнаты считается живым матчем", async () => {
    await bootConnected();
    // Автообновление: старый content-скрипт молчит, но вкладка жива и стоит
    // на игровой комнате — автоклик «Покинуть игру» должен быть запрещён.
    wiring.siteTabs = [{ id: 9, silent: true, url: "https://polemicagame.com/game/42" }];
    expect((await liveQuery()).live).toBe(true);
  });

  test("fail-open сохранён: молчание БЕЗ признаков комнаты не блокирует", async () => {
    await bootConnected();
    wiring.siteTabs = [
      // страница поиска: не комната
      { id: 9, silent: true, url: "https://polemicagame.com/game-search" },
      // усыплённая комната: вкладки фактически нет
      { id: 11, silent: true, discarded: true, url: "https://polemicagame.com/game/3" },
    ];
    expect((await liveQuery()).live).toBe(false);
  });

  test("вкладка отправителя исключается из опроса", async () => {
    await bootConnected();
    wiring.siteTabs = [{ id: 5, silent: true, url: "https://polemicagame.com/game/9" }];
    expect((await liveQuery(5)).live, "своё молчание — не чужой матч").toBe(false);
  });
});

describe("зависшая вкладка ≠ отказавшая: пер-вкладочный таймаут (adversarial 29.08.2026, Н-1)", () => {
  async function liveQuery(tabId = 5): Promise<{ live: boolean }> {
    for (const fn of wiring.onMessage) {
      const res = fn({ type: "postgame_live_query" }, { tab: { id: tabId } });
      if (res !== undefined) return (await res) as { live: boolean };
    }
    throw new Error("обработчик postgame_live_query не найден");
  }

  test("зависшая вкладка не глушит вердикт по соседнему орфану — ответ доезжает", async () => {
    await bootConnected();
    // Раньше Promise.all без таймаута висел на вкладке 11 вечно: фон не
    // отвечал, контент через свои 3 с уходил в fail-open, и вычисленный
    // вердикт по орфану 9 пропадал. Таймаут 1500 мс возвращает ответ.
    wiring.siteTabs = [
      { id: 9, silent: true, url: "https://polemicagame.com/game/42" },
      { id: 11, hang: true, url: "https://polemicagame.com/game-search" },
    ];
    expect((await liveQuery()).live, "орфан-комната блокирует, зависание не мешает").toBe(true);
  }, 10_000);

  test("зависшая вкладка на URL комнаты сама считается комнатой (race → URL-фолбэк)", async () => {
    const obs = await bootConnected();
    await command("record_start", undefined, 5);
    wiring.siteTabs = [{ id: 9, hang: true, url: "https://polemicagame.com/game/7" }];
    const stop = await command("record_stop", undefined, 5);
    expect(stop.data?.ignored).toBe("other_room_tabs");
    expect(obs.recording, "запись не сиротеет из-за зависшего main thread").toBe(true);
  }, 10_000);
});
