// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://polemicagame.com/game" }
import { describe, expect, test, vi } from "vitest";

vi.mock("@core/env", () => ({
  browser: {
    storage: {
      local: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
      },
    },
  },
}));

import { log } from "@core/log";

describe("метка документа в строках content (LOG-2)", () => {
  test("отказ незавершённой записи после возврата из BFCache остаётся в отчёте", async () => {
    const { browser } = await import("@core/env");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await log.syncBuffer("reset");
    let fail!: (e: Error) => void;
    vi.mocked(browser.storage.local.set)
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }))
      .mockRejectedValueOnce(new Error("quota"));
    try {
      log.info("tab", "последнее действие");
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      await Promise.resolve();
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      fail(new Error("quota"));
      log.info("tab", "новое действие");
      expect(await log.syncBuffer("flush")).toBe(false);
      expect(log.isComplete()).toBe(false);
    } finally {
      await log.syncBuffer("reset");
      error.mockRestore();
    }
  });
  test("возврат из BFCache не воскрешает очищенный журнал", async () => {
    log.info("tab", "до очистки");
    await log.flushNow();
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    // В хранилище теперь пусто, спящий документ reset не видел.
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    log.info("tab", "после очистки");
    await log.flushNow();
    expect(log.getBuffer().map(e => e.m)).toEqual(["после очистки"]);
  });
  test("контекст строки — content#<сессия>, а не просто content", () => {
    // Строки двух одновременно открытых игр иначе неразличимы в экспорте:
    // «одна вкладка владеет сценой, вторая получает отказ» выглядело кашей.
    // Проверять это можно ТОЛЬКО в окружении страницы сайта — в node-контексте
    // логгер считает себя фоном, и прежний тест проходил при любой реализации.
    log.info("test", "строка");
    const entry = log.getBuffer().at(-1)!;
    expect(entry.c).toMatch(/^content#[0-9a-z-]{1,8}$/i);
  });

  test("все строки одного документа помечены одинаково", () => {
    log.info("test", "первая");
    log.info("test", "вторая");
    const [a, b] = log.getBuffer().slice(-2);
    expect(a.c).toBe(b.c);
  });
});
