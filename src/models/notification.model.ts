export interface Notification {
  id: string;
  user_id: string;
  stamp_card_id: string | null;
  gift_card_id: string | null;
  location_id: string | null;
  type: string;
  status: NotificationStatus;
  sent_at: Date | null;
  subject: string | null;
  body: string | null;
  created_at: Date;
  updated_at: Date;
}

export const NOTIFICATION_STATUSES = ['pending', 'sent', 'read', 'failed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

// Allowed status moves. `read` is reachable from anywhere (the user saw it,
// however delivery went) and is terminal. `sent`/`failed` are delivery outcomes,
// so they only apply to `pending`; a late dispatch can never overwrite `read`.
export const NOTIFICATION_TRANSITIONS: Record<NotificationStatus, readonly NotificationStatus[]> = {
  pending: ['sent', 'failed', 'read'],
  sent: ['read'],
  failed: ['read'],
  read: [],
};

/** Statuses a notification may currently be in for a move to `to` to be legal. */
export function allowedSources(to: NotificationStatus): NotificationStatus[] {
  return NOTIFICATION_STATUSES.filter((from) => NOTIFICATION_TRANSITIONS[from].includes(to));
}

export type CreateNotificationInput = Omit<
  Notification,
  'id' | 'status' | 'sent_at' | 'created_at' | 'updated_at'
>;

type NotificationUpdateableFields = Pick<Notification, 'status'>;

export type UpdateNotificationInput = Partial<NotificationUpdateableFields>;
