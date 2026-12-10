import { watchLobbyHistory } from "@core/lobby-history";
import { sendRuntime } from "@core/messaging";

export function setupLobbyHistory(): void {
  const list = document.getElementById("lobby_player_recent");
  if (!list) return;
  const off = watchLobbyHistory(recent => {
    list.replaceChildren();
    if (!recent.length) list.textContent = "Пока нет";
    for (const nick of recent) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = `${nick} ×`;
      button.setAttribute("aria-label", `Удалить ${nick}`);
      button.onclick = async () => {
        const ok = await sendRuntime({ type: "lobby_player_history", action: "remove", nick });
        if (!ok && button.isConnected) button.textContent = `${nick} × (повторить)`;
      };
      list.append(button);
    }
  });
  window.addEventListener("pagehide", off, { once: true });
}
