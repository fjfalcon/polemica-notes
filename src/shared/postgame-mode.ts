export const POSTGAME_MODES = ["standard", "polite", "prime"] as const;
export type PostgameMode = typeof POSTGAME_MODES[number] | "site";

export function readPostgameMode(value: unknown): PostgameMode {
  return POSTGAME_MODES.find(mode => mode === value) ?? "site";
}

export function readQueueInterval(value: unknown): 1 | 3 | 5 {
  if (value === 1 || value === "1") return 1;
  if (value === 5 || value === "5") return 5;
  return 3;
}
