import { describe, it, expect } from 'vitest';
import { allowedSources, NOTIFICATION_STATUSES } from '../../models/notification.model';

describe('allowedSources', () => {
  it('only lets pending become sent or failed', () => {
    expect(allowedSources('sent')).toEqual(['pending']);
    expect(allowedSources('failed')).toEqual(['pending']);
  });

  it('lets read be reached from every non-read status', () => {
    expect([...allowedSources('read')].sort()).toEqual(['failed', 'pending', 'sent']);
  });

  it('never allows a move back to pending', () => {
    expect(allowedSources('pending')).toEqual([]);
  });

  it.each(NOTIFICATION_STATUSES)('never lists %s as a source of itself', (status) => {
    expect(allowedSources(status)).not.toContain(status);
  });
});
