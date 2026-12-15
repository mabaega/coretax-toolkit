import { defineConfig } from 'wxt';

/**
 * One source tree, two targets:
 *   npm run build          -> .output/chrome-mv3
 *   npm run build:firefox  -> .output/firefox-mv3
 *
 * Firefox is built as MV3 too (not WXT's MV2 default) because the network
 * interceptor relies on `world: "MAIN"` content scripts (Firefox 128+).
 * That gives both browsers the same, synchronous document_start injection
 * instead of a racy <script src> tag.
 */
export default defineConfig({
  srcDir: 'src',
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: 'CoreTax Toolkit',
    description:
      'Unduh PDF massal dan ekspor data mentah (Excel/JSON) e-Faktur & e-Bupot dari portal CoreTax DJP.',
    // `storage` only remembers the user's last-used options; it carries no tax data.
    permissions: ['storage'],
    host_permissions: ['https://coretaxdjp.pajak.go.id/*'],
    action: {
      default_title: 'CoreTax Toolkit',
    },
    web_accessible_resources: [
      {
        resources: ['qris.png'],
        matches: ['https://coretaxdjp.pajak.go.id/*'],
      },
    ],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              // Own ID: this ships as a separate add-on, not as an update to the
              // legacy "CoreTax Enhanced PDF Downloader" listing. The ID is
              // permanent once published; do not change it afterwards.
              id: 'coretax-toolkit@mabaega.github.io',
              // 128 is enough for `world: "MAIN"`; 140 (current ESR) is the first
              // version that understands `data_collection_permissions`, which
              // AMO requires for new submissions.
              strict_min_version: '140.0',
              data_collection_permissions: { required: ['none'] },
            },
            gecko_android: {
              strict_min_version: '142.0',
            },
          },
        }
      : {}),
  }),
});
