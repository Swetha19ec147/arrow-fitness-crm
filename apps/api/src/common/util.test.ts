import { describe, expect, it } from 'vitest';
import { isoDate } from './util';

describe('isoDate', () => {
  it('accepts real calendar dates, including a leap day', () => {
    for (const d of ['2026-11-02', '2028-02-29', '2026-12-31', '2026-01-01', '2100-02-28']) expect(isoDate.safeParse(d).success, d).toBe(true);
  });

  it('refuses dates that look right but do not exist, so the database never has to reject them', () => {
    for (const d of ['2026-99-99', '2026-13-01', '2026-00-10', '2026-02-30', '2026-02-29', '2100-02-29', '2026-04-31', '2026-11-00', '0000-01-01']) {
      expect(isoDate.safeParse(d).success, d).toBe(false);
    }
  });

  it('refuses anything that is not written as YYYY-MM-DD', () => {
    for (const d of ['2026-1-2', '02-11-2026', '2026/11/02', '2026-11-02T00:00:00Z', ' 2026-11-02', '', 'tomorrow']) {
      expect(isoDate.safeParse(d).success, d).toBe(false);
    }
  });
});
