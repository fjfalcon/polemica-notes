// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { paintNickEl } from "@core/dom";
import { nickParts } from "@core/nick-emoji";
import { setNickAlias } from "@content/features/player-notes/nick-alias";

vi.mock("@core/log", () => ({ log: {} }));
vi.mock("@core/env", () => ({ browser: {} }));

const gradient = "linear-gradient(red, blue)";

test("Эмодзи в любой позиции: флаг, тон кожи, ZWJ и keycap остаются целыми", () => {
  expect(nickParts("👩🏽‍💻A🇧🇷 B#9*1️⃣🔥❤️")).toEqual(["", "👩🏽‍💻", "A", "🇧🇷", " B#9*", "1️⃣🔥❤️", ""]);
  expect(nickParts("Игрок #123*")).toEqual(["Игрок #123*"]);
  expect(nickParts("Тест™ ♥\uFE0E ☀\uFE0F 😃\uFE0E")).toEqual(["Тест™ ♥\uFE0E ", "☀️", " 😃\uFE0E"]);
  expect(nickParts("©™→ ✌🖐❤")).toEqual(["©™→ ", "✌🖐❤", ""]);
});

test("Градиент оставляет эмодзи цветным, обычный цвет и отключение возвращают исходный узел", () => {
  const el = document.createElement("span");
  const nick = "СновымЗеневалом 🖕";
  const source = document.createTextNode(nick);
  el.append(source);
  for (const color of ["white", ""]) {
    paintNickEl(el, gradient, nick);
    expect(el.querySelector<HTMLElement>(".pn-nick-emoji")?.dataset.pnPart).toBe("🖕");
    expect(el.textContent).toBe(nick);
    expect(el.style.color).toBe("transparent");
    paintNickEl(el, color);
    expect(el.childNodes).toHaveLength(1);
    expect(el.firstChild).toBe(source);
    expect(el.style.color).toBe(color);
  }
});

test("Суффикс с эмодзи обновляется при неизменном цвете и не попадает в текст сайта", () => {
  const el = document.createElement("span");
  el.textContent = "Аня";
  setNickAlias(el, "Аня <b>🌈", "Аня", "suffix");
  paintNickEl(el, gradient, "Аня");
  const parts = Array.from(el.querySelectorAll<HTMLElement>("[data-pn-part]"), n => n.dataset.pnPart);
  expect(parts).toEqual(["Аня (Аня <b>", "🌈", ")"]);
  expect(el.querySelector("b")).toBeNull();
  expect(el.textContent).toBe("Аня");
  setNickAlias(el, "", "Аня", "suffix");
  expect(el.innerHTML).toBe("Аня");
  expect(el.style.color).toBe("transparent");
});
