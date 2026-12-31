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
 * Нужна ли установка обновлений средствами браузера / магазина.
 * Firefox без gecko.update_url ищет в AMO и обновления подписанного XPI
 * с GitHub. Для временных установок Firefox и Safari баннер тоже не нужен.
 * В Chromium магазин добавляет update_url при установке.
 */
export function isStoreInstall(): boolean {
  try {
    return isSafariExtension() || browser.runtime.getURL("").startsWith("moz-extension:") || Boolean(
      (browser.runtime.getManifest() as { update_url?: string }).update_url,
    );
  } catch {
    return false;
  }
}
