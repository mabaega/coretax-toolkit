import '@/ui/styles.css';
import { BRIDGE_CHANNEL, parseBridgeMessage, postBridgeMessage } from '@/bridge/protocol';
import { CoreTaxApi } from '@/core/api';
import { resolvePage } from '@/core/pages';
import { SessionStore } from '@/core/session';
import { loadSettings, saveSettings } from '@/core/settings';
import { ToolkitApp } from '@/ui/app';
import { browser } from 'wxt/browser';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';

export interface TogglePanelMessage {
  type: 'coretax-toolkit/toggle-panel';
}

export default defineContentScript({
  matches: ['https://coretaxdjp.pajak.go.id/*'],
  runAt: 'document_start',
  cssInjectionMode: 'ui',
  allFrames: false,

  async main(ctx) {
    // 1. Start listening to the interceptor immediately (document_start), so
    //    nothing the portal loads early is missed.
    const session = new SessionStore();
    ctx.addEventListener(window, 'message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const msg = parseBridgeMessage(event.data);
      if (msg?.kind === 'token') session.setToken(msg.token);
      else if (msg?.kind === 'list') session.recordList({ url: msg.url, requestBody: msg.requestBody, rows: msg.rows });
    });
    postBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'replay' });

    const api = new CoreTaxApi({
      getToken: () => session.getToken(),
      onUnauthorized: () => session.clearToken(),
    });

    // 2. Build the UI once the DOM exists.
    if (document.readyState === 'loading') {
      await new Promise<void>((resolve) => document.addEventListener('DOMContentLoaded', () => resolve(), { once: true }));
    }
    if (ctx.isInvalid) return;

    const settings = await loadSettings();
    const app = new ToolkitApp({
      session,
      api,
      settings,
      onSettingsChange: (s) => void saveSettings(s),
      qrisUrl: browser.runtime.getURL('/qris.png'),
      version: browser.runtime.getManifest().version,
    });

    const ui = await createShadowRootUi(ctx, {
      name: 'coretax-toolkit',
      position: 'inline',
      anchor: 'body',
      append: 'last',
      // Keystrokes typed in our inputs must not trigger the portal's shortcuts.
      isolateEvents: true,
      onMount: (container) => app.mount(container),
    });
    ui.mount();

    // 3. Follow the portal's SPA navigation.
    const syncPage = (href = window.location.href) => app.setPage(resolvePage(href));
    syncPage();
    ctx.addEventListener(window, 'wxt:locationchange', (event) => {
      // Saving a file through `<a download href="blob:...">` is also reported
      // as a navigation by the Navigation API; it is not a page change.
      if (event.newUrl.protocol !== 'https:' && event.newUrl.protocol !== 'http:') return;
      // WXT uses the Navigation API, whose `navigate` event fires *before*
      // the URL is committed: `location.href` still holds the old URL here.
      syncPage(event.newUrl.href);
      // Re-check once committed, in case the navigation was redirected or cancelled.
      ctx.setTimeout(() => syncPage(), 300);
    });

    // 4. Toolbar button -> toggle the panel.
    browser.runtime.onMessage.addListener((message: unknown) => {
      if ((message as TogglePanelMessage | null)?.type === 'coretax-toolkit/toggle-panel') {
        syncPage();
        app.toggle();
      }
    });
  },
});
