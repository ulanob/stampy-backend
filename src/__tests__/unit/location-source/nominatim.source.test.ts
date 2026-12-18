import { describe, it, expect, vi } from 'vitest';
import { createNominatimSource, type RateLimiter } from '../../../services/location-source';
import { LocationSourceUnavailableError } from '../../../utils/validators';
import starbucks from '../../fixtures/nominatim/starbucks.json';
import emptyResponse from '../../fixtures/nominatim/empty.json';

const config = {
  baseUrl: 'https://nominatim.test',
  userAgent: 'stampy-test/0.1 (test@example.com)',
};
const near = { lat: 49.2827, lng: -123.1207 };

function setup(respond: () => Response | Promise<Response>) {
  const log: string[] = [];
  const limiter: RateLimiter = {
    wait: async () => {
      log.push('wait');
    },
  };
  const fetchMock = vi.fn(async () => {
    log.push('fetch');
    return respond();
  });
  const source = createNominatimSource(config, {
    fetch: fetchMock as unknown as typeof fetch,
    limiter,
  });
  return { source, fetchMock, log };
}

const json =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status });

function firstCall(fetchMock: ReturnType<typeof vi.fn>) {
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return { url: new URL(url), init };
}

describe('createNominatimSource.searchPlaces', () => {
  it('returns recorded results as businesses grouped by brand', async () => {
    const { source } = setup(json(starbucks));
    const result = await source.searchPlaces('Starbucks', near, 5000);

    const chain = result.find((b) => b.external_id === 'wikidata:Q37158');
    expect(chain?.locations.length).toBeGreaterThanOrEqual(2);
  });

  it('returns an empty list when nothing matches', async () => {
    const { source } = setup(json(emptyResponse));
    expect(await source.searchPlaces('zzqxjv', near, 5000)).toEqual([]);
  });

  it('sends the query, a bounded viewbox around the point, and the User-Agent', async () => {
    const { source, fetchMock } = setup(json([]));
    await source.searchPlaces('  Tim   Hortons ', near, 5000);

    const { url, init } = firstCall(fetchMock);
    expect(url.origin + url.pathname).toBe('https://nominatim.test/search');
    expect(url.searchParams.get('q')).toBe('Tim Hortons');
    expect(url.searchParams.get('format')).toBe('jsonv2');
    expect(url.searchParams.get('limit')).toBe('40');
    expect(url.searchParams.get('bounded')).toBe('1');
    expect(url.searchParams.get('extratags')).toBe('1');
    expect(url.searchParams.get('addressdetails')).toBe('1');
    expect((init.headers as Record<string, string>)['User-Agent']).toBe(config.userAgent);

    const [left, top, right, bottom] = url.searchParams.get('viewbox')!.split(',').map(Number);
    expect(left).toBeLessThan(near.lng);
    expect(right).toBeGreaterThan(near.lng);
    expect(bottom).toBeLessThan(near.lat);
    expect(top).toBeGreaterThan(near.lat);
  });

  it('waits for the rate limiter before every request', async () => {
    const { source, log } = setup(json([]));
    await source.searchPlaces('Starbucks', near, 5000);
    expect(log).toEqual(['wait', 'fetch']);
  });

  it('does no work for a blank query', async () => {
    const { source, fetchMock, log } = setup(json([]));

    expect(await source.searchPlaces('   ', near, 5000)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).toEqual([]);
  });

  it.each([429, 403, 500, 502, 503])(
    "throws on an upstream %i and doesn't retry",
    async (status) => {
      // a valid empty list, so only the status can make this fail
      const { source, fetchMock } = setup(() => new Response('[]', { status }));

      await expect(source.searchPlaces('Starbucks', near, 5000)).rejects.toThrow(
        LocationSourceUnavailableError,
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('throws when the request itself fails', async () => {
    const { source } = setup(() => {
      throw new TypeError('fetch failed');
    });
    await expect(source.searchPlaces('Starbucks', near, 5000)).rejects.toThrow(
      LocationSourceUnavailableError,
    );
  });

  it('throws on a 200 whose body is an error object, not a list', async () => {
    const { source } = setup(json({ error: 'Your queries are permanently banned' }));
    await expect(source.searchPlaces('Starbucks', near, 5000)).rejects.toThrow(
      LocationSourceUnavailableError,
    );
  });

  it("throws on a body that isn't JSON", async () => {
    const { source } = setup(() => new Response('<html>bad gateway</html>', { status: 200 }));
    await expect(source.searchPlaces('Starbucks', near, 5000)).rejects.toThrow(
      LocationSourceUnavailableError,
    );
  });

  it('reports the failure as a 503', async () => {
    const { source } = setup(() => new Response('[]', { status: 429 }));
    await expect(source.searchPlaces('Starbucks', near, 5000)).rejects.toMatchObject({
      statusCode: 503,
    });
  });
});
