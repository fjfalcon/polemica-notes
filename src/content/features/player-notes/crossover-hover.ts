import type { Crossover } from "@core/crossover";
import { formatCrossover } from "../../crossover-view";
import { pairVotesView } from "../../pair-votes";
import type { HistoryStore } from "./history-store";
import type { ModalPort } from "./modal-port";

type ModalOwner = Pick<ModalPort, "closeOpenModal" | "registerModal" | "unregisterModal">;

/** Отдельное окно по клику: курсор можно убрать с маленькой кнопки, пока едет сеть. */
export class CrossoverDialog {
  private active: { close(): void; route: string; anchor: HTMLElement; votes: boolean } | null = null;

  check(enabled: boolean, votesEnabled = true) {
    const open = this.active;
    if (open && (!enabled || (open.votes && !votesEnabled) || !open.anchor.isConnected || open.route !== location.href)) open.close();
  }

  async open(anchor: HTMLElement, username: string, load: () => Promise<Crossover | null | undefined>, owner: ModalOwner, votes = true) {
    owner.closeOpenModal();
    const dialog = document.createElement("dialog");
    dialog.className = "pn-crossover-dialog";
    dialog.style.cssText = "position:fixed;inset:0;margin:auto;width:max-content;max-width:92vw;max-height:90vh;overflow:auto;height:fit-content;border:1px solid #5274af;border-radius:10px;padding:16px;background:#102544;color:white;font:14px/1.5 system-ui";
    const title = document.createElement("b");
    title.textContent = `Парная статистика · ${username}`;
    const content = document.createElement("div");
    content.textContent = "Считаем совместные игры…";
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "Закрыть";
    const close = () => {
      dialog.remove();
      owner.unregisterModal(close);
      if (this.active?.close === close) this.active = null;
    };
    dismiss.onclick = close;
    dialog.oncancel = close;
    dialog.onclose = close;
    dialog.append(title, content, dismiss);
    document.body.append(dialog);
    this.active = { anchor, route: location.href, close, votes };
    owner.registerModal(close);
    dialog.showModal();
    const data = await load();
    this.check(true);
    if (!dialog.isConnected) return;
    content.innerHTML = summary(data);
    if (!votes || !data?.voteHistory?.matchIds.length) return;
    const view = pairVotesView(data.voteHistory);
    content.append(view.body);
    await view.count();
  }
}

function summary(data: Crossover | null | undefined) {
  if (data === undefined) return "Не удалось определить твой профиль — открой страницу поиска игры, и он запомнится";
  return data === null ? "Не удалось посчитать пересечения" : formatCrossover(data);
}

export function crossoverHover(
  username: string, history: Pick<HistoryStore, "peekCrossover" | "peekShallowCrossover" | "getCrossover">,
  tooltip: HTMLElement, delay: number,
  current: () => boolean, votesEnabled: () => boolean, show: () => void, hide: () => void, open: () => void,
) {
  let intent: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  function cancelIntent() {
    generation++;
    if (intent !== null) clearTimeout(intent);
    intent = null;
  }
  function paint(data: Crossover | null | undefined) {
    if (!current()) return;
    tooltip.innerHTML = summary(data);
    if (votesEnabled() && data?.voteHistory?.matchIds.length) {
      const hint = document.createElement("div");
      hint.textContent = "Голоса в меня — нажми «Пересечения»";
      tooltip.append(hint);
    }
    show();
  }
  async function load() {
    const gen = generation;
    if (!current()) return;
    const data = await history.getCrossover(username);
    if (gen === generation) paint(data);
  }
  return {
    enter() {
      cancelIntent();
      show();
      const ready = history.peekCrossover(username);
      if (ready) return paint(ready);
      const shallow = history.peekShallowCrossover(username);
      tooltip.innerHTML = shallow ? formatCrossover(shallow) : "Загрузка…";
      show();
      intent = setTimeout(() => { intent = null; void load(); }, delay);
    },
    click(e: MouseEvent) {
      if (!votesEnabled()) return;
      e.stopPropagation();
      cancelIntent();
      hide();
      open();
    },
    leave() {
      cancelIntent();
      hide();
    },
  };
}
