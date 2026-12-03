# webOS Add-ons

Another take on an extended YouTube client for LG webOS TVs, and related webOS
tooling.

## Apps

| App            | Description                                          |
| -------------- | ---------------------------------------------------- |
| [YT-X](./YT-X) | Extended YouTube client for LG webOS TVs (webOS 6+). |

Each app lives in its own directory with its own `package.json`, build, and CI
expectations. See the app's README for build, install, and usage instructions.

## License

GPL-3.0-only. See [LICENSE](./LICENSE).

## Git hooks

Commits are checked locally by `pre-commit`, `commit-msg` and `pre-push` hooks; enable them once per clone with `git config core.hooksPath .githooks`.
The checks are listed in [`.githooks/checks.mjs`](.githooks/checks.mjs). A missing tool fails the hook;
set `HOOKS_ALLOW_MISSING=1` to skip it, or use `--no-verify` to bypass the hooks once.
