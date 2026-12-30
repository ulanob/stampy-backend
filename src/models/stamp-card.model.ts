import { NotificationWindowDays } from './shared.types';
import { NewBusinessInput } from './new-business.model';

export interface StampCard {
  id: string;
  user_id: string;
  business_id: string;
  nickname: string | null;
  notes: string | null;
  stamps_needed: number;
  stamps_acquired: number;
  status: StampCardStatus;
  notify_window_days: NotificationWindowDays | null;
  notify_window_start_time: string | null; // TIME
  notify_window_end_time: string | null; // TIME
  notification_time_sent: Date | null;
  notification_cooldown_seconds: number | null;
  expiration_date: Date | null;
  deleted: boolean;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export const STAMP_CARD_STATUSES = [
  'active',
  'completed',
  'redeemed',
  'expired',
  'cancelled',
] as const;
export type StampCardStatus = (typeof STAMP_CARD_STATUSES)[number];

export type CreateStampCardInput = Omit<
  StampCard,
  'id' | 'stamps_acquired' | 'created_at' | 'updated_at' | 'deleted' | 'deleted_at'
>;

// exactly one of business_id / new_business is required (checked in the service)
export type CreateStampCardRequestBody = Omit<CreateStampCardInput, 'business_id'> & {
  business_id?: string;
  new_business?: NewBusinessInput;
};

type StampCardUpdateableFields = Pick<
  StampCard,
  | 'nickname'
  | 'notes'
  | 'stamps_needed'
  | 'status'
  | 'notify_window_days'
  | 'notify_window_start_time'
  | 'notify_window_end_time'
  | 'notification_cooldown_seconds'
  | 'expiration_date'
>;

export type UpdateStampCardInput = Partial<StampCardUpdateableFields>;

export type StampCardListItem = StampCard & { business_name: string };
