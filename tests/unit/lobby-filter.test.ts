// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { attachLobbyFilter } from "@content/page/lobby-filter-page";
import { cleanRecent } from "@core/lobby-history";

vi.mock("@core/env", () => ({ browser: {} }));

test("недавние: четыре разных ника, без дублей регистра и испорченных значений", () => {
  expect(cleanRecent([" Клюква ", "клюква", null, "x".repeat(65), "Pshka", "Ray", "4", "5"]))
    .toEqual(["Клюква", "Pshka", "Ray", "4"]);
});

test("штатный список фильтруется перед пагинацией и остаётся живым до отключения", () => {
  const games = Array.from({ length: 14 }, (_, i) => ({
    id: i, players: [{ username: i >= 10 ? "Клюква" : "Pshka", quit: i === 12 }],
  }));
  let nameFilter = -1;
  const original = () => games.filter(g => g.id !== nameFilter);
  const filtered = { getter: original, dirty: false };
  const stop = vi.fn();
  let tick = () => {};
  const vm = {
    $options: { name: "LobbyList" },
    _computedWatchers: { filteredLobbyList: filtered, pagedLobbyList: {}, totalPages: {} },
    page: 2, tab: "lobby",
    get totalPages(): number { return Math.ceil(filtered.getter.call(this).length / 10); },
    checkLobbyVisibility: (g: { id: number }) => g.id !== 13,
    $watch(read: "lobbyList" | (() => boolean), notify: (value: boolean) => void) {
      if (read === "lobbyList") return stop;
      let previous = read();
      tick = () => {
        const value = read();
        if (value !== previous) {
          previous = value;
          notify(value);
        }
      };
      return stop;
    },
    $forceUpdate: vi.fn(),
  };
  document.body.innerHTML = '<div id="app"><form><input></form></div>';
  Object.assign(document.getElementById("app")!, { __vue__: vm });
  const form = document.querySelector("form")!;
  const input = form.querySelector("input")!;
  attachLobbyFilter(form);
  const query = (value: string) => {
    input.value = value;
    return !form.dispatchEvent(new Event("pn-lobby-filter", { cancelable: true }));
  };
  expect(query("клЮ")).toBe(true);
  expect(vm.page).toBe(1);
  expect(filtered.getter.call(vm).map(g => g.id)).toEqual([10, 11, 12]);
  nameFilter = 10;
  expect(filtered.getter.call(vm).map(g => g.id)).toEqual([11, 12]);
  games[11].players[0].quit = true;
  expect(filtered.getter.call(vm).map(g => g.id)).toEqual([11, 12]);
  games[11].players.splice(0);
  games[12].players.splice(0);
  expect(filtered.getter.call(vm)).toEqual([]);
  tick();
  games.forEach(g => { g.players = [{ username: "Игрок", quit: false }]; });
  query("Игрок");
  vm.page = 2;
  tick();
  games.splice(9);
  tick();
  expect(vm.page).toBe(1);
  games.push(...Array.from({ length: 5 }, (_, i) => ({
    id: 20 + i, players: [{ username: "Игрок", quit: false }],
  })));
  expect(query("")).toBe(true);
  expect(filtered.getter).toBe(original);
  expect(vm.page).toBe(2);
  query("Pshka");
  form.dispatchEvent(new Event("pn-lobby-release"));
  expect(filtered.getter).toBe(original);
  expect(query("x")).toBe(false);
  expect(stop).toHaveBeenCalledTimes(4);
});
