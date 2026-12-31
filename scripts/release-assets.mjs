#!/usr/bin/env node
/**
 * Локальная часть релиза: оба ZIP, исходники и материалы для AMO.
 * Загрузка listed публикует расширение, поэтому выполняется отдельно.
 *
 * Подпись обязательна с 8.1.56: временная установка в Firefox стирает
 * настройки и заметки при каждом закрытии браузера (см. AGENTS.md §2б).
 * Раньше этот шаг делался руками и его легко было забыть — тогда
 * пользователи Firefox получали релиз, который «слетает».
 *
 * После одобрения: npm run amo:collect, затем npm run release:check.
 */
import { execFileSync } from "node:child_process";
import { fileSha256, treeSha256 } from "./dist-digest.mjs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { cwd: root, stdio: "inherit", ...opts });
}

async function readVersion() {
  const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
  const manifest = JSON.parse(
    await fs.readFile(path.join(root, "src/manifest/manifest.base.json"), "utf8"),
  );
  // Версия живёт в двух местах без автосинки — расхождение ломает обновление
  // у пользователей (баннер сравнивает версию манифеста с тегом релиза).
  // package-lock отставал на 45 версий и никто не замечал (ревью 27.08.2026).
  try {
    const lock = JSON.parse(await fs.readFile(path.join(root, "package-lock.json"), "utf8"));
    if (lock.version !== pkg.version || lock.packages?.[""]?.version !== pkg.version) {
      throw new Error(
        `версии разошлись: package-lock.json ${lock.version} ≠ package.json ${pkg.version} (npm i)`,
      );
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("версии разошлись")) throw e;
    // lock-файла нет — не наша забота
  }
  if (pkg.version !== manifest.version) {
    throw new Error(
      `версии разошлись: package.json ${pkg.version} ≠ manifest.base.json ${manifest.version}`,
    );
  }
  // Chrome Web Store отклоняет загрузку с description длиннее 132 символов —
  // причём уже ПОСЛЕ подписи Firefox, то есть версия оказывается сожжённой
  // (AMO подписывает номер один раз). Ловим на входе.
  const MAX_DESCRIPTION = 132;
  if ((manifest.description || "").length > MAX_DESCRIPTION) {
    throw new Error(
      `description в manifest.base.json — ${manifest.description.length} символов, ` +
        `Chrome Web Store принимает не больше ${MAX_DESCRIPTION}`,
    );
  }
  return pkg.version;
}

async function zipTarget(target, outName) {
  const out = path.join(dist, outName);
  await fs.rm(out, { force: true });
  // zip пишет пути относительно cwd — поэтому пакуем изнутри папки таргета.
  run("zip", ["-qr", out, "."], { cwd: path.join(dist, target) });
  return out;
}

async function main() {
  // Штамп прошлого прогона снимается ПЕРВЫМ ДЕЛОМ — до readVersion: падение
  // на дрейфе версий/длине description тоже не должно оставлять валидный
  // штамп над старыми артефактами (ревью 26.08.2026, хвост №1 пятой волны).
  await fs.rm(path.join(dist, ".gate-stamp.json"), { force: true });

  const version = await readVersion();
  console.log(`\n▶ Сборка релиза ${version}\n`);

  // Полный ОФЛАЙН-гейт (26.08.2026, ревью доказуемости контура): релизные
  // артефакты НЕ собираются, пока красное хоть что-то из: production
  // typecheck, typecheck тестов, вся офлайн-сюита (unit + invariants).
  // test:contract НЕ здесь осознанно: он ходит в живой сайт, и релиз не
  // должен блокироваться чужим даунтаймом — контракт гоняется по требованию.
  // Дисциплина «гоняю руками» больше не единственная преграда.
  run("npm", ["run", "typecheck"]);
  run("npx", ["tsc", "-p", "tests/tsconfig.json", "--noEmit"]);
  run("npm", ["test"]);
  run("npm", ["run", "build"]);
  // web-ext lint — после сборки, ТОЛЬКО firefox-таргет: web-ext — линтер
  // Firefox, и на хромовом манифесте он всегда «падал» на service_worker
  // (гейт поймал это в первый же прогон 26.08.2026 — прежняя ручная
  // проверка прятала exit-код за пайпом в tail). Chrome-манифест валидирует
  // сам CWS при загрузке. Warnings не блокируют (32 известных про
  // innerHTML), errors — блокируют.
  run("npm", ["run", "lint:ext:firefox"]);

  // Мягкий след adversarial-контура: леджер волн должен упоминать текущую
  // версию. Предупреждение, НЕ блок — механический запрет превратил бы
  // дисциплину в церемонию (решение 26.08.2026).
  try {
    const ledger = await fs.readFile(path.join(root, "docs/review-ledger.md"), "utf8");
    // Строка ТАБЛИЦЫ, не подстрока: упоминание версии в комментарии или
    // чужой ячейке следом не считается (ревью 26.08.2026).
    if (!new RegExp(`^\\| ${version.replaceAll(".", "\\.")} `, "m").test(ledger)) {
      console.warn(
        `\n⚠ docs/review-ledger.md не упоминает ${version} — adversarial-волна по этому релизу не записана (или не проводилась).\n`,
      );
    }
  } catch {
    console.warn("\n⚠ docs/review-ledger.md отсутствует — леджер волн не ведётся.\n");
  }

  await zipTarget("chrome", "polemica-chrome.zip");
  await zipTarget("firefox", "polemica-firefox.zip");
  // Только отслеживаемые исходники расширения и явный список файлов
  // сборки/демо. Не передаём историю сайта, данные матчей или секреты.
  const source = path.join(dist, "polemica-source.zip");
  const src = execFileSync("git", ["ls-files", "-z", "--", "src"], { cwd: root, encoding: "utf8" })
    .split("\0").filter(Boolean);
  const files = [
    ...src, "package.json", "package-lock.json", "tsconfig.json", "tsup.config.ts", "LICENSE",
    "scripts/assemble.mjs", "scripts/smoke-direct-bundle.mjs", "scripts/review-room.mjs",
    "docs/amo/room.html", "vitest.config.ts", "tests/setup/no-network.ts",
    "tests/helpers/first-night-match.ts", "tests/unit/player-notes-wiring.test.ts",
    "tests/unit/notes-store.test.ts", "tests/unit/firefox-android.test.ts",
  ];
  for (const f of [...files, "docs/amo/BUILD.md"]) {
    if (!(await fs.lstat(path.join(root, f))).isFile()) throw new Error(`Not a regular file: ${f}`);
  }
  run("zip", ["-qX", source, ...files]);
  run("zip", ["-qXj", source, "docs/amo/BUILD.md"]);

  // Штамп gated-прогона — ПОСЛЕ упаковки и С ДАЙДЖЕСТАМИ БАЙТОВ (ревью
  // 26.08.2026, хвост №1): verify-dist пересчитывает sha256 zip'а и дерева
  // dist/firefox — частичная пересборка после гейта не подпишется.
  const gitHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim() !== "";
  await fs.writeFile(
    path.join(dist, ".gate-stamp.json"),
    JSON.stringify(
      {
        version,
        gitHead,
        dirty,
        builtAt: new Date().toISOString(),
        chromeZipSha256: fileSha256(path.join(dist, "polemica-chrome.zip")),
        firefoxZipSha256: fileSha256(path.join(dist, "polemica-firefox.zip")),
        firefoxTreeSha256: treeSha256(path.join(dist, "firefox")),
        sourceSha256: fileSha256(source),
      },
      null,
      2,
    ),
  );
  if (dirty) console.warn("\n⚠ Рабочее дерево грязное: артефакт собран с незакоммиченными правками.\n");

  console.log(`\n✓ ${version}: два ZIP и dist/polemica-source.zip. В AMO ничего не отправлено.`);
  console.log("До отправки: npm run amo:check. После одобрения: npm run amo:collect и npm run release:check.");
}

main().catch((e) => {
  console.error("\n✖ " + e.message + "\n");
  process.exit(1);
});
