import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { hasKorean } from '../src/core/skeleton';
import { Poe2Translator, type ChunkLoader } from '../src/core/translator';
import type { DescriptionsDict, DictManifest, ModsDict, NamesDict } from '../src/core/types';

const DICT_DIR = path.resolve('public/dict');

function loadJsonFromDisk<T>(filename: string): T {
  return JSON.parse(fs.readFileSync(path.join(DICT_DIR, filename), 'utf8')) as T;
}

function createRealDiskLoader(): ChunkLoader {
  return {
    loadNames: async () => loadJsonFromDisk<NamesDict>('names.json'),
    loadMods: async () => loadJsonFromDisk<ModsDict>('mods.json'),
    loadDescriptions: async () => loadJsonFromDisk<DescriptionsDict>('descriptions.json'),
  };
}

describe('Real poe2db.tw/kr/ dictionary end-to-end integration', () => {
  let translator: Poe2Translator;
  let manifest: DictManifest;

  beforeAll(async () => {
    manifest = loadJsonFromDisk<DictManifest>('manifest.json');
    translator = new Poe2Translator(createRealDiskLoader(), { maxCacheSize: 512 });
    await Promise.all([
      translator.ensureChunk('names'),
      translator.ensureChunk('mods'),
      translator.ensureChunk('descriptions'),
    ]);
  });

  it('loads a populated dictionary manifest from public/dict', () => {
    expect(manifest.counts.names).toBeGreaterThan(5000);
    expect(manifest.counts.templates).toBeGreaterThan(1000);
    expect(manifest.counts.descriptions).toBeGreaterThan(500);
    expect(translator.getStats().loadedChunks).toEqual(['names', 'mods', 'descriptions']);
  });

  it('translates captured Maxroll Gem tooltip lines', () => {
    const cases: Array<{
      input: string;
      mode: 'name' | 'mod' | 'description';
      expectedSubstrings: string[];
    }> = [
      { input: 'Raging Spirits', mode: 'name', expectedSubstrings: ['격노의 유령'] },
      { input: 'Minion', mode: 'name', expectedSubstrings: ['소환수'] },
      { input: 'Persistent', mode: 'name', expectedSubstrings: ['유지형'] },
      { input: 'Fire', mode: 'name', expectedSubstrings: ['화염'] },
      { input: 'Duration', mode: 'name', expectedSubstrings: ['지속시간'] },
      { input: 'Undead', mode: 'name', expectedSubstrings: ['언데드'] },
      { input: 'Level: (1-19)', mode: 'mod', expectedSubstrings: ['레벨', '(1-19)'] },
      { input: 'Reservation: 30 Spirit', mode: 'mod', expectedSubstrings: ['점유', '정신력', '30'] },
      {
        input: 'Requires: Level (0-84), (0-147) Int',
        mode: 'mod',
        expectedSubstrings: ['요구', '레벨', '(0-84)', '(0-147)', '지능'],
      },
      {
        input: 'Witch Spirit Skill',
        mode: 'mod',
        expectedSubstrings: ['위치', '정신력', '스킬'],
      },
      {
        input:
          'While active, Fire Spells you use yourself will also summon Raging Spirits, which are short-lived flaming skulls that rush at nearby enemies and rapidly attack them, ignoring commands. Enemies will not directly engage these Minions, and can pass through them.',
        mode: 'description',
        expectedSubstrings: ['화염 주문', '격노의 유령'],
      },
    ];

    for (const c of cases) {
      const out = translator.translateSync(c.input, c.mode);
      expect(out, `Expected translation for "${c.input}"`).not.toBeNull();
      expect(hasKorean(out!), `Expected Korean output for "${c.input}", got "${out}"`).toBe(true);
      for (const sub of c.expectedSubstrings) {
        expect(out, `Expected "${c.input}" -> "${out}" to contain "${sub}"`).toContain(sub);
      }
    }
  });

  it('translates captured Maxroll Passive tooltip lines', () => {
    const name = translator.translateSync('Mastered Darkness', 'name');
    const mod = translator.translateSync('Demonflame has no maximum', 'mod');
    const hint = translator.translateSync('[Press Alt to inspect]', 'mod');

    expect(name).toBe('통달한 어둠');
    expect(mod).toBe('악마불꽃에 최대치 없음');
    expect(hint).toBe('[Alt 키를 눌러 자세히 보기]');
  });

  it('translates captured Maxroll Rare item tooltip lines', () => {
    const lines: Array<{ input: string; mode: 'name' | 'mod'; expectedNumbers?: string[] }> = [
      { input: 'Sapphire Ring', mode: 'name' },
      { input: 'Ring: Item Level 100', mode: 'mod', expectedNumbers: ['100'] },
      { input: 'Quality (Cold Modifiers): +20%', mode: 'mod', expectedNumbers: ['+20%'] },
      { input: 'Requires Level 52', mode: 'mod', expectedNumbers: ['52'] },
      { input: '+26% to Cold Resistance', mode: 'mod', expectedNumbers: ['26%'] },
      { input: '+75 to maximum Life', mode: 'mod', expectedNumbers: ['75'] },
      { input: 'Minions deal 22% increased Damage', mode: 'mod', expectedNumbers: ['22%'] },
    ];

    for (const line of lines) {
      const out = translator.translateSync(line.input, line.mode);
      expect(out, `Expected translation for "${line.input}"`).not.toBeNull();
      expect(hasKorean(out!), `Expected Korean output for "${line.input}", got "${out}"`).toBe(true);
      for (const num of line.expectedNumbers ?? []) {
        expect(out).toContain(num);
      }
    }
  });

  it('translates captured Maxroll Augment item tooltip lines', () => {
    const lines: Array<{ input: string; mode: 'name' | 'mod'; expectedSubstrings?: string[] }> = [
      { input: 'Primate Idol', mode: 'name', expectedSubstrings: ['영장류 우상'] },
      { input: 'Stack Size: 10', mode: 'mod', expectedSubstrings: ['10'] },
      { input: 'Requires Level 35', mode: 'mod', expectedSubstrings: ['35'] },
      {
        input: 'Helmet: Minions have 15% increased maximum Life',
        mode: 'mod',
        expectedSubstrings: ['투구:', '15%'],
      },
      {
        input: 'Sceptre: Allies in your Presence deal 40% increased Damage',
        mode: 'mod',
        expectedSubstrings: ['셉터:', '40%'],
      },
      {
        input: 'Bonded: Minions have 15% increased maximum Life',
        mode: 'mod',
        expectedSubstrings: ['결속:', '15%'],
      },
      {
        input: 'Shields: Hits against you have 50% reduced Critical Damage Bonus',
        mode: 'mod',
        expectedSubstrings: ['방패:', '50%', '감소'],
      },
      {
        input:
          'Place into an empty Augment Socket in a Weapon, a Body Armour or a Shield to apply its effect to that item. Once socketed it cannot be retrieved but can be replaced by other Augment items.',
        mode: 'mod',
        expectedSubstrings: ['무기', '갑옷', '방패', '증강물 홈'],
      },
      {
        input:
          'Place into an empty Augment Socket in a Helmet or Sceptre to apply its effect to that item. Once socketed it cannot be retrieved but can be replaced by other Augment items.',
        mode: 'mod',
        expectedSubstrings: ['투구', '셉터', '증강물 홈'],
      },
      { input: 'Bonded', mode: 'name', expectedSubstrings: ['결속'] },
    ];

    for (const line of lines) {
      const out = translator.translateSync(line.input, line.mode);
      expect(out, `Expected translation for "${line.input}"`).not.toBeNull();
      expect(hasKorean(out!), `Expected Korean output for "${line.input}", got "${out}"`).toBe(true);
      for (const sub of line.expectedSubstrings ?? []) {
        expect(out).toContain(sub);
      }
    }
  });

  it('translates captured Maxroll Planner quest and stat items', () => {
    const lines: Array<{ input: string; expectedNumbers: string[] }> = [
      {
        input: '+1 Charm Slot / 30% increased Charm Charges gained',
        expectedNumbers: ['1', '30%', '/'],
      },
      { input: '25% increased Mana Regeneration Rate', expectedNumbers: ['25%'] },
      { input: '30% increased Life Recovery from Flasks', expectedNumbers: ['30%'] },
      { input: '+5 to Dexterity', expectedNumbers: ['5'] },
      { input: '+5 to Intelligence', expectedNumbers: ['5'] },
      { input: '+5 to Strength', expectedNumbers: ['5'] },
    ];

    for (const line of lines) {
      const out = translator.translateSync(line.input, 'mod');
      expect(out, `Expected translation for "${line.input}"`).not.toBeNull();
      expect(hasKorean(out!), `Expected Korean output for "${line.input}", got "${out}"`).toBe(true);
      for (const num of line.expectedNumbers) {
        expect(out).toContain(num);
      }
    }
  });

  it('translates class spirit skill with trailing level and standalone prefix labels', () => {
    expect(translator.translateSync('Witch Spirit Skill Level 4', 'mod')).toBe(
      '위치 정신력 스킬 레벨 4',
    );
    expect(translator.translateSync('Primal Skill', 'mod')).toBe('원시 스킬');
    expect(translator.translateSync('Occult Skill', 'mod')).toBe('오컬트 스킬');
    expect(translator.translateSync('Sword Skill', 'mod')).toBe('검 스킬');
    expect(translator.translateSync('Mace Skill', 'mod')).toBe('철퇴 스킬');
    expect(translator.translateSync('Bow Skill', 'mod')).toBe('활 스킬');
    expect(translator.translateSync('Dagger & Trap Skill', 'mod')).toBe('단검 및 덫 스킬');
    expect(translator.translateSync('Shadow Spirit Skill', 'mod')).toBe('쉐도우 정신력 스킬');
    expect(translator.translateSync('Duelist Spirit Skill', 'mod')).toBe('듀얼리스트 정신력 스킬');
    expect(translator.translateSync('Bonded:', 'mod')).toBe('결속:');
    expect(translator.translateSync("Buried Blade's", 'name')).toBe('매장된 칼날의');
    expect(translator.translateSync('Iron Runes', 'name')).toBe('철 룬');
  });

  it('translates skill gem, support gem, and Genesis Tree details from synced dictionary', () => {
    const cases: Array<{
      input: string;
      mode: 'name' | 'mod' | 'description';
      expectedSubstrings: string[];
    }> = [
      // Skill gem hover stats (Raging Spirits)
      {
        input: 'Minions from this skill convert 70% of Physical Damage to Fire Damage',
        mode: 'mod',
        expectedSubstrings: ['70%', '화염'],
      },
      {
        input: 'Limit 10 Summoned Raging Spirits',
        mode: 'mod',
        expectedSubstrings: ['격노의 유령', '10'],
      },
      {
        input: 'Fire Area Spells summon a Spirit per 1.5 metres of radius',
        mode: 'mod',
        expectedSubstrings: ['화염', '1.5'],
      },
      {
        input: 'Projectiles from Fire Spells summon a Spirit on hit',
        mode: 'mod',
        expectedSubstrings: ['투사체', '유령'],
      },
      {
        input: 'Maximum 2 Spirits summoned per Spell cast',
        mode: 'mod',
        expectedSubstrings: ['2', '소환'],
      },
      {
        input: 'Spirit duration is 5 seconds',
        mode: 'mod',
        expectedSubstrings: ['5'],
      },
      {
        input: 'Additional Effects From Quality:',
        mode: 'mod',
        expectedSubstrings: ['퀄리티'],
      },
      {
        input: 'Skills can be managed in the Skills Panel.',
        mode: 'description',
        expectedSubstrings: ['스킬 창'],
      },
      // Support gem hover stats (Rapid Casting II)
      {
        input: 'Support Requirements: 5 Int',
        mode: 'mod',
        expectedSubstrings: ['보조 요구 사항', '지능', '5'],
      },
      {
        input: 'Supported Skills have 20% increased Cast Speed',
        mode: 'mod',
        expectedSubstrings: ['시전 속도', '20%'],
      },
      {
        input:
          "Place into a Skill's Support Gem socket in the Skills Panel to apply its effects to that Skill. You cannot have multiple copies of the same Support Gem socketed at the same time.",
        mode: 'description',
        expectedSubstrings: ['보조 젬'],
      },
      { input: '60 to 79', mode: 'mod', expectedSubstrings: ['60~79'] },
      // Genesis Tree nodes & stats
      { input: 'Twisted Pursuit', mode: 'name', expectedSubstrings: ['뒤틀린 추구'] },
      { input: 'Beyond the Body', mode: 'name', expectedSubstrings: ['육신 너머'] },
      {
        input: 'Birthed Items have 5% chance to be Stalking Belts',
        mode: 'mod',
        expectedSubstrings: ['5%', '허리띠'],
      },
      {
        input: '10% Surpassing chance to Birth an additional Item',
        mode: 'mod',
        expectedSubstrings: ['10%', '산출'],
      },
      {
        input:
          'Modifiers on Birthed Items roll their values an additional 2 times, keeping the highest value',
        mode: 'mod',
        expectedSubstrings: ['2'],
      },
      // Multi-slot prefixes, Stat Priority notes, magic flasks/charms, wrapped mods, utility/enchant/requirements
      {
        input: 'Wand or Staff: Gain 16% of Damage as Extra Cold Damage',
        mode: 'mod',
        expectedSubstrings: ['마법봉 또는 지팡이:', '16%', '냉기'],
      },
      {
        input: '1. Pseudo +#% total Resistance',
        mode: 'mod',
        expectedSubstrings: ['1. ', '[유사]', '총 저항', '+#%'],
      },
      {
        input: '1. Adds # to # Lightning Damage (local)',
        mode: 'mod',
        expectedSubstrings: ['1. ', '번개 피해', '(지역)'],
      },
      {
        input: 'Catalysed Ultimate Life Flask of the Sylvan',
        mode: 'name',
        expectedSubstrings: ['촉진된', '생명력 플라스크', '시골숲'],
      },
      {
        input: "Experimenter's Staunching Charm of the Chemist",
        mode: 'name',
        expectedSubstrings: ['실험자의', '호신부', '화학자'],
      },
      {
        input: 'Spectre: Vaal Guard',
        mode: 'name',
        expectedSubstrings: ['망령:', '바알 수호병'],
      },
      {
        input: 'Amphora Trap',
        mode: 'name',
        expectedSubstrings: ['항아리 덫'],
      },
      {
        input: 'Recovers 1104 Life over 1.80 seconds',
        mode: 'mod',
        expectedSubstrings: ['1.80초', '생명력', '1104'],
      },
      {
        input: 'Cost: 73 Mana, 61 Mana per second',
        mode: 'mod',
        expectedSubstrings: ['비용:', '마나 73', '초당 마나 61'],
      },
      {
        input: 'Cooldown Time: 6.00s',
        mode: 'mod',
        expectedSubstrings: ['재사용 대기시간:', '6.00초'],
      },
      {
        input: 'Requires: One Hand Sword, Two Hand Sword',
        mode: 'mod',
        expectedSubstrings: ['요구 사항:', '한손 검', '양손 검'],
      },
      {
        input: 'Allocates Essence Infusion',
        mode: 'mod',
        expectedSubstrings: ['할당'],
      },
      {
        input: 'Immune to Freeze',
        mode: 'mod',
        expectedSubstrings: ['동결', '면역'],
      },
      {
        input: 'Require 2 fewer enemies to be Surrounded',
        mode: 'mod',
        expectedSubstrings: ['포위', '2'],
      },
      {
        input:
          'Regenerate Energy Shield equal to 2% of your Evasion Rating per second if you have lost a Ghost Shroud Recently',
        mode: 'mod',
        expectedSubstrings: ['유령 연막', '2%', '에너지 보호막'],
      },
      {
        input:
          'Supported Skills deal 30% more Attack Damage to enemies within 1 metre of you, scaling down to no bonus at 3.5 metres or further',
        mode: 'mod',
        expectedSubstrings: ['30%', '1미터', '3.5미터'],
      },
      {
        input:
          'Place into an empty Augment Socket in a pair of Boots to apply its effect to that item. Once socketed it cannot be retrieved but can be replaced by other Augment items.',
        mode: 'mod',
        expectedSubstrings: ['장화', '증강물 홈'],
      },
      {
        input:
          'Right click to drink. Can only hold charges while in belt. Refill at Wells or by killing monsters.',
        mode: 'description',
        expectedSubstrings: ['우클릭', '허리띠'],
      },
      {
        input:
          'Place into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.',
        mode: 'description',
        expectedSubstrings: ['주얼 슬롯'],
      },
    ];

    for (const c of cases) {
      const out = translator.translateSync(c.input, c.mode);
      expect(out, `Expected translation for "${c.input}"`).not.toBeNull();
      expect(hasKorean(out!) || c.input === '60 to 79').toBe(true);
      for (const sub of c.expectedSubstrings) {
        expect(out, `Expected "${c.input}" -> "${out}" to contain "${sub}"`).toContain(sub);
      }
    }
  });

  it('keeps real-dictionary tooltip translation latency under 5ms cold and 1ms warm', () => {
    const tooltipLines: readonly string[] = [
      'Sapphire Ring',
      'Ring: Item Level 100',
      'Quality (Cold Modifiers): +20%',
      'Requires Level 52',
      '+26% to Cold Resistance',
      '+75 to maximum Life',
      'Minions deal 22% increased Damage',
      'Helmet: Minions have 15% increased maximum Life',
      'Sceptre: Allies in your Presence deal 40% increased Damage',
      '+1 Charm Slot / 30% increased Charm Charges gained',
      '25% increased Mana Regeneration Rate',
      '30% increased Life Recovery from Flasks',
      'Level: (1-19)',
      'Reservation: 30 Spirit',
      'Requires: Level (0-84), (0-147) Int',
      '[Press Alt to inspect]',
    ];

    // Warm up JIT once before measuring cold vs warm cache runs
    translator.resetCache();
    for (const line of tooltipLines) {
      translator.translateSync(line, 'auto');
    }

    const coldRuns = 50;
    let coldTotalMs = 0;
    for (let run = 0; run < coldRuns; run++) {
      translator.resetCache();
      const t0 = performance.now();
      for (let i = 0; i < tooltipLines.length; i++) {
        translator.translateSync(tooltipLines[i]!, 'auto');
      }
      coldTotalMs += performance.now() - t0;
    }
    const avgColdMs = coldTotalMs / coldRuns;

    const warmRuns = 500;
    const warmStart = performance.now();
    for (let run = 0; run < warmRuns; run++) {
      for (let i = 0; i < tooltipLines.length; i++) {
        translator.translateSync(tooltipLines[i]!, 'auto');
      }
    }
    const avgWarmMs = (performance.now() - warmStart) / warmRuns;

    console.info(
      `[real-dict] 16-line tooltip latency: cold=${avgColdMs.toFixed(4)}ms, warm=${avgWarmMs.toFixed(4)}ms`,
    );

    expect(avgColdMs).toBeLessThan(5);
    expect(avgWarmMs).toBeLessThan(1);
  });
});
