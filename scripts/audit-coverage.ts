import fs from 'node:fs';
import path from 'node:path';
import { extractSkeleton, hasKorean, normalizeText } from '../src/core/skeleton';
import { Poe2Translator, type ChunkLoader } from '../src/core/translator';
import type {
  DescriptionsDict,
  DictManifest,
  ModsDict,
  NamesDict,
  TranslationMode,
} from '../src/core/types';

const POE2DB_ORIGIN = 'https://poe2db.tw';
const POE2DB_CDN = 'https://cdn.poe2db.tw';
const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; maxroll-poe2-kr-audit/1.0; +https://poe2db.tw)';

type AuditBucket = 'names' | 'mods' | 'descriptions';

export interface CoverageInput {
  names?: string[];
  mods?: string[];
  descriptions?: string[];
}

interface AutocompleteItem {
  label: string;
  value: string;
  desc?: string;
}

interface ProbeCandidate {
  en: string;
  kr: string;
  category?: string;
  exact: boolean;
}

interface MissEntry {
  raw: string;
  normalized: string;
  skeleton?: string;
  values?: string[];
  targetBucket: keyof SuggestedOverrides;
  overrideKey: string;
  probeMatches?: ProbeCandidate[];
}

interface ModeStats {
  total: number;
  translated: number;
  missed: number;
  coveragePercent: number;
}

export interface SuggestedOverrides {
  names: Record<string, string>;
  terms: Record<string, string>;
  exactLines: Record<string, string>;
  templates: Record<string, string>;
  prefixes: Record<string, string>;
  descriptions: Record<string, string>;
}

export interface CoverageReport {
  generatedAt: string;
  dictVersion: string;
  inputSource: string;
  total: number;
  translated: number;
  missed: number;
  coverageRate: number;
  coveragePercent: number;
  countsByMode: Record<AuditBucket, ModeStats>;
  missesByMode: Record<AuditBucket, MissEntry[]>;
  suggestedOverrides: SuggestedOverrides;
}

interface CliOptions {
  inputPath: string | null;
  dictDir: string;
  probe: boolean;
  writeReportPath: string | null;
  minCoverage: number | null;
  help: boolean;
}

/**
 * Representative suite of real Maxroll PoE2 tooltips, planner entries,
 * skills, passives, rare items, augments, and descriptions.
 */
export const BUILTIN_MAXROLL_SUITE: Required<CoverageInput> = {
  names: [
    'Raging Spirits',
    'Minion',
    'Persistent',
    'Fire',
    'Duration',
    'Undead',
    'Mastered Darkness',
    'Sapphire Ring',
    'Primate Idol',
    'Spark',
    'Archmage',
    'Cast on Freeze',
    'Chaos Inoculation',
    'Eldritch Battery',
    'Mind Over Matter',
    'Ghostwrithe',
    'Ingenuity',
    'Headhunter',
    'Kalandra\'s Touch',
    'Astramentis',
    'Witch',
    'Infernalist',
    'Stormweaver',
    'Invoker',
    'Deadeye',
    'Stat Priority',
    'Use from level',
    'Twisted Pursuit',
    'Beyond the Body',
    'Rapid Casting II',
    'Arcane Surge',
    'Sandstorm',
    'Close Combat II',
    'Infiltrator',
    'Vestige of Darkness',
    "Buried Blade's",
    'Iron Runes',
    'Amphora Trap',
    'Spectre: Vaal Guard',
    'Catalysed Ultimate Life Flask of the Sylvan',
    "Experimenter's Staunching Charm of the Chemist",
  ],
  mods: [
    'Level: (1-19)',
    'Reservation: 30 Spirit',
    'Requires: Level (0-84), (0-147) Int',
    'Witch Spirit Skill Level 4',
    'Demonflame has no maximum',
    '[Press Alt to inspect]',
    'Ring: Item Level 100',
    'Quality (Cold Modifiers): +20%',
    'Requires Level 52',
    '+26% to Cold Resistance',
    '+75 to maximum Life',
    'Minions deal 22% increased Damage',
    'Stack Size: 10',
    'Requires Level 35',
    'Helmet: Minions have 15% increased maximum Life',
    'Sceptre: Allies in your Presence deal 40% increased Damage',
    'Shields: Hits against you have 50% reduced Critical Damage Bonus',
    'Place into an empty Augment Socket in a Weapon, a Body Armour or a Shield to apply its effect to that item. Once socketed it cannot be retrieved but can be replaced by other Augment items.',
    'Place into an empty Augment Socket in a Helmet or Sceptre to apply its effect to that item. Once socketed it cannot be retrieved but can be replaced by other Augment items.',
    'Bonded:',
    '+1 Charm Slot / 30% increased Charm Charges gained',
    '25% increased Mana Regeneration Rate',
    '30% increased Life Recovery from Flasks',
    '+5 to Dexterity',
    '+5 to Intelligence',
    '+5 to Strength',
    'Adds (10-15) to (25-30) Fire Damage to Attacks',
    '20% increased Movement Speed',
    '+30% to Fire Resistance',
    '+28% to Lightning Resistance',
    '+18% to Chaos Resistance',
    '15% increased Cast Speed',
    'Corrupted',
    'Primal Skill',
    'Occult Skill',
    'Sword Skill',
    'Dagger & Trap Skill',
    'Shadow Spirit Skill',
    'Duelist Spirit Skill',
    'Support Requirements: 5 Dex',
    'Support Requirements: 5 Int',
    'Supported Skills have 20% increased Cast Speed',
    'Grants Skill: Level 16 Skeletal Warrior Minion',
    'Additional Effects From Quality:',
    'Minions from this skill convert 70% of Physical Damage to Fire Damage',
    'Limit 10 Summoned Raging Spirits',
    'Limit (0-2) Summoned Raging Spirit',
    'Fire Area Spells summon a Spirit per 1.5 metres of radius\nProjectiles from Fire Spells summon a Spirit on hit',
    'Birthed Items have 5% chance to be Stalking Belts',
    '10% Surpassing chance to Birth an additional Item',
    'Wand or Staff: Gain 16% of Damage as Extra Cold Damage',
    'Wand or Staff: 30% increased Freeze Buildup',
    '1. Pseudo +#% total Resistance',
    '2. # to maximum Life',
    '3. Pseudo +# total Attributes',
    '1. Gains # Charges per Second (local)',
    '1. Adds # to # Lightning Damage (local)',
    'Recovers 1104 Life over 1.80 seconds',
    'Cost: 73 Mana, 61 Mana per second',
    'Cooldown Time: 6.00s',
    'Range: 16',
    'Radius: Small',
    'Can Store 6 Uses',
    'Tower Shield: Item Level 100',
    'Requires: One Hand Sword, Two Hand Sword',
    'Requires: Dagger',
    'Allocates Essence Infusion',
    'Immune to Freeze',
    'Grants Skill: Cast on Block',
    'Require 2 fewer enemies to be Surrounded',
    '(0-5) second to Bone Construct duration',
    '(0-0.4) metres to explosion radius',
    'Regenerate Energy Shield equal to 2% of your Evasion Rating per second if you have lost a Ghost Shroud Recently',
    'Squire has +25 to each Attribute per Socketed Gem which requires that Attribute, doubled for Single-Attribute Gems',
    'Supported Skills deal 30% more Attack Damage to enemies within 1 metre of you, scaling down to no bonus at 3.5 metres or further',
    'Place into an empty Augment Socket in a pair of Boots to apply its effect to that item. Once socketed it cannot be retrieved but can be replaced by other Augment items.',
    'Selected option can be reallocated at any time',
    'Up to +0.5 seconds to Attack Time based on distance travelled',
  ],
  descriptions: [
    'While active, Fire Spells you use yourself will also summon Raging Spirits, which are short-lived flaming skulls that rush at nearby enemies and rapidly attack them, ignoring commands. Enemies will not directly engage these Minions, and can pass through them.',
    'Ailments are a family of common debuffs associated with specific damage types. The list of Ailments is: Bleeding, Ignite, Chill, Freeze, Shock, Electrocute, and Poison.',
    'Ailments that deal damage are Bleeding, Ignite, and Poison.',
    'Skills can be managed in the Skills Panel.',
    "Place into a Skill's Support Gem socket in the Skills Panel to apply its effects to that Skill. You cannot have multiple copies of the same Support Gem socketed at the same time.",
    'Right click to drink. Can only hold charges while in belt. Refill at Wells or by killing monsters.',
    'Place into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.',
  ],
};

function printHelp(): void {
  console.log(
    [
      'Usage: pnpm audit:coverage [options]',
      '',
      'Options:',
      '  --input <path.json>        Audit a JSON file { names?, mods?, descriptions? }',
      '  --dict-dir <dir>           Dictionary directory (default: public/dict)',
      '  --probe                    Query poe2db.tw autocomplete for missing entries',
      '  --write-report <path.json> Write structured JSON report with suggestedOverrides',
      '  --min-coverage <percent>   Exit non-zero if coverage percent is below threshold',
      '  -h, --help                 Show this help message',
    ].join('\n'),
  );
}

function parseArgs(argv: readonly string[]): CliOptions {
  const opts: CliOptions = {
    inputPath: null,
    dictDir: path.resolve('public/dict'),
    probe: false,
    writeReportPath: null,
    minCoverage: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--probe') {
      opts.probe = true;
    } else if (arg === '--input') {
      const val = argv[++i];
      if (!val) throw new Error('--input requires a file path');
      opts.inputPath = path.resolve(val);
    } else if (arg === '--dict-dir') {
      const val = argv[++i];
      if (!val) throw new Error('--dict-dir requires a directory path');
      opts.dictDir = path.resolve(val);
    } else if (arg === '--write-report') {
      const val = argv[++i];
      if (!val) throw new Error('--write-report requires a file path');
      opts.writeReportPath = path.resolve(val);
    } else if (arg === '--min-coverage') {
      const val = argv[++i];
      const parsed = val ? Number(val) : Number.NaN;
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        throw new Error('--min-coverage requires a number between 0 and 100');
      }
      opts.minCoverage = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

function readJsonFile<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

function createDiskLoader(dictDir: string): ChunkLoader {
  return {
    loadNames: async () => readJsonFile<NamesDict>(path.join(dictDir, 'names.json')),
    loadMods: async () => readJsonFile<ModsDict>(path.join(dictDir, 'mods.json')),
    loadDescriptions: async () =>
      readJsonFile<DescriptionsDict>(path.join(dictDir, 'descriptions.json')),
  };
}

function dedupeStrings(items: readonly string[] | undefined): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = normalizeText(trimmed).toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function loadInputSuite(inputPath: string | null): {
  source: string;
  suite: Required<CoverageInput>;
} {
  if (inputPath === null) {
    return {
      source: 'builtin',
      suite: {
        names: dedupeStrings(BUILTIN_MAXROLL_SUITE.names),
        mods: dedupeStrings(BUILTIN_MAXROLL_SUITE.mods),
        descriptions: dedupeStrings(BUILTIN_MAXROLL_SUITE.descriptions),
      },
    };
  }

  const raw = readJsonFile<CoverageInput>(inputPath);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`Input JSON must be an object with { names?, mods?, descriptions? }: ${inputPath}`);
  }

  return {
    source: inputPath,
    suite: {
      names: dedupeStrings(raw.names),
      mods: dedupeStrings(raw.mods),
      descriptions: dedupeStrings(raw.descriptions),
    },
  };
}

function resolveUrl(href: string): string {
  if (href.startsWith('http://') || href.startsWith('https://')) return href;
  if (href.startsWith('//')) return `https:${href}`;
  return `${POE2DB_ORIGIN}${href.startsWith('/') ? '' : '/'}${href}`;
}

function stripWikiBrackets(s: string): string {
  return s
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, (full, inner: string) => (/^dnt\b/i.test(inner) ? full : inner));
}

async function fetchText(url: string): Promise<string> {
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
  } finally {
    clearTimeout(timer);
  }
}

interface AutocompletePair {
  en: string;
  enLower: string;
  kr: string;
  category?: string;
}

async function loadPoe2dbAutocompleteIndex(): Promise<AutocompletePair[]> {
  const krHome = await fetchText(`${POE2DB_ORIGIN}/kr/`);
  const hdrMatch = krHome.match(/(?:https?:\/\/[^"']+|\/[^"']+)poedb_header\.[^"']+\.js/);
  if (!hdrMatch) {
    throw new Error('Could not discover poedb_header.*.js from poe2db.tw/kr/');
  }

  const hdrJs = await fetchText(resolveUrl(hdrMatch[0]));
  const usMatch = hdrJs.match(/autocompletecb_us\.[0-9a-f]+\.json/);
  const krMatch = hdrJs.match(/autocompletecb_kr\.[0-9a-f]+\.json/);
  if (!usMatch || !krMatch) {
    throw new Error('Could not discover autocompletecb_{us,kr}.*.json from poedb_header.js');
  }

  const [usRaw, krRaw] = await Promise.all([
    fetchText(`${POE2DB_CDN}/json/${usMatch[0]}`),
    fetchText(`${POE2DB_CDN}/json/${krMatch[0]}`),
  ]);
  const usItems = JSON.parse(usRaw) as AutocompleteItem[];
  const krItems = JSON.parse(krRaw) as AutocompleteItem[];

  const krByValue = new Map<string, AutocompleteItem>();
  for (const item of krItems) {
    if (item.value && item.label) {
      krByValue.set(item.value, item);
    }
  }

  const pairs: AutocompletePair[] = [];
  for (const us of usItems) {
    const kr = krByValue.get(us.value);
    if (!kr) continue;
    const en = normalizeText(stripWikiBrackets(us.label));
    const ko = normalizeText(stripWikiBrackets(kr.label));
    if (!en || !ko || !hasKorean(ko)) continue;
    pairs.push({
      en,
      enLower: en.toLowerCase(),
      kr: ko,
      category: us.desc,
    });
  }

  return pairs;
}

function probeAutocomplete(
  queryLower: string,
  index: readonly AutocompletePair[],
): ProbeCandidate[] {
  const exactHits: ProbeCandidate[] = [];
  const partialHits: ProbeCandidate[] = [];
  const seen = new Set<string>();

  for (const pair of index) {
    if (pair.enLower === queryLower) {
      const dedupeKey = `${pair.enLower}\0${pair.kr}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        exactHits.push({
          en: pair.en,
          kr: pair.kr,
          category: pair.category,
          exact: true,
        });
      }
      continue;
    }

    if (
      queryLower.length >= 3 &&
      partialHits.length < 5 &&
      (pair.enLower.includes(queryLower) || queryLower.includes(pair.enLower))
    ) {
      const dedupeKey = `${pair.enLower}\0${pair.kr}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        partialHits.push({
          en: pair.en,
          kr: pair.kr,
          category: pair.category,
          exact: false,
        });
      }
    }
  }

  return [...exactHits, ...partialHits].slice(0, 5);
}

function classifyMiss(
  bucket: AuditBucket,
  raw: string,
): Omit<MissEntry, 'probeMatches'> {
  const normalized = normalizeText(raw);
  const lower = normalized.toLowerCase();

  if (bucket === 'names') {
    return {
      raw,
      normalized,
      targetBucket: 'names',
      overrideKey: lower,
    };
  }

  if (bucket === 'descriptions') {
    const { skeleton, values } = extractSkeleton(normalized);
    if (values.length > 0) {
      return {
        raw,
        normalized,
        skeleton,
        values,
        targetBucket: 'descriptions',
        overrideKey: lower,
      };
    }
    return {
      raw,
      normalized,
      targetBucket: 'descriptions',
      overrideKey: lower,
    };
  }

  // Mods bucket
  if (lower.endsWith(':') && !lower.slice(0, -1).includes(':')) {
    return {
      raw,
      normalized,
      targetBucket: 'prefixes',
      overrideKey: lower,
    };
  }

  const { skeleton, values } = extractSkeleton(normalized);
  if (values.length > 0) {
    return {
      raw,
      normalized,
      skeleton,
      values,
      targetBucket: 'templates',
      overrideKey: skeleton,
    };
  }

  return {
    raw,
    normalized,
    targetBucket: 'exactLines',
    overrideKey: lower,
  };
}

function buildTemplatePlaceholderHint(values: readonly string[] | undefined): string {
  if (!values || values.length === 0) return '';
  return values.map((_, idx) => `{${idx}}`).join(' ');
}

function writeAtomicJson(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function modeForBucket(bucket: AuditBucket): TranslationMode {
  switch (bucket) {
    case 'names':
      return 'name';
    case 'mods':
      return 'mod';
    case 'descriptions':
      return 'description';
  }
}

export async function runCoverageAudit(opts: {
  inputPath: string | null;
  dictDir: string;
  probe: boolean;
}): Promise<CoverageReport> {
  const manifestPath = path.join(opts.dictDir, 'manifest.json');
  const manifest = fs.existsSync(manifestPath)
    ? readJsonFile<DictManifest>(manifestPath)
    : null;

  const { source, suite } = loadInputSuite(opts.inputPath);
  const translator = new Poe2Translator(createDiskLoader(opts.dictDir));
  await Promise.all([
    translator.ensureChunk('names'),
    translator.ensureChunk('mods'),
    translator.ensureChunk('descriptions'),
  ]);

  const countsByMode: Record<AuditBucket, ModeStats> = {
    names: { total: 0, translated: 0, missed: 0, coveragePercent: 100 },
    mods: { total: 0, translated: 0, missed: 0, coveragePercent: 100 },
    descriptions: { total: 0, translated: 0, missed: 0, coveragePercent: 100 },
  };
  const missesByMode: Record<AuditBucket, MissEntry[]> = {
    names: [],
    mods: [],
    descriptions: [],
  };

  for (const bucket of ['names', 'mods', 'descriptions'] as const) {
    const items = suite[bucket];
    const mode = modeForBucket(bucket);
    let translatedCount = 0;

    for (const raw of items) {
      const translated = translator.translateSync(raw, mode);
      if (translated !== null && hasKorean(translated)) {
        translatedCount++;
      } else {
        missesByMode[bucket].push(classifyMiss(bucket, raw));
      }
    }

    const total = items.length;
    const missed = total - translatedCount;
    countsByMode[bucket] = {
      total,
      translated: translatedCount,
      missed,
      coveragePercent: total === 0 ? 100 : Number(((translatedCount / total) * 100).toFixed(2)),
    };
  }

  const total =
    countsByMode.names.total + countsByMode.mods.total + countsByMode.descriptions.total;
  const translated =
    countsByMode.names.translated +
    countsByMode.mods.translated +
    countsByMode.descriptions.translated;
  const missed = total - translated;
  const coverageRate = total === 0 ? 1 : Number((translated / total).toFixed(4));
  const coveragePercent = total === 0 ? 100 : Number(((translated / total) * 100).toFixed(2));

  let acIndex: AutocompletePair[] | null = null;
  if (opts.probe && missed > 0) {
    try {
      acIndex = await loadPoe2dbAutocompleteIndex();
    } catch (err) {
      console.warn(`Warning: --probe could not reach poe2db.tw autocomplete: ${String(err)}`);
    }
  }

  const suggestedOverrides: SuggestedOverrides = {
    names: {},
    terms: {},
    exactLines: {},
    templates: {},
    prefixes: {},
    descriptions: {},
  };

  for (const bucket of ['names', 'mods', 'descriptions'] as const) {
    for (const miss of missesByMode[bucket]) {
      let suggestedValue = '';

      if (acIndex !== null) {
        const lookupBase = miss.normalized.replace(/:$/, '').toLowerCase();
        const matches = probeAutocomplete(lookupBase, acIndex);
        if (matches.length > 0) {
          miss.probeMatches = matches;
          const exactHit = matches.find((m) => m.exact);
          if (exactHit && miss.targetBucket === 'names') {
            suggestedValue = exactHit.kr;
          } else if (exactHit && miss.targetBucket === 'prefixes') {
            suggestedValue = `${exactHit.kr}:`;
          }
        }
      }

      if (!(miss.overrideKey in suggestedOverrides[miss.targetBucket])) {
        suggestedOverrides[miss.targetBucket][miss.overrideKey] = suggestedValue;
      }
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    dictVersion: manifest?.version ?? 'unknown',
    inputSource: source,
    total,
    translated,
    missed,
    coverageRate,
    coveragePercent,
    countsByMode,
    missesByMode,
    suggestedOverrides,
  };
}

function printReport(report: CoverageReport, probed: boolean): void {
  console.log(`Dictionary version: ${report.dictVersion}`);
  console.log(`Input source: ${report.inputSource}`);
  console.log(
    `Overall coverage: ${report.translated}/${report.total} (${report.coveragePercent.toFixed(2)}%)`,
  );

  for (const bucket of ['names', 'mods', 'descriptions'] as const) {
    const s = report.countsByMode[bucket];
    console.log(
      `  ${bucket.padEnd(12)} ${s.translated}/${s.total} (${s.coveragePercent.toFixed(2)}%)` +
        (s.missed > 0 ? ` [${s.missed} missed]` : ''),
    );
  }

  if (report.missed === 0) {
    console.log('No untranslated entries found.');
    return;
  }

  console.log('');
  console.log('Missed entries and data/custom-overrides.json suggestions:');
  for (const bucket of ['names', 'mods', 'descriptions'] as const) {
    const misses = report.missesByMode[bucket];
    if (misses.length === 0) continue;
    console.log(`  [${bucket}]`);
    for (const miss of misses) {
      const placeholderHint =
        miss.targetBucket === 'templates'
          ? ` (placeholders: ${buildTemplatePlaceholderHint(miss.values)})`
          : '';
      console.log(
        `    - ${miss.raw} -> ${miss.targetBucket}["${miss.overrideKey}"]${placeholderHint}`,
      );
      if (probed && miss.probeMatches && miss.probeMatches.length > 0) {
        const preview = miss.probeMatches
          .map((m) => `${m.en} => ${m.kr}${m.exact ? ' [exact]' : ''}`)
          .join(' | ');
        console.log(`      poe2db probe: ${preview}`);
      }
    }
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const report = await runCoverageAudit({
    inputPath: opts.inputPath,
    dictDir: opts.dictDir,
    probe: opts.probe,
  });

  printReport(report, opts.probe);

  if (opts.writeReportPath) {
    writeAtomicJson(opts.writeReportPath, report);
    console.log(`Report written: ${opts.writeReportPath}`);
  }

  if (opts.minCoverage !== null && report.coveragePercent < opts.minCoverage) {
    console.error(
      `Coverage ${report.coveragePercent.toFixed(2)}% is below --min-coverage ${opts.minCoverage}%`,
    );
    process.exit(1);
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isEntrypoint) {
  main().catch((err) => {
    console.error('audit-coverage failed:', err);
    process.exit(1);
  });
}
