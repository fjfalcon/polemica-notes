/** iOS может игнорировать запись volume. В этом случае используем muted,
 * сохраняя исходный мьют сайта (в частности, у видео с отдельным audio).
 * DOM-маркер нужен player-volume-page, но сам по себе не разрешает включить звук. */
const owned = new WeakMap<HTMLMediaElement, { volume?: number; muted: boolean }>();

export function setPlayerMuted(el: HTMLMediaElement, mute: boolean): void {
  const saved = owned.get(el);
  if (!mute) {
    if (!saved) return;
    if (saved.muted && el.muted) el.muted = false;
    if (saved.volume !== undefined && el.volume === 0) el.volume = saved.volume;
    owned.delete(el);
    delete el.dataset.pnMuted;
    return;
  }
  const state = saved ?? { muted: false };
  if (!saved) owned.set(el, state);
  if (state.muted) {
    if (!el.muted) el.muted = true;
  } else if (el.volume !== 0) {
    const volume = el.volume;
    try { el.volume = 0; } catch { /* громкость доступна только для чтения */ }
    if (el.volume === 0) state.volume ??= volume;
    else if (!el.muted) {
      el.muted = true;
      state.muted = true;
    }
  }
  if (el.dataset.pnMuted !== "true") el.dataset.pnMuted = "true";
}
