/**
 * Единая точка доступа к WebExtensions API.
 * webextension-polyfill даёт Promise-based `browser.*` в обоих браузерах
 * (в Chrome он маппится на callback-based chrome.*).
 *
 * Везде в коде используем `browser`, импортированный отсюда, а не глобальный chrome.*.
 */
import browser from "webextension-polyfill";

export { browser };

/** В content location принадлежит сайту. Схему берём у самого расширения. */
export function isSafariExtension(): boolean {
  try {
    return browser.runtime.getURL("").startsWith("safari-web-extension:");
  } catch {
    return false; // старый контекст вкладки после обновления
  }
}

/**
 * Установлено ли расширение из магазина (Chrome Web Store и его зеркала в
 * Яндекс.Браузере/Opera/Edge). Стор при раздаче добавляет в манифест
 * update_url — у распакованной версии и у нашего самоподписанного Firefox-xpi
 * его нет. Для стора обновления доставляет сам браузер, поэтому проверка
 * обновлений должна вести себя иначе (см. update-notify и попап). У Safari
 * нет update_url; даже для временной установки ZIP с GitHub не подходит.
 *
 * ВНИМАНИЕ: если когда-нибудь выйдем в каталог AMO (listed), такие установки
 * тоже будут без update_url — Firefox обновляет их сам, и этот детект их
 * ошибочно посчитает самораздачей. Понадобится отдельный признак.
 */
export function isStoreInstall(): boolean {
  try {
    return isSafariExtension() || Boolean(
      (browser.runtime.getManifest() as { update_url?: string }).update_url,
    );
  } catch {
    return false;
  }
}
