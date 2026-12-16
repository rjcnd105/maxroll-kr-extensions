import type {
  DescriptionsDict,
  DictChunkKind,
  DictStats,
  ModsDict,
  NamesDict,
  TranslationMode,
} from './types';
import { DEFAULT_LRU_MAX_SIZE, LruCache } from './lru';
import {
  applyTemplate,
  extractSkeletonFromLower,
  isTranslatableCandidate,
  normalizeText,
  ownString,
} from './skeleton';
import { applyFallbackRules, createTermLookup, type TermLookup } from './fallback-rules';

export interface ChunkLoader {
  loadNames(): Promise<NamesDict>;
  loadMods(): Promise<ModsDict>;
  loadDescriptions(): Promise<DescriptionsDict>;
}

export interface TranslatorOptions {
  maxCacheSize?: number;
}

const DIGIT_RE = /\d/;
const DESCRIPTION_MIN_LEN = 45;
const MAX_RECURSION_DEPTH = 2;

const REDUCED_RE = /\breduced\b/g;
const INCREASED_RE = /\bincreased\b/g;
const LESS_RE = /\bless\b/g;
const MORE_RE = /\bmore\b/g;
const MINUS_HASH_RE = /-#/g;
const PLUS_HASH_RE = /\+#/g;

function countSpaces(s: string): number {
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 32) count++;
  }
  return count;
}

function looksLikeModOrProperty(norm: string): boolean {
  if (DIGIT_RE.test(norm)) return true;
  if (countSpaces(norm) >= 3) return true;
  if (norm.indexOf(':') !== -1) return true;
  if (norm.indexOf('\n') !== -1) return true;
  if (norm.indexOf(' / ') !== -1) return true;
  if (norm.indexOf(', ') !== -1) return true;
  return false;
}

function lookupPolarityFlip(
  skeleton: string,
  templates: Record<string, string>,
): string | null {
  if (skeleton.includes('reduced')) {
    const flipped = skeleton.replace(REDUCED_RE, 'increased');
    const tpl = ownString(templates, flipped);
    if (tpl !== undefined && tpl.includes('증가')) {
      return tpl.replaceAll('증가', '감소');
    }
  } else if (skeleton.includes('increased')) {
    const flipped = skeleton.replace(INCREASED_RE, 'reduced');
    const tpl = ownString(templates, flipped);
    if (tpl !== undefined && tpl.includes('감소')) {
      return tpl.replaceAll('감소', '증가');
    }
  }

  if (skeleton.includes('less')) {
    const flipped = skeleton.replace(LESS_RE, 'more');
    const tpl = ownString(templates, flipped);
    if (tpl !== undefined && tpl.includes('증폭')) {
      return tpl.replaceAll('증폭', '감폭');
    }
  } else if (skeleton.includes('more')) {
    const flipped = skeleton.replace(MORE_RE, 'less');
    const tpl = ownString(templates, flipped);
    if (tpl !== undefined && tpl.includes('감폭')) {
      return tpl.replaceAll('감폭', '증폭');
    }
  }

  if (skeleton.includes('-#')) {
    const flipped = skeleton.replace(MINUS_HASH_RE, '+#');
    const tpl = ownString(templates, flipped);
    if (tpl !== undefined && tpl.includes('+{')) {
      return tpl.replace(/\+(?=\{\d+\})/g, '-');
    }
  } else if (skeleton.includes('+#')) {
    const flipped = skeleton.replace(PLUS_HASH_RE, '-#');
    const tpl = ownString(templates, flipped);
    if (tpl !== undefined && tpl.includes('-{')) {
      return tpl.replace(/-(?=\{\d+\})/g, '+');
    }
  }

  return null;
}

export class Poe2Translator {
  private readonly loader: ChunkLoader;
  private readonly cache: LruCache<string, string | null>;

  private names: NamesDict | null = null;
  private mods: ModsDict | null = null;
  private descriptions: DescriptionsDict | null = null;

  private namesPromise: Promise<NamesDict> | null = null;
  private modsPromise: Promise<ModsDict> | null = null;
  private descriptionsPromise: Promise<DescriptionsDict> | null = null;

  private termLookup: TermLookup;
  private generation = 0;
  private translatedNodes = 0;
  private lastTooltipMs = 0;

  constructor(loader: ChunkLoader, options: TranslatorOptions = {}) {
    this.loader = loader;
    this.cache = new LruCache<string, string | null>(
      options.maxCacheSize ?? DEFAULT_LRU_MAX_SIZE,
    );
    this.termLookup = createTermLookup(null);
  }

  isChunkLoaded(kind: DictChunkKind): boolean {
    switch (kind) {
      case 'names':
        return this.names !== null;
      case 'mods':
        return this.mods !== null;
      case 'descriptions':
        return this.descriptions !== null;
    }
  }

  async ensureChunk(kind: DictChunkKind): Promise<void> {
    const gen = this.generation;

    if (kind === 'names') {
      if (this.names !== null) return;
      if (this.namesPromise === null) {
        this.namesPromise = (async () => {
          try {
            const dict = await this.loader.loadNames();
            if (this.generation === gen) {
              this.names = dict;
              this.termLookup = createTermLookup(dict);
              this.cache.clear();
            }
            return dict;
          } catch (err) {
            if (this.generation === gen) {
              this.namesPromise = null;
            }
            throw err;
          }
        })();
      }
      await this.namesPromise;
      return;
    }

    if (kind === 'mods') {
      if (this.mods !== null) return;
      if (this.modsPromise === null) {
        this.modsPromise = (async () => {
          try {
            const dict = await this.loader.loadMods();
            if (this.generation === gen) {
              this.mods = dict;
              this.cache.clear();
            }
            return dict;
          } catch (err) {
            if (this.generation === gen) {
              this.modsPromise = null;
            }
            throw err;
          }
        })();
      }
      await this.modsPromise;
      return;
    }

    if (this.descriptions !== null) return;
    if (this.descriptionsPromise === null) {
      this.descriptionsPromise = (async () => {
        try {
          const dict = await this.loader.loadDescriptions();
          if (this.generation === gen) {
            this.descriptions = dict;
            this.cache.clear();
          }
          return dict;
        } catch (err) {
          if (this.generation === gen) {
            this.descriptionsPromise = null;
          }
          throw err;
        }
      })();
    }
    await this.descriptionsPromise;
  }

  async translate(
    text: string,
    mode: TranslationMode = 'auto',
  ): Promise<string | null> {
    if (!isTranslatableCandidate(text)) {
      return null;
    }

    const norm = normalizeText(text);
    if (!norm) return null;

    if (mode === 'name') {
      await this.ensureChunk('names');
      return this.translateNormalizedSync(norm, 'name');
    }

    if (mode === 'mod') {
      await Promise.all([this.ensureChunk('names'), this.ensureChunk('mods')]);
      return this.translateNormalizedSync(norm, 'mod');
    }

    if (mode === 'description') {
      await Promise.all([
        this.ensureChunk('names'),
        this.ensureChunk('mods'),
        this.ensureChunk('descriptions'),
      ]);
      return this.translateNormalizedSync(norm, 'description');
    }

    // mode === 'auto': strictly minimal lazy chunk loading
    await this.ensureChunk('names');

    const autoCacheKey = `auto\0${norm}`;
    const cachedAuto = this.cache.get(autoCacheKey);
    if (cachedAuto !== undefined && cachedAuto !== null) {
      this.translatedNodes++;
      return cachedAuto;
    }

    const lower = norm.toLowerCase();
    const exactName = ownString(this.names?.exact, lower);
    if (exactName !== undefined) {
      this.cache.set(autoCacheKey, exactName);
      this.translatedNodes++;
      return exactName;
    }

    const needMods = looksLikeModOrProperty(norm);
    const needDescriptions = norm.length >= DESCRIPTION_MIN_LEN;
    if (
      cachedAuto === null &&
      (!needMods || this.mods !== null) &&
      (!needDescriptions || this.descriptions !== null)
    ) {
      return null;
    }

    if (needMods) {
      await this.ensureChunk('mods');
      const modAttempt = this.resolveNormalized(norm, 'mod', 0);
      if (modAttempt !== null) {
        this.cache.set(autoCacheKey, modAttempt);
        this.translatedNodes++;
        return modAttempt;
      }
    }

    if (needDescriptions) {
      await this.ensureChunk('descriptions');
    }

    return this.translateNormalizedSync(norm, 'auto');
  }

  translateSync(
    text: string,
    mode: TranslationMode = 'auto',
  ): string | null {
    if (!isTranslatableCandidate(text)) {
      return null;
    }
    const norm = normalizeText(text);
    if (!norm) return null;
    return this.translateNormalizedSync(norm, mode);
  }

  private translateNormalizedSync(
    norm: string,
    mode: TranslationMode,
  ): string | null {
    const cacheKey = `${mode}\0${norm}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      if (cached !== null) {
        this.translatedNodes++;
      }
      return cached;
    }

    const result = this.resolveNormalized(norm, mode, 0);
    this.cache.set(cacheKey, result);
    if (result !== null) {
      this.translatedNodes++;
    }
    return result;
  }

  private resolveNormalized(
    norm: string,
    mode: TranslationMode,
    depth: number,
  ): string | null {
    const lower = norm.toLowerCase();

    // 1. Exact name lookup (with possessive "'s" and plural "s" fallback for inline guide prose)
    const exactName = ownString(this.names?.exact, lower);
    if (exactName !== undefined) {
      return exactName;
    }
    if (this.names !== null) {
      if (lower.endsWith("'s") && lower.length > 4) {
        const baseKr = ownString(this.names.exact, lower.slice(0, -2));
        if (baseKr !== undefined) {
          return `${baseKr}의`;
        }
      } else if (lower.endsWith('s') && lower.length > 4) {
        const singularKr = ownString(this.names.exact, lower.slice(0, -1));
        if (singularKr !== undefined) {
          return singularKr;
        }
      }
    }

    let skeletonResult: { skeleton: string; values: string[] } | null = null;
    const getSkeleton = () => {
      if (skeletonResult === null) {
        skeletonResult = extractSkeletonFromLower(lower);
      }
      return skeletonResult;
    };

    // 2. Mods lookup (exact line, prefix split, skeleton template, polarity flip)
    if (mode !== 'name' && this.mods !== null) {
      const exactMod = ownString(this.mods.exactLines, lower);
      if (exactMod !== undefined) {
        return exactMod;
      }

      if (lower.endsWith(':')) {
        const barePrefix =
          ownString(this.mods.prefixes, lower) ??
          ownString(this.mods.prefixes, lower.slice(0, -1).trim());
        if (barePrefix !== undefined) {
          return barePrefix.endsWith(':') ? barePrefix : `${barePrefix}:`;
        }
      }

      if (depth < MAX_RECURSION_DEPTH) {
        const colonIdx = norm.indexOf(':');
        if (colonIdx > 0 && colonIdx < norm.length - 1) {
          const withColon = lower.slice(0, colonIdx + 1).trim();
          const withoutColon = lower.slice(0, colonIdx).trim();
          const krPrefixRaw =
            ownString(this.mods.prefixes, withColon) ??
            ownString(this.mods.prefixes, withoutColon) ??
            (withoutColon.endsWith('s')
              ? ownString(this.mods.prefixes, `${withoutColon.slice(0, -1)}:`) ??
                ownString(this.mods.prefixes, withoutColon.slice(0, -1))
              : undefined) ??
            (withoutColon.length <= 28
              ? ownString(this.names?.exact, withoutColon) ??
                ownString(this.names?.terms, withoutColon)
              : undefined);
          if (krPrefixRaw !== undefined) {
            const rest = norm.slice(colonIdx + 1).trim();
            if (rest) {
              const krRest = this.resolveNormalized(rest, mode, depth + 1);
              if (krRest !== null) {
                const krPrefix = krPrefixRaw.endsWith(':')
                  ? krPrefixRaw
                  : `${krPrefixRaw}:`;
                return `${krPrefix} ${krRest}`;
              }
            }
          }
        }
      }

      const { skeleton, values } = getSkeleton();
      const modTpl =
        ownString(this.mods.templates, skeleton) ??
        ownString(this.mods.templates, `${skeleton}s`) ??
        (skeleton.endsWith('s')
          ? ownString(this.mods.templates, skeleton.slice(0, -1))
          : undefined);
      if (modTpl !== undefined) {
        return applyTemplate(modTpl, values);
      }

      const flippedTpl = lookupPolarityFlip(skeleton, this.mods.templates);
      if (flippedTpl !== null) {
        return applyTemplate(flippedTpl, values);
      }
    }

    // 3. Descriptions lookup
    if (
      this.descriptions !== null &&
      (mode === 'description' ||
        (mode === 'auto' && norm.length >= DESCRIPTION_MIN_LEN))
    ) {
      const exactDesc = ownString(this.descriptions.exact, lower);
      if (exactDesc !== undefined) {
        return exactDesc;
      }
      const { skeleton, values } = getSkeleton();
      const descTpl = ownString(this.descriptions.templates, skeleton);
      if (descTpl !== undefined) {
        return applyTemplate(descTpl, values);
      }
    }

    // 4. Patch-resilient regex fallback rules
    if (mode !== 'name') {
      const fallback = applyFallbackRules(norm, this.termLookup);
      if (fallback !== null) {
        return fallback;
      }
    }

    // 5. Multi-clause split on "\n" or " / "
    if (mode !== 'name' && depth < MAX_RECURSION_DEPTH) {
      if (norm.indexOf('\n') !== -1) {
        const lines = norm.split('\n');
        let anyTranslated = false;
        const out = lines.map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          const translated = this.resolveNormalized(trimmed, mode, depth + 1);
          if (translated !== null) {
            anyTranslated = true;
            return translated;
          }
          return trimmed;
        });
        if (anyTranslated) {
          return out.join('\n');
        }
      }

      if (norm.indexOf(' / ') !== -1) {
        const parts = norm.split(' / ');
        let anyTranslated = false;
        const out = parts.map((part) => {
          const trimmed = part.trim();
          if (!trimmed) return part;
          const translated = this.resolveNormalized(trimmed, mode, depth + 1);
          if (translated !== null) {
            anyTranslated = true;
            return translated;
          }
          return trimmed;
        });
        if (anyTranslated) {
          return out.join(' / ');
        }
      }
    }

    return null;
  }

  recordTooltipMs(ms: number): void {
    this.lastTooltipMs = ms;
  }

  getStats(): DictStats {
    const loadedChunks: DictChunkKind[] = [];
    if (this.names !== null) loadedChunks.push('names');
    if (this.mods !== null) loadedChunks.push('mods');
    if (this.descriptions !== null) loadedChunks.push('descriptions');

    return {
      loadedChunks,
      cacheSize: this.cache.size,
      translatedNodes: this.translatedNodes,
      lastTooltipMs: this.lastTooltipMs,
    };
  }

  resetCache(): void {
    this.cache.clear();
  }

  reloadChunks(): void {
    this.generation++;
    this.names = null;
    this.mods = null;
    this.descriptions = null;
    this.namesPromise = null;
    this.modsPromise = null;
    this.descriptionsPromise = null;
    this.termLookup = createTermLookup(null);
    this.cache.clear();
  }
}
