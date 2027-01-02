import { SITE, TEXT } from "@core/selectors";
import { isVisible } from "@core/visibility";

function norm(text: string | null): string {
  return (text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function visibleGameDecision(): boolean {
  const block = document.querySelector<HTMLElement>(SITE.searchDecideBlock);
  if (!block || !isVisible(block)) return false;
  const back = block.querySelector<HTMLButtonElement>(SITE.searchReturnButton);
  const quit = block.querySelector<HTMLButtonElement>(SITE.searchQuitButton);
  return !!back && !!quit && !back.disabled && !quit.disabled && isVisible(back) && isVisible(quit) &&
    (TEXT.returnGameButton as readonly string[]).includes(norm(back.textContent)) &&
    (TEXT.quitGameButton as readonly string[]).includes(norm(quit.textContent));
}

/** Скрытые модалки сайта остаются в DOM без размеров. */
export function siteModalOpen(): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>(SITE.siteModals)).some(
    el => el.offsetWidth > 0 && el.offsetHeight > 0,
  );
}

/** Одна проверка в обоих мирах: при разрешении и прямо перед reload(). */
export function canRefreshGameDecision(): boolean {
  return !document.querySelector(SITE.confirmQuitModal) && !document.querySelector(SITE.inProgressModal) &&
    !document.querySelector(SITE.profileAccept) && !document.querySelector(SITE.searchInProgress) &&
    !document.querySelector(SITE.gameStartingLoader) && !document.querySelector(SITE.profileSearchButton) &&
    !siteModalOpen() && visibleGameDecision();
}
