/**
 * Bank of England (BoE) Provider Adapter
 * Fetches data from BoE Statistical Interactive Database (IADB)
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';
import { isDatabaseConnectionError } from '@/lib/data/errors';
import { DateRange, formatBoeDate, isWithinDateRange } from './date-range';
import { fetchWithRetry } from './http';

const BOE_IADB_BASE = process.env.BOE_IADB_BASE_URL || 'https://www.bankofengland.co.uk/boeapps/database';

export interface BoeObservation {
  date: string; // DD/Mon/YYYY format
  value: string;
  seriesCode: string;
}

export interface BoeAggregationResult {
  observations: BoeObservation[];
  errors: string[];
}

export async function fetchBoeSeries(
  seriesCodes: string[],
  dateFrom: string = '01/Jan/2013',
  dateTo: string = 'now'
): Promise<BoeObservation[]> {
  const codesParam = seriesCodes.join(',');
  const url = `${BOE_IADB_BASE}/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=${encodeURIComponent(dateFrom)}&Dateto=${encodeURIComponent(dateTo)}&SeriesCodes=${encodeURIComponent(codesParam)}&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N`;
  
  const response = await fetchWithRetry(url, {
    headers: { 
      'Accept': 'text/csv',
      'User-Agent': 'Mozilla/5.0 (compatible; GNLT/1.0; +https://github.com/psam21/GNLT)',
    },
    next: { revalidate: 86400 },
  });

  if (!response.ok) {
    throw new Error(`BoE IADB error for ${codesParam}: ${response.status} ${response.statusText}`);
  }

  const csvText = await response.text();
  return parseBoeCsv(csvText, seriesCodes);
}

function parseBoeCsv(csvText: string, expectedCodes: string[]): BoeObservation[] {
  const lines = csvText.trim().split('\n');
  if (lines.length < 2) return [];

  // BoE IADB CSV format with CSVF=TN:
  // First row: date, code1, code2, ...
  // Subsequent rows: DD/Mon/YYYY, value1, value2, ...
  const headers = lines[0].split(',');
  const dateIndex = 0;
  const codeIndices = new Map<string, number>();
  
  expectedCodes.forEach((code) => {
    const idx = headers.findIndex((h) => h.trim() === code);
    if (idx !== -1) codeIndices.set(code, idx);
  });

  const observations: BoeObservation[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const date = cols[dateIndex]?.trim();
    if (!date) continue;

    for (const [code, idx] of codeIndices) {
      const value = cols[idx]?.trim();
      if (value && value !== '' && value !== 'ND') {
        observations.push({ date, value, seriesCode: code });
      }
    }
  }
  return observations;
}

export function parseBoeDate(dateStr: string): Date {
  const isoDate = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDate) {
    const date = new Date(Date.UTC(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3])));
    if (date.toISOString().slice(0, 10) !== dateStr.trim()) {
      throw new Error(`Invalid BoE date: ${dateStr}`);
    }
    return date;
  }

  const dateParts = dateStr.trim().match(/^(\d{1,2})[\/\s-]([A-Za-z]{3})[\/\s-](\d{4})$/);
  if (!dateParts) throw new Error(`Invalid BoE date: ${dateStr}`);
  const day = Number(dateParts[1]);
  const monthStr = dateParts[2];
  const year = Number(dateParts[3]);
  const monthMap: Record<string, number> = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
  };
  const month = monthMap[monthStr];
  if (month === undefined) throw new Error(`Invalid BoE date: ${dateStr}`);
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) {
    throw new Error(`Invalid BoE date: ${dateStr}`);
  }
  return date;
}

export function aggregateBoeComponentObservations(
  observations: BoeObservation[],
  seriesCodes: string[]
): BoeAggregationResult {
  const totals = new Map<string, number>();
  const errors: string[] = [];

  for (const observation of observations) {
    try {
      const date = parseBoeDate(observation.date).toISOString().slice(0, 10);
      const value = Number(observation.value.replace(/,/g, '').trim());
      if (!Number.isFinite(value)) {
        errors.push(`Invalid BoE value for ${observation.seriesCode} on ${observation.date}: ${observation.value}`);
        continue;
      }
      totals.set(date, (totals.get(date) ?? 0) + value);
    } catch (error) {
      errors.push(`Invalid BoE observation for ${observation.seriesCode} on ${observation.date}: ${error}`);
    }
  }

  return {
    observations: Array.from(totals, ([date, value]) => ({
      date,
      value: String(value),
      seriesCode: `weekly_components:${seriesCodes.join('+')}`,
    })).sort((first, second) => first.date.localeCompare(second.date)),
    errors,
  };
}

export async function storeBoeObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: BoeObservation[],
  dateRange: DateRange = {},
  isEstimated = false
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  let stored = 0;

  for (const obs of observations) {
    try {
      const observationDate = parseBoeDate(obs.date);
      const nativeValue = parseFloat(obs.value);

      if (!isWithinDateRange(observationDate, dateRange)) continue;

      if (isNaN(nativeValue)) {
        errors.push(`Invalid value for ${seriesKey} on ${obs.date}: ${obs.value}`);
        continue;
      }

      await prisma.rawObservation.upsert({
        where: {
          seriesKey_observationDate: {
            seriesKey,
            observationDate,
          },
        },
        update: {
          nativeValue,
          retrievalDate: new Date(),
          isEstimated,
        },
        create: {
          seriesKey,
          provider: seriesMeta.provider,
          providerId: obs.seriesCode,
          observationDate,
          nativeValue,
          nativeCurrency: seriesMeta.nativeCurrency,
          nativeUnit: seriesMeta.nativeUnit,
          frequency: seriesMeta.nativeFrequency,
          sourceUrl: seriesMeta.sourceUrl,
          isEstimated,
        },
      });
      stored++;
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
      errors.push(`Failed to store ${seriesKey} on ${obs.date}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStoreBoeSeries(
  seriesKey: string,
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  const alternatives = seriesMeta.alternatives as Record<string, unknown> | undefined;
  const weeklyComponents = alternatives?.weekly_components as string[] | undefined;
  const endDate = dateRange.endDate ?? new Date();
  const requestedStart = dateRange.startDate ?? new Date(Date.UTC(2006, 4, 24));

  if (!weeklyComponents?.length) {
    const startDate = requestedStart > new Date(Date.UTC(2013, 8, 30))
      ? requestedStart
      : new Date(Date.UTC(2013, 8, 30));
    if (startDate > endDate) return { stored: 0, errors: [] };

    const observations = await fetchBoeSeries(
      ['RPQB75A'],
      formatBoeDate(startDate),
      formatBoeDate(endDate)
    );
    return storeBoeObservations(seriesKey, seriesMeta, observations, dateRange);
  }

  const componentCodes = weeklyComponents.map((description) => {
    const code = description.match(/^([A-Z0-9]+)/)?.[1];
    if (!code) throw new Error(`Could not parse BoE series code from: ${description}`);
    return code;
  });
  const errors: string[] = [];
  let stored = 0;
  const legacyEnd = new Date(Date.UTC(2014, 8, 24));
  const componentStart = new Date(Date.UTC(2014, 8, 25));
  const legacyStart = requestedStart > new Date(Date.UTC(2006, 4, 24))
    ? requestedStart
    : new Date(Date.UTC(2006, 4, 24));

  if (legacyStart <= legacyEnd && legacyStart <= endDate) {
    try {
      const legacyObservations = await fetchBoeSeries(
        ['RPWB75A'],
        formatBoeDate(legacyStart),
        formatBoeDate(legacyEnd < endDate ? legacyEnd : endDate)
      );
      const result = await storeBoeObservations(seriesKey, seriesMeta, legacyObservations, dateRange);
      stored += result.stored;
      errors.push(...result.errors);
    } catch (error) {
      errors.push(`Failed to fetch legacy BoE total assets: ${error}`);
    }
  }

  const effectiveComponentStart = requestedStart > componentStart ? requestedStart : componentStart;
  if (effectiveComponentStart <= endDate) {
    try {
      const componentObservations = await fetchBoeSeries(
        componentCodes,
        formatBoeDate(effectiveComponentStart),
        formatBoeDate(endDate)
      );
      const aggregated = aggregateBoeComponentObservations(componentObservations, componentCodes);
      const result = await storeBoeObservations(
        seriesKey,
        seriesMeta,
        aggregated.observations,
        dateRange,
        true
      );
      stored += result.stored;
      errors.push(...aggregated.errors, ...result.errors);
    } catch (error) {
      errors.push(`Failed to fetch BoE weekly component totals: ${error}`);
    }
  }

  return { stored, errors };
}