import { SITE } from "@core/selectors";

interface Game {
  id: number;
  type: string;
  game_mode?: { value: string };
  mmr?: { mmr_diff?: number } | null;
}

interface VNode {
  key?: string;
  elm?: Element;
  children?: VNode[];
}

/** У <tr> нет href. Берём ID именно смонтированной строки Vue, а не угадываем
 * по дате, MMR или номеру страницы (при загрузке сайт оставляет старую таблицу). */
export function readRatedRows(root: Element): { row: number; column: number; id: number }[] {
  const vm = (root as Element & { __vue__?: {
    readyList?: Game[]; columns?: { key: string }[]; _vnode?: VNode;
  } }).__vue__;
  if (!Array.isArray(vm?.readyList) || !Array.isArray(vm.columns) || !vm._vnode) return [];
  const column = vm.columns.findIndex(c => c.key === "game_mode");
  if (column < 0) return [];
  const rows = Array.from(root.querySelectorAll(SITE.profileGamesBodyRow));
  const result: { row: number; column: number; id: number }[] = [];
  function visit(node: VNode): void {
    const row = node.elm ? rows.indexOf(node.elm) : -1;
    if (row >= 0) {
      const game = vm?.readyList?.[row];
      if (game?.type === "match" && game.game_mode?.value === "league" &&
          Number.isFinite(game.mmr?.mmr_diff) && Number.isSafeInteger(game.id) && game.id > 0 &&
          node.key === `profile-game-row-${game.id}-${row}`) {
        result.push({ row, column, id: game.id });
      }
      return;
    }
    node.children?.forEach(visit);
  }
  visit(vm._vnode);
  return result;
}

// Однократный ответ на самом теге. Никаких постоянных хуков в мире страницы.
const script = document.currentScript;
const root = document.querySelector(SITE.profileGamesRoot);
if (script instanceof HTMLScriptElement && root) {
  script.dataset.pnRatedRows = JSON.stringify(readRatedRows(root));
}
