import { installInterceptor } from '@/bridge/interceptor';
import { defineContentScript } from 'wxt/utils/define-content-script';

/**
 * Runs in the page's own JavaScript world at document_start, before the
 * portal's scripts, so the very first list request is observed. The old
 * extensions were injected after page load and missed it, which is why users
 * had to press "refresh table" before the download button would work.
 */
export default defineContentScript({
  matches: ['https://coretaxdjp.pajak.go.id/*'],
  world: 'MAIN',
  runAt: 'document_start',
  allFrames: false,
  main() {
    installInterceptor();
  },
});
