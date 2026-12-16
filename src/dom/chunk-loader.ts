import type { ChunkLoader } from '../core/translator';
import {
  DEFAULT_SETTINGS,
  type DescriptionsDict,
  type DictChunkKind,
  type DictManifest,
  type DictStats,
  type ExtensionSettings,
  type ModsDict,
  type NamesDict,
  type TranslatorLifecycle,
} from '../core/types';

export const STORAGE_KEYS = {
  names: 'dict:names',
  mods: 'dict:mods',
  descriptions: 'dict:descriptions',
  manifest: 'dict:manifest',
  settings: 'settings',
} as const;

export function dictStorageKey(kind: DictChunkKind): string {
  return `dict:${kind}`;
}

export interface ContentStatusResponse {
  ok: true;
  lifecycle: TranslatorLifecycle;
  isPoe2Route: boolean;
  settings: ExtensionSettings;
  stats: DictStats;
  manifestVersion: string | null;
}

export interface MissingTextsReport {
  names: string[];
  mods: string[];
  descriptions: string[];
  url: string;
  collectedAt: string;
}

export interface DictUpdateResult {
  ok: boolean;
  updated: boolean;
  updatedChunks: DictChunkKind[];
  version: string | null;
  reason?: string;
  error?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidNamesDict(value: unknown): value is NamesDict {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.exact) &&
    isPlainRecord(value.terms)
  );
}

export function isValidModsDict(value: unknown): value is ModsDict {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.exactLines) &&
    isPlainRecord(value.templates) &&
    isPlainRecord(value.prefixes)
  );
}

export function isValidDescriptionsDict(
  value: unknown,
): value is DescriptionsDict {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.exact) &&
    isPlainRecord(value.templates)
  );
}

export function isValidDictManifest(value: unknown): value is DictManifest {
  if (!isPlainRecord(value)) return false;
  if (
    typeof value.version !== 'string' ||
    typeof value.poe2Version !== 'string' ||
    typeof value.generatedAt !== 'string'
  ) {
    return false;
  }
  if (!isPlainRecord(value.counts) || !isPlainRecord(value.hashes)) {
    return false;
  }
  return (
    typeof value.hashes.names === 'string' &&
    typeof value.hashes.mods === 'string' &&
    typeof value.hashes.descriptions === 'string'
  );
}

export function parseSettings(raw: unknown): ExtensionSettings {
  if (!isPlainRecord(raw)) {
    return { ...DEFAULT_SETTINGS };
  }
  return {
    enabled:
      typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_SETTINGS.enabled,
    showOriginalHint:
      typeof raw.showOriginalHint === 'boolean'
        ? raw.showOriginalHint
        : DEFAULT_SETTINGS.showOriginalHint,
    remoteDictBaseUrl:
      typeof raw.remoteDictBaseUrl === 'string'
        ? raw.remoteDictBaseUrl
        : DEFAULT_SETTINGS.remoteDictBaseUrl,
    remoteDictVersion:
      typeof raw.remoteDictVersion === 'string' ||
      raw.remoteDictVersion === null
        ? raw.remoteDictVersion
        : DEFAULT_SETTINGS.remoteDictVersion,
    lastCheckedAt:
      typeof raw.lastCheckedAt === 'number' || raw.lastCheckedAt === null
        ? raw.lastCheckedAt
        : DEFAULT_SETTINGS.lastCheckedAt,
  };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.settings);
    return parseSettings(stored[STORAGE_KEYS.settings]);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(
  patch: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next: ExtensionSettings = { ...current, ...patch };
  await chrome.storage.local.set({ [STORAGE_KEYS.settings]: next });
  return next;
}

export async function loadCurrentManifestVersion(): Promise<string | null> {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.manifest);
    const localManifest = stored[STORAGE_KEYS.manifest];
    if (isValidDictManifest(localManifest)) {
      return localManifest.version;
    }
  } catch {
    // Fall through to bundled manifest
  }

  try {
    const url = chrome.runtime.getURL('dict/manifest.json');
    const res = await fetch(url);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return isValidDictManifest(data) ? data.version : null;
  } catch {
    return null;
  }
}

async function loadChunkWithFallback<T>(
  kind: DictChunkKind,
  validator: (value: unknown) => value is T,
): Promise<T> {
  const storageKey = dictStorageKey(kind);

  try {
    const stored = await chrome.storage.local.get(storageKey);
    const cached = stored[storageKey];
    if (validator(cached)) {
      return cached;
    }
  } catch {
    // Storage unavailable or corrupted: fall back to bundled JSON
  }

  const url = chrome.runtime.getURL(`dict/${kind}.json`);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load bundled dict/${kind}.json (${res.status})`);
  }
  const parsed: unknown = await res.json();
  if (!validator(parsed)) {
    throw new Error(`Invalid schema in bundled dict/${kind}.json`);
  }
  return parsed;
}

export class ChromeChunkLoader implements ChunkLoader {
  async loadNames(): Promise<NamesDict> {
    return loadChunkWithFallback('names', isValidNamesDict);
  }

  async loadMods(): Promise<ModsDict> {
    return loadChunkWithFallback('mods', isValidModsDict);
  }

  async loadDescriptions(): Promise<DescriptionsDict> {
    return loadChunkWithFallback('descriptions', isValidDescriptionsDict);
  }
}

export function createChromeChunkLoader(): ChunkLoader {
  return new ChromeChunkLoader();
}
