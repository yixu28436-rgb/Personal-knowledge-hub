# Security policy

Personal Knowledge Hub is a **local-first** plugin that handles personal
documents and runs as a Cordis **Host plugin** in DeepSeek Harness. Host
plugins are not sandboxed by the plugin system; install and review the code
before enabling it on a machine with sensitive data.

## Data and network behavior (phase 1)

- All documents, extracted text, metadata and backups stay in the local data
  root (`$DSH_HOME/knowledge-hub` by default). The plugin does not send data to
  external services or telemetry endpoints in phase 1.
- The browser talks only to same-origin `/api/pkh/*` routes. Those routes sit
  behind Harness's `/api` browser authentication and owner check.
- No API keys, passwords or credentials are stored by this plugin in phase 1.
  Future AI features must use Harness `ctx.credentials` and explicit consent per
  external call; do not put secrets in configuration, the database or issues.
- Raw original files are write-protected at the application layer; deletion
  goes through the recycle bin, double confirmation and a one-time Host ticket.

## Reporting a vulnerability

Please **do not** open a public issue containing exploit details, personal
documents, API keys, access tokens or full local paths.

Use GitHub's private vulnerability reporting / Security Advisories for this
repository, or contact the maintainers through the repository's listed
contact. Include:

- affected version/commit and DSH/Harness version,
- impact and required conditions,
- minimal reproduction with synthetic data,
- suggested fix if known.

Never attach a real knowledge-base database, backup archive, `.credentials`
file or browser cookie. Redact tokens and local paths before sharing logs.

## Scope notes

- Threat model, trust boundaries and implemented protections are described in
  [`docs/architecture.md`](docs/architecture.md).
- Phase 2+ AI extraction, embedding and external model calls are not part of
  this phase and must be reviewed separately before enabling.
- If you find that data is written outside the configured data root or leaves
  the host unexpectedly, treat it as a security issue and report it privately.
