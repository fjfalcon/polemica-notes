// Флаги, модификаторы тона, keycap, теги и связки через ZWJ держим вместе.
// Обычные цифры, # и * остаются частью градиента. Нужна поддержка Firefox 121.
// Системный шрифт может рисовать 🖐, ✌ и ❤ цветными даже без VS16.
// У знаков вроде ™, © и стрелок оставляем градиент, если VS16 не задан.
// VS15 в любом случае запрашивает текстовое представление.
const base = /(?:\p{Emoji_Presentation}|(?=[\u2600-\u{10FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F))(?!\uFE0E)/u;
const tail = /(?:\uFE0F|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}]|\u200D\p{Extended_Pictographic})*/u;
const keycap = /[#*0-9]\uFE0F?\u20E3/u;
const emoji = new RegExp(`((?:${keycap.source}|${base.source}${tail.source})+)`, "u");

/** Нечётные части — эмодзи. Если их нет, возвращаем только исходную строку. */
export function nickParts(text: string): string[] {
  return text.split(emoji);
}

/**
 * background-clip:text оставляет от цветного глифа только силуэт. Поверх
 * единого градиента рисуем эмодзи непрозрачным цветом. Как и у псевдонимов,
 * видимые части — CSS content: в textContent остаётся только исходный Text
 * сайта, включая его идентичность для обновлений Vue через nodeValue.
 */
const rendered = new WeakMap<HTMLElement, { view: HTMLElement; source: HTMLElement; text: string }>();

export function syncNickEmoji(el: HTMLElement): void {
  const prev = rendered.get(el);
  const gradient = el.dataset.pnNickColor?.includes("gradient");
  if (!gradient && !prev) return;
  const suffix = el.dataset.pnAliasSuffix;
  const text = gradient
    ? el.dataset.pnAlias ?? (el.textContent || "") + (suffix ? ` (${suffix})` : "")
    : "";
  if (prev) {
    if (prev.view.parentNode === el) {
      if (text === prev.text && el.childNodes.length === 1 && prev.source.parentNode === prev.view) return;
      if (prev.source.parentNode === prev.view) prev.view.replaceWith(...prev.source.childNodes);
      else prev.view.remove();
    }
    rendered.delete(el);
  }
  // Не перестраиваем сложную разметку сайта (значки, ссылки).
  if (!text || el.childNodes.length !== 1 || el.firstChild?.nodeType !== Node.TEXT_NODE) return;
  const parts = nickParts(text);
  if (parts.length === 1) return;

  // В «Участниках» первый span служит для поиска ника даже при отсутствии
  // штатного span. Наши элементы не должны перехватывать этот селектор.
  const view = document.createElement("i");
  view.className = "pn-nick-parts";
  const source = document.createElement("i");
  source.className = "pn-nick-source";
  source.append(el.firstChild);
  view.append(source);
  parts.forEach((part, i) => {
    if (!part) return;
    const run = document.createElement("i");
    run.setAttribute("aria-hidden", "true");
    run.dataset.pnPart = part;
    if (i % 2) run.className = "pn-nick-emoji";
    view.append(run);
  });
  el.append(view);
  rendered.set(el, { view, source, text });
}
