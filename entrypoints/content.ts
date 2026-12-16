import { Poe2Translator } from '../src/core/translator';
import type { RuntimeMessage } from '../src/core/types';
import {
  createChromeChunkLoader,
  loadCurrentManifestVersion,
  loadSettings,
  parseSettings,
  saveSettings,
  STORAGE_KEYS,
  type ContentStatusResponse,
} from '../src/dom/chunk-loader';
import { DomTranslator } from '../src/dom/dom-translator';
import { isPoe2Route, MaxrollPoe2Observer } from '../src/dom/observer';
import { RestoreStore } from '../src/dom/restore';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isContentMessage(value: unknown): value is RuntimeMessage {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false;
  }
  return (
    value.type === 'GET_STATUS' ||
    value.type === 'SET_ENABLED' ||
    value.type === 'SET_SETTINGS' ||
    value.type === 'COLLECT_MISSING'
  );
}

const DICT_STORAGE_KEYS = new Set<string>([
  STORAGE_KEYS.names,
  STORAGE_KEYS.mods,
  STORAGE_KEYS.descriptions,
  STORAGE_KEYS.manifest,
]);

export default defineContentScript({
  matches: ['https://maxroll.gg/*'],
  runAt: 'document_idle',
  async main(ctx) {
    const initialSettings = await loadSettings();
    const loader = createChromeChunkLoader();
    const translator = new Poe2Translator(loader);
    const restoreStore = new RestoreStore();
    const domTranslator = new DomTranslator(
      translator,
      restoreStore,
      initialSettings.showOriginalHint,
    );

    const observer = new MaxrollPoe2Observer(domTranslator, initialSettings, {
      async onToggleEnabled(nextEnabled) {
        try {
          await saveSettings({ enabled: nextEnabled });
        } catch {
          // Non-fatal if storage write fails transiently
        }
      },
    });

    observer.start();

    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;

      const settingsChange = changes[STORAGE_KEYS.settings];
      if (settingsChange) {
        observer.applySettings(parseSettings(settingsChange.newValue));
      }

      let dictChanged = false;
      for (const key of Object.keys(changes)) {
        if (DICT_STORAGE_KEYS.has(key)) {
          dictChanged = true;
          break;
        }
      }
      if (dictChanged) {
        translator.reloadChunks();
        observer.refreshTranslations();
      }
    };

    const handleRuntimeMessage = (
      message: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response: unknown) => void,
    ): boolean => {
      if (sender.id && sender.id !== chrome.runtime.id) {
        return false;
      }
      if (!isContentMessage(message)) {
        return false;
      }

      void (async () => {
        try {
          if (message.type === 'GET_STATUS') {
            const lifecycle = observer.getLifecycle();
            const manifestVersion =
              lifecycle === 'dormant' ? null : await loadCurrentManifestVersion();
            const response: ContentStatusResponse = {
              ok: true,
              lifecycle,
              isPoe2Route: isPoe2Route(window.location.pathname),
              settings: observer.getSettings(),
              stats: translator.getStats(),
              manifestVersion,
            };
            sendResponse(response);
            return;
          }

          if (message.type === 'SET_ENABLED') {
            const next = await saveSettings({ enabled: message.enabled });
            observer.applySettings(next);
            sendResponse({
              ok: true,
              lifecycle: observer.getLifecycle(),
              settings: next,
            });
            return;
          }

          if (message.type === 'SET_SETTINGS') {
            const next = await saveSettings(message.patch);
            observer.applySettings(next);
            sendResponse({
              ok: true,
              lifecycle: observer.getLifecycle(),
              settings: next,
            });
            return;
          }

          if (message.type === 'COLLECT_MISSING') {
            const report = domTranslator.collectMissingTexts();
            sendResponse({ ok: true, report });
          }
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })();

      return true;
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);

    ctx.onInvalidated(() => {
      chrome.storage.onChanged.removeListener(handleStorageChange);
      chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
      observer.stop();
    });
  },
});
