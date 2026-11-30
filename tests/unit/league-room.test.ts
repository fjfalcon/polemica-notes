// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isLeagueRoom, watchLeagueRoom } from "@content/league-room";
import { fetchActiveGames } from "@core/polemica-api";

let change: () => void;
vi.mock("@core/dom", () => ({
  onDomChangeImmediate(fn: (m: Partial<MutationRecord>[]) => void) {
    change = () => fn([{ type: "childList", target: document.querySelector(".game-id") ?? document.body }]);
    return () => {};
  },
}));
vi.mock("@core/polemica-api", () => ({ ACTIVE_GAMES_TTL_MS: 15_000, fetchActiveGames: vi.fn() }));
let off: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  history.replaceState(null, "", "/game");
  document.body.innerHTML = `<div class="game-info-block"><span class="game-id">#77</span></div>`;
});
afterEach(() => { off(); vi.useRealTimers(); });

test("массив вместо номера не разрешает статистику", async () => {
  vi.mocked(fetchActiveGames).mockResolvedValueOnce([{ gameId: [77], gameMode: "league" }]);
  off = watchLeagueRoom(() => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(isLeagueRoom()).toBe(false);
});

test("возврат до отрисовки следующего стола повторно подтверждает прежнюю Лигу", async () => {
  history.replaceState(null, "", "/game?game_id=77");
  vi.mocked(fetchActiveGames).mockResolvedValue([{ gameId: 77, gameMode: "league" }]);
  off = watchLeagueRoom(() => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(isLeagueRoom()).toBe(true);
  off();
  expect(isLeagueRoom()).toBe(false);
  off = watchLeagueRoom(() => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(isLeagueRoom()).toBe(true);
  history.replaceState(null, "", "/game?game_id=78");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(isLeagueRoom()).toBe(false);
  history.replaceState(null, "", "/game?game_id=77");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(isLeagueRoom()).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(isLeagueRoom()).toBe(true);
});

test("новый URL приглашения без мутаций — убрать окна до кадра, дождаться новой шапки", async () => {
  vi.mocked(fetchActiveGames).mockResolvedValue([{ gameId: 77, gameMode: "league" }]);
  const observed: boolean[] = [];
  off = watchLeagueRoom(() => observed.push(isLeagueRoom()));
  await vi.advanceTimersByTimeAsync(0);
  history.replaceState(null, "", "/game?key=another");
  expect(isLeagueRoom()).toBe(false);
  await vi.advanceTimersByTimeAsync(20);
  expect(observed).toEqual([true, false]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(isLeagueRoom()).toBe(false);
});

test("только точное подтверждение текущего номера; турнир и отсутствие в списке скрывают статистику", async () => {
  const games = [{ gameId: 77, gameMode: "tournament" }, { gameId: 78, gameMode: "league" }];
  vi.mocked(fetchActiveGames).mockResolvedValue(games);
  off = watchLeagueRoom(() => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(isLeagueRoom()).toBe(false);
  document.querySelector(".game-id")!.textContent = "#78";
  change();
  expect(isLeagueRoom()).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(isLeagueRoom()).toBe(true);
  document.querySelector(".game-id")!.textContent = "#79";
  change();
  expect(isLeagueRoom()).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(isLeagueRoom()).toBe(false);
});

test("поздняя Лига от прежней комнаты не открывает новую; сбой можно повторить", async () => {
  let resolve!: (games: unknown[]) => void;
  vi.mocked(fetchActiveGames).mockImplementationOnce(() => new Promise(r => { resolve = r; }))
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValue([{ gameId: 79, gameMode: "league" }]);
  off = watchLeagueRoom(() => {});
  document.querySelector(".game-id")!.textContent = "#79";
  change();
  resolve([{ gameId: 77, gameMode: "league" }]);
  await vi.advanceTimersByTimeAsync(0);
  expect(isLeagueRoom()).toBe(false);
  await vi.advanceTimersByTimeAsync(16_000);
  expect(isLeagueRoom()).toBe(true);
  history.replaceState(null, "", "/game?game_id=77");
  expect(isLeagueRoom()).toBe(false); // URL ещё не совпадает с номером стола
});
