# AGENTS.md

## Purpose

This file defines the working rules for **`Hinthar-core-backend/`** (NestJS 11 + Prisma 6 + PostgreSQL REST API for the Hinthar School Platform).

Detailed product, architecture, standards, decisions, and runtime state belong in `context/` and should not be duplicated here.

## Context Files

Read the `context/` files relevant to the task before making meaningful changes:

- `context/project-overview.md`: intended product purpose, users, scope, and domain terminology
- `context/current-state.md`: verified runtime behavior, live endpoints, known defects, and unverified areas
- `context/architecture.md`: tech stack, NestJS module structure, Prisma schema, and integration boundaries
- `context/code-standards.md`: TypeScript, NestJS, Prisma, security, and verification conventions
- `context/decision-log.md`: dated architectural and product decisions with reasons and consequences
- `context/progress-tracker.md`: completed work, active work, blockers, and next steps
- `context/ai-workflow-rules.md`: task routing, scope discipline, and post-task documentation workflow
- `context/vision-road.md`: agreed backward Vision Road (target scope separate from implemented runtime)
- `context/pattern-standard.md`: normative architecture/data/API/security pattern rules, legacy exceptions, and the PR review checklist
- `docs/system-design.md`: confirmed Hinthar Super App architecture (Internal/External split, physical `Campus` + `DeliveryMode`, `StudentEnrollment`, `AuditLog`, `deletedAt`, and append-only Finance/Payroll)

## General Working Rules

- Keep changes focused on the requested outcome and preserve existing architecture/conventions.
- Keep intended or planned features strictly separate from implemented runtime behavior.
- Do not claim tests, builds, or endpoints work unless verified directly; label anything unchecked as `unverified`.
- Never commit `.env`, `JWT_SECRET` values, database credentials, or private account data.
- **Combined-Class Teacher Payroll Rule**: Teaching multiple classes at the same time (e.g., `K2B + K4`) counts as **1 combined session** (never double-counted per class) for teacher hours and `MMK` pay.

## Documentation Sync After Each Task

After each implementation task:

1. Check the final code and verification/test results.
2. Update only the `context/` files affected by that task (`current-state.md`, `progress-tracker.md`, `decision-log.md`, etc.).
3. Include documentation changes in the same task as the code changes.
4. In your final response, state which `context/` files were updated and what verification was run.

## Verification

Run inside `Hinthar-core-backend/`:

- `npx tsc --noEmit`
- `npx tsc -p tsconfig.build.json` (or `npm run build` when `dist/` is not locked)
- `npm run test:smoke`
