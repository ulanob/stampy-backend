import { Pool } from 'pg';
import {
  Location,
  CreateLocationInput,
  UpdateLocationInput,
  NearbyLocation,
} from '@/src/models/index.model';
import { visibleTo } from './visibility';
import { Executor } from './types';

const locationTableName = 'locations';

export type LocationDAO = {
  createLocation(fields: CreateLocationInput, executor?: Executor): Promise<Location>;
  getAllLocations(viewerId: string, includeDeleted?: boolean): Promise<Location[]>;
  getLocationByID(id: string, viewerId: string, includeDeleted?: boolean): Promise<Location | null>;
  getLocationsByBusinessID(
    businessId: string,
    viewerId: string,
    includeDeleted?: boolean,
  ): Promise<Location[]>;
  updateLocationByID(id: string, updates: UpdateLocationInput): Promise<Location | null>;
  deleteLocationByID(id: string): Promise<void>;
  getNearbyLocations(
    viewerId: string,
    box: NearbyBox,
    limit: number,
    usable: UsableCardStatuses,
  ): Promise<NearbyLocation[]>;
  upsertImportedLocation(
    fields: UpsertImportedLocationInput,
    executor?: Executor,
  ): Promise<Location>;
};

export type NearbyBox = { lat: number; lng: number; latDelta: number; lngDelta: number };
export type UsableCardStatuses = {
  stampStatuses: readonly string[];
  giftStatuses: readonly string[];
};
export type UpsertImportedLocationInput = Pick<
  Location,
  'business_id' | 'address' | 'lat' | 'lng'
> & {
  external_id: string;
};

export function createLocationDAO(pool: Pool): LocationDAO {
  return {
    async createLocation(
      fields: CreateLocationInput,
      executor: Executor = pool,
    ): Promise<Location> {
      const sqlString = `
      INSERT INTO ${locationTableName}
        (
        business_id,
        address,
        lat,
        lng,
        geofence_radius,
        source, 
        external_id, 
        owner_user_id, 
        imported_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING
        ${locationColumns}`;

      const inputs = [
        fields.business_id,
        fields.address,
        fields.lat,
        fields.lng,
        fields.geofence_radius,
        fields.source,
        fields.external_id,
        fields.owner_user_id,
        fields.imported_at,
      ];

      const result = await executor.query(sqlString, inputs);

      return mapDbRowToLocation(result.rows[0]);
    },

    async getAllLocations(viewerId: string, includeDeleted: boolean = false): Promise<Location[]> {
      const sqlString = `
        SELECT ${locationColumns}
        FROM ${locationTableName}
        WHERE ${visibleTo(locationTableName, 1)}
        ${includeDeleted ? '' : 'AND deleted = false'}
        ORDER BY created_at DESC;`;

      const result = await pool.query(sqlString, [viewerId]);
      const rows = result.rows;

      return rows.map((row) => mapDbRowToLocation(row));
    },

    async getLocationByID(
      id: string,
      viewerId: string,
      includeDeleted: boolean = false,
    ): Promise<Location | null> {
      const sqlString = `
        SELECT ${locationColumns}
        FROM ${locationTableName}
        WHERE id = $1 AND ${visibleTo(locationTableName, 2)}
        ${includeDeleted ? '' : 'AND deleted = false'}
      `;

      const result = await pool.query(sqlString, [id, viewerId]);
      const row = result.rows[0];
      if (!row) return null;

      return mapDbRowToLocation(row);
    },

    async getLocationsByBusinessID(
      businessId: string,
      viewerId: string,
      includeDeleted: boolean = false,
    ): Promise<Location[]> {
      const sqlString = `
      SELECT ${locationColumns}
      FROM ${locationTableName}
      WHERE business_id = $1 AND ${visibleTo(locationTableName, 2)}
      ${includeDeleted ? '' : 'AND deleted = false'}
        ORDER BY created_at DESC;
      `;

      const result = await pool.query(sqlString, [businessId, viewerId]);
      const rows = result.rows;

      return rows.map((row) => mapDbRowToLocation(row));
    },

    async updateLocationByID(id: string, updates: UpdateLocationInput) {
      const setArgs: string[] = [];
      const values: (string | number | boolean | Date | null)[] = [];

      let i = 1;

      // Safe: keys are derived from typed UpdateLocationInput, not raw user input
      for (const [key, value] of Object.entries(updates)) {
        if (value !== undefined) {
          setArgs.push(`${key} = $${i}`);
          values.push(value);
          i++;
        }
      }

      if (setArgs.length === 0) {
        throw new Error('No fields to update');
      }

      const sqlString = `
      UPDATE ${locationTableName}
      SET ${setArgs.join(', ')},
      updated_at = NOW()
      WHERE id = $${i}
      RETURNING *;
    `;
      values.push(id);

      const result = await pool.query(sqlString, values);
      const row = result.rows[0];
      if (!row) return null;

      return mapDbRowToLocation(row);
    },

    async deleteLocationByID(id: string): Promise<void> {
      const sqlString = `
      UPDATE ${locationTableName}
      SET
        deleted = true,
        deleted_at = NOW()
      WHERE id = $1;`;

      await pool.query(sqlString, [id]);
    },

    async getNearbyLocations(
      viewerId: string,
      box: NearbyBox,
      limit: number,
      usable: UsableCardStatuses,
    ): Promise<NearbyLocation[]> {
      // Bounding box narrows candidates (index on lat/lng); haversine orders them.
      // The box is a square, so corner locations can sit slightly beyond the radius.
      const sqlString = `
        SELECT l.id, l.business_id, l.lat, l.lng, l.geofence_radius,
               6371000 * 2 * asin(sqrt(
                 power(sin(radians(l.lat - $1::float8) / 2), 2) +
                 cos(radians($1::float8)) * cos(radians(l.lat)) *
                 power(sin(radians(l.lng - $2::float8) / 2), 2)
               )) AS distance_m
        FROM ${locationTableName} l
        WHERE l.deleted = false
          AND l.lat BETWEEN $1::float8 - $4::float8 AND $1::float8 + $4::float8
          AND l.lng BETWEEN $2::float8 - $5::float8 AND $2::float8 + $5::float8
          AND ${visibleTo('l', 3)}
          AND l.business_id IN (
            SELECT business_id FROM stamp_cards
              WHERE user_id = $3 AND deleted = false AND status = ANY($7::text[])
            UNION
            SELECT business_id FROM gift_cards
              WHERE user_id = $3 AND deleted = false AND status = ANY($8::text[])
          )
        ORDER BY distance_m, l.id
        LIMIT $6`;

      const result = await pool.query(sqlString, [
        box.lat,
        box.lng,
        viewerId,
        box.latDelta,
        box.lngDelta,
        limit,
        usable.stampStatuses,
        usable.giftStatuses,
      ]);

      return result.rows.map((row) => ({
        id: row.id,
        business_id: row.business_id,
        lat: Number(row.lat),
        lng: Number(row.lng),
        geofence_radius: Number(row.geofence_radius),
        distance_m: Number(row.distance_m),
      }));
    },

    async upsertImportedLocation(
      fields: UpsertImportedLocationInput,
      executor: Executor = pool,
    ): Promise<Location> {
      // geofence_radius is left out so a new row gets the column default and an
      // existing row keeps whatever it has; business_id is never reassigned.
      const sqlString = `
    INSERT INTO ${locationTableName}
      (business_id, address, lat, lng, source, external_id, owner_user_id, imported_at)
    VALUES ($1, $2, $3, $4, 'osm', $5, NULL, NOW())
    ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL
    DO UPDATE SET
      address = EXCLUDED.address,
      lat = EXCLUDED.lat,
      lng = EXCLUDED.lng,
      imported_at = NOW(),
      updated_at = NOW()
    RETURNING ${locationColumns}`;

      const result = await executor.query(sqlString, [
        fields.business_id,
        fields.address,
        fields.lat,
        fields.lng,
        fields.external_id,
      ]);

      return mapDbRowToLocation(result.rows[0]);
    },
  };
}

const locationColumns = `
  id,
  business_id,
  address,
  lat,
  lng,
  geofence_radius,
  deleted,
  deleted_at,
  created_at,
  updated_at,
  source, 
  external_id, 
  owner_user_id, 
  imported_at
`;

function mapDbRowToLocation(row: Location): Location {
  return {
    id: row.id,
    business_id: row.business_id,
    address: row.address,
    lat: Number(row.lat),
    lng: Number(row.lng),
    geofence_radius: Number(row.geofence_radius),
    deleted: !!row.deleted,
    deleted_at: row.deleted_at ? new Date(row.deleted_at) : null,
    created_at: new Date(row.created_at),
    updated_at: new Date(row.updated_at),
    source: row.source,
    external_id: row.external_id ?? null,
    owner_user_id: row.owner_user_id ?? null,
    imported_at: row.imported_at ? new Date(row.imported_at) : null,
  };
}
