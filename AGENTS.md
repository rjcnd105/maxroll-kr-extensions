# Agent Guide

Run the same verification command locally that CI runs before committing:

```bash
pnpm check && pnpm typecheck && pnpm test && pnpm audit:coverage --min-coverage 100 && pnpm build
```

## Rule Table

| Rule | Enforced By |
| :--- | :--- |
| Keep `NUM_TOKEN_RE`, `normalizeText`, and `ownString` single-sourced in `src/core/skeleton.ts`; never duplicate them in `scripts/sync-poe2db.ts` or `src/core/*`. | Architecture (`src/core/skeleton.ts`) + `pnpm check` (`single-skeleton-source`) |
| Never index plain dictionary records directly in `src/core/*`; use `ownString()` to prevent `Object.prototype` hits (`toString`, `constructor`, `__proto__`). | `pnpm check` (`prototype-safe-lookup`) + `tests/translator.test.ts` |
| Never mention `poe2db` in user-facing files (`README.md`, `CHROMEWEBSTORE.md`, `wxt.config.ts`, `package.json` metadata, popup UI). | `pnpm check` (`no-external-source-branding`) |
| Restrict extension loading strictly to `https://maxroll.gg/*` and keep non-`/poe2` routes `dormant`. | `pnpm check` (`strict-maxroll-match`) + `tests/dom-translator.test.ts` (`isPoe2Route`) |
| Never reference `secrets.*` inside GitHub Actions `if:` expressions; pass secrets via `env:` and check inside `run:`. | `pnpm check` (`no-workflow-secrets-in-if`) |
| Never use `innerHTML`, `outerHTML`, `eval`, `new Function`, or `.then()` chains in `src/` or `entrypoints/`. | `pnpm check` (`mv3-runtime-safety`) |
| Verify remote dictionary chunks with SHA-256 and validate `sender.id === chrome.runtime.id` in `entrypoints/background.ts`. | `pnpm check` (`remote-dict-integrity`, `runtime-sender-check`) |
| Keep `scripts/install-windows-autoupdate.ps1` safe for `irm ... \| iex` (guard empty `$PSScriptRoot` and validate `-Repo` / `-AssetName`). | `pnpm check` (`ps1-remote-safe-root`, `ps1-input-validation`) |
| Preserve `<br>` line breaks inside `.poe2-lc`, watch `#uitools-tooltip-root`, and cover skill/support/Genesis Tree selectors and stats at 100% suite coverage. | `tests/dom-translator.test.ts` + `tests/real-dict.test.ts` + CI `pnpm audit:coverage --min-coverage 100` |
| Capture `1280x800` screenshots only through `scripts/capture-screenshots.mjs` (never commit screenshots with floating streams/ads or logged-in account UI). | `scripts/capture-screenshots.mjs` + `pnpm check` (`asset-dimensions`); visual review required before committing PNG changes |
| Never commit hardcoded personal paths (`/Users/...`, `C:\Users\...`) in scripts, source, or tests. | `pnpm check` (`no-personal-paths`) |
