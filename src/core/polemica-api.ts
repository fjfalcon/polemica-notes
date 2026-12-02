/**
 * Инфраструктура: HTTP-API сайта и его кэши.
 *
 * Выделено из player-notes.ts (арх-ревью 28.08.2026): дедуп запросов, TTL,
 * таймаут, валидация ответа и защита от позднего reject старого промиса —
 * это самостоятельная механика, а не часть UI-фичи. Пока она жила внутри
 * четырёхтысячестрочного файла, у жалобы «тултип странно обновился» было
 * восемь возможных источников сразу; теперь сеть проверяется отдельно от
 * DOM и жизненного цикла.
 *
 * Соседи по слою: @core/crossover (история игр игрока — третий репозиторий
 * того же сайта, со своим общим кэшем своей истории).
 *
 * Здесь НЕТ логики фич: функции ничего не знают ни о плитках, ни о
 * заметках, ни о настройках.
 */
import { sanitizeQueueCounts } from "@shared/search-counts";

/** Игрок из общего рейтинга (топ-1000). */
export interface RatingPlayer {
  username?: string;
  user_id: number | string;
  primeMember?: number | boolean;
  /** MMR из рейтинга (живой ответ: число). */
  mmr?: number | string;
}

/**
 * Пока запрос не развязался, TTL не течёт — см. fetchActiveGames.
 * Экспортируется: по этому же сроку player-notes решает, не пора ли
 * перепроверить «игрок сейчас в игре» у записи, взятой из рейтинга.
 */
export const ACTIVE_GAMES_TTL_MS = 15_000;
/** Тот же срок, что у кэша статистики игрока: рейтинг меняется не быстрее. */
const RATING_TTL_MS = 5 * 60 * 1000;
/** Потолок ожидания: висящий запрос не имеет права держать дедуп вечно. */
const ACTIVE_GAMES_TIMEOUT_MS = 20_000;

let activeGamesPromise: Promise<unknown[]> | null = null;
let activeGamesFetchedAt = 0;
let ratingListCache: RatingPlayer[] | null = null;
let ratingListFetchedAt = 0;
let ratingListInFlight: Promise<RatingPlayer[]> | null = null;

/** Тестовый шов перф-бюджета «/api/games never-overlap» (PERF26-8). */
export function resetActiveGamesCacheForTest(): void {
  activeGamesPromise = null;
  activeGamesFetchedAt = 0;
}

/** Тестовый шов: кэш рейтинга живёт 5 минут и переживал бы соседний тест. */
export function resetRatingCacheForTest(): void {
  ratingListCache = null;
  ratingListFetchedAt = 0;
  ratingListInFlight = null;
}

/**
 * Один общий запрос списка активных игр на всех игроков. Раньше in-flight
 * дедуп ключевался ником: вход в игру с 10 игроками давал 10 ПАРАЛЛЕЛЬНЫХ
 * fetch полного /api/games ещё до первого наведения мыши.
 */
export function fetchActiveGames(): Promise<unknown[]> {
  const now = Date.now();
  // Нерешённый запрос не перекрывается НИКОГДА (бюджет «never overlap»,
  // перф-аудит 06.08; дыра PERF26-8): TTL заводится только с момента
  // РАЗВЯЗКИ промиса, а не старта — долгий запрос не порождает второй.
  if (
    activeGamesPromise &&
    (activeGamesFetchedAt === 0 || now - activeGamesFetchedAt < ACTIVE_GAMES_TTL_MS)
  ) {
    return activeGamesPromise;
  }
  activeGamesFetchedAt = 0; // 0 = «в полёте»: TTL стартует по завершении
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ACTIVE_GAMES_TIMEOUT_MS);
  const p: Promise<unknown[]> = fetch("https://game.polemicagame.com/api/games", {
    signal: controller.signal,
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`active games API error: ${response.status}`);
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error("active games API returned invalid data");
      if (activeGamesPromise === p) activeGamesFetchedAt = Date.now(); // TTL — от развязки
      return data as unknown[];
    })
    .catch((e) => {
      // Identity-гейт: поздний reject СТАРОГО запроса не должен стирать
      // маркер нового (PERF26-8: открывал путь третьему параллельному).
      if (activeGamesPromise === p) activeGamesPromise = null; // ошибку не кэшируем
      throw e;
    })
    .finally(() => clearTimeout(timeout));
  activeGamesPromise = p;
  return p;
}

/** Счётчики очередей: кэш 10 с; ↻ (force) — не чаще раза в 2 с. */
export const QUEUE_COUNTS_TTL_MS = 10_000;
const QUEUE_COUNTS_FORCE_MIN_MS = 2_000;
const QUEUE_COUNTS_TIMEOUT_MS = 10_000;
let queueCountsPromise: Promise<Record<string, number>> | null = null;
let queueCountsFetchedAt = 0;

/** Тестовый шов: кэш счётчиков переживал бы соседний тест. */
export function resetQueueCountsCacheForTest(): void {
  queueCountsPromise = null;
  queueCountsFetchedAt = 0;
}

/**
 * Сколько человек сейчас в каждой очереди: публичный GET /api/search без
 * куки — в очередь не заходит, поэтому годится и посреди своей игры
 * («А что там в очереди», 12.11.2026). Тот же принцип never-overlap, что у
 * fetchActiveGames: висящий запрос не порождает второй, TTL — от развязки.
 * force — свежий запрос в обход кэша (кнопка ↻), но не поверх висящего.
 */
export function fetchQueueCounts(force = false): Promise<Record<string, number>> {
  const now = Date.now();
  if (
    queueCountsPromise &&
    (queueCountsFetchedAt === 0 ||
      now - queueCountsFetchedAt < (force ? QUEUE_COUNTS_FORCE_MIN_MS : QUEUE_COUNTS_TTL_MS))
  ) {
    return queueCountsPromise;
  }
  queueCountsFetchedAt = 0;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), QUEUE_COUNTS_TIMEOUT_MS);
  const p: Promise<Record<string, number>> = fetch("https://game.polemicagame.com/api/search", {
    signal: controller.signal,
    credentials: "omit",
    cache: "no-store",
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`queue counts API error: ${response.status}`);
      const counts = sanitizeQueueCounts(await response.json());
      if (!counts) throw new Error("queue counts API returned invalid data");
      if (queueCountsPromise === p) queueCountsFetchedAt = Date.now();
      return counts;
    })
    .catch((e) => {
      if (queueCountsPromise === p) queueCountsPromise = null;
      throw e;
    })
    .finally(() => clearTimeout(timeout));
  queueCountsPromise = p;
  return p;
}

/**
 * Общий рейтинг (топ-1000) — фолбэк резолва игрока по нику.
 *
 * Множественное число и /default/: сайт переехал, старый singular-URL
 * отдаёт 404 — фолбэк был мёртв (аудит устойчивости 01.08.2026, находка 2).
 * Форма ответа прежняя (проверено живым запросом: массив с
 * user_id/username/mmr/total_games).
 */
export function fetchRatingList(): Promise<RatingPlayer[]> {
  if (ratingListCache && Date.now() - ratingListFetchedAt < RATING_TTL_MS) {
    return Promise.resolve(ratingListCache);
  }
  if (ratingListInFlight) return ratingListInFlight;

  const request = fetch("https://polemicagame.com/ratings/default/get-list?limit=1000", {
    signal: AbortSignal.timeout(ACTIVE_GAMES_TIMEOUT_MS),
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`rating API error: ${response.status}`);
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error("rating API returned invalid data");
      ratingListCache = data as RatingPlayer[];
      ratingListFetchedAt = Date.now();
      return ratingListCache;
    })
    .finally(() => {
      if (ratingListInFlight === request) ratingListInFlight = null;
    });
  ratingListInFlight = request;
  return request;
}

/** Найти игрока в рейтинге по нику (регистр не важен). */
export async function findRatingPlayer(username: string): Promise<RatingPlayer | undefined> {
  const key = username.toLowerCase();
  return (await fetchRatingList()).find(
    (player) =>
      player.username?.toLowerCase() === key &&
      player.user_id !== undefined &&
      player.user_id !== null,
  );
}

// ─────────────── разбивка статистики по ролям (get-statistic) ───────────────

/** Сырой ответ get-statistic: объект с разбивкой по ролям. */
export type RoleBreakdownRaw = Record<
  string,
  { wins_count?: unknown; games_count?: unknown } | undefined
>;

/** Тот же срок, что у кэша статистики игрока (STATS_TTL_MS). */
const ROLE_BREAKDOWN_TTL_MS = 5 * 60 * 1000;
/** Потолок ожидания профильного запроса. */
const ROLE_BREAKDOWN_TIMEOUT_MS = 15_000;
/** Ограничитель кэша: за вечер столы сменяются, память не должна расти. */
const ROLE_BREAKDOWN_CACHE_LIMIT = 300;

const roleBreakdownCache = new Map<string, { at: number; data: RoleBreakdownRaw }>();
const roleBreakdownInFlight = new Map<string, Promise<RoleBreakdownRaw>>();

/** Тестовый шов: кэш живёт 5 минут и переживал бы соседний тест. */
export function resetRoleBreakdownCacheForTest(): void {
  roleBreakdownCache.clear();
  roleBreakdownInFlight.clear();
}

/**
 * Разбивка лиговой статистики игрока по ролям (civilian/sheriff/mafia/
 * godfather → wins_count/games_count). ОДИН общий кэш на всех потребителей:
 * статистика на плитках и «Сводка стола» (09.10.2026) запрашивают одного и
 * того же игрока — без общего слоя стол из 10 человек давал бы 20 запросов
 * вместо 10. Дедуп параллельных вызовов, таймаут, ошибки не кэшируются.
 */
export function fetchRoleBreakdown(userId: number | string): Promise<RoleBreakdownRaw> {
  const key = String(userId);
  const cached = roleBreakdownCache.get(key);
  if (cached && Date.now() - cached.at < ROLE_BREAKDOWN_TTL_MS) {
    return Promise.resolve(cached.data);
  }
  const pending = roleBreakdownInFlight.get(key);
  if (pending) return pending;
  const request = fetch(
    `https://polemicagame.com/profile/default/get-statistic?user_id=${encodeURIComponent(key)}&game_type=league&scoring_type=scoring_2%2Cscoring_3`,
    { signal: AbortSignal.timeout(ROLE_BREAKDOWN_TIMEOUT_MS) },
  )
    .then(async (response) => {
      if (!response.ok) throw new Error(`stats API ${response.status}`);
      const data: unknown = await response.json();
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("stats API returned invalid data");
      }
      if (roleBreakdownCache.size >= ROLE_BREAKDOWN_CACHE_LIMIT) {
        const oldest = roleBreakdownCache.keys().next().value;
        if (oldest !== undefined) roleBreakdownCache.delete(oldest);
      }
      roleBreakdownCache.set(key, { at: Date.now(), data: data as RoleBreakdownRaw });
      return data as RoleBreakdownRaw;
    })
    .finally(() => {
      if (roleBreakdownInFlight.get(key) === request) roleBreakdownInFlight.delete(key);
    });
  roleBreakdownInFlight.set(key, request);
  return request;
}

// ─────────────── аватары и карточка профиля (SSR /profile/<id>) ───────────────

/**
 * Адрес аватара — тот же, что строит сайт (`getUserAvatarUrl` в бандлах):
 * `/image/user-avatar?file_name=<id>/<файл>&size=100x`. Без size сервер
 * отдаёт оригинал (1024×1024). Без file_name — СЛУЧАЙНУЮ заглушку: так
 * выглядит игрок без фото (и список «Участники» поиска целиком — 22.10.2026).
 */
export function userAvatarUrl(file: string, size?: string): string {
  const q = new URLSearchParams({ file_name: file });
  if (size) q.set("size", size);
  return `https://polemicagame.com/image/user-avatar?${q.toString()}`;
}

/** Имя файла аватара из адреса картинки сайта; null — заглушка или чужой адрес. */
export function avatarFileFromSrc(src: string | null | undefined): string | null {
  if (!src) return null;
  let url: URL;
  try {
    url = new URL(src, "https://polemicagame.com");
  } catch {
    return null;
  }
  if (url.pathname !== "/image/user-avatar") return null;
  const file = url.searchParams.get("file_name")?.trim();
  // «undefined»/«null» — так сайт склеивает пустое поле в строку.
  if (!file || file === "undefined" || file === "null") return null;
  return file;
}

/** То, что расширение берёт из карточки профиля. Остальное (телефон, ФИО) — НЕ читаем. */
export interface ProfileCard {
  id: string;
  username: string;
  /** Имя файла аватара; null — фото нет. */
  avatar: string | null;
}

/**
 * Карточка профиля из SSR-атрибута `:profile-user='…'`. СТРОГО он: первое
 * попавшееся "username" на странице — это :current-user, то есть сам
 * пользователь (запрос идёт с его куками). JSON parse-first, декод
 * энтити — только фолбэком (тот же принцип, что у :game-data, §4.9).
 */
export function parseProfileCard(html: string): ProfileCard | null {
  const m = html.match(/:profile-user='([^']+)'/);
  if (!m) return null;
  let user: { id?: unknown; username?: unknown; avatar?: unknown } | null = null;
  try {
    user = JSON.parse(m[1]);
  } catch {
    try {
      user = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"));
    } catch {
      return null;
    }
  }
  if (!user || typeof user !== "object") return null;
  const id = typeof user.id === "number" || typeof user.id === "string" ? String(user.id) : "";
  const username = typeof user.username === "string" ? user.username : "";
  if (!/^\d+$/.test(id) || !username) return null;
  const avatar = typeof user.avatar === "string" && user.avatar.trim() ? user.avatar.trim() : null;
  return { id, username, avatar };
}

/** Аватар меняют редко; полчаса — чтобы новое фото подтянулось за вечер. */
const PROFILE_CARD_TTL_MS = 30 * 60 * 1000;
const PROFILE_CARD_TIMEOUT_MS = 10_000;
const PROFILE_CARD_CACHE_LIMIT = 300;

const profileCardCache = new Map<string, { at: number; card: ProfileCard }>();
const profileCardInFlight = new Map<string, Promise<ProfileCard | null>>();

/** Тестовый шов: кэш живёт полчаса и переживал бы соседний тест. */
export function resetProfileCardCacheForTest(): void {
  profileCardCache.clear();
  profileCardInFlight.clear();
}

/**
 * Карточка профиля по id: дедуп параллельных вызовов, таймаут, кэш.
 * null — профиль не разобрался или id ответа не совпал с запрошенным;
 * сетевая ошибка — reject. Ни то, ни другое не кэшируется: паузу перед
 * повтором держит потребитель.
 */
export function fetchProfileCard(userId: number | string): Promise<ProfileCard | null> {
  const key = String(userId);
  if (!/^\d+$/.test(key)) return Promise.resolve(null);
  const cached = profileCardCache.get(key);
  if (cached && Date.now() - cached.at < PROFILE_CARD_TTL_MS) return Promise.resolve(cached.card);
  const pending = profileCardInFlight.get(key);
  if (pending) return pending;
  const request = fetch(`https://polemicagame.com/profile/${key}`, {
    signal: AbortSignal.timeout(PROFILE_CARD_TIMEOUT_MS),
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`profile page ${response.status}`);
      const card = parseProfileCard(await response.text());
      if (!card || card.id !== key) return null;
      if (profileCardCache.size >= PROFILE_CARD_CACHE_LIMIT) {
        const oldest = profileCardCache.keys().next().value;
        if (oldest !== undefined) profileCardCache.delete(oldest);
      }
      profileCardCache.set(key, { at: Date.now(), card });
      return card;
    })
    .finally(() => {
      if (profileCardInFlight.get(key) === request) profileCardInFlight.delete(key);
    });
  profileCardInFlight.set(key, request);
  return request;
}
