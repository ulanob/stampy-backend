export interface NominatimConfig {
  baseUrl: string;
  userAgent: string;
}

const DEFAULT_BASE_URL = 'https://nominatim.openstreetmap.org';

/**
 * Read lazily (a function, not an import-time constant) so that importing
 * composition.ts never requires these env vars. The contact goes in the
 * User-Agent, which the usage policy requires to identify the application.
 */

export function getNominatimConfig(
  env: Record<string, string | undefined> = process.env,
): NominatimConfig {
  const contact = env.NOMINATIM_CONTACT?.trim();
  if (!contact) {
    throw new Error(
      'Missing required env var: NOMINATIM_CONTACT (an email or URL for the Nominatim User-Agent)',
    );
  }

  const baseUrl = (env.NOMINATIM_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
  return { baseUrl, userAgent: `stampy/0.1 (${contact})` };
}
