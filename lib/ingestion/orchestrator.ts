/**
 * Data Ingestion Orchestrator
 * Coordinates fetching from all providers, normalization, and calculation
 */

import { prisma } from '@/lib/data/prisma';
import { isDatabaseConnectionError } from '@/lib/data/errors';
import { retryDatabaseOperation } from '@/lib/data/retry';
import { SERIES_REGISTRY, FX_REGISTRY } from '@/lib/config/series-registry';
import { fetchAndStoreFredSeries } from '@/lib/sources/fred';
import { fetchAndStoreBojSeries } from '@/lib/sources/boj';
import { fetchAndStoreEcbSeries } from '@/lib/sources/ecb';
import { fetchAndStoreBoeSeries } from '@/lib/sources/boe';
import { fetchAndStorePbocSeries } from '@/lib/sources/pboc';
import { fetchAndStoreFredFxSeries } from '@/lib/sources/fx';
import { calculateAndStoreGlobalLiquidity } from '@/lib/calculations/global-liquidity';
import { carryForwardLowerFrequencyData, normalizeAllComponents } from './normalizer';
import {
  getFxContextStartDate,
  getIncrementalFxStartDate,
  getIncrementalRawStartDate,
} from './incremental';

export interface IngestionResult {
  runId: string;
  runType: 'scheduled' | 'manual' | 'backfill';
  status: 'success' | 'partial' | 'failed';
  startedAt: Date;
  completedAt: Date;
  seriesResults: Record<string, { stored: number; errors: string[] }>;
  fxResults: Record<string, { stored: number; errors: string[] }>;
  normalizationResult: { normalized: number; errors: string[] };
  carryForwardResults: Record<string, { normalized: number; errors: string[] }>;
  calculationResults: Record<string, { calculated: number; errors: string[] }>;
  totalErrors: number;
}

function minDate(dates: Date[], fallback: Date): Date {
  return dates.reduce((earliest, date) => date < earliest ? date : earliest, fallback);
}

export async function runFullIngestion(
  runType: 'scheduled' | 'manual' | 'backfill' = 'scheduled',
  options: {
    startDate?: Date;
    endDate?: Date;
    frequencies?: ('daily' | 'weekly' | 'monthly')[];
  } = {}
): Promise<IngestionResult> {
  const runId = `ingest_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const startedAt = new Date();
  const endDate = options.endDate ?? new Date();
  const frequencies = options.frequencies || ['daily', 'weekly', 'monthly'];
  
  // Create ingestion run record
  await retryDatabaseOperation('Create ingestion run', () => prisma.ingestionRun.create({
    data: {
      id: runId,
      runType,
      status: 'running',
      startedAt,
      metadata: { options, effectiveEndDate: endDate.toISOString() },
    },
  }));

  const seriesResults: Record<string, { stored: number; errors: string[] }> = {};
  const fxResults: Record<string, { stored: number; errors: string[] }> = {};
  const sourceStartDates: Record<string, Date> = {};
  const allErrors: string[] = [];

  try {
    // 1. Fetch all source series
    console.log(`[${runId}] Starting source data fetch...`);

    for (const series of SERIES_REGISTRY) {
      const startDate = options.startDate ?? await getIncrementalRawStartDate(series.key, endDate);
      if (startDate > endDate) {
        seriesResults[series.key] = { stored: 0, errors: [] };
        continue;
      }
      sourceStartDates[series.key] = startDate;
      const dateRange = { startDate, endDate };

      try {
        console.log(
          `[${runId}] Fetching ${series.provider} ${series.key} from ${startDate.toISOString().slice(0, 10)}`
        );
        switch (series.provider) {
          case 'FRED':
            seriesResults[series.key] = await retryDatabaseOperation(
              `Fetch/store ${series.key}`,
              () => fetchAndStoreFredSeries(series.key, process.env.FRED_API_KEY, dateRange)
            );
            break;
          case 'BOJ Time-Series Data Search API':
            seriesResults[series.key] = await retryDatabaseOperation(
              `Fetch/store ${series.key}`,
              () => fetchAndStoreBojSeries(series.key, dateRange)
            );
            break;
          case 'ECB Data Portal (SDMX 2.1 REST)':
            seriesResults[series.key] = await retryDatabaseOperation(
              `Fetch/store ${series.key}`,
              () => fetchAndStoreEcbSeries(series.key, dateRange)
            );
            break;
          case 'BoE Statistical Interactive Database (IADB)':
            seriesResults[series.key] = await retryDatabaseOperation(
              `Fetch/store ${series.key}`,
              () => fetchAndStoreBoeSeries(series.key, dateRange)
            );
            break;
          case 'PBOC Statistics Dept (Balance Sheet of Monetary Authority)':
            seriesResults[series.key] = await retryDatabaseOperation(
              `Fetch/store ${series.key}`,
              () => fetchAndStorePbocSeries(series.key, dateRange)
            );
            break;
          default:
            throw new Error(`Unsupported provider for ${series.key}: ${series.provider}`);
        }
        allErrors.push(...seriesResults[series.key].errors.map((error) => `${series.key}: ${error}`));
      } catch (error) {
        seriesResults[series.key] = { stored: 0, errors: [String(error)] };
        allErrors.push(`${series.key}: ${error}`);
      }
    }

    // 2. Fetch FX rates
    console.log(`[${runId}] Fetching FX rates...`);
    for (const fxSeries of FX_REGISTRY) {
      const startDate = options.startDate
        ? getFxContextStartDate(fxSeries.pair, options.startDate)
        : await getIncrementalFxStartDate(fxSeries.pair, endDate);
      if (startDate > endDate) {
        fxResults[fxSeries.pair] = { stored: 0, errors: [] };
        continue;
      }

      try {
        console.log(
          `[${runId}] Fetching FX ${fxSeries.pair} from ${startDate.toISOString().slice(0, 10)}`
        );
        fxResults[fxSeries.pair] = await retryDatabaseOperation(
          `Fetch/store FX ${fxSeries.pair}`,
          () => fetchAndStoreFredFxSeries(fxSeries.pair, { startDate, endDate })
        );
        allErrors.push(...fxResults[fxSeries.pair].errors.map((error) => `${fxSeries.pair}: ${error}`));
      } catch (error) {
        fxResults[fxSeries.pair] = { stored: 0, errors: [String(error)] };
        allErrors.push(`${fxSeries.pair}: ${error}`);
      }
    }

    // 3. Normalize components (convert to USD, align dates)
    console.log(`[${runId}] Normalizing components...`);
    const normalizationStartDate = options.startDate ?? minDate(Object.values(sourceStartDates), endDate);
    const normalizationResult = await retryDatabaseOperation(
      'Normalize components',
      () => normalizeAllComponents(normalizationStartDate, endDate)
    );
    allErrors.push(...normalizationResult.errors);

    // 4. Carry forward lower-frequency observations for the active date range
    const carryForwardResults: Record<string, { normalized: number; errors: string[] }> = {};
    for (const frequency of frequencies) {
      console.log(`[${runId}] Carrying forward ${frequency} observations...`);
      carryForwardResults[frequency] = await retryDatabaseOperation(
        `Carry forward ${frequency} observations`,
        () => carryForwardLowerFrequencyData(frequency, normalizationStartDate, endDate)
      );
      allErrors.push(...carryForwardResults[frequency].errors);
    }

    // 5. Calculate global liquidity for the active date range
    console.log(`[${runId}] Calculating global liquidity...`);
    const calculationResults: Record<string, { calculated: number; errors: string[] }> = {};

    for (const freq of frequencies) {
      try {
        calculationResults[freq] = await retryDatabaseOperation(
          `${freq} liquidity calculations`,
          () => calculateAndStoreGlobalLiquidity(normalizationStartDate, endDate, freq)
        );
        allErrors.push(...calculationResults[freq].errors);
      } catch (error) {
        if (isDatabaseConnectionError(error)) throw error;
        calculationResults[freq] = { calculated: 0, errors: [String(error)] };
        allErrors.push(`Calculation ${freq}: ${error}`);
      }
    }

    // 6. Update source health
    await retryDatabaseOperation(
      'Update source health',
      () => updateSourceHealth(seriesResults, fxResults)
    );

    const completedAt = new Date();
    const status = allErrors.length === 0 ? 'success' : allErrors.length < 5 ? 'partial' : 'failed';

    await retryDatabaseOperation('Complete ingestion run', () => prisma.ingestionRun.update({
      where: { id: runId },
      data: {
        status,
        completedAt,
        seriesFetched: Object.values(seriesResults).reduce((sum, r) => sum + r.stored, 0),
        seriesFailed: Object.values(seriesResults).filter((r) => r.errors.length > 0).length,
        errors: allErrors.length > 0 ? allErrors : [],
        metadata: {
          options,
          effectiveEndDate: endDate.toISOString(),
          sourceStartDates: Object.fromEntries(
            Object.entries(sourceStartDates).map(([key, date]) => [key, date.toISOString()])
          ),
          normalizationStartDate: normalizationStartDate.toISOString(),
          frequencies,
        },
      },
    }));

    return {
      runId,
      runType,
      status,
      startedAt,
      completedAt,
      seriesResults,
      fxResults,
      normalizationResult,
      carryForwardResults,
      calculationResults,
      totalErrors: allErrors.length,
    };
  } catch (error) {
    const completedAt = new Date();
    await retryDatabaseOperation('Mark ingestion run failed', () => prisma.ingestionRun.update({
      where: { id: runId },
      data: {
        status: 'failed',
        completedAt,
        errors: [String(error)],
      },
    }));
    throw error;
  }
}

export async function updateSourceHealth(
  seriesResults: Record<string, { stored: number; errors: string[] }>,
  fxResults: Record<string, { stored: number; errors: string[] }>
): Promise<void> {
  const allResults = { ...seriesResults, ...fxResults };
  
  for (const [key, result] of Object.entries(allResults)) {
    const seriesMeta = SERIES_REGISTRY.find((s) => s.key === key);
    const provider = seriesMeta?.provider || 'FRED';
    
    if (result.errors.length === 0 && result.stored > 0) {
      // Success
      await prisma.sourceHealth.upsert({
        where: { seriesKey: key },
        update: {
          lastSuccess: new Date(),
          consecutiveFailures: 0,
          lastError: null,
          status: 'healthy',
        },
        create: {
          seriesKey: key,
          provider,
          lastSuccess: new Date(),
          consecutiveFailures: 0,
          status: 'healthy',
        },
      });
    } else if (result.errors.length > 0) {
      // Failure
      await prisma.sourceHealth.upsert({
        where: { seriesKey: key },
        update: {
          lastFailure: new Date(),
          consecutiveFailures: { increment: 1 },
          lastError: result.errors[0],
          status: 'degraded',
        },
        create: {
          seriesKey: key,
          provider,
          lastFailure: new Date(),
          consecutiveFailures: 1,
          lastError: result.errors[0],
          status: 'degraded',
        },
      });
    }
  }
}

export async function getLatestIngestionStatus(): Promise<{
  lastRun: Date | null;
  status: string;
  seriesHealth: Record<string, { status: string; lastSuccess: Date | null; lastError: string | null }>;
}> {
  const lastRun = await prisma.ingestionRun.findFirst({
    orderBy: { startedAt: 'desc' },
  });

  const health = await prisma.sourceHealth.findMany();
  const seriesHealth: Record<string, { status: string; lastSuccess: Date | null; lastError: string | null }> = {};
  
  for (const h of health) {
    seriesHealth[h.seriesKey] = {
      status: h.status,
      lastSuccess: h.lastSuccess,
      lastError: h.lastError,
    };
  }

  return {
    lastRun: lastRun?.startedAt || null,
    status: lastRun?.status || 'never_run',
    seriesHealth,
  };
}