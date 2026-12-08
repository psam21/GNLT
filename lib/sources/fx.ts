/**
 * FX Rates Provider Adapter
 * Fetches FX rates from FRED H.10 series (primary) with ECB/BOJ cross-checks
 */

import { FX_REGISTRY, FxSeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';
import { isDatabaseConnectionError } from '@/lib/data/errors';
import { chunkArray, DateRange, formatIsoDate, isWithinDateRange } from './date-range';
import { fetchWithRetry } from './http';

const FRED_CSV_BASE = 'https://fred.stlouisfed.org/graph/fredgraph.csv';
const SOURCE_USER_AGENT = 'GNLT/1.0 (+https://github.com/psam21/GNLT)';

export interface FxObservation {
  date: string;
  rate: number;
}

export async function fetchFredFxSeries(seriesId: string, dateRange: DateRange = {}): Promise<FxObservation[]> {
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
    throw new Error(`FRED FX CSV error for ${seriesId}: ${response.status} ${response.statusText}`);
  }

  const csvText = await response.text();
  return parseFredFxCsv(csvText, seriesId);
}

function parseFredFxCsv(csvText: string, seriesId: string): FxObservation[] {
  const lines = csvText.trim().split('\n');
  if (lines.length < 2) return [];

  const headers = lines[0].split(',');
  const dateIndex = headers.findIndex((h) => h.toLowerCase().includes('date'));
  const valueIndex = headers.findIndex((h) => h === seriesId || h.toLowerCase().includes('value'));

  if (dateIndex === -1 || valueIndex === -1) {
    throw new Error(`Could not parse FRED FX CSV for ${seriesId}: headers=${headers.join(',')}`);
  }

  const observations: FxObservation[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const date = cols[dateIndex]?.trim();
    const value = cols[valueIndex]?.trim();
    if (date && value && value !== '.') {
      const rate = parseFloat(value);
      if (!isNaN(rate) && rate > 0) {
        observations.push({ date, rate });
      }
    }
  }
  return observations;
}

export async function storeFxObservations(
  pair: string,
  fxMeta: FxSeriesMetadata,
  observations: FxObservation[],
  provider: string = 'FRED',
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  const observationsByDate = new Map<number, { date: string; observationDate: Date; rate: number }>();

  for (const obs of observations) {
    const observationDate = new Date(`${obs.date}T00:00:00.000Z`);
    if (!Number.isFinite(obs.rate) || Number.isNaN(observationDate.getTime())) {
      errors.push(`Invalid FX rate for ${pair} on ${obs.date}: ${obs.rate}`);
      continue;
    }
    if (!isWithinDateRange(observationDate, dateRange)) continue;
    observationsByDate.set(observationDate.getTime(), { date: obs.date, observationDate, rate: obs.rate });
  }

  const rows = [...observationsByDate.values()];
  if (rows.length === 0) return { stored: 0, errors };

  const existing = await prisma.fxObservation.findMany({
    where: {
      pair,
      provider,
      observationDate: { in: rows.map((row) => row.observationDate) },
    },
    select: { observationDate: true, rate: true },
  });
  const existingByDate = new Map(
    existing.map((row) => [row.observationDate.getTime(), Number(row.rate)])
  );
  const rowsToCreate = rows.filter((row) => !existingByDate.has(row.observationDate.getTime()));
  const rowsToUpdate = rows.filter((row) =>
    existingByDate.has(row.observationDate.getTime()) &&
    existingByDate.get(row.observationDate.getTime()) !== row.rate
  );
  let stored = existingByDate.size;

  for (const row of rowsToUpdate) {
    try {
      await prisma.fxObservation.updateMany({
        where: { pair, provider, observationDate: row.observationDate },
        data: { rate: row.rate, retrievalDate: new Date() },
      });
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
      stored--;
      errors.push(`Failed to update FX ${pair} on ${row.date}: ${error}`);
    }
  }

  for (const chunk of chunkArray(rowsToCreate, 500)) {
    try {
      const result = await prisma.fxObservation.createMany({
        data: chunk.map(({ observationDate, rate }) => ({
          pair,
          provider,
          providerId: fxMeta.id,
          observationDate,
          rate,
          quoteConvention: fxMeta.quote,
          sourceUrl: fxMeta.url,
        })),
        skipDuplicates: true,
      });
      stored += result.count;
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
      errors.push(`Failed to bulk-store FX ${pair}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStoreFredFxSeries(
  pair: string,
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const fxMeta = FX_REGISTRY.find((f) => f.pair === pair);
  if (!fxMeta) {
    throw new Error(`FX pair ${pair} not found in registry`);
  }

  const observations = await fetchFredFxSeries(fxMeta.id, dateRange);
  return storeFxObservations(pair, fxMeta, observations, 'FRED', dateRange);
}

export async function fetchAllFredFxSeries(
  dateRange: DateRange = {}
): Promise<Record<string, { stored: number; errors: string[] }>> {
  const results: Record<string, { stored: number; errors: string[] }> = {};
  
  for (const fxMeta of FX_REGISTRY) {
    try {
      results[fxMeta.pair] = await fetchAndStoreFredFxSeries(fxMeta.pair, dateRange);
    } catch (error) {
      results[fxMeta.pair] = { stored: 0, errors: [String(error)] };
    }
  }
  
  return results;
}

/**
 * Get the latest FX rate for a pair as of a given date (or latest available)
 */
export async function getLatestFxRate(
  pair: string,
  asOfDate: Date = new Date(),
  provider: string = 'FRED'
): Promise<{ rate: number; observationDate: Date } | null> {
  const fxObs = await prisma.fxObservation.findFirst({
    where: {
      pair,
      provider,
      observationDate: { lte: asOfDate },
    },
    orderBy: { observationDate: 'desc' },
  });

  if (!fxObs) return null;

  return {
    rate: Number(fxObs.rate),
    observationDate: fxObs.observationDate,
  };
}

/**
 * Get FX rate for a specific date (exact match or carry forward)
 */
export async function getFxRateForDate(
  pair: string,
  targetDate: Date,
  provider: string = 'FRED',
  allowCarryForward = true,
  maxCarryForwardDays = 30
): Promise<{ rate: number; observationDate: Date; isCarriedForward: boolean } | null> {
  // Try exact match first
  const exact = await prisma.fxObservation.findFirst({
    where: {
      pair,
      provider,
      observationDate: targetDate,
    },
  });

  if (exact) {
    return { rate: Number(exact.rate), observationDate: exact.observationDate, isCarriedForward: false };
  }

  if (!allowCarryForward) return null;

  // Carry forward: find latest rate before target date
  const carried = await prisma.fxObservation.findFirst({
    where: {
      pair,
      provider,
      observationDate: { lt: targetDate },
    },
    orderBy: { observationDate: 'desc' },
  });

  if (!carried) return null;

  const daysDiff = Math.floor((targetDate.getTime() - carried.observationDate.getTime()) / (1000 * 60 * 60 * 24));
  if (daysDiff > maxCarryForwardDays) return null;

  return { rate: Number(carried.rate), observationDate: carried.observationDate, isCarriedForward: true };
}

/**
 * Convert local currency value to USD using FX rate
 * Handles both quote conventions: "USD per 1 LOCAL" and "LOCAL per 1 USD"
 */
export function convertToUsd(
  localValue: number,
  fxRate: number,
  quoteConvention: string
): number {
  // quoteConvention examples:
  // "USD per 1 GBP" -> multiply (rate is USD/GBP)
  // "JPY per 1 USD" -> divide (rate is JPY/USD, so USD = JPY / rate)
  // "CNY per 1 USD" -> divide
  // "USD per 1 EUR" -> multiply
  
  if (quoteConvention.includes('per 1 USD')) {
    // LOCAL per 1 USD: divide local value by rate
    return localValue / fxRate;
  } else if (quoteConvention.includes('USD per 1')) {
    // USD per 1 LOCAL: multiply local value by rate
    return localValue * fxRate;
  }
  
  // Default: assume USD per 1 LOCAL (multiply)
  console.warn(`Unknown quote convention: ${quoteConvention}, assuming USD per 1 LOCAL`);
  return localValue * fxRate;
}