/** Минимальный разбор для тестов загрузки и показа ПУ. */
export function firstNightMatch(id: number, killed: number | null) {
  return {
    id,
    firstKilled: killed,
    data: { shots: killed === null ? [] : [2, 5, 10].map(shooter => ({ night: 1, shooter, victim: 4 })) },
    players: [{ tablePosition: 4, id: killed ?? 123, quit_index: killed === null ? null : 2 }],
  };
}
