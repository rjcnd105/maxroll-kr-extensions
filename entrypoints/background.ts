import {
  DEFAULT_SETTINGS,
  type DictChunkKind,
  type DictManifest,
} from '../src/core/types';
import {
  dictStorageKey,
  isValidDescriptionsDict,
  isValidDictManifest,
  isValidModsDict,
  isValidNamesDict,
  loadSettings,
  saveSettings,
  STORAGE_KEYS,
  type DictUpdateResult,
} from '../src/dom/chunk-loader';

const DICT_SYNC_ALARM = 'dict-sync';
const DICT_SYNC_PERIOD_MINUTES = 1440;
const ALLOWED_BASE_PREFIX = 'https://raw.githubusercontent.com/';
const CHUNK_KINDS: readonly DictChunkKind[] = ['names', 'mods', 'descriptions'];
const MAX_REMOTE_CHUNK_BYTES = 5 * 1024 * 1024;
const REMOTE_FETCH_TIMEOUT_MS = 15_000;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function validateRemoteBaseUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed.startsWith(ALLOWED_BASE_PREFIX)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname !== 'raw.githubusercontent.com'
    ) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

function validateChunkData(kind: DictChunkKind, data: unknown): boolean {
  switch (kind) {
    case 'names':
      return isValidNamesDict(data);
    case 'mods':
      return isValidModsDict(data);
    case 'descriptions':
      return isValidDescriptionsDict(data);
  }
}

async function readCurrentManifestHashes(): Promise<
  Record<DictChunkKind, string> | null
> {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.manifest);
    const localManifest = stored[STORAGE_KEYS.manifest];
    if (isValidDictManifest(localManifest)) {
      return localManifest.hashes;
    }
  } catch {
    // Fall through to bundled manifest
  }

  try {
    const bundledUrl = chrome.runtime.getURL('dict/manifest.json');
    const res = await fetch(bundledUrl);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (isValidDictManifest(data)) {
      return data.hashes;
    }
  } catch {
    // No bundled manifest available
  }

  return null;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

async function fetchJsonNoStore(
  url: string,
  expectedSha256?: string,
): Promise<unknown> {
  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${url})`);
  }
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > MAX_REMOTE_CHUNK_BYTES) {
    throw new Error(`원격 파일 크기가 허용 한도(5MB)를 초과했습니다 (${url}).`);
  }
  if (expectedSha256 && SHA256_HEX_RE.test(expectedSha256)) {
    const actual = await sha256Hex(buffer);
    if (actual !== expectedSha256.toLowerCase()) {
      throw new Error(`원격 파일 무결성(SHA-256) 검증에 실패했습니다 (${url}).`);
    }
  }
  const text = new TextDecoder('utf-8').decode(buffer);
  return JSON.parse(text) as unknown;
}

async function checkAndUpdateRemoteDict(): Promise<DictUpdateResult> {
  const settings = await loadSettings();
  const rawUrl = settings.remoteDictBaseUrl.trim();
  if (!rawUrl) {
    return {
      ok: true,
      updated: false,
      updatedChunks: [],
      version: settings.remoteDictVersion,
      reason: 'no-url',
    };
  }

  const baseUrl = validateRemoteBaseUrl(rawUrl);
  if (!baseUrl) {
    return {
      ok: false,
      updated: false,
      updatedChunks: [],
      version: settings.remoteDictVersion,
      error: 'URL은 https://raw.githubusercontent.com/ 로 시작해야 합니다.',
    };
  }

  try {
    const remoteRaw = await fetchJsonNoStore(`${baseUrl}/manifest.json`);
    if (!isValidDictManifest(remoteRaw)) {
      return {
        ok: false,
        updated: false,
        updatedChunks: [],
        version: settings.remoteDictVersion,
        error: '원격 manifest.json 형식이 올바르지 않습니다.',
      };
    }

    const remoteManifest: DictManifest = remoteRaw;
    const currentHashes = await readCurrentManifestHashes();
    const changedKinds = CHUNK_KINDS.filter(
      (kind) => currentHashes?.[kind] !== remoteManifest.hashes[kind],
    );

    const payload: Record<string, unknown> = {};
    if (changedKinds.length > 0) {
      const downloaded = await Promise.all(
        changedKinds.map(async (kind) => {
          const data = await fetchJsonNoStore(
            `${baseUrl}/${kind}.json`,
            remoteManifest.hashes[kind],
          );
          if (!validateChunkData(kind, data)) {
            throw new Error(`원격 ${kind}.json 형식이 올바르지 않습니다.`);
          }
          return [kind, data] as const;
        }),
      );

      for (const [kind, data] of downloaded) {
        payload[dictStorageKey(kind)] = data;
      }
      payload[STORAGE_KEYS.manifest] = remoteManifest;
      await chrome.storage.local.set(payload);
    }

    await saveSettings({
      remoteDictVersion: remoteManifest.version,
      lastCheckedAt: Date.now(),
    });

    return {
      ok: true,
      updated: changedKinds.length > 0,
      updatedChunks: changedKinds,
      version: remoteManifest.version,
    };
  } catch (error) {
    return {
      ok: false,
      updated: false,
      updatedChunks: [],
      version: settings.remoteDictVersion,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function clearRemoteDict(): Promise<{ ok: true }> {
  await chrome.storage.local.remove([
    STORAGE_KEYS.names,
    STORAGE_KEYS.mods,
    STORAGE_KEYS.descriptions,
    STORAGE_KEYS.manifest,
  ]);
  await saveSettings({
    remoteDictVersion: null,
    lastCheckedAt: null,
  });
  return { ok: true };
}

export default defineBackground(() => {
  chrome.runtime.onInstalled.addListener(() => {
    void (async () => {
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEYS.settings);
        if (!stored[STORAGE_KEYS.settings]) {
          await chrome.storage.local.set({
            [STORAGE_KEYS.settings]: DEFAULT_SETTINGS,
          });
        }
        await chrome.alarms.create(DICT_SYNC_ALARM, {
          periodInMinutes: DICT_SYNC_PERIOD_MINUTES,
        });
      } catch (error) {
        console.error('[maxroll-poe2-kr] onInstalled error:', error);
      }
    })();
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== DICT_SYNC_ALARM) return;
    void (async () => {
      try {
        await checkAndUpdateRemoteDict();
      } catch (error) {
        console.error('[maxroll-poe2-kr] alarm dict-sync error:', error);
      }
    })();
  });

  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) {
      return false;
    }
    if (!isRecord(message) || typeof message.type !== 'string') {
      return false;
    }

    if (message.type === 'CHECK_DICT_UPDATE') {
      void (async () => {
        try {
          const result = await checkAndUpdateRemoteDict();
          sendResponse(result);
        } catch (error) {
          sendResponse({
            ok: false,
            updated: false,
            updatedChunks: [],
            version: null,
            error: error instanceof Error ? error.message : String(error),
          } satisfies DictUpdateResult);
        }
      })();
      return true;
    }

    if (message.type === 'CLEAR_REMOTE_DICT') {
      void (async () => {
        try {
          const result = await clearRemoteDict();
          sendResponse(result);
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })();
      return true;
    }

    return false;
  });
});
