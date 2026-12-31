/** В iOS при появлении клавиатуры уменьшается видимая часть страницы.
 * Прокручиваем только содержимое диалога, стол остаётся на месте. */
export function fitNoteDialog(overlay: HTMLElement, modal: HTMLElement): () => void {
  const viewport = window.visualViewport;
  if (!viewport || !window.matchMedia?.("(pointer: coarse)")?.matches) return () => {};
  const fit = () => {
    if (viewport.scale !== 1 || !viewport.height) return;
    overlay.style.top = `${viewport.offsetTop}px`;
    overlay.style.height = `${viewport.height}px`;
    overlay.style.bottom = "auto";
    const active = document.activeElement;
    if (!active || !modal.contains(active) || !active.matches("textarea,input")) return;
    const field = active.getBoundingClientRect();
    const box = modal.getBoundingClientRect();
    if (field.top < box.top || field.bottom > box.bottom) {
      modal.scrollTop += field.top - box.top - Math.max(0, (box.height - field.height) / 2);
    }
  };
  fit();
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", fit);
  return () => {
    viewport.removeEventListener("resize", fit);
    viewport.removeEventListener("scroll", fit);
  };
}
