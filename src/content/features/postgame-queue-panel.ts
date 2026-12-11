import { fetchQueueState, QUEUE_ORDER, QUEUE_TITLES } from "@core/queue-state";
import { setSettings } from "@core/settings";
import { showToast } from "@core/toast";
import { readPostgameMode, readQueueInterval, type PostgameMode } from "@shared/postgame-mode";
import type { Settings } from "@shared/types";

/** Обычный показ = одно чтение. Опрос включается только по настройке. */
export function mountQueuePanel(root: HTMLElement, autoJoin: (mode: PostgameMode) => boolean,
  applied: (patch: Partial<Settings>) => void) {
  let mode: PostgameMode = "site";
  let auto = false;
  let autoRefresh = false;
  let seconds = 3;
  let watching = false;
  let consumed = false;
  let version = 0;
  let saving = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let initial = true;
  root.style.cssText = "display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px;background:rgba(30,31,38,.92);color:#e6e9f0;border-radius:10px;padding:6px 10px;font:12px/1.2 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.45)";
  const status = document.createElement("span");
  status.textContent = "Очереди: загрузка…";
  root.append(status);

  function box(title: string, change: (checked: boolean) => Partial<Settings>) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    const text = document.createElement("span");
    text.textContent = title;
    label.append(input, " ", text);
    root.append(label);
    input.onchange = event => void save(event, change(input.checked));
    return { input, text };
  }
  const modes = QUEUE_ORDER.map(key => ({
    key, ...box(QUEUE_TITLES[key], checked => ({ postgame_mode: checked ? key : "site" })),
  }));
  const atNine = box("Авто при 9", checked => ({ postgame_auto_at_nine: checked }));
  atNine.input.title = "Войти в выбранную очередь, когда в ней ровно 9 игроков";
  const repeating = box("Автообновление", checked => ({ postgame_auto_refresh: checked }));
  const interval = document.createElement("select");
  interval.title = "Шаг автообновления и проверки «Авто при 9»";
  interval.setAttribute("aria-label", interval.title);
  for (const n of [1, 3, 5]) interval.add(new Option(`${n} с`, String(n)));
  interval.onchange = event => void save(event, { postgame_refresh_seconds: readQueueInterval(interval.value) });
  root.append(interval);
  const refresh = document.createElement("button");
  refresh.type = "button";
  refresh.title = "Обновить состояние очередей";
  refresh.style.cssText = "background:rgba(255,255,255,.14);color:inherit;border:0;border-radius:7px;padding:5px 10px;cursor:pointer;font:inherit;white-space:nowrap";
  refresh.onclick = () => void load();
  root.append(refresh);

  async function save(event: Event, patch: Partial<Settings>) {
    if (!event.isTrusted || saving) { render(); return; }
    saving = true;
    version++;
    render();
    try {
      await setSettings(patch);
      if (root.isConnected) applied(patch);
    } catch { showToast("Не удалось сохранить настройки очереди"); }
    finally { saving = false; render(); }
  }
  function render() {
    for (const item of modes) {
      item.input.checked = item.key === mode;
      item.input.disabled = saving;
    }
    atNine.input.checked = auto;
    atNine.input.disabled = saving || mode === "site";
    repeating.input.checked = autoRefresh;
    repeating.input.disabled = interval.disabled = saving;
    interval.value = String(seconds);
  }
  function stopTimer() {
    clearTimeout(timer);
    timer = undefined;
  }
  async function load() {
    if (busy || !root.isConnected) return;
    stopTimer();
    busy = true;
    refresh.disabled = true;
    refresh.textContent = "Обновляю…";
    const request = version;
    const counts = await fetchQueueState();
    busy = false;
    if (!root.isConnected) return;
    status.textContent = counts ? "Очереди:" : "Очереди: не удалось узнать";
    for (const item of modes) {
      const count = counts?.find(q => q.mode === item.key)?.players;
      item.text.textContent = `${QUEUE_TITLES[item.key]} ${count ?? "—"}`;
    }
    refresh.textContent = "⟳ Обновить";
    refresh.disabled = false;
    if (watching && auto && !saving && !consumed && request === version && counts?.some(q => q.mode === mode && q.players === 9)) {
      consumed = autoJoin(mode);
    }
    if (watching && (autoRefresh || !consumed)) timer = setTimeout(() => void load(), seconds * 1000);
  }
  return {
    update(settings: Settings, foreground: boolean) {
      const next = readPostgameMode(settings.postgame_mode);
      const nextAuto = settings.postgame_auto_at_nine === true;
      const nextRefresh = settings.postgame_auto_refresh === true;
      const nextSeconds = readQueueInterval(settings.postgame_refresh_seconds);
      const watch = foreground && (nextRefresh || (nextAuto && next !== "site"));
      if (!initial && next === mode && nextAuto === auto && watch === watching &&
          nextRefresh === autoRefresh && nextSeconds === seconds) return;
      version++;
      if (mode !== next || auto !== nextAuto) consumed = false;
      mode = next;
      auto = nextAuto;
      autoRefresh = nextRefresh;
      seconds = nextSeconds;
      watching = watch;
      render();
      stopTimer();
      if (initial || (watch && (autoRefresh || !consumed))) void load();
      initial = false;
    },
    stop() { consumed = true; version++; if (!autoRefresh) stopTimer(); },
    isSaving: () => saving,
    remove() { watching = false; version++; stopTimer(); root.remove(); },
  };
}
