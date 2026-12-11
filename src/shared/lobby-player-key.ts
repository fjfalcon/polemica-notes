import { validPlayerId } from "./player-id";

/** Ключ участника публичного состава; у старой строки без id остаётся ник. */
export function lobbyPlayerKey(id: unknown, username: string): string {
  const valid = validPlayerId(id);
  return valid === undefined ? `nick:${username}` : `id:${valid}`;
}
