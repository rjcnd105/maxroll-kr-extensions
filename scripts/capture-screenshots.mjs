/**
 * Canonical sanitized screenshot generator for README.md and CHROMEWEBSTORE.md.
 * Run with: `ego-browser nodejs scripts/capture-screenshots.mjs`
 * Or pass repo root explicitly: `ego-browser nodejs scripts/capture-screenshots.mjs /abs/path/to/repo`
 *
 * Always strips floating stream/video/ad overlays and top-right logged-in
 * account UI before capturing 1280x800 PNGs into `docs/screenshots/`.
 */
const fs = await import('node:fs/promises');
const path = await import('node:path');
const { fileURLToPath } = await import('node:url');

const SCRIPT_DIR = import.meta.url.startsWith('file://')
  ? path.dirname(fileURLToPath(import.meta.url))
  : process.cwd();
const REPO_ROOT = globalThis.__REPO_ROOT
  ? path.resolve(globalThis.__REPO_ROOT)
  : process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve(SCRIPT_DIR, '..');
const EXT_DIR = path.join(REPO_ROOT, '.output/chrome-mv3');
const OUT_DIR = path.join(REPO_ROOT, 'docs/screenshots');
const TASK_NAME = 'maxroll poe2 canonical screenshots';

const contentJs = await fs.readFile(path.join(EXT_DIR, 'content-scripts/content.js'), 'utf8');
const dicts = {
  names: await fs.readFile(path.join(EXT_DIR, 'dict/names.json'), 'utf8'),
  mods: await fs.readFile(path.join(EXT_DIR, 'dict/mods.json'), 'utf8'),
  descriptions: await fs.readFile(path.join(EXT_DIR, 'dict/descriptions.json'), 'utf8'),
  manifest: await fs.readFile(path.join(EXT_DIR, 'dict/manifest.json'), 'utf8'),
};

await fs.mkdir(OUT_DIR, { recursive: true });
const task = await createTaskSpace(TASK_NAME);

try {
  const page = task.page('p1');
  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });

  async function sanitizePage(p) {
    await p.evaluate(() => {
      const adSelectors = [
        'iframe', 'video',
        '[id*="nitro"]', '[class*="nitro"]', '[id*="primis"]', '[class*="primis"]',
        '[id*="playwire"]', '[class*="playwire"]', '[id*="twitch"]', '[class*="twitch"]',
        '[class*="Stream"]', '[class*="stream"]', '[class*="VideoPlayer"]', '[class*="video-player"]',
        '[class*="floating-video"]', '[class*="AdUnit"]', '[class*="ad-container"]', '[id*="gptm-"]',
        '[class*="consent"]', '[id*="consent"]', '[class*="cookie"]',
        '[id*="ncmp"]', '[class*="ncmp"]', '[aria-label*="AdChoices"]', '[title*="AdChoices"]',
      ];
      for (const sel of adSelectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (!el.closest('#uitools-tooltip-root')) {
            el.style.setProperty('display', 'none', 'important');
          }
        }
      }
      for (const el of document.querySelectorAll('body *')) {
        if (el.id === 'uitools-tooltip-root' || el.closest('#uitools-tooltip-root')) continue;
        if (getComputedStyle(el).position === 'fixed') {
          const r = el.getBoundingClientRect();
          if (r.bottom > 450 && r.right > 700) {
            el.style.setProperty('display', 'none', 'important');
          }
        }
      }
      for (const header of document.querySelectorAll('header, nav, [class*="TopBar"], [class*="GlobalHeader"], [class*="Navbar"]')) {
        for (const el of header.querySelectorAll('button, a, div')) {
          const r = el.getBoundingClientRect();
          if (r.top >= 0 && r.bottom <= 72 && r.left >= 1020 && r.width <= 260 && r.height <= 64) {
            el.style.setProperty('visibility', 'hidden', 'important');
          }
        }
      }
    });
  }

  async function injectBuiltExtension(p) {
    await p.evaluate(({ code, dictsJson }) => {
      const storageData = {};
      const msgListeners = [];
      const origFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url.startsWith('chrome-extension://test-ext/dict/')) {
          const name = url.split('/').pop().replace('.json', '');
          return new Response(dictsJson[name], { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return origFetch(input, init);
      };
      window.chrome = {
        runtime: {
          id: 'test-ext',
          getURL: (rel) => `chrome-extension://test-ext/${rel.replace(/^\//, '')}`,
          onMessage: { addListener: (fn) => msgListeners.push(fn), removeListener: () => {} },
          sendMessage: async () => ({}),
        },
        storage: {
          local: {
            get: async (keys) => {
              if (typeof keys === 'string') return { [keys]: storageData[keys] };
              const out = {};
              for (const k of Array.isArray(keys) ? keys : Object.keys(keys || {})) out[k] = storageData[k];
              return out;
            },
            set: async (obj) => { Object.assign(storageData, obj); },
            remove: async () => {},
          },
          onChanged: { addListener: () => {}, removeListener: () => {} },
        },
      };
      (0, eval)(code);
    }, { code: contentJs, dictsJson: dicts });
  }

  async function savePng(p, filename, skipSanitize = false) {
    if (!skipSanitize) {
      await sanitizePage(p);
      await new Promise((r) => setTimeout(r, 150));
    }
    const { data } = await p.cdp('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(path.join(OUT_DIR, filename), Buffer.from(data, 'base64'));
  }

  // 1. gem-tooltip.png
  await page.goto('https://maxroll.gg/poe2/build-guides/minion-army-infernalist-build-guide');
  await page.waitForLoadState('networkidle').catch(() => {});
  await new Promise((r) => setTimeout(r, 1500));
  await sanitizePage(page);
  await injectBuiltExtension(page);
  await page.evaluate(() => { document.querySelector('.poe2-item')?.scrollIntoView({ block: 'center' }); });
  await new Promise((r) => setTimeout(r, 900));
  const gemBox = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('.poe2-item')).find((e) => {
      const r = e.getBoundingClientRect();
      return r.top > 100 && r.top < 700 && r.width > 10;
    });
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  if (gemBox) {
    await page.mouse.move(gemBox.x, gemBox.y);
    await new Promise((r) => setTimeout(r, 1000));
    await savePng(page, 'gem-tooltip.png');
  }

  // 2. item-tooltip.png
  await page.goto('https://maxroll.gg/poe2/planner/pufby0g9');
  await page.waitForLoadState('networkidle').catch(() => {});
  await new Promise((r) => setTimeout(r, 2200));
  await sanitizePage(page);
  await injectBuiltExtension(page);
  await new Promise((r) => setTimeout(r, 800));
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => /mapping|endgame/i.test(b.textContent || ''));
    if (btn) btn.click();
  });
  await new Promise((r) => setTimeout(r, 800));
  await page.evaluate(() => { document.querySelector('.poe2-PaperdollSlot')?.scrollIntoView({ block: 'center' }); });
  await new Promise((r) => setTimeout(r, 400));
  const eqSlots = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.poe2-PaperdollSlot'))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, len: el.innerHTML.length };
      })
      .filter((s) => s.w > 10 && s.len > 20),
  );
  for (const s of eqSlots.slice(0, 8)) {
    await page.mouse.move(s.x, s.y);
    await new Promise((r) => setTimeout(r, 600));
    const ok = await page.evaluate(() => {
      const pop = document.querySelector('.uitools-tooltip-frame .poe2-rarePopup');
      const txt = pop?.textContent?.trim() || '';
      return Boolean(pop && /[가-힣]/.test(txt) && txt.includes('요구 레벨'));
    });
    if (ok) {
      await savePng(page, 'item-tooltip.png');
      break;
    }
  }

  // 3. passive-tree-tooltip.png
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => /passive/i.test(b.textContent || ''));
    if (btn) btn.click();
  });
  await new Promise((r) => setTimeout(r, 1500));
  await page.evaluate(() => {
    const step = document.querySelector('[class*="leveling-path_Step__name__"]');
    if (step) step.scrollIntoView({ block: 'center' });
  });
  await new Promise((r) => setTimeout(r, 500));
  await sanitizePage(page);
  await new Promise((r) => setTimeout(r, 200));
  const canvasRect = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return null;
    c.scrollIntoView({ block: 'center' });
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  if (canvasRect) {
    let done = false;
    for (let dx = -200; dx <= 200 && !done; dx += 20) {
      for (let dy = -180; dy <= 180 && !done; dy += 20) {
        await page.mouse.move(canvasRect.x + canvasRect.w / 2 + dx, canvasRect.y + canvasRect.h / 2 + dy);
        await new Promise((r) => setTimeout(r, 180));
        const ok = await page.evaluate(() => {
          const frame = document.querySelector('.uitools-tooltip-frame');
          const pop = frame?.querySelector('.poe2-passivePopup');
          if (!frame || !pop) return false;
          const st = getComputedStyle(frame);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.5) return false;
          const r = pop.getBoundingClientRect();
          if (r.width < 80 || r.height < 40 || r.right <= 0 || r.bottom <= 0 || r.left >= 1280 || r.top >= 800) return false;
          return /[가-힣]/.test(pop.textContent || '') && pop.querySelectorAll('.poe2-explicitMod').length >= 2;
        });
        if (ok) {
          await savePng(page, 'passive-tree-tooltip.png', true);
          done = true;
        }
      }
    }
  }
} finally {
  await task.finish({ keep: [] });
}
