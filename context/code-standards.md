# Code Standards (Backend)

## TypeScript & NestJS

- Target `ES2021` CommonJS with decorators enabled (`strictNullChecks: true`, `noImplicitAny: false`). Prefer explicit types on new code.
- Organize cohesive domains into NestJS modules (`*.module.ts`, `*.controller.ts`, `*.service.ts`, `dto/*.dto.ts`) registered in `src/app.module.ts`.
- Validate request bodies with `class-validator` DTOs; global `ValidationPipe` enforces `whitelist: true` and `transform: true`.
- Document endpoints with `@nestjs/swagger` decorators (`@ApiTags`, etc.).
- Access PostgreSQL exclusively through the global `PrismaService`.
- Protect all non-login endpoints with `@UseGuards(JwtAuthGuard, RolesGuard)` and `@Roles(...)`.
- Use `toLocalDateString` (`src/common/utils/date.util.ts`) for local `YYYY-MM-DD` dates.
- Never embed secrets, `JWT_SECRET`, or credentials in source control.

## Prisma Migrations

- Never use `prisma db push --force-reset` on populated databases.
- Use `npx prisma migrate dev --name <change>` in development to generate incremental `.sql` migrations, and `npx prisma migrate deploy` for deployment.

## Verification

- `npx tsc --noEmit`
- `npx tsc -p tsconfig.build.json` (avoids Windows `EBUSY` on `dist/` from `nest build` when handles exist)
- `npm run test:smoke` (`scripts/smoke-test.mjs`)
