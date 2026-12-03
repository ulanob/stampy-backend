export type DAY_OF_WEEK =
  'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
export type NotificationWindowDays = DAY_OF_WEEK[];

export const RECORD_SOURCES = ['osm', 'user'] as const;
export type RecordSource = (typeof RECORD_SOURCES)[number];

export interface Provenance {
  source: RecordSource;
  external_id: string | null;
  owner_user_id: string | null;
  imported_at: Date | null;
}
