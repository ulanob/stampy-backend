export interface DeviceToken {
  id: string;
  user_id: string;
  platform: DevicePlatform;
  token: string;
  created_at: Date;
  updated_at: Date;
}

export const DEVICE_PLATFORMS = ['ios', 'android'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

export type CreateDeviceTokenInput = Omit<DeviceToken, 'id' | 'created_at' | 'updated_at'>;

export type RegisterDeviceTokenInput = Pick<DeviceToken, 'platform' | 'token'>;
