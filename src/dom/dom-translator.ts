import type { Poe2Translator } from '../core/translator';
import type { DictChunkKind, TranslationMode } from '../core/types';
import { isTranslatableCandidate, normalizeText } from '../core/skeleton';
import type { MissingTextsReport } from './chunk-loader';
import {
  RestoreStore,
  type ChildTextBackup,
  type SpanTextBackup,
} from './restore';

export const TOOLTIP_FRAME_SELECTOR = '.uitools-tooltip-frame';
export const TOOLTIP_ROOT_SELECTOR = '#uitools-tooltip-root, .uitools-tooltip-frame';

export interface SelectorRule {
  readonly selector: string;
  readonly mode: TranslationMode;
}

/**
 * Ordered from most specific to fallback so every element inside a tooltip
 * receives the narrowest translation mode (minimizing lazy chunk loads).
 */
export const TOOLTIP_SELECTOR_RULES: readonly SelectorRule[] = [
  // Descriptions (only loads descriptions chunk when actually present)
  { selector: '.poe2-itemPopup .poe2-descrText .poe2-lc', mode: 'description' },
  { selector: '.poe2-gemPopup .poe2-description', mode: 'description' },
  { selector: '.poe2-gemPopup .poe2-descrText', mode: 'description' },
  { selector: '.poe2-descrText .poe2-lc', mode: 'description' },
  { selector: '.poe2-description', mode: 'description' },
  { selector: '.poe2-descrText', mode: 'description' },

  // Names & tags
  { selector: '.poe2-passivePopup .poe2-passiveName', mode: 'name' },
  { selector: '.poe2-itemPopup .poe2-itemName', mode: 'name' },
  { selector: '.poe2-gemPopup .poe2-name', mode: 'name' },
  { selector: '.poe2-gemPopup .poe2-tags .poe2-keyword', mode: 'name' },
  { selector: '.poe2-passiveName', mode: 'name' },
  { selector: '.poe2-name', mode: 'name' },

  // Modifiers, properties, requirements & notes
  { selector: '.poe2-passivePopup .poe2-explicitMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-passivePopup .poe2-lockNotice', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-displayProperty .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-requirements .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-implicitMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-explicitMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-fracturedMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-craftedMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-enchantMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-runeMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-utilityMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-buildPlannerPanel__level', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-buildPlannerPanel__levelLabel', mode: 'mod' },
  { selector: '.poe2-itemPopup .poe2-buildPlannerPanel__levelValue', mode: 'mod' },
  {
    selector:
      '.poe2-itemPopup .poe2-buildPlannerPanel__notes p, .poe2-itemPopup .poe2-buildPlannerPanel__notes li, .poe2-itemPopup .poe2-buildPlannerPanel__notes div, .poe2-itemPopup .poe2-buildPlannerPanel__notes h1, .poe2-itemPopup .poe2-buildPlannerPanel__notes h2, .poe2-itemPopup .poe2-buildPlannerPanel__notes h3, .poe2-itemPopup .poe2-buildPlannerPanel__notes h4',
    mode: 'mod',
  },
  { selector: '.poe2-itemPopup .poe2-buildPlannerPanel__notes', mode: 'mod' },
  { selector: '.poe2-gemPopup .poe2-category', mode: 'mod' },
  { selector: '.poe2-gemPopup .poe2-displayProperty .poe2-lc', mode: 'mod' },
  { selector: '.poe2-gemPopup .poe2-requirements .poe2-lc', mode: 'mod' },
  { selector: '.poe2-gemPopup .poe2-explicitMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-gemPopup .poe2-qualityText', mode: 'mod' },
  { selector: '.poe2-gemPopup .poe2-qualityMod .poe2-lc', mode: 'mod' },
  { selector: '.poe2-subtitle', mode: 'mod' },
  { selector: '.poe2-variants-header', mode: 'mod' },
  { selector: '.poe2-lockNotice', mode: 'mod' },

  // General keyword / nested tooltip fallback inside .uitools-tooltip-frame
  { selector: '.poe2-lc', mode: 'mod' },
  { selector: '.poe2-keyword', mode: 'name' },
];

/**
 * In-page PoE2 mentions & planner labels observed lazily via IntersectionObserver.
 */
export const IN_PAGE_SELECTOR_RULES: readonly SelectorRule[] = [
  { selector: '.poe2-item-gem', mode: 'name' },
  { selector: '.poe2-item-unique', mode: 'name' },
  { selector: '.poe2-item-rare', mode: 'name' },
  { selector: '.poe2-item-magic', mode: 'name' },
  { selector: '.poe2-item-normal', mode: 'name' },
  { selector: '.poe2-item-currency', mode: 'name' },
  { selector: '.poe2-item-passive', mode: 'name' },
  { selector: '.poe2-active-skill', mode: 'name' },
  { selector: '.poe2-passive-skill', mode: 'name' },
  { selector: '.poe2-passive', mode: 'name' },
  { selector: '.poe2-base-item', mode: 'name' },
  { selector: '.poe2-unique-item', mode: 'name' },
  { selector: '.poe2-tag', mode: 'name' },
  { selector: '.poe2-keyword', mode: 'name' },
  { selector: '[class*="leveling-path_Step__name__"]', mode: 'name' },
  { selector: '[class*="inline-layout_TooltipInline__"] > span:last-child', mode: 'name' },
  { selector: '[class*="skills-v2_name"] > div', mode: 'name' },
  { selector: '[class*="skills-v2_itemType"]', mode: 'mod' },
  { selector: '[class*="skills-v2_gem__"] > span:last-child', mode: 'name' },
  { selector: '[class*="skills-v2_gem__"]', mode: 'name' },
  { selector: '.poe2-stat-name', mode: 'auto' },
  { selector: '.poe2-stat-value', mode: 'auto' },
];

export const IN_PAGE_CANDIDATE_SELECTOR = IN_PAGE_SELECTOR_RULES.map(
  (r) => r.selector,
).join(', ');

const BATCH_SIZE = 20;
const BLOCK_CHILD_SELECTOR = 'p, li, div, ul, ol, h1, h2, h3, h4, table';
const HANGING_WRAP_END_RE =
  /(?:,|\b(?:to|of|for|with|and|or|from|in|on|at|by|as|a|an|the|after|before|if|when|while|that|which|your|its|their|has|have|is|are|be|no|not|uses|within|between|into|onto|under|over|through|without|against|unless|until|than))$/i;
const SKIP_TAG_NAMES = new Set([
  'IMG',
  'SVG',
  'PATH',
  'CANVAS',
  'SCRIPT',
  'STYLE',
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'OPTION',
  'VIDEO',
  'AUDIO',
  'IFRAME',
]);

interface SpanCandidate {
  el: Element;
  origNodes: Node[];
  origTextNodes: ChildTextBackup[];
  newText: string;
  searchToken: string;
}

interface PlacedSpan {
  start: number;
  end: number;
  candidate: SpanCandidate;
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

function isIconOrEmptyElement(el: Element): boolean {
  if (SKIP_TAG_NAMES.has(el.tagName)) return true;
  if (el.classList.contains('poe2-small-icon')) return true;
  return normalizeText(el.textContent ?? '').length === 0;
}

function preserveEdgeSpaces(raw: string, translated: string): string {
  const leading = /^\s*/.exec(raw)?.[0] ?? '';
  const trailing = /\s*$/.exec(raw)?.[0] ?? '';
  return `${leading}${translated}${trailing}`;
}

export function readElementTextWithBreaks(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node as Text).data;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }
  const el = node as Element;
  if (el.tagName === 'BR') {
    return '\n';
  }
  let out = '';
  for (const child of el.childNodes) {
    out += readElementTextWithBreaks(child);
  }
  return out;
}

function appendTextWithBreaks(target: Node[], text: string): void {
  if (!text) return;
  if (!text.includes('\n')) {
    target.push(document.createTextNode(text));
    return;
  }
  const parts = text.split('\n');
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) {
      target.push(document.createElement('br'));
    }
    const part = parts[i];
    if (part) {
      target.push(document.createTextNode(part));
    }
  }
}

function collectDirectTextNodes(el: Element): Text[] {
  const nodes: Text[] = [];
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      nodes.push(child as Text);
    }
  }
  return nodes;
}

function getElementTextNodes(el: Element): Text[] {
  const out: Text[] = [];
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      out.push(child as Text);
    }
  }
  return out;
}

function findNonOverlappingMatch(
  haystack: string,
  needle: string,
  claimed: readonly [number, number][],
): number {
  if (!needle) return -1;
  let fromIndex = 0;
  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) return -1;
    const end = idx + needle.length;
    let overlaps = false;
    for (const [cStart, cEnd] of claimed) {
      if (idx < cEnd && end > cStart) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) {
      return idx;
    }
    fromIndex = idx + 1;
  }
  return -1;
}

export class DomTranslator {
  private readonly translator: Poe2Translator;
  private readonly restoreStore: RestoreStore;
  private showOriginalHint: boolean;
  private mutatingDepth = 0;
  private batchGeneration = 0;

  constructor(
    translator: Poe2Translator,
    restoreStore: RestoreStore,
    showOriginalHint: boolean,
  ) {
    this.translator = translator;
    this.restoreStore = restoreStore;
    this.showOriginalHint = showOriginalHint;
  }

  get isMutating(): boolean {
    return this.mutatingDepth > 0;
  }

  setShowOriginalHint(show: boolean): void {
    this.showOriginalHint = show;
    this.withMutationGuard(() => {
      this.restoreStore.updateTitleHints(show);
    });
  }

  cancelPendingBatches(): void {
    this.batchGeneration++;
  }

  restoreAll(root: ParentNode = document): number {
    this.cancelPendingBatches();
    return this.withMutationGuard(() => this.restoreStore.restoreAll(root));
  }

  resolveInPageMode(el: Element): TranslationMode {
    for (const rule of IN_PAGE_SELECTOR_RULES) {
      if (el.matches(rule.selector)) {
        return rule.mode;
      }
    }
    return 'auto';
  }

  /**
   * Tooltip fast-path: translates a hovered `.uitools-tooltip-frame`
   * immediately while loading ONLY the chunks that tooltip actually needs.
   */
  async translateTooltipRoot(tooltipEl: Element): Promise<number> {
    const targets = this.collectTooltipTargets(tooltipEl);
    if (targets.size === 0) {
      return 0;
    }

    const neededChunks = this.computeNeededChunks(targets.values());
    const unloaded = neededChunks.filter(
      (kind) => !this.translator.isChunkLoaded(kind),
    );

    const t0 = performance.now();
    if (unloaded.length > 0) {
      await Promise.all(
        unloaded.map((kind) => this.translator.ensureChunk(kind)),
      );
      if (!tooltipEl.isConnected) {
        return 0;
      }
    }

    let count = 0;
    this.withMutationGuard(() => {
      for (const [el, mode] of targets) {
        if (!el.isConnected) continue;
        if (this.translateElementSync(el, mode)) {
          count++;
        }
      }
      count += this.translateWrappedModLines(tooltipEl);
    });

    const elapsed = performance.now() - t0;
    if (count > 0 || unloaded.length === 0) {
      this.translator.recordTooltipMs(elapsed);
    }
    return count;
  }

  /**
   * Translates an array of in-page elements in non-blocking `requestAnimationFrame`
   * batches of 20 elements per frame.
   */
  async translateElementsBatched(
    elements: readonly Element[],
    explicitMode?: TranslationMode,
  ): Promise<number> {
    if (elements.length === 0) return 0;

    const gen = this.batchGeneration;
    const items: Array<{ el: Element; mode: TranslationMode }> = [];
    const seen = new Set<Element>();

    for (const el of elements) {
      if (!el.isConnected || seen.has(el)) continue;
      if (this.restoreStore.isCurrentTranslation(el)) continue;
      seen.add(el);
      items.push({ el, mode: explicitMode ?? this.resolveInPageMode(el) });
    }

    if (items.length === 0) return 0;

    // Ensure minimal required chunks up front (most in-page items only need 'names').
    const needed = new Set<DictChunkKind>();
    for (const item of items) {
      needed.add('names');
      if (item.mode === 'mod') {
        needed.add('mods');
      } else if (item.mode === 'description') {
        needed.add('mods');
        needed.add('descriptions');
      }
    }

    const unloaded = Array.from(needed).filter(
      (kind) => !this.translator.isChunkLoaded(kind),
    );
    if (unloaded.length > 0) {
      await Promise.all(
        unloaded.map((kind) => this.translator.ensureChunk(kind)),
      );
      if (gen !== this.batchGeneration) {
        return 0;
      }
    }

    let translatedCount = 0;
    const autoNeedsMods: Array<{ el: Element; mode: TranslationMode }> = [];

    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      await nextAnimationFrame();
      if (gen !== this.batchGeneration) {
        return translatedCount;
      }

      const slice = items.slice(i, i + BATCH_SIZE);
      this.withMutationGuard(() => {
        for (const item of slice) {
          if (!item.el.isConnected) continue;
          if (this.translateElementSync(item.el, item.mode)) {
            translatedCount++;
          } else if (
            item.mode === 'auto' &&
            !this.translator.isChunkLoaded('mods')
          ) {
            const text = normalizeText(item.el.textContent ?? '');
            if (isTranslatableCandidate(text) && /\d|:/.test(text)) {
              autoNeedsMods.push(item);
            }
          }
        }
      });
    }

    // If any 'auto' stat elements still needed 'mods', lazily load once and finish.
    if (autoNeedsMods.length > 0 && gen === this.batchGeneration) {
      await this.translator.ensureChunk('mods');
      if (gen !== this.batchGeneration) {
        return translatedCount;
      }
      for (let i = 0; i < autoNeedsMods.length; i += BATCH_SIZE) {
        await nextAnimationFrame();
        if (gen !== this.batchGeneration) {
          return translatedCount;
        }
        const slice = autoNeedsMods.slice(i, i + BATCH_SIZE);
        this.withMutationGuard(() => {
          for (const item of slice) {
            if (!item.el.isConnected) continue;
            if (this.translateElementSync(item.el, 'mod')) {
              translatedCount++;
            }
          }
        });
      }
    }

    return translatedCount;
  }

  /**
   * Scans currently mounted PoE2 elements & active tooltip and collects
   * deduplicated untranslated English strings for `pnpm audit:coverage`.
   */
  collectMissingTexts(root: ParentNode = document): MissingTextsReport {
    const names = new Set<string>();
    const mods = new Set<string>();
    const descriptions = new Set<string>();

    const recordIfMissing = (el: Element, mode: TranslationMode) => {
      if (this.restoreStore.isCurrentTranslation(el)) return;
      const text = this.extractInspectableText(el);
      if (!text || !isTranslatableCandidate(text)) return;

      const translated = this.translator.translateSync(text, mode);
      if (translated !== null && translated !== text) return;

      if (mode === 'description') {
        descriptions.add(text);
      } else if (mode === 'mod') {
        mods.add(text);
      } else {
        names.add(text);
      }
    };

    const tooltips = root.querySelectorAll(TOOLTIP_FRAME_SELECTOR);
    for (const tooltip of tooltips) {
      const targets = this.collectTooltipTargets(tooltip);
      for (const [el, mode] of targets) {
        recordIfMissing(el, mode);
      }
    }

    const inPage = root.querySelectorAll(IN_PAGE_CANDIDATE_SELECTOR);
    for (const el of inPage) {
      if (el.closest(TOOLTIP_FRAME_SELECTOR) !== null) continue;
      recordIfMissing(el, this.resolveInPageMode(el));
    }

    return {
      names: Array.from(names).sort(),
      mods: Array.from(mods).sort(),
      descriptions: Array.from(descriptions).sort(),
      url: typeof window !== 'undefined' ? window.location.href : '',
      collectedAt: new Date().toISOString(),
    };
  }

  private withMutationGuard<T>(fn: () => T): T {
    this.mutatingDepth++;
    try {
      return fn();
    } finally {
      this.mutatingDepth--;
    }
  }

  private collectTooltipTargets(
    tooltipEl: Element,
  ): Map<Element, TranslationMode> {
    const targets = new Map<Element, TranslationMode>();

    for (const rule of TOOLTIP_SELECTOR_RULES) {
      const matched = tooltipEl.querySelectorAll(rule.selector);
      for (const el of matched) {
        if (targets.has(el)) continue;

        // Skip description wrapper if it contains finer-grained .poe2-lc children
        if (
          (el.classList.contains('poe2-descrText') ||
            el.classList.contains('poe2-description')) &&
          el.querySelector('.poe2-lc') !== null
        ) {
          continue;
        }

        // Skip notes/block wrappers that contain nested block children (we target inner blocks instead)
        if (
          (el.classList.contains('poe2-buildPlannerPanel__notes') ||
            el.closest('.poe2-buildPlannerPanel__notes') !== null) &&
          el.querySelector(BLOCK_CHILD_SELECTOR) !== null
        ) {
          continue;
        }

        // Skip keywords already owned by a parent .poe2-lc line
        if (
          el.classList.contains('poe2-keyword') &&
          el.closest('.poe2-lc') !== null
        ) {
          continue;
        }

        targets.set(el, rule.mode);
      }
    }

    return targets;
  }

  private computeNeededChunks(
    modes: Iterable<TranslationMode>,
  ): DictChunkKind[] {
    let needNames = false;
    let needMods = false;
    let needDescriptions = false;

    for (const mode of modes) {
      needNames = true;
      if (mode === 'mod') {
        needMods = true;
      } else if (mode === 'description') {
        needMods = true;
        needDescriptions = true;
      }
    }

    const chunks: DictChunkKind[] = [];
    if (needNames) chunks.push('names');
    if (needMods) chunks.push('mods');
    if (needDescriptions) chunks.push('descriptions');
    return chunks;
  }

  private extractInspectableText(el: Element): string {
    if (el.childElementCount === 0 || el.classList.contains('poe2-lc')) {
      return normalizeText(el.textContent ?? '');
    }
    const directTexts = collectDirectTextNodes(el);
    const directJoined = normalizeText(
      directTexts.map((n) => n.data).join(''),
    );
    if (directJoined.length > 0) {
      return directJoined;
    }
    return normalizeText(el.textContent ?? '');
  }

  private translateElementSync(el: Element, mode: TranslationMode): boolean {
    if (SKIP_TAG_NAMES.has(el.tagName)) {
      return false;
    }
    if (this.restoreStore.isCurrentTranslation(el)) {
      return false;
    }

    // If React reused a previously translated element with new English text,
    // carry forward its true pre-extension title state and clear the stale entry.
    const staleSnap = this.restoreStore.clearStale(el);
    const hadTitle = staleSnap ? staleSnap.hadTitle : el.hasAttribute('title');
    const prevTitle = staleSnap
      ? staleSnap.prevTitle
      : el.getAttribute('title');

    // Span-preserving path for `.poe2-lc` elements that contain styled child spans
    if (el.classList.contains('poe2-lc') && el.childElementCount > 0) {
      return this.translateRichLine(el, mode, hadTitle, prevTitle);
    }

    // Fast path for elements without child elements (leaf text nodes)
    if (el.childElementCount === 0) {
      return this.translateLeafElement(el, mode, hadTitle, prevTitle);
    }

    // Mixed icon + direct text node (e.g. `.poe2-item-gem` with `.poe2-small-icon` or `<img>`)
    const directTexts = collectDirectTextNodes(el);
    const nonEmptyDirect = directTexts.filter(
      (n) => normalizeText(n.data).length > 0,
    );
    const nonIconChildren = Array.from(el.children).filter(
      (child) => !isIconOrEmptyElement(child),
    );

    if (nonEmptyDirect.length > 0 && nonIconChildren.length === 0) {
      return this.translateDirectTextNodes(
        el,
        nonEmptyDirect,
        mode,
        hadTitle,
        prevTitle,
      );
    }

    // Single text-bearing child element next to icons (e.g., `<a><img/><span>Headhunter</span></a>`
    // or nested inline tooltip wrappers)
    if (nonEmptyDirect.length === 0 && nonIconChildren.length === 1) {
      const inner = nonIconChildren[0];
      if (inner) {
        if (inner.childElementCount === 0) {
          return this.translateElementSync(inner, mode);
        }
        const innerNonIcons = Array.from(inner.children).filter(
          (child) => !isIconOrEmptyElement(child),
        );
        if (
          innerNonIcons.length === 1 &&
          innerNonIcons[0] &&
          innerNonIcons[0].childElementCount === 0
        ) {
          return this.translateElementSync(innerNonIcons[0], mode);
        }
      }
    }

    // Rich description block or planner notes block with <br> / inline spans (no nested block children)
    if (
      el.childElementCount > 0 &&
      (mode === 'description' ||
        ((el.classList.contains('poe2-buildPlannerPanel__notes') ||
          el.closest('.poe2-buildPlannerPanel__notes') !== null) &&
          el.querySelector(BLOCK_CHILD_SELECTOR) === null))
    ) {
      return this.translateRichLine(el, mode, hadTitle, prevTitle);
    }

    return false;
  }

  /**
   * Handles multi-line PoE2 explicit/implicit mods that Maxroll splits across
   * consecutive sibling `.poe2-lc` elements mid-sentence (e.g. Close Combat II,
   * Ambush cooldown reset). Joins only untranslated wrapped groups and backs up
   * every touched sibling in RestoreStore for lossless Alt+K restore.
   */
  private translateWrappedModLines(tooltipEl: Element): number {
    let translatedCount = 0;
    const modGroups = tooltipEl.querySelectorAll('.poe2-explicitMod, .poe2-implicitMod');

    for (const group of modGroups) {
      const lines = Array.from(group.children).filter((child) =>
        child.classList.contains('poe2-lc'),
      );
      if (lines.length < 2) continue;

      let i = 0;
      while (i < lines.length - 1) {
        const first = lines[i]!;
        if (this.restoreStore.isCurrentTranslation(first)) {
          i++;
          continue;
        }
        const firstText = normalizeText(readElementTextWithBreaks(first));
        if (!firstText || !isTranslatableCandidate(firstText)) {
          i++;
          continue;
        }

        // Collect consecutive untranslated continuation siblings
        const run: Element[] = [first];
        const runTexts: string[] = [firstText];
        let j = i + 1;
        while (j < lines.length) {
          const next = lines[j]!;
          if (this.restoreStore.isCurrentTranslation(next)) break;
          const nextText = normalizeText(readElementTextWithBreaks(next));
          if (!nextText || !isTranslatableCandidate(nextText)) break;
          const prevText = runTexts[runTexts.length - 1]!;
          if (!/^[a-z0-9(]/.test(nextText) && !HANGING_WRAP_END_RE.test(prevText)) {
            break;
          }
          run.push(next);
          runTexts.push(nextText);
          j++;
        }

        if (run.length < 2) {
          i++;
          continue;
        }

        const joined = runTexts.join(' ');
        const translated = this.translator.translateSync(joined, 'mod');
        if (translated === null || translated === joined) {
          i = j;
          continue;
        }

        // Apply full translation to the first line and clear continuation lines (all restorable)
        const firstOrigNodes = Array.from(first.childNodes);
        const firstTextBackups = getElementTextNodes(first).map((node) => ({
          node,
          orig: node.data,
        }));
        const hadTitle = first.hasAttribute('title');
        const prevTitle = first.getAttribute('title');
        first.textContent = translated;
        this.applyTitleHint(first, joined, hadTitle);
        this.restoreStore.save(first, {
          originalText: joined,
          translatedText: normalizeText(translated),
          mode: 'mod',
          originalChildNodes: firstOrigNodes,
          childTextNodes: firstTextBackups,
          hadTitle,
          prevTitle,
        });

        for (let k = 1; k < run.length; k++) {
          const cont = run[k]!;
          const contOrigNodes = Array.from(cont.childNodes);
          const contTextBackups = getElementTextNodes(cont).map((node) => ({
            node,
            orig: node.data,
          }));
          const contRaw = runTexts[k]!;
          cont.textContent = '';
          this.restoreStore.save(cont, {
            originalText: contRaw,
            translatedText: '',
            mode: 'mod',
            originalChildNodes: contOrigNodes,
            childTextNodes: contTextBackups,
            hadTitle: cont.hasAttribute('title'),
            prevTitle: cont.getAttribute('title'),
          });
        }

        translatedCount++;
        i = j;
      }
    }

    return translatedCount;
  }

  private translateLeafElement(
    el: Element,
    mode: TranslationMode,
    hadTitle: boolean,
    prevTitle: string | null,
  ): boolean {
    const raw = el.textContent ?? '';
    const norm = normalizeText(raw);
    if (!norm || !isTranslatableCandidate(norm)) {
      return false;
    }

    const translated = this.translator.translateSync(norm, mode);
    if (translated === null || translated === norm) {
      return false;
    }

    const directTexts = collectDirectTextNodes(el);
    const backups: ChildTextBackup[] = directTexts.map((node) => ({
      node,
      orig: node.data,
    }));

    const firstText = directTexts[0];
    if (firstText) {
      firstText.data = preserveEdgeSpaces(raw, translated);
      for (let i = 1; i < directTexts.length; i++) {
        const extra = directTexts[i];
        if (extra) extra.data = '';
      }
    } else {
      el.textContent = preserveEdgeSpaces(raw, translated);
    }

    this.applyTitleHint(el, norm, hadTitle);
    this.restoreStore.save(el, {
      originalText: norm,
      translatedText: normalizeText(translated),
      mode,
      childTextNodes: backups,
      hadTitle,
      prevTitle,
    });
    return true;
  }

  private translateDirectTextNodes(
    el: Element,
    directTexts: readonly Text[],
    mode: TranslationMode,
    hadTitle: boolean,
    prevTitle: string | null,
  ): boolean {
    const raw = directTexts.map((n) => n.data).join('');
    const norm = normalizeText(raw);
    if (!norm || !isTranslatableCandidate(norm)) {
      return false;
    }

    const translated = this.translator.translateSync(norm, mode);
    if (translated === null || translated === norm) {
      return false;
    }

    const backups: ChildTextBackup[] = directTexts.map((node) => ({
      node,
      orig: node.data,
    }));

    const first = directTexts[0];
    if (!first) return false;
    first.data = preserveEdgeSpaces(raw, translated);
    for (let i = 1; i < directTexts.length; i++) {
      const extra = directTexts[i];
      if (extra) extra.data = '';
    }

    this.applyTitleHint(el, norm, hadTitle);
    this.restoreStore.save(el, {
      originalText: norm,
      translatedText: normalizeText(el.textContent ?? translated),
      mode,
      childTextNodes: backups,
      hadTitle,
      prevTitle,
    });
    return true;
  }

  /**
   * Translates `.poe2-lc` / rich elements while preserving existing styled child
   * `<span>` nodes (`.poe2-keyword`, `.poe2-colourDefault`, `.poe2-colourAugmented`,
   * etc.) so CSS classes and React hover/click listeners remain intact.
   */
  private translateRichLine(
    el: Element,
    mode: TranslationMode,
    hadTitle: boolean,
    prevTitle: string | null,
  ): boolean {
    const raw = readElementTextWithBreaks(el);
    const norm = normalizeText(raw);
    if (!norm || !isTranslatableCandidate(norm)) {
      return false;
    }

    const translated = this.translator.translateSync(norm, mode);
    if (translated === null || translated === norm) {
      return false;
    }

    const originalChildNodes = Array.from(el.childNodes);
    const childTextNodes: ChildTextBackup[] = [];
    const leadingIcons: Element[] = [];
    const candidates: SpanCandidate[] = [];

    for (const child of originalChildNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const textNode = child as Text;
        childTextNodes.push({ node: textNode, orig: textNode.data });
        continue;
      }

      if (child.nodeType !== Node.ELEMENT_NODE) {
        continue;
      }

      const childEl = child as Element;
      const spanRaw = childEl.textContent ?? '';
      const spanNorm = normalizeText(spanRaw);

      if (!spanNorm) {
        if (isIconOrEmptyElement(childEl) && childEl.tagName !== 'BR') {
          leadingIcons.push(childEl);
        }
        continue;
      }

      const origNodes = Array.from(childEl.childNodes);
      const origTextNodes: ChildTextBackup[] = getElementTextNodes(childEl).map(
        (node) => ({ node, orig: node.data }),
      );

      let newText = spanNorm;
      if (childEl.classList.contains('poe2-keyword')) {
        const krKeyword = this.translator.translateSync(spanNorm, 'name');
        if (krKeyword !== null) {
          newText = krKeyword;
        }
      } else if (!translated.includes(spanNorm)) {
        const krSpan = this.translator.translateSync(spanNorm, 'name');
        if (krSpan !== null && translated.includes(krSpan)) {
          newText = krSpan;
        }
      }

      candidates.push({
        el: childEl,
        origNodes,
        origTextNodes,
        newText,
        searchToken: newText,
      });
    }

    // Match longest tokens first to avoid shorter substrings stealing ranges
    const byLengthDesc = [...candidates].sort(
      (a, b) => b.searchToken.length - a.searchToken.length,
    );
    const claimed: Array<[number, number]> = [];
    const placements: PlacedSpan[] = [];

    for (const candidate of byLengthDesc) {
      const idx = findNonOverlappingMatch(
        translated,
        candidate.searchToken,
        claimed,
      );
      if (idx !== -1) {
        const end = idx + candidate.searchToken.length;
        claimed.push([idx, end]);
        placements.push({ start: idx, end, candidate });
      }
    }

    placements.sort((a, b) => a.start - b.start);

    const spanTextBackups: SpanTextBackup[] = [];
    const newNodes: Node[] = [...leadingIcons];
    let cursor = 0;

    for (const placement of placements) {
      if (placement.start > cursor) {
        appendTextWithBreaks(newNodes, translated.slice(cursor, placement.start));
      }

      const { candidate } = placement;
      spanTextBackups.push({
        el: candidate.el,
        origNodes: candidate.origNodes,
        origTextNodes: candidate.origTextNodes,
      });

      const currentSpanNorm = normalizeText(candidate.el.textContent ?? '');
      if (currentSpanNorm !== candidate.newText) {
        const firstText = candidate.origTextNodes[0]?.node;
        if (
          candidate.el.childElementCount === 0 &&
          firstText &&
          candidate.origTextNodes.length === 1
        ) {
          firstText.data = candidate.newText;
        } else {
          candidate.el.textContent = candidate.newText;
        }
      }

      newNodes.push(candidate.el);
      cursor = placement.end;
    }

    if (cursor < translated.length) {
      appendTextWithBreaks(newNodes, translated.slice(cursor));
    }

    el.replaceChildren(...newNodes);
    this.applyTitleHint(el, norm, hadTitle);

    this.restoreStore.save(el, {
      originalText: norm,
      translatedText: normalizeText(el.textContent ?? translated),
      mode,
      originalChildNodes,
      childTextNodes,
      spanTextBackups,
      hadTitle,
      prevTitle,
    });
    return true;
  }

  private applyTitleHint(el: Element, originalText: string, hadTitle: boolean): void {
    if (this.showOriginalHint && !hadTitle) {
      el.setAttribute('title', originalText);
    }
  }
}
