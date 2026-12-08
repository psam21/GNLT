/**
 * Period Aggregation Tests
 * Tests daily, weekly, monthly aggregation rules
 */

import { 
  generateFrequencyDates, 
  getPeriodEndDates,
  getAlignedComponentDates, 
  isCarriedForwardForFrequency,
  getDataFreshnessStatus,
  getPresetStartDate,
  DATE_RANGE_PRESETS 
} from '@/lib/calculations/period-aggregation';

describe('Period Aggregation', () => {
  describe('generateFrequencyDates', () => {
    it('generates daily dates correctly', () => {
      const start = new Date('2024-01-01T12:00:00Z'); // Midday to avoid timezone issues
      const end = new Date('2024-01-05T12:00:00Z');
      const dates = generateFrequencyDates(start, end, 'daily');
      
      expect(dates.length).toBe(5);
      expect(dates[0].toISOString().split('T')[0]).toBe('2024-01-01');
      expect(dates[4].toISOString().split('T')[0]).toBe('2024-01-05');
    });

    describe('getPeriodEndDates', () => {
      const dates = [
        new Date('2026-12-01T00:00:00.000Z'),
        new Date('2026-12-02T00:00:00.000Z'),
        new Date('2026-12-06T00:00:00.000Z'),
        new Date('2026-12-07T00:00:00.000Z'),
        new Date('2026-12-08T00:00:00.000Z'),
        new Date('2027-01-01T00:00:00.000Z'),
      ];

      it('keeps every available date for daily calculations', () => {
        expect(getPeriodEndDates(dates, 'daily')).toEqual(dates);
      });

      it('keeps the latest observed date in each Monday-to-Sunday week', () => {
        expect(getPeriodEndDates(dates, 'weekly')).toEqual([
          new Date('2026-12-06T00:00:00.000Z'),
          new Date('2026-12-08T00:00:00.000Z'),
          new Date('2027-01-01T00:00:00.000Z'),
        ]);
      });

      it('keeps the latest observed date in each calendar month', () => {
        expect(getPeriodEndDates(dates, 'monthly')).toEqual([
          new Date('2026-12-08T00:00:00.000Z'),
          new Date('2027-01-01T00:00:00.000Z'),
        ]);
      });
    });

    it('generates weekly dates (Monday start) correctly', () => {
      const start = new Date('2024-01-01T12:00:00Z'); // Monday
      const end = new Date('2024-01-22T12:00:00Z'); // 3 weeks
      const dates = generateFrequencyDates(start, end, 'weekly');
      
      expect(dates.length).toBe(4); // Jan 1, 8, 15, 22
      expect(dates[0].getDay()).toBe(1); // Monday
      expect(dates[1].getDay()).toBe(1);
    });

    it('generates monthly dates (1st of month) correctly', () => {
      const start = new Date('2024-01-15T12:00:00Z');
      const end = new Date('2024-04-10T12:00:00Z');
      const dates = generateFrequencyDates(start, end, 'monthly');
      
      // Monthly normalizes to 1st of current month, so Jan 15 -> Jan 1
      expect(dates.length).toBe(4); // Jan 1, Feb 1, Mar 1, Apr 1
      expect(dates[0].getUTCDate()).toBe(1);
      expect(dates[0].getUTCMonth()).toBe(0); // January (0-indexed)
    });
  });

  describe('isCarriedForwardForFrequency', () => {
    it('marks monthly data as carried forward for daily frequency', () => {
      expect(isCarriedForwardForFrequency('monthly (end of period)', 'daily', 5)).toBe(true);
      expect(isCarriedForwardForFrequency('quarterly', 'daily', 5)).toBe(true);
    });

    it('marks quarterly data as carried forward for weekly frequency', () => {
      expect(isCarriedForwardForFrequency('quarterly', 'weekly', 5)).toBe(true);
    });

    it('does not mark weekly data as carried forward for weekly frequency', () => {
      expect(isCarriedForwardForFrequency('weekly (as of Wednesday)', 'weekly', 5)).toBe(false);
    });

    it('does not mark daily data as carried forward for daily frequency', () => {
      expect(isCarriedForwardForFrequency('daily (business days)', 'daily', 2)).toBe(false);
    });

    it('marks old daily data as carried forward', () => {
      expect(isCarriedForwardForFrequency('daily (business days)', 'daily', 10)).toBe(true);
    });

    it('marks old weekly data as carried forward', () => {
      expect(isCarriedForwardForFrequency('weekly (as of Wednesday)', 'weekly', 20)).toBe(true);
    });

    it('marks old monthly data as carried forward', () => {
      expect(isCarriedForwardForFrequency('monthly (end of period)', 'monthly', 70)).toBe(true);
    });
  });

  describe('getDataFreshnessStatus', () => {
    it('returns fresh when all components are fresh', () => {
      const aligned = {
        fed: { isCarriedForward: false, ageDays: 2 },
        boj: { isCarriedForward: false, ageDays: 5 },
      };
      expect(getDataFreshnessStatus(aligned)).toBe('fresh');
    });

    it('returns stale when any component is carried forward', () => {
      const aligned = {
        fed: { isCarriedForward: false, ageDays: 2 },
        boj: { isCarriedForward: true, ageDays: 30 },
      };
      expect(getDataFreshnessStatus(aligned)).toBe('stale');
    });

    it('returns stale when any component is very old', () => {
      const aligned = {
        fed: { isCarriedForward: false, ageDays: 2 },
        boj: { isCarriedForward: false, ageDays: 45 },
      };
      expect(getDataFreshnessStatus(aligned)).toBe('stale');
    });

    it('returns mixed when some fresh some old but not stale', () => {
      const aligned = {
        fed: { isCarriedForward: false, ageDays: 2 },
        boj: { isCarriedForward: false, ageDays: 15 },
      };
      expect(getDataFreshnessStatus(aligned)).toBe('mixed');
    });
  });

  describe('Date Range Presets', () => {
    it('has correct presets', () => {
      expect(DATE_RANGE_PRESETS).toEqual([
        { label: '1Y', months: 12 },
        { label: '3Y', months: 36 },
        { label: '5Y', months: 60 },
        { label: '10Y', months: 120 },
        { label: 'All', months: 0 },
      ]);
    });

    it('calculates preset start dates correctly', () => {
      const endDate = new Date('2024-06-15');
      
      const oneYear = getPresetStartDate(DATE_RANGE_PRESETS[0], endDate);
      expect(oneYear.getFullYear()).toBe(2023);
      expect(oneYear.getMonth()).toBe(5); // June
      
      const all = getPresetStartDate(DATE_RANGE_PRESETS[4], endDate);
      expect(all.getFullYear()).toBe(1990);
    });
  });
});