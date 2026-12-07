import { describe, it, expect } from 'vitest';
import { toBoundingBox } from '../../services/geo';

describe('toBoundingBox', () => {
  it('has equal lat and lng deltas at the equator', () => {
    const box = toBoundingBox(0, 0, 1000);
    expect(box.lngDelta).toBeCloseTo(box.latDelta, 6);
  });

  it('widens the lng delta with latitude (about 2x at 60 degrees)', () => {
    const box = toBoundingBox(60, 0, 1000);
    expect(box.lngDelta / box.latDelta).toBeCloseTo(2, 2);
  });

  it('stays finite at the pole', () => {
    expect(Number.isFinite(toBoundingBox(90, 0, 1000).lngDelta)).toBe(true);
  });

  it('echoes the centre point', () => {
    expect(toBoundingBox(49.28, -123.12, 100)).toMatchObject({ lat: 49.28, lng: -123.12 });
  });
});
