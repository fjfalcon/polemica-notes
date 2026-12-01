/** Значение атрибута матча — JSON; декодируем HTML-энтити только по неудаче
 * разбора, иначе можно испортить URL с query-параметрами (`&quota=`). */
function decodeHtmlEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  const textarea = document.createElement("textarea");
  textarea.innerHTML = raw;
  return textarea.value;
}

export function parseMatchHtml(text: string) {
  // :game-data — текущий контракт, старые имена оставлены на случай отката.
  const m = text.match(/game-data='([^']+)'/) || text.match(/game-data="([^"]+)"/) ||
    text.match(/data-game='([^']+)'/) || text.match(/data-game="([^"]+)"/) ||
    text.match(/:game='([^']+)'/) || text.match(/:game="([^"]+)"/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return JSON.parse(decodeHtmlEntities(m[1]));
  }
}
