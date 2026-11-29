export const DEFAULT_MATCH_STATS_VIEW = "classic";

/** Ключ hints сохраняет значение «Полный вид» для уже сделанного выбора. */
export const MATCH_STATS_VIEWS = {
  hints: "Полный вид",
  phase_hints: "С подсказками",
  legend: "Только сводка",
  classic: "Как в старой версии",
} as const;

export function readMatchStatsView(value: unknown): keyof typeof MATCH_STATS_VIEWS {
  return typeof value === "string" && Object.hasOwn(MATCH_STATS_VIEWS, value)
    ? value as keyof typeof MATCH_STATS_VIEWS
    : DEFAULT_MATCH_STATS_VIEW;
}
