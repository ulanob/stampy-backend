import type { GeoPoint, ImportedBusiness, LocationSource } from '../../services/location-source';

export interface FakeLocationSource extends LocationSource {
  readonly calls: { query: string; near: GeoPoint; radiusMeters: number }[];
}

/**
 * In-memory LocationSource for tests. Matches on a case-insensitive name
 * substring (it ignores `near` and the radius, which only the real source
 * cares about) and records every call, so a test can assert that the source
 * was or wasn't reached. `failWith` simulates an upstream failure.
 */
export function createFakeLocationSource(
  businesses: ImportedBusiness[] = [],
  options: { failWith?: Error } = {},
): FakeLocationSource {
  const calls: FakeLocationSource['calls'] = [];

  return {
    calls,
    async searchPlaces(query, near, radiusMeters) {
      calls.push({ query, near, radiusMeters });
      if (options.failWith) throw options.failWith;

      const needle = query.trim().toLowerCase();
      return businesses.filter((b) => b.name.toLowerCase().includes(needle));
    },
  };
}
