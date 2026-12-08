/**
 * Bank of Japan (BOJ) Provider Adapter
 * Fetches data from BOJ Time-Series Data Search API
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';
import { isDatabaseConnectionError } from '@/lib/data/errors';
import { DateRange, formatYearMonth, isWithinDateRange } from './date-range';
import { fetchWithRetry } from './http';

const BOJ_API_BASE = process.env.BOJ_API_BASE_URL || 'https://www.stat-search.boj.or.jp/api/v1';

export interface BojObservation {
  period: string;
  value: string;
}

export async function fetchBojSeries(
  db: string,
  code: string,
  startDate: string = '199804'
): Promise<BojObservation[]> {
  const url = `${BOJ_API_BASE}/getDataCode?format=csv&lang=en&db=${db}&code=${code}&startDate=${startDate}`;
  
  const response = await fetchWithRetry(url, {
    headers: { 
      'Accept': 'text/csv',
      'User-Agent': 'GNLT/1.0 (+https://github.com/psam21/GNLT)',
    },
    next: { revalidate: 86400 },
  });

  if (!response.ok) {
    throw new Error(`BOJ API error for ${db}.${code}: ${response.status} ${response.statusText}`);
  }

  const csvText = await response.text();
  return parseBojCsv(csvText);
}

function parseBojCsv(csvText: string): BojObservation[] {
  const lines = csvText.trim().split('\n');
  if (lines.length < 2) return [];

  // Find the data header line (contains SERIES_CODE)
  let dataStartIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('SERIES_CODE') || lines[i].includes('NAME_OF_TIME_SERIES')) {
      dataStartIndex = i + 1;
      break;
    }
  }

  if (dataStartIndex === -1) return [];

  const observations: BojObservation[] = [];
  for (let i = dataStartIndex; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Parse CSV properly handling quoted fields
    const cols = parseCsvLine(line);
    // Format: SERIES_CODE,NAME_OF_TIME_SERIES,UNIT,FREQUENCY,CATEGORY,LAST_UPDATE,SURVEY_DATES,VALUES
    // We need SURVEY_DATES (index 6) and VALUES (index 7)
    if (cols.length >= 8) {
      const period = cols[6]?.trim();
      const value = cols[7]?.trim();
      if (period && value && value !== 'ND' && value !== '') {
        observations.push({ period: period.trim(), value: value.trim() });
      }
    }
  }
  return observations;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        // Escaped quote
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current);
  return result;
}

function periodToDate(period: string): Date {
  const year = parseInt(period.slice(0, 4), 10);
  const month = parseInt(period.slice(4, 6), 10);
  return new Date(Date.UTC(year, month, 0));
}

export async function storeBojObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: BojObservation[],
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  let stored = 0;

  for (const obs of observations) {
    try {
      const observationDate = periodToDate(obs.period);
      const nativeValue = parseFloat(obs.value);

      if (!isWithinDateRange(observationDate, dateRange)) continue;

      if (isNaN(nativeValue)) {
        errors.push(`Invalid value for ${seriesKey} on ${obs.period}: ${obs.value}`);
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
        },
        create: {
          seriesKey,
          provider: seriesMeta.provider,
          providerId: seriesMeta.providerSeriesId,
          observationDate,
          nativeValue,
          nativeCurrency: seriesMeta.nativeCurrency,
          nativeUnit: seriesMeta.nativeUnit,
          frequency: seriesMeta.nativeFrequency,
          sourceUrl: seriesMeta.sourceUrl,
        },
      });
      stored++;
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
      errors.push(`Failed to store ${seriesKey} on ${obs.period}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStoreBojSeries(
  seriesKey: string,
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  const match = seriesMeta.providerSeriesId.match(/db=([^,]+), code=([^)]+)/);
  if (!match) {
    throw new Error(`Could not parse BOJ providerSeriesId: ${seriesMeta.providerSeriesId}`);
  }
  const [, db, code] = match;

  const startDate = dateRange.startDate ? formatYearMonth(dateRange.startDate) : '199804';
  const observations = await fetchBojSeries(db, code, startDate);
  return storeBojObservations(seriesKey, seriesMeta, observations, dateRange);
}