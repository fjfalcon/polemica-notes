import { SITE } from "@core/selectors";
import { lobbyPlayerKey } from "@shared/lobby-player-key";

type Lobby = { players?: Array<{ id?: number | string; username?: string }> };
interface ListVm {
  $options: { name?: string };
  $children: ListVm[];
  _computedWatchers?: Record<string, { getter: (this: ListVm) => Lobby[]; dirty: boolean }>;
  page: number;
  tab: string;
  totalPages: number;
  checkLobbyVisibility(lobby: Lobby): boolean;
  $forceUpdate(): void;
  $watch(read: () => boolean, callback: (outside: boolean) => void): () => void;
  $watch(read: "lobbyList", callback: () => void): () => void;
}

function findList(): ListVm | undefined {
  const app = document.querySelector<Element & { __vue__?: ListVm }>(SITE.vueRoot)?.__vue__;
  const queue = app ? [app] : [];
  for (let i = 0; i < queue.length && i < 3000; i++) {
    const vm = queue[i];
    if (vm.$options.name === "LobbyList") return vm;
    queue.push(...vm.$children);
  }
}

/** У сайта цепочка: штатный поиск по названию → filteredLobbyList → slice страницы.
 * Оборачиваем только вычисление отображаемого списка, не меняя ни prop, ни составы.
 * Поэтому обновления сайта, кнопки входа и выбор трансляции остаются штатными. */
export function attachLobbyFilter(form: HTMLElement): void {
  const input = form.querySelector("input");
  if (!input) return;
  let query = "";
  let encoded: string | undefined;
  let matched = new Set<string>();
  let detach: (() => void) | undefined;
  let refresh: ((resetPage: boolean) => void) | undefined;
  function apply(event: Event): void {
    const next = input!.value.trim().toLowerCase();
    if (!next) {
      detach?.();
      event.preventDefault();
      return;
    }
    if (!refresh) {
      const vm = findList();
      const watchers = vm?._computedWatchers;
      if (!vm || !watchers?.filteredLobbyList || !watchers.pagedLobbyList || !watchers.totalPages ||
          typeof vm.checkLobbyVisibility !== "function") return;
      const filtered = watchers.filteredLobbyList;
      const original = filtered.getter;
      const initialPage = vm.page;
      const initialTab = vm.tab;
      filtered.getter = function () {
        const all = original.call(this);
        return all.filter(lobby => this.checkLobbyVisibility(lobby) && lobby.players?.some(player => {
          if (player.username?.toLowerCase().includes(query)) return true;
          return !!player.username && matched.has(lobbyPlayerKey(player.id, player.username));
        }));
      };
      const invalidate = () => {
        filtered.dirty = watchers.pagedLobbyList.dirty = watchers.totalPages.dirty = true;
        vm.$forceUpdate();
      };
      // Следим за выходом за границу, а не за одним totalPages: расширение
      // запроса инвалидирует computed вне реактивности. Число страниц может
      // вернуться к прежнему значению у watcher, пока игрок уже на второй.
      const offPages = vm.$watch(() => vm.page > Math.max(1, vm.totalPages), outside => {
        if (outside) vm.page = Math.max(1, vm.totalPages);
      });
      const offRoster = vm.$watch("lobbyList", () => form.dispatchEvent(new Event("pn-lobby-roster")));
      refresh = resetPage => {
        if (resetPage) vm.page = 1;
        invalidate();
        if (vm.page > Math.max(1, vm.totalPages)) vm.page = Math.max(1, vm.totalPages);
      };
      detach = () => {
        offPages();
        offRoster();
        filtered.getter = original;
        invalidate();
        vm.page = vm.tab === initialTab ? Math.max(1, Math.min(initialPage, vm.totalPages)) : 1;
        query = "";
        encoded = undefined;
        matched.clear();
        refresh = detach = undefined;
      };
    }
    const resetPage = next !== query;
    const keys = form.dataset.pnAliasPlayers;
    const changed = keys !== encoded;
    if (changed) {
      encoded = keys;
      matched.clear();
      try {
        const list: unknown = keys && JSON.parse(keys);
        if (Array.isArray(list)) matched = new Set(list.filter(k => typeof k === "string"));
      } catch { /* Недоверенный DOM: обычный поиск продолжает работать. */ }
    }
    query = next;
    if (resetPage || changed) refresh(resetPage);
    event.preventDefault(); // Фильтр применён; отдельная выдача не нужна.
  }
  form.addEventListener("pn-lobby-filter", apply);
  form.addEventListener("pn-lobby-release", () => {
    form.removeEventListener("pn-lobby-filter", apply);
    detach?.();
  }, { once: true });
}

const form = document.currentScript?.parentElement;
if (form?.classList.contains("pn-lobby-player-search")) attachLobbyFilter(form);
