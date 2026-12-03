import { describe, expect, it } from 'vitest';
import { SETTLEMENT_WINDOW_MS, fetchWindowStart } from './window';

const NOW = Date.UTC(2026, 7, 16, 12, 0, 0); // 2026-08-16T12:00:00Z
const day = 24 * 60 * 60 * 1000;

describe('fetchWindowStart', () => {
  it('reaches back a full settlement window when the cursor is recent', () => {
    // The bug this exists for: the cursor trails real time by ten minutes, so
    // a Thursday purchase settling on Saturday was never re-read.
    const cursor = new Date(NOW - 10 * 60 * 1000);
    expect(fetchWindowStart(cursor, null, NOW).getTime()).toBe(NOW - SETTLEMENT_WINDOW_MS);
  });

  it('keeps the cursor when it is already older than the window', () => {
    // A dormant account (nothing synced for a month) must not have its reach
    // *shortened* — it still needs everything since it last looked.
    const cursor = new Date(NOW - 30 * day);
    expect(fetchWindowStart(cursor, null, NOW).getTime()).toBe(cursor.getTime());
  });

  it('never reads before syncFromDate, even though the window wants to', () => {
    // syncFromDate is the link-time cutoff protecting hand-entered rows.
    // Reading past it would re-import transactions the app never owned.
    const cursor = new Date(NOW - 10 * 60 * 1000);
    const start = fetchWindowStart(cursor, '2026-08-14', NOW);
    expect(start.toISOString()).toBe('2026-08-14T00:00:00.000Z');
  });

  it('applies the window when syncFromDate is older than it', () => {
    const cursor = new Date(NOW - 10 * 60 * 1000);
    expect(fetchWindowStart(cursor, '2026-01-01', NOW).getTime()).toBe(NOW - SETTLEMENT_WINDOW_MS);
  });

  it('clamps a cursor that predates syncFromDate up to the cutoff', () => {
    const cursor = new Date(NOW - 300 * day);
    expect(fetchWindowStart(cursor, '2026-07-07', NOW).toISOString()).toBe(
      '2026-07-07T00:00:00.000Z',
    );
  });

  it('ignores an unparseable syncFromDate rather than returning Invalid Date', () => {
    const cursor = new Date(NOW - 10 * 60 * 1000);
    const start = fetchWindowStart(cursor, 'not-a-date', NOW);
    expect(Number.isNaN(start.getTime())).toBe(false);
    expect(start.getTime()).toBe(NOW - SETTLEMENT_WINDOW_MS);
  });
});
