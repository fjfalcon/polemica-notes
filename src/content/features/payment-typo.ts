import { onDomChange } from "@core/dom";
import type { Feature } from "@core/feature";
import { SITE } from "@core/selectors";
import { isGameRoomPath } from "@shared/routes";

const typo = "Оплатьа";
const corrected = new Map<Text, string>();
let offDom: (() => void) | null = null;

// Адрес возврата после оплаты неизвестен. Ищем блок с тремя надписями
// со скриншота. Между элементами в textContent может не быть пробелов.
const paymentScreen = /^\s*Оплатьа\s+прошла\s+успешно\s*Тариф\s+активирован\s*Играть\s*$/;

function fixPaymentText(): void {
  if (!document.body?.textContent?.includes(typo)) return;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.data.includes(typo) || node.parentElement?.closest(SITE.paymentTextExcluded)) continue;
    for (let block = node.parentElement; block; block = block.parentElement) {
      if (paymentScreen.test(block.textContent ?? "")) {
        corrected.set(node, node.data);
        node.data = node.data.replace(typo, "Оплата");
        break;
      }
      if (block === document.body) break;
    }
  }
}

export const paymentTypoFeature: Feature = {
  id: "payment-typo",
  settingKey: null,
  enable() {
    if (offDom || isGameRoomPath(location.pathname)) return;
    fixPaymentText();
    offDom = onDomChange((mutations) => {
      for (const node of corrected.keys()) {
        if (!node.isConnected) corrected.delete(node);
      }
      for (const mutation of mutations) {
        if (mutation.type !== "childList") continue;
        for (const added of mutation.addedNodes) {
          if (added.isConnected && /Оплатьа|Тариф|Играть/.test(added.textContent ?? "")) {
            return fixPaymentText();
          }
        }
      }
    });
  },
  disable() {
    offDom?.();
    offDom = null;
    for (const [node, original] of corrected) {
      if (node.isConnected && node.data === original.replace(typo, "Оплата")) node.data = original;
    }
    corrected.clear();
  },
};
