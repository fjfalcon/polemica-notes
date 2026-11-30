// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { matchPairVotes, pairVotesView } from "@content/pair-votes";
import { crossoverHover, CrossoverDialog } from "@content/features/player-notes/crossover-hover";
import { crossGames } from "@core/crossover";
import match from "../fixtures/match_314446.json";

vi.mock("@core/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), error: vi.fn() } }));

test("реальный матч: повторный голос №4 в №1 в девятке — одна игра на красной", () => {
  expect(matchPairVotes(match, 104698, 2388)).toEqual({ color: "red", hit: true, nine: "hit" });
  // №2 был убит до девятки, но общий матч входит в оба знаменателя.
  expect(matchPairVotes(match, 6521, 2388)).toEqual({ color: "black", hit: false, nine: "miss" });
});

test("девять рук сами по себе не доказывают девятку; поздний голос остаётся голосом за игру", () => {
  const data = { ...match.data, shots: [] };
  expect(matchPairVotes({ ...match, data }, 104698, 2388)).toEqual({ color: "red", hit: true, nine: "unknown" });
  // №7 голосовал в №1 на четвёртый день, но не в девятке.
  expect(matchPairVotes(match, 104698, 50141)).toEqual({ color: "red", hit: true, nine: "miss" });
});

test("выставления и «поднимаем всех?» — не голоса в №1; пустой матч входит в общий счёт", () => {
  const votes = [{ day: 1, voter: 4, candidate: 1, num: 0 }, { day: 1, voter: 4, candidate: 1 }];
  expect(matchPairVotes({ ...match, data: { ...match.data, votes } }, 104698, 2388))
    .toEqual({ color: "red", hit: false, nine: "no-round" });
  expect(matchPairVotes(match, 99999, 2388)).toBeNull();
});

test("сеть только по клику; ошибка не попадает в знаменатель, повтор не качает успешный матч", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({ ok: true, text: async () => `:game-data='${JSON.stringify(match)}'` })
    .mockResolvedValueOnce({ ok: false });
  vi.stubGlobal("fetch", fetcher);
  const view = pairVotesView({ myId: 104698, theirId: 2388, matchIds: [111, match.id] });
  document.body.append(view.body);
  expect(fetcher).not.toHaveBeenCalled();
  await view.count();
  expect(view.body.textContent).toContain("Разобрано: 1 из 2");
  expect(view.body.textContent).toContain("1/1 (100%)");
  await view.count();
  expect(fetcher.mock.calls.map(([url]) => url.split("/").pop())).toEqual(["111", String(match.id), "111"]);
  view.body.remove();
});

test("ховер даёт сводку сразу, окно по клику продолжает считать после ухода курсора", async () => {
  const games = Array.from({ length: 7 }, (_, i) => ({ id: 100 + i, role: "civilian", win: true }));
  const data = crossGames(games, games, false, { myId: 104698, theirId: 2388 });
  const history = { peekCrossover: () => data, peekShallowCrossover: () => null, getCrossover: async () => data };
  const tip = document.createElement("div");
  const anchor = document.createElement("button");
  document.body.append(anchor, tip);
  const dialog = new CrossoverDialog();
  const owner = { closeOpenModal: vi.fn(), registerModal: vi.fn(), unregisterModal: vi.fn() };
  let opened: Promise<void> | undefined;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: vi.fn(), configurable: true });
  let shown = false;
  const hover = crossoverHover("Игрок", history, tip, 350, () => shown, () => true,
    () => { shown = true; }, () => { shown = false; },
    () => { opened = dialog.open(anchor, "Игрок", history.getCrossover, owner); });
  const fetcher = vi.fn(async (url: string) => {
    const id = Number(url.split("/").pop());
    return { ok: true, text: async () => `:game-data='${JSON.stringify({ ...match, id })}'` };
  });
  vi.stubGlobal("fetch", fetcher);
  hover.enter();
  expect(tip.textContent).toContain("Голоса в меня");
  expect(fetcher).not.toHaveBeenCalled();
  hover.click(new MouseEvent("click"));
  hover.leave();
  await opened;
  expect(shown).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(7);
  expect(document.querySelector("dialog")?.textContent).toContain("7/7 (100%)");
  dialog.check(false);
  expect(document.querySelector("dialog")).toBeNull();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  anchor.remove();
  tip.remove();
});

test("после 25 закрытых разборов следующая пачка начинает с ещё не проверенной игры", async () => {
  const ids = Array.from({ length: 26 }, (_, i) => match.id - 25 + i);
  const fetcher = vi.fn(async (url: string) => ({
    ok: url.endsWith(`/${match.id}`), text: async () => `:game-data='${JSON.stringify(match)}'`,
  }));
  vi.stubGlobal("fetch", fetcher);
  const view = pairVotesView({ myId: 104698, theirId: 2388, matchIds: ids });
  document.body.append(view.body);
  await view.count();
  expect(fetcher).toHaveBeenCalledTimes(25);
  await view.count();
  expect(fetcher.mock.calls[25][0]).toBe(`https://polemicagame.com/match/${match.id}`);
  expect(view.body.textContent).toContain("Разобрано: 1 из 26");
  view.body.remove();
});

test("повторное открытие до ответа делит запрос, у матча не бывает двух исходов", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const fetcher = vi.fn().mockImplementationOnce(async () => {
    await gate;
    return { ok: true, text: async () => `:game-data='${JSON.stringify(match)}'` };
  }).mockResolvedValue({ ok: false });
  vi.stubGlobal("fetch", fetcher);
  const history = { myId: 104698, theirId: 2388, matchIds: [match.id] };
  const first = pairVotesView(history);
  document.body.append(first.body);
  const pending = first.count();
  first.body.remove();
  const second = pairVotesView(history);
  document.body.append(second.body);
  const reopened = second.count();
  release();
  await Promise.all([pending, reopened]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(second.body.textContent).toContain("Разобрано: 1 из 1");
  expect(second.body.textContent).not.toContain("Не удалось");
  second.body.remove();
});
