import { Pool } from 'pg';
import { Executor } from './types';
import type { NearbyBox } from './location.dao';
import { Business, CreateBusinessInput, UpdateBusinessInput } from '../models/business.model';
import { visibleTo } from './visibility';

const businessTableName = 'businesses';

export type BusinessDAO = {
  createBusiness(fields: CreateBusinessInput, executor?: Executor): Promise<Business>;
  getAllBusinesses(viewerId: string, includeDeleted?: boolean): Promise<Business[]>;
  getBusinessByID(id: string, viewerId: string, includeDeleted?: boolean): Promise<Business | null>;
  updateBusinessByID(id: string, updates: UpdateBusinessInput): Promise<Business | null>;
  deleteBusinessByID(id: string): Promise<void>;
  findNearbyBusinessByName(
    viewerId: string,
    normalizedName: string,
    box: NearbyBox,
    radiusMeters: number,
    executor?: Executor,
  ): Promise<DuplicateBusinessMatch | null>;
  upsertImportedBusiness(
    fields: UpsertImportedBusinessInput,
    options: { overwriteIdentity: boolean },
    executor?: Executor,
  ): Promise<Business>;
};

export type DuplicateBusinessMatch = { business: Business; location_id: string };

export type UpsertImportedBusinessInput = Pick<Business, 'name' | 'type'> & { external_id: string };

export function createBusinessDAO(pool: Pool): BusinessDAO {
  return {
    async createBusiness(
      fields: CreateBusinessInput,
      executor: Executor = pool,
    ): Promise<Business> {
      const sqlString = `
        INSERT INTO ${businessTableName}
          (
          name, 
          type, 
          source, 
          external_id, 
          owner_user_id, 
          imported_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING 
          ${businessColumns}`;

      const inputs = [
        fields.name,
        fields.type,
        fields.source,
        fields.external_id,
        fields.owner_user_id,
        fields.imported_at,
      ];

      const result = await executor.query(sqlString, inputs);

      return mapDbRowToBusiness(result.rows[0]);
    },

    async getAllBusinesses(viewerId: string, includeDeleted: boolean = false): Promise<Business[]> {
      const sqlString = `
        SELECT ${businessColumns}
        FROM ${businessTableName}
        WHERE ${visibleTo(businessTableName, 1)}
        ${includeDeleted ? '' : 'AND deleted = false'}
        ORDER BY created_at DESC;`;
      const result = await pool.query(sqlString, [viewerId]);

      const rows = result.rows;

      return rows.map((row) => mapDbRowToBusiness(row));
    },

    async getBusinessByID(
      id: string,
      viewerId: string,
      includeDeleted: boolean = false,
    ): Promise<Business | null> {
      const sqlString = `
        SELECT ${businessColumns}
        FROM ${businessTableName}
        WHERE id = $1 AND ${visibleTo(businessTableName, 2)}
        ${includeDeleted ? '' : 'AND deleted = false'}`;
      const result = await pool.query(sqlString, [id, viewerId]);
      const row = result.rows[0];
      if (!row) return null;

      return mapDbRowToBusiness(row);
    },

    async updateBusinessByID(id: string, updates: UpdateBusinessInput) {
      const setArgs: string[] = [];
      const values: (string | number | boolean | Date | null)[] = [];

      let i = 1;

      // Safe: keys are derived from typed UpdateBusinessInput, not raw user input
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
          UPDATE ${businessTableName}
          SET ${setArgs.join(', ')},
          updated_at = NOW()
          WHERE id = $${i}
          RETURNING *;
        `;
      values.push(id);

      const result = await pool.query(sqlString, values);
      const row = result.rows[0];
      if (!row) return null;

      return mapDbRowToBusiness(row);
    },

    async deleteBusinessByID(id: string): Promise<void> {
      const sqlString = `
      UPDATE ${businessTableName}
      SET
        deleted = true,
        deleted_at = NOW()
      WHERE id = $1;`;

      await pool.query(sqlString, [id]);
    },

    async findNearbyBusinessByName(
      viewerId: string,
      normalizedName: string,
      box: NearbyBox,
      radiusMeters: number,
      executor: Executor = pool,
    ): Promise<DuplicateBusinessMatch | null> {
      // Bounding box narrows candidates; haversine does the exact radius check.
      // The name expression mirrors normalizeBusinessName (ASCII-safe).
      const sqlString = `
        SELECT * FROM (
          SELECT b.*, l.id AS location_id,
                 6371000 * 2 * asin(sqrt(
                   power(sin(radians(l.lat - $1::float8) / 2), 2) +
                   cos(radians($1::float8)) * cos(radians(l.lat)) *
                   power(sin(radians(l.lng - $2::float8) / 2), 2)
                 )) AS distance_m
          FROM ${businessTableName} b
          JOIN locations l ON l.business_id = b.id
          WHERE b.deleted = false AND l.deleted = false
            AND ${visibleTo('b', 3)} AND ${visibleTo('l', 3)}
            AND lower(regexp_replace(btrim(b.name), '[[:space:]]+', ' ', 'g')) = $6
            AND l.lat BETWEEN $1::float8 - $4::float8 AND $1::float8 + $4::float8
            AND l.lng BETWEEN $2::float8 - $5::float8 AND $2::float8 + $5::float8
        ) candidates
        WHERE distance_m <= $7::float8
        ORDER BY distance_m, location_id
        LIMIT 1`;

      const result = await executor.query(sqlString, [
        box.lat,
        box.lng,
        viewerId,
        box.latDelta,
        box.lngDelta,
        normalizedName,
        radiusMeters,
      ]);
      const row = result.rows[0];
      if (!row) return null;

      return { business: mapDbRowToBusiness(row), location_id: row.location_id };
    },

    async upsertImportedBusiness(
      fields: UpsertImportedBusinessInput,
      options: { overwriteIdentity: boolean },
      executor: Executor = pool,
    ): Promise<Business> {
      // The conflict target repeats the unique index's WHERE clause; without it
      // Postgres can't match the partial index. Name and type only come from the
      // incoming row when overwriteIdentity is set. A soft-deleted row is updated
      // like any other but its deleted flag is never touched.
      const sqlString = `
    INSERT INTO ${businessTableName}
      (name, type, source, external_id, owner_user_id, imported_at)
    VALUES ($1, $2, 'osm', $3, NULL, NOW())
    ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL
    DO UPDATE SET
      name = CASE WHEN $4::boolean THEN EXCLUDED.name ELSE ${businessTableName}.name END,
      type = CASE WHEN $4::boolean THEN EXCLUDED.type ELSE ${businessTableName}.type END,
      imported_at = NOW(),
      updated_at = NOW()
    RETURNING ${businessColumns}`;

      const result = await executor.query(sqlString, [
        fields.name,
        fields.type,
        fields.external_id,
        options.overwriteIdentity,
      ]);

      return mapDbRowToBusiness(result.rows[0]);
    },
  };
}

const businessColumns = `
  id,
  name,
  type,
  deleted,
  deleted_at,
  created_at,
  updated_at,
  source, 
  external_id, 
  owner_user_id, 
  imported_at
`;

function mapDbRowToBusiness(row: Business): Business {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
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
