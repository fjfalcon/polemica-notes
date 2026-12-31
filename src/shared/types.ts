/** Тема кнопок статистики. */
export type StatsTheme = "default" | string;

/** Толщина рамки-метки: thin=1px, medium=2px, thick=3px (исторический вид). */
export type NoteFrameWidth = "thin" | "medium" | "thick";

/** Полная схема пользовательских настроек расширения. */
export interface Settings {
  /** Мастер-выключатель: false гасит ВСЕ функции расширения разом. */
  extension_enabled: boolean;
  /**
   * Режим «Скрыть рейтинг» (28.10.2026): ничей MMR, его ± и места в
   * рейтингах не видны нигде — ни у сайта, ни в наших окнах. Победы,
   * поражения и баллы матча остаются.
   */
  hide_rating: boolean;
  // Статистика игроков
  show_mmr: boolean;
  show_games: boolean;
  show_id: boolean;
  show_winrate: boolean;
  show_kills: boolean;
  show_roles: boolean;
  statistics_enabled: boolean;
  /** Панель «Мой вечер»: игры сессии с ролью и ±MMR. */
  session_stats_enabled: boolean;
  /** График «Путь MMR» на своём профиле. */
  profile_mmr_chart_enabled: boolean;
  /** Большое фото игрока в левой карточке профиля (на месте 3D-аватара). */
  profile_photo_enabled: boolean;
  /** Настоящие аватарки в списке «Участники» страницы поиска. */
  search_avatars_enabled: boolean;
  /** Картинка в карточке профиля на странице поиска (на месте 3D-аватара). */
  search_card_avatar_enabled: boolean;
  /**
   * Режим «Тильт» целиком: красная кнопка в шапке попапа, вкладка «Тильт» с
   * упражнениями и кнопка «У меня тильт» на сайте. Выключено — ничего из этого.
   */
  tilt_mode_enabled: boolean;
  /** Кнопка «У меня тильт» в карточке на странице поиска (внутри режима «Тильт»). */
  tilt_button_enabled: boolean;
  /**
   * Чья картинка «моя»: "site" — фото с сайта, "custom" — своя картинка
   * (pn_own_avatar в storage.local). Действует в карточке поиска и большим
   * фото СВОЕГО профиля.
   */
  own_avatar_source: string;
  /** Автозапись игр в OBS: вход в комнату — StartRecord, выход — StopRecord. */
  obs_auto_record_enabled: boolean;
  /** «Клип момента»: SaveReplayBuffer по клавише/кнопке. */
  obs_clip_enabled: boolean;
  obs_clip_hotkey_code: string;
  /** Длина буфера повторов, минут. */
  obs_clip_minutes: number;
  match_page_stats_enabled: boolean;
  /** Вид страницы разбора матча: hints | legend | classic. */
  match_stats_view: string;
  match_review_all_days: boolean;
  stats_button_theme: StatsTheme;
  /** Цвет темы «своя» (#rrggbb). Работает, когда выбрана тема custom. */
  stats_button_color: string;
  // Игровой процесс
  auto_accept_enabled: boolean;
  skip_start_screen_enabled: boolean;
  pause_hotkey_enabled: boolean;
  /** Физическая клавиша паузы (KeyboardEvent.code, напр. "F8", "KeyP"). */
  pause_hotkey_code: string;
  disable_webcam_clicks: boolean;
  enable_role_faker: boolean;
  auto_hide_roles_enabled: boolean;
  /** Конец матча (победа мафии/мирных) открывает стол: роли шерифа и чёрных видны. */
  roles_reveal_on_game_end: boolean;
  role_phase_auto_switch_enabled: boolean;
  /** Режим поворота камер: клик по игроку переворачивает его видео на 180°. */
  camera_rotate_enabled: boolean;
  /** Кнопка локального мьюта игрока (глушит его звук только у меня). */
  player_mute_enabled: boolean;
  /** Громкость игрока с ползунка сайта запоминается и возвращается в следующих играх. */
  player_volume_memory_enabled: boolean;
  /**
   * Запрос микрофона «по умолчанию» в комнате перенаправляется на микрофон,
   * выбранный в настройках устройств сайта (Bluetooth-наушники остаются в A2DP).
   */
  mic_pin_enabled: boolean;
  /** Цветные ники игроков (цвет задаётся в заметке; палитра — как у рамок). */
  nick_colors_enabled: boolean;
  /**
   * Свои ники (из заметки) на страницах сайта: в игре — вместо ника сайта,
   * в «Участниках», профиле, разборе, «Кто в очереди» и «Сводке стола» —
   * «Ник (свой)». Выключатель — для эфира: прозвища пропадают со страниц
   * (в окне заметки, «Заметках и цветах» и попапе остаются).
   */
  nick_aliases_enabled: boolean;
  /** Свои ники во время эфира OBS (выключено — на трансляции не видно ни одного). */
  nick_aliases_on_stream: boolean;
  /** На эфире прятать свои ники с пометкой «Осуждёнка» (остальные видны). */
  nick_aliases_hide_condemned_on_stream: boolean;
  /** Толщина цветной рамки-метки вокруг камеры игрока. */
  note_frame_width: NoteFrameWidth;
  /** Кнопки на плитке игрока — можно убрать любую из ряда. */
  btn_stats_enabled: boolean;
  btn_note_enabled: boolean;
  btn_last_games_enabled: boolean;
  /** Кнопка «пересечения»: сколько игр сыграно с этим игроком и кем он был. */
  btn_crossover_enabled: boolean;
  crossover_votes_enabled: boolean;
  briefing_first_killed_enabled: boolean;
  btn_hide_video_enabled: boolean;
  /** Весь ряд кнопок на плитке свёрнут за «⋯» (тумблер есть и в самом ряду). */
  tile_buttons_collapsed: boolean;
  /** Сколько последних игр показывать в окне истории: "4" или "8". */
  last_games_count: string;
  /** Отмечать в этом окне игры, где игрок был первым убитым («ПУ»). */
  last_games_first_killed: boolean;
  /** Жёлтая точка на кнопке заметки: «у этого игрока есть заметка». */
  note_indicator_enabled: boolean;
  /** Квадратик-метка роли у игрока (мой read, сбрасывается за игру). */
  role_marker_enabled: boolean;
  /** В метке — иконка роли из спрайта сайта; false — прежние «Мир/Шер/Дон». */
  role_marker_icons_enabled: boolean;
  /** Управлять раскладкой кнопок действий в игре. */
  safe_controls_layout_enabled: boolean;
  /** Позиция кнопки в центре ряда: left | center | right. */
  ctl_pos_finish: string;
  ctl_pos_outcry: string;
  ctl_pos_guess: string;
  /**
   * Подтверждение ППК (04.11.2026): перед запуском ППК и голосом «Да» за ППК
   * — короткое напоминание по правилам и практике модерации.
   */
  ppk_confirm_enabled: boolean;
  /** Микрофон: один клик/клавиша переключает OBS-источник и микрофон игры. */
  mic_sync_enabled: boolean;
  /** Имя источника микрофона в микшере OBS; "" — главный микрофон OBS (авто). */
  mic_sync_input: string;
  /** Клавиша переключения (KeyboardEvent.code); "" — только клик по плашке. */
  mic_sync_hotkey: string;
  /** Окно «Сводка стола» в игровой комнате (статистика игроков за столом). */
  table_summary_enabled: boolean;
  /** Автоматически нажимать «Готов» после захода в лобби. */
  auto_ready_enabled: boolean;
  /** Возвращать F5 нормальное обновление страницы (сайт перехватывает его под настройки). */
  f5_refresh_fix_enabled: boolean;
  /** Клавиша подмены роли (KeyboardEvent.code, дефолт KeyF). */
  hotkey_role_fake: string;
  /** Клавиша сброса роли (дефолт KeyE). */
  hotkey_role_reset: string;
  /** Клавиша скрытия/показа своей роли (дефолт KeyD). */
  hotkey_role_hide: string;
  /** Клавиша «показать роли, пока удерживается» (дефолт KeyV). */
  hotkey_role_peek: string;
  /** Выкрикнуть с клавиши. Выключено по умолчанию: действие расходуемое. */
  outcry_hotkey_enabled: boolean;
  /** «Завершите речь» с клавиши (своя речь заканчивается досрочно). */
  finish_speech_hotkey_enabled: boolean;
  finish_speech_hotkey_code: string;
  /** ЛХ по клавишам: панель режима во время лучшего хода, цифры — игроки. */
  player_action_guess: boolean;
  /** Клавиши режимов ЛХ: пистолет (мафия), сердце (мирный), корона (главный). */
  guess_key_maf: string;
  guess_key_civ: string;
  guess_key_vice: string;
  /** Клавиша выкрика (дефолт KeyC). */
  outcry_hotkey_code: string;
  /**
   * Действия по цифрам (04.11.2026): клавиша места жмёт кнопку действия сайта
   * на плитке игрока. Выключено по умолчанию: выстрел и голос не отменить.
   */
  player_action_keys_enabled: boolean;
  /** Какие действия клавиша нажимает: выставление, голос, выстрел, проверка. */
  player_action_nominate: boolean;
  player_action_vote: boolean;
  player_action_shot: boolean;
  player_action_check: boolean;
  /** Клавиши игроков 1…10 через запятую (KeyboardEvent.code); "" — места без клавиши. */
  player_action_keys: string;
  /** Нумпад тоже: NumpadN — игрок N, Numpad0 — игрок 10. */
  player_action_numpad: boolean;
  /** Писать клавишу прямо на кнопке: «Выкрикнуть (C)», «Пауза (F8)». */
  hotkey_hints_enabled: boolean;
  /** Кнопка «Перезагрузить камеры» в игре (видео пересоздаётся без F5). */
  camera_reload_enabled: boolean;
  /** Метка обрыва на камере игрока, чей видеопоток перестал приходить. */
  stream_lost_icon_enabled: boolean;
  /** Проверять наличие новой версии на GitHub и показывать баннер. */
  update_check_enabled: boolean;
  /** Вести логи в storage.local для диагностики (выгружаются из popup). */
  debug_logging_enabled: boolean;
  /** Диагностика подключения очереди поиска (WS-события, дрейф таймеров). */
  connection_diag_enabled: boolean;
  /** Предупреждать, что свёрнутая вкладка вот-вот выпадет из очереди поиска. */
  queue_background_warning_enabled: boolean;
  /** Кнопка «Кто в очереди» на странице поиска (разведка состава очередей). */
  queue_peek_enabled: boolean;
  /** Сразу смотреть состав очередей при открытии страницы поиска. */
  queue_peek_auto: boolean;
  /** Кнопка «↻ Обновить» счётчиков столов на странице поиска. */
  queue_counts_refresh_enabled: boolean;
  lobby_player_search_enabled: boolean;
  lobby_player_history_enabled: boolean;
  /** Кнопка «А что там в очереди» в игровой комнате (счётчики столов). */
  room_queue_counts_enabled: boolean;
  /** Развалилось принятое лобби — автоматически снова встать в поиск. */
  requeue_after_lobby_fail_enabled: boolean;
  /** Кнопка «В поиск» после конца игры/смерти: выйти из игры и снова в очередь. */
  postgame_requeue_enabled: boolean;
  /** Писать полный лог кадров игрового сокета (без медиа и ключей сессии). */
  ws_full_log_enabled: boolean;
  /** Свернуть ники игроков «гармошкой» — видна только цифра. */
  compact_nicknames_enabled: boolean;
  /** Клик по номеру игрока переключает ник (иначе клик остаётся сайту). */
  nick_click_toggle_enabled: boolean;
  /** Угол плитки для плашки игрока: default | top-left | top-right | bottom-right. */
  nick_plate_position: string;
  /** Протокол ПУ: метки рисуются выбранными эмодзи (ключ исторический —
   *  фича родилась как «единороги вместо сердец», хранилище не мигрируем). */
  unicorn_hearts_enabled: boolean;
  /** Эмодзи вместо сердца (мирный); "" — родная иконка. */
  protocol_emoji_civ: string;
  /** Эмодзи вместо пистолета (мафия); "" — родная иконка. */
  protocol_emoji_maf: string;
  /** Эмодзи вместо короны; "" — родная иконка. */
  protocol_emoji_vice: string;
  /** «В поиск»: подтверждать модалку «Покинуть лобби» автоматически.
   *  false — машина останавливается на модалке и ждёт клика игрока,
   *  после подтверждения продолжает сама (нажмёт «Играть»). */
  postgame_skip_confirm_enabled: boolean;
  postgame_mode: import("./postgame-mode").PostgameMode;
  postgame_auto_at_nine: boolean;
  postgame_auto_refresh: boolean;
  postgame_refresh_seconds: 1 | 3 | 5;
  /** Какие очереди разрешено использовать для разведки. */
  queue_peek_standard: boolean;
  queue_peek_polite: boolean;
  queue_peek_prime: boolean;
  // OBS
  obs_enabled: boolean;
  obs_host: string;
  /** Хранится в storage.local, НЕ синхронизируется в облако. */
  obs_password: string;
  obs_floating_panel_enabled: boolean;
  obs_auto_mode_enabled: boolean;
  obs_day_scene: string;
  obs_night_scene: string;
  /** Выбыл из матча — ночью эфир остаётся на дневной сцене (роли спрятаны). */
  obs_day_scene_when_out: boolean;
  // Twitch
  twitch_chat_enabled: boolean;
  twitch_channel_name: string;
  twitch_floating_panel_enabled: boolean;
  /** Чат на всех страницах сайта (поиск, лобби, профиль), не только в игре. */
  twitch_chat_everywhere: boolean;
}

export type SettingKey = keyof Settings;

/** Сцена OBS. */
export interface ObsScene {
  sceneName: string;
  sceneIndex?: number;
}

export interface ObsSceneData {
  scenes: ObsScene[];
  currentScene: string | null;
}

/** Последнее подтверждённое background-состояние OBS. */
export interface ObsConnectionState extends ObsSceneData {
  connected: boolean;
  sessionId: string | null;
  timestamp: number;
}

// ───────────────────────── Протокол сообщений ─────────────────────────
// Сохраняем поля `type`/`action`/`command` ради совместимости логики.

/** popup → background: команды OBS. */
export interface ObsCommandMsg {
  type: "obs_command";
  command:
    | "connect"
    | "disconnect"
    | "get_status"
    | "set_scene"
    | "claim_scene"
    | "get_scenes"
    | "record_start"
    | "record_stop"
    | "replay_save"
    | "replay_setup"
    | "room_entered"
    | "get_input_mute"
    | "set_input_mute"
    | "get_mic_inputs";
  data?: {
    url?: string;
    password?: string;
    sceneName?: string;
    /** replay_setup: длина буфера повторов в секундах. */
    seconds?: number;
    /** true — сцену переключает САМ пользователь (клик в панели): такая
     *  команда всегда проходит и забирает владение автосценой этой вкладке. */
    manual?: boolean;
    /** record_start: повтор по obs_connected (OBS поднялся позже), а не вход в комнату. */
    reconnect?: boolean;
    /** get/set_input_mute: имя источника звука в микшере OBS; пусто — главный микрофон. */
    inputName?: string;
    /** set_input_mute: заглушить (true) или включить (false). */
    muted?: boolean;
  };
}

/** background → popup/content: события OBS. */
export interface ObsEventMsg {
  type: "obs_event";
  eventType:
    | "obs_scenes_updated"
    | "obs_scene_changed"
    | "obs_disconnected"
    | "obs_connected"
    /** Трансляция в OBS началась/закончилась: data = { streaming: boolean | null }. */
    | "obs_stream_state"
    /** Мьют источника звука: data = { inputName, inputMuted }. */
    | "obs_input_mute_changed"
    /** Источник переименован: data = { oldInputName, inputName }. */
    | "obs_input_renamed"
    /** Источник добавлен или удалён — список микрофонов в попапе устарел. */
    | "obs_inputs_changed";
  data?: unknown;
}

/** popup → content: обновления настроек/состояния. */
export interface UpdateNotesSettingsMsg {
  type: "updateNotesSettings";
  settings?: Partial<Settings>;
}
// UpdateRoleFakerMsg и UpdateAvatarMsg удалены в 8.1.23:
// первый никто не слушал, у второго не существовало UI-отправителя.

/** popup → content: управление Twitch-панелью. */
export interface TwitchControlMsg {
  type:
    | "twitch_panel_show"
    | "twitch_panel_hide"
    | "twitch_panel_toggle"
    | "twitch_connect"
    | "twitch_disconnect"
    | "twitch_get_status";
  channel?: string;
}

/**
 * content → background: реле Twitch-чата (background/twitch-relay).
 *  • want    — на этой странице чат подключён, держи своё подключение и буфер;
 *  • backlog — отдай буфер последних сообщений канала (ответ {messages});
 *  • release — чат выключен пользователем, реле больше не нужно.
 */
export interface TwitchRelayMsg {
  type: "twitch_relay_want" | "twitch_relay_backlog" | "twitch_relay_release";
  channel?: string;
}

/** content → popup: фактическое состояние Twitch IRC. */
export interface TwitchStatusMsg {
  type: "twitch_status";
  connected: boolean;
  channel: string;
  /** Человекочитаемая причина, когда подключение невозможно (пустой канал и т.п.). */
  error?: string;
}

/** popup → content: запрос длины ников (замена executeScript). */
export interface GetNicknameLengthsMsg {
  type: "getNicknameLengths";
}

/** popup → content (активная вкладка): открыть менеджер цветов ников. */
export interface OpenNickColorsMsg {
  type: "openNickColors";
}

/**
 * Точечная правка карты заметок: `record === null` — удалить ключ.
 * Пишет ВСЕГДА background (единственная очередь на браузер), поэтому две
 * вкладки больше не затирают правки друг друга целой картой.
 */
export interface NoteOp {
  key: string;
  record: unknown | null;
  /** Состояние до редактирования. null — ключ отсутствовал. */
  expected?: unknown;
}

/** Применить точечные правки заметок через координатор в background. */
export interface NotesApplyOpsMsg {
  type: "notes_apply_ops";
  ops: NoteOp[];
}

/**
 * Правки ПАЛИТРЫ через тот же координатор — ИНТЕНТОМ, а не снимком.
 *
 * Раньше вкладка читала палитру, доливала свой цвет и писала массив целиком.
 * Окно гонки было маленьким, но не нулевым: две вкладки, добавившие разные
 * цвета одновременно, читали один и тот же диск и вторая затирала первый
 * (внешний аудит 28.08.2026). Заметки этот класс гонки прошли ещё 26.08 —
 * палитра осталась на старой модели согласованности.
 */
export interface NotesTagOpsMsg {
  type: "notes_tag_ops";
  /** Цвета, которые надо ДОБАВИТЬ в палитру. */
  add?: string[];
  /** Цвета, которые надо УБРАТЬ. */
  remove?: string[];
}

/** Ответ координатора на правку палитры: свежий список для синхронизации UI. */
export interface NotesTagsResultMsg {
  ok: boolean;
  tags?: string[];
  /**
   * «read_failed» — свежее состояние не прочиталось, писать отказались;
   * «unsafe_tag» — всё, что просили добавить, отбраковано санитайзером.
   */
  reason?: string;
  /** Сколько цветов не влезло в потолок палитры. */
  dropped?: number;
}

/** Слить карту заметок (импорт бэкапа) через тот же координатор. */
export interface NotesMergeMsg {
  type: "notes_merge";
  incoming: Record<string, unknown>;
  /** Предел замен, одобренный пользователем в диалоге; больше — координатор
   *  обязан отказать consent_exceeded, а не писать (ревью 26.08.2026). */
  approvedReplaced?: number;
}

/** Ответ координатора: ok=false — писать НЕ удалось (UI обязан сказать). */
export interface NotesResultMsg {
  ok: boolean;
  /**
   * Счётчики ОБЯЗАТЕЛЬНЫ при ok:true (ревью 27.08.2026): «успех» без них
   * снова означал бы «сохранено» поверх молча обрезанного текста. Для
   * ok:false остаются необязательными — там нечего было применять.
   */
  /** Почему отказ. read_failed — писать нельзя, фолбэк запрещён;
   *  consent_exceeded — замен больше одобренного, нужен новый вопрос. */
  reason?: "read_failed" | "consent_exceeded" | "bad_request" | "conflict";
  notes?: Record<string, unknown>;
  added?: number;
  replaced?: number;
  /** Сколько записей обрезано/выброшено при нормализации (ревью 27.08.2026). */
  truncated?: number;
  skipped?: number;
}

/**
 * popup → content: «какая версия расширения тебя запустила?»
 * После обновления открытая вкладка продолжает работать на СТАРОМ
 * content-скрипте (браузер не переинжектит его в уже загруженный документ),
 * и пользователь этого не видит (аудит lifecycle 01.08.2026, находка 3).
 */
export interface GetContentVersionMsg {
  type: "getContentVersion";
}

/**
 * background → вкладка: «автосцену OBS ведёшь сейчас ты?»
 *
 * Спрашиваем саму вкладку, а не браузер: `tabs.get` успешен и для выгруженной
 * вкладки, и для той, чей content-скрипт осиротел после обновления расширения,
 * а `tab.url` без разрешения `tabs` приходит только для страниц сайта (ревью
 * 02.08.2026). Отказ канала = вкладки нет, владение свободно; молчание до таймаута или
 * ответ без булева `owning` = ответа нет, решает TTL записи владения
 * (scene-owner.ts).
 */
export interface ObsSceneOwnerPingMsg {
  type: "obs_scene_owner_ping";
}

/** content → background: автопринятие игры. */
export interface StartSearchMsg {
  action: "startSearch";
}
export interface StopSearchMsg {
  action: "stopSearch";
}

/** content → background: вкладка с активным поиском ушла в фон / вернулась. */
export interface QueueGuardMsg {
  action: "queueGuardArm" | "queueGuardCancel";
}

/** background → content: «ты ещё скрыт и всё ещё в очереди?» */
export interface QueueGuardPingMsg {
  action: "queueGuardPing";
}

export interface QueueGuardPingReply {
  hidden: boolean;
  searching: boolean;
}

/** content(поиск) → background: идёт ли в другой вкладке ЖИВОЙ матч игрока?
 *  Сторож postgame-search: перед автокликом «Покинуть игру» машина обязана
 *  убедиться, что не выписывает игрока из идущей игры (viewer-вкладку с
 *  ?role=viewer сайт открывает и живому стримеру — stream window). */
export interface PostgameLiveQueryMsg {
  type: "postgame_live_query";
}

/** background → content(все вкладки игры): «твоя вкладка держит живой матч?» */
export interface PostgameLiveProbeMsg {
  type: "postgame_live_probe";
}

/** Фон спрашивает вкладку: «ты сейчас в игровой комнате?» (автозапись OBS). */
export interface ObsRoomProbeMsg {
  type: "obs_room_probe";
}

/**
 * Попап меняет ПАРУ «адрес + пароль» OBS одной транзакцией (ревью
 * 27.08.2026): они живут в разных областях хранилища (host — sync, пароль —
 * local), события приходят порознь, и любой таймер-склейкой это не лечится —
 * пользователь дописывает пароль СЕКУНДЫ спустя. Сообщение несёт обе части
 * сразу, фон применяет их атомарно.
 */
export interface ObsEndpointMsg {
  type: "obs_endpoint_set";
  host: string;
  /** Не передан — пароль НЕ трогаем (в бэкапе его нет никогда). */
  password?: string;
}

/** Контент/попап просят фон выполнить разовую миграцию заметок sync→local
 *  (SEC26-5: запись миграции — только сериализованный координатор). */
export interface NotesMigrateMsg {
  type: "notes_migrate";
}

/** Слить ник-записи игрока в `u:<id>`. Ответ — NotesResultMsg. */
export interface NotesMigrateIdMsg {
  type: "notes_migrate_id";
  username: string;
  userId: number | string;
}

/** Попап собирается выгружать лог: вкладки дописывают хвост на диск. */
export interface WsLogFlushMsg {
  type: "ws_log_flush";
}

/** Попап очистил полный лог: контент-контексты сбрасывают свой буфер/учёт. */
export interface WsLogResetMsg {
  type: "ws_log_reset";
}

/** Попап спрашивает вкладку её состояние для диагностического снимка. */
export interface DiagStateMsg {
  type: "diag_state";
}

/**
 * Применить скачанное обновление из магазина (кнопка «Обновить» в попапе).
 * Фон отвечает и перезапускает расширение; при открытой игре — отказ.
 */
export interface ApplyStoreUpdateMsg {
  type: "apply_store_update";
}

export type ExtMessage =
  | { type: "obs_scene_guard"; id: string; sceneName: string; release: boolean }
  | { type: "log_buffers"; action: "flush" | "reset" }
  | { type: "lobby_player_history"; action: "remember" | "remove"; nick: string }
  | ObsCommandMsg
  | ApplyStoreUpdateMsg
  | ObsRoomProbeMsg
  | DiagStateMsg
  | NotesMigrateMsg
  | ObsEndpointMsg
  | WsLogResetMsg
  | WsLogFlushMsg
  | ObsEventMsg
  | UpdateNotesSettingsMsg
  | TwitchControlMsg
  | TwitchRelayMsg
  | TwitchStatusMsg
  | GetNicknameLengthsMsg
  | OpenNickColorsMsg
  | GetContentVersionMsg
  | ObsSceneOwnerPingMsg
  | NotesApplyOpsMsg
  | NotesTagOpsMsg
  | NotesMergeMsg
  | NotesMigrateIdMsg
  | StartSearchMsg
  | StopSearchMsg
  | QueueGuardMsg
  | QueueGuardPingMsg
  | PostgameLiveQueryMsg
  | { type: "postgame_auto_exit_supported" }
  | PostgameLiveProbeMsg;
