import {
  NotFoundError,
  ValidationError,
  AccountDeletedError,
  validateUUID,
} from '../utils/validators';
import { RECORD_SOURCES, Provenance } from '../models/shared.types';
import type { User } from '../models/user.model';

export async function assertExists(
  getter: () => Promise<unknown | null>,
  errorMessage: string,
): Promise<void> {
  const result = await getter();
  if (!result) throw new NotFoundError(errorMessage);
}

export function assertUserNotDeleted(user: User): User {
  if (user.deleted) throw new AccountDeletedError();
  return user;
}

export function requireFields<T extends object>(fields: T, required: (keyof T)[]): void {
  for (const field of required) {
    if (fields[field] === undefined || fields[field] === null) {
      throw new ValidationError(`Missing required field: ${String(field)}`);
    }
  }
}

export function validateCoordinates(lat: number, lng: number): void {
  // validate lat & lng, 0 value edge case
  if (lat === undefined || lng === undefined) {
    throw new ValidationError('lat & lng need to be updated at the same time');
  }

  if (lat < -90 || lat > 90) {
    throw new ValidationError('Latitude must be between -90 and 90');
  }

  if (lng < -180 || lng > 180) {
    throw new ValidationError('Longitude must be between -180 and 180');
  }
}

export function validateRadius(radius: number): void {
  if (radius <= 0) throw new ValidationError('geofence_radius must be positive');
}

export function validatePositiveNumber(value: unknown, fieldName: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new ValidationError(`${fieldName} must be a positive number`);
  }
}

export function validatePositiveInteger(value: unknown, fieldName: string): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ValidationError(`${fieldName} must be a positive integer`);
  }
}

export function isUniqueViolation(err: unknown, constraint: string): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { code, constraint: name } = err as { code?: string; constraint?: string };
  return code === '23505' && name === constraint;
}

export function toCents(value: number): number {
  return Math.round(value * 100);
}

// Mirrors the *_provenance_check constraints: private rows have an owner, shared rows never do.
export function validateProvenance(p: Provenance): void {
  if (!(RECORD_SOURCES as readonly string[]).includes(p.source)) {
    throw new ValidationError('Invalid source');
  }
  if (p.source === 'osm' && p.owner_user_id !== null) {
    throw new ValidationError('osm rows cannot have an owner');
  }
  if (p.source === 'user') {
    if (!p.owner_user_id) throw new ValidationError('user rows require owner_user_id');
    validateUUID(p.owner_user_id);
  }
}

// trim, collapse whitespace, lower-case; must match the SQL expression in
// businessDAO.findNearbyBusinessByName
export function normalizeBusinessName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
