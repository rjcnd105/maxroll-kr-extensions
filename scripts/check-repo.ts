import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface RepoCheckViolation {
  rule: string;
  file: string;
  message: string;
}

const USER_FACING_NO_SOURCE_BRAND_FILES = [
  'README.md',
  'CHROMEWEBSTORE.md',
  'wxt.config.ts',
  'entrypoints/popup/index.html',
  'entrypoints/popup/main.ts',
] as const;

const EXPECTED_ICONS: ReadonlyArray<{ rel: string; size: number }> = [
  { rel: 'public/icons/icon-16.png', size: 16 },
  { rel: 'public/icons/icon-48.png', size: 48 },
  { rel: 'public/icons/icon-128.png', size: 128 },
];

const UNSAFE_RUNTIME_PATTERNS: ReadonlyArray<{
  re: RegExp;
  label: string;
  fix: string;
}> = [
  {
    re: /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/,
    label: 'HTML sink',
    fix: 'Use DOM node manipulation (createTextNode/createElement/replaceChildren) in src/dom/dom-translator.ts.',
  },
  {
    re: /\b(?:eval\s*\(|new\s+Function\s*\(|document\.write\s*\()/,
    label: 'dynamic code execution',
    fix: 'Remove dynamic code execution; MV3 CSP forbids eval/new Function.',
  },
  {
    re: /\.\s*then\s*\(/,
    label: '.then() promise chain',
    fix: 'Use async/await per Chrome MV3 rules.',
  },
];

const RAW_DICT_INDEX_RE =
  /(?:this\.(?:names|mods|descriptions)\??\.(?:exact|terms|exactLines|templates|prefixes)|BUILTIN_TERMS)\s*\[/;

function workflowHasSecretsInIf(yaml: string): boolean {
  const lines = yaml.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const m = /^(\s*)(?:-\s+)?if\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const baseIndent = m[1]!.length + (line.includes('- if') ? 2 : 0);
    const rest = m[2]!.trim();
    if (/\bsecrets\./.test(rest)) return true;
    if (rest === '>' || rest === '>-' || rest === '|' || rest === '|-' || rest === '') {
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j]!;
        if (next.trim() === '') continue;
        const nextIndent = /^(\s*)/.exec(next)?.[1]?.length ?? 0;
        if (nextIndent <= baseIndent) break;
        if (/\bsecrets\./.test(next)) return true;
      }
    }
  }
  return false;
}

function readIfExists(rootDir: string, rel: string): string | null {
  const full = path.join(rootDir, rel);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8');
}

function listFilesRecursive(dir: string, exts: readonly string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function readPngDimensions(filePath: string): { width: number; height: number } | null {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24) return null;
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return null;
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

export function runRepoChecks(rootDir: string = process.cwd()): RepoCheckViolation[] {
  const violations: RepoCheckViolation[] = [];

  // 1. No external data-source branding in user-facing files (past mistake: 8a2b78a)
  for (const rel of USER_FACING_NO_SOURCE_BRAND_FILES) {
    const content = readIfExists(rootDir, rel);
    if (content && /poe2db/i.test(content)) {
      violations.push({
        rule: 'no-external-source-branding',
        file: rel,
        message:
          'User-facing files must not mention poe2db. Keep source scraping internal to scripts/sync-poe2db.ts.',
      });
    }
  }
  const pkgRaw = readIfExists(rootDir, 'package.json');
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw) as { name?: string; description?: string };
      if (/poe2db/i.test(`${pkg.name ?? ''} ${pkg.description ?? ''}`)) {
        violations.push({
          rule: 'no-external-source-branding',
          file: 'package.json',
          message:
            'package.json name/description must not mention poe2db. Keep source scraping internal to scripts/sync-poe2db.ts.',
        });
      }
    } catch {
      // Malformed JSON is caught by node/tsc
    }
  }

  // 2. Strict maxroll.gg/* content script & web_accessible_resources scope
  const contentEntry = readIfExists(rootDir, 'entrypoints/content.ts');
  if (contentEntry !== null) {
    const matchesBlock = contentEntry.match(/matches\s*:\s*\[([^\]]+)\]/);
    if (!matchesBlock || !/['"]https:\/\/maxroll\.gg\/\*['"]/.test(matchesBlock[1]!) || /<all_urls>|https:\/\/\*\//.test(matchesBlock[1]!)) {
      violations.push({
        rule: 'strict-maxroll-match',
        file: 'entrypoints/content.ts',
        message:
          "entrypoints/content.ts must restrict matches to ['https://maxroll.gg/*'] so the extension never loads on non-Maxroll pages.",
      });
    }
  }
  const wxtConfig = readIfExists(rootDir, 'wxt.config.ts');
  if (wxtConfig !== null && /<all_urls>|https:\/\/\*\//.test(wxtConfig)) {
    violations.push({
      rule: 'strict-maxroll-match',
      file: 'wxt.config.ts',
      message:
        'wxt.config.ts must not declare <all_urls> or wildcard host matches; scope web_accessible_resources to https://maxroll.gg/*.',
    });
  }

  // 3. No secrets.* inside GitHub Actions if: expressions (past mistake: 06f350a)
  const workflowsDir = path.join(rootDir, '.github/workflows');
  for (const wfPath of listFilesRecursive(workflowsDir, ['.yml', '.yaml'])) {
    const rel = path.relative(rootDir, wfPath);
    const yaml = fs.readFileSync(wfPath, 'utf8');
    if (workflowHasSecretsInIf(yaml)) {
      violations.push({
        rule: 'no-workflow-secrets-in-if',
        file: rel,
        message:
          'GitHub Actions forbids referencing secrets.* in step/job if: expressions. Pass secrets through env: and check inside run:.',
      });
    }
  }

  // 4. Single source of truth for NUM_TOKEN_RE and normalizeText in src/core/skeleton.ts
  const syncScript = readIfExists(rootDir, 'scripts/sync-poe2db.ts');
  if (syncScript !== null) {
    if (/(?:const|let|var)\s+NUM_TOKEN_RE\s*=/.test(syncScript) || /function\s+normalizeText\s*\(/.test(syncScript)) {
      violations.push({
        rule: 'single-skeleton-source',
        file: 'scripts/sync-poe2db.ts',
        message:
          'Do not redefine NUM_TOKEN_RE or normalizeText in scripts/sync-poe2db.ts. Import them from ../src/core/skeleton.',
      });
    }
  }

  // 5. Prototype-safe dictionary lookups in src/core/* (past mistake: d27d220)
  for (const filePath of listFilesRecursive(path.join(rootDir, 'src/core'), ['.ts'])) {
    const rel = path.relative(rootDir, filePath);
    if (rel === 'src/core/skeleton.ts') continue;
    const text = fs.readFileSync(filePath, 'utf8');
    if (RAW_DICT_INDEX_RE.test(text)) {
      violations.push({
        rule: 'prototype-safe-lookup',
        file: rel,
        message:
          'Do not index plain dictionary objects directly (risk of Object.prototype hits like "toString"). Use ownString() from src/core/skeleton.ts.',
      });
    }
  }

  // 6. Unsafe runtime DOM/MV3 patterns in src/ and entrypoints/
  for (const dir of ['src', 'entrypoints']) {
    for (const filePath of listFilesRecursive(path.join(rootDir, dir), ['.ts', '.js'])) {
      const rel = path.relative(rootDir, filePath);
      const text = fs.readFileSync(filePath, 'utf8');
      for (const check of UNSAFE_RUNTIME_PATTERNS) {
        if (check.re.test(text)) {
          violations.push({
            rule: 'mv3-runtime-safety',
            file: rel,
            message: `Disallowed ${check.label} found. ${check.fix}`,
          });
        }
      }
    }
  }

  // 7. Remote dictionary integrity & sender checks in background.ts (past mistake: d27d220)
  const bg = readIfExists(rootDir, 'entrypoints/background.ts');
  if (bg !== null) {
    if (!bg.includes("crypto.subtle.digest('SHA-256'") && !bg.includes('crypto.subtle.digest("SHA-256"')) {
      violations.push({
        rule: 'remote-dict-integrity',
        file: 'entrypoints/background.ts',
        message:
          "entrypoints/background.ts must verify downloaded remote chunks via crypto.subtle.digest('SHA-256', ...) against manifest hashes.",
      });
    }
    if (!bg.includes('sender.id !== chrome.runtime.id')) {
      violations.push({
        rule: 'runtime-sender-check',
        file: 'entrypoints/background.ts',
        message:
          'entrypoints/background.ts must reject onMessage calls where sender.id !== chrome.runtime.id.',
      });
    }
  }

  // 8. PowerShell remote-execution ($PSScriptRoot) & input validation (past mistake: d27d220)
  const installerPs1 = readIfExists(rootDir, 'scripts/install-windows-autoupdate.ps1');
  if (installerPs1 !== null) {
    if (!/if\s*\(\s*\$PSScriptRoot\s*\)/.test(installerPs1)) {
      violations.push({
        rule: 'ps1-remote-safe-root',
        file: 'scripts/install-windows-autoupdate.ps1',
        message:
          'scripts/install-windows-autoupdate.ps1 must guard empty $PSScriptRoot so `irm ... | iex` remote execution works.',
      });
    }
    if (!/\$Repo\s+-notmatch/.test(installerPs1)) {
      violations.push({
        rule: 'ps1-input-validation',
        file: 'scripts/install-windows-autoupdate.ps1',
        message:
          'scripts/install-windows-autoupdate.ps1 must validate $Repo against ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$.',
      });
    }
  }

  // 9. Icon & screenshot PNG integrity and exact dimensions
  for (const icon of EXPECTED_ICONS) {
    const full = path.join(rootDir, icon.rel);
    if (!fs.existsSync(full)) continue;
    const dims = readPngDimensions(full);
    if (!dims || dims.width !== icon.size || dims.height !== icon.size) {
      violations.push({
        rule: 'asset-dimensions',
        file: icon.rel,
        message: `Expected ${icon.size}x${icon.size} PNG; regenerate with node scripts/generate-icons.mjs.`,
      });
    }
  }

  const screenshotsDir = path.join(rootDir, 'docs/screenshots');
  if (fs.existsSync(screenshotsDir)) {
    for (const file of fs.readdirSync(screenshotsDir)) {
      if (!file.endsWith('.png')) continue;
      const full = path.join(screenshotsDir, file);
      const dims = readPngDimensions(full);
      if (!dims || dims.width !== 1280 || dims.height !== 800) {
        violations.push({
          rule: 'asset-dimensions',
          file: `docs/screenshots/${file}`,
          message:
            'Screenshots must be 1280x800 PNGs captured via scripts/capture-screenshots.mjs.',
        });
      }
    }
  }

  // 10. No hardcoded personal filesystem paths in tracked source/scripts/docs
  const personalPathRe = /\/Users\/[A-Za-z0-9._-]+\/|C:\\\\Users\\\\[A-Za-z0-9._-]+\\\\/;
  for (const dir of ['src', 'entrypoints', 'scripts', 'tests']) {
    for (const filePath of listFilesRecursive(path.join(rootDir, dir), ['.ts', '.js', '.mjs', '.ps1'])) {
      const rel = path.relative(rootDir, filePath);
      if (rel === 'scripts/check-repo.ts' || rel === 'tests/check-repo.test.ts') continue;
      const text = fs.readFileSync(filePath, 'utf8');
      if (personalPathRe.test(text)) {
        violations.push({
          rule: 'no-personal-paths',
          file: rel,
          message:
            'Do not commit hardcoded personal paths (/Users/... or C:\\Users\\...). Derive paths from import.meta.url, process.cwd(), or CLI args.',
        });
      }
    }
  }

  return violations;
}

function isDirectCliRun(): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  return import.meta.url === pathToFileURL(path.resolve(arg)).href;
}

if (isDirectCliRun()) {
  const violations = runRepoChecks(process.cwd());
  if (violations.length === 0) {
    console.log('Repo checks passed (0 violations).');
    process.exit(0);
  }
  console.error(`Repo checks failed with ${violations.length} violation(s):`);
  for (const v of violations) {
    console.error(`  [${v.rule}] ${v.file}: ${v.message}`);
  }
  process.exit(1);
}
