# Locations design

_Phase 2.6 design. Settled: the visibility model, `nearby` and `new_business`. Open until the step 4 spike: which OSM provider, and how chains are identified._

## Problem

The server can't curate a list of every business location, and users shouldn't have to enter every store of a chain by hand. A user needs to be able to add a card for a business (a chain like Starbucks, or a one-off café), and the phone needs the nearest relevant locations to register as geofences (iOS allows about 20 monitored regions, Android about 100).

## Settled

- Cards (stamp and gift) belong to a **business**. A location is only the trigger. `location_id` on events records where something happened.
- A business with zero locations is valid; it just never triggers a notification.
- The phone registers geofences. The server finds the candidates.
- Storage cost is negligible; import only what is near a user who asked for it.
- OpenStreetMap is the data source for chains. Google Places is out unless its current terms change the picture (its terms restrict storing coordinates, which conflicts with a geofence table).
- User-created businesses and locations are the fallback for places that exist nowhere, and are private to their creator.

## Decisions in this document

### 1. Two kinds of rows

|                 | Shared   | Private        |
| --------------- | -------- | -------------- |
| `source`        | `osm`    | `user`         |
| `owner_user_id` | `NULL`   | the creator    |
| Visible to      | everyone | only the owner |

Visibility rule, applied on every read of businesses and locations: `owner_user_id IS NULL OR owner_user_id = <token user>`. The rule lives in one place (`visibleTo` in `src/dao/visibility.ts`), and every business and location read takes a required `viewerId`, so a read that forgets the filter is a compile error.

Sharing a private business with friends, or promoting it to shared, is out of scope for v1.

### 2. Schema changes

On both `businesses` and `locations`:

- `source TEXT NOT NULL CHECK (source IN ('osm', 'user'))`
- `external_id TEXT NULL`
- `owner_user_id UUID NULL REFERENCES users(id) ON DELETE CASCADE`
- `imported_at TIMESTAMPTZ NULL` (set on OSM imports, for a future refresh)
- `CHECK ((source = 'user') = (owner_user_id IS NOT NULL))`: private rows always have an owner, shared rows never do
- `UNIQUE (source, external_id)` where `external_id IS NOT NULL`: makes imports idempotent

`external_id` meaning:

- **business, `osm`:** a brand identifier. I believe OSM chains are commonly tagged with a `brand:wikidata` value; confirm in the spike, and fall back to a normalised brand name if it is too sparse.
- **location, `osm`:** the OSM element, such as `node/123456`.
- **`user` rows:** `NULL`.

No dedicated index for `nearby`: the planner reaches locations through `locations_business_created_idx` from the user's cards. Measured at 2.6 ms with a 30,000-location chain among 100k rows. If a user with many chain cards makes it slow, try `(business_id, lat)` before PostGIS.

Seed rows are `osm` rows with synthetic `external_id` values, since most test data is shared by nature.

### 3. `GET /api/v1/locations/nearby?lat=&lng=&limit=`

- Requires a token. Returns only locations of businesses where the user holds a usable card, closest first.
- The usable statuses are the exported `VALID_STAMP_CARD_STATUSES` and `VALID_GIFT_CARD_STATUSES` from `cardStatusCheck` (stamp cards `active` or `completed`, gift cards `active`), passed to the query by the service. There is one source of truth, and an integration test checks `nearby` against `cardStatusCheck` for every status that exists. Soft-deleted cards and locations are excluded.
- `limit` defaults to 20 and is clamped server-side to a maximum of 100. A missing, non-integer or non-positive `limit` is a 400. The client passes its platform cap minus any geofences it uses elsewhere.
- Bounding-box prefilter in SQL, then a haversine sort, with the location id as a tiebreaker. See `LocationDAO.getNearbyLocations` for the query.
- The box half-sizes come from the search radius: `radius / 111320` degrees of latitude, and `radius / (111320 * cos(lat))` of longitude. The antimeridian and poles are ignored for now.
- Search radius is a fixed 5 km server-side constant, not a client parameter.
- The box is a square, so locations near its corners can be slightly beyond 5 km. Results are ordered by true distance but not filtered to the circle.
- If fewer than `limit` locations fall in the box, return what's there. The client re-fetches as it moves.
- Eligibility (cooldowns, quiet hours, caps) is still decided server-side at check-in, so the client list doesn't need to be perfect.
- The client decides when to re-fetch (for example after a significant location change).

### 4. Adding a card for a new business

The client shouldn't chain calls. Extend card creation so `POST /stamp-cards` and `POST /gift-cards` accept either:

- `business_id` of an existing visible business, or
- `new_business: { name, type, location: { address, lat, lng } }`

With `new_business`, one transaction creates a private business, its location (both `source: 'user'`, owner from the token) and the card. A duplicate guard runs first: same name (case-insensitive) within about 100 m of a business visible to this user returns a 409 that includes the existing business, so the client can offer it instead.

Locations for user-created businesses come from the phone's GPS position, not a map picker.

`getLocationsByBusinessID` returns an empty list for a visible business with no locations. It still returns a 404 when the business doesn't exist or isn't visible to the caller.

### 5. Business search and OSM import (later phase)

`GET /api/v1/businesses/search?q=&lat=&lng=`:

1. Search businesses visible to the user (shared rows and their own).
2. If the user asks for more, or nothing matches, search OSM near `lat`/`lng` and import the matches.

The OSM side sits behind an interface (Strategy plus dependency inversion, the same shape as the token verifier). Two reasons: tests and the rest of the code talk to a fake, so nothing in the suite touches the network, and the public Nominatim policy expects an app to be able to switch the service without a software update.

```ts
interface LocationSource {
  searchChains(
    query: string,
    near: { lat: number; lng: number },
    radiusMeters: number,
  ): Promise<ImportedBusiness[]>;
}
```

Build **one** production implementation, the winner of the spike. A second implementation behind the same interface is written only if the winner turns out to be a problem (Rule of Three).

Rules for the implementation, from the public Nominatim usage policy (re-read it before building, it can change without notice):

- Server-side only; the phone never calls OSM.
- At most one request per second for the whole application, summed over all users.
- A descriptive `User-Agent` on every request.
- No autocomplete: search on submit, not per keystroke.
- No bulk harvesting; import only what is near a user who searched.
- Cache results in our own database, and keep the base URL configurable so the service can be swapped without an app update.
- Show the attribution "© OpenStreetMap contributors" in the app, linking to openstreetmap.org/copyright.

Import is an idempotent upsert on `(source, external_id)`. There's no scheduled refresh in v1; searching again re-imports, and `imported_at` leaves room for a refresh later.

Tests run against recorded fixtures, not the live API.

## Build order

Each step is one branch, and each is useful if the next one slips.

| #   | Branch                                                                                                                                                                                                                                                                     | Estimate      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | `feat/location-visibility`: `source`, `external_id`, `owner_user_id` and constraints; visibility filter on business and location reads; `[]` for zero locations                                                                                                            | about 1 day   |
| 2   | `feat/nearby-locations`: the endpoint, with `EXPLAIN` checks on load data                                                                                                                                                                                                  | 1-1.5 days    |
| 3   | `feat/add-card-with-business`: `new_business` on card creation, duplicate guard                                                                                                                                                                                            | 1-2 days      |
| 4   | Spike: a throwaway script (`tsx`, not committed to the app) that queries both Nominatim and Overpass for a few brands near you and prints a comparison (result counts, name and tag quality, timings). Read each service's usage policy. Pick one and update this document | 0.5-1 day     |
| 5   | `feat/osm-location-source`: provider, upsert, search endpoint, fixtures                                                                                                                                                                                                    | 3-4 days      |
| 6   | Seed script for popular chains, built on the same import                                                                                                                                                                                                                   | about 0.5 day |

Steps 1 to 3 are needed whatever happens with OSM, because user-created is the fallback. Step 6 is cheap once step 5 exists.

## Testing and seed data

Both seed scripts supply a `source` for every business and location, and fail loudly: `seed.ts` sets a non-zero exit code on error, and the test seed rethrows, so a broken seed can't look like a success.

`testSeed.ts` has two businesses and two locations about 130 m apart, both with cards for `user1`. The `nearby` cases are created inline by each test (the self-contained pattern the destructive tests already use), each at its own distant coordinates so rows from one test can't leak into another. Only the ordering test uses the seeded rows. Each case isolates one rule:

| Case                                                                                                                          | Tests                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A business and location with no card for `user1`                                                                              | `nearby` excludes businesses the user has no card for                                    |
| A second user (no Cognito identity needed) who owns a private business and location, with a card for `user1` on that business | The visibility filter alone keeps it out, since the card rule would otherwise include it |
| A far-away location for an existing business                                                                                  | The bounding box excludes it                                                             |
| One card per stamp and gift status, compared against `cardStatusCheck`                                                        | The usable-card rule can't drift from the eligibility check                              |
| Soft-deleted cards and locations                                                                                              | Deleted rows are excluded                                                                |
| Locations at known distances                                                                                                  | Ordering and the clamped `limit`                                                         |

`clearAll()` needs no change: it deletes users first, and `ON DELETE CASCADE` on `owner_user_id` removes the private rows with them.

Optionally, the dev `seed.ts` can place locations around where you actually are, so geofencing can be tried on the phone without importing anything.

OSM provider tests use recorded fixtures, never the live API.

## Open questions

- Overpass or Nominatim for "all branches of a chain near here"? Working hypothesis, to be tested in the step 4 spike: Nominatim is easier for name search and returns a short ranked list, while Overpass can return every branch matching a brand tag with full tag detail but has a steeper query language and its own fair-use limits.
- Business identity for chains: `brand:wikidata` versus a normalised name.
- Import radius around the user (about 25 km as a starting point).

## Out of scope for v1

- Sharing private businesses with other users, or promoting them to shared.
- A map UI. "Add a place here" uses GPS and a name.
- Scheduled OSM refresh.
- PostGIS.
- Franchise-specific cards (a card that only works at certain locations).
