// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

const api = vi.hoisted(() => {
  const area = {
    get: async (defaults: unknown) => defaults && typeof defaults === "object" ? defaults : {},
    set: async () => {}, remove: async () => {},
  };
  const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  return {
    runtime: {
      id: "test", getURL: (p: string) => `moz-extension://test/${p}`,
      getManifest: () => ({ version: "1.0" }),
      getPlatformInfo: async () => ({ os: "android" }),
      sendMessage: async () => undefined, onMessage: event(),
    },
    storage: { local: area, sync: area, onChanged: event() },
    tabs: { query: async () => [], sendMessage: async () => undefined },
  };
});
vi.mock("webextension-polyfill", () => ({ default: api }));

test.each(["android", "linux"])("Firefox %s: инструкция для первого запуска", async os => {
  const doc = new DOMParser().parseFromString(readFileSync("src/static/onboarding.html", "utf8"), "text/html");
  runInNewContext(readFileSync("src/static/onboarding.js", "utf8"), {
    document: doc, location: { protocol: "moz-extension:" },
    browser: { runtime: { getPlatformInfo: async () => ({ os }) } },
  });
  await Promise.resolve();
  expect(doc.getElementById("pin-step")!.hidden).toBe(os === "android");
  expect(doc.getElementById("android-step")!.hidden).toBe(os !== "android");
  expect(doc.getElementById("safari-step")!.hidden).toBe(true);
});

test("Firefox Android: сенсорный попап без автофокуса, с уведомлениями, обновлениями и бэкапом", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
  try {
    const html = readFileSync("src/static/popup.html", "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    await import("@popup/index");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await vi.waitFor(() => expect(document.body.matches(".touch.android")).toBe(true));
    expect(document.activeElement).not.toBe(document.getElementById("settings_search"));
    expect(document.getElementById("mic_pin_firefox_row")!.style.display).toBe("none");
    const row = (id: string) => document.getElementById(id)!.closest<HTMLElement>(".row")!;
    expect(row("tile_buttons_collapsed").style.display).toBe("none");
    expect(row("tile_buttons_collapsed").dataset.search).toBe("off");
    expect(row("postgame_skip_confirm_enabled").style.display).toBe("none");
    expect(row("postgame_skip_confirm_enabled").dataset.search).toBe("off");
    expect(row("postgame_requeue_enabled").textContent).toContain("подтверждаете вы");
    for (const id of ["queue_background_warning_enabled", "export_notes", "import_notes"]) {
      expect(row(id).style.display, id).not.toBe("none");
    }
    for (const id of ["update_check_enabled", "check_update_now"]) {
      expect(row(id).style.display, id).toBe("none");
      expect(row(id).dataset.search, id).toBe("off");
    }
    expect(document.getElementById("store_update_note")!.textContent).toContain("Firefox Add-ons");
    expect(document.getElementById("popup_version")!.hasAttribute("href")).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
