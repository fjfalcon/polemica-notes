import { browser } from "./env";

export const LOBBY_HISTORY = "pn_lobby_player_history";
export const MAX_NICK_LENGTH = 64;

export function cleanRecent(raw: unknown): string[] {
  const recent: string[] = [];
  if (!Array.isArray(raw)) return recent;
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const nick = value.trim();
    if (!nick || nick.length > MAX_NICK_LENGTH || /[\u0000-\u001f\u007f]/.test(nick)) continue;
    if (!recent.some(n => n.toLowerCase() === nick.toLowerCase())) recent.push(nick);
    if (recent.length === 4) break;
  }
  return recent;
}

/** Подписка до чтения: поздний снимок не возвращает удалённый в попапе ник. */
export function watchLobbyHistory(render: (recent: string[]) => void): () => void {
  let acceptSnapshot = true;
  const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area !== "local" || !(LOBBY_HISTORY in changes)) return;
    acceptSnapshot = false;
    render(cleanRecent(changes[LOBBY_HISTORY].newValue));
  };
  browser.storage.onChanged.addListener(changed);
  void browser.storage.local.get(LOBBY_HISTORY).then(data => {
    if (acceptSnapshot) render(cleanRecent(data[LOBBY_HISTORY]));
  }).catch(() => {});
  return () => {
    acceptSnapshot = false;
    browser.storage.onChanged.removeListener(changed);
  };
}
