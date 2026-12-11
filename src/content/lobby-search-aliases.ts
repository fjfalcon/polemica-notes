import { browser } from "@core/env";
import { aliasFrom, buildAliasIndex, loadNotes, normalizeAlias, NOTES_KEY, type NotesMap } from "@core/notes-store";
import { isStreaming, watchStreamState } from "@core/stream-state";
import { aliasPolicy, type AliasPolicy } from "@shared/alias-policy";
import type { Settings } from "@shared/types";

/** Индекс не выходит из content-скрипта. В историю вместо прозвища пишем
 * известный ник сайта: иначе удаление заметки раскроет старое прозвище в эфире. */
export function watchLobbyAliases(settings: () => Partial<Settings>, changed: () => void) {
  let notes: NotesMap = {};
  let ready = false;
  let policy: AliasPolicy = "none";
  let index = buildAliasIndex({});
  let names: { alias: string; condemned: boolean }[] = [];
  let revision = 0;

  function rebuild() {
    policy = aliasPolicy(settings(), isStreaming(settings().obs_enabled === true));
    index = buildAliasIndex(policy === "none" ? {} : notes, policy === "safe");
    names = [];
    for (const note of Object.values(notes)) {
      if (!note || typeof note !== "object") continue;
      const alias = normalizeAlias(note.alias);
      if (!alias) continue;
      names.push({ alias: alias.toLowerCase(), condemned: note.aliasCondemned === true });
    }
  }
  function refreshPolicy() {
    if (policy === aliasPolicy(settings(), isStreaming(settings().obs_enabled === true))) return;
    rebuild();
    changed();
  }
  function adopt(next: NotesMap, loaded: boolean) {
    notes = next;
    ready = loaded;
    rebuild();
    changed();
  }
  const onStorage = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area !== "local" || !(NOTES_KEY in changes)) return;
    revision++;
    const raw = changes[NOTES_KEY].newValue;
    adopt(raw && typeof raw === "object" && !Array.isArray(raw) ? raw as NotesMap : {}, true);
  };
  rebuild();
  browser.storage.onChanged.addListener(onStorage);
  const offStream = watchStreamState(refreshPolicy, () => settings().obs_enabled === true);
  void loadNotes().then(result => {
    if (revision === 0) adopt(result.notes, !result.loadFailed);
  });
  return {
    refreshPolicy,
    policy: () => policy,
    ready: () => ready,
    classify(query: string): "public" | "alias" | "condemned" {
      const found = query ? names.filter(a => a.alias.includes(query)) : [];
      if (found.some(a => a.condemned)) return "condemned";
      return found.length ? "alias" : "public";
    },
    matches: (id: string | number | undefined, nick: string, query: string) =>
      !!query && aliasFrom(index, id, nick, true).toLowerCase().includes(query),
    // В историю вводятся и части прозвищ: сравнение такое же, как при поиске.
    showRecent: (value: string) => policy === "all" || (ready && !names.some(a =>
      (policy === "none" || a.condemned) && a.alias.includes(value.trim().toLowerCase()))),
    dispose() {
      revision++;
      offStream();
      browser.storage.onChanged.removeListener(onStorage);
    },
  };
}
