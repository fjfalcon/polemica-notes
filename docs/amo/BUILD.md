# Polemica Notes — Firefox review

Use the root of the extracted source archive. Tested with Node.js 26.15.1 and npm 11.21.3 on macOS. No API keys, signing step or developer account are needed.

```sh
npm ci --no-audit --no-fund
npm run build:firefox
```

Compare `dist/firefox/` with the uploaded extension. The TypeScript entry points in `tsup.config.ts` are bundled and minified as IIFEs. `scripts/assemble.mjs` merges the base and Firefox manifests and copies static assets. Signing adds `META-INF` and may reformat `manifest.json`. Dependencies come from the npm lockfile. Only the files needed for this build and the review exercises are included.

## Functional checks

1. In Firefox, allow access to polemicagame.com. Open https://polemicagame.com/match/673463 while signed out. Look for the injected **Вид разбора** (review mode) selector above the match statistics and profile links on players' names in the classic view. Public profiles and https://polemicagame.com/ratings are also available without signing in.
2. Open the extension popup. **Ещё** → **Бэкап настроек и заметок** → **Экспорт** exports a local JSON backup. **Импорт** opens a file picker. Use a fresh Firefox profile and sample data only.
3. Live rooms require a third-party Polemica account. The site's terms (§2.1.4, https://polemicagame.com/doc/tos.pdf) prohibit sharing accounts and creating multiple accounts. We cannot supply a shared login. To inspect the player controls without joining a live game, run:

```sh
npm run review:room
```

Open the printed loopback URL in Firefox. The demo loads the actual built `content.js` and `notes.css` with a synthetic player tile, in-memory extension API stubs and mocked game data. Click the note icon, type sample text, save with **Сохранить и закрыть**, and reopen. In touch mode use **⋯** → **Заметка**. The fixture blocks network connections and does not simulate a real game server, OBS, Twitch or browser permission prompts. Reload clears the note. Stop with Ctrl+C.

For automated offline checks of the tile controls, note storage and mobile popup run `npm test` in this archive. The demo, tests and build files are excluded from the extension.
