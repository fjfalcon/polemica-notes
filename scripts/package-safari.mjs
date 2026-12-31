// Вход для Safari Web Extension Packager: ZIP с manifest.json в корне, без подписи.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../dist/safari/", import.meta.url));
const out = fileURLToPath(new URL("../dist/polemica-safari.zip", import.meta.url));
const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const manifest = read("../dist/safari/manifest.json");
const base = read("../src/manifest/manifest.base.json");
assert.equal(manifest.version, read("../package.json").version);
assert.deepEqual(manifest, {
  ...base,
  permissions: ["storage", "alarms"],
  browser_specific_settings: { safari: { strict_min_version: "16.4" } },
  background: { scripts: ["background.js"], persistent: false },
});

// Сверяем полный список: не пропустить ранние инжекторы и не отправить
// Apple случайные файлы из статики или предыдущей сборки.
const files = [...new Set([
  "manifest.json", ...Object.values(manifest.icons), manifest.action.default_icon,
  manifest.action.default_popup, "popup.js", "avatar.html", "avatar.js",
  "onboarding.html", "onboarding.js", ...manifest.background.scripts,
  ...manifest.content_scripts.flatMap(({ js, css }) => [...(js ?? []), ...(css ?? [])]),
  ...manifest.web_accessible_resources.flatMap(({ resources }) => resources),
])].sort();
const entries = readdirSync(cwd, { withFileTypes: true });
assert.ok(entries.every((e) => e.isFile() && /^[\w-]+\.(js|css|html|json|png)$/.test(e.name)));
assert.deepEqual(entries.map((e) => e.name).sort(), files);

const tmp = `${out}.${process.pid}.zip`;
try {
  execFileSync("zip", ["-qX", tmp, ...files], { cwd });
  execFileSync("unzip", ["-tq", tmp]);
  const list = execFileSync("unzip", ["-Z1", tmp], { encoding: "utf8" });
  assert.deepEqual(list.trim().split("\n").sort(), files);
  renameSync(tmp, out);
  console.log(`Safari ${manifest.version}: dist/polemica-safari.zip (${files.length} files, unsigned)`);
} finally {
  rmSync(tmp, { force: true });
}
