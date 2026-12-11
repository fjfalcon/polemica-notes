import { isVisible } from "@core/dom";
import { QUEUE_TITLES } from "@core/queue-state";
import { SITE } from "@core/selectors";
import type { PostgameMode } from "@shared/postgame-mode";

/** Сначала включить нужную очередь, потом снять остальные; перед «Играть»
 * перечитать checked. Сайт сам обрабатывает выбор и доступность подписки. */
export function nextModeChoice(mode: PostgameMode): HTMLElement | "ready" | "unavailable" {
  let target: HTMLElement | null = null;
  let extra: HTMLElement | null = null;
  let seen = false;
  for (const item of document.querySelectorAll<HTMLElement>(SITE.searchModeItems)) {
    if (!isVisible(item)) continue;
    const name = item.querySelector(SITE.searchModeName)?.textContent?.trim();
    const input = item.querySelector<HTMLInputElement>(SITE.searchModeCheck);
    if (!input || !name || !Object.values(QUEUE_TITLES).includes(name)) return "unavailable";
    if (name === QUEUE_TITLES[mode]) {
      if (seen || input.disabled || item.querySelector(SITE.searchModeUnavailable)) return "unavailable";
      seen = true;
      if (!input.checked) target = item;
    } else if (input.checked) extra = item;
  }
  return seen ? target ?? extra ?? "ready" : "unavailable";
}
