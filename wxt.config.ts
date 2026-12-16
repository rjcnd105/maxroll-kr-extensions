import { defineConfig } from 'wxt';

export default defineConfig({
  outDir: '.output',
  manifest: {
    name: 'Maxroll PoE2 한국어 번역기 (poe2db)',
    short_name: 'Maxroll PoE2 KR',
    description:
      'Translates Path of Exile 2 items, passive skill nodes, gems, and modifiers on maxroll.gg/poe2 into Korean using poe2db.tw/kr/ terminology.',
    version: '0.1.0',
    permissions: ['storage', 'alarms'],
    host_permissions: ['https://raw.githubusercontent.com/*'],
    action: {
      default_title: 'Maxroll PoE2 KR',
      default_popup: 'popup.html',
      default_icon: {
        16: 'icons/icon-16.png',
        48: 'icons/icon-48.png',
        128: 'icons/icon-128.png',
      },
    },
    icons: {
      16: 'icons/icon-16.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    web_accessible_resources: [
      {
        resources: ['dict/*.json'],
        matches: ['https://maxroll.gg/*'],
      },
    ],
  },
  vite: () => ({
    build: {
      minify: 'esbuild',
      target: 'es2022',
    },
  }),
});
