# §2. Сборка, релиз и идентичность расширения

- Один JS-бандл (tsup, iife, **минифицированный** — включено перф-аудитом
  01.08.2026, находка 6: content.js грузится на каждой странице сайта, и
  ~449 КБ неминифицированного JS парсились до возврата управления; обфускации
  нет, это допустимо и для CWS, и для подписи AMO) на оба браузера; различия
  только в манифесте (`src/manifest/manifest.base.json` + overlay
  chrome/firefox, сборка `scripts/assemble.mjs`).
- Подними версию в `package.json` и `src/manifest/manifest.base.json`.
  Синхронизируй `version` и `packages[""].version` в `package-lock.json`.
  `scripts/release-assets.mjs` отклоняет расхождение верхнего `version`.
- Минимальные версии: Chrome 116, Firefox 140 (встроенное согласие на
  передачу данных), Firefox Android 153 (диалог выбора файла).

## Подготовка порученного релиза

`npm run build` и `release:assets` очищают `dist`. До сборки сохрани нужные
предыдущие артефакты и их штамп вне `dist`. Выполни [ревью и проверки](../../AGENTS.md)
до коммита. После повышения версии, коммита и push готовь артефакты один раз
из чистого дерева нужного коммита без ключей:

```bash
npm run release:assets
npm run amo:check
```

Скрипт проверяет типы кода и тестов, офлайн-набор, сборку, Firefox lint,
создаёт два ZIP и `dist/polemica-source.zip`, сохраняет хеши в `dist/.gate-stamp.json`.
Сеть `test:contract` — отдельная проверка. Для AMO проверь исходники: распакуй
их в пустой каталог, следуй `BUILD.md`, сравни `dist/firefox` с исходной
сборкой. Публикация AMO — отдельное действие, см. ниже.

Перед публикацией GitHub выполни `npm run release:check`. Только после
успеха — `gh release create vX.Y.Z <три файла> --title … -F -` с описанием
на русском. `gh` создаёт тег; проверь соответствие целевого коммита сборке.
Файлы: `dist/polemica-chrome.zip`, `dist/polemica-firefox.zip`,
`dist/polemica-notes-firefox-X.Y.Z.xpi`.

## 2б. Идентичность расширения и перенос данных

Разные причины в двух браузерах — обе про идентичность расширения:

- **Chrome/Chromium**: у распакованного расширения ID = хеш пути к папке.
  Распаковал новый релиз в другую папку (`polemica-chrome (2)`) — это для
  Chrome другое расширение с пустым storage. Лечится либо распаковкой
  строго поверх той же папки, либо полем `key` в манифесте (фиксирует ID
  независимо от пути). Добавление `key` сменит ID у тех, кто уже
  пользуется, и разово обнулит их данные — только с явного согласия
  владельца и с предупреждением в release notes.
- **Firefox**: временное дополнение (`about:debugging`) выгружается при
  закрытии браузера, и Firefox **удаляет его storage**. Лечится только
  постоянной установкой — подписью XPI через AMO. Для отладки помогает
  `about:config` → `keepStorageOnUninstall` и `keepUuidOnUninstall` = true.

### Chrome Web Store (опубликовано 29.07.2026)

Только по явной команде владельца на Chrome Web Store, без фоновых повторов.
Используй готовый ZIP и штамп на том же коммите. `npm run publish:chrome`
проверяет версию, HEAD и хеш Chrome ZIP перед отправкой. Не пересобирай
подписанный релиз для этой операции.

Если ZIP и штамп утеряны, для восстановления только Chrome в изолированной
копии нужного тега используй `release:assets` без ключей AMO. Для старых версий
до 10.14.1 добавь `-- --skip-sign` (код 1 из-за отсутствия XPI). Отдельно проверь
`node scripts/verify-dist.mjs chrome-zip` на этом коммите и сверь содержимое
с выпущенной сборкой. Отдельное разрешение на публикацию остаётся обязательным.

```bash
source ~/.config/polemica-notes/cws.env
npm run publish:chrome
```

- Ключи `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` и
  `CWS_EXTENSION_ID` берутся из `cws.env` вне репозитория (права 600).
  `npm run chrome:auth` запускает только владелец в своём терминале
  (loopback `127.0.0.1:8976`): команда печатает секрет и refresh-токен.
  Агент не запускает её и не запрашивает вывод в чате.
- Ссылка (unlisted, в каталоге и поиске не появляется):
  <https://chromewebstore.google.com/detail/haacghfiifkhblmebkmdiifenndpofdo>
- ID расширения в сторе: `haacghfiifkhblmebkmdiifenndpofdo`. Это другой ID,
  чем у распакованной сборки (там он считается от пути папки) ⇒ при переходе
  пользователя данные не мигрируют: только экспорт/импорт бэкапа.

- Ошибка «version already exists» приходит не в HTTP-коде, а в поле
  `uploadState: FAILURE` — скрипт это проверяет.
- Лимит `description` в манифесте — 132 символа, проверяется в
  `scripts/release-assets.mjs`.

### Firefox Add-ons (AMO, listed с 10.14.1)

- Ключи (`WEB_EXT_API_KEY` / `WEB_EXT_API_SECRET`) берутся только из
  `~/.config/polemica-notes/amo.env` (права 600), вне репозитория и аргументов
  команд. `.gitignore` закрывает
  `.env*`, `*.pem`, `amo.env` на случай копии рядом с кодом.
- До 10.14.0 использовался `unlisted`. Подавай новую версию в существующую
  запись AMO №3045362. Не подписывай её отдельно как `unlisted`.
- `listed` может сразу опубликовать версию. Получи подтверждение владельца.
  Проверь актуальность `docs/amo/listing.json`, особенно описания обновления,
  минимальных версий и закрытых примечаний. Не добавляй логины и пароли.
  Для первой карточки используй `src/static/icon128.png` и три PNG из
  `docs/amo/screenshots/` по порядку. Это исходные материалы Chrome Web Store.
  `requires_payment` относится к подписке Pro сайта для поимённого списка очереди.
- Через Developer Hub: загрузить `dist/polemica-firefox.zip` для Firefox
  и Android, приложить `dist/polemica-source.zip` как исходники, заполнить
  карточку и примечания из JSON. Альтернатива через API для версии и текста
  (иконку и скриншоты загрузить отдельно, проверить после подачи):

  ```bash
  source ~/.config/polemica-notes/amo.env
  npm run amo:check && npx web-ext sign -s dist/firefox -a dist/signed \
    --channel listed --amo-metadata docs/amo/listing.json \
    --upload-source-code dist/polemica-source.zip --approval-timeout 0
  ```

- Если отправка прервалась, проверь в Developer Hub наличие версии и
  исходников: `web-ext` передаёт их отдельным запросом. При необходимости
  добавь исходники к существующей версии. Не повторяй отправку вслепую.
- После одобрения `npm run amo:collect` получает опубликованный XPI из
  публичного API без ключей и проверяет версию, ID, хеш AMO, состав и
  содержимое против локального Firefox ZIP. До этого `release:check`
  не пропустит публикацию GitHub. Исходники для AMO не добавляй к трём
  файлам релиза GitHub.
- AMO подписывает версию один раз. Для перевыпуска нужна новая версия.
  Потерянный XPI запрашивай через API версий AMO (`filter=all_with_unlisted`).
- ID `polemica-notes@polemicagame` уже в `manifest.firefox.json` — он и
  закрепляется за аккаунтом на AMO.
- У пользователей временной установки данные на подписанную версию не
  переедут: сначала экспорт бэкапа (8.1.56), потом импорт.

Экспорт/импорт бэкапа в попапе (вкладка «Ещё») должен включать не только заметки.
