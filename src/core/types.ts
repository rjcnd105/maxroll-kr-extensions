export type DictChunkKind = 'names' | 'mods' | 'descriptions';

export interface DictManifest {
  version: string;
  poe2Version: string;
  generatedAt: string;
  counts: {
    names: number;
    exactLines: number;
    templates: number;
    descriptions: number;
  };
  hashes: Record<DictChunkKind, string>;
}

/**
 * Chunk 1 (loaded lazily on first visible PoE2 element or tooltip):
 * Exact lowercase English -> Korean mapping for items, uniques, passives,
 * skill/support gems, ascendancies, keywords, tags, item classes, and UI labels.
 */
export interface NamesDict {
  exact: Record<string, string>;
  /** Short UI/keyword terms used inside regex fallback composition */
  terms: Record<string, string>;
}

/**
 * Chunk 2 (loaded lazily only when the first tooltip or stat block renders):
 * O(1) skeleton-indexed modifier templates + static mod lines + slot/context prefixes.
 */
export interface ModsDict {
  /** Static non-numeric mod lines (lowercase EN -> KR) */
  exactLines: Record<string, string>;
  /**
   * Normalized skeleton (lowercase EN with numeric/range tokens replaced by `#`)
   * -> Korean template using `{0}`, `{1}`, ... positional placeholders.
   */
  templates: Record<string, string>;
  /** Slot/context prefixes such as "helmet:" -> "투구:" */
  prefixes: Record<string, string>;
}

/**
 * Chunk 3 (loaded lazily only when a gem/item/keyword description block renders):
 * Paragraph-level descriptions for gems, items, and keywords.
 */
export interface DescriptionsDict {
  exact: Record<string, string>;
  templates: Record<string, string>;
}

export type TranslationMode = 'name' | 'mod' | 'description' | 'auto';

export interface ExtensionSettings {
  enabled: boolean;
  /** Keep original English tooltip/title attribute on hover for reference */
  showOriginalHint: boolean;
  /** Optional GitHub raw base URL for live poe2db dictionary updates */
  remoteDictBaseUrl: string;
  /** Last dictionary sync metadata */
  remoteDictVersion: string | null;
  lastCheckedAt: number | null;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  showOriginalHint: true,
  remoteDictBaseUrl:
    'https://raw.githubusercontent.com/rjcnd105/maxroll-kr-extensions/main/public/dict',
  remoteDictVersion: null,
  lastCheckedAt: null,
};

export type TranslatorLifecycle = 'dormant' | 'observing' | 'paused';

export type RuntimeMessage =
  | { type: 'GET_STATUS' }
  | { type: 'SET_ENABLED'; enabled: boolean }
  | { type: 'SET_SETTINGS'; patch: Partial<ExtensionSettings> }
  | { type: 'CHECK_DICT_UPDATE' }
  | { type: 'CLEAR_REMOTE_DICT' }
  | { type: 'COLLECT_MISSING' };

export interface DictStats {
  loadedChunks: DictChunkKind[];
  cacheSize: number;
  translatedNodes: number;
  lastTooltipMs: number;
}
