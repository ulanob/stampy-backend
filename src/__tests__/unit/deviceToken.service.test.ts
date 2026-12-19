import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDeviceTokenService } from '../../services/deviceToken.service';
import type { DeviceTokenDAO } from '../../dao';
import { InvalidUUIDError, NotFoundError, ValidationError } from '../../utils/validators';

describe('deviceTokenService', () => {
  let deviceTokenDAO: DeviceTokenDAO;

  const validUserId = 'a1b2c3d4-0000-0000-0000-000000000005';
  const validTokenId = 'a1b2c3d4-0000-0000-0000-000000000020';

  const baseDeviceToken = {
    id: validTokenId,
    user_id: validUserId,
    platform: 'ios' as const,
    token: 'abc123',
    created_at: new Date(),
    updated_at: new Date(),
  };

  beforeEach(() => {
    deviceTokenDAO = {
      upsertDeviceToken: vi.fn().mockResolvedValue(baseDeviceToken),
      deleteDeviceTokenByID: vi.fn().mockResolvedValue(true),
    } as unknown as DeviceTokenDAO;
  });

  function service() {
    return createDeviceTokenService(deviceTokenDAO);
  }

  describe('registerDeviceToken', () => {
    it('upserts the token for the user and returns it', async () => {
      const result = await service().registerDeviceToken(validUserId, {
        platform: 'ios',
        token: 'abc123',
      });

      expect(result).toEqual(baseDeviceToken);
      expect(deviceTokenDAO.upsertDeviceToken).toHaveBeenCalledWith({
        user_id: validUserId,
        platform: 'ios',
        token: 'abc123',
      });
    });

    it('trims the token before storing it', async () => {
      await service().registerDeviceToken(validUserId, {
        platform: 'android',
        token: '  abc123  ',
      });

      expect(deviceTokenDAO.upsertDeviceToken).toHaveBeenCalledWith(
        expect.objectContaining({ token: 'abc123' }),
      );
    });

    it.each([null, undefined, 'ios', 42])(
      'rejects a body that is not an object: %j',
      async (body) => {
        await expect(service().registerDeviceToken(validUserId, body as any)).rejects.toThrow(
          ValidationError,
        );
        expect(deviceTokenDAO.upsertDeviceToken).not.toHaveBeenCalled();
      },
    );

    it('throws ValidationError when platform is missing', async () => {
      await expect(
        service().registerDeviceToken(validUserId, { token: 'abc' } as any),
      ).rejects.toThrow(ValidationError);
      expect(deviceTokenDAO.upsertDeviceToken).not.toHaveBeenCalled();
    });

    it('throws ValidationError when token is missing', async () => {
      await expect(
        service().registerDeviceToken(validUserId, { platform: 'ios' } as any),
      ).rejects.toThrow(ValidationError);
      expect(deviceTokenDAO.upsertDeviceToken).not.toHaveBeenCalled();
    });

    it('rejects an unknown platform', async () => {
      await expect(
        service().registerDeviceToken(validUserId, { platform: 'web', token: 'abc' } as any),
      ).rejects.toThrow(ValidationError);
      expect(deviceTokenDAO.upsertDeviceToken).not.toHaveBeenCalled();
    });

    it.each(['', '   ', 'x'.repeat(4097)])('rejects a token of invalid length', async (token) => {
      await expect(
        service().registerDeviceToken(validUserId, { platform: 'ios', token }),
      ).rejects.toThrow(ValidationError);
      expect(deviceTokenDAO.upsertDeviceToken).not.toHaveBeenCalled();
    });

    it('rejects a token that is not a string', async () => {
      await expect(
        service().registerDeviceToken(validUserId, { platform: 'ios', token: 12345 } as any),
      ).rejects.toThrow(ValidationError);
      expect(deviceTokenDAO.upsertDeviceToken).not.toHaveBeenCalled();
    });

    it('throws InvalidUUIDError for a malformed user_id', async () => {
      await expect(
        service().registerDeviceToken('not-a-uuid', { platform: 'ios', token: 'abc' }),
      ).rejects.toThrow(InvalidUUIDError);
      expect(deviceTokenDAO.upsertDeviceToken).not.toHaveBeenCalled();
    });
  });

  describe('deleteDeviceToken', () => {
    it('deletes the token scoped to the user', async () => {
      await service().deleteDeviceToken(validTokenId, validUserId);
      expect(deviceTokenDAO.deleteDeviceTokenByID).toHaveBeenCalledWith(validTokenId, validUserId);
    });

    it("throws NotFoundError when nothing was deleted (missing or someone else's)", async () => {
      (deviceTokenDAO.deleteDeviceTokenByID as any).mockResolvedValue(false);
      await expect(service().deleteDeviceToken(validTokenId, validUserId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it('throws InvalidUUIDError for a malformed id', async () => {
      await expect(service().deleteDeviceToken('not-a-uuid', validUserId)).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(deviceTokenDAO.deleteDeviceTokenByID).not.toHaveBeenCalled();
    });

    it('throws InvalidUUIDError for a malformed user_id', async () => {
      await expect(service().deleteDeviceToken(validTokenId, 'not-a-uuid')).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(deviceTokenDAO.deleteDeviceTokenByID).not.toHaveBeenCalled();
    });
  });
});
