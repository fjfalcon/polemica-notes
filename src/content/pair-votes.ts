import type { VoteHistory } from "@core/crossover";
import { parseMatchHtml } from "./match-data";
import { resolveDayOutcome, type MatchVote } from "./match-outcome";

type Nine = "hit" | "miss" | "no-round" | "unknown";
interface MatchResult {
  color: "red" | "black";
  hit: boolean;
  nine: Nine;
}

const positive = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

/** Границы числа живых, а не «день 2» и не «ровно девять бюллетеней».
 * Девять проголосовавших при десяти живых сами по себе девятку не доказывают.
 * ПУ подтверждает жертву; ночь известна, если по ней стреляли в единственную ночь. */
export function matchPairVotes(raw: ReturnType<typeof parseMatchHtml>, myId: number, theirId: number): MatchResult | null {
  const players = raw?.data?.players;
  const votes: MatchVote[] = raw?.data?.votes;
  if (!Array.isArray(players) || !Array.isArray(votes) || myId === theirId) return null;
  const seats = new Map<number, number>();
  const ids = new Set<number>();
  for (const player of players) {
    if (!positive(player?.position) || !positive(player.player) || seats.has(player.position) || ids.has(player.player)) return null;
    seats.set(player.position, player.player);
    ids.add(player.player);
  }
  const me = players.find(p => p.player === myId);
  const them = players.find(p => p.player === theirId);
  if (!them || !me || ![0, 1, 2, 3].includes(me.role)) return null;

  const days = new Map<number, Map<number, MatchVote[]>>();
  for (const vote of votes) {
    if (!positive(vote?.day)) return null;
    if (vote.num == null || vote.num === 0) continue;
    if (!positive(vote.num) || !positive(vote.voter) || !seats.has(vote.voter) || !seats.has(vote.candidate)) return null;
    const rounds = days.get(vote.day) ?? new Map<number, MatchVote[]>();
    const round = rounds.get(vote.num) ?? [];
    round.push(vote);
    rounds.set(vote.num, round);
    days.set(vote.day, rounds);
  }

  const victim = players.find(p => p.player === raw.firstKilled);
  const nights = new Set<number>();
  if (victim && Array.isArray(raw.data.shots)) {
    for (const shot of raw.data.shots) {
      if (shot?.victim === victim.position && positive(shot.night)) nights.add(shot.night);
    }
  }
  const killedNight = nights.size === 1 ? [...nights][0] : Infinity;
  const out = new Set<number>();
  let hit = false;
  let confirmedRound = false;
  let confirmedHit = false;
  let unclearRound = false;
  let unclearHit = false;
  for (const day of [...days.keys()].sort((a, b) => a - b)) {
    if (day > killedNight) out.add(victim.position);
    for (const round of days.get(day)!.values()) {
      const voters = new Set(round.map(v => v.voter!));
      if (voters.size !== round.length) return null;
      const voted = round.some(v => v.voter === them.position && v.candidate === me.position);
      hit ||= voted;
      const upper = seats.size - out.size;
      const lower = voters.size;
      if (lower > upper || [...voters].some(seat => out.has(seat))) return null;
      if (lower > 9 || upper < 9) continue;
      if (lower === 9 && upper === 9) {
        confirmedRound = true;
        confirmedHit ||= voted;
      } else {
        unclearRound = true;
        unclearHit ||= voted;
      }
    }
    const outcome = resolveDayOutcome(votes, day);
    // При ничьей без бюллетеня исторические разборы допускают, но не доказывают попил.
    if (!outcome.tied || votes.some(v => v.day === day && v.num == null)) {
      for (const seat of outcome.departed) out.add(seat);
    }
  }
  let nine: Nine = "no-round";
  if (confirmedHit) nine = "hit";
  else if (confirmedRound && !unclearHit) nine = "miss";
  else if (unclearRound) nine = "unknown";
  return { hit, nine, color: me.role < 2 ? "black" : "red" };
}

// Живёт ровно столько, сколько сама сводка двух историй. При повторном
// наведении/клике успешные матчи остаются, сетевые ошибки можно повторить.
interface MatchCache {
  matches: Map<number, MatchResult>;
  failed: Set<number>;
  pending: Map<number, Promise<void>>;
}
const results = new WeakMap<VoteHistory, MatchCache>();
const PAGE = 25;

/** Закрытое окно может ещё ждать свой HTTP-ответ. Новое окно ждёт тот же
 * запрос; исход матча ровно один и записывается до уведомления обоих окон. */
function loadMatch(history: VoteHistory, state: MatchCache, id: number): Promise<void> {
  if (state.matches.has(id)) return Promise.resolve();
  const pending = state.pending.get(id);
  if (pending) return pending;
  state.failed.delete(id);
  const request = (async () => {
    try {
      const res = await fetch(`https://polemicagame.com/match/${id}`, {
        signal: AbortSignal.timeout(12_000), headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      const raw = res.ok ? parseMatchHtml(await res.text()) : null;
      const result = raw?.id === id ? matchPairVotes(raw, history.myId, history.theirId) : null;
      if (result) state.matches.set(id, result);
      else state.failed.add(id);
    } catch {
      state.failed.add(id);
    }
  })().finally(() => state.pending.delete(id));
  state.pending.set(id, request);
  return request;
}

export function pairVotesView(history: VoteHistory) {
  const body = document.createElement("div");
  const state: MatchCache = results.get(history) ?? { matches: new Map(), failed: new Set(), pending: new Map() };
  results.set(history, state);
  const { matches: cached, failed } = state;
  const report = document.createElement("div");
  const action = document.createElement("button");
  action.type = "button";
  body.append(report, action);
  body.style.marginTop = "8px";
  let busy = false;

  function draw() {
    const red = { hits: 0, games: 0, nineHits: 0, nineGames: 0 };
    const black = { ...red };
    let unknown = 0;
    for (const match of cached.values()) {
      const bucket = match.color === "red" ? red : black;
      bucket.games++;
      if (match.hit) bucket.hits++;
      if (match.nine === "unknown") unknown++;
      if (match.nine === "hit" || match.nine === "miss") bucket.nineGames++;
      if (match.nine === "hit") bucket.nineHits++;
    }
    const cell = (n: number, total: number) => total ? `${n}/${total} (${Math.round(100 * n / total)}%)` : "—";
    report.innerHTML = `<b>Голосовал в меня</b><div style="display:grid;grid-template-columns:auto auto auto;gap:3px 12px">
      <span></span><b>Я красный</b><b>Я чёрный</b>
      <span>В девятке</span><span>${cell(red.nineHits, red.nineGames)}</span><span>${cell(black.nineHits, black.nineGames)}</span>
      <span>За игру</span><span>${cell(red.hits, red.games)}</span><span>${cell(black.hits, black.games)}</span></div>
      Разобрано: ${cached.size} из ${history.matchIds.length}`;
    if (unknown) report.append(` · Девятка неясна: ${unknown}`);
    if (failed.size) report.append(` · Не удалось разобрать: ${failed.size}`);
    const remaining = history.matchIds.length - cached.size;
    const caption = busy ? "Считаем…" : remaining > PAGE ? `Посчитать голоса (ещё ${PAGE} игр)` : "Посчитать голоса";
    action.textContent = caption;
    action.disabled = busy;
    action.hidden = !remaining;
  }

  async function count() {
    if (busy || !body.isConnected) return;
    busy = true;
    draw();
    // Проблемные матчи повторяем после ещё не запрошенных: несколько закрытых
    // разборов не должны навсегда запереть статистику на первой странице.
    const fresh = history.matchIds.filter(id => !cached.has(id) && !failed.has(id));
    const missing = [...fresh, ...failed].slice(0, PAGE);
    for (const id of missing) {
      if (!body.isConnected) break;
      await loadMatch(history, state, id);
      if (body.isConnected) draw();
    }
    busy = false;
    if (body.isConnected) draw();
  }
  action.onclick = () => void count();
  draw();
  return { body, count };
}
