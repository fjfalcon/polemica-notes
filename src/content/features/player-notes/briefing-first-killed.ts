import { fetchFirstPage } from "@core/crossover";
import { fetchFirstKilled } from "@core/match-brief";
import { SITE } from "@core/selectors";
import { gameRouteKey, isGameRoomPath } from "@shared/routes";

function briefingKey(): string | null {
  if (!isGameRoomPath(location.pathname)) return null;
  const current = document.querySelector(SITE.substageCurrent)?.textContent?.trim();
  // Роллер: «Ночь | Знакомство мафии». Следующая фаза уже есть в DOM.
  if (!current || !/^(?:(?:ночь|night)\s*\|\s*)?(?:знакомство мафии|mafia's familiarity)$/i.test(current)) return null;
  return gameRouteKey(location);
}

export class BriefingFirstKilled {
  private key: string | null = null;
  private results = new Map<number, boolean>();
  private pending = new Set<number>();
  private retryAt = new Map<number, number>();

  constructor(private readonly playerId: (nick: string) => number | string | undefined,
    private readonly allowed: () => boolean) {}

  clear() {
    if (this.key === null) return;
    this.key = null;
    this.results.clear();
    this.pending = new Set();
    this.retryAt.clear();
    document.querySelectorAll(".pn-briefing-pu").forEach(el => el.remove());
  }

  /** Микрозадача общего наблюдателя: надпись не остаётся на следующую фазу. */
  checkPhase() {
    if (this.key !== null && (!this.allowed() || this.key !== briefingKey())) this.clear();
  }

  sync() {
    const key = this.allowed() ? briefingKey() : null;
    if (key !== this.key) this.clear();
    if (!key) return;
    this.key = key;
    for (const tile of document.querySelectorAll<HTMLElement>(SITE.seatedPlayer)) {
      const nick = tile.querySelector(SITE.playerName)?.textContent?.trim();
      const id = nick ? Number(this.playerId(nick)) : NaN;
      const marker = tile.querySelector(".pn-briefing-pu");
      if (!this.results.get(id)) marker?.remove();
      else if (!marker) {
        const badge = document.createElement("span");
        badge.className = "pn-briefing-pu";
        badge.textContent = "БЫЛ ПУ";
        badge.style.cssText = "position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);pointer-events:none;z-index:4;white-space:nowrap;background:#201700df;color:#ffe074;border-radius:6px;padding:3px 9px;font:bold 16px/1.3 system-ui";
        tile.append(badge);
      }
      if (Number.isSafeInteger(id) && id > 0 && !this.results.has(id) && !this.pending.has(id) &&
          this.pending.size < 3 && Date.now() >= (this.retryAt.get(id) ?? 0)) {
        void this.load(id);
      }
    }
  }

  private async load(id: number) {
    const pending = this.pending;
    pending.add(id);
    const currentId = Number(new URLSearchParams(location.search).get("game_id"));
    try {
      const history = await fetchFirstPage(id, 8);
      this.checkPhase();
      if (this.pending !== pending || !history) return;
      // История приходит от свежих к старым, судейства уже отсеяны парсером.
      let previous = history.rows.find(game => game.id !== currentId);
      if (!previous && history.total > 8) {
        const deeper = await fetchFirstPage(id);
        this.checkPhase();
        previous = deeper?.rows.find(game => game.id !== currentId);
      }
      if (!previous || this.pending !== pending) return;
      const first = await fetchFirstKilled(previous.id);
      if (this.pending === pending && first !== undefined) this.results.set(id, first === id);
    } finally {
      if (this.pending === pending) {
        pending.delete(id);
        this.retryAt.set(id, Date.now() + 30_000);
        this.sync(); // перечитать текущих владельцев плиток, а не рисовать по старой ссылке
      }
    }
  }
}
