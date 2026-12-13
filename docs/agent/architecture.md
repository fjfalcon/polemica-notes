# §3. Архитектура Polemica Notes

```
src/
  core/        — общий слой (дублируется в каждый бандл, состояние ПЕР-контекстное!)
    feature.ts       FeatureManager: enable/update/disable по настройкам,
                     очередь sync, откат disable() при упавшем enable()
    dom.ts           SharedDomObserver — ЕДИНСТВЕННЫЙ MutationObserver на документ
                     (childList+subtree+attributes class/style, rAF-батчинг,
                     буфер ≤4000, таймер-фолбэк в фоновой вкладке)
    settings.ts      storage.sync + LOCAL_KEYS (секреты → storage.local)
    notes-store.ts   заметки в storage.local + разовая миграция из sync
    keyboard.ts      единый keydown-роутер: event.code, typing-context,
                     модификаторы, e.repeat
    log.ts           кольцевой буфер → storage.local (ключ на контекст),
                     prime при старте, pagehide-флеш
    crossover.ts     «сыграно вместе N, он был чёрным K» — пересечение
                     историй игр по номеру матча (сеть отделена от счёта)
    own-user.ts      свой userId из шапки сайта + кэш
    (page/media-probe-page.ts — зонд «F5 только для видео»: мягко —
                     mediaRoom.updateStreams(); жёстко — L1 самого сайта
                     (медиа-клиент с 12.11.2026): media_recreate {gen,
                     reason:"other"} в сокет комнаты, gen — из media_resume,
                     который resume() шлёт синхронно (emit перехвачен и
                     проглочен); старый путь disconnect(true)→create→connect —
                     запасной. Пробы media* в roomProbes. Ставится ЛЕНИВО по
                     клику кнопки «Обновить камеры»)
    match-brief.ts   ПУ — убитый в ночь 1 после нулевого круга: сведённые
                     выстрелы и уход цели этой ночью. Поле firstKilled у сайта —
                     «Первый ушедший», не обязательно ПУ; кэш навсегда —
                     результат сыгранного матча не меняется
    ws-log.ts        полный лог кадров сокета комнаты (отдельный файл и
                     отдельное хранилище; медиа и секреты не пишутся).
                     Кадры даёт зонд page-мира content/page/room-probe-*,
                     он ставится ТОЛЬКО при включённой настройке
    polemica-api.ts  активные игры + рейтинг сайта: дедуп запросов, TTL,
                     таймаут, identity-гейт позднего reject. Вынесено из
                     player-notes 28.08.2026 — сеть проверяется отдельно от
                     DOM и жизненного цикла
    panel-chrome.ts  общий «вид» плавающих панелей: фон/заголовок/шрифт/
                     сквозь-клики + санитайзер их настроек из localStorage
                     СТРАНИЦЫ и конструкторы элементов меню
    notes-store.ts   заметки и палитра в storage.local + мост миграции из sync
    session-stats.ts границы игровой сессии «Моего вечера» (04:00 + ручной сброс)
    queue-state.ts   разбор состояния очереди поиска (общий для queue-*)
    toast.ts         тосты content-скрипта с дедупом
    diag-snapshot.ts снимок состояния для файла лога
    messaging.ts, errors.ts, escape.ts, selectors.ts, FloatingPanel.ts, env.ts
  content/     — content-скрипт: index.ts (регистрация фич), фичи, панели
    features/player-notes.ts        оркестратор фичи (DOM, тултипы, диалоги)
    features/player-notes/
      note-keys.ts   «ник за столом → ключ записи»: САМЫЙ опасный слой
                     (ошибка = чужая заметка в тултипе, блокер 8.1.29);
                     чистая логика без DOM, свои тесты
      player-stats.ts статистика игрока: загрузка, кэш (5 карт состояния,
                     бэкофф, дедуп) и ЧИСТАЯ сборка цифр buildStatsEntry —
                     то, что расширение утверждает про человека
      notes-model.ts данные заметок: карта, палитра, ОЧЕРЕДЬ записи, блок
                     при непрочитанном хранилище, координатор с фолбэком,
                     откат памяти под диск. Перерисовку заказывает через
                     четыре сигнала порта — DOM отсюда не виден
      normalize-touched.ts нормализация ТОЛЬКО затронутых записей
      note-modal.ts  окно «Заметка об игроке» (свой ник, текст, метка, цвет ника)
      nick-alias.ts  свой ник на страницах сайта: data-атрибут + CSS-псевдоэлемент
                     (notes.css). Текст ника сайта НЕ меняется никогда — его
                     читают ключ заметки, сторож пересадки, метки ролей, «Сводка
                     стола», длины ников; псевдоэлемент в textContent не входит
      nick-color-manager.ts окно «Цвета ников»: все записи списком,
                     ручное добавление игрока по нику или id
      modal-port.ts  порт диалогов: чего им не хватает сверх модели
                     (toast, регистрация окна, статистика, резолв ввода)
      tag-palette.ts готовые цвета меток и ников
      history-store.ts пересечения и «последние игры»: 8 полей кэшей,
                     дедуп запросов, ночной прогрев по одному игроку,
                     «ошибка ≠ игр нет». Отдаёт ДАННЫЕ, рисует фича
      tile-media-state.ts мьют и скрытие камеры (storage.local, слияние
                     между вкладками) и переворот камеры (sessionStorage) —
                     разные сроки жизни в одном месте
      flipped-players.ts разбор недоверенного списка перевёрнутых камер
      collapse-toggle.ts тумблер «⋯»: сворачивание ряда кнопок плитки;
                     правда — настройка tile_buttons_collapsed, DOM строго
                     идемпотентен (зовётся из onDomChange)
      styles.ts      инлайновые стили кнопок и тултипов
    features/*      ~25 фич. Крупные группы:
                    стол и игра — auto-start, match-stats, tooltip, nick-plate,
                      role-faker, role-marker, pause-hotkey, outcry-hotkey,
                      finish-speech-hotkey («Завершите речь» с клавиши; клавиши
                      центра контролов делит controls-keys — выкрик и конец
                      речи можно на одну), player-action-keys (действия по
                      цифрам + ЛХ по клавишам: панель режима, Q/W/A), ppk-guard,
                      hotkey-hints, controls-safety, f5-refresh, camera-health;
                    очередь — queue-guard, queue-peek, queue-requeue,
                      requeue-pending, postgame-search, search,
                      search-avatars (аватары «Участников» по id из ссылки);
                    тильт — tilt-button («У меня тильт» в карточке поиска,
                      окно с упражнениями @core/calm-ui; режим целиком —
                      tilt_mode_enabled, попап — кнопка «Тильт» в шапке);
                    профиль — profile-crossover, profile-mmr-chart,
                      profile-photo (фото на месте 3D-аватара; на своём
                      профиле — «моя картинка»), search-card-avatar
                      (картинка в карточке страницы поиска);
                    стрим — obs-record, obs-clip;
                    диагностика — connection-diag, freeze-watch, contract-watch,
                      ws-log, update-notify
    panels/         obs-panel, twitch-panel, session-stats-panel («Мой вечер»)
    direct-requeue-transport.ts общий канал двух сценариев поиска: владелец,
                     поколения запросов, разрешения, отмена и BFCache
    page/           зонды мира страницы (медиа-сессия, кадры сокета комнаты)
      direct-requeue-page.ts подготовка соединения, однократный HTTP-выход,
                     запуск и восстановление поиска; HTML поиска не исполняется
      direct-search.ts / resume-search.ts машины запроса и восстановления
      search-bootstrap.ts параметры и доступность очередей штатного клиента
      player-volume-page.ts запомненная громкость игроков: зовёт у плиток
                     метод сайта updateVolumeIcon (как ползунок меню); ставится
                     лениво фичей player-volume-memory
      mic-pin-inject.ts / mic-pin-page.ts «Брать только выбранный микрофон»
                     (19.11.2026, по умолчанию выкл.): обёртка getUserMedia в
                     мире страницы, ставится на document_start только в
                     комнате и только по зеркалу pn_mic_pin. Запрос микрофона
                     БЕЗ устройства получает deviceId из ключа сайта
                     `audioSourceId` (ideal, не exact); явный выбор сайта не
                     трогается; отвергнутый изменённый запрос повторяется в
                     исходном виде (кроме отказа в разрешении). В Firefox на macOS
                     ОТКЛЮЧЕНА (isFirefoxOnMac): с ней игрока переставали
                     слышать — см. docs/site-api.md, «Микрофон комнаты». Логика — @shared/mic-pin, зеркало и отчёт в
                     лог — content/mic-pin.ts. Причина: комната на входе
                     делает getUserMedia({audio:true}) ради списка устройств,
                     и Bluetooth-наушники уходят из A2DP в гарнитурный режим
      search-counts-page.ts счётчики столов поиска: сам GET /api/search без
                     куки и запись ТОЛЬКО count в censorshipModes (метод сайта
                     не зовём — он снимает галочки при available:false);
                     ставится лениво кнопкой queue-counts-refresh
  background/  — SW (Chrome) / event page (Firefox)
    store-update.ts  обновление из магазина «сейчас»: onUpdateAvailable →
                     флаг pn_store_update_ready; без вкладок Полемики —
                     reload сразу, иначе кнопка в попапе (отказ при открытой
                     комнате) или закрытие последней вкладки
    twitch-relay.ts  реле Twitch-чата (16.11.2026): фон держит СВОЁ анонимное
                     подключение к каналу и буфер последних сообщений (память,
                     ≤200, ≤10 мин) — страница после перехода (сокет панели
                     умирает с каждой загрузкой страницы) забирает пропущенное,
                     дедуп по id сообщения. Живёт, пока вкладки шлют
                     twitch_relay_want (раз в 20 с + pagehide), грейс 2 мин;
                     тик 20 с — PING и продление фона. Разбор IRC — общий,
                     shared/twitch-irc. Панель остаётся главной: её сокет и
                     статусы не тронуты; фон молчит — чат как до реле
    notes-coordinator.ts ЕДИНСТВЕННАЯ очередь записи заметок и палитры на
                     браузер: вкладки шлют ИНТЕНТЫ, свежее чтение и запись не
                     покидают фон (см. §4.3)
    obs-client.ts    OBS WebSocket v5
    scene-owner.ts   владение сценой, когда вкладок несколько
    onboarding.ts    первый запуск
  popup/       — настройки: дифф-запись, подписка на onChanged
    settings-search.ts поиск по настройкам (16.11.2026): управляет только
                     своими классами settings-* и body.searching, инлайновый
                     display строк не трогает; основа слова — в начале слов
                     строки; подопции (.row.child) ищутся с подписью родителя
  shared/types.ts — Settings + ExtMessage (вся матрица сообщений)
```

Ключевые механики:
- **Фичи** регистрируются в `content/index.ts`; `settingKey: null` = фича
  активна всегда (auto-start, tooltip, obs-panel), гейты — внутри неё.
- **Сообщения**: popup ↔ background ↔ content через `core/messaging`.
  Полифилл доставляет ответ ТОЛЬКО если хендлер вернул Promise.
- **Три бандла из одних исходников**: модульные let-переменные core/*
  существуют отдельно в каждом контексте. Это не общее состояние!
