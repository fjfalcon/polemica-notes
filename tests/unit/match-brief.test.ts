// @vitest-environment jsdom
/**
 * Первый убитый («ПУ») из разбора матча.
 *
 * Фича делает УТВЕРЖДЕНИЕ о человеке — «в той игре его убили первым», — и
 * цена ошибки тут выше, чем польза от пометки. Поэтому сторожим прежде всего
 * границу между «знаем» и «не знаем», и только потом экономию запросов.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import match314446 from "../fixtures/match_314446.json";
import { firstNightMatch } from "../helpers/first-night-match";

vi.mock("@core/log", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  CACHE_LIMIT,
  fetchFirstKilled,
  parseFirstKilled,
  resetMatchBriefCache,
} from "@core/match-brief";

/** Страница матча в том виде, в каком её отдаёт сайт (проверено живьём). */
const page = (body: string): string =>
  `<!doctype html><html><body><div id="app"><Gamestats :game-data='${body}'></Gamestats></div></body></html>`;

const data = (id: number | null): string => JSON.stringify(firstNightMatch(618850, id));

beforeEach(() => {
  resetMatchBriefCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("разбор страницы матча", () => {
  test("достаёт id первого убитого", () => {
    expect(parseFirstKilled(page(JSON.stringify(match314446)))).toBe(6521);
  });

  test("кавычки-энтити понимаются так же", () => {
    // Сайт отдаёт payload то в чистом JSON, то с &quot; — разбор обязан
    // пережить обе формы (тот же урок, что у match-data).
    const html = page(data(65012)).replace(/"/g, "&quot;");
    expect(parseFirstKilled(html)).toBe(65012);
  });

  test("первого убитого в матче не было — это НЕ «не знаем»", () => {
    // null в данных = игра кончилась без ночного отстрела. Такой матч
    // разобран, и повторно спрашивать про него незачем.
    expect(parseFirstKilled(page(data(null)))).toBeNull();
  });

  test("чужая или сломанная страница — undefined, а не догадка", () => {
    expect(parseFirstKilled("<html><body>Ошибка 500</body></html>")).toBeUndefined();
    expect(parseFirstKilled(page('{"id": 1}'))).toBeUndefined();
    expect(parseFirstKilled(page('{"firstKilled": 115724}'))).toBeUndefined();
    expect(parseFirstKilled(page("{"))).toBeUndefined();
  });

  test("№676320: в ночь 1 стреляли в №4, №5, №5, в ночь 2 убили №2 — ПУ нет", () => {
    const shots = [
      { night: 1, shooter: 1, victim: 4 }, { night: 1, shooter: 8, victim: 5 }, { night: 1, shooter: 9, victim: 5 },
      { night: 2, shooter: 1, victim: 2 }, { night: 2, shooter: 8, victim: 2 }, { night: 2, shooter: 9, victim: 2 },
    ];
    const match = { id: 676320, firstKilled: 115724, data: { shots }, players: [
      { tablePosition: 5, id: 115724, quit_index: 3 }, { tablePosition: 2, id: 91701, quit_index: 4 },
    ] };
    expect(parseFirstKilled(page(JSON.stringify(match)))).toBeNull();
    match.data.shots = shots.filter(shot => shot.night === 2);
    expect(parseFirstKilled(page(JSON.stringify(match)))).toBeNull();
  });

  test("одна цель ещё не доказывает убийство; первый ушедший днём не перебивает ПУ", () => {
    const match = firstNightMatch(123, 65012);
    match.firstKilled = 111;
    expect(parseFirstKilled(page(JSON.stringify(match)))).toBe(65012);
    match.players[0].quit_index = 4;
    expect(parseFirstKilled(page(JSON.stringify(match)))).toBeNull();
    match.players = [];
    expect(parseFirstKilled(page(JSON.stringify(match)))).toBeUndefined();
  });
});

describe("запрос и кэш", () => {
  function serve(html: string, ok = true): ReturnType<typeof vi.fn> {
    const mock = vi.fn(async () => ({ ok, status: ok ? 200 : 500, text: async () => html }));
    vi.stubGlobal("fetch", mock);
    return mock;
  }

  test("разобранный матч больше не запрашивается", async () => {
    // Результат сыгранного матча не меняется — второй запрос был бы платой
    // ни за что (а платим мы запросом на каждую игру в окне).
    const mock = serve(page(data(65012)));
    expect(await fetchFirstKilled(618850)).toBe(65012);
    expect(await fetchFirstKilled(618850)).toBe(65012);
    expect(mock.mock.calls.length).toBe(1);
  });

  test("одну игру у двух игроков спрашиваем один раз", async () => {
    // За столом у соседей общие последние игры — типичный случай.
    const mock = serve(page(data(65012)));
    const [a, b] = await Promise.all([fetchFirstKilled(618850), fetchFirstKilled(618850)]);
    expect([a, b]).toEqual([65012, 65012]);
    expect(mock.mock.calls.length, "второй запрос присоединяется к первому").toBe(1);
  });

  test("неудачу сети НЕ кэшируем", async () => {
    // Иначе одна сетевая икота убирала бы ПУ у игрока до конца сессии.
    const failing = serve("", false);
    expect(await fetchFirstKilled(1)).toBeUndefined();
    expect(failing.mock.calls.length).toBe(1);

    serve(page(data(77)));
    expect(await fetchFirstKilled(1), "следующая попытка обязана пойти в сеть").toBe(77);
  });

  test("НЕРАЗОБРАННУЮ страницу тоже не кэшируем", async () => {
    // Ответ 200, но разметка не та (сайт перерисовал страницу, отдал заглушку
    // или капчу). Запомнить такое как «первого убитого нет» значило бы врать
    // до конца сессии — и молча, потому что 200 выглядит как успех.
    serve("<html><body>ой</body></html>");
    expect(await fetchFirstKilled(2)).toBeUndefined();

    const good = serve(page(data(31)));
    expect(await fetchFirstKilled(2)).toBe(31);
    expect(good.mock.calls.length).toBe(1);
  });

  test("кэш не растёт бесконечно", async () => {
    serve(page(data(5)));
    for (let i = 1; i <= CACHE_LIMIT + 5; i++) await fetchFirstKilled(i);
    const mock = serve(page(data(5)));
    // Самые старые вытеснены — за ними придётся сходить снова.
    expect(await fetchFirstKilled(1)).toBe(5);
    expect(mock.mock.calls.length, "первый матч вытеснен из кэша").toBe(1);
    // А недавние на месте.
    await fetchFirstKilled(CACHE_LIMIT + 5);
    expect(mock.mock.calls.length, "недавний матч всё ещё в кэше").toBe(1);
  });
});
