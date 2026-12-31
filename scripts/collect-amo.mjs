// Fetch the public AMO file once. Never submit a new version or use signing credentials here.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const stampFile = "dist/.gate-stamp.json";
const stamp = JSON.parse(readFileSync(stampFile, "utf8"));
const id = "polemica-notes@polemicagame";
const version = stamp.version;
const api = `https://addons.mozilla.org/api/v5/addons/addon/${id}/versions/${version}/`;
const response = await fetch(api, { redirect: "error", signal: AbortSignal.timeout(30000) });
if (!response.ok) throw new Error(`AMO: ${response.status}. Проверь статус ${version}, не отправляй версию повторно.`);
const meta = await response.json();
if (meta.version !== version || meta.channel !== "listed" || meta.file?.status !== "public" ||
    new URL(meta.file.url).origin !== "https://addons.mozilla.org") {
  throw new Error("AMO: опубликованная версия не найдена");
}
const download = await fetch(meta.file.url, { signal: AbortSignal.timeout(60000) });
if (!download.ok) throw new Error(`XPI: ${download.status}`);
const bytes = Buffer.from(await download.arrayBuffer());
const hash = createHash("sha256").update(bytes).digest("hex");
if (`sha256:${hash}` !== meta.file.hash) throw new Error("Хэш XPI отличается от AMO");

const out = `dist/polemica-notes-firefox-${version}.xpi`;
const tmp = `${out}.part`;
writeFileSync(tmp, bytes, { flag: "wx" });
try {
  const list = archive => execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).trim().split("\n");
  const read = (archive, name) => execFileSync("unzip", ["-p", archive, name], { maxBuffer: 8 * 1024 * 1024 });
  const zip = "dist/polemica-firefox.zip";
  const files = list(zip).sort();
  const signed = list(tmp);
  if (!signed.includes("META-INF/mozilla.rsa") ||
      !isDeepStrictEqual(files, signed.filter(n => !n.startsWith("META-INF/")).sort())) {
    throw new Error("Состав XPI не соответствует сборке");
  }
  for (const name of files) {
    const a = read(zip, name);
    const b = read(tmp, name);
    if (name === "manifest.json") {
      const manifest = JSON.parse(b);
      if (manifest.version !== version || manifest.browser_specific_settings.gecko.id !== id ||
          !isDeepStrictEqual(JSON.parse(a), manifest)) throw new Error("Манифест XPI не соответствует сборке");
    } else if (!a.equals(b)) throw new Error(`XPI: отличается ${name}`);
  }
  execFileSync(process.execPath, ["scripts/verify-dist.mjs", "amo"]);
  renameSync(tmp, out);
  writeFileSync(stampFile, JSON.stringify({ ...stamp, xpiSha256: hash }, null, 2));
  console.log(`✓ ${out} соответствует AMO и локальной сборке`);
} finally {
  const { rmSync } = await import("node:fs");
  rmSync(tmp, { force: true });
}
