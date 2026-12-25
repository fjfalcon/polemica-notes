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
  const status = document.createElement("span");
  status.className = "pn-queue-heading";
  status.setAttribute("role", "status");
  status.textContent = "Очереди";
  const choices = document.createElement("div");
  choices.className = "pn-queue-choices";
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-label", "Выбор очереди");
  const options = document.createElement("div");
  options.className = "pn-queue-options";
  root.append(status, choices, options);

  function box(parent: HTMLElement, title: string, change: (checked: boolean) => Partial<Settings>) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    label.append(input, document.createTextNode(title));
    parent.append(label);
    input.onchange = event => void save(event, change(input.checked));
    return input;
  }
  const modes = QUEUE_ORDER.map(key => {
    const input = box(choices, QUEUE_TITLES[key], checked => ({ postgame_mode: checked ? key : "site" }));
    const badge = document.createElement("span");
    badge.textContent = "—";
    input.parentElement!.append(" ", badge);
    return { key, input, badge };
  });
  const atNine = box(options, "Авто при 9", checked => ({ postgame_auto_at_nine: checked }));
  atNine.parentElement!.title = "При 9 игроках выйти из игры и нажать «Играть» в выбранной очереди, даже если состав изменится";
  const repeating = box(options, "Автообновление", checked => ({ postgame_auto_refresh: checked }));
  const interval = document.createElement("select");
  interval.title = "Шаг автообновления и проверки «Авто при 9»";
  interval.setAttribute("aria-label", interval.title);
  for (const n of [1, 3, 5]) interval.add(new Option(`${n} с`, String(n)));
  interval.onchange = event => void save(event, { postgame_refresh_seconds: readQueueInterval(interval.value) });
  options.append(interval);
  const refresh = document.createElement("button");
  refresh.type = "button";
  refresh.title = "Обновить состояние очередей";
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(icon.namespaceURI, "path");
  path.setAttribute("d", "M20 5v5h-5M4 19v-5h5M5.2 9a7.5 7.5 0 0 1 12.6-3L20 9M4 15l2.2 3A7.5 7.5 0 0 0 18.8 15");
  icon.append(path);
  const refreshText = document.createElement("span");
  refresh.append(icon, refreshText);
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
    atNine.checked = auto;
    atNine.disabled = saving || mode === "site";
    repeating.checked = autoRefresh;
    repeating.disabled = interval.disabled = saving;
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
    refresh.title = refreshText.textContent = "Обновляю…";
    const request = version;
    const counts = await fetchQueueState();
    busy = false;
    if (!root.isConnected) return;
    const heading = counts ? "Очереди" : "Не удалось обновить очереди";
    if (status.textContent !== heading) status.textContent = heading;
    status.classList.toggle("pn-queue-error", !counts);
    for (const item of modes) {
      const count = counts?.find(q => q.mode === item.key)?.players;
      item.badge.textContent = String(count ?? "—");
    }
    refresh.title = refreshText.textContent = "Обновить состояние очередей";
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
