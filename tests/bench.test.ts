import { describe, expect, it } from 'vitest';
import { Poe2Translator, type ChunkLoader } from '../src/core/translator';
import type { DescriptionsDict, ModsDict, NamesDict } from '../src/core/types';

function alphaTag(index: number): string {
  let n = index;
  let out = '';
  for (let i = 0; i < 4; i++) {
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}

function buildLargeSyntheticDicts(): {
  names: NamesDict;
  mods: ModsDict;
  descriptions: DescriptionsDict;
} {
  const namesExact: Record<string, string> = {
    'sapphire ring': '사파이어 반지',
    'raging spirits': '격노의 유령',
    'mastered darkness': '숙달된 어둠',
    'primate idol': '영장류 우상',
    'clan relics': '부족 유물',
  };

  for (let i = 0; i < 10_000; i++) {
    namesExact[`synthetic passive node ${alphaTag(i)}`] = `합성 패시브 노드 ${i}`;
  }

  const modTemplates: Record<string, string> = {
    '+#% to cold resistance': '냉기 저항 +{0}%',
    '+#% to fire resistance': '화염 저항 +{0}%',
    '+#% to lightning resistance': '번개 저항 +{0}%',
    '+# to maximum life': '최대 생명력 +{0}',
    '+# to intelligence': '지능 +{0}',
    'minions have #% increased maximum life': '소환수의 최대 생명력 {0}% 증가',
    '+# charm slot': '호신부 슬롯 +{0}',
    '#% increased charm charges gained': '호신부 충전 획득 {0}% 증가',
    '#% increased chance to shock': '감전 확률 {0}% 증가',
    'adds # to # fire damage': '화염 피해 {0}~{1} 추가',
  };

  for (let i = 0; i < 10_000; i++) {
    modTemplates[`#% increased synthetic stat ${alphaTag(i)}`] = `합성 능력치 ${i} {0}% 증가`;
  }

  const modExactLines: Record<string, string> = {
    'demonflame has no maximum': '악마의 화염에 최대치 없음',
  };
  for (let i = 0; i < 500; i++) {
    modExactLines[`static keystone effect number ${i}`] = `고정 키스톤 효과 ${i}`;
  }

  const descExact: Record<string, string> = {
    'summons flaming skulls that rush at nearby enemies and attack them rapidly.':
      '주변 적에게 돌진하여 빠르게 공격하는 불타는 해골을 소환합니다.',
  };

  return {
    names: {
      exact: namesExact,
      terms: {
        cold: '냉기',
        ring: '반지',
        'raging spirits': '격노의 유령',
      },
    },
    mods: {
      exactLines: modExactLines,
      templates: modTemplates,
      prefixes: {
        'helmet:': '투구:',
        'sceptre:': '셉터:',
        'bonded:': '결속:',
      },
    },
    descriptions: {
      exact: descExact,
      templates: {},
    },
  };
}

const SAMPLE_15_LINE_TOOLTIP: readonly string[] = [
  'Sapphire Ring',
  'Ring: Item Level 100',
  'Quality (Cold Modifiers): +20%',
  'Requires: Level (0-84), (0-147) Int',
  'Minion, Persistent, Fire, Duration, Undead',
  '+26% to Cold Resistance',
  '+31% to Fire Resistance',
  '+68 to maximum Life',
  '+24 to Intelligence',
  'Helmet: Minions have 15% increased maximum Life',
  '+1 Charm Slot / 30% increased Charm Charges gained',
  '15% reduced chance to Shock',
  'Adds (10-15) to (25-30) Fire Damage',
  '35% increased Cold Damage',
  '[Press Alt to inspect]',
];

describe('Poe2Translator performance benchmark (10k names + 10k mods)', () => {
  it('translates 15-line tooltips well under 2ms (cold & warm) and bounds LRU cache <= 512', async () => {
    const dicts = buildLargeSyntheticDicts();
    const loader: ChunkLoader = {
      loadNames: async () => dicts.names,
      loadMods: async () => dicts.mods,
      loadDescriptions: async () => dicts.descriptions,
    };

    const translator = new Poe2Translator(loader, { maxCacheSize: 512 });
    await Promise.all([translator.ensureChunk('names'), translator.ensureChunk('mods')]);

    // Sanity check: every single line in the 15-line tooltip actually translates
    const firstColdStart = performance.now();
    const translatedLines = SAMPLE_15_LINE_TOOLTIP.map((line) =>
      translator.translateSync(line, 'auto'),
    );
    const firstColdMs = performance.now() - firstColdStart;
    for (let i = 0; i < translatedLines.length; i++) {
      expect(translatedLines[i]).not.toBeNull();
    }

    // Measure average COLD 15-line tooltip translation across 50 cache-cleared runs
    const coldRuns = 50;
    let coldTotalMs = 0;
    for (let run = 0; run < coldRuns; run++) {
      translator.resetCache();
      const t0 = performance.now();
      for (let i = 0; i < SAMPLE_15_LINE_TOOLTIP.length; i++) {
        translator.translateSync(SAMPLE_15_LINE_TOOLTIP[i]!, 'auto');
      }
      coldTotalMs += performance.now() - t0;
    }
    const avgColdTooltipMs = coldTotalMs / coldRuns;

    // Measure average WARM 15-line tooltip translation across 500 cached runs
    const warmRuns = 500;
    const warmStart = performance.now();
    for (let run = 0; run < warmRuns; run++) {
      for (let i = 0; i < SAMPLE_15_LINE_TOOLTIP.length; i++) {
        translator.translateSync(SAMPLE_15_LINE_TOOLTIP[i]!, 'auto');
      }
    }
    const avgWarmTooltipMs = (performance.now() - warmStart) / warmRuns;

    // Measure 100 passive hovers (each hover = name + 2 mod lines = 300 lookups)
    const passiveHovers: Array<[string, string, string]> = [];
    for (let i = 0; i < 100; i++) {
      const tag = alphaTag(i * 50);
      passiveHovers.push([
        `Synthetic Passive Node ${tag}`,
        `${10 + (i % 40)}% increased Synthetic Stat ${tag}`,
        `+${5 + (i % 25)}% to Cold Resistance`,
      ]);
    }

    translator.resetCache();
    let hoverColdHits = 0;
    const hoverColdStart = performance.now();
    for (let i = 0; i < passiveHovers.length; i++) {
      const [name, mod1, mod2] = passiveHovers[i]!;
      if (translator.translateSync(name, 'name') !== null) hoverColdHits++;
      if (translator.translateSync(mod1, 'mod') !== null) hoverColdHits++;
      if (translator.translateSync(mod2, 'mod') !== null) hoverColdHits++;
    }
    const hover100ColdMs = performance.now() - hoverColdStart;
    expect(hoverColdHits).toBe(300);

    let hoverWarmHits = 0;
    const hoverWarmStart = performance.now();
    for (let i = 0; i < passiveHovers.length; i++) {
      const [name, mod1, mod2] = passiveHovers[i]!;
      if (translator.translateSync(name, 'name') !== null) hoverWarmHits++;
      if (translator.translateSync(mod1, 'mod') !== null) hoverWarmHits++;
      if (translator.translateSync(mod2, 'mod') !== null) hoverWarmHits++;
    }
    const hover100WarmMs = performance.now() - hoverWarmStart;
    expect(hoverWarmHits).toBe(300);

    // Stress LRU bound with 2,000 distinct inputs
    for (let i = 0; i < 2000; i++) {
      translator.translateSync(`+${i}% to Cold Resistance`, 'mod');
    }
    const finalStats = translator.getStats();

    console.info(
      [
        '[Bench] 10k names + 10k mods synthetic suite:',
        `  15-line tooltip (1st cold): ${firstColdMs.toFixed(4)} ms`,
        `  15-line tooltip (avg cold, n=${coldRuns}): ${avgColdTooltipMs.toFixed(4)} ms`,
        `  15-line tooltip (avg warm, n=${warmRuns}): ${avgWarmTooltipMs.toFixed(4)} ms`,
        `  100 passive hovers / 300 lines (cold): ${hover100ColdMs.toFixed(4)} ms`,
        `  100 passive hovers / 300 lines (warm): ${hover100WarmMs.toFixed(4)} ms`,
        `  Bounded LRU cacheSize after 2,000 unique lines: ${finalStats.cacheSize} / 512`,
      ].join('\n'),
    );

    expect(avgColdTooltipMs).toBeLessThan(2);
    expect(avgWarmTooltipMs).toBeLessThan(2);
    expect(finalStats.cacheSize).toBeLessThanOrEqual(512);
    expect(finalStats.cacheSize).toBe(512);
  });
});
