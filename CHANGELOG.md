# Changelog

All notable changes to AthleteVision are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- GitHub Actions CI (lint, format, typecheck, unit tests, domain checks, Docker build)
- Dependabot for npm and GitHub Actions
- ESLint + Prettier toolchain
- Vitest unit tests under `tests/`
- Structured logger and React error boundary
- Dockerfile for static web preview
- Environment-based demo credentials (no hardcoded passwords in source)

### Security

- Removed committed Android release keystore from version control
- Keystore example passwords replaced with placeholders

## [0.2.0] - 2026-11-17

- Native Android pose path for filmed tests, GPU/CPU selection, iOS setup script

## [0.1.0] - 2026-11-01

- Initial AthleteVision Capacitor + Next.js assessment battery
