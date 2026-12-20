import pool from './lib/db';
import {
  createStampCardDAO,
  createStampCardEventDAO,
  createBusinessDAO,
  createLocationDAO,
  createGiftCardDAO,
  createUserDAO,
  createUserNotificationPreferencesDAO,
  createNotificationDAO,
  createGiftCardEventDAO,
  createDeviceTokenDAO,
} from './dao';
import { createUserService } from './services/user.service';
import { createStampCardEventService } from './services/stampCardEvent.service';
import { createStampCardService } from './services/stampCard.service';
import { createGiftCardService } from './services/giftCard.service';
import { createBusinessService } from './services/business.service';
import { createLocationService } from './services/location.service';
import { createUserNotificationPreferencesService } from './services/userNotificationPreferences.service';
import { createGiftCardEventService } from './services/giftCardEvent.service';
import { createNotificationService } from './services/notification.service';
import { createCheckInService } from './services/checkIn.service';
import { resolveTimezones } from './lib/timezone';
import { createTimezoneService } from './services/timezone.service';
import { createCognitoTokenVerifier } from './lib/auth/token-verifier';
import { cognitoConfig } from './lib/config';
import { createRequireAuth } from './lib/auth/require-auth';
import { createRequireSelf } from './lib/auth/require-self';
import { createPrivateBusinessService } from './services/privateBusiness.service';
import { createOsmImportService } from './services/osmImport.service';
import { createBusinessSearchService } from './services/businessSearch.service';
import {
  createNominatimSource,
  getNominatimConfig,
  type LocationSource,
} from './services/location-source';
import { createDeviceTokenService } from './services/deviceToken.service';
import { createNotificationDeliveryService } from './services/notificationDelivery.service';
import { createLogPushSender } from './services/push-sender';

export const stampCardDAO = createStampCardDAO(pool);
export const stampCardEventDAO = createStampCardEventDAO(pool);
export const businessDAO = createBusinessDAO(pool);
export const locationDAO = createLocationDAO(pool);
export const giftCardDAO = createGiftCardDAO(pool);
export const giftCardEventDAO = createGiftCardEventDAO(pool);
export const userDAO = createUserDAO(pool);
export const userNotificationPreferencesDAO = createUserNotificationPreferencesDAO(pool);
export const notificationDAO = createNotificationDAO(pool);
export const deviceTokenDAO = createDeviceTokenDAO(pool);

export const privateBusinessService = createPrivateBusinessService(businessDAO, locationDAO);
// Built on the first search, so importing composition never needs NOMINATIM_CONTACT.
// One instance, so the rate limiter is shared by every request in this process.
let nominatimSource: LocationSource | undefined;
const locationSource: LocationSource = {
  async searchPlaces(query, near, radiusMeters) {
    nominatimSource ??= createNominatimSource(getNominatimConfig());
    return nominatimSource.searchPlaces(query, near, radiusMeters);
  },
};

export const osmImportService = createOsmImportService(businessDAO, locationDAO, pool);
export const businessSearchService = createBusinessSearchService(
  businessDAO,
  osmImportService,
  locationSource,
);
export const userService = createUserService(userDAO, userNotificationPreferencesDAO, pool);
export const stampCardEventService = createStampCardEventService(
  stampCardEventDAO,
  stampCardDAO,
  pool,
);
export const stampCardService = createStampCardService(
  stampCardDAO,
  userDAO,
  businessDAO,
  privateBusinessService,
  pool,
);
export const giftCardEventService = createGiftCardEventService(giftCardEventDAO, giftCardDAO, pool);
export const giftCardService = createGiftCardService(
  giftCardDAO,
  userDAO,
  businessDAO,
  privateBusinessService,
  giftCardEventService,
  pool,
);
export const businessService = createBusinessService(businessDAO);
export const locationService = createLocationService(locationDAO, businessDAO);
export const userNotificationPreferencesService = createUserNotificationPreferencesService(
  userNotificationPreferencesDAO,
  pool,
);
export const notificationService = createNotificationService(notificationDAO, userDAO);
export const deviceTokenService = createDeviceTokenService(deviceTokenDAO);
export const timezoneService = createTimezoneService(userDAO, resolveTimezones);
// Log-only until the SNS sender lands (Phase 3, slice 6): it marks notifications
// `sent` without delivering anything, so it must not ship to production.
export const pushSender = createLogPushSender();
export const notificationDeliveryService = createNotificationDeliveryService(
  notificationDAO,
  deviceTokenDAO,
  pushSender,
);
export const checkInService = createCheckInService(
  locationDAO,
  userDAO,
  stampCardDAO,
  giftCardDAO,
  userNotificationPreferencesDAO,
  notificationDAO,
  timezoneService,
  notificationDeliveryService,
  pool,
);

export const tokenVerifier = createCognitoTokenVerifier(cognitoConfig);
export const requireAuth = createRequireAuth(tokenVerifier, userService);
export const requireSelf = createRequireSelf(requireAuth);
