# Contributing

Thanks for considering a contribution. This project is a local-first DeepSeek
Harness Web plugin. Phase 1 deliberately uses **zero npm runtime dependencies**
and a zero-build-tool client pipeline. Keep it that way unless a change is
agreed first.

## Before changing code

1. Read [`docs/phase1-contract.md`](docs/phase1-contract.md) and
   [`docs/architecture.md`](docs/architecture.md).
2. Use Node 24 (the project relies on built-in `node:sqlite`).
3. Do not add real user documents, credentials, tokens, backups or local
   absolute paths to the repository. Tests must use temporary data roots under
   `os.tmpdir()`.
4. Phase 1 has no AI calls, telemetry or external network at runtime. New
   external/model dependencies need explicit maintainer approval and a privacy
   review before implementation.

## Development checks

```bash
npm test                              # node --test test/*.test.js
node scripts/check.mjs                # static/security/build consistency checks
node scripts/build-client.mjs --check  # client.js must match client-src
```

If you change files under `client-src/`, run:

```bash
node scripts/build-client.mjs
```

Do not edit `client.js` by hand. For Host code, keep the modules testable
without a real Cordis context (`createApp({ ctx, config })`). Do not import
`@deepseek-ai/*` or npm packages at runtime: local linked plugins cannot
resolve them reliably; use Node built-ins and Cordis `ctx` services.

Optional UI smoke: see [`test/README.md`](test/README.md). It is not part of the
default suite and must not become a runtime dependency. Do not commit
screenshots or logs containing personal data.

## Pull requests

- Explain behavior, privacy/security impact, and tests run.
- Keep user-visible text Chinese-first and route chrome through the locale
  dictionary (English fallback is welcome).
- Update relevant docs under `docs/` when behavior, setup or boundaries change.
- Do not weaken owner checks, path containment, raw-file immutability, recycle
  bin/purge confirmation, or the "AI must not modify raw files" boundary.
- By contributing you agree that your changes are licensed under the project's
  MIT License.
