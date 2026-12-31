// CSP страниц расширения (MV3) запрещает инлайн-скрипты.
if (location.protocol === "safari-web-extension:") {
  document.getElementById("pin-step").hidden = true;
  document.getElementById("safari-step").hidden = false;
} else if (location.protocol === "moz-extension:") {
  browser.runtime.getPlatformInfo().then(({ os }) => {
    if (os !== "android") return;
    document.getElementById("pin-step").hidden = true;
    document.getElementById("android-step").hidden = false;
  }).catch(() => {});
}
document.getElementById("done")?.addEventListener("click", () => window.close());
