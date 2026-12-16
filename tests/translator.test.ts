import { describe, expect, it, vi } from 'vitest';
import { LruCache } from '../src/core/lru';
import {
  NUM_TOKEN_RE,
  applyTemplate,
  extractSkeleton,
  hasKorean,
  isTranslatableCandidate,
  normalizeText,
} from '../src/core/skeleton';
import {
  applyFallbackRules,
  createTermLookup,
  getFallbackRuleCount,
} from '../src/core/fallback-rules';
import { Poe2Translator, type ChunkLoader } from '../src/core/translator';
import type { DescriptionsDict, ModsDict, NamesDict } from '../src/core/types';

function createFixtureDicts(): {
  names: NamesDict;
  mods: ModsDict;
  descriptions: DescriptionsDict;
} {
  return {
    names: {
      exact: {
        'raging spirits': '격노의 유령',
        'mastered darkness': '숙달된 어둠',
        'sapphire ring': '사파이어 반지',
        'primate idol': '영장류 우상',
        'clan relics': '부족 유물',
        'cold resistance': '냉기 저항',
        'ultimate life flask': '궁극의 생명력 플라스크',
        guard: '가호',
      },
      terms: {
        'raging spirits': '격노의 유령',
        'cold': '냉기',
        'ring': '반지',
        catalysed: '촉진된',
        'of the sylvan': '- 시골숲',
        vaal: '바알',
      },
    },
    mods: {
      exactLines: {
        'demonflame has no maximum': '악마의 화염에 최대치 없음',
      },
      templates: {
        '+#% to cold resistance': '냉기 저항 +{0}%',
        'minions have #% increased maximum life': '소환수의 최대 생명력 {0}% 증가',
        '+# charm slot': '호신부 슬롯 +{0}',
        '#% increased charm charges gained': '호신부 충전 획득 {0}% 증가',
        '#% increased chance to shock': '감전 확률 {0}% 증가',
        '#% more attack speed': '공격 속도 {0}% 증폭',
        'adds # to # fire damage': '화염 피해 {0}~{1} 추가',
      },
      prefixes: {
        'helmet:': '투구:',
        'sceptre:': '셉터:',
        'bonded:': '결속:',
      },
    },
    descriptions: {
      exact: {
        'summons flaming skulls that rush at nearby enemies and attack them rapidly.':
          '주변 적에게 돌진하여 빠르게 공격하는 불타는 해골을 소환합니다.',
      },
      templates: {
        'casting a fire spell creates # raging spirits that last # seconds.':
          '화염 주문을 시전하면 {1}초 동안 지속되는 격노의 유령을 {0}마리 생성합니다.',
      },
    },
  };
}

function createSpyLoader(overrides?: Partial<ChunkLoader>) {
  const dicts = createFixtureDicts();
  const loadNames = vi.fn<() => Promise<NamesDict>>(
    overrides?.loadNames ?? (async () => dicts.names),
  );
  const loadMods = vi.fn<() => Promise<ModsDict>>(
    overrides?.loadMods ?? (async () => dicts.mods),
  );
  const loadDescriptions = vi.fn<() => Promise<DescriptionsDict>>(
    overrides?.loadDescriptions ?? (async () => dicts.descriptions),
  );

  return {
    loader: { loadNames, loadMods, loadDescriptions } satisfies ChunkLoader,
    loadNames,
    loadMods,
    loadDescriptions,
    dicts,
  };
}

describe('LruCache', () => {
  it('evicts least-recently-used entries and refreshes recency on get/set', () => {
    const cache = new LruCache<string, string | null>(3);
    cache.set('a', '1');
    cache.set('b', null);
    cache.set('c', '3');

    // Touch 'a' so 'b' becomes LRU
    expect(cache.get('a')).toBe('1');
    expect(cache.get('b')).toBeNull();
    // Now 'c' is LRU
    cache.set('d', '4');

    expect(cache.size).toBe(3);
    expect(cache.has('c')).toBe(false);
    expect(cache.get('c')).toBeUndefined();
    expect(cache.get('a')).toBe('1');
    expect(cache.get('b')).toBeNull();
    expect(cache.get('d')).toBe('4');
  });

  it('never exceeds maxSize under heavy insertion and validates capacity', () => {
    expect(() => new LruCache(0)).toThrow(RangeError);
    expect(() => new LruCache(-5)).toThrow(RangeError);
    expect(() => new LruCache(2.5)).toThrow(RangeError);

    const cache = new LruCache<number, number>(512);
    for (let i = 0; i < 2000; i++) {
      cache.set(i, i * 2);
      expect(cache.size).toBeLessThanOrEqual(512);
    }
    expect(cache.size).toBe(512);
    expect(cache.get(0)).toBeUndefined();
    expect(cache.get(1999)).toBe(3998);

    cache.clear();
    expect(cache.size).toBe(0);
  });
});

describe('skeleton & normalization contract', () => {
  it('normalizes line endings, unicode dashes, curly quotes, and horizontal whitespace', () => {
    const raw = '  \u201CAdds\t(10\u201315) \u2014 (25\u221230)\u201D\r\n  Hunter\u2019s  Mark  ';
    expect(normalizeText(raw)).toBe('"Adds (10-15) - (25-30)"\n Hunter\'s Mark');
  });

  it('keeps +, -, and % outside # while capturing ranges and decimals verbatim', () => {
    expect(extractSkeleton('+26% to Cold Resistance')).toEqual({
      skeleton: '+#% to cold resistance',
      values: ['26'],
    });

    expect(extractSkeleton('-15% to Fire Resistance')).toEqual({
      skeleton: '-#% to fire resistance',
      values: ['15'],
    });

    expect(extractSkeleton('Adds (10-15) to (25-30) Fire Damage')).toEqual({
      skeleton: 'adds # to # fire damage',
      values: ['(10-15)', '(25-30)'],
    });

    expect(extractSkeleton('(-10-5) to Strength')).toEqual({
      skeleton: '# to strength',
      values: ['(-10-5)'],
    });

    expect(extractSkeleton('1.25 Attacks per Second')).toEqual({
      skeleton: '# attacks per second',
      values: ['1.25'],
    });

    // Ensure NUM_TOKEN_RE remains safe even if caller mutates lastIndex
    NUM_TOKEN_RE.lastIndex = 99;
    expect(extractSkeleton('+10 to Life')).toEqual({
      skeleton: '+# to life',
      values: ['10'],
    });
  });

  it('applies positional templates, keeps missing placeholders, and tightens range whitespace', () => {
    expect(applyTemplate('화염 피해 {0}~{1} 추가', ['(10-15)', '(25-30)'])).toBe(
      '화염 피해 (10-15)~(25-30) 추가',
    );
    expect(applyTemplate('화염 피해 {0}~{1} ({2})', ['( 10 - 15 )', '30'])).toBe(
      '화염 피해 (10-15)~30 ({2})',
    );
    expect(applyTemplate('{1}초 동안 {0}마리', ['5', '4.5'])).toBe('4.5초 동안 5마리');
  });

  it('detects Korean and filters non-translatable candidates in O(1)', () => {
    expect(hasKorean('냉기 저항 +26%')).toBe(true);
    expect(hasKorean('+26% to Cold Resistance')).toBe(false);

    expect(isTranslatableCandidate('')).toBe(false);
    expect(isTranslatableCandidate('   ')).toBe(false);
    expect(isTranslatableCandidate('+26%')).toBe(false);
    expect(isTranslatableCandidate('(10-20)')).toBe(false);
    expect(isTranslatableCandidate('S+')).toBe(false);
    expect(isTranslatableCandidate('10k')).toBe(false);
    expect(isTranslatableCandidate('1.5s')).toBe(false);
    expect(isTranslatableCandidate('https://maxroll.gg/poe2/build-guides')).toBe(false);
    expect(isTranslatableCandidate('냉기 저항 +26%')).toBe(false);

    expect(isTranslatableCandidate('ES')).toBe(true);
    expect(isTranslatableCandidate('Raging Spirits')).toBe(true);
    expect(isTranslatableCandidate('+26% to Cold Resistance')).toBe(true);
  });
});

describe('fallback-rules', () => {
  it('lazily compiles bounded high-value rules and translates Maxroll tooltip formats', () => {
    const count = getFallbackRuleCount();
    expect(count).toBeGreaterThanOrEqual(45);
    expect(count).toBeLessThanOrEqual(80);

    const lookup = createTermLookup(createFixtureDicts().names);

    expect(applyFallbackRules('Level: 20 (Max)', lookup)).toBe('레벨: 20 (최대)');
    expect(applyFallbackRules('Reservation: 30 Spirit', lookup)).toBe('점유: 정신력 30');
    expect(applyFallbackRules('Requires: Level (0-84), (0-147) Int', lookup)).toBe(
      '요구 사항: 레벨 (0-84), 지능 (0-147)',
    );
    expect(applyFallbackRules('Requires Level 52', lookup)).toBe('요구 레벨 52');
    expect(applyFallbackRules('Stack Size: 10/20', lookup)).toBe('중첩 크기: 10/20');
    expect(applyFallbackRules('Ring: Item Level 100', lookup)).toBe('반지: 아이템 레벨 100');
    expect(applyFallbackRules('Quality (Cold Modifiers): +20%', lookup)).toBe(
      '퀄리티 (냉기 속성 부여): +20%',
    );
    expect(applyFallbackRules('Quality: +20%', lookup)).toBe('퀄리티: +20%');
    expect(applyFallbackRules('Use from level 1 to 15', lookup)).toBe('권장 레벨 1~15');
    expect(applyFallbackRules('[Press Alt to inspect]', lookup)).toBe(
      '[Alt 키를 눌러 자세히 보기]',
    );
    expect(applyFallbackRules('Raging Spirits Skill Level 20', lookup)).toBe(
      '격노의 유령 스킬 레벨 20',
    );
    expect(applyFallbackRules('Witch Spirit Skill', lookup)).toBe('위치 정신력 스킬');
    expect(applyFallbackRules('Minion, Persistent, Fire, Duration, Undead', lookup)).toBe(
      '소환수, 지속, 화염, 지속시간, 언데드',
    );
  });

  it('translates unseen PoE2 mod grammar but refuses to mangle unknown stats or prose', () => {
    const lookup = createTermLookup(createFixtureDicts().names);

    expect(applyFallbackRules('35% increased Cold Damage', lookup)).toBe('냉기 피해 35% 증가');
    expect(applyFallbackRules('+26% to Cold Resistance', lookup)).toBe('냉기 저항 +26%');
    expect(applyFallbackRules('+40 to maximum Life', lookup)).toBe('최대 생명력 +40');
    expect(applyFallbackRules('+25 to Intelligence', lookup)).toBe('지능 +25');
    expect(applyFallbackRules('Adds (10-15) to (25-30) Fire Damage to Attacks', lookup)).toBe(
      '공격에 화염 피해 (10-15)~(25-30) 추가',
    );
    expect(applyFallbackRules('Minions have 15% increased maximum Life', lookup)).toBe(
      '소환수의 최대 생명력 15% 증가',
    );
    expect(
      applyFallbackRules('Allies in your Presence deal 20% increased Cold Damage', lookup),
    ).toBe('존재감 내 아군의 냉기 피해 20% 증가');
    expect(applyFallbackRules('Grants Level 18 Raging Spirits Skill', lookup)).toBe(
      '18레벨 격노의 유령 스킬 부여',
    );
    expect(applyFallbackRules('Gain 15% of Physical Damage as Extra Cold Damage', lookup)).toBe(
      '물리 피해의 15%를 추가 냉기 피해로 획득',
    );
    expect(applyFallbackRules('Regenerate 25 Life per second', lookup)).toBe(
      '초당 생명력 25 재생',
    );
    expect(applyFallbackRules('Recover 2% Life on Kill', lookup)).toBe(
      '처치 시 생명력 2% 회복',
    );
    expect(applyFallbackRules('15% chance to Shock', lookup)).toBe('감전 확률 15%');
    expect(applyFallbackRules('Pseudo +26% to Cold Resistance', lookup)).toBe(
      '[유사] 냉기 저항 +26%',
    );

    // Unknown stats and English prose MUST stay untranslated (null)
    expect(applyFallbackRules('35% increased Brand New Stat', lookup)).toBeNull();
    expect(applyFallbackRules('+10 to Completely Unknown Stat', lookup)).toBeNull();
    expect(applyFallbackRules('Requires careful positioning during boss fights', lookup)).toBeNull();
    expect(applyFallbackRules('Minion, UnknownTag, Fire', lookup)).toBeNull();
  });
});

describe('Poe2Translator', () => {
  it('translates real Maxroll PoE2 names, exact mods, prefixes, templates, polarity flips, multi-clauses, and descriptions', async () => {
    const { loader } = createSpyLoader();
    const t = new Poe2Translator(loader);

    // Exact names
    expect(await t.translate('Raging Spirits', 'name')).toBe('격노의 유령');
    expect(await t.translate('Mastered Darkness', 'name')).toBe('숙달된 어둠');
    expect(await t.translate('Sapphire Ring', 'name')).toBe('사파이어 반지');
    expect(await t.translate('Primate Idol', 'name')).toBe('영장류 우상');
    expect(await t.translate('Clan Relics', 'name')).toBe('부족 유물');

    // Magic flask/charm affix composition must work without mangling non-flask names
    expect(await t.translate('Catalysed Ultimate Life Flask of the Sylvan', 'name')).toBe(
      '촉진된 궁극의 생명력 플라스크 - 시골숲',
    );
    expect(await t.translate('Vaal Guard', 'name')).toBeNull();

    // Exact mod line
    expect(await t.translate('Demonflame has no maximum', 'mod')).toBe(
      '악마의 화염에 최대치 없음',
    );

    // Prefix split + template
    expect(await t.translate('Helmet: Minions have 15% increased maximum Life', 'mod')).toBe(
      '투구: 소환수의 최대 생명력 15% 증가',
    );

    // Skeleton template
    expect(await t.translate('+26% to Cold Resistance', 'mod')).toBe('냉기 저항 +26%');

    // Multi-clause "/" split
    expect(
      await t.translate('+1 Charm Slot / 30% increased Charm Charges gained', 'mod'),
    ).toBe('호신부 슬롯 +1 / 호신부 충전 획득 30% 증가');

    // Multi-line "\n" split
    expect(
      await t.translate('+26% to Cold Resistance\nDemonflame has no maximum', 'mod'),
    ).toBe('냉기 저항 +26%\n악마의 화염에 최대치 없음');

    // Polarity / sign resilience
    expect(await t.translate('15% reduced chance to Shock', 'mod')).toBe('감전 확률 15% 감소');
    expect(await t.translate('20% less Attack Speed', 'mod')).toBe('공격 속도 20% 감폭');
    expect(await t.translate('-12% to Cold Resistance', 'mod')).toBe('냉기 저항 -12%');

    // Fallback rules through translator
    expect(await t.translate('Requires: Level (0-84), (0-147) Int', 'mod')).toBe(
      '요구 사항: 레벨 (0-84), 지능 (0-147)',
    );
    expect(await t.translate('Quality (Cold Modifiers): +20%', 'mod')).toBe(
      '퀄리티 (냉기 속성 부여): +20%',
    );
    expect(await t.translate('35% increased Cold Damage', 'mod')).toBe('냉기 피해 35% 증가');
    expect(await t.translate('35% increased Brand New Stat', 'mod')).toBeNull();

    // Object.prototype keys must never resolve to inherited functions or crash
    for (const protoKey of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
      expect(await t.translate(protoKey, 'name')).toBeNull();
      expect(await t.translate(protoKey, 'mod')).toBeNull();
      expect(await t.translate(`+10 to ${protoKey}`, 'mod')).toBeNull();
      expect(await t.translate(`${protoKey}: +10 to Strength`, 'mod')).toBeNull();
    }

    // Descriptions (exact & template)
    expect(
      await t.translate(
        'Summons flaming skulls that rush at nearby enemies and attack them rapidly.',
        'description',
      ),
    ).toBe('주변 적에게 돌진하여 빠르게 공격하는 불타는 해골을 소환합니다.');
    expect(
      await t.translate(
        'Casting a Fire Spell creates 5 Raging Spirits that last 4.5 seconds.',
        'description',
      ),
    ).toBe('화염 주문을 시전하면 4.5초 동안 지속되는 격노의 유령을 5마리 생성합니다.');
  });

  it('enforces strict lazy chunk loading per mode and deduplicates concurrent loads', async () => {
    // 1. Name mode NEVER loads mods or descriptions
    {
      const { loader, loadNames, loadMods, loadDescriptions } = createSpyLoader();
      const t = new Poe2Translator(loader);

      expect(await t.translate('Raging Spirits', 'name')).toBe('격노의 유령');
      expect(await t.translate('Unknown Item Name', 'name')).toBeNull();
      expect(loadNames).toHaveBeenCalledTimes(1);
      expect(loadMods).not.toHaveBeenCalled();
      expect(loadDescriptions).not.toHaveBeenCalled();
      expect(t.getStats().loadedChunks).toEqual(['names']);
    }

    // 2. Mod mode loads names + mods, NEVER descriptions
    {
      const { loader, loadNames, loadMods, loadDescriptions } = createSpyLoader();
      const t = new Poe2Translator(loader);

      expect(await t.translate('+26% to Cold Resistance', 'mod')).toBe('냉기 저항 +26%');
      expect(loadNames).toHaveBeenCalledTimes(1);
      expect(loadMods).toHaveBeenCalledTimes(1);
      expect(loadDescriptions).not.toHaveBeenCalled();
      expect(t.getStats().loadedChunks).toEqual(['names', 'mods']);
    }

    // 3. Auto mode starts with names, only loads mods for mod-like text, only loads descriptions for >=45 char misses
    {
      const { loader, loadNames, loadMods, loadDescriptions } = createSpyLoader();
      const t = new Poe2Translator(loader);

      expect(await t.translate('Sapphire Ring', 'auto')).toBe('사파이어 반지');
      expect(loadNames).toHaveBeenCalledTimes(1);
      expect(loadMods).not.toHaveBeenCalled();
      expect(loadDescriptions).not.toHaveBeenCalled();

      // Long mod resolved by mods chunk -> still does NOT load descriptions!
      expect(
        await t.translate('Helmet: Minions have 15% increased maximum Life', 'auto'),
      ).toBe('투구: 소환수의 최대 생명력 15% 증가');
      expect(loadMods).toHaveBeenCalledTimes(1);
      expect(loadDescriptions).not.toHaveBeenCalled();

      // >= 45 char description not in names/mods -> loads descriptions
      expect(
        await t.translate(
          'Summons flaming skulls that rush at nearby enemies and attack them rapidly.',
          'auto',
        ),
      ).toBe('주변 적에게 돌진하여 빠르게 공격하는 불타는 해골을 소환합니다.');
      expect(loadDescriptions).toHaveBeenCalledTimes(1);
    }

    // 4. Concurrent ensureChunk calls deduplicate to 1 loader invocation
    {
      let resolveNames!: (d: NamesDict) => void;
      const pending = new Promise<NamesDict>((res) => {
        resolveNames = res;
      });
      const { loader, loadNames, dicts } = createSpyLoader({
        loadNames: () => pending,
      });
      const t = new Poe2Translator(loader);

      const p1 = t.ensureChunk('names');
      const p2 = t.ensureChunk('names');
      const p3 = t.translate('Raging Spirits', 'name');
      expect(loadNames).toHaveBeenCalledTimes(1);

      resolveNames(dicts.names);
      const [, , translated] = await Promise.all([p1, p2, p3]);
      expect(translated).toBe('격노의 유령');
      expect(loadNames).toHaveBeenCalledTimes(1);
    }
  });

  it('bounds LRU cache size, supports hot reloadChunks, and recovers from failed loads', async () => {
    let shouldFail = true;
    let version = 1;
    const { loader, loadNames, dicts } = createSpyLoader({
      loadNames: async () => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error('transient network failure');
        }
        return {
          ...dicts.names,
          exact: {
            ...dicts.names.exact,
            'raging spirits': version === 1 ? '격노의 유령' : '격노의 유령 v2',
          },
        };
      },
    });

    const t = new Poe2Translator(loader, { maxCacheSize: 16 });

    // Failure clears in-flight promise so retry works
    await expect(t.translate('Raging Spirits', 'name')).rejects.toThrow('transient');
    expect(await t.translate('Raging Spirits', 'name')).toBe('격노의 유령');
    expect(loadNames).toHaveBeenCalledTimes(2);

    // Bounded cache under > maxCacheSize entries
    await t.ensureChunk('mods');
    for (let i = 1; i <= 100; i++) {
      expect(t.translateSync(`+${i}% to Cold Resistance`, 'mod')).toBe(`냉기 저항 +${i}%`);
      expect(t.getStats().cacheSize).toBeLessThanOrEqual(16);
    }
    expect(t.getStats().cacheSize).toBe(16);

    // Hot dictionary reload
    version = 2;
    t.reloadChunks();
    expect(t.getStats().loadedChunks).toEqual([]);
    expect(t.getStats().cacheSize).toBe(0);
    expect(await t.translate('Raging Spirits', 'name')).toBe('격노의 유령 v2');
  });
});
