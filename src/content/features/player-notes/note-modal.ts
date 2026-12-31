/**
 * Окно «Заметка об игроке»: текст, метка, цвет ника и раскрытая палитра.
 *
 * Вынесено из player-notes.ts (арх-ревью 28.08.2026) после того, как данные
 * получили своего владельца (./notes-model) — до этого диалогу пришлось бы
 * отдавать два десятка методов менеджера.
 *
 * Пользовательские данные (текст заметки, ник, цвет) попадают в разметку
 * САЙТА, поэтому окно строится узлами: textContent и createElement, без
 * innerHTML с подстановкой. Проверено тестом: ник вида «<img onerror=…>» не
 * рождает узла.
 */
import { log } from "@core/log";
import {
  idKey,
  isIdKey,
  isSafeNoteKey,
  MAX_ALIAS,
  MAX_OWN_NOTE_TEXT,
  mergeNickKeysIntoId,
  NOTES_VERSION,
  nickWithAlias,
  normalizeAlias,
  withNickHistory,
  type NoteRecord,
} from "@core/notes-store";
import { TAG_PRESETS } from "./tag-palette";

const VERSION = NOTES_VERSION;
import { redactNick } from "@shared/redact";
import type { ModalPort } from "./modal-port";
import { fitNoteDialog } from "./modal-viewport";

export function showNoteModal(port: ModalPort, username: string): void {
  const touch = window.matchMedia?.("(pointer: coarse)")?.matches === true;
  // Оверлей (затемнение + клик мимо окна закрывает). Класс нужен для очистки в disable().
  const overlay = document.createElement("div");
  overlay.className = "polemica-note-modal";
  overlay.style.cssText = `
    position: fixed; inset: 0; z-index: 10000;
    background: rgba(0, 0, 0, 0.5);
    display: flex; align-items: center; justify-content: center;
  `;

  const modal = document.createElement("div");
  /**
   * max-height + overflow ОБЯЗАТЕЛЬНЫ. С 8.1.49 в окне две строки палитры
   * (метка и цвет ника), и на невысоком экране кнопки «Сохранить» уезжали
   * за нижний край без всякой возможности доскроллить: со стороны это
   * выглядело как «кнопки сохранения нет вообще» (жалоба 29.07.2026).
   */
  modal.style.cssText = `
    background: rgba(11, 27, 57, 0.97);
    padding: 20px; border-radius: 8px; min-width: 320px; max-width: 90vw;
    max-height: 90vh; overflow-y: auto;
    border: 1px solid rgba(79, 129, 245, 0.3);
    box-shadow: 0 0 20px rgba(0, 0, 0, 0.5);
  `;

  // Идёт эфир и осуждёнку прячут: окно в кадре тоже её не показывает (Б4).
  // Не снимок: эфир может начаться при открытом окне (Н5).
  const masked = (): boolean => port.maskCondemned?.() === true;
  const titleFor = (alias: string | undefined, condemned: boolean): string =>
    `Заметка для игрока ${masked() && condemned ? username : nickWithAlias(username, alias)}`;
  const resolvedNote = () => {
    const id = port.model.keys.userId(username);
    return (id === undefined ? undefined : mergeNickKeysIntoId(port.model.notes, username, id)?.record)
      ?? port.model.keys.get(username);
  };
  const opened = resolvedNote();
  const combined = typeof opened === "string" ? undefined : opened;
  const openedCondemned = !!opened && typeof opened !== "string" && opened.aliasCondemned === true;
  const title = document.createElement("h3");
  const openedAlias = combined ? normalizeAlias(combined.alias) ?? "" : port.model.keys.alias(username);
  title.textContent = titleFor(openedAlias, openedCondemned);
  title.style.cssText = "margin: 0 0 15px 0; color: white; font-size: 16px;";

  // Прежние ники: заметка живёт на вечном id, а человек мог переименоваться
  // — без этой строки узнать его было бы не по чему.
  const formerNicks = port.model.keys.formerNicks(username);
  const former = document.createElement("div");
  if (formerNicks.length > 0) {
    former.textContent = `Раньше играл как: ${formerNicks.join(", ")}`;
    former.style.cssText =
      "margin: -8px 0 12px 0; color: rgba(255,255,255,.65); font-size: 12px;";
  }

  // Свой ник: как ты называешь игрока. В игре — вместо ника сайта, в
  // списках и профиле — «Ник (свой)». Только отображение, ключом не служит.
  const aliasLabel = document.createElement("div");
  aliasLabel.textContent = "Свой ник (видно только вам)";
  aliasLabel.style.cssText = "color: rgba(255,255,255,.7); font-size: 12px; margin-bottom: 6px;";
  const aliasInput = document.createElement("input");
  aliasInput.type = masked() && openedCondemned ? "password" : "text";
  aliasInput.maxLength = MAX_ALIAS;
  aliasInput.placeholder = username;
  aliasInput.value = openedAlias;
  aliasInput.autocomplete = "off";
  aliasInput.spellcheck = false;
  // «Осуждёнка»: свой ник не для эфира — на трансляции прячется (если в
  // попапе включено «не показывать осуждёнку на эфире»), вне её виден.
  const condemnedBox = document.createElement("input");
  condemnedBox.type = "checkbox";
  condemnedBox.checked = openedCondemned;
  const condemnedLabel = document.createElement("label");
  condemnedLabel.title =
    "Не показывать этот ник на эфире (вне эфира он виден). Эфир расширение узнаёт от OBS — нужна интеграция OBS";
  condemnedLabel.style.cssText =
    "display:flex;align-items:center;gap:6px;color:rgba(255,255,255,.75);font-size:12px;" +
    "margin:-6px 0 12px;cursor:pointer;user-select:none;";
  condemnedLabel.append(condemnedBox, document.createTextNode("Осуждёнка — не показывать на эфире (через интеграцию OBS)"));
  // На эфире само поле — точками; «показать» — осознанное действие стримера.
  const revealBtn = document.createElement("button");
  revealBtn.type = "button";
  revealBtn.textContent = "показать";
  revealBtn.hidden = !(masked() && openedCondemned);
  revealBtn.style.cssText =
    "margin:-6px 0 12px;padding:2px 8px;color:#fff;border:none;border-radius:6px;cursor:pointer;" +
    "font-size:11px;background:rgba(255,255,255,.12);";
  revealBtn.addEventListener("click", () => {
    aliasInput.type = "text";
    revealBtn.hidden = true;
  });
  aliasInput.style.cssText = `
    width: 100%; margin-bottom: 12px; box-sizing: border-box;
    background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 4px; color: white; padding: 6px 8px; font-size: 13px;
  `;

  const textarea = document.createElement("textarea");
  // Потолок ввода = потолок хранения (ревью 27.08.2026): раньше поле
  // принимало сколько угодно, а координатор молча резал при записи.
  textarea.maxLength = MAX_OWN_NOTE_TEXT;
  textarea.value = combined?.text ?? port.model.keys.text(username);
  textarea.style.cssText = `
    width: 100%;
    min-height: 100px;
    margin-bottom: 15px;
    background: rgba(255, 255, 255, 0.1);
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 4px;
    color: white;
    padding: 8px;
    resize: vertical;
    box-sizing: border-box;
  `;

  // ── выбор цветной метки и цвета ника (общая палитра) ──
  let selectedTag = combined?.tag ?? port.model.keys.tag(username);
  // Цвет читаем сырым (мимо nick_colors_enabled): в диалоге видно и
  // редактируется то, что реально лежит в записи.
  let selectedNickColor = combined?.nickColor ?? port.model.keys.rawNickColor(username);

  const mkLabel = (text: string): HTMLDivElement => {
    const label = document.createElement("div");
    label.textContent = text;
    label.style.cssText = "color: rgba(255,255,255,.7); font-size: 12px; margin-bottom: 6px;";
    return label;
  };
  const tagLabel = mkLabel("Метка (рамка плитки)");
  const nickColorLabel = mkLabel("Цвет ника");

  // Обе строки делят одну палитру (пресеты + свои цвета): удаление своего
  // цвета ПКМ обязано перерисовать обе, поэтому rebuild-ы собраны в список.
  const paletteRebuilds: Array<() => void> = [];
  const rebuildAll = () => paletteRebuilds.forEach((r) => r());

  const makePaletteRow = (
    getSel: () => string,
    setSel: (css: string) => void,
  ): HTMLDivElement => {
    const row = document.createElement("div");
    row.className = "pn-palette";
    row.style.cssText = "display: flex; gap: 8px; margin-bottom: 15px; flex-wrap: wrap;";

    const makeSwatch = (css: string, name: string, custom: boolean): HTMLButtonElement => {
      const sw = document.createElement("button");
      sw.dataset.css = css;
      sw.title = custom ? `${name} (ПКМ — удалить)` : name;
      sw.style.cssText = `
        width: 24px; height: 24px; border-radius: 50%; cursor: pointer; padding: 0;
        border: 1px solid rgba(255,255,255,.3); flex: 0 0 auto;
        background: ${css || "transparent"};
        outline: ${css === getSel() ? "2px solid #fff" : "2px solid transparent"};
        outline-offset: 2px; display: flex; align-items: center; justify-content: center;
      `;
      if (!css) {
        sw.textContent = "✕"; // «нет»
        sw.style.color = "rgba(255,255,255,.6)";
      }
      sw.addEventListener("click", () => {
        setSel(css);
        rebuildAll();
      });
      if (custom) {
        sw.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          // Подтверждение обязательно: ПКМ легко нажать случайно, а свой
          // цвет потом не восстановить — его нет в пресетах.
          if (!port.confirmRemoveCustomTag(css)) return;
          port.model.removeCustomTag(css);
          if (selectedTag === css) selectedTag = "";
          if (selectedNickColor === css) selectedNickColor = "";
          rebuildAll();
        });
      }
      return sw;
    };

    const rebuild = () => {
      row.replaceChildren();
      for (const { css, name } of TAG_PRESETS) row.appendChild(makeSwatch(css, name, false));
      for (const css of port.model.customTags) row.appendChild(makeSwatch(css, "свой цвет", true));

      /**
       * Кнопка «+» — выбрать свой цвет и сохранить в палитру.
       *
       * Инпут лежит ПОВЕРХ кнопки (прозрачный, во всю её площадь), клик
       * попадает прямо в него. Раньше кнопка звала `picker.click()` у
       * инпута размером 0×0 с pointer-events:none — Firefox считает такой
       * элемент невидимым и системную палитру для него не открывает:
       * кнопка нажималась, а окно выбора цвета не появлялось.
       */
      const wrap = document.createElement("span");
      wrap.style.cssText =
        "position: relative; width: 24px; height: 24px; flex: 0 0 auto; display: inline-block;";
      wrap.title = "Добавить свой цвет";

      const add = document.createElement("span");
      add.textContent = "+";
      add.style.cssText = `
        position: absolute; inset: 0; border-radius: 50%;
        border: 1px dashed rgba(255,255,255,.4); background: transparent; color: #fff;
        font-size: 15px; line-height: 1; display: grid; place-items: center;
        pointer-events: none;
      `;

      const picker = document.createElement("input");
      picker.type = "color";
      picker.value = "#3b82f6";
      // Инпут кликабелен и «видим» для браузера (нулевой прозрачности, но
      // с реальными размерами) — рисует его собой лежащая под ним кнопка.
      picker.style.cssText = `
        position: absolute; inset: 0; width: 100%; height: 100%;
        opacity: 0; cursor: pointer; padding: 0; border: none; background: none;
      `;
      picker.addEventListener("change", () => {
        const c = picker.value;
        if (c && !port.model.customTags.includes(c) && !TAG_PRESETS.some((p) => p.css === c)) {
          // Через модель, а не мутацией массива из геттера: владелец палитры
          // один, и его дубль-защита должна работать на боевом пути, а не
          // только в тесте (adversarial 28.08.2026).
          // Добавление — ИНТЕНТ через модель: она отправляет его координатору,
          // и цвет соседней вкладки не затирается (внешний аудит 28.08.2026).
          void port.model.addCustomTag(c).then((ok) => {
            // Молчаливый провал записи оставлял цвет только в памяти: после
            // перезагрузки он исчезал (аудит безопасности, находка 8).
            if (!ok) port.toast("Не удалось сохранить цвет в палитру", true);
          });
        }
        setSel(c);
        rebuildAll();
      });
      wrap.append(add, picker);
      row.append(wrap);
    };
    paletteRebuilds.push(rebuild);
    rebuild();
    return row;
  };

  const tagRow = makePaletteRow(
    () => selectedTag,
    (css) => {
      selectedTag = css;
    },
  );
  const nickColorRow = makePaletteRow(
    () => selectedNickColor,
    (css) => {
      selectedNickColor = css;
    },
  );

  // На телефоне обе палитры могут занять целый экран. Текущий выбор
  // виден и в закрытом виде, кнопки сохранения прямо под полями.
  const palette = (label: HTMLElement, row: HTMLElement, selected: () => string): Node[] => {
    if (!touch) return [label, row];
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const sample = document.createElement("span");
    summary.append(label.textContent ?? "", sample);
    const update = () => {
      sample.style.background = selected() || "transparent";
      sample.textContent = selected() ? "" : "✕";
    };
    paletteRebuilds.push(update);
    update();
    details.append(summary, row);
    return [details];
  };

  let protectedInput = openedCondemned;
  /** Пометка на диске могла уже относиться к другому прозвищу. */
  const applyMask = (): void => {
    const rec = resolvedNote();
    const condemned = !!rec && typeof rec !== "string" && rec.aliasCondemned === true;
    if (condemned) protectedInput = true;
    const hide = masked() && (condemned || protectedInput || condemnedBox.checked);
    title.textContent = titleFor(rec && typeof rec !== "string" ? rec.alias : undefined, hide);
    if (hide && aliasInput.type !== "password") {
      aliasInput.type = "password";
      revealBtn.hidden = false;
    } else if (!hide && aliasInput.type === "password") {
      aliasInput.type = "text";
      revealBtn.hidden = true;
    }
  };
  condemnedBox.addEventListener("change", applyMask);
  const offStream = port.onStreamChange?.(applyMask) ?? null;
  const offNotes = port.model.onNotesChanged(applyMask);

  // ── общие действия ──
  const close = () => {
    offViewport();
    offNotes();
    condemnedBox.removeEventListener("change", applyMask);
    offStream?.();
    document.removeEventListener("keydown", onKey, true);
    overlay.remove();
    port.unregisterModal(close);
  };
  // disable() раньше сносил оверлей через remove() мимо close() — capture-слушатель
  // keydown оставался жить и продолжал глотать Escape и сохранять в отсоединённую форму.
  port.closeOpenModal();
  port.registerModal(close);

  // Что пользователь РЕАЛЬНО видел при открытии: если за время набора текста
  // статистика резолвила id и под u:-ключом появилась/жила запись, которую
  // он не видел, — не даём слепо перезаписать или удалить её.
  // let: после успешного сохранения под новым ключом ОН становится
  // «виденным» — иначе повторные «Сохранить» в живущей модалке считали бы
  // собственную запись чужой (удаление/снятие метки молча не работали бы).
  let openedKey = port.model.keys.keyFor(username);
  const form = () => ({
    text: textarea.value.trim(), tag: selectedTag, color: selectedNickColor,
    alias: normalizeAlias(aliasInput.value) ?? "", condemned: condemnedBox.checked,
  });
  let base = form();

  /** true — заметка записана; false — запись не удалась, окно закрывать нельзя. */
  const save = (): Promise<boolean> => port.model.enqueue(async (): Promise<boolean> => {
    if (!isSafeNoteKey(username)) {
      log.warn("player-notes", "unsafe username, note not saved", redactNick(username));
      return false;
    }
    const draft = form();
    // Пишем по id-ключу, если статистика уже резолвила игрока: такая заметка
    // переживёт смену ника и не перепутает тёзок. Если id не резолвлен, но
    // модалка открылась на id-записи, найденной по нику (фолбэк noteKeyFor),
    // пишем в неё же — иначе рядом рождался дубль под ником, который при
    // миграции побеждал по времени и стирал цвет игрока.
    const id = port.model.keys.userId(username);
    const key =
      id !== undefined ? idKey(id) : isIdKey(openedKey) ? openedKey : username;
    const read = (k: string) => Object.hasOwn(port.model.notes, k) ? port.model.notes[k] : undefined;
    const migration = id !== undefined ? mergeNickKeysIntoId(port.model.notes, username, id) : null;
    const staleNickKeys = migration?.nickKeys ?? [];

    // Меняем только поля, которые игрок правил в этой форме. Свой ник и
    // его маска — одно целое: нельзя снять защиту устаревшей галочкой.
    const latest = migration?.record ?? read(key);
    const rec = typeof latest === "string" ? { text: latest } as Partial<NoteRecord> : latest;
    const fresh = {
      text: (rec?.text ?? "").replace(/\r\n?/g, "\n").trim(), tag: rec?.tag ?? "", color: rec?.nickColor ?? "",
      alias: normalizeAlias(rec?.alias) ?? "", condemned: rec?.aliasCondemned === true,
    };
    const aliasChanged = draft.alias !== base.alias || draft.condemned !== base.condemned;
    const conflict = (["text", "tag", "color"] as const).some(k =>
      draft[k] !== base[k] && fresh[k] !== base[k] && draft[k] !== fresh[k]);
    if (conflict || (isIdKey(openedKey) && key !== openedKey) ||
        (aliasChanged && (base.alias !== fresh.alias || base.condemned !== fresh.condemned) &&
          (draft.alias !== fresh.alias || draft.condemned !== fresh.condemned))) {
      applyMask();
      port.toast("Заметка изменилась. Скопируйте правки и откройте её заново.", true);
      return false;
    }
    const merged = {
      text: draft.text !== base.text ? draft.text : fresh.text,
      tag: draft.tag !== base.tag ? draft.tag : fresh.tag,
      color: draft.color !== base.color ? draft.color : fresh.color,
      alias: aliasChanged ? draft.alias : fresh.alias,
      condemned: aliasChanged ? draft.condemned : fresh.condemned,
    };
    let record: NoteRecord | null = null;
    if (merged.text || merged.tag || merged.color || merged.alias) {
      record = {
        text: draft.text === base.text ? rec?.text ?? "" : merged.text,
        timestamp: Date.now(),
        version: VERSION,
        tag: merged.tag || undefined,
        nickColor: merged.color || undefined,
        alias: merged.alias || undefined,
        aliasCondemned: merged.alias && merged.condemned ? true : undefined,
        // nick обязателен у ЛЮБОЙ id-записи (в т.ч. при записи в openedKey
        // без резолвленного id) — по нему работает фолбэк-поиск.
        ...(isIdKey(key) ? withNickHistory(latest, username) : {}),
      };
    }
    // Пока координатор решает, память принадлежит storage.onChanged.
    // Откат оптимистичной записи мог отменить уже полученную защиту прозвища.
    if (!(await port.model.commitOps([
      { key, record, expected: read(key) ?? null },
      ...staleNickKeys.map(k => ({ key: k, record: null, expected: read(k) ?? null })),
    ]))) {
      applyMask();
      return false;
    }
    // Обе плитки игрока (десктоп/мобайл) + открытый тултип в портале.
    // Ровно те же три обхода, что и до сегрегации: механическая замена
    // превратила их в три одинаковых «перерисовать всё» — и «Сохранить»
    // стало стоить втрое дороже плюс полная пересборка ВСЕХ тултипов стола
    // (adversarial 28.08.2026).
    port.refreshPlayer(username);
    port.refreshIndicators();
    port.refreshTags();
    port.refreshColors();
    // Поле и заголовок — по ТОМУ, что записано (свой ник «невидённой» записи
    // мог сохраниться): иначе повторное «Сохранить» стёрло бы его.
    const savedRec = record;
    const savedAlias = savedRec && typeof savedRec !== "string" ? savedRec.alias ?? "" : "";
    const after = form();
    const savedCondemned = !!savedRec && typeof savedRec !== "string" && savedRec.aliasCondemned === true;
    const aliasEdited = after.alias !== draft.alias || after.condemned !== draft.condemned;
    if (!aliasEdited) {
      aliasInput.value = savedAlias;
      condemnedBox.checked = savedCondemned;
      protectedInput = savedCondemned;
    }
    if (after.text === draft.text && merged.text !== draft.text) textarea.value = merged.text;
    if (after.tag === draft.tag) selectedTag = merged.tag;
    if (after.color === draft.color) selectedNickColor = merged.color;
    if (merged.tag !== draft.tag || merged.color !== draft.color) rebuildAll();
    // Для полей с новым вводом база — именно то, поверх чего набирали.
    base = {
      text: after.text === draft.text ? merged.text : draft.text,
      tag: after.tag === draft.tag ? merged.tag : draft.tag,
      color: after.color === draft.color ? merged.color : draft.color,
      alias: aliasEdited ? draft.alias : savedAlias,
      condemned: aliasEdited ? draft.condemned : savedCondemned,
    };
    title.textContent = titleFor(savedAlias, savedCondemned);
    applyMask();
    // Сохранённый ключ теперь «виден» пользователю — следующие сохранения
    // в этой же модалке работают с ним как со своим.
    openedKey = key;
    if ((Object.keys(draft) as (keyof typeof draft)[]).some(k => draft[k] !== after[k])) {
      port.toast("Сохранена предыдущая правка. Сохраните новые изменения ещё раз.", true);
      return false;
    }
    return true;
  });

  // ── кнопки ──
  const mkBtn = (text: string, bg: string): HTMLButtonElement => {
    const b = document.createElement("button");
    b.textContent = text;
    b.style.cssText = `
      padding: 8px 16px; color: white; border: none; border-radius: 8px;
      cursor: pointer; font-size: 13px; background: ${bg};
    `;
    return b;
  };
  const saveBtn = mkBtn("Сохранить", "rgba(99, 102, 241, 0.3)");
  const saveCloseBtn = mkBtn("Сохранить и закрыть", "rgba(99, 102, 241, 0.6)");
  const closeBtn = mkBtn("Закрыть", "rgba(255, 255, 255, 0.12)");

  let savedHint: ReturnType<typeof setTimeout> | null = null;
  /** Фидбек по РЕАЛЬНОМУ результату записи: раньше «Сохранено ✓» рисовалось всегда. */
  const showResult = (btn: HTMLButtonElement, ok: boolean, label: string, bg: string) => {
    btn.textContent = ok ? "Сохранено ✓" : "Не сохранено!";
    btn.style.background = ok ? bg : "rgba(239, 68, 68, 0.7)";
    if (savedHint) clearTimeout(savedHint);
    savedHint = setTimeout(
      () => {
        btn.textContent = label;
        btn.style.background = bg;
      },
      ok ? 1200 : 4000,
    );
  };
  saveBtn.addEventListener("click", () => {
    void save().then((ok) =>
      showResult(saveBtn, ok, "Сохранить", "rgba(99, 102, 241, 0.3)"),
    );
  });
  saveCloseBtn.addEventListener("click", () => {
    // При неудачной записи окно НЕ закрываем — иначе текст заметки пропадёт.
    void save().then((ok) => {
      if (ok) close();
      else showResult(saveCloseBtn, false, "Сохранить и закрыть", "rgba(99, 102, 241, 0.6)");
    });
  });
  closeBtn.addEventListener("click", close);

  const buttons = document.createElement("div");
  buttons.className = "pn-note-actions";
  // sticky: кнопки видны всегда, даже когда содержимое окна прокручивается.
  // bottom: -20px компенсирует padding модалки, чтобы полоса кнопок липла
  // ровно к её нижнему краю.
  buttons.style.cssText = `
    display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap;
    position: sticky; bottom: -20px; padding: 12px 0 0;
    background: rgba(11, 27, 57, 0.97);
  `;
  buttons.append(closeBtn, saveBtn, saveCloseBtn);

  // ── закрытие по Esc / Ctrl+Enter сохранить-и-закрыть / клик мимо окна ──
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void save().then((ok) => {
        if (ok) close();
      });
    }
  };
  document.addEventListener("keydown", onKey, true);
  overlay.addEventListener("mousedown", (e) => {
    if (!touch && e.target === overlay) close();
  });

  modal.append(title, former, aliasLabel, aliasInput, condemnedLabel, revealBtn, textarea,
    ...palette(tagLabel, tagRow, () => selectedTag),
    ...palette(nickColorLabel, nickColorRow, () => selectedNickColor), buttons);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  const offViewport = fitNoteDialog(overlay, modal);

  // На телефоне клавиатура нужна только при явном касании поля.
  if (!touch) textarea.focus();
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}
