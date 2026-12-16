import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runRepoChecks } from '../scripts/check-repo';

const tempDirs: string[] = [];

function makeTempRepo(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxroll-check-repo-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('scripts/check-repo.ts structural guard', () => {
  it('passes cleanly on the current repository', () => {
    expect(runRepoChecks(process.cwd())).toEqual([]);
  });

  it('catches external poe2db branding in user-facing files (past mistake 8a2b78a)', () => {
    const dir = makeTempRepo({
      'README.md': '# Maxroll PoE2 한국어 번역기 (poe2db)\n',
      'wxt.config.ts': "export default { manifest: { description: 'using poe2db.tw/kr/' } };",
    });
    const rules = runRepoChecks(dir).map((v) => `${v.rule}:${v.file}`);
    expect(rules).toContain('no-external-source-branding:README.md');
    expect(rules).toContain('no-external-source-branding:wxt.config.ts');
  });

  it('catches secrets.* in GitHub Actions if: expressions (past mistake 06f350a)', () => {
    const dir = makeTempRepo({
      '.github/workflows/ci.yml':
        "jobs:\n  pub:\n    steps:\n      - if: ${{ vars.CWS_EXTENSION_ID != '' && secrets.CWS_CLIENT_ID != '' }}\n",
    });
    const violations = runRepoChecks(dir);
    expect(violations.some((v) => v.rule === 'no-workflow-secrets-in-if')).toBe(true);
  });

  it('catches non-maxroll content script matches', () => {
    const dir = makeTempRepo({
      'entrypoints/content.ts': "export default defineContentScript({ matches: ['<all_urls>'] });",
    });
    const violations = runRepoChecks(dir);
    expect(violations.some((v) => v.rule === 'strict-maxroll-match')).toBe(true);
  });

  it('catches raw prototype-unsafe dictionary indexing in src/core (past mistake d27d220)', () => {
    const dir = makeTempRepo({
      'src/core/translator.ts': 'const x = this.names.exact[lower];',
    });
    const violations = runRepoChecks(dir);
    expect(violations.some((v) => v.rule === 'prototype-safe-lookup')).toBe(true);
  });

  it('catches duplicated NUM_TOKEN_RE or normalizeText in scripts/sync-poe2db.ts', () => {
    const dir = makeTempRepo({
      'scripts/sync-poe2db.ts': 'const NUM_TOKEN_RE = /\\d+/g;\nfunction normalizeText(s: string) { return s; }',
    });
    const violations = runRepoChecks(dir);
    expect(violations.some((v) => v.rule === 'single-skeleton-source')).toBe(true);
  });

  it('catches unguarded $PSScriptRoot in install-windows-autoupdate.ps1 (past mistake d27d220)', () => {
    const dir = makeTempRepo({
      'scripts/install-windows-autoupdate.ps1': "$s = Join-Path $PSScriptRoot 'windows-sync.ps1'",
    });
    const rules = runRepoChecks(dir).map((v) => v.rule);
    expect(rules).toContain('ps1-remote-safe-root');
    expect(rules).toContain('ps1-input-validation');
  });

  it('catches missing SHA-256 verification and sender check in background.ts (past mistake d27d220)', () => {
    const dir = makeTempRepo({
      'entrypoints/background.ts': 'chrome.runtime.onMessage.addListener((m, _s, r) => { r({}); });',
    });
    const rules = runRepoChecks(dir).map((v) => v.rule);
    expect(rules).toContain('remote-dict-integrity');
    expect(rules).toContain('runtime-sender-check');
  });

  it('catches innerHTML, eval, and .then() chains in extension runtime code', () => {
    const dir = makeTempRepo({
      'src/dom/bad.ts': 'el.innerHTML = x; fetch(u).then(r => r.json());',
    });
    const violations = runRepoChecks(dir);
    expect(violations.filter((v) => v.rule === 'mv3-runtime-safety').length).toBe(2);
  });

  it('catches hardcoded personal paths in scripts or source files', () => {
    const dir = makeTempRepo({
      'scripts/bad.mjs': "const root = '/Users/alice/project';",
    });
    const violations = runRepoChecks(dir);
    expect(violations.some((v) => v.rule === 'no-personal-paths')).toBe(true);
  });
});
