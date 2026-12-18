import { describe, it, expect } from 'vitest';
import { getNominatimConfig } from '../../../services/location-source';

describe('getNominatimConfig', () => {
  it('throws when the contact is missing or blank', () => {
    expect(() => getNominatimConfig({})).toThrow('NOMINATIM_CONTACT');
    expect(() => getNominatimConfig({ NOMINATIM_CONTACT: '   ' })).toThrow('NOMINATIM_CONTACT');
  });

  it('puts the contact in the User-Agent', () => {
    const config = getNominatimConfig({ NOMINATIM_CONTACT: 'me@example.org' });
    expect(config.userAgent).toBe('stampy/0.1 (me@example.org)');
  });

  it('defaults to the public instance', () => {
    const config = getNominatimConfig({ NOMINATIM_CONTACT: 'me@example.org' });
    expect(config.baseUrl).toBe('https://nominatim.openstreetmap.org');
  });

  it('uses a configured base URL and drops trailing slashes', () => {
    const config = getNominatimConfig({
      NOMINATIM_CONTACT: 'me@example.org',
      NOMINATIM_BASE_URL: 'http://localhost:8080//',
    });
    expect(config.baseUrl).toBe('http://localhost:8080');
  });
});
