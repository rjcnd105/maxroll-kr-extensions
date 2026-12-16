/**
 * Exact numeric/range token regex shared with the dictionary generator.
 * Notice `+`, `-` (outside parens), and `%` stay OUTSIDE `#`.
 */
export const NUM_TOKEN_RE =
  /(?:\(\s*-?\d+(?:\.\d+)?\s*-\s*-?\d+(?:\.\d+)?\s*\)|\d+(?:\.\d+)?)/g;

const UNICODE_DASH_RE = /[\u2012\u2013\u2014\u2212]/g;
const CURLY_SINGLE_QUOTE_RE = /[\u2018\u2019]/g;
const CURLY_DOUBLE_QUOTE_RE = /[\u201C\u201D]/g;
const HORIZONTAL_WS_RE = /[ \t]+/g;
const PLACEHOLDER_RE = /\{(\d+)\}/g;
const PAREN_RANGE_WS_RE = /^\(\s*(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\s*\)$/;
const KOREAN_RE = /[가-힣]/;
const TWO_LATIN_LETTERS_RE = /[A-Za-z]{2}/;
const URL_RE = /^(?:https?:\/\/|www\.|mailto:|[a-z0-9.-]+\.(?:gg|com|org|net|io|tw|kr)(?:\/|$))/i;
const DIGIT_RE = /\d/;

const EMPTY_VALUES: readonly string[] = Object.freeze([]);
const MAX_CANDIDATE_LENGTH = 4000;

export interface SkeletonResult {
  skeleton: string;
  values: string[];
}

export function normalizeText(s: string): string {
  return s
    .replace(/\r\n/g, '\n')
    .replace(UNICODE_DASH_RE, '-')
    .replace(CURLY_SINGLE_QUOTE_RE, "'")
    .replace(CURLY_DOUBLE_QUOTE_RE, '"')
    .replace(HORIZONTAL_WS_RE, ' ')
    .trim();
}

export function extractSkeletonFromLower(lowerNormalized: string): SkeletonResult {
  if (!DIGIT_RE.test(lowerNormalized)) {
    return { skeleton: lowerNormalized, values: EMPTY_VALUES as string[] };
  }
  const values: string[] = [];
  NUM_TOKEN_RE.lastIndex = 0;
  const skeleton = lowerNormalized.replace(NUM_TOKEN_RE, (match) => {
    values.push(match);
    return '#';
  });
  return { skeleton, values };
}

export function extractSkeleton(text: string): SkeletonResult {
  const lower = normalizeText(text).toLowerCase();
  return extractSkeletonFromLower(lower);
}

export function applyTemplate(template: string, values: readonly string[]): string {
  if (values.length === 0) {
    return template;
  }
  return template.replace(PLACEHOLDER_RE, (match, indexStr: string) => {
    const idx = Number(indexStr);
    const raw = values[idx];
    if (raw === undefined) {
      return match;
    }
    if (raw.charCodeAt(0) === 40 /* '(' */) {
      return raw.replace(PAREN_RANGE_WS_RE, '($1-$2)');
    }
    return raw;
  });
}

export function ownString(
  record: Record<string, string> | undefined,
  key: string,
): string | undefined {
  if (!record || !Object.hasOwn(record, key)) {
    return undefined;
  }
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

export function hasKorean(s: string): boolean {
  return KOREAN_RE.test(s);
}

export function isTranslatableCandidate(s: string): boolean {
  const len = s.length;
  if (len < 2 || len > MAX_CANDIDATE_LENGTH) {
    return false;
  }
  if (KOREAN_RE.test(s)) {
    return false;
  }
  const trimmed = s.trim();
  if (trimmed.length < 2) {
    return false;
  }
  if (!TWO_LATIN_LETTERS_RE.test(trimmed)) {
    return false;
  }
  if (URL_RE.test(trimmed)) {
    return false;
  }
  return true;
}
