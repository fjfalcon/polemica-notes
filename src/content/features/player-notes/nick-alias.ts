/**
 * Свой ник игрока на страницах сайта (просьба владельца 22.10.2026).
 *
 * ТЕКСТ САЙТА НЕ ТРОГАЕМ НИКОГДА. Ник в плитке, в «Участниках», в профиле и
 * в таблице разбора читают по textContent больше десятка мест: ключ заметки,
 * сторож пересадки, метки ролей, «Сводка стола», длины ников, аватарки
 * «Участников», ссылки разбора. Любой лишний символ внутри узла — чужая
 * заметка в тултипе или вечный цикл перекраски. Поэтому свой ник — это
 * data-атрибут на узле ника, а показывает его CSS-псевдоэлемент (notes.css):
 *  • data-pn-alias — «замена» (плитка в игре): текст сайта схлопнут
 *    font-size:0, свой ник — ::before; настоящий ник — в title;
 *  • data-pn-alias-suffix — «Ник (свой)» (списки, профиль, разбор) — ::after.
 * Текст псевдоэлемента не входит в textContent. Для градиента с эмодзи
 * syncNickEmoji обновляет фрагменты по тому же правилу.
 * Запись идемпотентна (сравнение перед записью, инвариант §4).
 */
import { onDomChangeImmediate } from "@core/dom";
import { syncNickEmoji } from "@core/nick-emoji";
import { watchStreamState } from "@core/stream-state";
import { SITE } from "@core/selectors";
import { aliasFrom, buildAliasIndex, type AliasIndex, type NotesMap } from "@core/notes-store";
import { aliasPolicy, type AliasPolicy } from "@shared/alias-policy";
import { isStreaming } from "@core/stream-state";
import type { Settings } from "@shared/types";

export const ALIAS_ATTR = "data-pn-alias";
export const ALIAS_SUFFIX_ATTR = "data-pn-alias-suffix";
/** Чей это свой ник: сторож пересадки сверяет с видимым ником, как у цвета. */
export const ALIAS_FOR_ATTR = "data-pn-alias-for";
/** Метка «title поставили мы» — снимаем только свой. */
const ALIAS_TITLE_ATTR = "data-pn-alias-title";

export type AliasMode = "replace" | "suffix";

function setAttr(el: Element, name: string, value: string | null): void {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

/**
 * Поставить или снять свой ник на узле ника сайта. alias пустой или совпал
 * с ником (без учёта регистра) — снять.
 */
export function setNickAlias(el: HTMLElement, alias: string, owner: string, mode: AliasMode): void {
  const show = !!alias && !!owner && alias.toLowerCase() !== owner.toLowerCase();
  setAttr(el, ALIAS_ATTR, show && mode === "replace" ? alias : null);
  setAttr(el, ALIAS_SUFFIX_ATTR, show && mode === "suffix" ? alias : null);
  setAttr(el, ALIAS_FOR_ATTR, show ? owner : null);
  syncNickEmoji(el);
  // По наведению: в замене — настоящий ник; в суффиксе — «Ник (свой)»
  // целиком (в списках он обрезается многоточием, чтобы не переносить строку).
  if (show) {
    if (!el.hasAttribute("title") || el.hasAttribute(ALIAS_TITLE_ATTR)) {
      setAttr(el, "title", mode === "replace" ? owner : `${owner} (${alias})`);
      setAttr(el, ALIAS_TITLE_ATTR, "1");
    }
  } else if (el.hasAttribute(ALIAS_TITLE_ATTR)) {
    el.removeAttribute("title");
    el.removeAttribute(ALIAS_TITLE_ATTR);
  }
}

function clearNode(el: HTMLElement): void {
  setNickAlias(el, "", "", "suffix");
}

/**
 * Сторож пересадки: сайт двигает игроков между плитками, и свой ник прежнего
 * жильца не должен достаться новому. Видимый ник не совпал с владельцем —
 * снимаем (правильный вернётся обычным проходом).
 */
export function sweepStaleAliases(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>(`[${ALIAS_FOR_ATTR}]`).forEach((el) => {
    const nick = el.textContent?.trim() || "";
    if (nick && el.getAttribute(ALIAS_FOR_ATTR) !== nick) clearNode(el);
  });
}

/** Снять все свои ники (выключение фичи/статистики). */
export function clearAllAliases(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>(`[${ALIAS_FOR_ATTR}]`).forEach(clearNode);
  if (root === document) setReviewAliasResolver(null);
}

/**
 * Свой ник по id (приоритет — вечный) и/или нику для строк сайтовых списков.
 * Индекс кэшируется на секунду — тот же подход, что у индекса цветов: строка
 * «Участников» без кэша сканировала бы всю карту заметок на каждом проходе.
 */
export class AliasResolver {
  private cache: { at: number; safe: boolean; index: AliasIndex } | null = null;

  /**
   * @param policy какие свои ники видны на страницах (@shared/alias-policy):
   *   тумблеры попапа и идущий эфир OBS. "none" — резолвер отвечает пустым,
   *   "safe" — без помеченных «Осуждёнка».
   */
  constructor(
    private readonly notes: () => NotesMap,
    readonly policy: () => AliasPolicy = () => "all",
    private readonly live: () => boolean = () => false,
  ) {}

  /** Политика из настроек и эфира OBS (неизвестный эфир при интеграции — эфир). */
  static forSettings(notes: () => NotesMap, settings: () => Partial<Settings>): AliasResolver {
    const live = () => isStreaming(settings().obs_enabled === true);
    return new AliasResolver(notes, () => aliasPolicy(settings(), live()), live);
  }

  /** Окнам в кадре: прятать ли осуждёнку (эфир и страницы её не показывают). */
  maskCondemned(): boolean {
    return this.live() && this.policy() !== "all";
  }

  reset(): void {
    this.cache = null;
  }

  aliasFor(id: string | number | null | undefined, nick: string | null | undefined, strict = false): string {
    const policy = this.policy();
    if (policy === "none") return "";
    const safe = policy === "safe";
    const now = Date.now();
    if (!this.cache || this.cache.safe !== safe || now - this.cache.at >= 1000) {
      this.cache = { at: now, safe, index: buildAliasIndex(this.notes(), safe) };
    }
    return aliasFrom(this.cache.index, id, nick, strict);
  }
}

/** Ссылка на профиль, которой match-stats оборачивает ник в ячейке разбора. */
const MATCH_PROFILE_LINK = "a.pn-profile-link";

// Shadow DOM не сканируется из document. Владельцем заметок и политики
// эфира остаётся player-notes; полный вид держит только подписку на обновление.
let reviewAliasResolver: AliasResolver | null = null;
const reviewAliasListeners = new Set<() => void>();

function setReviewAliasResolver(resolver: AliasResolver | null): void {
  reviewAliasResolver = resolver;
  for (const refresh of reviewAliasListeners) refresh();
}

export function watchMatchReviewAliases(root: ParentNode): { refresh: () => void; dispose: () => void } {
  const refresh = (): void => {
    for (const el of root.querySelectorAll<HTMLElement>("[data-pn-review-name]")) {
      const nick = el.textContent?.trim() || "";
      const id = el.dataset.pnReviewName;
      // aliasFor(id, nick, true) всё ещё имеет легаси-фолбэк по нику.
      // На новых строках с двумя источниками имени он мог бы приклеить
      // заметку тёзки. Без подтверждённого ключа u:<id> ничего не показываем.
      const aliasById = id ? reviewAliasResolver?.aliasFor(id, null, true) ?? "" : "";
      setNickAlias(el, aliasById, nick, "suffix");
      const alias = el.getAttribute(ALIAS_SUFFIX_ATTR);
      const former = el.dataset.pnReviewFormer;
      setAttr(el, "title", `${nick}${alias ? ` (${alias})` : ""}${former ? ` · В матче: ${former}` : ""}`);
    }
  };
  reviewAliasListeners.add(refresh);
  return { refresh, dispose: () => { reviewAliasListeners.delete(refresh); } };
}

/**
 * Таблица разбора матча (/match/<id>). Ячейки ников — разметка сайта
 * (`cell player username`), заголовок строки (`.title`) — не игрок.
 *  • Свой ник ставим на НАШУ ссылку профиля, если match-stats её поставил:
 *    его CSS гасит `div.cell.player::after` (ревью 22.10.2026, В1) — на
 *    ячейке суффикс не виден. Без ссылки (разбор выключен) — на ячейку.
 *  • Игрок — по id из этой ссылки (вечный); без id — только точный
 *    легаси-ключ: таблица ник→свой ник по истории ников выдавала бы чужой.
 */
export function applyMatchAliases(resolver: AliasResolver): void {
  setReviewAliasResolver(resolver);
  document
    .querySelectorAll<HTMLElement>(`${SITE.statsTable} ${SITE.statsUsernameCell}:not(${SITE.statsTitleCell})`)
    .forEach((cell) => {
      const link = cell.querySelector<HTMLAnchorElement>(MATCH_PROFILE_LINK);
      const target = link ?? cell;
      if (link) clearNode(cell); // ссылка появилась после нас — со старого места снимаем
      const nick = target.textContent?.trim() || "";
      if (!nick) return;
      const id = (link?.getAttribute("href") || "").match(/\/profile\/(\d+)/)?.[1] ?? null;
      setNickAlias(target, resolver.aliasFor(id, nick, true), nick, "suffix");
    });
}

/**
 * Немедленная реакция на смену ника (Vue меняет nodeValue или textContent):
 * обычные подписчики characterData не получают, и до прохода (≤2 с) новый
 * игрок плитки носил бы свой ник прежнего (ревью 22.10.2026, С1). Снимаем
 * чужой псевдоним и обновляем видимые части ника до отрисовки кадра.
 */
export function watchAliasText(): () => void {
  return onDomChangeImmediate((mutations) => {
    for (const m of mutations) {
      let el: HTMLElement | null | undefined;
      if (m.type === "characterData") {
        el = m.target.parentElement?.closest<HTMLElement>(`[${ALIAS_FOR_ATTR}], [data-pn-nick-color]`);
      } else if (m.type === "childList" && m.target instanceof HTMLElement) {
        // textContent меняет детей самого узла. Не обходим предков для всех
        // childList документа, включая анимации, чат и свои панели.
        if (m.target.hasAttribute(ALIAS_FOR_ATTR) || m.target.hasAttribute("data-pn-nick-color")) el = m.target;
      }
      if (!el) continue;
      const nick = el.textContent?.trim() || "";
      if (el.hasAttribute(ALIAS_FOR_ATTR) && el.getAttribute(ALIAS_FOR_ATTR) !== nick) clearNode(el);
      else syncNickEmoji(el);
    }
  });
}

/**
 * Все источники перерисовки своих ников одной подпиской: смена текста ника
 * на месте (снять сразу) и начало/конец эфира OBS (осуждёнка и тумблер
 * «во время эфира»). Возвращает общую отписку.
 */
export function watchAliasSources(onStreamChange: () => void, obsEnabled: () => boolean): () => void {
  const offText = watchAliasText();
  const offStream = watchStreamState(onStreamChange, obsEnabled);
  return () => {
    offText();
    offStream();
  };
}

/**
 * Свой ник на ВСЕХ плитках стола — и на тех, где наших кнопок нет (все
 * выключены, камеры нет): обход по кнопкам их пропускал до прохода в 2 с
 * (ревью 22.10.2026, Н1). Замена — только при уверенной привязке
 * (displayAlias), на эфире осуждёнка не показывается.
 */
export function applyTileAliases(
  resolver: AliasResolver,
  keys: { displayAlias(nick: string, hideCondemned: boolean): string },
): void {
  const policy = resolver.policy();
  document.querySelectorAll<HTMLElement>(SITE.player).forEach((tile) => {
    const el = tile.querySelector<HTMLElement>(SITE.playerName);
    const nick = el?.textContent?.trim() || "";
    if (!el || !nick) return;
    setNickAlias(el, policy === "none" ? "" : keys.displayAlias(nick, policy === "safe"), nick, "replace");
  });
}
