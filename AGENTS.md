# Guidance for AI coding agents

This repository holds two apps for LG webOS TVs: YT-X, an ad-free YouTube client written in TypeScript, and DevMode Companion, a small service that reports the Developer Mode session over the local network.
It is a public, open-source repository ([LICENSE](LICENSE)). Everything you write here, including commit messages and pull requests, is public.

## Layout

- `YT-X/`: the YouTube client ([YT-X/README.md](YT-X/README.md)). `src/` is the app, `tools/` holds the build, packaging, device and test tools with each tool's test beside it ([layout of src and tools](YT-X/README.md#layout-of-src-and-tools)), and `assets/` holds the webOS app metadata.
- `DevMode-Companion/`: the session reporter ([DevMode-Companion/README.md](DevMode-Companion/README.md), wire protocol in [PROTOCOL.md](DevMode-Companion/PROTOCOL.md)). `native/` is the Rust backend for rooted TVs; `service/` and `app/` are the JavaScript backend and pairing app for unrooted TVs.
- `.githooks/`: the git hooks and their checks.
- `.github/`: workflows, Dependabot, the `main` branch ruleset (`rulesets/branch-main.json`).

## Toolchain

- Node.js: `.nvmrc`, and `engines` in `YT-X/package.json`, which `YT-X/.npmrc` enforces (`engine-strict`).
- YT-X dependencies: `cd YT-X && npm ci --ignore-scripts`, as CI does. `YT-X/.npmrc` fails an install when a dependency has install scripts that are not on the `allowScripts` list in `YT-X/package.json`.
- Rust: `rust-version` and `edition` in `DevMode-Companion/native/Cargo.toml`. The crate uses the standard library only, and `Cargo.lock` is tracked (the checks pass `--locked`). Cross-building for the TV: [Build and test](DevMode-Companion/README.md#build-and-test).
- `DevMode-Companion/service/` has no dependencies; its tests run with `node --test`.
- The hooks also need `rustfmt`, `cargo` with clippy, and `shellcheck`.

## Checks

The git hooks are the source of truth. `.githooks/run.mjs` runs the checks listed in `.githooks/checks.mjs`. Install them once per clone with `git config core.hooksPath .githooks`.

Pre-commit, in order. Each runs only when a staged path matches its pattern:

1. **prettier** (every staged file): `node YT-X/node_modules/prettier/bin/prettier.cjs --check --ignore-unknown <files>`.
2. **workflow size** (`.yml`, `.yaml` under `.github/workflows/`): `node .githooks/check-workflow-size.mjs <files>`. GitHub ignores a workflow file over 512 KiB.
3. **eslint (YT-X)** (`.ts`, `.mts`, `.cts`, `.js`, `.mjs` under `YT-X/`): in `YT-X/`, `node node_modules/eslint/bin/eslint.js --max-warnings 0 --no-warn-ignored <files>`.
4. **stylelint (YT-X)** (`.css` under `YT-X/src/`): in `YT-X/`, `node node_modules/stylelint/bin/stylelint.mjs <files>`.
5. **syntax (DevMode-Companion)** (`.js` under `DevMode-Companion/app/` or `service/`): `node --check <file>` for each file.
6. **rustfmt** (`.rs`): `rustfmt --check --edition 2021 <files>`.
7. **shellcheck** (`DevMode-Companion/native/init/`): `shellcheck -s sh -e SC3045 <files>`.
8. **YT-X tests** (anything under `YT-X/` except Markdown): `npm test` in `YT-X/`.
9. **YT-X UI text** (`YT-X/src/`): `npm run check:text` in `YT-X/`.
10. **service tests** (`DevMode-Companion/service/`): `node --test` in that folder.
11. **cargo test** (`DevMode-Companion/native/`): `cargo test --locked --manifest-path DevMode-Companion/native/Cargo.toml`.

Pre-push, in order:

1. **YT-X type-check**: `npm run type-check` (`tsc -b`) in `YT-X/`.
2. **cargo clippy**: `cargo clippy --locked --manifest-path DevMode-Companion/native/Cargo.toml --all-targets -- -D warnings`.

- `node .githooks/run.mjs pre-push` runs the whole pre-push set by hand. Pre-commit checks run only on staged files that match their pattern.
- Run checks one at a time, in order, and stop at the first failure. Never run several at once.
- Never `git commit --no-verify`. Never set `HOOKS_ALLOW_MISSING=1` to get past a real failure: it is only for a tool that is genuinely not installed, and you must say which check you skipped.
- The full YT-X gate is `npm run lint:all` and `npm run verify` in `YT-X/` ([Quality gates](YT-X/README.md#quality-gates)).
- CI: `code-quality.yml` runs the YT-X tests, the fhd, hd and Cobalt builds with their compatibility checks, packaging, lint, type-check, audit and prettier on pull requests, each as its own parallel job (`test-matrix`), plus a secrets scan and gap linting (markdownlint, codespell, jscpd and more). `codeql.yml` runs CodeQL for JavaScript and TypeScript. `release.yml` builds and publishes the YT-X package when a `v*` tag is pushed.
- CI never builds or tests DevMode Companion: no Rust step, no service tests. Its hooks are its only gate, so run them.

## Git and pull requests

- Conventional Commits, enforced by the commit-msg hook: `<type>(<scope>)!: <description>`. Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
- Branch from `main` and open a pull request to `main`. Never push to `main`. The ruleset allows squash or rebase merges only, and requires `shared-ci / lint`, `shared-ci / test-result` (every test leg), `shared-ci / secrets-scan`, `shared-ci / gap-linting` and `codeql / analyze (javascript-typescript)`.
- CI comes from the reusable workflows of a shared CI platform. GitHub rejects calls from a public repository to a private one, so this repository carries generated copies, `.github/workflows/shared-*.yml`. Never edit them by hand: they are regenerated when the platform releases. `code-quality.yml`, `codeql.yml` and the other callers are this repository's own.
- The shared linters are scoped to the languages a pull request changes. The YT-X test legs (`test-matrix` in `code-quality.yml`) run in full every time, Dependabot updates included. If you change a file that another project's tests read, run those tests locally.
- PR queue: this repository is public, so GitHub-hosted CI is free and every pull request gets its CI run at once. The queue still brings the oldest queued pull request (owner-authored, or with auto-merge armed) up to date with `main`, one at a time, and a green pull request that nobody merges holds up the newer ones. Nudge the queue with `gh workflow run pr-auto-update.yml`.
- A green owner-authored pull request that is never merged blocks every newer one. After the queue updates a pull request branch, do not approve the held `action_required` run: the dispatched run is the real one.

## Rules

- Public repo: no self-hosted runners; fork PRs from outside contributors need approval before CI runs.
- Do not write host names, IP addresses, runner names, TV serial numbers or the names of private repositories into any file, commit or pull request.
- Do not write secrets into any file, test, log or commit: no Developer Mode session tokens, pairing secrets or sign-in data. CI credentials live in GitHub Actions secrets. Device output stays local; `YT-X/logs/`, `YT-X/dist/` and `YT-X/.ytx-compare/` are ignored for that reason.
- Do not add a dependency without asking: no npm package in `YT-X/`, no crate in `DevMode-Companion/native/`, and no new entry in `allowScripts`.
- Do not hand-edit generated files: `YT-X/package-lock.json` (npm only), `DevMode-Companion/native/Cargo.lock` (cargo only), the vendored `.github/workflows/shared-*.yml`, and build output (`YT-X/dist/`, `YT-X/dist-native/`, `*.ipk`).
- Do not commit the Cobalt runtime or any `.ipk`. The runtime is a third-party binary pinned by URL and checksum in `YT-X/tools/native/runtime.lock.json`; change that pin only after the new runtime has been verified on a TV (see `build-runtime.yml`).
- Do not add JavaScript files to `YT-X/src/`. It is TypeScript only, and `YT-X/tools/tests/src-ts-only.test.ts` fails otherwise.
- Do not run the device scripts without asking: `deploy:*`, `launch`, `inspect`, `drive`, `logs`, `verify:device`, `verify:ytx`, `capture:identity` and `compare:tv` install or drive apps on a real TV.

## Gotchas

- `.gitattributes` forces LF (`* text=auto eol=lf`) because `.prettierrc.json` pins `endOfLine: lf`. A CRLF checkout fails the prettier check.
- The prettier check covers every staged file, Markdown and YAML included, and needs `YT-X/node_modules`, even for a change that only touches DevMode Companion.
- Pre-commit skips the YT-X tests for a Markdown-only change, but `YT-X/tools/build/doc-scripts.test.ts` checks that every `npm run <script>` named in `YT-X/README.md` exists. Run `npm test` in `YT-X/` after editing that README.
- YT-X runs on old TV browsers. A change can type-check and still fail `npm run test:compat`, which checks the built bundle's syntax floor.
- The YT-X README's Setup says `npm install`; use `npm ci --ignore-scripts` so the lock file does not change.

## Before you finish

- [ ] The pre-commit checks for your staged files pass, then `node .githooks/run.mjs pre-push`.
- [ ] For a YT-X change: `npm run lint:all` and `npm run verify` in `YT-X/`.
- [ ] For a DevMode Companion change: the cargo and service checks passed locally, because CI does not run them.
- [ ] No host name, IP address, token or private name in the diff, the commit message or the pull request.
- [ ] Your final message says what you changed and what you could not check (for example, nothing was tried on a TV).

## When to stop and ask

- A new dependency, an `allowScripts` entry or a new secret.
- Anything that touches a real TV, a release, a tag or `runtime.lock.json`.
- Changing CI workflows, the vendored `shared-*.yml` files, the ruleset, required checks or Dependabot.
- Deleting files you did not create, or anything else irreversible.
