import { onDomChange } from "@core/dom";
import type { Feature } from "@core/feature";
import { fetchActiveGames } from "@core/polemica-api";
import { SITE } from "@core/selectors";
import { isSearchPath } from "@shared/routes";

type Match = { nick: string; table: string };

function findSeats(games: unknown[], query: string): Match[] {
  const matches: Match[] = [];
  for (const game of games) {
    if (!game || typeof game !== "object" || !("players" in game) || !Array.isArray(game.players)
        || !("gameId" in game) || typeof game.gameId !== "number" || !Number.isSafeInteger(game.gameId)) {
      throw new Error("Invalid table");
    }
    const name = "name" in game && typeof game.name === "string" ? game.name.trim() : "";
    const phase = "gameIsStarted" in game && typeof game.gameIsStarted === "boolean"
      ? (game.gameIsStarted ? "идёт игра" : "набор") : "";
    const table = [`Стол №${game.gameId}`, name, phase].filter(Boolean).join(" · ");
    for (const player of game.players) {
      if (!player || typeof player.username !== "string") throw new Error("Invalid player");
      if (!player.quit && player.username.toLowerCase().includes(query)) {
        matches.push({ nick: player.username, table });
      }
    }
  }
  return matches.sort((a, b) => Number(b.nick.toLowerCase() === query) - Number(a.nick.toLowerCase() === query)
    || a.nick.localeCompare(b.nick));
}

let offDom: (() => void) | null = null;
let panel: HTMLDetailsElement | null = null;

function makePanel(): HTMLDetailsElement {
  const root = document.createElement("details");
  root.className = "pn-lobby-player-search";
  const title = document.createElement("summary");
  title.textContent = "Найти игрока за столом";
  const form = document.createElement("form");
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = "Ник или часть ника";
  input.setAttribute("aria-label", input.placeholder);
  input.autocomplete = "off";
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.textContent = "Найти";
  const output = document.createElement("div");
  output.setAttribute("role", "status");
  form.append(input, submit);
  root.append(title, form, output);

  let generation = 0;
  async function search(): Promise<void> {
    const current = ++generation;
    const query = input.value.trim().toLowerCase();
    if (!query) {
      output.replaceChildren();
      return;
    }
    output.textContent = "Проверяем столы…";
    try {
      const games = await fetchActiveGames();
      if (current !== generation || panel !== root) return;
      const rows = findSeats(games, query);
      if (!rows.length) {
        output.textContent = "За активными столами ник не найден.";
        return;
      }
      const list = document.createElement("ul");
      for (const { nick, table } of rows) {
        const item = document.createElement("li");
        item.textContent = `${nick} — ${table}`;
        list.append(item);
      }
      output.replaceChildren(list);
    } catch {
      if (current === generation && panel === root) {
        output.textContent = "Не удалось проверить столы. Нажмите «Найти», чтобы повторить.";
      }
    }
  }
  input.oninput = () => void search();
  form.onsubmit = (event) => {
    event.preventDefault();
    void search();
  };
  root.ontoggle = () => {
    if (root.open) {
      input.focus();
      if (input.value.trim()) void search();
    }
  };
  return root;
}

export function syncLobbyPlayerSearch(): void {
  if (!offDom) return;
  const home = location.pathname === "/";
  const anchor = home ? document.querySelector(SITE.homeHero)
    : isSearchPath(location.pathname) ? document.querySelector(SITE.searchLobbyTable) : null;
  if (!anchor) {
    panel?.remove();
    panel = null;
    return;
  }
  if (home ? panel?.parentElement === anchor : anchor.previousElementSibling === panel && panel !== null) return;
  panel ??= makePanel();
  if (home) anchor.append(panel);
  else anchor.before(panel);
}

export const lobbyPlayerSearchFeature: Feature = {
  id: "lobby-player-search",
  settingKey: null,
  enable() {
    offDom = onDomChange(syncLobbyPlayerSearch);
    syncLobbyPlayerSearch();
  },
  disable() {
    offDom?.();
    offDom = null;
    panel?.remove();
    panel = null;
  },
};
