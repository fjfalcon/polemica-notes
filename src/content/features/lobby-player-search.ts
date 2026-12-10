import { onDomChange } from "@core/dom";
import { browser } from "@core/env";
import { MAX_NICK_LENGTH, watchLobbyHistory } from "@core/lobby-history";
import { sendRuntime } from "@core/messaging";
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
      if (player.username.toLowerCase().includes(query)) {
        matches.push({ nick: player.username, table: player.quit ? `${table} · выбыл` : table });
      }
    }
  }
  return matches.sort((a, b) => Number(b.nick.toLowerCase() === query) - Number(a.nick.toLowerCase() === query)
    || a.nick.localeCompare(b.nick));
}

let offDom: (() => void) | null = null;
let panel: ReturnType<typeof makePanel> | null = null;
let historyEnabled = true;
let draft = "";
let editing = false; // Как и draft, незаписанный ввод переживает замену строки сайтом.

function makePanel(anchor: Element, home: boolean, original: HTMLInputElement | null) {
  const root = document.createElement("form");
  root.className = "pn-lobby-player-search";
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = original ? "Ник игрока…" : "Найти игрока за столом…";
  input.setAttribute("aria-label", input.placeholder);
  input.autocomplete = "off";
  input.maxLength = MAX_NICK_LENGTH;
  input.value = draft;
  const recent = document.createElement("div");
  recent.className = "pn-lobby-recent";
  const output = document.createElement("div");
  output.setAttribute("role", "status");
  const originalLabel = original?.closest("label");
  if (original && originalLabel) {
    // Первое поле и его обработчики остаются у сайта; второе — сосед в том же ряду.
    root.dataset.pnNative = "";
    label.className = originalLabel.className;
    input.className = original.className;
  }
  label.append(input);
  root.append(label, recent, output);
  if (home) anchor.append(root);
  else if (originalLabel) originalLabel.after(root);
  else anchor.before(root);

  let live = true;
  let generation = 0;
  let offHistory: (() => void) | null = null;
  const commit = () => {
    if (!editing) return;
    editing = false;
    const nick = input.value.trim();
    if (historyEnabled && nick) void sendRuntime({ type: "lobby_player_history", action: "remember", nick });
  };
  function syncHistory(): void {
    if (!historyEnabled) {
      editing = false;
      offHistory?.();
      offHistory = null;
      recent.replaceChildren();
    } else if (!offHistory) {
      offHistory = watchLobbyHistory(nicks => {
        recent.replaceChildren(...nicks.map(nick => {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = nick;
          // При выборе мышью сохраняем фокус в строке до click: иначе blur
          // успевает записать запрос и перерисовать кнопки между down и up.
          button.onmousedown = event => {
            if (event.button === 0 && document.activeElement === input) event.preventDefault();
          };
          button.onclick = event => {
            if (!event.isTrusted) return;
            commit();
            input.value = nick;
            editing = true;
            commit();
            void search();
          };
          return button;
        }));
      });
    }
  }
  async function search(): Promise<void> {
    draft = input.value;
    const current = ++generation;
    const query = input.value.trim().toLowerCase();
    const applied = !home && !root.dispatchEvent(new Event("pn-lobby-filter", { cancelable: true }));
    root.toggleAttribute("data-pn-filtered", applied && !!query);
    if (applied || !query) {
      output.replaceChildren();
      return;
    }
    output.textContent = "Проверяем столы…";
    try {
      const games = await fetchActiveGames();
      if (current !== generation || !live) return;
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
      if (current === generation && live) {
        output.textContent = "Не удалось проверить столы. Нажмите Enter, чтобы повторить.";
      }
    }
  }
  input.oninput = event => {
    editing = event.isTrusted;
    void search();
  };
  const onFocusOut = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && recent.contains(event.relatedTarget)) return;
    commit();
  };
  root.addEventListener("focusout", onFocusOut);
  root.onsubmit = (event) => {
    event.preventDefault();
    commit();
    void search();
  };
  if (!home) {
    const script = document.createElement("script");
    script.src = browser.runtime.getURL("lobby-filter-page.js");
    script.onload = () => {
      script.remove();
      if (live && input.value.trim()) void search();
    };
    script.onerror = () => script.remove(); // запасной поиск по API
    root.append(script);
  }
  syncHistory();
  if (input.value) void search();
  window.addEventListener("pagehide", commit);
  return {
    root, input, anchor, original, home, syncHistory,
    remove() {
      live = false;
      root.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("pagehide", commit);
      offHistory?.();
      root.dispatchEvent(new Event("pn-lobby-release"));
      root.remove();
    },
  };
}

export function syncLobbyPlayerSearch(): void {
  if (!offDom) return;
  const home = location.pathname === "/";
  const anchor = home ? document.querySelector(SITE.homeHero)
    : isSearchPath(location.pathname) ? document.querySelector(SITE.searchLobbyTable) : null;
  const original = !home ? anchor?.parentElement?.querySelector<HTMLInputElement>(SITE.lobbyNameInput) ?? null : null;
  if (panel && panel.anchor === anchor && panel.original === original && panel.root.isConnected && panel.home === home) return;
  const focused = panel && document.activeElement === panel.input ? panel.input : null;
  const selection = focused ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] as const : null;
  panel?.remove();
  if (!home && !isSearchPath(location.pathname)) {
    draft = "";
    editing = false;
  }
  panel = anchor ? makePanel(anchor, home, original) : null;
  if (panel && selection) {
    panel.input.focus({ preventScroll: true });
    panel.input.setSelectionRange(selection[0], selection[1], selection[2] ?? "none");
  }
}

export const lobbyPlayerSearchFeature: Feature = {
  id: "lobby-player-search",
  settingKey: "lobby_player_search_enabled",
  enable({ settings }) {
    historyEnabled = settings.lobby_player_history_enabled;
    offDom = onDomChange(syncLobbyPlayerSearch);
    syncLobbyPlayerSearch();
  },
  update({ settings }) {
    if (historyEnabled === settings.lobby_player_history_enabled) return;
    historyEnabled = settings.lobby_player_history_enabled;
    if (!historyEnabled) editing = false;
    panel?.syncHistory();
  },
  disable() {
    offDom?.();
    offDom = null;
    panel?.remove();
    panel = null;
    draft = "";
    editing = false;
  },
};
