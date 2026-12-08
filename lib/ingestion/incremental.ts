import { getFxByPair, getSeriesByKey } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';
import { retryDatabaseOperation } from '@/lib/data/retry';

function subtractDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() - days);
  return result;
}

function maxDate(first: Date, second: Date): Date {
  return first > second ? first : second;
}

export function getDeltaStartDate(
  latestObservation: Date | null,
  coverageStart: Date,
  overlapDays: number
): Date {
  if (!latestObservation) return new Date(coverageStart);
  return maxDate(coverageStart, subtractDays(latestObservation, overlapDays));
}

export function getSeriesCoverageStartDate(seriesKey: string): Date {
  if (seriesKey === 'ecb_total_assets') return new Date(Date.UTC(1998, 11, 31));
  if (seriesKey === 'pboc_total_assets') return new Date(Date.UTC(2015, 0, 1));
  if (seriesKey === 'boe_total_assets') return new Date(Date.UTC(2006, 4, 24));

  const coverageStart = getSeriesByKey(seriesKey)?.coverageStart.match(/\d{4}-\d{2}-\d{2}|\d{4}-\d{2}/)?.[0];
  if (!coverageStart) throw new Error(`No usable coverage start date configured for ${seriesKey}`);
  const date = /^\d{4}-\d{2}$/.test(coverageStart) ? `${coverageStart}-01` : coverageStart;
  return new Date(`${date}T00:00:00.000Z`);
}

export function getSeriesOverlapDays(seriesKey: string): number {
  if (seriesKey === 'pboc_total_assets') return 62;
  const frequency = getSeriesByKey(seriesKey)?.nativeFrequency.toLowerCase() ?? '';
  if (frequency.includes('quarter')) return 120;
  if (frequency.includes('month')) return 62;
  if (frequency.includes('week')) return 28;
  if (frequency.includes('day')) return 14;
  return 31;
}

export async function getIncrementalRawStartDate(
  seriesKey: string,
  endDate: Date = new Date()
): Promise<Date> {
  const coverageStart = getSeriesCoverageStartDate(seriesKey);
  if (seriesKey === 'pboc_total_assets') {
    const latest = await retryDatabaseOperation(
      `Read latest ${seriesKey} observation`,
      () => prisma.rawObservation.findFirst({
        where: { seriesKey, observationDate: { lte: endDate } },
        orderBy: { observationDate: 'desc' },
        select: { observationDate: true },
      })
    );
    const initialYearStart = new Date(Date.UTC(endDate.getUTCFullYear(), 0, 1));
    if (!latest) return maxDate(coverageStart, initialYearStart);
    return getDeltaStartDate(
      latest.observationDate,
      coverageStart,
      getSeriesOverlapDays(seriesKey)
    );
  }

  const latest = await retryDatabaseOperation(
    `Read latest ${seriesKey} observation`,
    () => prisma.rawObservation.findFirst({
      where: { seriesKey, observationDate: { lte: endDate } },
      orderBy: { observationDate: 'desc' },
      select: { observationDate: true },
    })
  );
  return getDeltaStartDate(
    latest?.observationDate ?? null,
    coverageStart,
    getSeriesOverlapDays(seriesKey)
  );
}

export async function getIncrementalFxStartDate(
  pair: string,
  endDate: Date = new Date()
): Promise<Date> {
  const fxSeries = getFxByPair(pair);
  if (!fxSeries) throw new Error(`FX metadata not found for pair: ${pair}`);

  const coverageStart = new Date(`${fxSeries.start}T00:00:00.000Z`);
  const latest = await retryDatabaseOperation(
    `Read latest ${pair} FX rate`,
    () => prisma.fxObservation.findFirst({
      where: { pair, provider: 'FRED', observationDate: { lte: endDate } },
      orderBy: { observationDate: 'desc' },
      select: { observationDate: true },
    })
  );
  return getDeltaStartDate(latest?.observationDate ?? null, coverageStart, 14);
}

export function getFxContextStartDate(pair: string, requestedStart: Date): Date {
  const fxSeries = getFxByPair(pair);
  if (!fxSeries) throw new Error(`FX metadata not found for pair: ${pair}`);

  const coverageStart = new Date(`${fxSeries.start}T00:00:00.000Z`);
  const conversionContextStart = subtractDays(requestedStart, 30);
  return maxDate(coverageStart, conversionContextStart);
}
