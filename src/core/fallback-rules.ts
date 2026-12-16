import type { NamesDict } from './types';
import { hasKorean, ownString } from './skeleton';

export type TermLookup = (phrase: string) => string | null;

type FallbackGroup = 'colon' | 'numeric' | 'general' | 'comma';

interface FallbackRule {
  readonly name: string;
  readonly group: FallbackGroup;
  readonly pattern: RegExp;
  readonly allowNonKorean?: boolean;
  readonly render: (
    match: RegExpMatchArray,
    resolve: TermLookup,
    recurse: (sub: string) => string | null,
  ) => string | null;
}

const MAX_FALLBACK_DEPTH = 2;

const NUM_SRC = '(?:\\(\\s*-?\\d+(?:\\.\\d+)?\\s*-\\s*-?\\d+(?:\\.\\d+)?\\s*\\)|\\d+(?:\\.\\d+)?|#)';
const SNUM_SRC = `[+-]?${NUM_SRC}`;

const BUILTIN_TERMS: Record<string, string> = {
  // Classes
  witch: '위치',
  warrior: '워리어',
  ranger: '레인저',
  sorceress: '소서리스',
  mercenary: '머서너리',
  monk: '몽크',
  huntress: '헌트리스',
  druid: '드루이드',
  marauder: '머라우더',
  duelist: '듀얼리스트',
  shadow: '쉐도우',
  templar: '템플러',
  occult: '오컬트',
  primal: '원시',

  // Attributes
  str: '힘',
  strength: '힘',
  dex: '민첩',
  dexterity: '민첩',
  int: '지능',
  intelligence: '지능',
  'all attributes': '모든 능력치',
  'total attributes': '총 능력치',
  'total resistance': '총 저항',
  'total resistances': '총 저항',

  // Resources & Defenses
  life: '생명력',
  'maximum life': '최대 생명력',
  mana: '마나',
  'maximum mana': '최대 마나',
  spirit: '정신력',
  'maximum spirit': '최대 정신력',
  'energy shield': '에너지 보호막',
  'maximum energy shield': '최대 에너지 보호막',
  armour: '방어도',
  armor: '방어도',
  evasion: '회피',
  'evasion rating': '회피',
  'block chance': '막기 확률',
  'stun threshold': '기절 한계치',
  'ailment threshold': '상태 이상 한계치',
  'freeze threshold': '동결 한계치',
  defences: '방어',
  'global defences': '전체 방어',
  'charm slot': '호신부 슬롯',
  'charm slots': '호신부 슬롯',
  'charm charges gained': '호신부 충전 획득',
  'flask charges gained': '플라스크 충전 획득',
  'charm effect duration': '호신부 효과 지속시간',
  'flask effect duration': '플라스크 효과 지속시간',
  'recovery rate': '회복 속도',
  'amount recovered': '회복량',
  'charges per use': '사용 1회당 충전 소모량',

  // Damage types & Resistances
  physical: '물리',
  fire: '화염',
  cold: '냉기',
  lightning: '번개',
  chaos: '카오스',
  elemental: '원소',
  damage: '피해',
  'physical damage': '물리 피해',
  'fire damage': '화염 피해',
  'cold damage': '냉기 피해',
  'lightning damage': '번개 피해',
  'chaos damage': '카오스 피해',
  'elemental damage': '원소 피해',
  'spell damage': '주문 피해',
  'attack damage': '공격 피해',
  'projectile damage': '투사체 피해',
  'melee damage': '근접 피해',
  'area damage': '범위 피해',
  'damage over time': '지속 피해',
  'fire resistance': '화염 저항',
  'cold resistance': '냉기 저항',
  'lightning resistance': '번개 저항',
  'chaos resistance': '카오스 저항',
  'elemental resistances': '원소 저항',
  'all elemental resistances': '모든 원소 저항',
  'all resistances': '모든 저항',
  'maximum fire resistance': '최대 화염 저항',
  'maximum cold resistance': '최대 냉기 저항',
  'maximum lightning resistance': '최대 번개 저항',
  'maximum chaos resistance': '최대 카오스 저항',

  // Speed, Crit, Accuracy & Utility
  'attack speed': '공격 속도',
  'cast speed': '시전 속도',
  'skill speed': '스킬 속도',
  'movement speed': '이동 속도',
  accuracy: '정확도',
  'accuracy rating': '정확도',
  'critical hit chance': '치명타 명중 확률',
  'critical strike chance': '치명타 확률',
  'critical damage bonus': '치명타 피해 보너스',
  'critical hit chance for spells': '주문 치명타 명중 확률',
  'area of effect': '효과 범위',
  'skill effect duration': '스킬 효과 지속시간',
  'life regeneration rate': '생명력 재생 속도',
  'mana regeneration rate': '마나 재생 속도',
  'energy shield recharge rate': '에너지 보호막 재충전 속도',
  'rarity of items found': '발견하는 아이템 희귀도',
  'item rarity': '아이템 희귀도',
  'light radius': '시야 반경',
  'presence area of effect': '존재감 효과 범위',
  'cooldown recovery rate': '재사용 대기시간 회복 속도',
  'projectile speed': '투사체 속도',
  'curse duration': '저주 지속시간',
  'curse magnitude': '저주 강도',
  'warcry speed': '함성 속도',
  'totem placement speed': '토템 배치 속도',
  'minion life': '소환수 생명력',
  'minion damage': '소환수 피해',
  'minion attack speed': '소환수 공격 속도',
  'minion cast speed': '소환수 시전 속도',
  'freeze buildup': '동결 축적',
  'stun buildup': '기절 축적',
  'electrocute buildup': '전기 충격 축적',
  'chance to shock': '감전 확률',
  'chance to ignite': '점화 확률',
  'chance to freeze': '동결 확률',
  'chance to poison': '중독 확률',
  'chance to bleed': '출혈 확률',

  // Ailments, States & Triggers
  ignite: '점화',
  ignited: '점화',
  chill: '냉각',
  chilled: '냉각',
  freeze: '동결',
  frozen: '동결',
  shock: '감전',
  shocked: '감전',
  electrocute: '전기 충격',
  electrocuted: '전기 충격',
  poison: '중독',
  poisoned: '중독',
  bleed: '출혈',
  bleeding: '출혈',
  stun: '기절',
  stunned: '기절',
  blind: '실명',
  blinded: '실명',
  cursed: '저주',
  pin: '속박',
  pinned: '속박',
  maim: '힘줄 절단',
  hinder: '방해',
  'armour break': '방어도 파괴',
  kill: '처치 시',
  hit: '명중 시',
  'critical hit': '치명타 명중 시',
  block: '막기 시',
  attacks: '공격',
  spells: '주문',
  'melee attacks': '근접 공격',
  'bow attacks': '활 공격',
  'unarmed attacks': '비무장 공격',
  'attack hits': '공격 명중',
  'spell hits': '주문 명중',

  // Item Classes
  ring: '반지',
  amulet: '목걸이',
  belt: '허리띠',
  helmet: '투구',
  'body armour': '갑옷',
  gloves: '장갑',
  boots: '장화',
  shield: '방패',
  'tower shield': '거대 방패',
  'crest shield': '문양 방패',
  targe: '타지',
  focus: '집중구',
  quiver: '화살통',
  buckler: '버클러',
  talisman: '부적',
  wand: '마법봉',
  staff: '지팡이',
  sceptre: '셉터',
  bow: '활',
  crossbow: '석궁',
  quarterstaff: '육척봉',
  spear: '창',
  'one hand mace': '한손 철퇴',
  'one handed mace': '한손 철퇴',
  'two hand mace': '양손 철퇴',
  'two handed mace': '양손 철퇴',
  'one hand sword': '한손 검',
  'two hand sword': '양손 검',
  'one hand axe': '한손 도끼',
  'two hand axe': '양손 도끼',
  dagger: '단검',
  claw: '클로',
  flail: '도리깨',
  sword: '검',
  axe: '도끼',
  mace: '철퇴',
  trap: '덫',
  unarmed: '비무장',
  'martial weapon': '전투 무기',
  'caster weapon': '시전자 무기',
  'one handed weapon': '한손 무기',
  'two handed weapon': '양손 무기',
  weapon: '무기',
  armours: '방어구',
  weapons: '무기',
  shields: '방패',
  helmets: '투구',
  foci: '집중구',
  quarterstaves: '육척봉',
  staves: '지팡이',
  jewel: '주얼',
  charm: '호신부',
  'life flask': '생명력 플라스크',
  'mana flask': '마나 플라스크',
  waystone: '경로석',
  tablet: '서판',
  relic: '유물',
  idol: '우상',
  rune: '룬',
  'soul core': '영혼 핵',

  // Tags & Keywords
  minion: '소환수',
  persistent: '지속',
  duration: '지속시간',
  undead: '언데드',
  attack: '공격',
  spell: '주문',
  projectile: '투사체',
  aoe: '효과 범위',
  melee: '근접',
  strike: '타격',
  slam: '강타',
  warcry: '함성',
  totem: '토템',
  curse: '저주',
  mark: '징표',
  aura: '오라',
  herald: '전령',
  buff: '버프',
  channelling: '집중 유지',
  channeling: '집중 유지',
  trigger: '발동',
  meta: '메타',
  movement: '이동',
  travel: '이동',
  nova: '폭발',
  hazard: '위험지대',
  chaining: '연쇄',
  payoff: '결산',
  companion: '동료',
  shapeshift: '변신',
  bear: '곰',
  wolf: '늑대',
  wyvern: '와이번',
  plant: '식물',
  defense: '방어',
  defence: '방어',
  attribute: '능력치',
  caster: '시전자',
  critical: '치명타',
  speed: '속도',
  resistance: '저항',
  ailment: '상태 이상',
};

const MOD_DIRECTION: Record<string, string> = {
  increased: '증가',
  reduced: '감소',
  more: '증폭',
  less: '감폭',
};

const GEM_KIND_KR: Record<string, string> = {
  skill: '스킬',
  support: '보조',
  spirit: '정신력',
};

const RADIUS_SIZE_KR: Record<string, string> = {
  small: '소형',
  medium: '중형',
  large: '대형',
  'very large': '매우 대형',
  massive: '거대',
};

export function createTermLookup(names: NamesDict | null): TermLookup {
  return (phrase: string): string | null => {
    const key = phrase.trim().toLowerCase();
    if (!key) return null;
    if (names !== null) {
      const exactHit = ownString(names.exact, key);
      if (exactHit !== undefined && hasKorean(exactHit)) {
        return exactHit;
      }
      const termHit = ownString(names.terms, key);
      if (termHit !== undefined && hasKorean(termHit)) {
        return termHit;
      }
    }
    const builtin = ownString(BUILTIN_TERMS, key);
    return builtin !== undefined ? builtin : null;
  };
}

function makeStrictResolver(lookupTerm: TermLookup): TermLookup {
  return (phrase: string): string | null => {
    const trimmed = phrase.trim();
    if (!trimmed) return null;
    const fromLookup = lookupTerm(trimmed);
    if (fromLookup !== null && hasKorean(fromLookup)) {
      return fromLookup;
    }
    const builtin = ownString(BUILTIN_TERMS, trimmed.toLowerCase());
    return builtin !== undefined ? builtin : null;
  };
}

function translateRequiresSegments(
  hasColon: boolean,
  body: string,
  resolve: TermLookup,
): string | null {
  const parts = body.split(',');
  const out: string[] = [];
  let firstWasLevel = false;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]?.trim() ?? '';
    if (!part) return null;

    const levelMatch = /^Level\s+(.+)$/i.exec(part);
    if (levelMatch?.[1]) {
      if (i === 0) firstWasLevel = true;
      out.push(`레벨 ${levelMatch[1].trim()}`);
      continue;
    }

    const attrMatch = /^(.+?)\s+(Str|Strength|Dex|Dexterity|Int|Intelligence)$/i.exec(part);
    if (attrMatch?.[1] && attrMatch[2]) {
      const attrKr = ownString(BUILTIN_TERMS, attrMatch[2].toLowerCase());
      if (!attrKr) return null;
      out.push(`${attrKr} ${attrMatch[1].trim()}`);
      continue;
    }

    // Weapon / item class requirement lists (e.g. "Requires: One Hand Sword, Two Hand Sword")
    if (hasColon) {
      const clsKr = resolve(part) ?? resolve(`${part}s`);
      if (clsKr) {
        out.push(clsKr);
        continue;
      }
    }

    return null;
  }

  if (out.length === 0) return null;
  if (hasColon) {
    return `요구 사항: ${out.join(', ')}`;
  }
  if (firstWasLevel) {
    return `요구 ${out.join(', ')}`;
  }
  return `요구 사항: ${out.join(', ')}`;
}

function buildRules(): readonly FallbackRule[] {
  return [
    // --- Colon properties (Maxroll tooltips & PoE2 item headers) ---
    {
      name: 'prop-level',
      group: 'colon',
      pattern: /^Level:\s*(.+)$/i,
      render: (m) => `레벨: ${(m[1] ?? '').replace(/\(Max\)/i, '(최대)')}`,
    },
    {
      name: 'prop-reservation-spirit',
      group: 'colon',
      pattern: /^Reservation:\s*(.+?)\s+Spirit$/i,
      render: (m) => `점유: 정신력 ${m[1]}`,
    },
    {
      name: 'prop-cost-resource',
      group: 'colon',
      pattern: /^Cost:\s*(.+)$/i,
      render: (m, resolve) => {
        const parts = (m[1] ?? '').split(',');
        const out: string[] = [];
        for (const rawPart of parts) {
          const part = rawPart.trim();
          const pm = /^(.+?)\s+(Mana|Life|Spirit)(\s+per second)?$/i.exec(part);
          if (!pm?.[1] || !pm[2]) return null;
          const res = resolve(pm[2]);
          if (!res) return null;
          out.push(pm[3] ? `초당 ${res} ${pm[1]}` : `${res} ${pm[1]}`);
        }
        return out.length > 0 ? `비용: ${out.join(', ')}` : null;
      },
    },
    {
      name: 'prop-mana-cost',
      group: 'colon',
      pattern: /^Mana Cost:\s*(.+)$/i,
      render: (m) => `마나 소모: ${m[1]}`,
    },
    {
      name: 'prop-cooldown-time',
      group: 'colon',
      pattern: /^Cooldown Time:\s*(.+?)\s*s(?:ec)?$/i,
      render: (m) => `재사용 대기시간: ${m[1]}초`,
    },
    {
      name: 'prop-cast-time-instant',
      group: 'colon',
      pattern: /^Cast Time:\s*Instant$/i,
      render: () => '시전 시간: 즉시',
    },
    {
      name: 'prop-cast-time',
      group: 'colon',
      pattern: /^Cast Time:\s*(.+?)\s*s(?:ec)?$/i,
      render: (m) => `시전 시간: ${m[1]}초`,
    },
    {
      name: 'prop-attack-time',
      group: 'colon',
      pattern: /^Attack Time:\s*(.+?)\s*s(?:ec)?$/i,
      render: (m) => `공격 시간: ${m[1]}초`,
    },
    {
      name: 'prop-attack-speed-base',
      group: 'colon',
      pattern: /^Attack Speed:\s*(.+?)\s*of base$/i,
      render: (m) => `공격 속도: 기본의 ${m[1]}`,
    },
    {
      name: 'prop-attack-damage-base',
      group: 'colon',
      pattern: /^Attack Damage:\s*(.+?)\s*of base$/i,
      render: (m) => `공격 피해: 기본의 ${m[1]}`,
    },
    {
      name: 'prop-crit-chance',
      group: 'colon',
      pattern: /^Critical Hit Chance:\s*(.+)$/i,
      render: (m) => `치명타 명중 확률: ${m[1]}`,
    },
    {
      name: 'prop-effectiveness-added-damage',
      group: 'colon',
      pattern: /^Effectiveness of Added Damage:\s*(.+)$/i,
      render: (m) => `추가 피해 효율: ${m[1]}`,
    },
    {
      name: 'prop-grants-skill-level',
      group: 'colon',
      pattern: /^Grants Skill:\s*(?:Level\s+(\d+)\s+)?(.+)$/i,
      render: (m, resolve) => {
        const rawSkill = (m[2] ?? '').trim();
        const levelPrefix = m[1] ? `레벨 ${m[1]} ` : '';
        const direct = resolve(rawSkill);
        if (direct) return `스킬 부여: ${levelPrefix}${direct}`;
        // Handle trailing "Minion" / "Skill" suffix (e.g. "Skeletal Warrior Minion")
        const suffixMatch = /^(.+?)\s+(Minion|Skill)$/i.exec(rawSkill);
        if (suffixMatch) {
          const base = resolve(suffixMatch[1] ?? '');
          const suf = resolve(suffixMatch[2] ?? '');
          if (base && suf) return `스킬 부여: ${levelPrefix}${base} ${suf}`;
        }
        return null;
      },
    },
    {
      name: 'prop-support-requirements',
      group: 'colon',
      pattern: /^Support Requirements:\s*(.+)$/i,
      render: (m, resolve) => {
        const inner = translateRequiresSegments(true, m[1] ?? '', resolve);
        if (!inner) return null;
        return inner.replace(/^요구 사항:/, '보조 요구 사항:');
      },
    },
    {
      name: 'prop-requires-colon',
      group: 'colon',
      pattern: /^Requires:\s*(.+)$/i,
      render: (m, resolve) => translateRequiresSegments(true, m[1] ?? '', resolve),
    },
    {
      name: 'prop-stack-size',
      group: 'colon',
      pattern: /^Stack Size:\s*(.+)$/i,
      render: (m) => `중첩 크기: ${m[1]}`,
    },
    {
      name: 'prop-class-item-level',
      group: 'colon',
      pattern: /^([A-Za-z ]+?):\s*Item Level\s+(.+)$/i,
      render: (m, resolve) => {
        const rawCls = (m[1] ?? '').trim();
        const cls = resolve(rawCls) ?? resolve(`${rawCls}s`);
        return cls ? `${cls}: 아이템 레벨 ${m[2]}` : null;
      },
    },
    {
      name: 'prop-range',
      group: 'colon',
      pattern: /^Range:\s*(.+)$/i,
      render: (m) => `사거리: ${m[1]}`,
    },
    {
      name: 'prop-radius',
      group: 'colon',
      pattern: /^Radius:\s*(Small|Medium|Large|Very Large|Massive)(.*)$/i,
      render: (m) => {
        const sizeKr = ownString(RADIUS_SIZE_KR, (m[1] ?? '').toLowerCase());
        return sizeKr ? `반경: ${sizeKr}${m[2] ?? ''}` : null;
      },
    },
    {
      name: 'prop-item-level',
      group: 'colon',
      pattern: /^Item Level:\s*(.+)$/i,
      render: (m) => `아이템 레벨: ${m[1]}`,
    },
    {
      name: 'prop-quality-modifiers',
      group: 'colon',
      pattern: /^Quality\s*\((.+?)\s+Modifiers\):\s*(.+)$/i,
      render: (m, resolve) => {
        const tag = resolve(m[1] ?? '');
        return tag ? `퀄리티 (${tag} 속성 부여): ${m[2]}` : null;
      },
    },
    {
      name: 'prop-quality',
      group: 'colon',
      pattern: /^Quality:\s*(.+)$/i,
      render: (m) => `퀄리티: ${m[1]}`,
    },
    {
      name: 'prop-typed-damage',
      group: 'colon',
      pattern: /^(Physical|Fire|Cold|Lightning|Chaos|Elemental)\s+Damage:\s*(.+)$/i,
      render: (m, resolve) => {
        const dmgType = resolve(m[1] ?? '');
        return dmgType ? `${dmgType} 피해: ${m[2]}` : null;
      },
    },
    {
      name: 'prop-armour',
      group: 'colon',
      pattern: /^Armour:\s*(.+)$/i,
      render: (m) => `방어도: ${m[1]}`,
    },
    {
      name: 'prop-evasion',
      group: 'colon',
      pattern: /^Evasion Rating:\s*(.+)$/i,
      render: (m) => `회피: ${m[1]}`,
    },
    {
      name: 'prop-energy-shield',
      group: 'colon',
      pattern: /^Energy Shield:\s*(.+)$/i,
      render: (m) => `에너지 보호막: ${m[1]}`,
    },
    {
      name: 'prop-block-chance',
      group: 'colon',
      pattern: /^Block Chance:\s*(.+)$/i,
      render: (m) => `막기 확률: ${m[1]}`,
    },
    {
      name: 'prop-attacks-per-sec',
      group: 'colon',
      pattern: /^Attacks per Second:\s*(.+)$/i,
      render: (m) => `초당 공격 횟수: ${m[1]}`,
    },
    {
      name: 'prop-weapon-range',
      group: 'colon',
      pattern: /^Weapon Range:\s*(.+?)\s*metres?$/i,
      render: (m) => `무기 사거리: ${m[1]}미터`,
    },
    {
      name: 'prop-spirit',
      group: 'colon',
      pattern: /^Spirit:\s*(.+)$/i,
      render: (m) => `정신력: ${m[1]}`,
    },
    {
      name: 'prop-charm-slots',
      group: 'colon',
      pattern: /^Charm Slots:\s*(.+)$/i,
      render: (m) => `호신부 슬롯: ${m[1]}`,
    },

    // --- Numeric-leading PoE2 mod grammar rules ---
    {
      name: 'prop-level-range',
      group: 'numeric',
      allowNonKorean: true,
      pattern: /^(\d+)\s+to\s+(\d+)$/i,
      render: (m) => `${m[1]}~${m[2]}`,
    },
    {
      name: 'mod-pct-to-stat',
      group: 'numeric',
      pattern: new RegExp(`^(${SNUM_SRC})%\\s+to\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const stat = resolve(m[2] ?? '');
        return stat ? `${stat} ${m[1]}%` : null;
      },
    },
    {
      name: 'mod-to-level-all-spell-skills',
      group: 'numeric',
      pattern: new RegExp(`^(${SNUM_SRC})\\s+to\\s+Level of all\\s+(.+?)\\s+Spell Skills$`, 'i'),
      render: (m, resolve) => {
        const tag = resolve(m[2] ?? '');
        return tag ? `모든 ${tag} 주문 스킬 레벨 ${m[1]}` : null;
      },
    },
    {
      name: 'mod-to-level-all-melee-skills',
      group: 'numeric',
      pattern: new RegExp(`^(${SNUM_SRC})\\s+to\\s+Level of all\\s+(.+?)\\s+Melee Skills$`, 'i'),
      render: (m, resolve) => {
        const tag = resolve(m[2] ?? '');
        return tag ? `모든 ${tag} 근접 스킬 레벨 ${m[1]}` : null;
      },
    },
    {
      name: 'mod-to-level-all-skills',
      group: 'numeric',
      pattern: new RegExp(`^(${SNUM_SRC})\\s+to\\s+Level of all\\s+(.+?)\\s+Skills$`, 'i'),
      render: (m, resolve) => {
        const tag = resolve(m[2] ?? '');
        return tag ? `모든 ${tag} 스킬 레벨 ${m[1]}` : null;
      },
    },
    {
      name: 'mod-to-maximum-stat',
      group: 'numeric',
      pattern: new RegExp(`^(${SNUM_SRC})\\s+to\\s+maximum\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const full = resolve(`maximum ${m[2] ?? ''}`);
        if (full) return `${full} ${m[1]}`;
        const inner = resolve(m[2] ?? '');
        return inner ? `최대 ${inner} ${m[1]}` : null;
      },
    },
    {
      name: 'mod-to-stat',
      group: 'numeric',
      pattern: new RegExp(`^(${SNUM_SRC})\\s+to\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const stat = resolve(m[2] ?? '');
        return stat ? `${stat} ${m[1]}` : null;
      },
    },
    {
      name: 'mod-pct-direction-stat',
      group: 'numeric',
      pattern: new RegExp(`^(${SNUM_SRC})%\\s+(increased|reduced|more|less)\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const dir = MOD_DIRECTION[(m[2] ?? '').toLowerCase()];
        const stat = resolve(m[3] ?? '');
        return dir && stat ? `${stat} ${m[1]}% ${dir}` : null;
      },
    },
    {
      name: 'mod-pct-chance-to',
      group: 'numeric',
      pattern: new RegExp(`^(${NUM_SRC})%\\s+chance to\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const effect = resolve(m[2] ?? '');
        return effect ? `${effect} 확률 ${m[1]}%` : null;
      },
    },
    {
      name: 'mod-signed-pct-stat',
      group: 'numeric',
      pattern: new RegExp(`^([+-]${NUM_SRC})%\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const stat = resolve(m[2] ?? '');
        return stat ? `${stat} ${m[1]}%` : null;
      },
    },
    {
      name: 'mod-signed-flat-stat',
      group: 'numeric',
      pattern: new RegExp(`^([+-]${NUM_SRC})\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const stat = resolve(m[2] ?? '');
        return stat ? `${stat} ${m[1]}` : null;
      },
    },

    // --- General PoE2 mod & tooltip grammar rules ---
    {
      name: 'prop-requires-bare',
      group: 'general',
      pattern: /^Requires\s+(.+)$/i,
      render: (m, resolve) => translateRequiresSegments(false, m[1] ?? '', resolve),
    },
    {
      name: 'prop-recovers-over',
      group: 'general',
      pattern: new RegExp(
        `^Recovers\\s+(${NUM_SRC})\\s+(Life|Mana|Energy Shield)\\s+over\\s+(${NUM_SRC})\\s+seconds?$`,
        'i',
      ),
      render: (m, resolve) => {
        const res = resolve(m[2] ?? '');
        return res ? `${m[3]}초에 걸쳐 ${res} ${m[1]} 회복` : null;
      },
    },
    {
      name: 'prop-can-store-uses',
      group: 'general',
      pattern: new RegExp(`^Can Store\\s+(${NUM_SRC})\\s+Uses?$`, 'i'),
      render: (m) => `최대 ${m[1]}회 충전 가능`,
    },
    {
      name: 'mod-allocates-notable',
      group: 'general',
      pattern: /^Allocates\s+(.+)$/i,
      render: (m, resolve) => {
        const notable = resolve(m[1] ?? '');
        return notable ? `${notable} 할당` : null;
      },
    },
    {
      name: 'mod-immune-to',
      group: 'general',
      pattern: /^Immune to\s+(.+)$/i,
      render: (m, resolve) => {
        const ailment = resolve(m[1] ?? '');
        return ailment ? `${ailment}에 면역` : null;
      },
    },
    {
      name: 'prop-use-from-level',
      group: 'general',
      pattern: /^Use from level\s+(\d+)\s+to\s+(\d+)$/i,
      render: (m) => `권장 레벨 ${m[1]}~${m[2]}`,
    },
    {
      name: 'desc-augment-socket-instruction',
      group: 'general',
      pattern:
        /^Place into an empty Augment Socket in (.+?) to apply its effect to that item\.\s*Once socketed it cannot be retrieved but can be replaced by other Augment items\.$/i,
      render: (m, resolve) => {
        const rawList = (m[1] ?? '').trim();
        if (!rawList) return null;
        const segments = rawList
          .split(/\s*,\s*|\s+or\s+/i)
          .map((s) => s.replace(/^(?:a\s+pair\s+of|an?|the)\s+/i, '').trim())
          .filter(Boolean);
        if (segments.length === 0) return null;
        const krSlots: string[] = [];
        for (const seg of segments) {
          const hit =
            resolve(seg) ??
            (seg.endsWith('s') ? resolve(seg.slice(0, -1)) : resolve(`${seg}s`));
          if (!hit) return null;
          krSlots.push(hit);
        }
        const joined =
          krSlots.length === 1
            ? krSlots[0]!
            : `${krSlots.slice(0, -1).join(', ')} 또는 ${krSlots[krSlots.length - 1]!}`;
        return `${joined}의 빈 증강물 홈에 장착해 해당 아이템에 효과를 적용합니다. 한 번 장착하면 회수할 수 없지만 다른 증강물 아이템으로 교체할 수 있습니다.`;
      },
    },
    {
      name: 'prop-press-alt',
      group: 'general',
      pattern: /^\[Press Alt to inspect\]$/i,
      render: () => '[Alt 키를 눌러 자세히 보기]',
    },
    {
      name: 'prop-class-spirit-skill',
      group: 'general',
      pattern: /^([A-Za-z &]+?)\s+Spirit\s+Skill(?:\s+Level\s+(\d+))?$/i,
      render: (m, resolve) => {
        const parts = (m[1] ?? '').split('&').map((p) => p.trim()).filter(Boolean);
        if (parts.length === 0 || parts.length > 3) return null;
        const translatedParts: string[] = [];
        for (const p of parts) {
          const hit = resolve(p);
          if (!hit) return null;
          translatedParts.push(hit);
        }
        const label = translatedParts.join(' 및 ');
        return m[2] ? `${label} 정신력 스킬 레벨 ${m[2]}` : `${label} 정신력 스킬`;
      },
    },
    {
      name: 'prop-class-skill',
      group: 'general',
      pattern: /^([A-Za-z &]+?)\s+Skill(?:\s+Level\s+(\d+))?$/i,
      render: (m, resolve) => {
        const raw = (m[1] ?? '').trim();
        const lower = raw.toLowerCase();
        if (lower === 'active' || lower === 'item' || lower === 'meta' || lower.endsWith('ascendancy')) {
          return null;
        }
        const parts = raw.split('&').map((p) => p.trim()).filter(Boolean);
        if (parts.length === 0 || parts.length > 3) return null;
        const translatedParts: string[] = [];
        for (const p of parts) {
          const hit = resolve(p);
          if (!hit) return null;
          translatedParts.push(hit);
        }
        const label = translatedParts.join(' 및 ');
        return m[2] ? `${label} 스킬 레벨 ${m[2]}` : `${label} 스킬`;
      },
    },
    {
      name: 'prop-ascendancy-skill',
      group: 'general',
      pattern: /^(.+?)\s+Ascendancy\s+Skill$/i,
      render: (m, resolve) => {
        const asc = resolve(m[1] ?? '');
        return asc ? `${asc} 전직 스킬` : null;
      },
    },
    {
      name: 'prop-generic-skill-kind',
      group: 'general',
      pattern: /^(Active|Item|Meta)\s+Skill$/i,
      render: (m) => {
        const k = (m[1] ?? '').toLowerCase();
        if (k === 'active') return '액티브 스킬';
        if (k === 'item') return '아이템 스킬';
        return '메타 스킬';
      },
    },
    {
      name: 'prop-named-skill-level',
      group: 'general',
      pattern: /^(.+?)\s+Skill\s+Level\s+(\d+)$/i,
      render: (m, resolve) => {
        const skill = resolve(m[1] ?? '');
        return skill ? `${skill} 스킬 레벨 ${m[2]}` : null;
      },
    },
    {
      name: 'prop-tier-gem',
      group: 'general',
      pattern: /^Tier\s+(\d+)\s+(Skill|Support|Spirit)\s+Gem$/i,
      render: (m) => {
        const kind = GEM_KIND_KR[(m[2] ?? '').toLowerCase()];
        return kind ? `${m[1]}등급 ${kind} 젬` : null;
      },
    },
    {
      name: 'prop-lasts-seconds',
      group: 'general',
      pattern: /^Lasts\s+(.+?)\s+Seconds?$/i,
      render: (m) => `${m[1]}초 동안 지속`,
    },
    {
      name: 'prop-consumes-charges',
      group: 'general',
      pattern: /^Consumes\s+(.+?)\s+of\s+(.+?)\s+Charges on use$/i,
      render: (m) => `사용 시 충전량 ${m[2]} 중 ${m[1]} 소모`,
    },
    {
      name: 'prop-currently-has-charges',
      group: 'general',
      pattern: /^Currently has\s+(.+?)\s+Charges$/i,
      render: (m) => `현재 충전량 ${m[1]}`,
    },
    {
      name: 'mod-adds-damage',
      group: 'general',
      pattern: new RegExp(
        `^Adds\\s+(${NUM_SRC})\\s+to\\s+(${NUM_SRC})\\s+(.+?)\\s+Damage(?:\\s+to\\s+(.+))?$`,
        'i',
      ),
      render: (m, resolve) => {
        const dmgType = resolve(m[3] ?? '');
        if (!dmgType) return null;
        if (m[4]) {
          const target = resolve(m[4]);
          return target ? `${target}에 ${dmgType} 피해 ${m[1]}~${m[2]} 추가` : null;
        }
        return `${dmgType} 피해 ${m[1]}~${m[2]} 추가`;
      },
    },
    {
      name: 'mod-minions-clause',
      group: 'general',
      pattern: /^Minions\s+(?:have|deal|gain)\s+(.+)$/i,
      render: (m, _resolve, recurse) => {
        const inner = recurse(m[1] ?? '');
        return inner ? `소환수의 ${inner}` : null;
      },
    },
    {
      name: 'mod-allies-presence-clause',
      group: 'general',
      pattern: /^Allies in your Presence\s+(?:have|deal|gain)\s+(.+)$/i,
      render: (m, _resolve, recurse) => {
        const inner = recurse(m[1] ?? '');
        return inner ? `존재감 내 아군의 ${inner}` : null;
      },
    },
    {
      name: 'mod-grants-level-skill',
      group: 'general',
      pattern: /^Grants Level\s+(\d+)\s+(.+?)\s+Skill$/i,
      render: (m, resolve) => {
        const skill = resolve(m[2] ?? '');
        return skill ? `${m[1]}레벨 ${skill} 스킬 부여` : null;
      },
    },
    {
      name: 'mod-gain-as-extra',
      group: 'general',
      pattern: new RegExp(
        `^Gain\\s+(${NUM_SRC})%\\s+of\\s+(.+?)\\s+as\\s+Extra\\s+(.+?)(?:\\s+Damage)?$`,
        'i',
      ),
      render: (m, resolve) => {
        const src = resolve(m[2] ?? '');
        const dst = resolve(m[3] ?? '');
        return src && dst ? `${src}의 ${m[1]}%를 추가 ${dst} 피해로 획득` : null;
      },
    },
    {
      name: 'mod-regenerate-per-second',
      group: 'general',
      pattern: new RegExp(`^Regenerate\\s+(${NUM_SRC}%?)\\s+(.+?)\\s+per second$`, 'i'),
      render: (m, resolve) => {
        const res = resolve(m[2] ?? '');
        return res ? `초당 ${res} ${m[1]} 재생` : null;
      },
    },
    {
      name: 'mod-recover-on',
      group: 'general',
      pattern: new RegExp(`^Recover\\s+(${NUM_SRC}%?)\\s+(.+?)\\s+on\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const res = resolve(m[2] ?? '');
        const trigger = resolve(m[3] ?? '');
        return res && trigger ? `${trigger} ${res} ${m[1]} 회복` : null;
      },
    },
    {
      name: 'mod-leech-damage',
      group: 'general',
      pattern: new RegExp(`^Leech\\s+(${NUM_SRC})%\\s+of\\s+(.+?)\\s+Damage as\\s+(.+)$`, 'i'),
      render: (m, resolve) => {
        const dmg = resolve(m[2] ?? '');
        const res = resolve(m[3] ?? '');
        return dmg && res ? `${dmg} 피해의 ${m[1]}%를 ${res} 흡수` : null;
      },
    },
    {
      name: 'mod-penetrates-resistance',
      group: 'general',
      pattern: new RegExp(`^Damage Penetrates\\s+(${NUM_SRC})%\\s+(.+?)\\s+Resistance$`, 'i'),
      render: (m, resolve) => {
        const elem = resolve(m[2] ?? '');
        return elem ? `피해가 ${elem} 저항 ${m[1]}% 관통` : null;
      },
    },
    {
      name: 'mod-cannot-be-ailment',
      group: 'general',
      pattern: /^Cannot be\s+(Frozen|Chilled|Ignited|Shocked|Electrocuted|Poisoned|Stunned|Blinded|Cursed|Pinned)$/i,
      render: (m, resolve) => {
        const state = resolve(m[1] ?? '');
        return state ? `${state} 면역` : null;
      },
    },
    {
      name: 'mod-supported-skills-clause',
      group: 'general',
      pattern: /^Supported Skills\s+(?:have|deal|gain)\s+(.+)$/i,
      render: (m, _resolve, recurse) => {
        const inner = recurse(m[1] ?? '');
        return inner ? `보조 대상 스킬의 ${inner}` : null;
      },
    },
    {
      name: 'mod-tagged-skills-have',
      group: 'general',
      pattern: /^(.+?)\s+Skills\s+have\s+(.+)$/i,
      render: (m, resolve, recurse) => {
        const tag = resolve(m[1] ?? '');
        if (!tag) return null;
        const inner = recurse(m[2] ?? '');
        return inner ? `${tag} 스킬의 ${inner}` : null;
      },
    },
    {
      name: 'mod-pseudo-stat',
      group: 'general',
      pattern: /^Pseudo\s+(.+)$/i,
      render: (m, resolve, recurse) => {
        const body = m[1] ?? '';
        const direct = resolve(body);
        if (direct) return `[유사] ${direct}`;
        const nested = recurse(body);
        return nested ? `[유사] ${nested}` : null;
      },
    },

    // --- Comma-separated tag lists (e.g. "Minion, Persistent, Fire, Duration, Undead") ---
    {
      name: 'tag-list-comma',
      group: 'comma',
      pattern: /^[A-Za-z][A-Za-z -]{1,24}(?:,\s*[A-Za-z][A-Za-z -]{1,24}){1,11}$/,
      render: (m, resolve) => {
        const tags = (m[0] ?? '').split(',');
        const out: string[] = [];
        for (let i = 0; i < tags.length; i++) {
          const translated = resolve(tags[i] ?? '');
          if (!translated) return null;
          out.push(translated);
        }
        return out.join(', ');
      },
    },
  ];
}

interface CompiledRuleBuckets {
  readonly all: readonly FallbackRule[];
  readonly colon: readonly FallbackRule[];
  readonly numeric: readonly FallbackRule[];
  readonly general: readonly FallbackRule[];
  readonly comma: readonly FallbackRule[];
}

let compiledBuckets: CompiledRuleBuckets | null = null;

function getBuckets(): CompiledRuleBuckets {
  if (compiledBuckets === null) {
    const all = buildRules();
    compiledBuckets = {
      all,
      colon: all.filter((r) => r.group === 'colon'),
      numeric: all.filter((r) => r.group === 'numeric'),
      general: all.filter((r) => r.group === 'general'),
      comma: all.filter((r) => r.group === 'comma'),
    };
  }
  return compiledBuckets;
}

export function getFallbackRuleCount(): number {
  return getBuckets().all.length;
}

function isNumericLead(ch: number): boolean {
  // '0'-'9' (48-57), '+' (43), '-' (45), '(' (40), '#' (35)
  return (ch >= 48 && ch <= 57) || ch === 43 || ch === 45 || ch === 40 || ch === 35;
}

function runBucket(
  rules: readonly FallbackRule[],
  text: string,
  resolve: TermLookup,
  recurse: (sub: string) => string | null,
): string | null {
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!;
    const match = rule.pattern.exec(text);
    if (match === null) continue;
    const rendered = rule.render(match, resolve, recurse);
    if (rendered !== null && (rule.allowNonKorean || hasKorean(rendered))) {
      return rendered;
    }
  }
  return null;
}

function applyWithDepth(
  text: string,
  resolve: TermLookup,
  depth: number,
): string | null {
  if (depth > MAX_FALLBACK_DEPTH || !text) {
    return null;
  }

  const buckets = getBuckets();
  const recurse = (sub: string): string | null => {
    const trimmed = sub.trim();
    if (!trimmed) return null;
    const direct = resolve(trimmed);
    if (direct !== null) return direct;
    return applyWithDepth(trimmed, resolve, depth + 1);
  };

  if (text.indexOf(':') !== -1) {
    const hit = runBucket(buckets.colon, text, resolve, recurse);
    if (hit !== null) return hit;
  }

  if (isNumericLead(text.charCodeAt(0))) {
    const hit = runBucket(buckets.numeric, text, resolve, recurse);
    if (hit !== null) return hit;
  }

  const generalHit = runBucket(buckets.general, text, resolve, recurse);
  if (generalHit !== null) return generalHit;

  if (text.indexOf(',') !== -1) {
    const commaHit = runBucket(buckets.comma, text, resolve, recurse);
    if (commaHit !== null) return commaHit;
  }

  return null;
}

export function applyFallbackRules(text: string, lookupTerm: TermLookup): string | null {
  if (!text) return null;
  const resolve = makeStrictResolver(lookupTerm);
  return applyWithDepth(text, resolve, 0);
}
