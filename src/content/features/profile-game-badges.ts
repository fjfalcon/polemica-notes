import { onDomChange } from "@core/dom";
import { browser } from "@core/env";
import type { Feature } from "@core/feature";
import { parseMatchHtml } from "@core/match-html";
import { fetchRatingList } from "@core/polemica-api";
import { SITE } from "@core/selectors";
import { profileIdFromPath } from "./profile-crossover";

type Badge = "P" | "PRO";
const CLASS = "pn-profile-game-badge";
const cache = new Map<number, { badge: Badge; at: number }>();
const TTL = 5 * 60_000;
const PRIME_THRESHOLD = 8;

/** Текущий статус мог измениться после игры. PRO ставим только когда
 * даже с учётом всех неизвестных восьми Prime уже не набрать. */
export function classifyRoster(match: ReturnType<typeof parseMatchHtml>, id: number,
  members: ReadonlyMap<string, unknown>): Badge | null {
  if (match?.id !== id || !Array.isArray(match.players) || match.players.length !== 10) return null;
  const ids = new Set<number>();
  for (const p of match.players) {
    if (!Number.isSafeInteger(p?.id) || p.id <= 0) return null;
    ids.add(p.id);
  }
  if (ids.size !== 10) return null;
  const flags = Array.from(ids, uid => members.get(String(uid)));
  const prime = flags.filter(flag => flag === 1 || flag === true).length;
  if (prime >= PRIME_THRESHOLD) return "P";
  const nonPrime = flags.filter(flag => flag === 0 || flag === false).length;
  return flags.length - nonPrime < PRIME_THRESHOLD ? "PRO" : null;
}

let off: (() => void) | null = null;
let rows: Element[] = [];
let script: HTMLScriptElement | null = null;
let controller: AbortController | null = null;

function clearPage(): void {
  controller?.abort();
  controller = null;
  script?.remove();
  script = null;
  rows = [];
  document.querySelectorAll(`.${CLASS}`).forEach(el => el.remove());
}

interface Job { id: number; cell: Element }

function readJobs(tag: HTMLScriptElement, snapshot: Element[]): Job[] {
  let entries: unknown;
  try { entries = JSON.parse(tag.dataset.pnRatedRows ?? "[]"); } catch { return []; }
  if (!Array.isArray(entries)) return [];
  const jobs: Job[] = [];
  for (const entry of entries.slice(0, snapshot.length)) {
    if (!Number.isSafeInteger(entry?.id) || entry.id <= 0 ||
        !Number.isInteger(entry.row) || !Number.isInteger(entry.column)) continue;
    const cell = snapshot[entry.row]?.children[entry.column]?.firstElementChild;
    if (cell?.isConnected) jobs.push({ id: entry.id, cell });
  }
  return jobs;
}

function draw(cell: Element, badge: Badge): void {
  if (!cell.isConnected || cell.querySelector(`.${CLASS}`)) return;
  const el = document.createElement("img");
  el.className = CLASS;
  const prime = badge === "P";
  el.src = prime ? "/images/prime-black.svg" : "/images/subscription-star.svg";
  el.alt = prime ? "Prime" : "Рейтинг (Pro)";
  el.title = el.alt;
  el.draggable = false;
  cell.appendChild(el);
}

async function decorate(jobs: Job[], signal: AbortSignal): Promise<void> {
  const pending = jobs.filter(({ id, cell }) => {
    const hit = cache.get(id);
    if (!hit || Date.now() - hit.at >= TTL) return true;
    draw(cell, hit.badge);
    return false;
  });
  if (!pending.length) return;
  const rating = await fetchRatingList();
  if (signal.aborted) return;
  const members = new Map(rating.map(p => [String(p.user_id), p.primeMember]));
  async function worker(): Promise<void> {
    while (!signal.aborted && pending.length) {
      const { id, cell } = pending.shift()!;
      if (!cell.isConnected) continue;
      const request = new AbortController();
      const abort = () => request.abort();
      signal.addEventListener("abort", abort);
      const timeout = setTimeout(abort, 12_000);
      try {
        const res = await fetch(`https://polemicagame.com/match/${id}`, { signal: request.signal });
        if (!res.ok) continue;
        const badge = classifyRoster(parseMatchHtml(await res.text()), id, members);
        if (!badge || signal.aborted || !cell.isConnected) continue;
        cache.set(id, { badge, at: Date.now() });
        if (cache.size > 200) cache.delete(cache.keys().next().value!);
        draw(cell, badge);
      } catch { /* Нет состава — оставляем исходную «Лигу». */ }
      finally {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
      }
    }
  }
  await Promise.all([worker(), worker()]);
}

function sync(): void {
  const path = location.pathname;
  const profile = path === "/profile" || path === "/profile/" || profileIdFromPath(path) !== null;
  const root = profile && document.querySelector(SITE.profileGamesRoot);
  const current = root ? Array.from(root.querySelectorAll(SITE.profileGamesBodyRow)) : [];
  if (current.length === rows.length && current.every((row, i) => row === rows[i])) return;
  clearPage();
  if (!current.length) return;
  rows = current;
  const tag = document.createElement("script");
  script = tag;
  tag.src = browser.runtime.getURL("profile-games-page.js");
  tag.onload = () => {
    tag.remove();
    if (script !== tag) return;
    script = null;
    // Vue мог сменить страницу, пока загружался зонд: его индексы тогда
    // относятся к другой десятке. Перечитываем уже смонтированные строки.
    sync();
    if (rows !== current) return;
    const jobs = readJobs(tag, current);
    if (!jobs.length) return;
    const batch = new AbortController();
    controller = batch;
    void decorate(jobs, batch.signal)
      .catch(() => { /* рейтинг недоступен */ })
      .finally(() => {
        if (controller === batch) controller = null;
      });
  };
  tag.onerror = () => { tag.remove(); if (script === tag) script = null; };
  (document.head || document.documentElement).appendChild(tag);
}

export const profileGameBadgesFeature: Feature = {
  id: "profile-game-badges",
  settingKey: null,
  enable() {
    off = onDomChange(sync);
    sync();
  },
  disable() {
    off?.();
    off = null;
    clearPage();
    cache.clear();
  },
};
