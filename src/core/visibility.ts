/** Виден ли элемент (display/visibility/размеры). Без зависимостей от
 * WebExtensions: эта проверка нужна и в изолированном скрипте, и в PAGE. */
export function isVisible(el: Element): boolean {
  const s = getComputedStyle(el as HTMLElement);
  if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}
