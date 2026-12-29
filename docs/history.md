# Stampy Roadmap

The full picture, from the current branch through to a deployed v1. Phases are sequential; items inside a phase are roughly ordered. Anything not in the current phase goes to the Backlog, not into the branch.

_Last updated: 2026-12-20_

**v1 goal:** walk near a saved vendor on an Android phone and receive a push notification about the cards you have there, backed by a deployed AWS stack.

**Sequence:** finish check-in, then auth, then event integrity hardening, then Google login, then locations (design, then build), then push delivery (backend), then the mobile app, then AWS deployment.

---

## Done

- Schema, CRUD API (users, businesses, locations, stamp cards, gift cards)
- Event-sourced stamp and gift card state, derived via `SUM()`; idempotent, transactional event processing (`request_id`); overflow card creation
- `users.timezone` (column, model, DAO, validation)
- Notification eligibility pipeline: 8 checks (Chain of Responsibility), unit tests per check
- Notification service: get by id, list by user, `POST /notifications/:id/read`
- Concurrency primitives in the DAOs: `claimNotification` (compare-and-swap), `FOR UPDATE` on preferences, `recordNotificationsSent`, executor support on `createNotification`
- Notification status (`pending` / `sent` / `failed` / `read`) typed in the model and enforced by a matching SQL CHECK, with a test that keeps the two in sync

---

## Phase 1: Check-in and notification core (done)

Branch: `feat/check-in`

- [x] **Notify transaction.** One `withTransaction`:
  1. Lock the user's preferences row (`FOR UPDATE`).
  2. Resolve the location's business and load the user's stamp and gift cards for it.
  3. Run `evaluateEligibility` per card.
  4. `claimNotification` per eligible card; on a win, include it in the message.
  5. `createNotification` (one per business per check-in), then `recordNotificationsSent`.
- [x] Pure `buildCheckInMessage` listing only eligible cards (e.g. "1 stamp card ready to be redeemed / 1 gift card with $2.54")
- [x] `POST /locations/:id/check-in`: location from the path, `user_id` from the body (until auth)
- [x] Remove `notification_time_sent` from `safeUpdates` in the stamp and gift card services, plus a test that `PATCH` ignores it
- [x] Lazy drift correction at check-in with `geo-tz`

**Decisions to hold to**

- The counter moves once per check-in, not once per card. A different local day (user's timezone) starts it at 0, matching `dailyCapCheck`.
- The preferences lock serializes check-ins but doesn't dedupe them. Dedupe comes from the card cooldown seeing the committed `notification_time_sent`, so a card with no cooldown notifies on every check-in.
- The notification row's card ids are set only when exactly one card is included.
- Write `notification_time_sent` from the JS `Date` used as `now`, never SQL `NOW()` (ms vs. µs precision breaks the compare-and-swap).
- Check-in stays synchronous for now (no EventBridge).
- Check-in resolves the timezone first, from the location's coordinates, and uses that single value for both eligibility and the daily counter's same-day check. Reading user.timezone after that point reintroduces the stale-zone bug a test caught earlier.

**Tests:** unit tests with mocked DAOs (cap stops the loop, ineligible cards skipped, lost claim adds nothing); an integration test with `Promise.all` of parallel check-ins proving one notification set and one counter increment.

---

## Phase 2: Authentication (done)

Branches: `feat/auth-jwt` first, then one branch per remaining step.

- [x] **Stampy AWS account:** dedicated `stampy-dev` account, region `ca-central-1`.
- [x] **Cognito user pool:** email sign-in, public app client (SRP/refresh, `USER_PASSWORD_AUTH` dev only, code grant + PKCE).
  - [x] `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID` are in `.env.example` (`cognitoConfig` reads only the pool ID and client ID; the region is read by the test helper)
- [x] **JWT verification** (`aws-jwt-verify`, access tokens, verifier injected so tests can fake it)
  - `token-verifier.ts` maps only token errors to 401 (allowlist). Infra failures (e.g. JWKS fetch) surface as 500s.
- [x] **Lazy user creation:** `getOrCreateUserByAuthId(sub)`, race-safe, rejects soft-deleted users with 403. `users.email` is nullable; `auth_provider_id` has a partial unique index.
- [x] **`requireAuth(request)` helper + `GET /api/v1/me`:** bearer parse, verify, get-or-create user, trimmed `UserResponse` (no `auth_provider_id`). Applied to `/me` only.
- [x] **Authenticated integration tests:** `authHeader()` in `src/__tests__/helpers/auth.ts` signs in a dedicated Cognito test user (`USER_PASSWORD_AUTH`) and caches the access token per test file. `testSeed` gives `user1` that user's `sub` as `auth_provider_id`.
- [x] **Take `user_id` from the token, not the request body**, and scope every resource to the authenticated user. One commit per slice:
  - [x] `POST /locations/:id/check-in` (user from `requireAuth`, body `user_id` ignored)
  - [x] `/users/:userId/...` routes (`requireSelf`, `toUserResponse`, preferences PATCH allowlisted)
  - [x] Cards and events, then notifications
    - [x] `/stamp-cards/:id` and `/users/:userId/stamp-cards/:cardId` (ownership in the service)
    - [x] `POST /stamp-cards` (user from the token)
    - [x] Gift cards: `/gift-cards/:id`, then `POST /gift-cards`
    - [x] Notifications: `GET /notifications/:id` and `POST /notifications/:id/read`
    - [x] Card events routes (`user_id` from the token, card ownership check)
  - [x] Businesses and locations: reads require a token; writes are not exposed over HTTP until there's an admin role
- [x] Push `feat/auth-jwt` and open the PR (merged)
- [x] **Google federated login:** Google identity provider on the pool and app client, plus the `stampy-pre-sign-up` Lambda (`src/lambdas/pre-sign-up/handler.ts`) that links a Google identity to an existing email/password profile. Verified by hand: the Google token's `sub` matches the Cognito profile's `sub` and `users.auth_provider_id`, linked on the first attempt.

**Decisions to hold to**

- Verify access tokens only. The `sub` claim is the identity, never the email.
- One person has one `sub`. Federated sign-ins are linked to the existing user, not stored as duplicates.
- Token verification is local (cached JWKS), with no per-request call to Cognito.
- Auth is a `requireAuth` helper called from routes, not Next.js middleware (handlers need the resolved `User`, and auth is checked where data is accessed).
- 401 means a bad token; anything else the verifier hits (e.g. JWKS outage) is a 500, so clients don't log users out during an AWS incident.
- A soft-deleted user is rejected on login (403). Reactivation is a documented future option.
- API responses about a user go through `toUserResponse` (allowlist), so internal fields don't leak by default.
- Account linking only happens for an allowlisted provider (Google) whose email is verified, and only to a confirmed local profile whose own email is verified, and only if exactly one profile matches. Otherwise the Lambda does nothing and Cognito creates a separate federated profile. Linking lets a federated login sign in as an existing user, so this list stays short and deliberate.
- The Lambda is deployed by hand for now (zip upload, inline IAM policy for `ListUsers` and `AdminLinkProviderForUser` scoped to the pool). Infrastructure as code comes with Phase 5.
- Apple login is not in this phase. It waits for the Apple Developer account in Phase 4.
- Integration tests use a real Cognito token, not a fake verifier, so the real verification path (JWKS, client ID, token use) is exercised. The `TEST_COGNITO_*` values live only in `.env.test`.
- Scoping rules: `/users/:userId/...` returns 401 without a token and 403 for a different user (the compare happens before any lookup, so a real user and a made-up UUID look the same). Routes addressed by resource ID return 404 for "not yours", checked in the service, so IDs can't be probed. Create routes take `user_id` from the token.
- Ownership runs before state checks (e.g. already-deleted), so a non-owner can't learn anything about someone else's card.
- `/users` has no collection routes: users are created only from a verified token (`getOrCreateUserByAuthId`), so there's no public create or list.
- Event `request_id` replays are honoured only for the same user and the same card; a different user or card reusing one gets a 400, never someone else's event.

**Backlog (from this phase)**

- Admin role, then re-add business and location writes (currently seed or DB only).
- `PATCH {}` returns a 500 on users, stamp cards and gift cards (the DAO throws a plain `Error`). Add a `ValidationError` check in each service.
- Validate `request_id` and `location_id` formats in the event services (a non-UUID `request_id` or an unknown `location_id` currently reaches Postgres and surfaces as a 500).
- Second Cognito test user: DELETE `/users/:userId` success path, the soft-deleted 403 test, and cross-user data isolation tests.
- Reuse `helpers/visibility.ts` (`insertOtherUser` and friends) in the four integration test files that still define their own `insertOther…` copies.
- `WWW-Authenticate: Bearer` header on 401 responses.
- `getOrCreateUserByAuthId` uses a placeholder `timezone: 'UTC'` and skips `validateTimezone`.
- `cognitoConfig` evaluates at import time. If `next build` fails on missing env vars, switch to a lazy `getCognitoConfig()`.
- `lib/db.ts` still reads `process.env` directly (move it into config).
- Unify `seed.ts` (dev) and `testSeed.ts` into one seed.
- No CI yet. Run `npm run check` (format, typecheck, lint, tests) before each commit.

---

## Phase 2.5: Event integrity hardening (done)

From the code audit (findings 1, 2, 3, 6). Stamp and gift card event services read state, validate, then insert without locking, so concurrent requests can both pass validation. One branch per step, in this order:

- [x] `fix/event-validation` (finding 3)
  - Stamp `quantity` must be a positive integer for `stamp_added` and `stamp_removed`, and exactly 0 for `reward_redeemed`, `card_expired`, `card_deleted` (the rule depends on event type).
  - Gift card `amount` stays a positive number for `balance_added` and `balance_redeemed`.
  - Matching `CHECK` constraints in `init.sql`, plus a constraint test per rule.
- [x] `fix/stamps-needed-validation` (not in the original plan; surfaced during validation): `stamps_needed` must be a positive integer on create, with a matching `CHECK` and the `DEFAULT 0` removed.
- [x] `fix/event-locking` (finding 1)
  - New DAO methods `lockStampCardByID` and `lockGiftCardByID`: `SELECT id FROM <table> WHERE id = $1 FOR UPDATE` (no `GROUP BY`).
  - In each event service's `run(client)`: lock, then idempotency lookup, then derived getter, then validate, then insert.
  - Catch `23505` on the `request_id` unique index and re-fetch the winner's event.
  - Compare balances in cents inside the locked path (`Math.round(x * 100)`), as the cheap fix for float error.
  - Tests: `Promise.all` of two $15 redemptions on a $20 card with distinct `request_id`s (exactly one succeeds); the same for stamps overflowing a card; two concurrent retries of the same `request_id` return one event.
- [x] `fix/event-idempotency` (finding 2)
  - On an existing `request_id` (same user and card), compare type and quantity or amount. Return the original only if they match; otherwise 409.
  - Fold in true idempotency for `POST /gift-cards` if it falls out naturally; otherwise it stays in the Phase 2 backlog.
- [x] `chore/indexes` (finding 6): one migration, after inspecting existing indexes. Candidates: `stamp_card_events(stamp_card_id)`, `gift_card_events(gift_card_id)`, `stamp_cards(user_id)`, `gift_cards(user_id)`, `notifications(user_id, created_at DESC)`. Postgres does not index foreign keys automatically. Check with `EXPLAIN ANALYZE` on the derived-balance queries.

**Decisions to hold to**

- Concurrency tests must open their connections first (`warmPool`), or the pool serializes the requests and the race never happens. Prove each test can fail by commenting out the lock before trusting it.
- Replay comparison: same user and card but a different type, quantity/amount or location is a 409 (`ConflictError`); a different user or card is a 400. Gift amounts compare in cents. A `stamp_added` replay accepts a stored quantity at or below the requested one, because overflow clips the stored quantity.
- Lock first, then check idempotency, so two simultaneous retries of one request serialize and the second sees the first's event. The unique index stays as the backstop.
- `SELECT ... FOR UPDATE` cannot be combined with `GROUP BY`, so locking is a separate query run before the derived getter, inside the same transaction.
- Every operation that modifies a card's event history takes the same lock.
- Validation lives in the service layer; the `CHECK` constraints are the backstop.

---

## Phase 2.6: Locations design spike (done)

Design doc: `docs/locations-design.md`. Summary of what it settles:

- Cards belong to a **business**; a location is only the trigger. A business with zero locations is valid.
- The phone registers the geofences (iOS about 20, Android about 100); the server finds the candidates.
- Two kinds of rows: shared `osm` rows (no owner) and private `user` rows (owner = creator). Every read of businesses and locations filters on `owner_user_id IS NULL OR owner_user_id = <token user>`.
- Chain data comes from on-demand OpenStreetMap search (preferred even though it is the most work), behind a `LocationSource` interface with **one** production implementation. User-created businesses are the fallback; seeded popular chains come last, built on the same import.
- Google Places is out (its terms limit storing coordinates), unless its terms change.
- Sharing private businesses, promoting them to shared, a map UI, scheduled OSM refresh and PostGIS are out of scope for v1.

**Scope-creep flag:** a public, user-editable location database is a product in itself. Keep the first version private-per-user.

**Open questions** (also in the design doc): search radius. The provider is decided (Nominatim).

---

## Phase 2.7: Locations build (done)

One branch per step; each is useful if the next one slips. Estimates are guesses.

- [x] `feat/location-visibility` (about 1 day)
  - Add `source`, `external_id`, `owner_user_id`, `imported_at` to `businesses` and `locations`, with `CHECK ((source = 'user') = (owner_user_id IS NOT NULL))` and a unique `(source, external_id)` where `external_id` is not null.
  - Visibility filter on every business and location read.
  - `getLocationsByBusinessID` returns `[]` instead of a 404 for a business with no locations (update the tests that assert the 404).
  - Fix both seeds: they break on the `NOT NULL` `source` column, and `seed.ts` swallows errors and exits 0, so fix that in the same branch.
  - Every business and location read takes a required `viewerId`, so a missing filter is a compile error. The filter lives in one place (`visibleTo`, `src/dao/visibility.ts`). Stamp and gift card creation now 404 on a business the user can't see.
  - Tests: visibility cases per resource (another user's private row is a 404 and absent from lists), DB constraint tests for the provenance CHECK and the unique index. The visibility and provenance tests were each proven to fail with the rule disabled.
- [x] `feat/nearby-locations` (1-1.5 days): `GET /api/v1/locations/nearby?lat=&lng=&limit=`, scoped to the user's usable cards. Fixed 5 km search radius (a server-side constant), `limit` default 20 and clamped to 100 (a bad `limit` is a 400), partial results returned as-is. The usable statuses come from the exported `cardStatusCheck` lists, so the rule has one source of truth, with an integration test comparing `nearby` against `cardStatusCheck` for every status. Bounding box plus haversine; check with `EXPLAIN` on load data.
- [x] `feat/add-card-with-business` (1-2 days): `new_business` on `POST /stamp-cards` and `/gift-cards`, creating a private business, its location and the card in one transaction, with a duplicate guard (same normalized name within 100 m returns a 409 with the existing business and location id). A retried gift card `request_id` replays before the guard runs.
- [x] **OSM spike**: Nominatim only. Overpass was not measured (the public instance returned 502s, then blocked our IP). Recorded in `docs/locations-design.md`.
- [x] `feat/osm-location-source` (3-4 days): the `LocationSource` interface and the Nominatim implementation, idempotent upsert on `(source, external_id)`, `GET /api/v1/businesses/search`, tests on recorded fixtures (never the live API).

**Decisions to hold to**

- One production `LocationSource` implementation; a second only if the first becomes a problem (Rule of Three).
- OSM calls are server-side only, within the public usage policy (about one request per second for the whole app, descriptive `User-Agent`, no autocomplete, no bulk harvesting, results cached in our own database, base URL configurable). Show "© OpenStreetMap contributors" in the app.
- Eligibility (cooldowns, quiet hours, caps) is still decided server-side at check-in, so the client's geofence list doesn't need to be perfect.
- Overpass is not a runtime dependency (the public instance blocked us). Nominatim calls fail fast: on 429 or 5xx, back off and surface an error, never loop.

**Backlog (from this phase)**

- Optional, clamped `radius` param on `nearby` (default 5 km), if rural coverage turns out to matter.
- `nearby` doesn't check `businesses.deleted`, so a soft-deleted business that still has live cards would still appear.
- A user-owned business should only hold locations owned by the same user. Holds for `new_business`;
  `locationService.createLocation` doesn't enforce it, so add the check when location writes get an HTTP route.
- Visibility check on the gift card seed event's `location_id` (today only the FK checks it,
  so it can reference another user's private location).
- Ownership checks on update and delete of user-owned businesses and locations, once
  something exposes those writes over HTTP (nothing does today).
- Replay of a `new_business` gift card request compares name and type only, not the address.
- Concurrent `new_business` creates by the same user can both pass the duplicate guard
  (low impact; an advisory lock would close it).
- Route tests can't cover the OSM fallback, because the dev test server uses real composition. It is covered by business-search-flow.test.ts. Setting NOMINATIM_BASE_URL to a local stub in .env.test is the option if you ever want an HTTP-level test.
- Per-user throttle on more=true. The 1 request per second limit is shared by everyone.
- Imported hits whose name doesn't contain the search text (a match on an alternate name, say) are stored but not returned.
- No cap on how many branches of one business are returned within 5 km.
- Extract numberParam into src/utils/ when a third route needs it.
- A place that gains brand:wikidata after import stays under its original business (from slice 3), and the prompt-users-on-rename idea.

---

## Phase 3: Push delivery (in progress)

- [x] `PushSender` interface with a fake implementation for tests
- [x] `device_tokens` table and registration endpoint
- [x] Status transitions: `pending` to `sent` or `failed`, set server-side
- [x] `sent_at` ownership: DAO sets it when successfully transitioning to `sent`
- [x] Transition guards:
  - `pending` → `sent`, `failed`, or `read`
  - `sent` → `read`
  - `failed` → `read`
  - `read` → `read` (idempotent)
- [x] Push delivery service with multi-device dispatch
- [x] Invalid device-token pruning
- [x] Push dispatch after transaction commit
- [x] Delivery failures do not fail the originating check-in
- [x] Check-in attempt floor: one check-in notification per user per location per 5 minutes, regardless of delivery status
- [x] Refund the daily cap and card cooldown when a send fails (the budget is spent only by notifications the user actually received)
- [ ] AWS SNS implementation (native APNs/FCM tokens, not Expo), wired up once the mobile app can receive pushes
  - The log-only sender marks notifications `sent` without delivering anything: replace it before any deploy

---

## Phase 4: Mobile app (React Native, Expo)

- iOS and Android from one Expo codebase. The React web app is skipped: check-in depends on a phone's location services, so there is no web use case.
- Android is tested first, because it's the only device available. iOS needs a paid Apple Developer account and an iOS test device, so it follows once those exist. This is a testing constraint, not a scope cut.
- Estimate: about a month, planned as six weeks.

- [ ] **Geofence spike on the real phone before any screens**
- [ ] Geofence backend support: builds on the Phase 2.7 `nearby` endpoint (already built by then). `geofenceService` (separate from the plain-CRUD `locationService`) diffs/syncs the phone's OS geofences against it
- [ ] User-owned geofence radius; `user_location_preferences` (sparse: per-location opt-out and radius override only; opt-out affects geofencing and notifications, not stamp collection)
- [ ] Core screens: cards, events, notifications, preferences
- [ ] Timezone capture at signup (`Intl.DateTimeFormat().resolvedOptions().timeZone`)
- [ ] Expo OAuth redirect: register the app's custom scheme as a callback and sign-out URL on the Cognito app client
- [ ] Apple federated login (needs the Apple Developer account; ships with the iOS build)

---

## Phase 5: AWS deployment

- [ ] RDS PostgreSQL
- [ ] EventBridge, Lambda, SNS for async push
- [ ] Containerize the app (Docker) and set up a deployment pipeline
- [ ] Manage Cognito config (Google IdP, triggers) and the pre-sign-up Lambda as infrastructure as code
- [ ] Move check-in from synchronous to async if needed

---

## Backlog

Small and known, deliberately off the current branch.

- `init.sql`: add `DROP TABLE IF EXISTS gift_card_events;` before the `gift_cards` drop (re-running against a live DB fails)
- Allowlist request bodies in the business, location, and notification-preferences services (the DAOs build SQL column names from update keys)
- `read_at` timestamp column (split from the status enum)
- Direct unit tests for the remaining validators
- Standardize file naming (kebab-case DAOs and models vs. camelCase services)
- Reward field on `stamp_cards`; completion unlocks the reward but never auto-redeems it
- Docker Compose refinements for local dev
- Allowlist create bodies in the stamp and gift card services (POST currently forwards `notification_time_sent` to the INSERT)
- Switch Cognito's built-in email sender to SES before launch
- Disable `ALLOW_USER_PASSWORD_AUTH` on the Cognito app client before launch
- `validateEventType` for the event services: an unknown event type currently returns a 500 (DB `type` CHECK) or a misleading "quantity must be 0" 400. Same pattern as `validateNotificationStatus`.
- Check whether `integration/gift-card-events-routes.test.ts` is a stale copy of the gift event unit test and can be deleted.
- Store `requested_quantity` on stamp events so the stamp replay check can be exact instead of "stored <= requested" (a replay asking for a larger quantity is currently accepted).
- Stamp overflow creates only one extra card, so a request larger than twice `stamps_needed` leaves the overflow card over-full. Chain more cards or reject the request.
- Malformed `request_id` on the event routes still reaches Postgres as a 500 (only `POST /gift-cards` validates it now).
- Duplicate accounts when someone signs up with Google first and later registers a password with the same email (a second `sub`, so a second Stampy user). Needs the `PreSignUp_SignUp` trigger source to block or link.
- Publish the Google OAuth consent screen out of Testing mode before launch (until then only listed test users can sign in).
- Re-run the first-sign-in check on a fresh Google account in case the link-on-first-attempt behaviour changes; community reports say the first attempt after linking in a Pre sign-up trigger can fail.
- Franchise-specific cards: an optional restriction on a card (nullable `location_id`, or a join table for several stores), checked only when set. Not needed while cards belong to the business.
- Hide or skip failed rows for users with zero devices, return 400 for unparseable JSON bodies, and a sweep that only marks stale pending rows failed.

## Deferred (revisit only with a trigger)

- Shared transaction/idempotency helper (Epic 4): wait for a third call site (Rule of Three)
- Check-in queue that collapses simultaneous check-ins into one notification listing nearby businesses
- Overlapping geofences: accepted for now (n overlapping geofences can send up to n notifications, bounded by the daily cap)
- Card combining, full event-sourcing for card metadata, route flattening
- Composite foreign keys such as `(card_id, user_id)` for database-level ownership integrity (audit finding 4). Services enforce ownership today and `user_id` now comes from the token. Revisit if ownership bugs appear or more write paths are added.
- Full integer-cents migration for money (audit finding 5). Postgres `SUM` over `NUMERIC(10,2)` is exact; the remaining float risk is the JS balance comparison, handled in cents inside `fix/event-locking`. Revisit if money arithmetic spreads beyond that check.
- Seed script for popular chains: Nominatim forbids bulk import. Revisit with a Geofabrik extract if wanted.

---

## Working agreements

- One branch per step, rebased on `main` (solo, so no merge commits).
- Single-line Conventional Commits (`feat:`, `refactor:`, `test:`, `docs:`).
- `npm run check` (typecheck, lint, tests) passes before every commit.
- YAGNI and Rule of Three: no abstraction until a real need or a third call site.
- The service layer owns validation; DAOs are pure data access.
- Gift cards and stamp cards mirror each other structurally.
- New ideas go to the Backlog first, not into the current branch.
