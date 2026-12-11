/**
 * Единственный источник правды по настройкам.
 * Поверх storage.sync (+ storage.local для секретов) с типизацией и подписками.
 *
 * Безопасность: obs_password живёт в storage.local, чтобы пароль OBS НЕ уходил
 * в облачную синхронизацию аккаунта (фикс прежнего поведения).
 */
import { browser } from "./env";
import { sanitizeObsHost } from "@shared/safe-endpoint";
import { log } from "./log";
import { DEFAULT_CUSTOM_COLOR } from "@shared/button-theme";
import { DEFAULT_LAST_GAMES_COUNT } from "@shared/last-games";
import { DEFAULT_MATCH_STATS_VIEW, readMatchStatsView } from "@shared/match-stats-view";
import { DEFAULT_PLAYER_ACTION_KEYS } from "@shared/player-action-keys";
import type { Settings, SettingKey } from "@shared/types";

export const DEFAULT_SETTINGS: Settings = {
  extension_enabled: true,
  // Скрыть рейтинг — выбор игрока против тильта, по умолчанию рейтинг виден.
  hide_rating: false,
  show_mmr: true,
  show_games: true,
  show_id: false,
  show_winrate: true,
  show_kills: true,
  show_roles: true,
  statistics_enabled: true,
  session_stats_enabled: false,
  // Микрофон через OBS (09.10.2026): действие над эфиром — включает сам
  // стример. Источник "" — «авто»: главный микрофон OBS в его языке и после
  // переименования (9.75.0; прежнее «Mic/Aux» есть не в каждом OBS).
  mic_sync_enabled: false,
  // Подтверждение ППК — защита игрока от бана, действий за него не делает.
  ppk_confirm_enabled: true,
  mic_sync_input: "",
  mic_sync_hotkey: "",
  // Окно поверх стола — дело вкуса: выключено, как «Мой вечер» (09.10.2026).
  table_summary_enabled: false,
  profile_mmr_chart_enabled: true,
  // Внешний вид без действий за игрока — включены (22.10.2026).
  profile_photo_enabled: true,
  search_avatars_enabled: true,
  search_card_avatar_enabled: true,
  // Режим «Тильт» и «У меня тильт» на странице поиска (просьба владельца
  // 11.11.2026): весь режим отключается одной настройкой.
  tilt_mode_enabled: true,
  tilt_button_enabled: true,
  own_avatar_source: "site",
  obs_auto_record_enabled: false,
  obs_clip_enabled: false,
  obs_clip_hotkey_code: "F9",
  obs_clip_minutes: 1,
  match_page_stats_enabled: true,
  match_stats_view: DEFAULT_MATCH_STATS_VIEW,
  match_review_all_days: false,
  // "default" теперь БЕЛАЯ (просьба владельца 13.08.2026). Прежний тёмно-синий
  // доступен как "classic" — вернуть старый вид можно одним выбором.
  stats_button_theme: "default",
  stats_button_color: DEFAULT_CUSTOM_COLOR,
  auto_accept_enabled: true,
  // Выключено по умолчанию (запрос пользователей 03.10.2026): фича жмёт
  // кнопку за игрока — включается осознанно, как requeue и queue_peek.
  auto_ready_enabled: false,
  skip_start_screen_enabled: true,
  pause_hotkey_enabled: true,
  pause_hotkey_code: "F8",
  disable_webcam_clicks: false,
  enable_role_faker: false,
  auto_hide_roles_enabled: false,
  // Игра окончена — прятать нечего: стол открывается сам (23.10.2026).
  roles_reveal_on_game_end: true,
  role_phase_auto_switch_enabled: false,
  camera_rotate_enabled: true,
  player_mute_enabled: true,
  // Сайт сбрасывает громкость игрока с каждой игрой (просьба владельца 09.11.2026).
  player_volume_memory_enabled: true,
  // Bluetooth-наушники: не открывать системный микрофон (просьба владельца
  // 19.11.2026). Выключено по умолчанию — подмена getUserMedia только по желанию.
  mic_pin_enabled: false,
  nick_colors_enabled: true,
  nick_aliases_enabled: true,
  nick_aliases_on_stream: true,
  nick_aliases_hide_condemned_on_stream: true,
  // "thick" (3px) — вид, каким рамки были всегда; тонкие/средние — по вкусу.
  note_frame_width: "thick",
  btn_stats_enabled: true,
  btn_note_enabled: true,
  btn_last_games_enabled: true,
  btn_crossover_enabled: true,
  crossover_votes_enabled: true,
  briefing_first_killed_enabled: true,
  btn_hide_video_enabled: true,
  // Свёрнутый ряд кнопок плитки: по просьбе владельца 29.08.2026 — кнопок
  // стало много, «чтоб не мешалось». Развёрнут по умолчанию: прежний вид.
  tile_buttons_collapsed: false,
  // Восемь игр вместо прежних зашитых четырёх (просьба владельца 13.08.2026):
  // список приходит одним запросом, и его длина серверу ничего не стоит.
  last_games_count: DEFAULT_LAST_GAMES_COUNT,
  // ПУ включён: ради него и затевалось. Стоит он дороже остального в окне —
  // по запросу на игру, — поэтому отключаемый.
  last_games_first_killed: true,
  // Выключено по умолчанию (8.1.43, решение владельца): метка «мой read» —
  // нишевая фича, новичку она мешает. Уже включившим её пользователям
  // значение из storage сохранит прежнее поведение.
  // Включено: точка — прежнее поведение с 8.1.x; выключают те, кому мешает.
  note_indicator_enabled: true,
  role_marker_enabled: false,
  // Иконки включены: это и есть новый вид (9.26.0); текст — для тех, кому
  // подписи привычнее.
  role_marker_icons_enabled: true,
  // Включено по умолчанию: фича ничего не делает за игрока, а защищает от
  // случайного выкрика — цена ошибки (потраченный фол) выше, чем привычка
  // к прежнему месту кнопки (просьба владельца 09.08.2026).
  safe_controls_layout_enabled: true,
  // Дефолты = прежняя зашитая раскладка: конец речи и выкрик по разным краям.
  ctl_pos_finish: "right",
  ctl_pos_outcry: "center",
  ctl_pos_guess: "left",
  f5_refresh_fix_enabled: true,
  hotkey_role_fake: "KeyF",
  hotkey_role_reset: "KeyE",
  hotkey_role_hide: "KeyD",
  // Отдельная от D: клавиши держат по-разному, и путать их нельзя.
  hotkey_role_peek: "KeyV",
  // ВЫКЛЮЧЕНО по умолчанию: клавиша тратит выкрик, а лишний выкрик — фол.
  // Тот же принцип, что у остальных «действий за игрока»: включает сам игрок.
  outcry_hotkey_enabled: false,
  outcry_hotkey_code: "KeyC",
  // Досрочный конец своей речи необратим — выключено, пока игрок не включит.
  finish_speech_hotkey_enabled: false,
  finish_speech_hotkey_code: "KeyS",
  // ЛХ по клавишам — внутри «Действий по цифрам» (сама фича выключена по
  // умолчанию); выбор ЛХ обратим до «Оставить ЛХ».
  player_action_guess: true,
  guess_key_maf: "KeyQ",
  guess_key_civ: "KeyW",
  guess_key_vice: "KeyA",
  // ВЫКЛЮЧЕНО по умолчанию (решение владельца 04.11.2026): клавиша жмёт
  // действие за игрока, а выстрел и голос не отменить. Включив, получаешь
  // выставление и голос; выстрел и проверку игрок включает сам — промах
  // клавишей на выстреле это несострел.
  player_action_keys_enabled: false,
  player_action_nominate: true,
  player_action_vote: true,
  player_action_shot: false,
  player_action_check: false,
  player_action_keys: DEFAULT_PLAYER_ACTION_KEYS,
  player_action_numpad: true,
  // Включено: подсказка ничего не делает за игрока и появляется только там,
  // где клавиша реально сработает.
  hotkey_hints_enabled: true,
  // Обе включены: кнопка сама по себе ничего не делает (действие — только по
  // явному клику), а метка обрыва лишь показывает состояние.
  camera_reload_enabled: true,
  stream_lost_icon_enabled: true,
  update_check_enabled: true,
  debug_logging_enabled: true,
  connection_diag_enabled: false,
  queue_background_warning_enabled: true,
  // Выключено по умолчанию: фича заходит в реальную очередь, включать её
  // должен осознанно сам игрок.
  queue_peek_enabled: false,
  // Автозаход рискованнее ручного (игрока может не быть у экрана), поэтому
  // отдельная галочка и тоже выключено по умолчанию.
  queue_peek_auto: false,
  // Кнопка «↻ Обновить» счётчиков столов: только читает публичные числа,
  // за игрока ничего не делает — включено по умолчанию (12.11.2026).
  queue_counts_refresh_enabled: true,
  lobby_player_search_enabled: true,
  lobby_player_history_enabled: true,
  // «А что там в очереди» в игре: публичные числа, в очередь не заходит.
  room_queue_counts_enabled: true,
  // Выключено по умолчанию (решение владельца, 31.07.2026): фича совершает
  // действие за игрока (ставит в очередь) — включать её должен он сам,
  // осознанно. Тот же принцип, что у queue_peek_enabled.
  requeue_after_lobby_fail_enabled: false,
  // Включено по умолчанию — в отличие от requeue: там автоматика стартует
  // сама по событиям сайта, здесь ВСЯ цепочка действий — продолжение явного
  // клика игрока по кнопке с прямой подписью, согласие даётся каждым нажатием.
  postgame_requeue_enabled: true,
  // Пропуск модалки включён по умолчанию: ради пропуска этих окон кнопка и
  // делалась. Кому нужен чекпойнт сайта — выключает и подтверждает сам.
  postgame_skip_confirm_enabled: true,
  postgame_mode: "site",
  postgame_auto_at_nine: false,
  postgame_auto_refresh: false,
  postgame_refresh_seconds: 3,
  // ВЫКЛЮЧЕНО по умолчанию и включаться само не должно: в кадрах комнаты
  // едут роли, ночные ходы и чат. Инструмент для разбора конкретной жалобы,
  // а не фоновый сбор (просьба владельца 09.08.2026).
  ws_full_log_enabled: false,
  // Выключено по умолчанию: вид игрового стола — дело вкуса, и менять его
  // всем разом без спроса нельзя (тот же принцип, что у role_marker).
  compact_nicknames_enabled: false,
  /** Клик по номеру сворачивает/разворачивает ник (перехватывает клик сайта). */
  nick_click_toggle_enabled: true,
  // «default» — угол сайта (снизу слева): вид стола по умолчанию не меняем.
  nick_plate_position: "default",
  // Выключено по умолчанию (решение владельца 01.10.2026): пасхалка меняет
  // привычный вид протокола — включает её каждый сам.
  unicorn_hearts_enabled: false,
  // Дефолты меток: сердце → 🦄 (так фича и родилась в 9.63.0 — уже
  // включившим ничего не меняем), остальные пустые = родные иконки.
  protocol_emoji_civ: "🦄",
  protocol_emoji_maf: "",
  protocol_emoji_vice: "",
  queue_peek_standard: true,
  queue_peek_polite: true,
  queue_peek_prime: true,
  obs_enabled: false,
  obs_host: "ws://localhost:4455",
  obs_password: "",
  obs_floating_panel_enabled: false,
  obs_auto_mode_enabled: false,
  obs_day_scene: "",
  obs_night_scene: "",
  obs_day_scene_when_out: true,
  twitch_chat_enabled: false,
  twitch_channel_name: "",
  // true: настройка теперь реально гейтит показ панели (раньше не читалась
  // никем); true сохраняет прежнее поведение «панель появляется сама».
  twitch_floating_panel_enabled: true,
  // Включено: стример ставит чат осознанно и разговаривает со зрителями и
  // вне игры (просьба владельца 16.08.2026). «Только в игре» — прежний режим.
  twitch_chat_everywhere: true,
};

/** Ключи, хранящиеся локально (не синхронизируются в облако). */
const LOCAL_KEYS = new Set<SettingKey>(["obs_password"]);

function isLocal(key: string): key is SettingKey {
  return LOCAL_KEYS.has(key as SettingKey);
}

function splitDefaults() {
  const sync: Record<string, unknown> = {};
  const local: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    (isLocal(k) ? local : sync)[k] = v;
  }
  return { sync, local };
}

/**
 * Нормализация значений НА ГРАНИЦЕ слоя настроек (ревью 27.08.2026).
 *
 * Раньше `sanitizeObsHost` стоял на трёх вызывающих (сохранение попапа,
 * импорт бэкапа, разовая миграция) — то есть на call sites, а не на
 * границе: любой новый писатель, грязный sync со второго устройства или
 * порча хранилища снова вынесли бы логин/пароль/токен из URL в облако и
 * в файл экспорта. Теперь чистим и на ЗАПИСИ, и на ЧТЕНИИ: чтение
 * покрывает уже испорченное хранилище, ничего не переписывая на диск.
 */
function sanitizeSettingValue<K extends string>(key: K, value: unknown): unknown {
  if (key === "match_stats_view") return readMatchStatsView(value);
  if (key === "obs_host" && typeof value === "string") return sanitizeObsHost(value);
  return value;
}

/** Прочитать все настройки (с дефолтами). */
export async function getSettings(): Promise<Settings> {
  const { sync, local } = splitDefaults();
  const [s, l] = await Promise.all([
    browser.storage.sync.get(sync),
    browser.storage.local.get(local),
  ]);
  const merged = { ...DEFAULT_SETTINGS, ...(s as object), ...(l as object) } as Record<
    string,
    unknown
  >;
  // Грязное значение из sync (второе устройство до миграции, коррупция) не
  // должно доехать ни до экспорта, ни до UI.
  merged.obs_host = sanitizeSettingValue("obs_host", merged.obs_host);
  merged.match_stats_view = readMatchStatsView(merged.match_stats_view);
  return merged as unknown as Settings;
}

/** Прочитать одну настройку. */
export async function getSetting<K extends SettingKey>(key: K): Promise<Settings[K]> {
  const area = isLocal(key) ? browser.storage.local : browser.storage.sync;
  const res = await area.get({ [key]: DEFAULT_SETTINGS[key] });
  return sanitizeSettingValue(key, res[key]) as Settings[K];
}

/** Записать частичный патч настроек (секреты автоматически уйдут в local). */
export async function setSettings(patch: Partial<Settings>): Promise<void> {
  const syncPatch: Record<string, unknown> = {};
  const localPatch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    // Граница записи: секреты в obs_host не попадают в хранилище вообще,
    // независимо от того, какой код их принёс (ревью 27.08.2026).
    (isLocal(k) ? localPatch : syncPatch)[k] = sanitizeSettingValue(k, v);
  }
  const ops: Promise<void>[] = [];
  if (Object.keys(syncPatch).length) ops.push(browser.storage.sync.set(syncPatch));
  if (Object.keys(localPatch).length) ops.push(browser.storage.local.set(localPatch));
  await Promise.all(ops);
  log.debug("settings", "saved", Object.keys(patch));
}

export type SettingsChangeHandler = (changed: Partial<Settings>) => void;

/**
 * Подписка на изменения настроек (из любой области и любого контекста).
 * Возвращает функцию отписки.
 */
export function onSettingsChanged(handler: SettingsChangeHandler): () => void {
  const listener = (
    changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
    area: string,
  ) => {
    if (area !== "sync" && area !== "local") return;
    const patch: Record<string, unknown> = {};
    for (const [k, c] of Object.entries(changes)) {
      if (!(k in DEFAULT_SETTINGS)) continue;
      // Firefox присылает ВСЕ ключи области после set() и может вызвать
      // слушателя, когда данные не менялись (MDN, Bug 1621162). Без сверки
      // old/new «неизменившийся» obs_enabled: true читался как намеренное
      // включение и отменял ручное отключение OBS (аудит lifecycle
      // 01.08.2026, находка 5).
      const next =
        c.newValue === undefined
          ? // Ключ удалён — это возврат к ДЕФОЛТУ, а не undefined в рантайме
            // (иначе фича с дефолтом true молча выключалась до перезагрузки;
            // находка 18).
            DEFAULT_SETTINGS[k as SettingKey]
          : c.newValue;
      const prevRaw = c.oldValue === undefined ? DEFAULT_SETTINGS[k as SettingKey] : c.oldValue;
      // Сравниваем ТО ЖЕ, что отдадим подписчикам: иначе косметическая
      // разница («?x=1» в obs_host) рождала «изменение» с тем же значением
      // и будила FeatureManager/попап впустую (adversarial 27.08, №13).
      const prev = sanitizeSettingValue(k, prevRaw);
      const cleanNext = sanitizeSettingValue(k, next);
      if (Object.is(prev, cleanNext)) continue;
      // Та же граница, что у get/setSettings (ревью 27.08.2026, п.2):
      // подписчики не должны получать сырое значение с кредами, а сравнение
      // «грязное != чистое» иначе читается как смена адреса.
      patch[k] = cleanNext;
    }
    if (Object.keys(patch).length) handler(patch as Partial<Settings>);
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
