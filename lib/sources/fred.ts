/**
 * FRED (Federal Reserve Economic Data) Provider Adapter
 * Fetches data from FRED API or CSV endpoints
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';
import { isDatabaseConnectionError } from '@/lib/data/errors';
import { chunkArray, DateRange, formatIsoDate, isWithinDateRange } from './date-range';
import { fetchWithRetry } from './http';

const FRED_API_BASE = 'https://api.stlouisfed.org/fred';
const FRED_CSV_BASE = 'https://fred.stlouisfed.org/graph/fredgraph.csv';
const FRED_API_KEY_PATTERN = /^[a-z0-9]{32}$/;
const SOURCE_USER_AGENT = 'GNLT/1.0 (+https://github.com/psam21/GNLT)';

export interface FredObservation {
  date: string;
  value: string;
}

export interface FredSeriesResponse {
  observations: FredObservation[];
}

export async function fetchFredSeries(
  seriesId: string,
  apiKey?: string,
  useCsv = false,
  dateRange: DateRange = {}
): Promise<FredObservation[]> {
  if (useCsv || !apiKey || !FRED_API_KEY_PATTERN.test(apiKey)) {
    if (apiKey && !FRED_API_KEY_PATTERN.test(apiKey)) {
      console.warn('FRED_API_KEY has an invalid format; using the public CSV endpoint.');
    }
    return fetchFredSeriesCsv(seriesId, dateRange);
  }
  return fetchFredSeriesApi(seriesId, apiKey, dateRange);
}

async function fetchFredSeriesApi(
  seriesId: string,
  apiKey: string,
  dateRange: DateRange
): Promise<FredObservation[]> {
  const params = new URLSearchParams({
    series_id: seriesId,
    api_key: apiKey,
    file_type: 'json',
    sort_order: 'asc',
  });
  if (dateRange.startDate) params.set('observation_start', formatIsoDate(dateRange.startDate));
  if (dateRange.endDate) params.set('observation_end', formatIsoDate(dateRange.endDate));
  const url = `${FRED_API_BASE}/series/observations?${params}`;
  
  const response = await fetchWithRetry(url, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': SOURCE_USER_AGENT,
    },
    next: { revalidate: 3600 },
  });

  if (!response.ok) {
    throw new Error(`FRED API error for ${seriesId}: ${response.status} ${response.statusText}`);
  }

  const data: FredSeriesResponse = await response.json();
  return data.observations
    .filter((obs) => obs.value !== '.')
    .map((obs) => ({
      date: obs.date,
      value: obs.value,
    }));
}

async function fetchFredSeriesCsv(seriesId: string, dateRange: DateRange): Promise<FredObservation[]> {
  const params = new URLSearchParams({ id: seriesId });
  if (dateRange.startDate) params.set('cosd', formatIsoDate(dateRange.startDate));
  if (dateRange.endDate) params.set('coed', formatIsoDate(dateRange.endDate));
  const url = `${FRED_CSV_BASE}?${params}`;
  
  const response = await fetchWithRetry(url, {
    headers: {
      'Accept': 'text/csv',
      'User-Agent': SOURCE_USER_AGENT,
    },
    next: { revalidate: 3600 },
  });

  if (!response.ok) {
    throw new Error(`FRED CSV error for ${seriesId}: ${response.status} ${response.statusText}`);
  }

  const csvText = await response.text();
  return parseFredCsv(csvText, seriesId);
}

function parseFredCsv(csvText: string, seriesId: string): FredObservation[] {
  const lines = csvText.trim().split('\n');
  if (lines.length < 2) return [];

  const headers = lines[0].split(',');
  const dateIndex = headers.findIndex((h) => h.toLowerCase().includes('date'));
  const valueIndex = headers.findIndex((h) => h === seriesId || h.toLowerCase().includes('value'));

  if (dateIndex === -1 || valueIndex === -1) {
    throw new Error(`Could not parse FRED CSV for ${seriesId}: headers=${headers.join(',')}`);
  }

  const observations: FredObservation[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const date = cols[dateIndex]?.trim();
    const value = cols[valueIndex]?.trim();
    if (date && value && value !== '.') {
      observations.push({ date, value });
    }
  }
  return observations;
}

export async function storeRawObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: FredObservation[],
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  const observationsByDate = new Map<number, { date: string; observationDate: Date; nativeValue: number }>();

  for (const obs of observations) {
    const observationDate = new Date(`${obs.date}T00:00:00.000Z`);
    const nativeValue = Number(obs.value);

    if (Number.isNaN(observationDate.getTime()) || !Number.isFinite(nativeValue)) {
      errors.push(`Invalid value for ${seriesKey} on ${obs.date}: ${obs.value}`);
      continue;
    }
    if (!isWithinDateRange(observationDate, dateRange)) continue;
    observationsByDate.set(observationDate.getTime(), { date: obs.date, observationDate, nativeValue });
  }

  const rows = [...observationsByDate.values()];
  if (rows.length === 0) return { stored: 0, errors };

  const existing = await prisma.rawObservation.findMany({
    where: {
      seriesKey,
      observationDate: { in: rows.map((row) => row.observationDate) },
    },
    select: { observationDate: true, nativeValue: true },
  });
  const existingByDate = new Map(
    existing.map((row) => [row.observationDate.getTime(), Number(row.nativeValue)])
  );
  const rowsToCreate = rows.filter((row) => !existingByDate.has(row.observationDate.getTime()));
  const rowsToUpdate = rows.filter((row) =>
    existingByDate.has(row.observationDate.getTime()) &&
    existingByDate.get(row.observationDate.getTime()) !== row.nativeValue
  );
  let stored = existingByDate.size;

  for (const row of rowsToUpdate) {
    try {
      await prisma.rawObservation.updateMany({
        where: { seriesKey, observationDate: row.observationDate },
        data: { nativeValue: row.nativeValue, retrievalDate: new Date() },
      });
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
      stored--;
      errors.push(`Failed to update ${seriesKey} on ${row.date}: ${error}`);
    }
  }

  for (const chunk of chunkArray(rowsToCreate, 500)) {
    try {
      const result = await prisma.rawObservation.createMany({
        data: chunk.map(({ observationDate, nativeValue }) => ({
          seriesKey,
          provider: seriesMeta.provider,
          providerId: seriesMeta.providerSeriesId,
          observationDate,
          nativeValue,
          nativeCurrency: seriesMeta.nativeCurrency,
          nativeUnit: seriesMeta.nativeUnit,
          frequency: seriesMeta.nativeFrequency,
          sourceUrl: seriesMeta.sourceUrl,
        })),
        skipDuplicates: true,
      });
      stored += result.count;
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
      errors.push(`Failed to bulk-store ${seriesKey}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStoreFredSeries(
  seriesKey: string,
  apiKey?: string,
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  const observations = await fetchFredSeries(seriesMeta.providerSeriesId, apiKey, false, dateRange);
  return storeRawObservations(seriesKey, seriesMeta, observations, dateRange);
}