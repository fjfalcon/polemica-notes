import { SITE } from "@core/selectors";

export const DIRECT_HANDOFF_TTL_MS = 45_000;
export const DIRECT_HANDOFF_KEY = "pn_direct_requeue_handoff";

/** Номер старой комнаты — только для сверки с числовым userInGame сайта. */
export function previousGameId(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** В POST /game номера в адресе может не быть. При смене комнаты источники
 * могут на мгновение разойтись — такую комнату не запоминаем. */
export function roomGameId(ifMissing?: number): number | undefined {
  const ids = [
    new URLSearchParams(location.search).get("game_id"),
    location.pathname.match(/^\/game\/(\d+)(?:\/|$)/)?.[1],
    document.querySelector(SITE.gameIdBlock)?.textContent?.match(/\d+/)?.[0],
    document.querySelector(SITE.gameIdAttr)?.getAttribute("data-game-id"),
  ].filter((id): id is string => typeof id === "string" && id !== "");
  if (!ids.length) return ifMissing;
  if (ids.some(id => !/^[1-9]\d*$/.test(id) || id !== ids[0])) return undefined;
  return previousGameId(Number(ids[0]));
}
