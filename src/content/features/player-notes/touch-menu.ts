import { OWN, SITE } from "@core/selectors";
import { isLeagueRoom } from "../../league-room";
import type { HistoryStore, LastGameEntry } from "./history-store";
import type { ModalPort } from "./modal-port";

type Action = { label: () => string; run: () => void };
type Owner = Pick<ModalPort, "closeOpenModal" | "registerModal" | "unregisterModal">;

/** Сенсорное меню вызывает те же функции, что и кнопки. Сайт не получает
 * синтетических кликов, и по подложенной в DOM кнопке действие не выбирается. */
export class TouchMenu {
  private readonly actions = new WeakMap<Element, Action>();
  private current: { valid(): boolean; close(): void } | null = null;

  bind(button: HTMLElement, label: () => string, run: () => void) {
    this.actions.set(button, { label, run });
    if (button instanceof HTMLButtonElement) button.type = "button";
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      run();
    };
  }

  check() {
    if (this.current && !this.current.valid()) this.current.close();
  }

  close() {
    this.current?.close();
  }

  open(group: HTMLElement, username: string, owner: Owner, history: HistoryStore,
    stats: () => HTMLElement, gamesHtml: (games: LastGameEntry[]) => string, crossover: () => void) {
    const tile = group.closest(SITE.player);
    const route = location.href;
    const league = isLeagueRoom();
    const buttons = Array.from(group.children);
    const labels = buttons.map(button => this.actions.get(button)?.label());
    const valid = () => group.isConnected && !!tile && tile.contains(group) &&
      tile.querySelector(SITE.playerName)?.textContent?.trim() === username &&
      location.href === route && isLeagueRoom() === league &&
      buttons.every((button, index) => button.parentElement === group &&
        labels[index] === this.actions.get(button)?.label() &&
        (button.classList.contains(OWN.collapseButton) || button.getAttribute("data-username") === username));
    if (!valid()) return;
    owner.closeOpenModal();
    const dialog = document.createElement("dialog");
    dialog.className = "pn-touch-menu";
    dialog.setAttribute("aria-label", `Действия игрока ${username}`);
    const title = document.createElement("strong");
    title.textContent = username;
    const body = document.createElement("div");
    const key = username.toLowerCase();
    let watching = false;
    const close = () => {
      if (this.current?.close !== close) return;
      this.current = null;
      if (watching) history.unwatchProgress(key);
      dialog.remove();
      owner.unregisterModal(close);
    };
    const action = (label: string, run: () => void, dismiss = true) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.onclick = () => {
        if (this.current?.close !== close || !button.isConnected || !valid()) return close();
        if (dismiss) close();
        run();
      };
      return button;
    };
    for (const button of buttons) {
      const item = this.actions.get(button);
      if (item) {
        const choice = action(item.label(), item.run);
        if (button.classList.contains(OWN.noteButton)) body.prepend(choice);
        else body.append(choice);
      }
      if (!league) continue;
      if (button.classList.contains(OWN.statsButton)) {
        body.append(action("Статистика", () => {
          title.textContent = `Статистика · ${username}`;
          body.replaceChildren(stats());
        }, false));
      } else if (button.classList.contains(OWN.lastGamesButton)) {
        body.append(action("Последние игры", () => {
          title.textContent = `Последние игры · ${username}`;
          body.textContent = "Загрузка…";
          const paint = (games: LastGameEntry[] | null) => {
            if (this.current?.close !== close || !valid()) return close();
            if (games === null) body.textContent = "Не удалось загрузить историю игр";
            else body.innerHTML = gamesHtml(games);
          };
          watching = true;
          history.watchProgress(key, paint);
          void history.getLastGames(username).then(paint);
        }, false));
      } else if (button.classList.contains(OWN.crossoverButton)) {
        body.append(action("Пересечения", crossover));
      }
    }
    if (!body.childElementCount) return;
    const dismiss = action("Закрыть", close);
    dialog.append(title, body, dismiss);
    dialog.oncancel = dialog.onclose = close;
    this.current = { valid: () => !!valid() && dialog.isConnected, close };
    owner.registerModal(close);
    document.body.append(dialog);
    dialog.showModal();
  }
}
