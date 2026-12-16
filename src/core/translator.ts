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
const LIST_NUMBER_PREFIX_RE = /^(\d+\.\s+)(.+)$/;
const LOCAL_SUFFIX_RE = /^(.+?)\s*\(local\)$/i;
const MULTI_SLOT_SPLIT_RE = /\s*,\s*|\s+or\s+/i;
const UNIT_PLURAL_PAIRS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bsecond\b/g, 'seconds'],
  [/\bseconds\b/g, 'second'],
  [/\bmetre\b/g, 'metres'],
  [/\bmetres\b/g, 'metre'],
  [/\benemy\b/g, 'enemies'],
  [/\benemies\b/g, 'enemy'],
];

function lookupDirectModTemplate(
  skeleton: string,
  templates: Record<string, string>,
): string | null {
  const direct =
    ownString(templates, skeleton) ??
    ownString(templates, `${skeleton}s`) ??
    (skeleton.endsWith('s')
      ? ownString(templates, skeleton.slice(0, -1))
      : undefined);
  if (direct !== undefined) {
    return direct;
  }

  for (let i = 0; i < UNIT_PLURAL_PAIRS.length; i++) {
    const [re, rep] = UNIT_PLURAL_PAIRS[i]!;
    if (!re.test(skeleton)) continue;
    re.lastIndex = 0;
    const alt = skeleton.replace(re, rep);
    const hit = ownString(templates, alt);
    if (hit !== undefined) {
      return hit;
    }
  }

  return lookupPolarityFlip(skeleton, templates);
}

function lookupModTemplate(
  skeleton: string,
  templates: Record<string, string>,
): { tpl: string; stripLeadingPlus: boolean } | null {
  const direct = lookupDirectModTemplate(skeleton, templates);
  if (direct !== null) {
    return { tpl: direct, stripLeadingPlus: false };
  }

  // Maxroll Stat Priority / range lines often omit the leading '+' ("# to maximum Life", "(0-5) second to ...")
  if (skeleton.startsWith('#')) {
    const plusHit = lookupDirectModTemplate(`+${skeleton}`, templates);
    if (plusHit !== null) {
      return { tpl: plusHit, stripLeadingPlus: true };
    }
  }

  return null;
}

function applyModTemplate(
  tpl: string,
  values: readonly string[],
  stripLeadingPlus: boolean,
): string {
  const effectiveTpl = stripLeadingPlus ? tpl.replace(/\+(?=\{0\})/, '') : tpl;
  return applyTemplate(effectiveTpl, values);
}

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

  private lookupSinglePrefix(segmentLower: string): string | undefined {
    const seg = segmentLower.trim();
    if (!seg) return undefined;
    const withColon = `${seg}:`;
    const direct =
      ownString(this.mods?.prefixes, withColon) ??
      ownString(this.mods?.prefixes, seg) ??
      (seg.endsWith('s')
        ? ownString(this.mods?.prefixes, `${seg.slice(0, -1)}:`) ??
          ownString(this.mods?.prefixes, seg.slice(0, -1))
        : undefined);
    if (direct !== undefined) {
      return direct.endsWith(':') ? direct.slice(0, -1) : direct;
    }
    if (seg.length <= 28 && this.names !== null) {
      return (
        ownString(this.names.exact, seg) ??
        ownString(this.names.terms, seg) ??
        (seg.endsWith('s')
          ? ownString(this.names.exact, seg.slice(0, -1)) ??
            ownString(this.names.terms, seg.slice(0, -1))
          : undefined)
      );
    }
    return undefined;
  }

  private resolveColonPrefix(withoutColon: string): string | undefined {
    const single = this.lookupSinglePrefix(withoutColon);
    if (single !== undefined) {
      return `${single}:`;
    }
    if (
      withoutColon.length <= 64 &&
      (withoutColon.includes(' or ') || withoutColon.includes(', '))
    ) {
      const parts = withoutColon
        .split(MULTI_SLOT_SPLIT_RE)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length >= 2 && parts.length <= 4) {
        const krParts: string[] = [];
        for (const p of parts) {
          const hit = this.lookupSinglePrefix(p);
          if (hit === undefined) return undefined;
          krParts.push(hit);
        }
        const joined =
          krParts.length === 2
            ? `${krParts[0]} 또는 ${krParts[1]}`
            : `${krParts.slice(0, -1).join(', ')} 또는 ${krParts[krParts.length - 1]}`;
        return `${joined}:`;
      }
    }
    return undefined;
  }

  private resolveMagicItemName(lower: string): string | null {
    if (
      this.names === null ||
      !lower.includes(' ') ||
      lower.includes(':') ||
      lower.includes('\n') ||
      DIGIT_RE.test(lower)
    ) {
      return null;
    }

    let stem = lower;
    let krSuffix: string | undefined;
    const ofIdx = lower.indexOf(' of ');
    if (ofIdx > 0) {
      const candidateSuffix = lower.slice(ofIdx + 1);
      const suffixHit = ownString(this.names.terms, candidateSuffix);
      if (suffixHit !== undefined) {
        krSuffix = suffixHit;
        stem = lower.slice(0, ofIdx);
      }
    }

    if (krSuffix !== undefined && (stem.endsWith('flask') || stem.endsWith('charm'))) {
      const directBase = ownString(this.names.exact, stem);
      if (directBase !== undefined) {
        return `${directBase} ${krSuffix}`;
      }
    }

    // Try 1-word (and 2-word) prefix + exact Flask/Charm base item name
    let spIdx = stem.indexOf(' ');
    let attempts = 0;
    while (spIdx > 0 && attempts < 2) {
      const prefixPart = stem.slice(0, spIdx);
      const basePart = stem.slice(spIdx + 1);
      if (basePart.endsWith('flask') || basePart.endsWith('charm')) {
        const krPrefix = ownString(this.names.terms, prefixPart);
        if (krPrefix !== undefined) {
          const krBase = ownString(this.names.exact, basePart);
          if (krBase !== undefined) {
            return krSuffix !== undefined
              ? `${krPrefix} ${krBase} ${krSuffix}`
              : `${krPrefix} ${krBase}`;
          }
        }
      }
      spIdx = stem.indexOf(' ', spIdx + 1);
      attempts++;
    }

    return null;
  }

  private resolveNormalized(
    norm: string,
    mode: TranslationMode,
    depth: number,
  ): string | null {
    const lower = norm.toLowerCase();

    // 1. Exact name lookup (with possessive "'s", plural "s", "Spectre: X", and magic item affix fallback)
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

      if (lower.startsWith('spectre:') && depth < MAX_RECURSION_DEPTH) {
        const rest = norm.slice(8).trim();
        if (rest) {
          const restKr =
            ownString(this.names.exact, rest.toLowerCase()) ??
            this.resolveNormalized(rest, 'name', depth + 1);
          if (restKr !== null) {
            return `망령: ${restKr}`;
          }
        }
      }

      const magicKr = this.resolveMagicItemName(lower);
      if (magicKr !== null) {
        return magicKr;
      }
    }

    // 1b. Maxroll Stat Priority list prefix ("1. ...") and trailing "(local)" wrapper
    if (mode !== 'name' && depth < MAX_RECURSION_DEPTH) {
      const listMatch = LIST_NUMBER_PREFIX_RE.exec(norm);
      if (listMatch?.[1] && listMatch[2]) {
        const inner = this.resolveNormalized(listMatch[2].trim(), mode, depth + 1);
        if (inner !== null) {
          return `${listMatch[1]}${inner}`;
        }
      }

      const localMatch = LOCAL_SUFFIX_RE.exec(norm);
      if (localMatch?.[1]) {
        const inner = this.resolveNormalized(localMatch[1].trim(), mode, depth + 1);
        if (inner !== null) {
          return `${inner} (지역)`;
        }
      }
    }

    let skeletonResult: { skeleton: string; values: string[] } | null = null;
    const getSkeleton = () => {
      if (skeletonResult === null) {
        const extracted = extractSkeletonFromLower(lower);
        // Support literal '#' placeholders in Maxroll Stat Priority notes ("# to maximum Life", "Adds # to # Fire Damage")
        if (extracted.values.length === 0 && extracted.skeleton.includes('#')) {
          const hashes = extracted.skeleton.match(/#/g);
          skeletonResult = {
            skeleton: extracted.skeleton,
            values: hashes ? hashes.map(() => '#') : extracted.values,
          };
        } else {
          skeletonResult = extracted;
        }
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
        const barePrefix = this.resolveColonPrefix(lower.slice(0, -1).trim());
        if (barePrefix !== undefined) {
          return barePrefix;
        }
      }

      if (depth < MAX_RECURSION_DEPTH) {
        const colonIdx = norm.indexOf(':');
        if (colonIdx > 0 && colonIdx < norm.length - 1) {
          const withoutColon = lower.slice(0, colonIdx).trim();
          const krPrefix = this.resolveColonPrefix(withoutColon);
          if (krPrefix !== undefined) {
            const rest = norm.slice(colonIdx + 1).trim();
            if (rest) {
              const krRest = this.resolveNormalized(rest, mode, depth + 1);
              if (krRest !== null) {
                return `${krPrefix} ${krRest}`;
              }
            }
          }
        }
      }

      const { skeleton, values } = getSkeleton();
      const modHit = lookupModTemplate(skeleton, this.mods.templates);
      if (modHit !== null) {
        return applyModTemplate(modHit.tpl, values, modHit.stripLeadingPlus);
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

    // 5. Multi-clause split on "\n" (trying mid-sentence wrap join first) or " / "
    if (mode !== 'name' && depth < MAX_RECURSION_DEPTH) {
      if (norm.indexOf('\n') !== -1) {
        const collapsed = norm.replace(/\s*\n\s*/g, ' ').trim();
        if (collapsed && collapsed !== norm) {
          const joinedHit = this.resolveNormalized(collapsed, mode, depth + 1);
          if (joinedHit !== null) {
            return joinedHit;
          }
        }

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
