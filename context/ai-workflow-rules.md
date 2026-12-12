# AI Workflow Rules (Backend)

## Context Routing

Always read `AGENTS.md`, then read the `context/` files relevant to the task:

- Product purpose, roles, scope, or domain terminology: `context/project-overview.md`
- Current runtime behavior, verified endpoints, bugs, or test status: `context/current-state.md`
- NestJS modules, Prisma schema, auth/data flow: `context/architecture.md`
- TypeScript, NestJS, Prisma, security, or verification conventions: `context/code-standards.md`
- Historical decisions and trade-offs: `context/decision-log.md`
- Completed work, blockers, and next steps: `context/progress-tracker.md`
- Future phased roadmap: `context/vision-road.md`

## Scope & Verification

- Keep changes focused on the requested task and keep planned features separate from implemented behavior.
- Never claim endpoints, guards, or tests work without running them; label unchecked items as `unverified`.
- Run `npx tsc --noEmit`, `npx tsc -p tsconfig.build.json`, and `npm run test:smoke` after backend changes.
- Update only the affected `context/` files in the same task and report updated files + verification results.
