import { parseBackfillOptions } from '@/lib/ingestion/backfill';
import { getDeltaStartDate, getFxContextStartDate } from '@/lib/ingestion/incremental';
import { formatBoeDate, formatIsoDate, formatYearMonth, isWithinDateRange } from '@/lib/sources/date-range';

describe('Backfill options', () => {
  it('leaves explicit date bounds unset by default', () => {
    expect(parseBackfillOptions([])).toEqual({});
  });

  it('parses date limits and deduplicates selected frequencies', () => {
    expect(parseBackfillOptions([
      '--from', '2024-01-01',
      '--to=2024-12-31',
      '--frequencies', 'weekly,monthly,weekly',
    ])).toEqual({
      startDate: new Date('2024-01-01T00:00:00.000Z'),
      endDate: new Date('2024-12-31T00:00:00.000Z'),
      frequencies: ['weekly', 'monthly'],
    });
  });

  it.each([
    [['--from', '2024-02-30'], '--from is not a valid date: 2024-02-30'],
    [['--from', '2025-01-01', '--to', '2024-12-31'], '--from must be on or before --to'],
    [['--frequencies', 'yearly'], '--frequencies must be a comma-separated list of daily, weekly, monthly; received yearly'],
    [['--from', '2024-01-01', '--from', '2024-02-01'], 'Backfill option provided more than once: --from'],
  ])('rejects invalid arguments %#', (args, message) => {
    expect(() => parseBackfillOptions(args as string[])).toThrow(message);
  });
});

describe('Incremental backfill start date', () => {
  const coverageStart = new Date('2000-01-01T00:00:00.000Z');

  it('starts from the configured coverage date when there is no stored observation', () => {
    expect(getDeltaStartDate(null, coverageStart, 30)).toEqual(coverageStart);
  });

  it('rewinds from the latest observation by the overlap without crossing coverage', () => {
    expect(getDeltaStartDate(
      new Date('2026-12-01T00:00:00.000Z'),
      coverageStart,
      14
    )).toEqual(new Date('2026-11-17T00:00:00.000Z'));

    expect(getDeltaStartDate(
      new Date('2000-01-10T00:00:00.000Z'),
      coverageStart,
      30
    )).toEqual(coverageStart);
  });
});

describe('FX conversion context window', () => {
  it('fetches 30 days before an explicit source range', () => {
    expect(getFxContextStartDate(
      'USD/JPY',
      new Date('2026-01-01T00:00:00.000Z')
    )).toEqual(new Date('2025-12-02T00:00:00.000Z'));
  });

  it('does not request rates before the FX series begins', () => {
    expect(getFxContextStartDate(
      'EUR/USD',
      new Date('1999-01-10T00:00:00.000Z')
    )).toEqual(new Date('1999-01-04T00:00:00.000Z'));
  });
});

describe('Backfill date ranges', () => {
  const startDate = new Date('2024-01-01T00:00:00.000Z');
  const endDate = new Date('2024-01-31T00:00:00.000Z');

  it('includes observations on both boundaries and excludes dates outside the range', () => {
    expect(isWithinDateRange(startDate, { startDate, endDate })).toBe(true);
    expect(isWithinDateRange(endDate, { startDate, endDate })).toBe(true);
    expect(isWithinDateRange(new Date('2023-12-31T00:00:00.000Z'), { startDate, endDate })).toBe(false);
    expect(isWithinDateRange(new Date('2024-02-01T00:00:00.000Z'), { startDate, endDate })).toBe(false);
  });

  it('formats provider-specific date parameters in UTC', () => {
    const date = new Date('2024-02-03T23:30:00.000Z');
    expect(formatIsoDate(date)).toBe('2024-02-03');
    expect(formatYearMonth(date)).toBe('202402');
    expect(formatBoeDate(date)).toBe('03/Feb/2024');
  });
});
