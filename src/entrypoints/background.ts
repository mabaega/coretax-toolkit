import { CORETAX_ORIGIN } from '@/core/endpoints';
import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';

/**
 * The only job of the background script: make the toolbar button useful.
 * On a CoreTax tab it toggles the in-page panel; anywhere else it opens the
 * portal. Content scripts are declared in the manifest, so the old
 * "inject on every tab update" logic (and the `tabs`/`scripting`
 * permissions it needed) is gone.
 */
export default defineBackground(() => {
  browser.action.onClicked.addListener(async (tab) => {
    const onCoreTax = tab.url?.startsWith(CORETAX_ORIGIN) ?? false;
    if (tab.id !== undefined && onCoreTax) {
      try {
        await browser.tabs.sendMessage(tab.id, { type: 'coretax-toolkit/toggle-panel' });
        return;
      } catch {
        // Tab was open before the extension was installed: no content script yet.
        await browser.tabs.reload(tab.id);
        return;
      }
    }
    await browser.tabs.create({ url: `${CORETAX_ORIGIN}/` });
  });
});
