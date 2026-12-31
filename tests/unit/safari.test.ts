// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";

const api = vi.hoisted(() => {
  const area = {
    get: async (defaults: unknown) => typeof defaults === "object" && defaults ? defaults : {},
    set: async () => {}, remove: async () => {},
  };
  const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  return {
    runtime: {
      id: "test", getURL: vi.fn((p: string) => `safari-web-extension://test/${p}`),
      getManifest: vi.fn(() => ({ version: "1.0" })),
      sendMessage: async () => undefined, onMessage: event(),
    },
    storage: { local: area, sync: area, onChanged: event() },
    tabs: { query: async () => [], sendMessage: async () => undefined },
  };
});
vi.mock("webextension-polyfill", () => ({ default: api }));
vi.mock("@core/dom", () => ({ onDomChange: vi.fn(() => () => {}) }));

import { isSafariExtension, isStoreInstall } from "@core/env";
import { DEFAULT_SETTINGS } from "@core/settings";
import { onDomChange } from "@core/dom";
import { queueGuardFeature, syncQueueGuardRoute } from "@content/features/queue-guard";

test.each([
  ["safari-web-extension", false, true, true],
  ["moz-extension", false, false, false],
  ["chrome-extension", false, false, false],
  ["chrome-extension", true, false, true],
] as const)("%s, update_url=%s: обновления и предупреждение очереди", (scheme, store, safari, managed) => {
  api.runtime.getURL.mockReturnValue(`${scheme}://test/`);
  api.runtime.getManifest.mockReturnValue({ version: "1.0", ...(store && { update_url: "https://example.org" }) });
  try {
    expect(isSafariExtension()).toBe(safari);
    expect(isStoreInstall()).toBe(managed);
    queueGuardFeature.enable({ settings: DEFAULT_SETTINGS });
    syncQueueGuardRoute(true);
    expect(onDomChange).toHaveBeenCalledTimes(safari ? 0 : 1);
    expect(api.runtime.onMessage.addListener).toHaveBeenCalledTimes(safari ? 0 : 1);
  } finally {
    queueGuardFeature.disable();
    syncQueueGuardRoute(false);
    api.runtime.getURL.mockReset();
    api.runtime.getManifest.mockReset();
  }
});

test("Safari: попап скрывает недоступные действия, оставляет экспорт и импорт", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const html = readFileSync("src/static/popup.html", "utf8");
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  await import("@popup/index");
  document.dispatchEvent(new Event("DOMContentLoaded"));
  const row = (id: string) => document.getElementById(id)!.closest<HTMLElement>(".row")!;
  expect(document.body.classList.contains("safari")).toBe(true);
  for (const id of ["queue_background_warning_enabled", "update_check_enabled", "check_update_now", "tile_buttons_collapsed"]) {
    expect(row(id).style.display).toBe("none");
    expect(row(id).dataset.search).toBe("off");
  }
  expect(document.getElementById("popup_version")!.hasAttribute("href")).toBe(false);
  expect(document.getElementById("store_update_note")!.textContent).toContain("App Store");
  for (const id of ["export_notes", "import_notes"]) expect(row(id).style.display).not.toBe("none");
  vi.unstubAllGlobals();
});
