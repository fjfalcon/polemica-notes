import { onDomChange } from "@core/dom";
import { browser } from "@core/env";
import { MAX_NICK_LENGTH, watchLobbyHistory } from "@core/lobby-history";
import { sendRuntime } from "@core/messaging";
import type { Feature } from "@core/feature";
import { fetchActiveGames } from "@core/polemica-api";
import { SITE } from "@core/selectors";
import { isSearchPath } from "@shared/routes";
import type { Settings } from "@shared/types";
import { watchLobbyAliases } from "../lobby-search-aliases";
import { lobbyPlayerKey } from "@shared/lobby-player-key";

type Match = { nick: string; table: string; aliasKey?: string };

function findSeats(games: unknown[], query: string, matchAlias: (id: number | string | undefined, nick: string) => boolean): Match[] {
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
      const byAlias = matchAlias(player.id, player.username);
      if (player.username.toLowerCase().includes(query) || byAlias) {
        matches.push({ nick: player.username, table: player.quit ? `${table} · выбыл` : table,
          aliasKey: byAlias ? lobbyPlayerKey(player.id, player.username) : undefined });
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
let trustedDraft = "";
let draftPrivacy: "public" | "alias" | "condemned" = "public";
let aliasSettings: Partial<Settings> = {};
let editing = false; // Как и draft, незаписанный ввод переживает замену строки сайтом.

function makePanel(anchor: Element, original: HTMLInputElement | null) {
  const root = document.createElement("form");
  root.className = "pn-lobby-player-search";
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = original ? "Ник игрока…" : "Найти игрока за столом…";
  input.setAttribute("aria-label", "Ник игрока или свой ник из заметки");
  input.title = "Поиск по нику игрока или по прозвищу из вашей заметки";
  input.autocomplete = "off";
  input.maxLength = MAX_NICK_LENGTH;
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
  if (originalLabel) originalLabel.after(root);
  else anchor.before(root);

  let live = true;
  let generation = 0;
  let offHistory: (() => void) | null = null;
  let nicks: string[] = [];
  let seatLookup: { query: string; rows: Promise<Match[]> } | undefined;
  let historyWrites = Promise.resolve();
  function remember(result: string | Promise<string | undefined>) {
    historyWrites = historyWrites.then(async () => {
      const nick = await result;
      if (live && historyEnabled && nick) await sendRuntime({ type: "lobby_player_history", action: "remember", nick });
    }).catch(() => {});
  }
  const aliases = watchLobbyAliases(() => aliasSettings, () => {
    renderRecent();
    if (draft && trustedDraft === draft) restoreDraft();
  });
  function rememberPrivacy() {
    const kind = aliases.classify(trustedDraft.trim().toLowerCase());
    if (kind === "condemned" || draftPrivacy === "public") draftPrivacy = kind;
  }
  function restoreDraft() {
    if (draft && trustedDraft === draft) {
      rememberPrivacy();
      const policy = aliases.policy();
      // Под ограничениями не рисуем сохранённый ввод до чтения заметок.
      if (policy !== "all" && !aliases.ready()) {
        generation++;
        input.value = "";
        output.replaceChildren();
        delete root.dataset.pnAliasPlayers;
        applyFilter();
        return;
      }
      if ((policy === "none" && draftPrivacy !== "public") || (policy === "safe" && draftPrivacy === "condemned")) {
        draft = trustedDraft = "";
        draftPrivacy = "public";
        editing = false;
      }
    }
    input.value = draft;
    void search();
  }
  const commit = () => {
    aliases.refreshPolicy();
    if (!editing) return;
    editing = false;
    const value = input.value.trim();
    if (!value || !historyEnabled || trustedDraft !== input.value) return;
    if (!aliases.ready() || !aliases.showRecent(value)) return;
    if (draftPrivacy === "public") return remember(value);
    const lookup = seatLookup;
    if (lookup?.query !== value.toLowerCase()) return;
    remember(lookup.rows.then(rows => {
      const byAlias = rows.filter(row => row.aliasKey);
      if (byAlias.length && byAlias.every(row => row.aliasKey === byAlias[0].aliasKey)) return byAlias[0].nick;
    }).catch(() => undefined));
  };
  function syncHistory(): void {
    if (!historyEnabled) {
      editing = false;
      offHistory?.();
      offHistory = null;
      nicks = [];
      renderRecent();
    } else if (!offHistory) {
      offHistory = watchLobbyHistory(values => {
        nicks = values;
        renderRecent();
      });
    }
  }
  function renderRecent() {
    recent.replaceChildren(...nicks.filter(aliases.showRecent).map(nick => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = nick;
      // Не терять нажатую подсказку при записи истории между down и up.
      button.onmousedown = event => {
        if (event.button === 0 && document.activeElement === input) event.preventDefault();
      };
      button.onclick = event => {
        if (!event.isTrusted) return;
        commit();
        if (!aliases.showRecent(nick)) return;
        input.value = nick;
        trustedDraft = nick;
        draftPrivacy = "public";
        rememberPrivacy();
        editing = false;
        // Это уже сохранённый ник. Поднять именно нажатую подсказку, даже
        // если другой игрок носит похожее прозвище.
        remember(nick);
        void search();
      };
      return button;
    }));
  }
  function applyFilter(): boolean {
    const applied = !root.dispatchEvent(new Event("pn-lobby-filter", { cancelable: true }));
    root.toggleAttribute("data-pn-filtered", applied && !!input.value.trim());
    return applied;
  }
  async function search(refreshRoster = false): Promise<void> {
    draft = input.value;
    const current = ++generation;
    aliases.refreshPolicy();
    if (current !== generation) return; // смена политики уже перепроверила черновик
    const query = input.value.trim().toLowerCase();
    if (!refreshRoster) {
      delete root.dataset.pnAliasPlayers;
    }
    seatLookup = undefined;
    const applied = applyFilter();
    const useAliases = !!query && draft === trustedDraft && aliases.policy() !== "none";
    output.replaceChildren();
    if (!query || (applied && !useAliases)) return;
    if (!applied) output.textContent = "Проверяем столы…";
    try {
      const pending = fetchActiveGames().then(games =>
        findSeats(games, query, (id, nick) => useAliases && aliases.matches(id, nick, query)));
      seatLookup = { query, rows: pending };
      const rows = await pending;
      if (current !== generation || !live) return;
      aliases.refreshPolicy();
      if (current !== generation) return;
      if (applied) {
        // Миру страницы — только совпавшие участники реальных публичных столов.
        // Даже поддельное событие не позволит перебрать чужие записи заметок.
        const keys = [...new Set(rows.flatMap(r => r.aliasKey ? [r.aliasKey] : []))];
        const encoded = keys.length ? JSON.stringify(keys) : undefined;
        if (root.dataset.pnAliasPlayers !== encoded) {
          if (encoded) root.dataset.pnAliasPlayers = encoded;
          else delete root.dataset.pnAliasPlayers;
          applyFilter();
        }
        return;
      }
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
        output.textContent = applied ? "Не удалось проверить свои ники. Нажмите Enter, чтобы повторить."
          : "Не удалось проверить столы. Нажмите Enter, чтобы повторить.";
      }
    }
  }
  input.oninput = event => {
    editing = event.isTrusted;
    trustedDraft = event.isTrusted ? input.value : "";
    draftPrivacy = "public";
    rememberPrivacy();
    void search();
  };
  const onFocusOut = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && recent.contains(event.relatedTarget)) return;
    commit();
  };
  root.addEventListener("focusout", onFocusOut);
  const onRoster = () => { if (trustedDraft && input.value === trustedDraft) void search(true); };
  root.addEventListener("pn-lobby-roster", onRoster);
  root.onsubmit = (event) => {
    event.preventDefault();
    commit();
    void search();
  };
  const script = document.createElement("script");
  script.src = browser.runtime.getURL("lobby-filter-page.js");
  script.onload = () => {
    script.remove();
    if (live && input.value.trim()) void search();
  };
  script.onerror = () => script.remove(); // запасной поиск по API
  root.append(script);
  syncHistory();
  if (draft) restoreDraft();
  window.addEventListener("pagehide", commit);
  return {
    root, input, anchor, original, syncHistory, refreshPolicy: aliases.refreshPolicy,
    remove() {
      live = false;
      root.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("pagehide", commit);
      offHistory?.();
      aliases.dispose();
      root.removeEventListener("pn-lobby-roster", onRoster);
      root.dispatchEvent(new Event("pn-lobby-release"));
      root.remove();
    },
  };
}

export function syncLobbyPlayerSearch(): void {
  if (!offDom) return;
  const onSearch = isSearchPath(location.pathname);
  const anchor = onSearch ? document.querySelector(SITE.searchLobbyTable) : null;
  const original = anchor?.parentElement?.querySelector<HTMLInputElement>(SITE.lobbyNameInput) ?? null;
  if (panel && panel.anchor === anchor && panel.original === original && panel.root.isConnected) return;
  const focused = panel && document.activeElement === panel.input ? panel.input : null;
  const selection = focused ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] as const : null;
  panel?.remove();
  if (!onSearch) {
    draft = "";
    trustedDraft = "";
    draftPrivacy = "public";
    editing = false;
  }
  panel = anchor ? makePanel(anchor, original) : null;
  if (panel && selection) {
    panel.input.focus({ preventScroll: true });
    panel.input.setSelectionRange(selection[0], selection[1], selection[2] ?? "none");
  }
}

export const lobbyPlayerSearchFeature: Feature = {
  id: "lobby-player-search",
  settingKey: "lobby_player_search_enabled",
  enable({ settings }) {
    aliasSettings = settings;
    historyEnabled = settings.lobby_player_history_enabled;
    offDom = onDomChange(syncLobbyPlayerSearch);
    syncLobbyPlayerSearch();
  },
  update({ settings }) {
    aliasSettings = settings;
    panel?.refreshPolicy();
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
    trustedDraft = "";
    draftPrivacy = "public";
    editing = false;
  },
};
