import { defineConfig } from "tsup";

/**
 * Один JS-бандл, общий для обоих браузеров.
 * Различия Chrome/Firefox решаются на уровне манифеста (см. scripts/assemble.mjs)
 * и webextension-polyfill (chrome.* -> browser.* в рантайме).
 *
 * Формат iife: content/background/popup в MV3 грузятся как классические скрипты,
 * поэтому никаких import-ов в рантайме — всё инлайнится в один файл на entry.
 */
export default defineConfig({
  entry: {
    background: "src/background/index.ts",
    content: "src/content/index.ts",
    popup: "src/popup/index.ts",
    // Страница «Моя картинка»: выбор файла — в отдельной вкладке (Firefox
    // закрывает попап при открытии окна выбора файла).
    avatar: "src/avatar/index.ts",
    // PAGE-скрипт диагностики подключения (MAIN world, инжект тегом).
    // Самодостаточен: без импортов core/* (см. шапку файла).
    "conn-diag-page": "src/content/page/conn-diag-page.ts",
    // Зонд комнаты: PAGE-скрипт (мир страницы) и его ранний инжектор
    // (content-скрипт на document_start — сокет комнаты создаётся раньше,
    // чем грузится основной content.js).
    "room-probe-page": "src/content/page/room-probe-page.ts",
    // Зонд медиа-комнаты: «F5 только для видео», ставится лениво по клику.
    "media-probe-page": "src/content/page/media-probe-page.ts",
    "direct-requeue-page": "src/content/page/direct-requeue-page.ts",
    // Громкость игроков: вызывает метод плитки сайта updateVolumeIcon, лениво.
    "player-volume-page": "src/content/page/player-volume-page.ts",
    "search-counts-page": "src/content/page/search-counts-page.ts",
    "lobby-filter-page": "src/content/page/lobby-filter-page.ts",
    "profile-games-page": "src/content/page/profile-games-page.ts",
    "room-probe-inject": "src/content/page/room-probe-inject.ts",
    // «Брать только выбранный микрофон»: обёртка getUserMedia в мире страницы
    // и её ранний инжектор (content.js на document_end к первому запросу
    // микрофона может не успеть).
    "mic-pin-page": "src/content/page/mic-pin-page.ts",
    "mic-pin-inject": "src/content/page/mic-pin-inject.ts",
    // Ранний флаг «Скрыть рейтинг» (content-скрипт на document_start): бандл
    // сайта рисует MMR раньше, чем грузится content.js.
    "rating-flag-early": "src/content/page/rating-flag-early.ts",
  },
  outDir: ".dist-js",
  format: ["iife"],
  target: "es2022",
  platform: "browser",
  splitting: false,
  treeshake: true,
  sourcemap: false,
  // Минификация включена по аудиту 01.08.2026 (находка 6): content.js грузится
  // на каждой странице сайта в document_end, и ~449 KiB неминифицированного JS
  // парсились до возврата управления странице. Обфускации нет — это допустимо
  // и для CWS, и для подписи AMO.
  minify: true,
  clean: true,
  // esbuild iife: одна самодостаточная функция на каждый entry
  outExtension() {
    return { js: ".js" };
  },
});
