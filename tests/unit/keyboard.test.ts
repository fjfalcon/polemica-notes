// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@core/log", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { formatKeyCode, isModifierCode, keyboard, producesText } from "@core/keyboard";

afterEach(() => {
  document.body.replaceChildren();
});

describe("keyboard helpers and router gates", () => {
  test("Escape в редакторе заметки не запускает действие за столом", () => {
    const vote = vi.fn();
    const off = keyboard.register("Escape", vote);
    try {
      document.body.innerHTML = '<div class="polemica-note-modal"><textarea></textarea></div>';
      const dismiss = vi.fn();
      document.addEventListener("keydown", dismiss, { once: true });
      const press = () => document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true }));
      press();
      expect(vote).not.toHaveBeenCalled();
      expect(dismiss).toHaveBeenCalledOnce();
      document.body.replaceChildren();
      press();
      expect(vote).toHaveBeenCalledOnce();
    } finally { off(); }
  });
  test.each([
    ["KeyF", true],
    ["Digit1", true],
    ["Space", true],
    ["F8", false],
    ["ArrowUp", false],
  ] as const)("producesText(%s) -> %s", (code, expected) => {
    expect(producesText(code)).toBe(expected);
  });

  test.each([
    ["ShiftLeft", true],
    ["ControlRight", true],
    ["KeyF", false],
  ] as const)("isModifierCode(%s) -> %s", (code, expected) => {
    expect(isModifierCode(code)).toBe(expected);
  });

  test.each([
    ["KeyP", "P"],
    ["Digit5", "5"],
    ["ArrowUp", "Up"],
    ["Escape", "Esc"],
  ] as const)("formatKeyCode(%s) -> %s", (code, expected) => {
    expect(formatKeyCode(code)).toBe(expected);
  });

  test("blocks text-producing hotkeys while typing and allows F-keys", () => {
    const textHandler = vi.fn();
    const fHandler = vi.fn();
    const offText = keyboard.register("KeyQ", textHandler);
    const offF = keyboard.register("F9", fHandler);
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyQ", bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { code: "F9", bubbles: true }));
    expect(textHandler).not.toHaveBeenCalled();
    expect(fHandler).toHaveBeenCalledTimes(1);
    offText();
    offF();
  });

  test("стрелка внутри select в открытом Shadow DOM не уходит глобальному хоткею", () => {
    const handler = vi.fn();
    const off = keyboard.register("ArrowDown", handler, { preventDefault: true });
    try {
      const host = document.createElement("div");
      const select = document.createElement("select");
      document.body.append(host);
      host.attachShadow({ mode: "open" }).append(select);
      select.focus();
      expect(document.activeElement).toBe(host);
      const key = () => new KeyboardEvent("keydown", { code: "ArrowDown", bubbles: true, composed: true, cancelable: true });
      const atSelect = key();
      select.dispatchEvent(atSelect);
      expect(handler).not.toHaveBeenCalled();
      expect(atSelect.defaultPrevented).toBe(false);
      select.blur();
      window.dispatchEvent(key());
      expect(handler).toHaveBeenCalledOnce();
    } finally {
      off();
    }
  });

  test.each([
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { repeat: true },
  ])("blocks modifiers/repeat: $ctrlKey$metaKey$altKey$repeat", (init) => {
    const handler = vi.fn();
    const off = keyboard.register("KeyZ", handler);
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyZ", bubbles: true, ...init }));
    expect(handler).not.toHaveBeenCalled();
    off();
  });
});

describe("клавиша-«зажатие» (подсмотреть роли)", () => {
  /** Нажатие/отпускание физической клавиши, как их шлёт браузер. */
  const down = (code: string, init: KeyboardEventInit = {}) =>
    window.dispatchEvent(new KeyboardEvent("keydown", { code, bubbles: true, ...init }));
  const up = (code: string) =>
    window.dispatchEvent(new KeyboardEvent("keyup", { code, bubbles: true }));

  test("держим — включено, отпустили — выключено", () => {
    const on = vi.fn();
    const off = vi.fn();
    const unsub = keyboard.registerHold("KeyV", on, off);
    down("KeyV");
    expect(on).toHaveBeenCalledTimes(1);
    up("KeyV");
    expect(off).toHaveBeenCalledTimes(1);
    unsub();
  });

  test("автоповтор не множит включения, а отпускание — одно", () => {
    const on = vi.fn();
    const off = vi.fn();
    const unsub = keyboard.registerHold("KeyV", on, off);
    down("KeyV");
    down("KeyV", { repeat: true });
    down("KeyV");
    expect(on).toHaveBeenCalledTimes(1);
    up("KeyV");
    up("KeyV");
    expect(off).toHaveBeenCalledTimes(1);
    unsub();
  });

  test("потеря фокуса гасит режим: иначе роль уедет в эфир", () => {
    // Alt-tab съедает keyup — без этой страховки роли остались бы на экране,
    // то есть случилось бы ровно то, от чего скрытие и защищает.
    const on = vi.fn();
    const off = vi.fn();
    const unsub = keyboard.registerHold("KeyV", on, off);
    down("KeyV");
    window.dispatchEvent(new Event("blur"));
    expect(off).toHaveBeenCalledTimes(1);
    // Повторный blur ничего не «отпускает» второй раз.
    window.dispatchEvent(new Event("blur"));
    expect(off).toHaveBeenCalledTimes(1);
    unsub();
  });

  test("отписка отпускает зажатое: выключили фичу — роли скрылись", () => {
    const on = vi.fn();
    const off = vi.fn();
    const unsub = keyboard.registerHold("KeyV", on, off);
    down("KeyV");
    unsub();
    expect(off).toHaveBeenCalledTimes(1);
    // После отписки клавиша больше не наша.
    down("KeyV");
    expect(on).toHaveBeenCalledTimes(1);
  });

  test("клавиша-«зажатие» не доходит до сайта — ни нажатие, ни повтор, ни отпускание", () => {
    // 21.10.2026: hotkeys-js сайта видел V зажатой, и наш синтетический D
    // становился для него «V+D» — возврат скрытия после «подсмотреть»
    // молчал; плюс сайтовый `v` переключал камеру игрока.
    const site = vi.fn();
    document.addEventListener("keydown", site);
    document.addEventListener("keyup", site);
    const unsub = keyboard.registerHold("KeyV", vi.fn(), vi.fn());
    const send = (type: string, init: KeyboardEventInit = {}) =>
      document.dispatchEvent(new KeyboardEvent(type, { code: "KeyV", bubbles: true, ...init }));
    send("keydown");
    send("keydown", { repeat: true });
    send("keyup");
    expect(site, "сайт не видел ни одного события V").not.toHaveBeenCalled();
    // Обычный хоткей (не «зажатие», не D сайта) сайту по-прежнему отдаётся.
    const offF = keyboard.register("KeyF", vi.fn());
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyF", bubbles: true }));
    expect(site).toHaveBeenCalledTimes(1);
    offF();
    unsub();
    document.removeEventListener("keydown", site);
    document.removeEventListener("keyup", site);
  });

  test("«зажатие», которому нечего делать (down → false), целиком отдаётся сайту", () => {
    // Лобби: подсматривать нечего — сайтовый `v` (тумблер камеры) работает.
    const site = vi.fn();
    document.addEventListener("keydown", site);
    document.addEventListener("keyup", site);
    const off = vi.fn();
    const unsub = keyboard.registerHold("KeyV", () => false, off);
    const send = (type: string, init: KeyboardEventInit = {}) =>
      document.dispatchEvent(new KeyboardEvent(type, { code: "KeyV", bubbles: true, ...init }));
    send("keydown");
    send("keydown", { repeat: true });
    send("keyup");
    expect(site).toHaveBeenCalledTimes(3);
    unsub();
    document.removeEventListener("keydown", site);
    document.removeEventListener("keyup", site);
  });

  test("автоповтор хоткея со swallowRepeat сайту не отдаётся; наблюдатель видит только то, что хоткей не забрал", () => {
    // Зажатый D: hotkeys-js сайта переключал флаг ролей на каждом повторе.
    const site = vi.fn();
    document.addEventListener("keydown", site);
    const handler = vi.fn();
    const watcher = vi.fn();
    const offD = keyboard.register("KeyH", handler, { swallowRepeat: true });
    const offW = keyboard.observe("KeyH", watcher);
    const send = (init: KeyboardEventInit = {}) =>
      document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyH", bubbles: true, ...init }));
    send();
    send({ repeat: true });
    send({ repeat: true });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(site, "первое нажатие — по решению обработчика, повторы — нет").toHaveBeenCalledTimes(1);
    expect(watcher, "простой D забрал хоткей — наблюдателю не положено").not.toHaveBeenCalled();
    send({ ctrlKey: true });
    send({ metaKey: true, repeat: true });
    expect(watcher, "Ctrl/Cmd+D — наблюдателю, включая повтор").toHaveBeenCalledTimes(2);
    expect(handler, "сочетание не зовёт обычный обработчик").toHaveBeenCalledTimes(1);
    offD();
    // Без привязки (клавиша скрытия переназначена) — простой D тоже наблюдателю.
    send();
    expect(watcher).toHaveBeenCalledTimes(3);
    offW();
    document.removeEventListener("keydown", site);
  });

  test("Ctrl/Alt-повтор включившегося «зажатия» сайту не отдаётся (внешний аудит №2, B02)", () => {
    // Повтор удерживаемой V с Ctrl/Alt доходил до сайта — hotkeys-js считал
    // V зажатой навсегда.
    const site = vi.fn();
    document.addEventListener("keydown", site);
    const unsub = keyboard.registerHold("KeyV", () => true, vi.fn());
    const send = (init: KeyboardEventInit = {}) =>
      document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV", bubbles: true, ...init }));
    send();
    send({ ctrlKey: true, repeat: true });
    send({ altKey: true, repeat: true });
    expect(site).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyV", bubbles: true }));
    unsub();
    document.removeEventListener("keydown", site);
  });

  test("любая наша привязка на D забирает клавишу у сайта (внешний аудит №2, B03)", () => {
    // Сброс подмены или выкрик на D переключали флаг ролей сайта.
    const site = vi.fn();
    document.addEventListener("keydown", site);
    document.addEventListener("keyup", site);
    const off = keyboard.register("KeyD", vi.fn());
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyD", bubbles: true }));
    expect(site).not.toHaveBeenCalled();
    off();
    document.removeEventListener("keydown", site);
    document.removeEventListener("keyup", site);
  });

  test("Enter и другие клавиши правки текста в поле ввода хоткеем не срабатывают (аудит №2, B04)", () => {
    const handler = vi.fn();
    const off = keyboard.register("Enter", handler);
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    ta.dispatchEvent(new KeyboardEvent("keydown", { code: "Enter", bubbles: true }));
    expect(handler).not.toHaveBeenCalled();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "Enter", bubbles: true }));
    expect(handler, "вне поля ввода — работает").toHaveBeenCalledTimes(1);
    ta.remove();
    off();
  });

  test("в поле ввода клавиша не срабатывает (KeyV — это «м» в русской раскладке)", () => {
    const on = vi.fn();
    const off = vi.fn();
    const unsub = keyboard.registerHold("KeyV", on, off);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV", bubbles: true }));
    expect(on).not.toHaveBeenCalled();
    unsub();
  });
});
