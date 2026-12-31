/**
 * Фича: кнопка «В поиск» после конца игры и для умершего игрока.
 *
 * Боль (владелец, 07.08.2026): после конца игры (или смерти — убитого сайт
 * сам переводит в зрители) путь обратно в очередь — это «куча окон»: модалка
 * статистики → «Поиск игры» в её футере → страница поиска → там сервер ещё
 * держит игрока в игре → «Покинуть игру» → модалка подтверждения →
 * «Покинуть лобби» → и только потом «Играть».
 *
 * Флоу сверен с живыми бандлами (07.08.2026):
 *  - конец игры: роллер рисует `.ended.ended-mafia|ended-civilian`
 *    (RollerFixedState), затем `game_statistics_saved` сам открывает модалку
 *    статистики; в её футере есть «Поиск игры» → goToUrl("/game-search") —
 *    но «Играть» она за игрока не жмёт;
 *  - выбытие: обычная смерть (`on_remote_strike` → updatePlayer(isKilled))
 *    комнату НЕ меняет — игрок сидит мёртвым и досматривает матч, а его
 *    плитка получает класс state-killed / state-voted / state-disqualified
 *    (жалоба 07.08.2026: «меня заголосовали — кнопки в новую игру нет»);
 *    в зрители (`?role=viewer`) сайт уводит только по `on_self_strike`
 *    (кик/страйк). `userInGame` на сервере в обоих случаях остаётся;
 *  - страница поиска при `userInGame`: вместо «Играть» рисуется блок
 *    `.p-play__profile-game--decide` («Продолжить игру» / «Покинуть игру»);
 *    «Покинуть игру» = quitGame(false) — только открывает модалку
 *    подтверждения `.confirmQuit`; её кнопка «Покинуть лобби» =
 *    quitGame(true) → POST /api/games/quit → userInGame сброшен → рисуются
 *    очереди и «Играть».
 *
 * Быстрый путь для достоверно завершённого матча: заранее подготавливаем
 * соединение поиска без постановки в очередь. Явный клик при включённом
 * пропуске подтверждения разрешает единственный HTTP quit; только его ACK
 * разрешает прямой запрос поиска в этой вкладке. До quit сохраняется мост:
 * неизвестный результат выхода требует ручного продолжения, подтверждённый
 * выход позволяет восстановить очередь после штатного перехода сайта.
 *
 * Для выбытия/зрителя, ручного подтверждения и холодного соединения остаётся
 * прежняя механика — два шага с одноразовым мостом sessionStorage
 * (формат и TTL — общий модуль requeue-pending):
 *  1. В комнате: плавающая кнопка «В поиск» — ТОЛЬКО когда матч завершён
 *     (победа одной из сторон), вкладка в режиме зрителя или игрок из матча
 *     ВЫБЫЛ (убит/заголосован/дисквалифицирован). Живому игроку посреди
 *     матча кнопка не показывается никогда: увести его — значит сорвать игру
 *     остальным. Кнопка плавающая и поверх модалок: модалка статистики
 *     открывается сама, и кнопка в `.ended` была бы под ней.
 *  2. На поиске: свежий мост взводит машину «выйти и встать в поиск»:
 *     [решающий блок? → «Покинуть игру» → «Покинуть лобби»] → «Играть».
 *     Мост создаёт клик игрока или включённое им «Авто при 9», когда
 *     в выбранной очереди ровно девять игроков.
 *
 * Почему автоклик по модалке подтверждения здесь допустим (осознанное
 * исключение из правила «модалка сайта — решает игрок»): эта модалка —
 * ровно одно из «окон», которые игрок попросил пропустить, нажав нашу
 * кнопку с явной подписью. Исключение узкое: ТОЛЬКО `.confirmQuit`, только
 * при живом мосте; любая другая модалка (капча подтверждения почты, «Ошибка!»
 * после неудачного quit) останавливает машину насовсем.
 *
 * ПРИНЦИП ЖИВУЧЕСТИ — как в queue-requeue (RQ-3): тики идут от мутаций DOM,
 * а страница может замереть (лоадер quit-а завис, блок не перерисовался).
 * Каждая ждущая ветка обязана планировать собственное пробуждение общим
 * decision-таймером; дедлайн эпизода — терминальный warn, а не молчание.
 */
import { onDomChange, onDomChangeImmediate, safeClick, isVisible } from "@core/dom";
import { browser } from "@core/env";
import { SITE, TEXT, hasPhaseMarker, matchFinishedVisible } from "@core/selectors";
import { gameRouteKey, isGameRoomPath, isSearchPath } from "@shared/routes";
import { DIRECT_HANDOFF_TTL_MS, previousGameId, roomGameId } from "../search-handoff";
import { isRunningStageText } from "./queue-requeue";
import { log } from "@core/log";
import { QUEUE_TITLES } from "@core/queue-state";
import { readPostgameMode, type PostgameMode } from "@shared/postgame-mode";
import { mountQueuePanel } from "./postgame-queue-panel";
import { nextModeChoice } from "./postgame-mode-choice";
import { onMessage, sendRuntime } from "@core/messaging";
import { showToast } from "@core/toast";
import { refreshMark, validateMark } from "./requeue-pending";
import type { MarkFailure } from "./requeue-pending";
import type { Feature, FeatureContext } from "@core/feature";
import type { Settings } from "@shared/types";

const SCOPE = "postgame-search";

/** Мост «клик по кнопке в комнате → машина на странице поиска». Ключ СВОЙ:
 *  мост queue-requeue (pn_requeue_pending) несёт другую семантику — «лобби
 *  развалилось», и его потребитель не умеет в выход из игры. */
export const POSTGAME_PENDING_KEY = "pn_postgame_pending";

/** Наша кнопка в комнате. */
export const BUTTON_ID = "pn-postgame-search";
/** Панелька с составом очередей — живёт и умирает вместе с кнопкой. */
export const QUEUES_ID = "pn-postgame-queues";
/** Общая полоса: очереди и кнопка стоят В ОДНУ СТРОКУ (см. barElement). */
export const BAR_ID = "pn-postgame-bar";

/**
 * Полоса внизу экрана, в которой живут и состав очередей, и кнопка «В поиск».
 *
 * Раньше панель очередей висела ОТДЕЛЬНО, на 62px выше кнопки, и на экранах
 * пониже садилась прямо на плитки игроков (скриншот пользователя 12.08.2026:
 * у владельца всё в порядке, у него — поверх камер). Одна строка занимает ту
 * же свободную полосу, что и сама кнопка, и лишней высоты не добавляет.
 *
 * `max-width` и перенос — на случай узкого окна: строка сожмётся, а не
 * уедет за край экрана.
 */
function barElement(): HTMLElement {
  const existing = document.getElementById(BAR_ID);
  if (existing) return existing;
  const bar = document.createElement("div");
  bar.id = BAR_ID;
  (document.body || document.documentElement).appendChild(bar);
  return bar;
}
let queuePanel: ReturnType<typeof mountQueuePanel> | null = null;
let panelRoom = "";

/**
 * Дедлайн эпизода на странице поиска. Внутри должны уместиться: рендер
 * решающего блока, два наших клика, POST /api/games/quit и перерисовка
 * очередей. 30 с — с запасом; дольше значит что-то пошло не так, и честный
 * warn с тостом лучше вечного ожидания.
 */
const EPISODE_WINDOW_MS = 30_000;
/**
 * Добавка к дедлайну, пока машина ЖДЁТ подтверждения модалки человеком
 * (настройка postgame_skip_confirm_enabled=false): думать над «Покинуть
 * лобби» можно дольше, чем машине — кликать. Конечная: вечное ожидание —
 * это молчаливая смерть, которой быть не должно.
 */
const CONFIRM_WAIT_EXTRA_MS = 120_000;
/**
 * Выдержка перед первым кликом «Играть» (разбор лога 07.08.2026, 18:29).
 *
 * Сайт узнаёт «игрок ещё в игре» ЛЕНИВО — от сервера в ответ на попытку
 * поиска или из списка лобби. Первые секунды после загрузки он рисует
 * «Играть» даже тому, кого сервер из игры не выписал, и наш мгновенный клик
 * уходил `toggleSearch`-ом: сервер отвечал illegalState=in_game, а
 * `searchBtnLoading` в этой ветке НЕ сбрасывается — вместо кнопки навсегда
 * оставалась крутилка (лечится только F5).
 *
 * Ждём одинаково для ЛЮБОГО источника моста. Сначала казалось, что с экрана
 * победы сервер игрока уже отпустил и хватит короткой паузы, но лог владельца
 * показал обратное: он шёл ровно с экрана победы и получил «Покинуть игру».
 * Единственный достоверный сигнал «сервер ещё держит» — решающий блок, и
 * дождаться его дешевле, чем зажать страницу.
 *
 * Выдержка не нужна, когда статус уже известен: решающий блок видели или
 * наши шаги ходили.
 */
const PLAY_SETTLE_MS = 8000;
/**
 * Самолечение зависшей крутилки (второй пояс того же разбора): лоадер на
 * месте кнопки «Играть» без секундомера дольше этого срока — страница
 * зажата (`searchBtnLoading` уже не сбросится никогда). Одна перезагрузка
 * с перевзводом моста; повторное зажатие — честная сдача.
 */
const JAM_RELOAD_AFTER_MS = 8000;
/**
 * Пауза перед ПОВТОРОМ того же шага: сайт должен успеть отреагировать на
 * предыдущий клик, а мы — не долбить кнопку.
 */
const MIN_CLICK_INTERVAL_MS = 1200;
/**
 * Пауза при переходе к СЛЕДУЮЩЕМУ шагу. Модалка подтверждения — прямое
 * следствие нашего же клика по «Покинуть игру», ждать её лишнюю секунду
 * незачем: пока машина молчала, игрок успевал дожать всё руками и решал,
 * что расширение не работает (лог 07.08.2026, 20:57).
 */
const NEXT_STAGE_MIN_MS = 250;
/** Бюджет попыток НА КАЖДЫЙ шаг (quit / confirm / play). */
const MAX_STAGE_ATTEMPTS = 3;
/** Игрок только что действовал сам — дорога его (инвариант §4 п.2). */
const USER_BACKOFF_MS = 2000;
/** Ниже не планируем: нулевые задержки складываются в горячий цикл. */
const MIN_DECISION_DELAY_MS = 50;
/** Пауза перед решением после возврата вкладки (порядок событий не определён). */
const FOREGROUND_GRACE_MS = 300;

/**
 * Родовые обёртки модалок страницы поиска (vue-js-modal + собственный
 * BaseModal сайта). Нужны для стоп-гейта «чужая модалка»: например, у
 * игрока с неподтверждённой почтой «Играть» шлёт капчу подтверждения —
 * появившуюся капчу машина обязана распознать как «дальше решает игрок».
 */
const SITE_MODAL_SELECTOR = SITE.siteModalsWide;

/** Человекочитаемые причины отказа метки — в лог поддержки. */
const MARK_FAILURE_TEXT: Record<MarkFailure, string> = {
  corrupt: "метка повреждена",
  future: "метка из будущего",
  expired: "метка устарела",
  capped: "эпизод старше потолка",
};

let settings: Settings | null = null;
// Настройка с компьютера может приехать с бэкапом. Ограничиваем только
// рабочую копию: ручное подтверждение отключает и прямой выход без модалки.
let manualExit = false;
let cancelPlatformCheck: (() => void) | null = null;
function effectiveSettings(value: Settings): Settings {
  return manualExit ? { ...value, postgame_skip_confirm_enabled: false } : value;
}
let unsubscribe: (() => void) | null = null;
let offInvitation: (() => void) | null = null;
let visibilityListener: (() => void) | null = null;
let trustedListener: ((e: Event) => void) | null = null;
let messageUnsub: (() => void) | null = null;
let pagehideListener: (() => void) | null = null;
let pageshowListener: ((event: PageTransitionEvent) => void) | null = null;
let pageHiding = false;

// ── общий decision-таймер (паттерн queue-requeue, RQ-3) ──

let decisionTimer: ReturnType<typeof setTimeout> | null = null;
/** Когда сработает запланированное решение (0 — не запланировано). */
let decisionAt = 0;

/** Запланировать tick(); таймер один, побеждает самое раннее время. */
function scheduleDecision(delayMs: number): void {
  const delay = Math.max(delayMs, MIN_DECISION_DELAY_MS);
  const at = Date.now() + delay;
  if (decisionTimer && decisionAt <= at) return;
  if (decisionTimer) clearTimeout(decisionTimer);
  decisionAt = at;
  decisionTimer = setTimeout(() => {
    decisionTimer = null;
    decisionAt = 0;
    tick();
  }, delay);
}

function cancelDecision(): void {
  if (decisionTimer) clearTimeout(decisionTimer);
  decisionTimer = null;
  decisionAt = 0;
}

// ── состояние машины страницы поиска ──

/** Мост потреблён — машина взведена. */
let armed = false;
/** Момент взвода (начало эпизода, точка отсчёта дедлайна). */
let armedAt = 0;
/** Попытки по шагам. */
let quitAttempts = 0;
let confirmAttempts = 0;
let playAttempts = 0;
let episodeMode: PostgameMode = "site";
let episodeAuto = false;
let modeAttempts = 0;
let lastClickAt = 0;
/** Какой шаг кликали последним — пауза зависит от того, тот же он или новый. */
let lastClickStage = "";
/** Последнее НАСТОЯЩЕЕ действие игрока (isTrusted проверяет слушатель). */
let lastTrustedInputAt = 0;
/** Латчи «сказали один раз» — машина тикает четыре раза в секунду. */
let backoffLogged = false;
let hiddenLogged = false;
let waitConfirmLogged = false;
let settleLogged = false;
/** Модалку подтверждения в этом эпизоде уже видели (чья бы она ни была). */
let confirmSeen = false;
/** Машина стоит перед модалкой и ждёт человека (расширенный дедлайн). */
let waitingForConfirm = false;
/** Мост уже переживал самолечебную перезагрузку — второй не будет. */
let markReloaded = false;
/** issuedAt потреблённого моста: перевзвод обязан сохранить потолок эпизода. */
let markIssuedAt = 0;
/** Решающий блок видели в этом эпизоде — статус игрока серверу известен. */
let decideSeen = false;
/** С какого момента на месте «Играть» висит лоадер (0 — не висит). */
let loaderSince = 0;
/** pathname последнего тика: "" — ещё не тикали. */
let lastPathname = "";

// ── сторож живого матча (ревью 07.08.2026, блокер A) ──

/**
 * Результат опроса «держит ли другая вкладка живой матч». Опрос обязателен
 * перед автокликом «Покинуть игру»: viewer-вкладка (?role=viewer) бывает и у
 * ЖИВОГО игрока — сайт сам открывает стримеру stream window с этим query, и
 * мост, взведённый в ней, без сторожа выписал бы игрока из идущего матча.
 * Fail-open: отказ канала (осиротевшая вкладка, спящий SW) не блокирует
 * явное действие игрока — сторож дополнительный, не единственный.
 */
let liveProbe:
  | { status: "idle" }
  | { status: "pending"; startedAt: number }
  | { status: "done"; live: boolean; at: number } = { status: "idle" };
/** Свежесть вердикта опроса: retry-клики в пределах окна его переиспользуют. */
const PROBE_FRESH_MS = 5000;
/** Ответ дольше этого — считаем канал отказавшим (fail-open). */
const PROBE_TIMEOUT_MS = 3000;

function startLiveProbe(): void {
  const pending = { status: "pending" as const, startedAt: Date.now() };
  liveProbe = pending;
  void sendRuntime<{ live?: boolean }>({ type: "postgame_live_query" }).then((res) => {
    // Only this still-pending probe may publish its answer. A reset, disable,
    // timeout or newer episode invalidates the identity, including late false
    // answers that would otherwise bypass the new episode's live-match guard.
    if (!armed || !settings || settings.postgame_requeue_enabled === false || liveProbe !== pending) return;
    if (episodeAuto && res?.live !== false && res?.live !== true) {
      giveUp("не удалось проверить, идёт ли матч в другой вкладке");
      return;
    }
    // undefined = канал отказал (нет фона/осиротели) — честное «не знаю»,
    // трактуемое как «не живой» (fail-open, см. комментарий выше).
    liveProbe = { status: "done", live: res?.live === true, at: Date.now() };
    scheduleDecision(MIN_DECISION_DELAY_MS);
  });
}

/**
 * Гейт сторожа перед опасным шагом. «wait» — вердикта ещё нет, ждущая ветка
 * запланирована; «live» — живой матч подтверждён, шаг запрещён; «pass» —
 * дорога свободна (включая fail-open по отказу/таймауту канала).
 */
function liveMatchGate(now: number): "pass" | "wait" | "live" {
  const fresh = liveProbe.status === "done" && now - liveProbe.at <= PROBE_FRESH_MS;
  if (!fresh) {
    if (liveProbe.status === "pending" && now - liveProbe.startedAt <= PROBE_TIMEOUT_MS) {
      // Ответ в пути; его колбэк разбудит машину сам. Таймер — страховка
      // на случай молча умершего канала (тогда сработает таймаут ниже).
      scheduleDecision(300);
      return "wait";
    }
    if (liveProbe.status === "pending") {
      if (episodeAuto) {
        giveUp("другие вкладки не ответили на проверку");
        return "wait";
      }
      // Таймаут канала: честное «не знаю» = fail-open, идём дальше.
      liveProbe = { status: "done", live: false, at: now };
    } else {
      startLiveProbe();
      scheduleDecision(PROBE_TIMEOUT_MS + 100);
      return "wait";
    }
  }
  return liveProbe.status === "done" && liveProbe.live ? "live" : "pass";
}

/**
 * Отметить настоящее действие игрока. Экспорт — тестовый шов: jsdom не умеет
 * создавать доверенные события, а бэкофф обязан быть покрыт мутационно.
 */
export function noteTrustedInput(): void {
  lastTrustedInputAt = Date.now();
  trustedInputVersion++;
  if (postgameDirectRun || postgameDirectResume) cancelPostgameDirect(true);
}

function norm(text: string | null | undefined): string {
  return (text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function resetEpisode(): void {
  offInvitation?.();
  offInvitation = null;
  document.removeEventListener("click", observeQuitClick, true);
  episodeMode = "site";
  episodeAuto = false;
  modeAttempts = 0;
  armed = false;
  armedAt = 0;
  quitAttempts = 0;
  confirmAttempts = 0;
  playAttempts = 0;
  lastClickAt = 0;
  lastClickStage = "";
  backoffLogged = false;
  hiddenLogged = false;
  waitConfirmLogged = false;
  settleLogged = false;
  confirmSeen = false;
  waitingForConfirm = false;
  markReloaded = false;
  markIssuedAt = 0;
  decideSeen = false;
  loaderSince = 0;
  liveProbe = { status: "idle" };
}

/**
 * Записать мост. Формат совместим с requeue-pending (validateMark читает
 * issuedAt/refreshedAt и игнорирует лишние поля); `reloaded` — наша добавка
 * для одноразового самолечения. Недоверие симметрично: при чтении принимаем
 * только буквальный true.
 */
function writePostgameMark(reloaded: boolean, issuedAt: number): void {
  const now = Date.now();
  const base = refreshMark({ issuedAt, refreshedAt: issuedAt }, now);
  sessionStorage.setItem(POSTGAME_PENDING_KEY, JSON.stringify({ ...base, reloaded, mode: episodeMode, auto: episodeAuto }));
}

// ── finished-match fast path (transport owns the authenticated page client) ──

export interface DirectPostgamePort {
  prepare(): void;
  cancel(): void;
  start(signalAt: number): boolean;
  resume(signalAt: number, queued: boolean, previousGameId?: number): void;
  enterGame(): boolean;
  handoff?(): void;
}

type PostgameDirectStage = "pending" | "quitting" | "search" | "queued";
interface PostgameDirectRun {
  signalAt: number;
  identity: string;
  input: number;
  stage: PostgameDirectStage;
  found: boolean;
  handoffAt: number;
  cancelAuthorization: Set<() => void>;
}
interface PostgameDirectResume {
  signalAt: number;
  queued: boolean;
  previousGameId?: number;
  requested: boolean;
}

const DIRECT_WINDOW_MS = 20_000;
let postgameDirectPort: DirectPostgamePort | null = null;
let directWarmIdentity: string | null = null;
let postgameDirectRun: PostgameDirectRun | null = null;
let postgameDirectResume: PostgameDirectResume | null = null;
let trustedInputVersion = 0;
// A granted POST may have succeeded even when its reply was lost. Never
// issue a second automatic quit for this game in the same document.
let directUnsafeIdentity: string | null = null;

export function setDirectPostgamePort(port: DirectPostgamePort | null): void {
  if (postgameDirectPort === port) return;
  cancelPostgameDirect(false);
  postgameDirectPort = port;
  if (settings) tick();
}

/**
 * Require an actual game id, and reject disagreement during a room change.
 * Зритель — не игрок этого матча: выходить ему не из чего, и готовить ему
 * поисковое соединение на чужом экране итога незачем (ревью 09.11.2026,
 * docs/postgame-direct: «Viewer… retain the existing page flow»).
 */
function finishedGameIdentity(): string | null {
  if (!settings || settings.postgame_requeue_enabled === false ||
      settings.postgame_skip_confirm_enabled === false || !canLeaveRoom() || !matchFinishedVisible() ||
      isViewerMode()) return null;
  const id = roomGameId();
  return id ? `${gameRouteKey(location)}#${id}` : null;
}

function removeDirectMark(signalAt: number): void {
  try {
    const raw = sessionStorage.getItem(POSTGAME_PENDING_KEY);
    if (raw && (JSON.parse(raw) as { issuedAt?: unknown }).issuedAt === signalAt) {
      sessionStorage.removeItem(POSTGAME_PENDING_KEY);
    }
  } catch { /* unavailable storage cannot authorize another action */ }
}

function writeDirectPostgameMark(value: PostgameDirectRun): boolean {
  try {
    const base = refreshMark({ issuedAt: value.signalAt, refreshedAt: value.signalAt }, Date.now());
    sessionStorage.setItem(POSTGAME_PENDING_KEY, JSON.stringify({
      ...base, direct: true, stage: value.stage, signalAt: value.signalAt,
      previousGameId: value.stage === "quitting" ? undefined : roomGameId(),
    }));
    return true;
  } catch { return false; }
}

function cancelPostgameDirect(clearMark: boolean): void {
  const value = postgameDirectRun;
  const resume = postgameDirectResume;
  if (value || resume) cancelDecision();
  postgameDirectRun = null;
  postgameDirectResume = null;
  directWarmIdentity = null;
  for (const abort of value?.cancelAuthorization ?? []) abort();
  if (clearMark) {
    if (value) removeDirectMark(value.signalAt);
    if (resume) removeDirectMark(resume.signalAt);
  }
  postgameDirectPort?.cancel();
}

function directRoomMayAct(value: PostgameDirectRun): boolean {
  return postgameDirectRun === value && Date.now() >= value.signalAt &&
    Date.now() - value.signalAt < DIRECT_WINDOW_MS && !document.hidden &&
    value.input === trustedInputVersion && finishedGameIdentity() === value.identity;
}

/** Same cross-tab live-match guard and timeout policy as the legacy quit gate. */
function queryDirectLiveMatch(value: PostgameDirectRun): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (live: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      value.cancelAuthorization.delete(abort);
      resolve(!live && directRoomMayAct(value));
    };
    const abort = () => finish(true);
    const timer = setTimeout(() => finish(false), PROBE_TIMEOUT_MS);
    value.cancelAuthorization.add(abort);
    void sendRuntime<{ live?: boolean }>({ type: "postgame_live_query" })
      .then(reply => finish(reply?.live === true), () => finish(false));
  });
}

export function canPostgameDirectAct(
  signalAt: number,
  action: "quit" | "start" | "resume",
): boolean | Promise<boolean> {
  if (action === "resume") {
    const value = postgameDirectResume;
    return !!value && value.signalAt === signalAt && !!settings &&
      settings.postgame_requeue_enabled !== false && settings.postgame_skip_confirm_enabled !== false &&
      isSearchPath(location.pathname) && !document.hidden &&
      Date.now() >= signalAt && Date.now() - signalAt < DIRECT_HANDOFF_TTL_MS &&
      Date.now() - lastTrustedInputAt >= USER_BACKOFF_MS;
  }
  const value = postgameDirectRun;
  const stage = action === "quit" ? "pending" : "search";
  if (!value || value.signalAt !== signalAt || value.stage !== stage || !directRoomMayAct(value)) return false;
  return queryDirectLiveMatch(value).then(pass => {
    if (!pass || value.stage !== stage || !directRoomMayAct(value)) return false;
    if (action === "quit") {
      value.stage = "quitting";
      // Write before granting the POST: the site's own 2-second redirect can
      // destroy this document before either the HTTP or queue ACK arrives.
      if (!writeDirectPostgameMark(value)) {
        value.stage = "pending";
        return false;
      }
      directUnsafeIdentity = value.identity;
    }
    return true;
  });
}

function finishPostgameDirect(value: PostgameDirectRun): void {
  if (!directRoomMayAct(value)) return;
  if (value.handoffAt > Date.now()) {
    scheduleDecision(value.handoffAt - Date.now());
    return;
  }
  if (value.found && postgameDirectPort?.enterGame()) {
    postgameDirectPort.handoff?.();
    directWarmIdentity = null;
    removeDirectMark(value.signalAt);
    postgameDirectRun = null;
    return;
  }
  // Передача ДО навигации: отмена в её окне не снимет подтверждённую очередь.
  postgameDirectPort?.handoff?.();
  directWarmIdentity = null;
  postgameDirectRun = null;
  location.assign("/game-search");
}

export function notePostgameDirectResult(
  state: string, signalAt: number, sentAt: number, at: number,
  firstSentAt = sentAt, attempt = 1,
): void {
  const value = postgameDirectRun;
  if (!value || signalAt !== value.signalAt) return;
  if (state === "deferred") { cancelPostgameDirect(true); syncButton(canLeaveRoom()); return; }
  if (!directRoomMayAct(value)) { cancelPostgameDirect(true); return; }
  if (state === "quit-confirmed" && value.stage === "quitting") {
    value.stage = "search";
    if (!writeDirectPostgameMark(value)) {
      // The persisted quitting marker remains conservative on navigation.
      cancelPostgameDirect(false);
      showToast("Выход подтверждён. Продолжите поиск вручную", { key: "postgame-direct-storage" });
    }
    return;
  }
  if (state === "sent") {
    log.info(SCOPE, "прямой запрос поиска после игры отправлен, мс:", sentAt - signalAt, "попытка", attempt);
    return;
  }
  if (state === "queued" && (value.stage === "search" || value.stage === "queued")) {
    value.stage = "queued";
    writeDirectPostgameMark(value);
    log.info(SCOPE, "сервер подтвердил поиск после игры, мс:", {
      attempt, clickToFirstRequest: firstSentAt - signalAt, clickToRequest: sentAt - signalAt,
      clickToAck: at - signalAt, requestToAck: at - sentAt,
    });
  } else if (state === "found" && (value.stage === "search" || value.stage === "queued")) {
    value.found = true;
  } else if (!["unavailable", "refused", "quit-unknown"].includes(state)) return;
  // An unknown quit is deliberately left as stage=quitting. Landing in search
  // must ask the user, rather than retrying either quit or startSearch.
  if (state === "quit-unknown" && value.stage !== "quitting") {
    cancelPostgameDirect(true);
    return;
  }
  value.handoffAt = Date.now() + MIN_DECISION_DELAY_MS;
  scheduleDecision(MIN_DECISION_DELAY_MS);
}

export function postgameDirectResumeFinished(state: string, signalAt: number): void {
  const value = postgameDirectResume;
  if (!value || value.signalAt !== signalAt) return;
  value.requested = false;
  if (state === "deferred") { scheduleDecision(FOREGROUND_GRACE_MS); return; }
  cancelDecision();
  removeDirectMark(value.signalAt);
  postgameDirectResume = null;
  if (state === "timeout" || state === "refused") {
    showToast("Поиск не восстановился. Нажмите «Играть», чтобы продолжить", { key: "postgame-direct-resume-failed" });
  }
}

function tryPostgameDirectResume(): void {
  const value = postgameDirectResume;
  if (!value) return;
  if (Date.now() < value.signalAt || Date.now() - value.signalAt >= DIRECT_HANDOFF_TTL_MS) {
    postgameDirectPort?.cancel();
    postgameDirectResumeFinished("timeout", value.signalAt);
    return;
  }
  if (!canPostgameDirectAct(value.signalAt, "resume")) {
    scheduleDecision(document.hidden
      ? value.signalAt + DIRECT_HANDOFF_TTL_MS - Date.now() + 50
      : Math.max(FOREGROUND_GRACE_MS, lastTrustedInputAt + USER_BACKOFF_MS - Date.now() + 100));
    return;
  }
  if (!value.requested && postgameDirectPort) {
    value.requested = true;
    postgameDirectPort.resume(value.signalAt, value.queued, value.previousGameId);
  }
  scheduleDecision(value.signalAt + DIRECT_HANDOFF_TTL_MS - Date.now() + 50);
}

/** Переподготовок после истечения — одна на матч: молчаливой потере ускорения — нет, бесконечным — тоже нет. */
let rewarmedIdentity: string | null = null;
/** Транспорт: подготовленное соединение истекло, клика не было. */
export function notePostgameWarmExpired(): void {
  if (!directWarmIdentity || directWarmIdentity === rewarmedIdentity) {
    log.info(SCOPE, "подготовленное соединение истекло; клик пойдёт обычным путём");
    return;
  }
  rewarmedIdentity = directWarmIdentity;
  directWarmIdentity = null;
  log.info(SCOPE, "подготовленное соединение истекло — готовим заново");
  scheduleDecision(0);
}

function syncPostgameDirectRoom(): void {
  const identity = document.hidden || readPostgameMode(settings?.postgame_mode) !== "site" ? null : finishedGameIdentity();
  const value = postgameDirectRun;
  if (value) {
    if (!directRoomMayAct(value)) {
      const expired = Date.now() - value.signalAt >= DIRECT_WINDOW_MS;
      cancelPostgameDirect(true);
      if (expired) showToast("Не удалось подтвердить поиск. Продолжите вручную", { key: "postgame-direct-timeout" });
      return;
    }
    if (value.handoffAt) finishPostgameDirect(value);
    return;
  }
  if (directWarmIdentity === identity) return;
  if (directWarmIdentity) postgameDirectPort?.cancel();
  directWarmIdentity = identity;
  if (identity && identity !== directUnsafeIdentity) postgameDirectPort?.prepare();
}

function startPostgameDirect(signalAt: number): boolean {
  const identity = finishedGameIdentity();
  if (!identity || identity !== directWarmIdentity || identity === directUnsafeIdentity || document.hidden || !postgameDirectPort) return false;
  const value: PostgameDirectRun = {
    signalAt, identity, input: trustedInputVersion, stage: "pending", found: false,
    handoffAt: 0, cancelAuthorization: new Set(),
  };
  postgameDirectRun = value;
  if (!postgameDirectPort.start(signalAt)) {
    postgameDirectRun = null;
    postgameDirectPort.cancel();
    directWarmIdentity = null;
    return false;
  }
  scheduleDecision(DIRECT_WINDOW_MS);
  return true;
}

// ── комната: кнопка ──

/**
 * Вкладка в режиме зрителя. Ровно так сайт помечает и умершего игрока
 * (`on_self_strike` → location="/game?role=viewer&game_id=…"), и обычного
 * зрителя. Различать их не нужно: страница поиска сама скажет, держит ли
 * сервер игрока в игре (решающий блок), а зрителю машина просто нажмёт
 * «Играть» — ровно то, что обещает подпись кнопки.
 */
function isViewerMode(): boolean {
  try {
    return new URLSearchParams(location.search).get("role") === "viewer";
  } catch {
    return false;
  }
}

/**
 * Матч окончен ДЛЯ МЕНЯ: меня убили, заголосовали или дисквалифицировали.
 *
 * Отдельно от isViewerMode: в зрители сайт переводит только по
 * `on_self_strike` (кик/страйк), а обычное выбытие — `on_remote_strike` →
 * `updatePlayer(isKilled)`: игрок остаётся в комнате с той же ссылкой и
 * досматривает игру. Кнопки «В поиск» ему не доставалось, хотя играть ему
 * уже нечего (жалоба владельца 07.08.2026 со скриншотом: «Ночь 2 — Убит»,
 * идёт День 3, кнопки нет).
 */
function isEliminated(): boolean {
  return !!visibleEl(SITE.myEliminatedState);
}

/** Про недоступное хранилище при клике уже предупредили (один раз). */
let clickStorageWarned = false;

function canLeaveRoom(): boolean {
  return !!settings && settings.postgame_requeue_enabled !== false &&
    isGameRoomPath(location.pathname) && !isStreamCaptureWindow() &&
    (matchFinishedVisible() || isViewerMode() || isEliminated());
}

function onButtonClick(automatic = false): void {
  if (postgameDirectRun || queuePanel?.isSaving()) return;
  // The observer is throttled: validate the current room at action time.
  if (!canLeaveRoom()) { syncButton(false); return; }
  queuePanel?.stop();
  episodeMode = readPostgameMode(settings?.postgame_mode);
  episodeAuto = automatic;
  const signalAt = Date.now();
  const identity = finishedGameIdentity();
  // A previous automatic quit for this game may still be in flight.
  // An explicit second click only opens search for manual continuation.
  if (identity && identity === directUnsafeIdentity) {
    location.assign("/game-search");
    return;
  }
  let saved = false;
  try {
    writePostgameMark(false, signalAt);
    saved = true;
  } catch {
    if (!clickStorageWarned) {
      clickStorageWarned = true;
      log.warn(SCOPE, "мост «В поиск» не сохранён: хранилище страницы недоступно");
    }
  }
  // Подготовленный сокет использует настройки сайта. Явный выбор режима
  // применяем через штатные галочки перед «Играть», без подмены на другой стол.
  if (saved && episodeMode === "site" && startPostgameDirect(signalAt)) {
    syncButton(true);
    showToast("Выхожу из завершённой игры и встаю в поиск… 🔁", { key: "postgame-direct-start" });
    log.info(SCOPE, "кнопка «В поиск» нажата — запускаем подготовленный поиск в этой вкладке");
    return;
  }
  log.info(SCOPE, automatic
    ? `«Авто при 9»: в очереди «${QUEUE_TITLES[episodeMode]}» 9 игроков — переходим к поиску`
    : "кнопка «В поиск» нажата — уходим на страницу поиска");
  location.assign("/game-search");
}

function syncQueuePanel(show: boolean): void {
  const existing = document.getElementById(QUEUES_ID);
  const room = gameRouteKey(location);
  if (!show || !existing || panelRoom !== room) {
    queuePanel?.remove();
    queuePanel = null;
    existing?.remove();
  }
  if (!show || !settings) return;
  if (!queuePanel) {
    panelRoom = room;
    const root = document.createElement("div");
    root.id = QUEUES_ID;
    barElement().prepend(root);
    queuePanel = mountQueuePanel(root, mode => {
      if (pageHiding || document.hidden || !canLeaveRoom() || gameRouteKey(location) !== room ||
          settings?.postgame_auto_at_nine !== true || mode !== settings.postgame_mode || postgameDirectRun ||
          Date.now() - lastTrustedInputAt < USER_BACKOFF_MS) return false;
      onButtonClick(true);
      return true;
    }, patch => {
      if (settings) { settings = { ...settings, ...patch }; tick(); }
    });
  }
  queuePanel.update(settings, !pageHiding && !document.hidden);
}

/** Нарисовать/убрать кнопку (идемпотентно — инвариант §4 п.1). */
function syncButton(show: boolean): void {
  syncQueuePanel(show);
  const existing = document.getElementById(BUTTON_ID);
  if (!show) {
    existing?.remove();
    // Полоса живёт ровно пока в ней что-то есть — см. barElement.
    const bar = document.getElementById(BAR_ID);
    if (bar && bar.childElementCount === 0) bar.remove();
    return;
  }
  if (existing) {
    const button = existing as HTMLButtonElement;
    const busy = !!postgameDirectRun;
    if (button.disabled !== busy) button.disabled = busy;
    const label = busy ? "Встаю в поиск…" : "В поиск";
    if (button.textContent !== label) button.textContent = label;
    return;
  }
  const btn = document.createElement("button");
  btn.id = BUTTON_ID;
  btn.type = "button";
  btn.textContent = "В поиск";
  btn.title = "Выйти из этой игры и снова встать в поиск";
  btn.addEventListener("click", () => onButtonClick());
  barElement().appendChild(btn);
  log.info(
    SCOPE,
    "кнопка «В поиск» показана:",
    matchFinishedVisible()
      ? "матч завершён"
      : isEliminated()
        ? "игрок выбыл из матча"
        : "режим зрителя",
  );
}

// ── страница поиска: машина ──

/** Потребить мост (одноразово). Зовётся на входе на страницу поиска. */
function observeQuitClick(e: Event): void {
  // Любой клик, включая ручной, запускает тот же POST у сайта.
  if (armed && e.target instanceof Element && e.target.closest(SITE.confirmQuitButton)) {
    confirmSeen = true;
    confirmAttempts = Math.max(1, confirmAttempts);
  }
}

function consumePending(): void {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(POSTGAME_PENDING_KEY);
    if (raw !== null) sessionStorage.removeItem(POSTGAME_PENDING_KEY);
  } catch {
    log.warn(SCOPE, "мост «В поиск» пропущен: хранилище страницы недоступно");
    return;
  }
  const verdict = validateMark(raw, Date.now());
  if (!verdict) return; // метки нет — обычное состояние, не эпизод и не лог
  if (!verdict.ok) {
    log.info(SCOPE, "мост «В поиск» пропущен:", MARK_FAILURE_TEXT[verdict.reason]);
    return;
  }
  // Only a confirmed HTTP quit permits queue recovery. An interrupted quit
  // has unknown side effects; neither quit nor startSearch may be retried.
  let direct: Record<string, unknown> | null = null;
  try {
    const data = JSON.parse(raw as string) as Record<string, unknown>;
    if (data.direct === true) direct = data;
    episodeMode = readPostgameMode(data.mode);
    episodeAuto = data.auto === true;
  } catch { /* legacy timestamp marks remain supported */ }
  if (direct) {
    const signalAt = direct.signalAt;
    if ((direct.stage !== "search" && direct.stage !== "queued") ||
        typeof signalAt !== "number" || signalAt !== verdict.mark.issuedAt || signalAt <= 0) {
      showToast("Не удалось подтвердить выход из игры. Продолжите поиск вручную", { key: "postgame-direct-quit-unknown" });
      log.warn(SCOPE, "результат выхода из игры неизвестен — автоматические действия не повторяем");
      return;
    }
    if (settings?.postgame_skip_confirm_enabled === false) return;
    postgameDirectResume = { signalAt, queued: direct.stage === "queued", requested: false,
      previousGameId: previousGameId(direct.previousGameId) };
    try { sessionStorage.setItem(POSTGAME_PENDING_KEY, raw as string); } catch { /* bounded in-memory recovery */ }
    tryPostgameDirectResume();
    return;
  }
  armed = true;
  document.addEventListener("click", observeQuitClick, true);
  // Vue может заменить карточку решающим блоком до обычного тика.
  // Немедленное наблюдение только на время перехода и без чтения layout.
  offInvitation = onDomChangeImmediate(() => {
    if (armed && document.querySelector(SITE.profileAccept)) {
      log.info(SCOPE, "появилось приглашение — передаём управление карточке игры");
      resetEpisode();
    }
  });
  armedAt = Date.now();
  markIssuedAt = verdict.mark.issuedAt;
  // Добавочное поле читаем из сырого JSON без доверия: только буквальный true.
  try {
    markReloaded = (JSON.parse(raw as string) as Record<string, unknown>).reloaded === true;
  } catch {
    markReloaded = false;
  }
  log.info(
    SCOPE,
    "мост «В поиск» из комнаты — выходим из игры и встаём в поиск",
    markReloaded ? "(после перезагрузки)" : "",
  );
}

/** Видимый элемент по селектору (null — нет или скрыт). */
function visibleEl(selector: string): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    if (isVisible(el)) return el;
  }
  return null;
}

/**
 * Открыта ли ЧУЖАЯ модалка. Наша ожидаемая — только `.confirmQuit`; когда
 * она видна, родовые обёртки/оверлеи вокруг неё чужими не считаются.
 */
function foreignModalOpen(): boolean {
  const expected = [
    ...document.querySelectorAll<HTMLElement>(SITE.confirmQuitModal),
    ...document.querySelectorAll<HTMLElement>(SITE.inProgressModal),
  ].filter(isVisible);
  return Array.from(document.querySelectorAll<HTMLElement>(SITE_MODAL_SELECTOR)).some(
    (el) => el.offsetWidth > 0 && el.offsetHeight > 0 && isVisible(el) &&
      // Ignore only the expected modal itself and its actual ancestor wrappers.
      // An unrelated sibling/nested alert must still stop confirmation clicks.
      !expected.some((allowed) => el === allowed || el.contains(allowed)),
  );
}

/** Терминальное закрытие эпизода: честный след в логе и на экране. */
function giveUp(reason: string): void {
  log.warn(SCOPE, "автовозврат в поиск остановлен:", reason);
  // Ключ с меткой времени: дедуп тостов в 30 с иначе съел бы плашку у
  // второго эпизода подряд (тот же урок, что у queue-requeue, ревью 02.08).
  showToast("Не получилось автоматически встать в поиск — продолжите вручную", {
    key: `postgame-giveup-${Date.now()}`,
  });
  // Терминальность держится на armed=false: взвести машину заново может
  // ТОЛЬКО новый мост из комнаты. Сторожится тестом (H).
  resetEpisode();
}

/**
 * Клик шага с общими предохранителями: точное совпадение нормализованного
 * текста (подстроки запрещены, §4 п.2), видимость, бюджет, пауза между
 * попытками. Возвращает true, если ход сделан (или запланировано ожидание).
 */
function clickStage(
  el: HTMLElement,
  expected: readonly string[] | null,
  attempts: number,
  bumpAttempts: () => void,
  stageName: string,
): void {
  // null — шаг «Играть»: у кнопки поиска обе вариации шаблона подписаны
  // «Играть» (обычная и капча непочты), текст не дискриминирует — контракт
  // там селектор + disabled, как в queue-requeue.
  if (expected && !expected.includes(norm(el.textContent))) {
    // Текст не тот — сайт изменил подпись; жать «что-то похожее» запрещено.
    giveUp(`подпись кнопки шага «${stageName}» не совпала`);
    return;
  }
  if (attempts >= MAX_STAGE_ATTEMPTS) {
    giveUp(`шаг «${stageName}» не сработал за ${MAX_STAGE_ATTEMPTS} попытки`);
    return;
  }
  const now = Date.now();
  // Тот же шаг повторяем медленно, к новому переходим быстро: модалка
  // подтверждения — прямое следствие нашего клика, и лишняя секунда паузы
  // отдавала цепочку игроку, который успевал дожать её сам.
  const minGap = stageName === lastClickStage ? MIN_CLICK_INTERVAL_MS : NEXT_STAGE_MIN_MS;
  if (now - lastClickAt < minGap) {
    // Пауза между попытками; сайт мог не дать ни одной мутации — будим себя.
    scheduleDecision(lastClickAt + minGap - now + 50);
    return;
  }
  bumpAttempts();
  lastClickAt = now;
  lastClickStage = stageName;
  // Первый шаг цепочки — единственный тост про выход: молчащая машина
  // выглядит как сломанная, и игрок начинает кликать сам (лог 07.08, 20:57).
  // Дальнейшие шаги молчат: три плашки подряд — это уже шум.
  if (stageName === "Покинуть игру" && attempts === 0) {
    showToast("Выхожу из игры, дальше встану в поиск… 🔁", {
      key: `postgame-quitting-${Date.now()}`,
    });
  }
  log.info(SCOPE, `шаг «${stageName}», попытка`, attempts + 1);
  safeClick(el);
  // Проверка результата — своя: сайт мог проглотить клик без мутаций.
  scheduleDecision(MIN_CLICK_INTERVAL_MS + 100);
}

function searchTick(): void {
  if (!armed) return;
  if ((episodeMode !== "site" && episodeMode !== readPostgameMode(settings?.postgame_mode)) ||
      (episodeAuto && (settings?.postgame_auto_at_nine !== true || episodeMode === "site"))) {
    giveUp("настройки очереди изменились — продолжите вручную");
    return;
  }

  // При быстром подборе приглашение заменяет секундомер за один рендер.
  if (visibleEl(SITE.profileAccept)) {
    log.info(SCOPE, "появилось приглашение — передаём управление карточке игры");
    resetEpisode();
    return;
  }
  if (document.querySelector(SITE.searchInProgress)) {
    log.info(SCOPE, "поиск запущен: секундомер очереди подтверждён");
    resetEpisode();
    return;
  }

  const now = Date.now();
  const deadlineMs = EPISODE_WINDOW_MS + (waitingForConfirm ? CONFIRM_WAIT_EXTRA_MS : 0);
  if (now - armedAt > deadlineMs) {
    giveUp(`эпизод не завершился за ${Math.round(deadlineMs / 1000)} с`);
    return;
  }

  // Чужая модалка (капча почты, «Ошибка!» после неудачного quit) — дальше
  // решает игрок. Проверка ДО гейтов фона/бэкоффа: сдаться надо и в фоне.
  if (foreignModalOpen()) {
    giveUp("открыта модалка сайта");
    return;
  }

  // Фоновая вкладка: не кликаем, но дедлайн обязан истечь и в фоне —
  // без собственного пробуждения terminal warn был бы недостижим.
  if (document.hidden) {
    if (!hiddenLogged) {
      hiddenLogged = true;
      log.info(SCOPE, "возврат в поиск приостановлен: вкладка в фоне");
    }
    // По ДЕЙСТВУЮЩЕМУ дедлайну, не по базовому: в режиме ожидания модалки
    // (skip_confirm=false) базовый истекал через 30 с, задержка уходила в
    // минус, кламцалась в 50 мс — и скрытая вкладка крутила 20 тиков в
    // секунду до конца ожидания (ревью 07.08.2026, раунд 3).
    scheduleDecision(armedAt + deadlineMs - now + 250);
    return;
  }
  if (now - lastTrustedInputAt < USER_BACKOFF_MS) {
    // Диалог может исчезнуть до окончания паузы. Запоминаем его сейчас,
    // чтобы не открыть повторно, если игрок отменил выход.
    if (visibleEl(SITE.confirmQuitModal) || visibleEl(SITE.inProgressModal)) confirmSeen = true;
    if (!backoffLogged) {
      backoffLogged = true;
      log.info(SCOPE, "возврат в поиск отложен: игрок только что действовал сам");
    }
    scheduleDecision(lastTrustedInputAt + USER_BACKOFF_MS - now + 100);
    return;
  }

  // Шаг 2б: модалка «Вы уже играете» — второй путь выхода. Сайт открывает её
  // в ответ на «Играть», когда сервер сказал in_game, а режим разрешает
  // искать из игры. Кнопка «Завершить последнюю игру» = socket quit_game.
  const inProgress = visibleEl(SITE.inProgressModal);
  if (inProgress) {
    confirmSeen = true;
    loaderSince = 0;
    // Вариант модалки с угрозой блокировки (isWarning) автокликом НЕ трогаем:
    // цена ошибки — бан игрока, и такое решение принимает только человек.
    const warning = visibleEl(SITE.inProgressWarning);
    if (warning && hasPhaseMarker(norm(warning.textContent), TEXT.banWarningMarker)) {
      giveUp("сайт предупреждает о блокировке за выход — решайте сами");
      return;
    }
    if (settings?.postgame_skip_confirm_enabled === false) {
      waitingForConfirm = true;
      if (!waitConfirmLogged) {
        waitConfirmLogged = true;
        log.info(SCOPE, "модалка «Вы уже играете» оставлена игроку (настройка) — ждём решения");
        showToast("Подтвердите выход из игры — дальше продолжу сам 🔁", {
          key: `postgame-confirm-${Date.now()}`,
        });
      }
      scheduleDecision(armedAt + EPISODE_WINDOW_MS + CONFIRM_WAIT_EXTRA_MS - now + 250);
      return;
    }
    const finishBtn = Array.from(
      document.querySelectorAll<HTMLElement>(SITE.inProgressButtons),
    ).find(
      (el) => isVisible(el) && (TEXT.finishLastGameButton as readonly string[]).includes(norm(el.textContent)),
    );
    if (!finishBtn) {
      // Кнопки с нужной подписью нет: «Вернуться в игру» жать нельзя ни при
      // каких условиях — это противоположность тому, что просил игрок.
      giveUp("в модалке «Вы уже играете» не нашлась кнопка завершения игры");
      return;
    }
    // Ручное подтверждение может занять дольше срока свежести пробы.
    // Перед финальным выходом проверяем снова; быстрый переход использует кэш.
    const gate = liveMatchGate(now);
    if (gate === "wait") return;
    if (gate === "live") {
      giveUp("похоже, в другой вкладке идёт ваш матч — из игры не выходим");
      return;
    }
    clickStage(
      finishBtn,
      TEXT.finishLastGameButton,
      confirmAttempts,
      () => confirmAttempts++,
      "Завершить последнюю игру",
    );
    return;
  }

  // Шаг 2: модалка подтверждения выхода — жмём «Покинуть лобби».
  const confirmBtn = visibleEl(SITE.confirmQuitButton);
  if (confirmBtn) {
    confirmSeen = true;
    // quitGame(true) держит эту же кнопку до ответа на POST. Повторный
    // клик дублирует выход, поэтому ждём смены DOM или общего дедлайна.
    if (confirmAttempts > 0) {
      scheduleDecision(armedAt + deadlineMs - now + 250);
      return;
    }
    // Лоадер, виденный до модалки, к play-стадии отношения не имеет: счёт
    // «висит подряд» обязан идти заново, иначе транзиентные лоадеры разных
    // фаз складываются и вызывают преждевременный reload (ревью, раунд 3).
    loaderSince = 0;
    // Настройка (просьба владельца 07.08.2026): модалку можно НЕ пропускать —
    // машина ждёт подтверждения человеком и продолжает после него. Ожидание
    // не терминально: клик игрока даст мутацию и следующий тик; дедлайн
    // эпизода сторожит зависание и здесь.
    if (settings?.postgame_skip_confirm_enabled === false) {
      waitingForConfirm = true;
      if (!waitConfirmLogged) {
        waitConfirmLogged = true;
        log.info(SCOPE, "модалка «Покинуть лобби» оставлена игроку (настройка) — ждём подтверждения");
        showToast("Подтвердите выход из игры — дальше продолжу сам 🔁", {
          key: `postgame-confirm-${Date.now()}`,
        });
      }
      scheduleDecision(armedAt + EPISODE_WINDOW_MS + CONFIRM_WAIT_EXTRA_MS - now + 250);
      return;
    }
    // Ручное подтверждение может занять дольше срока свежести пробы.
    // Перед финальным выходом проверяем снова; быстрый переход использует кэш.
    const gate = liveMatchGate(now);
    if (gate === "wait") return;
    if (gate === "live") {
      giveUp("похоже, в другой вкладке идёт ваш матч — из игры не выходим");
      return;
    }
    clickStage(confirmBtn, TEXT.confirmQuitButton, confirmAttempts, () => confirmAttempts++, "Покинуть лобби");
    return;
  }

  // Модалка исчезла. Два исхода, и различает их решающий блок: успешный
  // quit убирает и его тоже (сервер отпустил игрока), а закрытая крестиком
  // модалка оставляет — значит человек ПЕРЕДУМАЛ выходить. Переоткрывать
  // отвергнутое окно нельзя: в режиме ручного подтверждения это прямо
  // противоречит смыслу настройки, а в автоматическом — правилу «не воевать
  // с игроком» (ревью 07.08.2026, раунд 3).
  if ((waitingForConfirm || confirmSeen) && visibleEl(SITE.searchDecideBlock)) {
    // Чей это был крестик — видно по бюджету: наш клик по «Покинуть лобби»
    // либо не ходил вовсе (закрыл человек), либо ходил и не довёл выход до
    // конца. Две разные истории — две разные строки в файле поддержки.
    giveUp(
      confirmAttempts === 0
        ? "выход из игры отменён игроком — не настаиваем"
        : "подтверждение выхода не сработало — из игры не вышли",
    );
    return;
  }
  // Игрок подтвердил модалку сам (ожидание кончилось, модалки больше нет):
  // окно на оставшиеся шаги — свежее, время раздумий в него не входит.
  if (waitingForConfirm) {
    waitingForConfirm = false;
    armedAt = now;
  }

  // Шаг 1: сервер держит игрока в игре — жмём «Покинуть игру». Но СНАЧАЛА
  // сторож: не идёт ли живой матч игрока в другой вкладке (блокер A ревью
  // 07.08.2026 — stream window стримера тоже ?role=viewer).
  if (visibleEl(SITE.searchDecideBlock)) {
    decideSeen = true;
    // Как и в confirm-ветке: лоадер прошлой фазы к play-стадии не относится.
    loaderSince = 0;
    const gate = liveMatchGate(now);
    if (gate === "wait") return;
    if (gate === "live") {
      // Живой матч подтверждён самой вкладкой — выход отменён насовсем:
      // «Продолжить игру / Покинуть игру» пусть решает человек.
      giveUp("похоже, в другой вкладке идёт ваш матч — из игры не выходим");
      return;
    }
    const quitBtn = visibleEl(SITE.searchQuitButton);
    if (quitBtn) {
      clickStage(quitBtn, TEXT.quitGameButton, quitAttempts, () => quitAttempts++, "Покинуть игру");
    } else {
      // Блок есть, кнопки нет (перерисовка) — ждём в пределах дедлайна.
      scheduleDecision(500);
    }
    return;
  }

  // Шаг 3: «Играть».
  const play = document.querySelector<HTMLButtonElement>(SITE.profileSearchButton);
  if (!play || !isVisible(play)) {
    // Кнопки нет. Если на её месте ЛОАДЕР — считаем время: транзиентный
    // (quit POST, коннект сокета) живёт секунды, а зажатый (in_game без
    // сброса searchBtnLoading) — вечно. Одна самолечебная перезагрузка с
    // перевзводом моста; мост, переживший её, второй не получит.
    const loader = visibleEl(SITE.searchButtonLoader);
    if (loader && !document.querySelector(SITE.searchInProgress)) {
      if (!loaderSince) loaderSince = now;
      if (now - loaderSince > JAM_RELOAD_AFTER_MS) {
        if (markReloaded) {
          giveUp("кнопка «Играть» не вернулась и после перезагрузки");
          return;
        }
        let rearmed = false;
        try {
          writePostgameMark(true, markIssuedAt || now);
          rearmed = true;
        } catch {
          /* хранилище недоступно — перезагрузка без моста бессмысленна */
        }
        if (!rearmed) {
          giveUp("страница зажата лоадером, а мост не сохранить — продолжите вручную (F5)");
          return;
        }
        log.warn(SCOPE, "кнопка «Играть» зажата лоадером — перезагружаем страницу поиска (одноразово)");
        resetEpisode();
        jamReload.run();
        return;
      }
      scheduleDecision(loaderSince + JAM_RELOAD_AFTER_MS - now + 250);
      return;
    }
    loaderSince = 0;
    // Скелетон: появление кнопки — мутация, она разбудит; таймер нужен
    // дедлайну на случай замершей страницы.
    scheduleDecision(armedAt + EPISODE_WINDOW_MS - now + 250);
    return;
  }
  loaderSince = 0;
  // Выдержка ПЕРЕД первым касанием «Играть»: сайт мог ещё не узнать, что
  // игрок в игре (см. PLAY_SETTLE_*). Когда решающий блок уже видели или
  // quit-шаг ходил — статус известен, выдержка не нужна.
  if (!decideSeen && quitAttempts === 0 && confirmAttempts === 0 && playAttempts === 0) {
    const settleMs = PLAY_SETTLE_MS;
    if (now - armedAt < settleMs) {
      if (!settleLogged) {
        settleLogged = true;
        log.info(SCOPE, "ждём, пока сайт определит статус игрока, прежде чем жать «Играть»");
      }
      scheduleDecision(armedAt + settleMs - now + 100);
      return;
    }
  }
  if (episodeMode !== "site") {
    const choice = nextModeChoice(episodeMode);
    if (choice === "unavailable") {
      giveUp(`режим «${QUEUE_TITLES[episodeMode]}» недоступен — другую очередь не выбираем`);
      return;
    }
    if (choice !== "ready") {
      if (modeAttempts >= 6) { giveUp("сайт не применил выбранный режим"); return; }
      if (now - lastClickAt >= NEXT_STAGE_MIN_MS) {
        modeAttempts++;
        lastClickAt = now;
        safeClick(choice);
      }
      scheduleDecision(NEXT_STAGE_MIN_MS);
      return;
    }
    if (!["играть", "play"].includes(norm(play.textContent))) { giveUp("подпись кнопки «Играть» изменилась"); return; }
  }
  if (play.disabled || play.hasAttribute("disabled")) {
    // Не выбраны очереди — решение за игроком, не за нами.
    giveUp("кнопка «Играть» недоступна — не выбраны очереди");
    return;
  }
  if (episodeAuto) {
    // Девятка в комнате запускает весь переход. Даже если стол за время
    // выхода собрался, встаём в ту же очередь на следующую игру.
    const gate = liveMatchGate(now);
    if (gate === "wait") return;
    if (gate === "live") {
      giveUp("идёт матч в другой вкладке");
      return;
    }
  }
  if (playAttempts === 0) {
    // Формулировка без аванса: подтверждение старта — секундомер сайта.
    showToast("Снова встаю в поиск… 🔁", { key: `postgame-acting-${Date.now()}` });
  }
  clickStage(play, null, playAttempts, () => playAttempts++, "Играть");
}

/**
 * Тестовый шов перезагрузки: jsdom не реализует location.reload (паттерн
 * queue-requeue). Продовое поведение — обычный reload страницы поиска.
 */
export const jamReload = {
  run(): void {
    location.reload();
  },
};

// ── маршрутизация и жизненный цикл ──

/** Смена маршрута внутри одного документа (страховка от SPA-переходов). */
function syncRoute(): void {
  const route = isGameRoomPath(location.pathname) ? gameRouteKey(location) : location.pathname;
  if (route === lastPathname) return;
  const firstRun = lastPathname === "";
  lastPathname = route;
  if (firstRun) return;
  if (armed) log.info(SCOPE, "эпизод «В поиск» сброшен: смена страницы");
  cancelPostgameDirect(!isSearchPath(location.pathname));
  resetEpisode();
  clickStorageWarned = false;
  if (isSearchPath(location.pathname)) consumePending();
}

/**
 * Окно захвата стримера. Сайт открывает его сам: window.open(location.href +
 * "?role=viewer&game_id=…", "streamWindow") — то есть viewer-вкладка бывает
 * у ЖИВОГО игрока посреди матча. В ней кнопка (1) попала бы в эфир OBS и
 * (2) мискликом увела бы стримера из его же игры (блокер A ревью 07.08.2026).
 */
function isStreamCaptureWindow(): boolean {
  try {
    return window.name === "streamWindow";
  } catch {
    return false;
  }
}

/**
 * Эта вкладка держит ЖИВОЙ матч игрока (ответ на пробу сторожа).
 *
 * Нужны ПОЗИТИВНЫЕ доказательства идущей игры, а не «не зритель и не
 * победа»: залежавшаяся вкладка мёртвой комнаты (экран ошибки после
 * роспуска — известный обычай пользователей, кейс vendettka 05.08.2026)
 * иначе блокировала бы легитимный выход умершего игрока. Доказательства —
 * те же, что у queue-requeue.matchIsRunning: набор игроков (.new-stage —
 * увод из собирающегося лобби ломает игру остальным), фиксированный экран
 * (пауза/промах/итог — victory отсекает первый гейт) или непустая стадия.
 * Свежезагруженная комната без стадии и оборванная связь отвечают «не жив» —
 * fail-open сторожа осознанный: он дополнительный пояс, не единственный.
 */
function roomHoldsLiveMatch(): boolean {
  if (!isGameRoomPath(location.pathname)) return false;
  if (isViewerMode()) return false;
  if (matchFinishedVisible()) return false;
  // Матч идёт, но БЕЗ МЕНЯ: выбывший вправе выйти из игры и встать в поиск,
  // и сторож не должен ему мешать — иначе кнопка появилась бы, а машина на
  // поиске отказалась бы выходить, что хуже отсутствия кнопки.
  if (isEliminated()) return false;
  if (document.querySelector(SITE.pregameScreen)) return true;
  if (document.querySelector(SITE.roomFixedState)) return true;
  // «Ожидание начала игры» — стадия ДО прихода состояния комнаты, матчем её
  // считать нельзя (см. queue-requeue.isRunningStageText и жалобу 09.08.2026).
  return Array.from(document.querySelectorAll<HTMLElement>(SITE.runningStageMarkers)).some(
    (el) => isRunningStageText(norm(el.textContent)),
  );
}

function tick(): void {
  if (!settings || pageHiding || settings.postgame_requeue_enabled === false) return;
  syncRoute();
  if (isGameRoomPath(location.pathname)) {
    syncPostgameDirectRoom();
    syncButton(canLeaveRoom());
    return;
  }
  if (isSearchPath(location.pathname)) {
    // Кнопка комнаты не должна пережить гипотетический SPA-переход в поиск.
    syncButton(false);
    if (postgameDirectResume) tryPostgameDirectResume();
    else searchTick();
    return;
  }
  // Прочие страницы: кнопки нет, машина не работает; невостребованный мост
  // умрёт сам по TTL.
  syncButton(false);
}

export const postgameSearchFeature: Feature = {
  id: "postgame-search",
  settingKey: "postgame_requeue_enabled",

  async enable(ctx: FeatureContext) {
    // Учитываем ввод и во время пробуждения фона Firefox. Если игрок уже
    // подтвердил выход или отменил поиск, не возобновляем этот переход.
    let handledDuringCheck = false;
    trustedListener = (e: Event) => {
      if (!e.isTrusted) return;
      noteTrustedInput();
      const closing = e.target instanceof Element && e.target.closest(SITE.profileSearchClose);
      if (armed && closing) resetEpisode();
      // Крестик, клик по подложке и Escape могут убрать диалог до первого
      // тика. Любое действие при открытом диалоге оставляет решение игроку.
      if (!armed && !cancelPlatformCheck) return;
      const dialog = visibleEl(SITE.confirmQuitModal) || visibleEl(SITE.inProgressModal);
      if (cancelPlatformCheck && (closing || dialog)) handledDuringCheck = true;
      if (armed && dialog) confirmSeen = true;
    };
    document.addEventListener("pointerdown", trustedListener, true);
    document.addEventListener("keydown", trustedListener, true);
    manualExit = false;
    if (browser.runtime.getURL("").startsWith("moz-extension:")) {
      // Не задерживать запуск остальных фич, если фон Firefox не ответил.
      let cancel!: () => void;
      const supported = await new Promise<boolean>(resolve => {
        const timer = setTimeout(() => resolve(false), 1500);
        const finish = (ok?: boolean) => { clearTimeout(timer); resolve(ok === true); };
        cancelPlatformCheck = cancel = () => finish(false);
        void sendRuntime<boolean>({ type: "postgame_auto_exit_supported" }).then(finish, cancel);
      });
      if (cancelPlatformCheck !== cancel) return;
      cancelPlatformCheck = null;
      manualExit = !supported;
    }
    settings = effectiveSettings(ctx.settings);
    pageHiding = false;
    // Ответчик сторожа живого матча: фон спрашивает КАЖДУЮ игровую вкладку.
    messageUnsub = onMessage((msg) => {
      if ("type" in msg && msg.type === "postgame_live_probe") {
        return Promise.resolve({ live: roomHoldsLiveMatch() });
      }
      return undefined;
    });
    visibilityListener = () => {
      if (document.hidden) {
        if (settings) queuePanel?.update(settings, false);
        // Cancel synchronously, before a PAGE retry can run in the background.
        if (postgameDirectRun) cancelPostgameDirect(true);
        else if (postgameDirectResume) {
          postgameDirectPort?.cancel();
          postgameDirectResume.requested = false;
        } else if (directWarmIdentity) {
          postgameDirectPort?.cancel();
          directWarmIdentity = null;
        }
        return;
      }
      // Не решать синхронно: порядок pointerdown/visibilitychange не
      // определён, клик фокуса должен успеть лечь в бэкофф (паттерн RQ-6).
      scheduleDecision(FOREGROUND_GRACE_MS);
    };
    document.addEventListener("visibilitychange", visibilityListener);
    pagehideListener = () => {
      pageHiding = true;
      syncQueuePanel(false);
      cancelDecision();
      cancelPostgameDirect(false);
      resetEpisode();
      lastPathname = "";
    };
    pageshowListener = (event) => {
      if (!event.persisted) return;
      pageHiding = false;
      if (isSearchPath(location.pathname) && !postgameDirectResume && !armed) consumePending();
      scheduleDecision(FOREGROUND_GRACE_MS);
    };
    window.addEventListener("pagehide", pagehideListener);
    window.addEventListener("pageshow", pageshowListener);
    if (handledDuringCheck) {
      try { sessionStorage.removeItem(POSTGAME_PENDING_KEY); } catch { /* хранилище недоступно */ }
    } else if (isSearchPath(location.pathname)) consumePending();
    unsubscribe = onDomChange(() => tick());
    tick();
  },

  update(ctx: FeatureContext) {
    settings = effectiveSettings(ctx.settings);
    if (isGameRoomPath(location.pathname) && !pageHiding) syncQueuePanel(canLeaveRoom());
    if (settings.postgame_requeue_enabled === false || settings.postgame_skip_confirm_enabled === false) {
      cancelPostgameDirect(true);
    }
    // Настройку могли поменять, пока машина СТОИТ у модалки: страница в этот
    // момент статична, а собственное пробуждение стоит на дедлайне — там
    // машину ждёт уже сдача, а не клик (ревью 07.08.2026, раунд 3).
    if (armed || postgameDirectRun || postgameDirectResume) scheduleDecision(FOREGROUND_GRACE_MS);
  },

  disable() {
    cancelPlatformCheck?.();
    cancelPlatformCheck = null;
    unsubscribe?.();
    unsubscribe = null;
    messageUnsub?.();
    messageUnsub = null;
    if (trustedListener) {
      document.removeEventListener("pointerdown", trustedListener, true);
      document.removeEventListener("keydown", trustedListener, true);
      trustedListener = null;
    }
    if (visibilityListener) {
      document.removeEventListener("visibilitychange", visibilityListener);
      visibilityListener = null;
    }
    if (pagehideListener) window.removeEventListener("pagehide", pagehideListener);
    if (pageshowListener) window.removeEventListener("pageshow", pageshowListener);
    pagehideListener = null;
    pageshowListener = null;
    cancelDecision();
    // A settings-driven disable cancels intent. Teardown after pagehide keeps
    // the persisted checkpoint for the next document or a BFCache restore.
    cancelPostgameDirect(!pageHiding);
    resetEpisode();
    lastTrustedInputAt = 0;
    lastPathname = "";
    clickStorageWarned = false;
    document.getElementById(BUTTON_ID)?.remove();
    syncQueuePanel(false);
    document.getElementById(BAR_ID)?.remove();
    settings = null;
  },
};
