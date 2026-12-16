import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DescriptionsDict,
  DictManifest,
  ModsDict,
  NamesDict,
} from '../src/core/types.ts';
import { NUM_TOKEN_RE, normalizeText } from '../src/core/skeleton';

const POE2DB_ORIGIN = 'https://poe2db.tw';
const POE2DB_CDN = 'https://cdn.poe2db.tw';
const CONCURRENCY = 6;
const MAX_RETRIES = 3;
const FETCH_TIMEOUT_MS = 25_000;
const OUT_DIR = path.resolve('public/dict');
const OVERRIDES_PATH = path.resolve('data/custom-overrides.json');

const USER_AGENT = 'Mozilla/5.0 (compatible; maxroll-poe2-kr-sync/1.0; +https://poe2db.tw)';

interface AutocompleteItem {
  label: string;
  value: string;
  desc?: string;
  class?: string;
}

interface TreeNode {
  name?: string;
  stats?: string[];
}

interface TreeData {
  nodes: Record<string, TreeNode>;
}

interface RawModEntry {
  Name?: string;
  Level?: string | number;
  ModGenerationTypeID?: string | number;
  ModFamilyList?: string[];
  DropChance?: string | number;
  str?: string;
}

interface CustomOverrides {
  names?: Record<string, string>;
  terms?: Record<string, string>;
  exactLines?: Record<string, string>;
  templates?: Record<string, string>;
  prefixes?: Record<string, string>;
  descriptions?: Record<string, string>;
}

function normalizeMultiLine(s: string): string {
  return s
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => normalizeText(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&ndash;/gi, '-')
    .replace(/&mdash;/gi, '-')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function stripHtml(html: string): string {
  const withBreaks = html
    .replace(/<span[^>]*class=["'][^"']*\bndash\b[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, '-')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return normalizeMultiLine(stripWikiBrackets(decodeHtmlEntities(withBreaks)));
}

function stripWikiBrackets(s: string): string {
  return s
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, (full, inner: string) => (/^dnt\b/i.test(inner) ? full : inner));
}

function hasKorean(s: string): boolean {
  return /[\uAC00-\uD7A3\u3131-\u318E]/.test(s);
}

function isUsablePair(en: string, kr: string): boolean {
  if (!en || !kr) return false;
  if (en.includes('<') || en.includes('>') || kr.includes('<') || kr.includes('>')) return false;
  if (/\[dnt\b/i.test(en) || /\[dnt\b/i.test(kr)) return false;
  if (en.length > 1500 || kr.length > 2000) return false;
  if (en.toLowerCase() === kr.toLowerCase()) {
    // Allow only very short non-letter symbols (e.g. "+"), never untranslated English words.
    return en.length <= 2 && !/[a-z]/i.test(en);
  }
  return true;
}

function canonicalToken(tok: string): string {
  return tok.replace(/\s+/g, '');
}

function stripTokenParens(tok: string): string {
  return tok.replace(/[()\s]/g, '');
}

interface TokenMatch {
  value: string;
  start: number;
  end: number;
}

function extractTokens(s: string): TokenMatch[] {
  const out: TokenMatch[] = [];
  NUM_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NUM_TOKEN_RE.exec(s)) !== null) {
    out.push({ value: m[0], start: m.index, end: m.index + m[0].length });
  }
  return out;
}

function isAllowedExtraKrToken(en: string, kr: string, tok: TokenMatch): boolean {
  const canon = canonicalToken(tok.value);
  if (canon === '1') return true;
  if (canon === '4' && /\brecently\b/i.test(en)) return true;
  if (canon === '2' && /\b(?:double[ds]?|twice|two|both|second|dual|pair)\b/i.test(en)) return true;
  if (canon === '3' && /\b(?:triple[ds]?|three|thrice|third)\b/i.test(en)) return true;
  if (canon === '50' && /\bhalf\b/i.test(en)) return true;
  if (canon === '100' && /\bfull\b/i.test(en)) return true;
  // Also allow Korean "4" inside "최근 4초" even when English says "in the past 4 seconds" or "recently"
  const ctx = kr.slice(Math.max(0, tok.start - 4), Math.min(kr.length, tok.end + 4));
  if (canon === '4' && /최근\s*4초/.test(ctx)) return true;
  return false;
}

function isLikelyKrIdiomToken(en: string, kr: string, tok: TokenMatch): boolean {
  const canon = canonicalToken(tok.value);
  const after = kr.slice(tok.end, tok.end + 4);
  const before = kr.slice(Math.max(0, tok.start - 4), tok.start);
  if (canon === '1' && (/^초마다/.test(after) || /^개당/.test(after) || /^회당/.test(after))) {
    return true;
  }
  if (canon === '4' && /최근\s*$/.test(before) && /^초/.test(after) && /\brecently\b/i.test(en)) {
    return true;
  }
  if (canon === '2' && /^배/.test(after) && /\bdouble[ds]?\b/i.test(en)) {
    return true;
  }
  return false;
}

/**
 * Pair an English and Korean line into `templates` (if numeric) or `exactLines` (if static).
 * Returns true if the pair was accepted (or already present).
 */
function addPairedLine(
  enRaw: string,
  krRaw: string,
  templates: Record<string, string>,
  exactLines: Record<string, string>,
  overwrite = false,
): boolean {
  const en = normalizeText(enRaw);
  const kr = normalizeText(krRaw);
  if (!isUsablePair(en, kr)) return false;

  const enTokens = extractTokens(en);
  if (enTokens.length === 0) {
    // Reject if Korean still contains unexpected numbers (except PoE2 idioms like "최근 4초" / "1초마다" / "2배")
    const krTokensNoEn = extractTokens(kr);
    for (const kt of krTokensNoEn) {
      if (!isAllowedExtraKrToken(en, kr, kt)) {
        return false;
      }
    }
    const key = en.toLowerCase();
    if (overwrite || !(key in exactLines)) {
      exactLines[key] = kr;
    }
    return true;
  }

  const krTokens = extractTokens(kr);
  if (krTokens.length < enTokens.length) return false;

  const usedEn = new Array<boolean>(enTokens.length).fill(false);
  const krToEnIdx = new Array<number>(krTokens.length).fill(-1);
  const idiomMask = krTokens.map((tok) => isLikelyKrIdiomToken(en, kr, tok));

  // Pass 1a: exact token match on non-idiom KR tokens first (avoids "1초마다" stealing EN "1 metre").
  for (const allowIdiom of [false, true]) {
    for (let ki = 0; ki < krTokens.length; ki++) {
      if (krToEnIdx[ki] !== -1 || idiomMask[ki] !== allowIdiom) continue;
      const krCanon = canonicalToken(krTokens[ki]!.value);
      for (let ei = 0; ei < enTokens.length; ei++) {
        if (!usedEn[ei] && canonicalToken(enTokens[ei]!.value) === krCanon) {
          usedEn[ei] = true;
          krToEnIdx[ki] = ei;
          break;
        }
      }
    }
  }

  // Pass 2: match equivalent values after stripping parentheses/spaces.
  for (let ki = 0; ki < krTokens.length; ki++) {
    if (krToEnIdx[ki] !== -1) continue;
    const krStripped = stripTokenParens(krTokens[ki]!.value);
    for (let ei = 0; ei < enTokens.length; ei++) {
      if (!usedEn[ei] && stripTokenParens(enTokens[ei]!.value) === krStripped) {
        usedEn[ei] = true;
        krToEnIdx[ki] = ei;
        break;
      }
    }
  }

  // Every EN token must map to a KR token. Extra unmatched KR tokens are allowed
  // only when they represent known Korean idiom constants ("1초마다", "최근 4초 이내", "2배", etc.).
  if (usedEn.some((u) => !u)) return false;
  for (let ki = 0; ki < krTokens.length; ki++) {
    if (krToEnIdx[ki] === -1 && !isAllowedExtraKrToken(en, kr, krTokens[ki]!)) {
      return false;
    }
  }

  // Replace matched KR tokens right-to-left using exact match spans.
  let krTemplate = kr;
  for (let ki = krTokens.length - 1; ki >= 0; ki--) {
    const enIdx = krToEnIdx[ki]!;
    if (enIdx === -1) continue;
    const tok = krTokens[ki]!;
    krTemplate =
      krTemplate.slice(0, tok.start) + `{${enIdx}}` + krTemplate.slice(tok.end);
  }

  const skeleton = en.replace(NUM_TOKEN_RE, '#').toLowerCase();
  if (overwrite || !(skeleton in templates)) {
    templates[skeleton] = krTemplate;
  }
  return true;
}

const HANGING_EN_END_RE =
  /(?:,|\b(?:to|of|for|with|and|or|from|in|on|at|by|as|a|an|the|after|before|if|when|while|that|which|your|its|their|has|have|is|are|be|no|not))$/i;

function isEnContinuation(prevLine: string, nextLine: string): boolean {
  if (/^[a-z]/.test(nextLine)) return true;
  if (HANGING_EN_END_RE.test(prevLine)) return true;
  return false;
}

function mergeEnWrappedLines(lines: readonly string[]): string[] {
  if (lines.length <= 1) return [...lines];
  const merged: string[] = [lines[0]!];
  for (let i = 1; i < lines.length; i++) {
    const prev = merged[merged.length - 1]!;
    const curr = lines[i]!;
    if (isEnContinuation(prev, curr)) {
      merged[merged.length - 1] = `${prev} ${curr}`;
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function addPairedMultiLine(
  enRaw: string,
  krRaw: string,
  templates: Record<string, string>,
  exactLines: Record<string, string>,
  overwrite = false,
): void {
  const enLines = normalizeMultiLine(enRaw)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const krLines = normalizeMultiLine(krRaw)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (enLines.length === 0 || krLines.length === 0) return;

  if (enLines.length === 1 && krLines.length === 1) {
    addPairedLine(enLines[0]!, krLines[0]!, templates, exactLines, overwrite);
    return;
  }

  // Detect <br>-wrapped single English sentence (e.g. Close Combat II, Attack Time based on distance travelled).
  const enClauses = mergeEnWrappedLines(enLines);
  if (enClauses.length === 1) {
    addPairedLine(enClauses[0]!, krLines.join(' '), templates, exactLines, overwrite);
    return;
  }

  // Multiple independent clauses: stage line-by-line pairs and commit only if all lines validate cleanly.
  if (enLines.length === krLines.length && !enLines.some((l) => /^[a-z]/.test(l))) {
    const stagedTemplates: Record<string, string> = {};
    const stagedExact: Record<string, string> = {};
    let allValid = true;
    for (let i = 0; i < enLines.length; i++) {
      if (!addPairedLine(enLines[i]!, krLines[i]!, stagedTemplates, stagedExact, true)) {
        allValid = false;
        break;
      }
    }
    if (allValid) {
      for (const [k, v] of Object.entries(stagedTemplates)) {
        if (overwrite || !(k in templates)) templates[k] = v;
      }
      for (const [k, v] of Object.entries(stagedExact)) {
        if (overwrite || !(k in exactLines)) exactLines[k] = v;
      }
      return;
    }
  }

  // Fallback when EN/KR wrapped differently across <br>: pair the joined text as one logical mod.
  addPairedLine(enLines.join(' '), krLines.join(' '), templates, exactLines, overwrite);
}

function addName(
  target: Record<string, string>,
  enRaw: string,
  krRaw: string,
  overwrite = false,
): void {
  const en = normalizeText(enRaw);
  const kr = normalizeText(krRaw);
  if (!isUsablePair(en, kr)) return;
  const key = en.toLowerCase();
  if (overwrite || !(key in target)) {
    target[key] = kr;
  }
}

function addDescription(
  enRaw: string,
  krRaw: string,
  desc: DescriptionsDict,
  overwrite = false,
): void {
  const en = normalizeMultiLine(enRaw);
  const kr = normalizeMultiLine(krRaw);
  if (!isUsablePair(en, kr)) return;

  const enTokens = extractTokens(en);
  if (enTokens.length === 0) {
    const key = en.toLowerCase();
    if (overwrite || !(key in desc.exact)) {
      desc.exact[key] = kr;
    }
    return;
  }

  // For numeric descriptions, pair as template using the same exact contract.
  addPairedLine(en, kr, desc.templates, desc.exact, overwrite);
}

async function fetchText(url: string): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES) {
        const delayMs = 400 * 2 ** (attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function fetchJson<T>(url: string): Promise<T> {
  const text = await fetchText(url);
  return JSON.parse(text) as T;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function worker(): Promise<void> {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx]!, idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function resolveUrl(href: string, base = POE2DB_ORIGIN): string {
  if (href.startsWith('http://') || href.startsWith('https://')) return href;
  if (href.startsWith('//')) return `https:${href}`;
  return `${base}${href.startsWith('/') ? '' : '/'}${href}`;
}

/**
 * Extract the inner HTML of the first `<div ...>` starting at `startIndex` using balanced depth.
 */
function extractBalancedDiv(html: string, openTagStart: number): { inner: string; end: number } | null {
  const openTagEnd = html.indexOf('>', openTagStart);
  if (openTagEnd === -1) return null;
  let depth = 1;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = openTagEnd + 1;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    if (m[0].startsWith('</')) {
      depth--;
      if (depth === 0) {
        return { inner: html.slice(openTagEnd + 1, m.index), end: m.index + m[0].length };
      }
    } else if (!m[0].endsWith('/>')) {
      depth++;
    }
  }
  return null;
}

function extractAllDivsByClass(html: string, className: string): string[] {
  const results: string[] = [];
  const re = new RegExp(`<div\\b[^>]*class=["'][^"']*\\b${className}\\b[^"']*["'][^>]*>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const block = extractBalancedDiv(html, m.index);
    if (block) {
      results.push(block.inner);
      re.lastIndex = block.end;
    }
  }
  return results;
}

/** Remove all direct child `<div>...</div>` blocks to recover residual gem description text. */
function removeChildDivs(html: string): string {
  let out = '';
  let cursor = 0;
  const openRe = /<div\b[^>]*>/gi;
  while (cursor < html.length) {
    openRe.lastIndex = cursor;
    const m = openRe.exec(html);
    if (!m) {
      out += html.slice(cursor);
      break;
    }
    out += html.slice(cursor, m.index);
    const block = extractBalancedDiv(html, m.index);
    if (!block) break;
    cursor = block.end;
  }
  return out;
}

function extractModsViewJson(html: string): Record<string, unknown> | null {
  const marker = 'new ModsView(';
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start === -1) return null;

  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          return JSON.parse(html.slice(start, i + 1)) as Record<string, unknown>;
        }
      }
    }
  }
  return null;
}

const SKIP_AUTOCOMPLETE_CATEGORIES = new Set([
  '',
  'Wiki',
  'Achievements',
  'Quest',
  'Quest Items',
  'WorldAreas',
  'Stashtab',
  'Archnemesis',
  'Chest',
  'UncutSkillGem_OLD',
  'UncutReservationGem_OLD',
  'UncutSupportGem_OLD',
]);

const TERM_AUTOCOMPLETE_CATEGORIES = new Set([
  'Keywords',
  'Gem Tags',
  'Item Classes',
  'Ascendancy',
  'Character',
]);

async function syncAutocomplete(names: NamesDict): Promise<{ paired: number }> {
  const krHome = await fetchText(`${POE2DB_ORIGIN}/kr/`);
  const hdrMatch = krHome.match(/(?:https?:\/\/[^"']+|\/[^"']+)poedb_header\.[^"']+\.js/);
  if (!hdrMatch) throw new Error('Could not discover poedb_header.*.js from poe2db.tw/kr/');

  const hdrJs = await fetchText(resolveUrl(hdrMatch[0]));
  const usMatch = hdrJs.match(/autocompletecb_us\.[0-9a-f]+\.json/);
  const krMatch = hdrJs.match(/autocompletecb_kr\.[0-9a-f]+\.json/);
  if (!usMatch || !krMatch) {
    throw new Error('Could not discover autocompletecb_{us,kr}.*.json from poedb_header.js');
  }

  const [usItems, krItems] = await Promise.all([
    fetchJson<AutocompleteItem[]>(`${POE2DB_CDN}/json/${usMatch[0]}`),
    fetchJson<AutocompleteItem[]>(`${POE2DB_CDN}/json/${krMatch[0]}`),
  ]);

  const krByValue = new Map<string, AutocompleteItem>();
  for (const item of krItems) {
    if (item.value && item.label) {
      krByValue.set(item.value, item);
    }
  }

  let paired = 0;
  for (const us of usItems) {
    const desc = us.desc ?? '';
    if (SKIP_AUTOCOMPLETE_CATEGORIES.has(desc)) continue;
    const kr = krByValue.get(us.value);
    if (!kr) continue;
    addName(names.exact, stripWikiBrackets(us.label), stripWikiBrackets(kr.label));
    if (TERM_AUTOCOMPLETE_CATEGORIES.has(desc)) {
      addName(names.terms, stripWikiBrackets(us.label), stripWikiBrackets(kr.label));
    }
    paired++;
  }

  return { paired };
}

function extractBracketMap(stats: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  const re = /\[([^\]|]+)(?:\|([^\]]+))?\]/g;
  for (const line of stats) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      const key = m[1]!.trim();
      const display = (m[2] ?? m[1])!.trim();
      if (key && display && !map.has(key)) {
        map.set(key, display);
      }
    }
  }
  return map;
}

async function syncSkillTrees(
  names: NamesDict,
  mods: ModsDict,
): Promise<{ poe2Version: string; passiveNodes: number; atlasNodes: number; genesisNodes: number }> {
  const pstHtml = await fetchText(`${POE2DB_ORIGIN}/kr/passive-skill-tree/`);
  const pstJsMatch = pstHtml.match(
    /(?:https?:\/\/[^"']+|\/[^"']+)passive-skill-tree-canvas\.[^"']+\.js/,
  );
  if (!pstJsMatch) {
    throw new Error('Could not discover passive-skill-tree-canvas.*.js');
  }

  const pstJs = await fetchText(resolveUrl(pstJsMatch[0]));
  const verMatch = pstJs.match(/poe2version\s*:\s*["']([^"']+)["']/);
  const poe2Version = verMatch?.[1] ?? '1.0';

  const [pstUs, pstKr, atlasUs, atlasKr, genesisUs, genesisKr] = await Promise.all([
    fetchJson<TreeData>(`${POE2DB_ORIGIN}/data/passive-skill-tree/${poe2Version}/data_us.json`),
    fetchJson<TreeData>(`${POE2DB_ORIGIN}/data/passive-skill-tree/${poe2Version}/data_kr.json`),
    fetchJson<TreeData>(`${POE2DB_ORIGIN}/data/atlas-skill-tree/${poe2Version}/data_us.json`),
    fetchJson<TreeData>(`${POE2DB_ORIGIN}/data/atlas-skill-tree/${poe2Version}/data_kr.json`),
    fetchJson<TreeData>(`${POE2DB_ORIGIN}/data/the-genesis-tree/${poe2Version}/data_us.json`).catch(
      () => null,
    ),
    fetchJson<TreeData>(`${POE2DB_ORIGIN}/data/the-genesis-tree/${poe2Version}/data_kr.json`).catch(
      () => null,
    ),
  ]);

  const ingestTree = (usTree: TreeData, krTree: TreeData): number => {
    let count = 0;
    for (const [id, usNode] of Object.entries(usTree.nodes)) {
      const krNode = krTree.nodes[id];
      if (!krNode) continue;
      count++;

      if (usNode.name && krNode.name) {
        addName(names.exact, stripWikiBrackets(usNode.name), stripWikiBrackets(krNode.name));
      }

      const usStats = usNode.stats ?? [];
      const krStats = krNode.stats ?? [];

      // Pair inline [Key|Display] tokens across US and KR node stats.
      if (usStats.length > 0 && krStats.length > 0) {
        const usBrackets = extractBracketMap(usStats);
        const krBrackets = extractBracketMap(krStats);
        for (const [key, enDisp] of usBrackets) {
          const krDisp = krBrackets.get(key);
          if (krDisp) {
            addName(names.exact, enDisp, krDisp);
            addName(names.terms, enDisp, krDisp);
          }
        }
      }

      // Pair stripped stat lines line-by-line.
      if (usStats.length > 0 && usStats.length === krStats.length) {
        for (let i = 0; i < usStats.length; i++) {
          const enClean = stripWikiBrackets(usStats[i]!);
          const krClean = stripWikiBrackets(krStats[i]!);
          addPairedMultiLine(enClean, krClean, mods.templates, mods.exactLines);
        }
      }
    }
    return count;
  };

  const passiveNodes = ingestTree(pstUs, pstKr);
  const atlasNodes = ingestTree(atlasUs, atlasKr);
  const genesisNodes = genesisUs && genesisKr ? ingestTree(genesisUs, genesisKr) : 0;
  return { poe2Version, passiveNodes, atlasNodes, genesisNodes };
}

interface ParsedCard {
  slug: string;
  bodyHtml: string;
}

function parseCards(html: string): ParsedCard[] {
  const parts = html.split('<div class="d-flex border-top rounded">').slice(1);
  const cards: ParsedCard[] = [];
  for (const part of parts) {
    const bodyMarker = part.indexOf('<div class="flex-grow-1');
    if (bodyMarker === -1) continue;
    const block = extractBalancedDiv(part, bodyMarker);
    if (!block) continue;
    const hrefMatch = block.inner.match(/href="(?:\/(?:us|kr)\/)?([^"?#]+)"/);
    if (!hrefMatch) continue;
    cards.push({ slug: hrefMatch[1]!, bodyHtml: block.inner });
  }
  return cards;
}

function pairCards(
  usCards: readonly ParsedCard[],
  krCards: readonly ParsedCard[],
): Array<[ParsedCard, ParsedCard]> {
  const pairs: Array<[ParsedCard, ParsedCard]> = [];
  const sameLength = usCards.length === krCards.length;
  const krQueues = new Map<string, ParsedCard[]>();

  for (const kr of krCards) {
    const q = krQueues.get(kr.slug);
    if (q) q.push(kr);
    else krQueues.set(kr.slug, [kr]);
  }

  for (let i = 0; i < usCards.length; i++) {
    const us = usCards[i]!;
    if (sameLength && krCards[i]?.slug === us.slug) {
      pairs.push([us, krCards[i]!]);
      continue;
    }
    const q = krQueues.get(us.slug);
    if (q && q.length > 0) {
      pairs.push([us, q.shift()!]);
    }
  }
  return pairs;
}

const ITEM_MOD_CLASSES = [
  'implicitMod',
  'explicitMod',
  'fracturedMod',
  'craftedMod',
  'enchantMod',
  'utilityMod',
] as const;

const ITEM_DESC_CLASSES = ['descrText', 'secDescrText', 'fst-italic'] as const;

function ingestCardModsAndDescriptions(
  usBodyHtml: string,
  krBodyHtml: string,
  mods: ModsDict,
  descriptions: DescriptionsDict,
): void {
  for (const cls of ITEM_MOD_CLASSES) {
    const usMods = extractAllDivsByClass(usBodyHtml, cls);
    const krMods = extractAllDivsByClass(krBodyHtml, cls);
    if (usMods.length > 0 && usMods.length === krMods.length) {
      for (let i = 0; i < usMods.length; i++) {
        addPairedMultiLine(
          stripHtml(usMods[i]!),
          stripHtml(krMods[i]!),
          mods.templates,
          mods.exactLines,
        );
      }
    }
  }

  const usProps = extractAllDivsByClass(usBodyHtml, 'property')
    .map((d) => stripHtml(d))
    .filter(Boolean);
  const krProps = extractAllDivsByClass(krBodyHtml, 'property')
    .map((d) => stripHtml(d))
    .filter(Boolean);
  if (usProps.length > 0 && usProps.length === krProps.length) {
    for (let i = 0; i < usProps.length; i++) {
      addPairedLine(usProps[i]!, krProps[i]!, mods.templates, mods.exactLines);
    }
  }

  for (const cls of ITEM_DESC_CLASSES) {
    const usDescs = extractAllDivsByClass(usBodyHtml, cls);
    const krDescs = extractAllDivsByClass(krBodyHtml, cls);
    if (usDescs.length > 0 && usDescs.length === krDescs.length) {
      for (let i = 0; i < usDescs.length; i++) {
        const en = stripHtml(usDescs[i]!);
        const kr = stripHtml(krDescs[i]!);
        addDescription(en, kr, descriptions);
        addPairedMultiLine(en, kr, mods.templates, mods.exactLines);
      }
    }
  }
}

async function syncUniqueItems(
  names: NamesDict,
  mods: ModsDict,
  descriptions: DescriptionsDict,
): Promise<{ paired: number }> {
  const [usHtml, krHtml] = await Promise.all([
    fetchText(`${POE2DB_ORIGIN}/us/Unique_item`),
    fetchText(`${POE2DB_ORIGIN}/kr/Unique_item`),
  ]);

  const cardPairs = pairCards(parseCards(usHtml), parseCards(krHtml));

  for (const [us, kr] of cardPairs) {
    const usName = us.bodyHtml.match(/<span class="uniqueName">([\s\S]*?)<\/span>/);
    const krName = kr.bodyHtml.match(/<span class="uniqueName">([\s\S]*?)<\/span>/);
    if (usName && krName) {
      addName(names.exact, stripHtml(usName[1]!), stripHtml(krName[1]!));
    }

    const usType = us.bodyHtml.match(/<span class="uniqueTypeLine">([\s\S]*?)<\/span>/);
    const krType = kr.bodyHtml.match(/<span class="uniqueTypeLine">([\s\S]*?)<\/span>/);
    if (usType && krType) {
      addName(names.exact, stripHtml(usType[1]!), stripHtml(krType[1]!));
    }

    ingestCardModsAndDescriptions(us.bodyHtml, kr.bodyHtml, mods, descriptions);
  }

  return { paired: cardPairs.length };
}

const ITEM_CATEGORY_PAGES = [
  'Augment',
  'Rune',
  'Soul_Core',
  'Omen',
  'Charms',
  'Life_Flasks',
  'Mana_Flasks',
  'Waystones',
  'Tablet',
  'Jewels',
  'Stackable_Currency',
  'Liquid_Emotions',
  'Essence',
  'Catalysts',
] as const;

async function syncItemCategoryPages(
  names: NamesDict,
  mods: ModsDict,
  descriptions: DescriptionsDict,
): Promise<{ pages: number; pairedCards: number }> {
  let pairedCards = 0;

  await mapWithConcurrency(ITEM_CATEGORY_PAGES, CONCURRENCY, async (page) => {
    let usHtml: string;
    let krHtml: string;
    try {
      [usHtml, krHtml] = await Promise.all([
        fetchText(`${POE2DB_ORIGIN}/us/${page}`),
        fetchText(`${POE2DB_ORIGIN}/kr/${page}`),
      ]);
    } catch {
      return;
    }

    const cardPairs = pairCards(parseCards(usHtml), parseCards(krHtml));
    pairedCards += cardPairs.length;

    for (const [us, kr] of cardPairs) {
      const usUnique = us.bodyHtml.match(/<span class="uniqueName">([\s\S]*?)<\/span>/);
      const krUnique = kr.bodyHtml.match(/<span class="uniqueName">([\s\S]*?)<\/span>/);
      if (usUnique && krUnique) {
        addName(names.exact, stripHtml(usUnique[1]!), stripHtml(krUnique[1]!));
      } else {
        const usTitle = us.bodyHtml.match(/<a\b[^>]*>([\s\S]*?)<\/a>/);
        const krTitle = kr.bodyHtml.match(/<a\b[^>]*>([\s\S]*?)<\/a>/);
        if (usTitle && krTitle) {
          addName(names.exact, stripHtml(usTitle[1]!), stripHtml(krTitle[1]!));
        }
      }

      ingestCardModsAndDescriptions(us.bodyHtml, kr.bodyHtml, mods, descriptions);
    }
  });

  return { pages: ITEM_CATEGORY_PAGES.length, pairedCards };
}

function extractGemTags(bodyHtml: string): string[] {
  const defaultDivs = extractAllDivsByClass(bodyHtml, 'default');
  if (defaultDivs.length === 0) return [];
  const tags: string[] = [];
  const re = /<span[^>]*class="[^"]*KeywordPopups[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(defaultDivs[0]!)) !== null) {
    const text = stripHtml(m[1]!);
    if (text) tags.push(text);
  }
  return tags;
}

function extractGemDescription(bodyHtml: string): string {
  const sec = extractAllDivsByClass(bodyHtml, 'secDescrText');
  if (sec.length > 0) return stripHtml(sec.join('\n'));
  const fontin = extractAllDivsByClass(bodyHtml, 'fontinRegular');
  if (fontin.length > 0) return stripHtml(fontin.join('\n'));
  return stripHtml(removeChildDivs(bodyHtml));
}

type GemListPage = 'Skill_Gems' | 'Support_Gems' | 'Spirit_Gems' | 'Lineage_Supports';

function extractGemHoverMap(html: string): Map<string, string> {
  const map = new Map<string, string>();
  const re =
    /data-hover="(https:\/\/cdn\.poe2db\.tw\/cache2\/(?:us|kr)\/Poe_Data_GemEffects_hover\/[^"]+)"[^>]*href="(?:\/(?:us|kr)\/)?([^"?#]+)"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const url = m[1]!;
    const slug = m[2]!;
    if (!map.has(slug)) {
      map.set(slug, url);
    }
  }
  return map;
}

function cleanGemHoverModHtml(fragment: string): string {
  return fragment
    .replace(/<span[^>]*class="[^"]*secondary collapse[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
    .replace(/<a[^>]*class="[^"]*fa-circle-info[^"]*"[^>]*>[\s\S]*?<\/a>/gi, '');
}

async function syncGemPage(
  page: GemListPage,
  names: NamesDict,
  mods: ModsDict,
  descriptions: DescriptionsDict,
  hoverPairs: Map<string, [string, string]>,
): Promise<{ paired: number }> {
  const [usHtml, krHtml] = await Promise.all([
    fetchText(`${POE2DB_ORIGIN}/us/${page}`),
    fetchText(`${POE2DB_ORIGIN}/kr/${page}`),
  ]);

  const usHovers = extractGemHoverMap(usHtml);
  const krHovers = extractGemHoverMap(krHtml);
  for (const [slug, usUrl] of usHovers) {
    const krUrl = krHovers.get(slug);
    if (krUrl) {
      hoverPairs.set(`${usUrl}|${krUrl}`, [usUrl, krUrl]);
    }
  }

  const cardPairs = pairCards(parseCards(usHtml), parseCards(krHtml));

  let paired = 0;
  for (const [us, kr] of cardPairs) {
    if (us.bodyHtml.includes('class="uniqueName"')) continue;
    paired++;

    const usTitle = us.bodyHtml.match(/<a\b[^>]*>([\s\S]*?)<\/a>/);
    const krTitle = kr.bodyHtml.match(/<a\b[^>]*>([\s\S]*?)<\/a>/);
    if (usTitle && krTitle) {
      addName(names.exact, stripHtml(usTitle[1]!), stripHtml(krTitle[1]!));
    }

    const usTags = extractGemTags(us.bodyHtml);
    const krTags = extractGemTags(kr.bodyHtml);
    if (usTags.length > 0 && usTags.length === krTags.length) {
      for (let i = 0; i < usTags.length; i++) {
        addName(names.exact, usTags[i]!, krTags[i]!);
        addName(names.terms, usTags[i]!, krTags[i]!);
      }
    }

    for (const cls of ['implicitMod', 'explicitMod'] as const) {
      const usMods = extractAllDivsByClass(us.bodyHtml, cls);
      const krMods = extractAllDivsByClass(kr.bodyHtml, cls);
      if (usMods.length > 0 && usMods.length === krMods.length) {
        for (let i = 0; i < usMods.length; i++) {
          addPairedMultiLine(
            stripHtml(usMods[i]!),
            stripHtml(krMods[i]!),
            mods.templates,
            mods.exactLines,
          );
        }
      }
    }

    const usDesc = extractGemDescription(us.bodyHtml);
    const krDesc = extractGemDescription(kr.bodyHtml);
    if (usDesc && krDesc) {
      addDescription(usDesc, krDesc, descriptions);
    }
  }

  return { paired };
}

async function syncGemHoverEffects(
  hoverPairs: Map<string, [string, string]>,
  mods: ModsDict,
  descriptions: DescriptionsDict,
): Promise<{ fetched: number }> {
  const pairs = Array.from(hoverPairs.values());
  let fetched = 0;

  await mapWithConcurrency(pairs, 16, async ([usUrl, krUrl]) => {
    let usHtml: string;
    let krHtml: string;
    try {
      [usHtml, krHtml] = await Promise.all([fetchText(usUrl), fetchText(krUrl)]);
    } catch {
      return;
    }
    fetched++;

    for (const cls of [
      'explicitMod',
      'implicitMod',
      'qualityMod',
      'secondaryQualityMod',
      'quality-text',
    ] as const) {
      const usDivs = extractAllDivsByClass(usHtml, cls)
        .map((d) => stripHtml(cleanGemHoverModHtml(d)))
        .filter(Boolean);
      const krDivs = extractAllDivsByClass(krHtml, cls)
        .map((d) => stripHtml(cleanGemHoverModHtml(d)))
        .filter(Boolean);
      if (usDivs.length > 0 && usDivs.length === krDivs.length) {
        for (let i = 0; i < usDivs.length; i++) {
          addPairedMultiLine(usDivs[i]!, krDivs[i]!, mods.templates, mods.exactLines);
        }
      }
    }

    const usProps = extractAllDivsByClass(usHtml, 'property')
      .map((d) => stripHtml(d))
      .filter((t) => t.includes(':'));
    const krProps = extractAllDivsByClass(krHtml, 'property')
      .map((d) => stripHtml(d))
      .filter((t) => t.includes(':'));
    if (usProps.length > 0 && usProps.length === krProps.length) {
      for (let i = 0; i < usProps.length; i++) {
        addPairedLine(usProps[i]!, krProps[i]!, mods.templates, mods.exactLines);
      }
    }

    const usSec = extractAllDivsByClass(usHtml, 'secDescrText');
    const krSec = extractAllDivsByClass(krHtml, 'secDescrText');
    if (usSec.length > 0 && usSec.length === krSec.length) {
      for (let i = 0; i < usSec.length; i++) {
        addDescription(stripHtml(usSec[i]!), stripHtml(krSec[i]!), descriptions);
      }
    }

    const usFooters = extractAllDivsByClass(usHtml, 'fst-italic');
    const krFooters = extractAllDivsByClass(krHtml, 'fst-italic');
    if (usFooters.length > 0 && usFooters.length === krFooters.length) {
      for (let i = 0; i < usFooters.length; i++) {
        const en = stripHtml(usFooters[i]!);
        const kr = stripHtml(krFooters[i]!);
        addDescription(en, kr, descriptions);
        addPairedMultiLine(en, kr, mods.templates, mods.exactLines);
      }
    }
  });

  return { fetched };
}

async function syncMonsterNames(names: NamesDict): Promise<{ paired: number }> {
  const [usHtml, krHtml] = await Promise.all([
    fetchText(`${POE2DB_ORIGIN}/us/Monster`),
    fetchText(`${POE2DB_ORIGIN}/kr/Monster`),
  ]);

  const extractLinks = (html: string, lang: 'us' | 'kr'): Map<string, string> => {
    const map = new Map<string, string>();
    const re = new RegExp(`href="\\/${lang}\\/([^"?#\\/]+)"[^>]*>([^<]+)<\\/a>`, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const slug = m[1]!;
      const label = stripHtml(m[2]!);
      if (slug && label && !map.has(slug)) {
        map.set(slug, label);
      }
    }
    return map;
  };

  const usMap = extractLinks(usHtml, 'us');
  const krMap = extractLinks(krHtml, 'kr');
  let paired = 0;
  for (const [slug, en] of usMap) {
    const kr = krMap.get(slug);
    if (!kr || !hasKorean(kr)) continue;
    addName(names.exact, en, kr);
    paired++;
  }
  return { paired };
}

async function syncKeywords(
  names: NamesDict,
  descriptions: DescriptionsDict,
): Promise<{ paired: number }> {
  const [usHtml, krHtml] = await Promise.all([
    fetchText(`${POE2DB_ORIGIN}/us/Keywords`),
    fetchText(`${POE2DB_ORIGIN}/kr/Keywords`),
  ]);

  const cardPairs = pairCards(parseCards(usHtml), parseCards(krHtml));

  for (const [us, kr] of cardPairs) {
    const usTitle = us.bodyHtml.match(/<a\b[^>]*>([\s\S]*?)<\/a>/);
    const krTitle = kr.bodyHtml.match(/<a\b[^>]*>([\s\S]*?)<\/a>/);
    if (usTitle && krTitle) {
      const en = stripHtml(usTitle[1]!);
      const ko = stripHtml(krTitle[1]!);
      addName(names.exact, en, ko);
      addName(names.terms, en, ko);
    }

    const usDescDivs = extractAllDivsByClass(us.bodyHtml, 'fontinRegular');
    const krDescDivs = extractAllDivsByClass(kr.bodyHtml, 'fontinRegular');
    if (usDescDivs.length > 0 && krDescDivs.length > 0) {
      addDescription(stripHtml(usDescDivs[0]!), stripHtml(krDescDivs[0]!), descriptions);
    }
  }

  return { paired: cardPairs.length };
}

const NON_MOD_VIEW_KEYS = new Set(['baseitem', 'config', 'gen', 'opt']);

function modFallbackKey(m: RawModEntry): string {
  const fam = Array.isArray(m.ModFamilyList) ? m.ModFamilyList.join('|') : '';
  return `${fam}|${m.Level ?? ''}|${m.DropChance ?? ''}`;
}

function pairModArrays(
  usArr: RawModEntry[],
  krArr: RawModEntry[],
  mods: ModsDict,
  affixTarget?: Record<string, string>,
): number {
  let paired = 0;
  const sameLength = usArr.length === krArr.length;
  const krFallbackMap = new Map<string, RawModEntry[]>();

  for (let i = 0; i < krArr.length; i++) {
    const k = modFallbackKey(krArr[i]!);
    const bucket = krFallbackMap.get(k);
    if (bucket) bucket.push(krArr[i]!);
    else krFallbackMap.set(k, [krArr[i]!]);
  }

  for (let i = 0; i < usArr.length; i++) {
    const u = usArr[i]!;
    if (typeof u.str !== 'string' || !u.str) continue;

    let kEntry: RawModEntry | undefined;
    if (
      sameLength &&
      krArr[i] &&
      String(u.Level ?? '') === String(krArr[i]!.Level ?? '') &&
      String(u.ModGenerationTypeID ?? '') === String(krArr[i]!.ModGenerationTypeID ?? '')
    ) {
      kEntry = krArr[i];
    } else {
      const bucket = krFallbackMap.get(modFallbackKey(u));
      if (bucket && bucket.length > 0) {
        kEntry = bucket.shift();
      }
    }

    if (!kEntry || typeof kEntry.str !== 'string' || !kEntry.str) continue;
    addPairedMultiLine(stripHtml(u.str), stripHtml(kEntry.str), mods.templates, mods.exactLines);
    if (
      affixTarget &&
      typeof u.Name === 'string' &&
      typeof kEntry.Name === 'string' &&
      u.Name.trim() &&
      hasKorean(kEntry.Name)
    ) {
      addName(affixTarget, u.Name, kEntry.Name);
    }
    paired++;
  }
  return paired;
}

const MAGIC_AFFIX_PAGES = new Set(['Life_Flasks', 'Mana_Flasks', 'Charms']);

async function syncModifiers(
  names: NamesDict,
  mods: ModsDict,
): Promise<{ pages: number; pairedMods: number }> {
  const indexHtml = await fetchText(`${POE2DB_ORIGIN}/us/Modifiers`);
  const pages = [
    ...new Set([...indexHtml.matchAll(/href="\/us\/([^"#?]+)#ModifiersCalc"/g)].map((m) => m[1]!)),
  ];

  let pairedMods = 0;
  await mapWithConcurrency(pages, CONCURRENCY, async (page) => {
    const [usHtml, krHtml] = await Promise.all([
      fetchText(`${POE2DB_ORIGIN}/us/${page}`),
      fetchText(`${POE2DB_ORIGIN}/kr/${page}`),
    ]);
    const usView = extractModsViewJson(usHtml);
    const krView = extractModsViewJson(krHtml);
    if (!usView || !krView) return;

    const collectAffixes = MAGIC_AFFIX_PAGES.has(page);
    for (const [key, val] of Object.entries(usView)) {
      if (NON_MOD_VIEW_KEYS.has(key)) continue;
      if (!Array.isArray(val) || val.length === 0) continue;
      const krVal = krView[key];
      if (!Array.isArray(krVal) || krVal.length === 0) continue;
      pairedMods += pairModArrays(
        val as RawModEntry[],
        krVal as RawModEntry[],
        mods,
        collectAffixes && key === 'normal' ? names.terms : undefined,
      );
    }
  });

  return { pages: pages.length, pairedMods };
}

function seedCuratedEntries(names: NamesDict, mods: ModsDict): void {
  const curatedPrefixes: Record<string, string> = {
    'helmet:': '투구:',
    'body armour:': '갑옷:',
    'gloves:': '장갑:',
    'boots:': '장화:',
    'belt:': '허리띠:',
    'ring:': '반지:',
    'amulet:': '목걸이:',
    'weapon:': '무기:',
    'martial weapon:': '전투 무기:',
    'sceptre:': '셉터:',
    'wand:': '마법봉:',
    'staff:': '지팡이:',
    'bow:': '활:',
    'crossbow:': '쇠뇌:',
    'quiver:': '화살통:',
    'shield:': '방패:',
    'focus:': '집중구:',
    'talisman:': '부적:',
    'spear:': '창:',
    'flail:': '도리깨:',
    'quarterstaff:': '육척봉:',
    'mace:': '철퇴:',
    'sword:': '검:',
    'axe:': '도끼:',
    'dagger:': '단검:',
    'claw:': '클로:',
    'charm:': '호신부:',
    'flask:': '플라스크:',
    'jewel:': '주얼:',
    'bonded:': '결속:',
    'local:': '지역:',
    'pseudo:': '유사:',
    'spectre:': '망령:',
    'required:': '필수:',
    'optional:': '선택:',
    'range:': '사거리:',
    'radius:': '반경:',
  };

  for (const [en, kr] of Object.entries(curatedPrefixes)) {
    mods.prefixes[normalizeText(en).toLowerCase()] = normalizeText(kr);
  }

  const curatedUiNames: Record<string, string> = {
    'requires:': '요구 사항:',
    'level:': '레벨:',
    'reservation:': '점유:',
    'quality:': '퀄리티:',
    'item level': '아이템 레벨',
    'stack size:': '중첩 수량:',
    'armour:': '방어도:',
    'evasion rating:': '회피:',
    'energy shield:': '에너지 보호막:',
    'block chance:': '막기 확률:',
    'physical damage:': '물리 피해:',
    'elemental damage:': '원소 피해:',
    'chaos damage:': '카오스 피해:',
    'critical hit chance:': '치명타 확률:',
    'attacks per second:': '초당 공격 횟수:',
    'weapon range:': '무기 범위:',
    'cast time:': '시전 시간:',
    'mana cost:': '마나 소모:',
    'spirit:': '정신력:',
    'cooldown time:': '재사용 대기시간:',
    'attack damage:': '공격 피해:',
    'effectiveness of added damage:': '추가 피해 효율:',
    'use from level': '사용 레벨',
    'stat priority': '스탯 우선순위',
    '[press alt to inspect]': '[Alt 키를 눌러 자세히 보기]',
    corrupted: '타락',
    unidentified: '미확인',
    mirrored: '복제됨',
    split: '분할됨',
    'fractured item': '분열된 아이템',
    augmented: '증강됨',
    str: '힘',
    dex: '민첩',
    int: '지능',
    strength: '힘',
    dexterity: '민첩',
    intelligence: '지능',
    life: '생명력',
    mana: '마나',
    spirit: '정신력',
    armour: '방어도',
    evasion: '회피',
    'evasion rating': '회피',
    'energy shield': '에너지 보호막',
    'fire resistance': '화염 저항',
    'cold resistance': '냉기 저항',
    'lightning resistance': '번개 저항',
    'chaos resistance': '카오스 저항',
    'all elemental resistances': '모든 원소 저항',
    'movement speed': '이동 속도',
    'attack speed': '공격 속도',
    'cast speed': '시전 속도',
    'critical hit chance': '치명타 확률',
    'critical damage bonus': '치명타 피해 보너스',
    'accuracy rating': '정확도',
    'item rarity': '아이템 희귀도',
    'light radius': '시야 반경',
    'skill speed': '스킬 속도',
    'area of effect': '효과 범위',
    'charm slots': '호신부 슬롯',
    'block chance': '막기 확률',
    'level': '레벨',
    'quality': '퀄리티',
    'tier': '티어',
    'passive skill': '패시브 스킬',
    'notable passive': '주요 패시브',
    'keystone passive': '핵심 패시브',
  };

  for (const [en, kr] of Object.entries(curatedUiNames)) {
    addName(names.exact, en, kr, true);
    addName(names.terms, en, kr, true);
  }

  const curatedExactLines: Record<string, string> = {
    corrupted: '타락',
    unidentified: '미확인',
    mirrored: '복제됨',
    split: '분할됨',
    'fractured item': '분열된 아이템',
    augmented: '증강됨',
    '[press alt to inspect]': '[Alt 키를 눌러 자세히 보기]',
  };
  for (const [en, kr] of Object.entries(curatedExactLines)) {
    mods.exactLines[normalizeText(en).toLowerCase()] = normalizeText(kr);
  }

  const curatedTemplates: Record<string, string> = {
    'requires level #': '요구 레벨 {0}',
    'requires: level #': '요구 사항: 레벨 {0}',
    'requires level #, # str': '요구 레벨 {0}, 힘 {1}',
    'requires level #, # dex': '요구 레벨 {0}, 민첩 {1}',
    'requires level #, # int': '요구 레벨 {0}, 지능 {1}',
    'requires level #, # str, # dex': '요구 레벨 {0}, 힘 {1}, 민첩 {2}',
    'requires level #, # str, # int': '요구 레벨 {0}, 힘 {1}, 지능 {2}',
    'requires level #, # dex, # int': '요구 레벨 {0}, 민첩 {1}, 지능 {2}',
    'requires level #, # str, # dex, # int': '요구 레벨 {0}, 힘 {1}, 민첩 {2}, 지능 {3}',
    'item level: #': '아이템 레벨: {0}',
    'level: #': '레벨: {0}',
    'quality: +#%': '퀄리티: +{0}%',
    'reservation: # spirit': '점유: 정신력 {0}',
    'spirit: #': '정신력: {0}',
    'mana cost: #': '마나 소모: {0}',
    'cast time: # sec': '시전 시간: {0}초',
    'cooldown time: # sec': '재사용 대기시간: {0}초',
    'attack damage: #%': '공격 피해: {0}%',
    'critical hit chance: #%': '치명타 확률: {0}%',
    'attacks per second: #': '초당 공격 횟수: {0}',
    'block chance: #%': '막기 확률: {0}%',
    'armour: #': '방어도: {0}',
    'evasion rating: #': '회피: {0}',
    'energy shield: #': '에너지 보호막: {0}',
    'stack size: #/#': '중첩 수량: {0}/{1}',
    'use from level #': '레벨 {0}부터 사용',
  };
  for (const [skel, kr] of Object.entries(curatedTemplates)) {
    mods.templates[normalizeText(skel).toLowerCase()] = normalizeText(kr);
  }
}

function applyCustomOverrides(
  names: NamesDict,
  mods: ModsDict,
  descriptions: DescriptionsDict,
): number {
  if (!fs.existsSync(OVERRIDES_PATH)) return 0;
  const raw = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8')) as CustomOverrides;
  let applied = 0;

  if (raw.names) {
    for (const [en, kr] of Object.entries(raw.names)) {
      const key = normalizeText(en).toLowerCase();
      const val = normalizeText(kr);
      if (key && val) {
        names.exact[key] = val;
        applied++;
      }
    }
  }
  if (raw.terms) {
    for (const [en, kr] of Object.entries(raw.terms)) {
      const key = normalizeText(en).toLowerCase();
      const val = normalizeText(kr);
      if (key && val) {
        names.terms[key] = val;
        applied++;
      }
    }
  }
  if (raw.exactLines) {
    for (const [en, kr] of Object.entries(raw.exactLines)) {
      const key = normalizeText(en).toLowerCase();
      const val = normalizeText(kr);
      if (key && val) {
        mods.exactLines[key] = val;
        applied++;
      }
    }
  }
  if (raw.templates) {
    for (const [en, kr] of Object.entries(raw.templates)) {
      const key = normalizeText(en).toLowerCase();
      const val = normalizeText(kr);
      if (key && val) {
        mods.templates[key] = val;
        applied++;
      }
    }
  }
  if (raw.prefixes) {
    for (const [en, kr] of Object.entries(raw.prefixes)) {
      const key = normalizeText(en).toLowerCase();
      const val = normalizeText(kr);
      if (key && val) {
        mods.prefixes[key] = val;
        applied++;
      }
    }
  }
  if (raw.descriptions) {
    for (const [en, kr] of Object.entries(raw.descriptions)) {
      const key = normalizeMultiLine(en).toLowerCase();
      const val = normalizeMultiLine(kr);
      if (key && val) {
        descriptions.exact[key] = val;
        applied++;
      }
    }
  }

  return applied;
}

function sortRecord(rec: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(rec).sort()) {
    out[key] = rec[key]!;
  }
  return out;
}

function pruneUntranslated(rec: Record<string, string>): void {
  for (const [key, val] of Object.entries(rec)) {
    if (!val || (!hasKorean(val) && key === val.toLowerCase())) {
      delete rec[key];
    }
  }
}

function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function writeAtomic(filePath: string, content: string): void {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const names: NamesDict = { exact: {}, terms: {} };
  const mods: ModsDict = { exactLines: {}, templates: {}, prefixes: {} };
  const descriptions: DescriptionsDict = { exact: {}, templates: {} };

  console.log('1/7 Syncing autocomplete catalog...');
  const acStats = await syncAutocomplete(names);
  console.log(`    paired ${acStats.paired} autocomplete entries`);

  console.log('2/7 Syncing passive, atlas & genesis skill trees...');
  const treeStats = await syncSkillTrees(names, mods);
  console.log(
    `    poe2Version=${treeStats.poe2Version}, passiveNodes=${treeStats.passiveNodes}, atlasNodes=${treeStats.atlasNodes}, genesisNodes=${treeStats.genesisNodes}`,
  );

  console.log('3/7 Syncing Unique_item, Skill/Support/Spirit/Lineage Gems, Keywords...');
  const hoverPairs = new Map<string, [string, string]>();
  const [uniqStats, skillStats, supportStats, spiritStats, lineageStats, kwStats, monsterStats] =
    await Promise.all([
      syncUniqueItems(names, mods, descriptions),
      syncGemPage('Skill_Gems', names, mods, descriptions, hoverPairs),
      syncGemPage('Support_Gems', names, mods, descriptions, hoverPairs),
      syncGemPage('Spirit_Gems', names, mods, descriptions, hoverPairs),
      syncGemPage('Lineage_Supports', names, mods, descriptions, hoverPairs),
      syncKeywords(names, descriptions),
      syncMonsterNames(names),
    ]);
  console.log(
    `    uniques=${uniqStats.paired}, skillGems=${skillStats.paired}, supportGems=${supportStats.paired}, spiritGems=${spiritStats.paired}, lineage=${lineageStats.paired}, keywords=${kwStats.paired}, monsters=${monsterStats.paired}`,
  );

  console.log('4/7 Syncing Augment, Rune, Soul Core, Flask, Charm, Jewel & Currency pages...');
  const itemCatStats = await syncItemCategoryPages(names, mods, descriptions);
  console.log(
    `    pages=${itemCatStats.pages}, pairedCards=${itemCatStats.pairedCards}`,
  );

  console.log(`5/7 Syncing ${hoverPairs.size} gem tooltip hover caches...`);
  const gemHoverStats = await syncGemHoverEffects(hoverPairs, mods, descriptions);
  console.log(`    fetched ${gemHoverStats.fetched} paired gem hover tooltips`);

  console.log('6/7 Syncing all modifier pages...');
  const modStats = await syncModifiers(names, mods);
  console.log(`    pages=${modStats.pages}, pairedMods=${modStats.pairedMods}`);

  console.log('7/7 Seeding curated UI entries & applying custom overrides...');
  seedCuratedEntries(names, mods);
  const overrideCount = applyCustomOverrides(names, mods, descriptions);
  console.log(`    applied ${overrideCount} custom overrides`);

  pruneUntranslated(names.exact);
  pruneUntranslated(names.terms);
  pruneUntranslated(mods.exactLines);
  pruneUntranslated(descriptions.exact);

  const finalNames: NamesDict = {
    exact: sortRecord(names.exact),
    terms: sortRecord(names.terms),
  };
  const finalMods: ModsDict = {
    exactLines: sortRecord(mods.exactLines),
    templates: sortRecord(mods.templates),
    prefixes: sortRecord(mods.prefixes),
  };
  const finalDescriptions: DescriptionsDict = {
    exact: sortRecord(descriptions.exact),
    templates: sortRecord(descriptions.templates),
  };

  const namesJson = JSON.stringify(finalNames);
  const modsJson = JSON.stringify(finalMods);
  const descriptionsJson = JSON.stringify(finalDescriptions);

  const hashes: DictManifest['hashes'] = {
    names: sha256Hex(namesJson),
    mods: sha256Hex(modsJson),
    descriptions: sha256Hex(descriptionsJson),
  };
  const combinedHash = sha256Hex(`${hashes.names}:${hashes.mods}:${hashes.descriptions}`).slice(
    0,
    12,
  );

  const manifest: DictManifest = {
    version: `${treeStats.poe2Version}-${combinedHash}`,
    poe2Version: treeStats.poe2Version,
    generatedAt: new Date().toISOString(),
    counts: {
      names: Object.keys(finalNames.exact).length,
      exactLines: Object.keys(finalMods.exactLines).length,
      templates: Object.keys(finalMods.templates).length,
      descriptions:
        Object.keys(finalDescriptions.exact).length +
        Object.keys(finalDescriptions.templates).length,
    },
    hashes,
  };
  const manifestJson = JSON.stringify(manifest);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  writeAtomic(path.join(OUT_DIR, 'names.json'), namesJson);
  writeAtomic(path.join(OUT_DIR, 'mods.json'), modsJson);
  writeAtomic(path.join(OUT_DIR, 'descriptions.json'), descriptionsJson);
  writeAtomic(path.join(OUT_DIR, 'manifest.json'), manifestJson);

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(
    `Done in ${elapsedSec}s: names=${manifest.counts.names} (terms=${Object.keys(finalNames.terms).length}), exactLines=${manifest.counts.exactLines}, templates=${manifest.counts.templates}, prefixes=${Object.keys(finalMods.prefixes).length}, descriptions=${manifest.counts.descriptions}`,
  );
}

main().catch((err) => {
  console.error('sync-poe2db failed:', err);
  process.exit(1);
});
