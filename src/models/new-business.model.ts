import { BusinessType } from './business.model';

export type NewBusinessInput = {
  name: string;
  type: BusinessType;
  address: string;
  lat: number;
  lng: number;
  geofence_radius?: number;
};
