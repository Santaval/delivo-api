# AGENTS.md

## Architecture

DDL / Clean Architecture with 4 layers. Dependency direction: **domain → application → infrastructure → presentation**.

- `src/domain/{model}/` — entities, value objects, repository interfaces
- `src/application/{model}/` — service interfaces + implementations, errors
- `src/infrastructure/{model}/` — Prisma repositories, mappers; `src/infrastructure/prisma/` for DB client
- `src/presentation/{model}/` — controllers, routes, validators (Zod), request/response DTOs, mappers
- `src/dependencyInjection/container.ts` — manual DI wiring (no framework)

New models must follow the conventions in `.github/instructions/ddd-*-layer.instructions.md`.

## Prisma (non-standard paths)

- Schema: `src/infrastructure/prisma/schema.prisma`
- Migrations: `src/infrastructure/prisma/migrations`
- Generated client: `src/infrastructure/prisma/generated/` (gitignored)
- Config: `prisma.config.ts` at repo root defines these paths

After schema changes, regenerate:
```
npx prisma generate
```

## Database

MariaDB (not MySQL, not MongoDB). Uses `@prisma/adapter-mariadb`. Connection config in `src/infrastructure/core/config/keys/mysql.ts`.

Required env vars (see `.env.example`): `DATABASE_URL`, `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_PORT`, `JWT_SECRET`, `RESEND_API_KEY`, `MAIL_FROM`.

## Commands

- `npm run dev` — nodemon + ts-node (entry: `src/presentation/server.ts`)
- `npm run build` — `tsc && tsc-alias` (resolves `@/*` path aliases)
- `npm run start` — runs built JS with tsconfig-paths (production debugging)
- `npm run start:prod` — runs built JS directly (Docker CMD)

No test, lint, or typecheck scripts are configured.

## Path Aliases

`@/*` → `src/*` (configured in `tsconfig.json`, resolved at build by `tsc-alias`).

## Auth

API auth uses JWT (`src/presentation/auth/middlewares/jwtAuth.ts`). Extracts `Bearer` token from `Authorization` header, sets `req.user`. Routes apply `jwtAuth` middleware as needed. Google OAuth for login flow.

## Test login (App Store / Play review)

`POST /api/v1/auth/test-login` exists because Apple and Google require a working demo account
for app review, and this app has no email/password login otherwise (only Google/Apple OAuth,
which reviewers cannot exercise as themselves). Credentials live entirely in env vars
(`TEST_LOGIN_ENABLED`, `TEST_LOGIN_EMAIL`, `TEST_LOGIN_PASSWORD`) — there is no password column
on `User` and no migration; the service (`TestLoginService`,
`src/application/auth/services/implementations/TestLoginService.ts`) compares the submitted
email/password against the configured ones with `crypto.timingSafeEqual` and never reveals
whether the email exists.

The route is only mounted when `TEST_LOGIN_ENABLED === "true"` (`auth.route.ts`); with the flag
unset or false, `POST /api/v1/auth/test-login` 404s rather than existing-but-rejecting. `env.ts`
fails fast at boot if the flag is on but the email/password are missing or the password is
shorter than 16 characters, and prints a loud warning banner on every boot while the flag is on.
The route is additionally rate-limited (10 attempts / 15 min per IP,
`src/presentation/core/middlewares/rateLimit.ts`), and every successful login is logged
(IP only, never the password).

On first login, the account is seeded once with a demo company, clients, products and orders
(`TestAccountSeeder`) so reviewers see a populated app; from then on it is a completely ordinary
user with the 50 welcome credits — same `jwtAuth`, `requireCompanyId` and `requireCompanyRole`
checks and the same credit debit on `POST /orders` as any other account, no special role or bypass.

**Operating rule: turn it on for submission, turn it off as soon as the app is approved.** This
is not a product feature — see the submission checklist on issue #37 for the exact steps.

## Billing

Billing is pay-per-bill and credits are per `Company`, not per user. One issued `ClientBill`
costs 1 credit; every new company gets 50 welcome credits in the same transaction as the company
itself (`PrismaCompanyCreationUnitOfWork`), companies predating credits were backfilled by the
`20261118161000_backfill_welcome_credits` data migration, and credits never expire. Clients,
products, routes and drivers are unlimited. The balance is a cache (`CreditBalance`) of the
append-only `CreditLedgerEntry`; amounts, the overdraft floor (-5) and the credit packs live in
code in `src/application/credits/CreditPolicy.ts`. `POST /orders` debits through a conditional
`UPDATE` inside the bill's transaction (`IBillIssuingUnitOfWork`), never through a pre-check
middleware (it would race), and answers **HTTP 402** `INSUFFICIENT_CREDITS` when the floor would
be crossed — the API never blocks silently, the client owns the buy-credits UX. See
`docs/billing.md`.

RevenueCat's `app_user_id` MUST still be the `companyId` — the mobile client passes the
organization id as the app user id when starting a purchase; this stays safe for consumable
packs because a grant is keyed by the store transaction id and never moves. Webhook events
(`POST /api/v1/billing/webhooks/revenuecat`) are unauthenticated by JWT — there is no
`jwtAuth`/`requireCompanyId` on that route — and are instead verified server-to-server against
the `REVENUECAT_WEBHOOK_AUTH` shared secret in the `Authorization` header
(`src/infrastructure/billing/providers/RevenueCatProvider.ts`). The provider is abstracted behind
`IPaymentProvider` (`src/domain/billing/providers/`) so a future Tilopay adapter can be added
without touching application code. `NON_RENEWING_PURCHASE` grants the pack's credits and a
store-refund `CANCELLATION` (`cancel_reason = CUSTOMER_SUPPORT`) takes them back
(`CreditPurchaseService`); idempotency comes from the unique `providerTransactionId` (refunds use
`refund:<transaction_id>`), and sandbox purchases are granted and tagged with `environment`.

Credit balance and history: `GET /billing/credits` and `/billing/credits/ledger` (JWT +
`requireCompanyId` + `requireCompanyMembership`, any role). There is no platform-admin role, so
support adjustments (`POST|GET /api/v1/admin/companies/:companyId/credits`) are guarded by the
shared `ADMIN_API_KEY` env var in the `x-admin-key` header (`requireAdminKey`: sha256 digests
compared with `crypto.timingSafeEqual`, 401 when the key is unset, rate limited 10/15 min per IP,
key never logged; `env.ts` requires at least 32 characters when set).

Optional env vars: `ADMIN_API_KEY`, `REVENUECAT_WEBHOOK_AUTH` (must match the `Authorization` header configured in
the RevenueCat dashboard; when unset the webhook fails closed and rejects everything),
`REVENUECAT_API_KEY`, `BILLING_ACCEPT_SANDBOX` (`true` on dev/staging so sandbox purchases grant credits; false/unset in production ignores them).

## Outcomes

An outcome (expense) is a `SupplierBill`. Its `supplierId` is required: when the user picks no
supplier it goes to the company's **anonymous supplier** (`isAnonymous = true`, stored name
`ANONYMOUS_SUPPLIER_NAME` = `Proveedor anónimo`; clients translate the label from the flag).
Every company has exactly one. New companies get it in the same transaction as the company
(`CompanyService.create` via `PrismaCompanyCreationUnitOfWork`, which `TestAccountSeeder` also
goes through); existing ones were backfilled by the `20261223060000_add_outcomes_schema`
migration. Resolve it with `ISupplierRepository.findAnonymousByCompany`, which creates it if it
is ever missing.

## Account deletion

`DELETE /api/v1/me` is JWT-authenticated, rate-limited (5 / 15 min per IP), and accepts an
optional body `{ appleAuthorizationCode?: string }` (sent only by the iOS client, see #43).
The response is **204** with no body; no `try/catch` in the controller — service-level
`UserNotFoundError` etc. propagate via `asyncHandler` to the central `errorHandler`.

### Transactional core (issues #40, #41)

The DB deletion runs in ONE transaction via `UserDeletionUnitOfWork`
(`src/infrastructure/users/unitsOfWork/PrismaUserDeletionUnitOfWork.ts`):

1. Load the user; throw `UserNotFoundError` (404) if missing.
2. For each `UserCompany` membership, reuse `CompanyMember.isLastOwner(member, members)`:
   - **Sole OWNER** → `CompanyRepository.deleteWithAllData(companyId)`, which cascades in
     leaf→root topological order with raw `deleteMany` (bypassing the `Client`/`Product`
     soft-delete filters, otherwise their `deletedAt: null` rows would survive and the final
     `company.delete()` would hit `ON DELETE RESTRICT`).
   - Otherwise → `CompanyMemberRepository.remove(userId, companyId)` (the company stays).
3. `RouteRepository.unassignDriverFromAll(userId)` (`Route.driverId -> null` for routes in
   companies that survive), then `userRepository.delete(userId)` last.

`deletedCompanyIds` and `unlinkedCompanyIds` are returned in `AccountDeletionResult`, along
with `email`/`name` captured **before** the user row is deleted (the confirmation email needs
a recipient).

### Best-effort side effects (issue #43) — after the commit

`AccountDeletionExternalCleanup` runs three provider side effects AFTER the transaction
commits. Each is isolated in its own `try/catch` so a provider outage never throws back to the
client, never returns 5xx, and never reverts the deletion:

1. **Apple Sign In token revocation** (App Review 5.1.1(v)) via
   `AppleOAuthProvider.revokeToken(appleAuthorizationCode)` (direct `/auth/revoke`, no token
   exchange). Requires `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`;
   silently skips (one `console.warn`) when unset, so a Google user (no `appleAuthorizationCode`
   in the body) or an unconfigured deployment is unaffected. `GoogleOAuthProvider.revokeToken`
   is a logged no-op because the server never stores Google tokens.
2. **RevenueCat subscriber deletion** for each `deletedCompanyIds` entry via
   `IPaymentProvider.deleteSubscriber(companyId)` (the `app_user_id === companyId` convention).
   The local credit rows (`CreditBalance`, `CreditLedgerEntry`) were already deleted inside the
   transaction by `deleteWithAllData`, but the provider side still holds the subscriber and would otherwise
   keep sending webhooks. Requires `REVENUECAT_API_KEY`; silently skips when unset. Idempotent
   (200/204/404 all treated as success).
3. **Confirmation email** via `AccountDeletionEmailSender` (HTML + plain text, es-CR) to the
   pre-deletion email. A Resend outage is logged, not surfaced.

### Webhook hardening

`CreditPurchaseService.applyEvent` looks up the company first and **ignores** (log +
HTTP 200) events whose `companyId` no longer exists. Without this guard, a late purchase or
refund webhook for a deleted company would insert a ledger row against a missing `company.id`
→ FK RESTRICT throw → 500 → RevenueCat retries the webhook forever. The guard keeps the
endpoint returning 200 and writes nothing. Unknown product ids are acknowledged with 202.

### Optional env vars

`APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` — none use
`required()`; a deployment without them still boots, and only Apple token revocation at
`DELETE /me` is skipped. `REVENUECAT_API_KEY` is the same — it was already optional and is now
consumed by `deleteSubscriber`.

### App review checklist

- Where the reviewer sees it in the app: **Settings → Cuenta → Eliminar cuenta**. The user
  taps it, confirms, the iOS client requests a fresh Apple authorization code, sends
  `DELETE /api/v1/me` with `{ appleAuthorizationCode }`, and signs the user out on 204.
- How the reviewer reproduces it: log in via the test-login route (see the "Test login"
  section above) — reviewers cannot exercise Google/Apple OAuth as themselves — then
  Settings → Cuenta → Eliminar cuenta. A later `GET /api/v1/me` with the same token returns
  404 "Usuario no encontrado".

## Members

Every user has a unique 6-digit numeric **member code** (`User.memberCode`, `CHAR(6)`, nullable +
`@unique`; leading zeros allowed). It is the handle a company owner/admin will use to add that user
as a member. It replaced the former email invitation flow.

- Generated with `crypto.randomInt` (`CryptoMemberCodeGenerator`) — never `Math.random`. Collisions
  are resolved by the DB unique index: `PrismaUsersRepository.setMemberCode` maps `P2002` to
  `MemberCodeTakenError`, and `MemberCodeService.assignNewCode` retries up to 5 times before
  throwing `MemberCodeGenerationError` (500).
- Assigned at sign-up by `UserService.create` (covers Google, Apple and test-login). Existing users
  without a code are lazily backfilled by `MemberCodeService.ensureMemberCode` in `GET /auth/me`,
  the Google/Apple/test logins and `GET`/`PUT /me`.
- `PrismaUserMapper.toPersistence` deliberately does NOT write `memberCode`; only `setMemberCode`
  does, so generic create/update can never null it out.
- The code is returned only in the user's own payload (`UserResponse.memberCode`: login responses,
  `GET /auth/me`, `GET`/`PUT /me`). NEVER add it to `MemberResponse` or any other user's data.
- `POST /api/v1/me/member-code/regenerate` (JWT, rate-limited 5 / hour per IP) assigns a new code,
  invalidating the old one, and returns `200 { "memberCode": "012345" }`.
- `POST /api/v1/companies/:companyId/members` with `{ code, role }` (`role` is `ADMIN` or
  `DEALER`, never `OWNER`) adds the user owning that code as a member and returns
  `201 MemberResponse`. Only OWNER/ADMIN may call it (`requireCompanyRole` +
  `CompanyMemberService.addMemberByCode`). Whitespace in `code` is stripped; unknown code -> 404
  `MemberCodeNotFoundError` ("No existe un usuario con ese código", generic on purpose), already a
  member -> 409. Drivers (`DEALER`) are unlimited. A best-effort "you were added" email is sent to the new member; failures are only logged.
- Abuse protection: rate-limited to 10 attempts / 15 min **per acting user** (not per IP; keyed by
  `add-member:<userId>` via `rateLimit`'s `keyGenerator`). The limiter runs before the handler, so
  404 lookups count, which blunts enumeration of the 6-digit space. The counter is per-process.
  Failed lookups are logged with the acting user id and company id only — NEVER the code.
- `DELETE /api/v1/companies/:companyId/members/me` lets any member (OWNER, ADMIN or DEALER) leave
  a company; returns `204`. JWT only: deliberately NO `requireCompanyRole`, and declared before
  `/members/:userId` so `me` is never parsed as a user id. `CompanyMemberService.leaveCompany`:
  not a member -> 404 `MemberNotFoundError`; sole OWNER -> 409 `CannotRemoveLastOwnerError`
  (`CompanyMember.isLastOwner`; they must transfer ownership or delete the account first);
  otherwise the user's non-`COMPLETED` routes in that company are unassigned first
  (`IRouteRepository.unassignDriverInCompany`, `driverId -> null`) and then
  `remove(userId, companyId)`. `removeMember` unassigns the same way.

Endpoints are documented in `docs/api.md`.

## Route drivers

`Route.driverId` (nullable FK to `User`, `ON DELETE SET NULL`) is the user who will deliver the route.
`RouteService.assignDriver` / `create` validate that the driver is a `DEALER`/`ADMIN`/`OWNER` member of the
route's company (422 `InvalidRouteDriverError`), and a `COMPLETED` route cannot change driver (409).
`PATCH /api/v1/routes/:id/driver` with `{ driverId: uuid | null }` (re)assigns; `GET /api/v1/routes?driverId=me|<uuid>`
filters. The routes router requires `jwtAuth`. See `docs/api.md`.

## Route optimization fallback

`POST /routes/:id/start` optimizes through `FallbackRouteOptimizationProvider`: Google Route Optimization first, and on any
error the OSRM `trip` service (`OsrmRouteOptimizationProvider`, `src/infrastructure/routes/providers/`) on `OSRM_BASE_URL`
(optional; defaults to the rate-limited public demo server, self-host it for regular use). OSRM has no traffic and ignores time
windows; its polyline uses Google's encoding, so clients are unaffected. See `docs/route-optimization.md`.

## Live driver location

While a route is `STARTED`, its driver (`Route.driverId`) reports their position and OWNER/ADMIN members of the
company watch it live. Full contract in `docs/live-tracking.md`.

- Ingest: `POST /api/v1/routes/:id/location` `{ locations: [1..50 points] }` -> `204` (rate limit 60/min per user).
  `RouteLocationService.report`: 404 route missing, **403** caller is not the `driverId`, **409** route not `STARTED`
  (the app uses it to stop sending); stale (`recordedAt` <= stored) and throttled (< 3 s per route) points are silently
  ignored; otherwise upsert into `RouteDriverLocation` (latest position only, no history) and publish.
- Read: `GET /routes/:id/location` (`200` location or `null`) and SSE `GET /routes/:id/location/stream`
  (events `location`, `cleared`, `finished`; ping comment every 25 s). Allowed: the driver or OWNER/ADMIN of the route's
  company, otherwise 403. Bearer header only (no `?token=`). `RouteResponse.driverLocation` is only filled for those same callers.
- Fan-out: `ILocationBroadcaster` (`src/domain/routes/providers/`) with `InMemoryLocationBroadcaster` (single instance
  only; swap for Redis to scale horizontally). The SSE handler authorizes BEFORE flushing headers (errors stay normal JSON)
  and cleans up interval + subscription on `res` `close`.
- Privacy: the row is deleted when the route finishes (`RouteService.finish`, publishes `finished`) and when the driver
  changes (`assignDriver`, publishes `cleared`); it is also removed by `ON DELETE CASCADE` with the route.
- `server.ts` raises `keepAliveTimeout`/`headersTimeout` above typical proxy idle timeouts; SSE sockets disable their idle timeout.

## Key Quirks

- Express **5.x** (not 4) — response methods may differ from 4.x patterns
- Some value object files have typos (e.g., `valouObject.ts`) — match existing naming when editing
- `prisma.config.ts` uses `dotenv/config` import for env loading
- All API routes mounted under `/api/v1`
- `requireCompanyId` middleware parses company context from requests