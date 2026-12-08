/**
 * European Central Bank (ECB) Provider Adapter
 * Fetches data from ECB SDMX 2.1 REST API
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';
import { isDatabaseConnectionError } from '@/lib/data/errors';
import { DateRange, formatIsoDate, isWithinDateRange } from './date-range';
import { fetchWithRetry } from './http';

const ECB_SDMX_BASE = process.env.ECB_SDMX_BASE_URL || 'https://data-api.ecb.europa.eu/service/data';

export interface EcbObservation {
  date: string; // YYYY-MM-DD or YYYY-Www
  value: string;
}

export async function fetchEcbSeries(
  dataflow: string,
  key: string,
  startPeriod?: string,
  endPeriod?: string
): Promise<EcbObservation[]> {
  const params = new URLSearchParams({ format: 'csvdata' });
  if (startPeriod) params.set('startPeriod', startPeriod);
  if (endPeriod) params.set('endPeriod', endPeriod);
  const url = `${ECB_SDMX_BASE}/${dataflow}/${key}?${params}`;
  
  const response = await fetchWithRetry(url, {
    headers: { 
      'Accept': 'text/csv',
      'User-Agent': 'GNLT/1.0 (+https://github.com/psam21/GNLT)',
    },
    next: { revalidate: 86400 },
  });

  if (!response.ok) {
    throw new Error(`ECB SDMX error for ${dataflow}/${key}: ${response.status} ${response.statusText}`);
  }

  const csvText = await response.text();
  return parseEcbCsv(csvText);
}

function parseEcbCsv(csvText: string): EcbObservation[] {
  const lines = csvText.trim().split('\n');
  if (lines.length < 2) return [];

  // ECB SDMX CSV format varies; find the data rows
  // Typically: TIME_PERIOD,OBS_VALUE,...
  const headerLine = lines.findIndex((l) => l.includes('TIME_PERIOD') || l.includes('OBS_VALUE'));
  if (headerLine === -1) return [];

  const headers = lines[headerLine].split(',');
  const timeIndex = headers.findIndex((h) => h === 'TIME_PERIOD' || h === 'TIME');
  const valueIndex = headers.findIndex((h) => h === 'OBS_VALUE' || h === 'OBS_VALUE_STATUS');

  if (timeIndex === -1 || valueIndex === -1) {
    // Try alternative: last column is value, first is time
    return lines.slice(headerLine + 1).map((line) => {
      const cols = line.split(',');
      return { date: cols[0]?.trim(), value: cols[cols.length - 1]?.trim() };
    }).filter((o) => o.date && o.value);
  }

  const observations: EcbObservation[] = [];
  for (let i = headerLine + 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const date = cols[timeIndex]?.trim();
    const value = cols[valueIndex]?.trim();
    if (date && value && value !== 'NaN') {
      observations.push({ date, value });
    }
  }
  return observations;
}

function parseEcbDate(dateStr: string): Date {
  // Handle formats: YYYY-MM-DD, YYYY-Www, YYYY-Qq
  if (dateStr.includes('-W')) {
    // Weekly: 2026-W48
    const [yearStr, weekStr] = dateStr.split('-W');
    const year = parseInt(yearStr, 10);
    const week = parseInt(weekStr, 10);
    // Approximate: Jan 4 + (week-1)*7 days
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const dayOfWeek = jan4.getUTCDay(); // 0=Sun
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const firstMonday = new Date(jan4);
    firstMonday.setUTCDate(jan4.getUTCDate() + mondayOffset);
    const targetDate = new Date(firstMonday);
    targetDate.setUTCDate(firstMonday.getUTCDate() + (week - 1) * 7 + 4); // Friday of that week
    return targetDate;
  }
  if (dateStr.includes('-Q')) {
    // Quarterly: 2026-Q3
    const [yearStr, quarterStr] = dateStr.split('-Q');
    const year = parseInt(yearStr, 10);
    const quarter = parseInt(quarterStr.replace('Q', ''), 10);
    const month = quarter * 3 - 1; // End of quarter month (0-indexed)
    return new Date(Date.UTC(year, month + 1, 0)); // Last day of quarter
  }
  // Daily: YYYY-MM-DD
  return new Date(dateStr);
}

export async function storeEcbObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: EcbObservation[],
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  let stored = 0;

  for (const obs of observations) {
    try {
      const observationDate = parseEcbDate(obs.date);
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
      errors.push(`Failed to store ${seriesKey} on ${obs.date}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStoreEcbSeries(
  seriesKey: string,
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  // Parse providerSeriesId: "ILM.W.U2.C.T000000.Z5.Z01"
  const parts = seriesMeta.providerSeriesId.split('.');
  if (parts.length < 2) {
    throw new Error(`Could not parse ECB providerSeriesId: ${seriesMeta.providerSeriesId}`);
  }
  const dataflow = parts[0];
  const key = parts.slice(1).join('.');

  const startPeriod = dateRange.startDate ? formatIsoDate(dateRange.startDate) : undefined;
  const endPeriod = dateRange.endDate ? formatIsoDate(dateRange.endDate) : undefined;
  const observations = await fetchEcbSeries(dataflow, key, startPeriod, endPeriod);
  return storeEcbObservations(seriesKey, seriesMeta, observations, dateRange);
}