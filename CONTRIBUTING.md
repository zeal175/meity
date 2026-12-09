# Contributing to AthleteVision

## Setup

```bash
cp .env.example .env.local
npm ci
npm run dev
```

## Quality gates

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test
npm run check
```

CI runs the same suite on every push and pull request (see `.github/workflows/ci.yml`).

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

- `feat: …` new user-facing capability
- `fix: …` bug fix
- `docs: …` documentation only
- `chore: …` tooling, deps, CI
- `refactor: …` internal restructuring without behaviour change
- `test: …` tests only
- `perf: …` performance

Commitlint enforces this locally via Husky (`commit-msg` hook).

## Security

- Never commit keystores (`*.jks`, `*.keystore`), `keystore.properties`, or `.env.local`.
- Demo credentials belong in environment variables (see `.env.example`), not in source.
- Prefer `npm audit` / Dependabot PRs for dependency hygiene.

## Releases

Tag releases as `vMAJOR.MINOR.PATCH` and update `CHANGELOG.md`.
