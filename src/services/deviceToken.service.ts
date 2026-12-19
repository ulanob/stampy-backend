import { DeviceTokenDAO } from '../dao';
import { DeviceToken, RegisterDeviceTokenInput } from '../models/device-token.model';
import {
  NotFoundError,
  validateDevicePlatform,
  validateUUID,
  ValidationError,
} from '../utils/validators';
import { requireFields } from './helpers.service';

// FCM tokens are ~160 chars and APNs tokens 64; this is a sanity cap, not a spec.
const MAX_TOKEN_LENGTH = 4096;

export type DeviceTokenService = {
  registerDeviceToken(user_id: string, fields: RegisterDeviceTokenInput): Promise<DeviceToken>;
  deleteDeviceToken(id: string, user_id: string): Promise<void>;
};

export function createDeviceTokenService(deviceTokenDAO: DeviceTokenDAO): DeviceTokenService {
  return {
    async registerDeviceToken(user_id, fields): Promise<DeviceToken> {
      validateUUID(user_id);

      if (typeof fields !== 'object' || fields === null) {
        throw new ValidationError('Request body must be an object');
      }
      requireFields(fields, ['platform', 'token']);
      validateDevicePlatform(fields.platform);

      if (typeof fields.token !== 'string') {
        throw new ValidationError('token must be a string');
      }
      const token = fields.token.trim();
      if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
        throw new ValidationError(`token must be between 1 and ${MAX_TOKEN_LENGTH} characters`);
      }

      return deviceTokenDAO.upsertDeviceToken({ user_id, platform: fields.platform, token });
    },

    async deleteDeviceToken(id: string, user_id: string): Promise<void> {
      validateUUID(id);
      validateUUID(user_id);

      const deleted = await deviceTokenDAO.deleteDeviceTokenByID(id, user_id);

      // Same error for "missing" and "not yours", so IDs can't be probed
      if (!deleted) throw new NotFoundError('Could not find device token');
    },
  };
}
