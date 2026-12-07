/**
 * Data Ingestion Orchestrator
 * Coordinates fetching from all providers, normalization, and calculation
 */

import { prisma } from '@/lib/data/prisma';
import { SERIES_REGISTRY, COMPONENT_KEYS, DEDUCTION_KEYS } from '@/lib/config/series-registry';
import { fetchAndStoreFredSeries } from '@/lib/sources/fred';
import { fetchAndStoreBojSeries } from '@/lib/sources/boj';
import { fetchAndStoreEcbSeries } from '@/lib/sources/ecb';
import { fetchAndStoreBoeSeries } from '@/lib/sources/boe';
import { fetchAndStorePbocSeries } from '@/lib/sources/pboc';
import { fetchAllFredFxSeries } from '@/lib/sources/fx';
import { calculateAndStoreGlobalLiquidity } from '@/lib/calculations/global-liquidity';
import { normalizeAllComponents } from './normalizer';

export interface IngestionResult {
  runId: string;
  runType: 'scheduled' | 'manual' | 'backfill';
  status: 'success' | 'partial' | 'failed';
  startedAt: Date;
  completedAt: Date;
  seriesResults: Record<string, { stored: number; errors: string[] }>;
  fxResults: Record<string, { stored: number; errors: string[] }>;
  normalizationResult: { normalized: number; errors: string[] };
  calculationResults: Record<string, { calculated: number; errors: string[] }>;
  totalErrors: number;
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
  
  // Create ingestion run record
  await prisma.ingestionRun.create({
    data: {
      id: runId,
      runType,
      status: 'running',
      startedAt,
      metadata: { options },
    },
  });

  const seriesResults: Record<string, { stored: number; errors: string[] }> = {};
  const allErrors: string[] = [];

  try {
    // 1. Fetch all source series
    console.log(`[${runId}] Starting source data fetch...`);
    
    // FRED series (US components + FX)
    const fredSeriesKeys = SERIES_REGISTRY
      .filter((s) => s.provider === 'FRED' && !s.key.startsWith('fx_'))
      .map((s) => s.key);
    
    for (const key of fredSeriesKeys) {
      try {
        console.log(`[${runId}] Fetching FRED series: ${key}`);
        seriesResults[key] = await fetchAndStoreFredSeries(key, process.env.FRED_API_KEY);
        allErrors.push(...seriesResults[key].errors);
      } catch (error) {
        seriesResults[key] = { stored: 0, errors: [String(error)] };
        allErrors.push(`FRED ${key}: ${error}`);
      }
    }

    // BOJ series
    try {
      console.log(`[${runId}] Fetching BOJ series: boj_total_assets`);
      seriesResults.boj_total_assets = await fetchAndStoreBojSeries('boj_total_assets');
      allErrors.push(...seriesResults.boj_total_assets.errors);
    } catch (error) {
      seriesResults.boj_total_assets = { stored: 0, errors: [String(error)] };
      allErrors.push(`BOJ: ${error}`);
    }

    // ECB series
    try {
      console.log(`[${runId}] Fetching ECB series: ecb_total_assets`);
      seriesResults.ecb_total_assets = await fetchAndStoreEcbSeries('ecb_total_assets');
      allErrors.push(...seriesResults.ecb_total_assets.errors);
    } catch (error) {
      seriesResults.ecb_total_assets = { stored: 0, errors: [String(error)] };
      allErrors.push(`ECB: ${error}`);
    }

    // BoE series
    try {
      console.log(`[${runId}] Fetching BoE series: boe_total_assets`);
      seriesResults.boe_total_assets = await fetchAndStoreBoeSeries('boe_total_assets');
      allErrors.push(...seriesResults.boe_total_assets.errors);
    } catch (error) {
      seriesResults.boe_total_assets = { stored: 0, errors: [String(error)] };
      allErrors.push(`BoE: ${error}`);
    }

    // PBOC series (fragile scrape)
    try {
      console.log(`[${runId}] Fetching PBOC series: pboc_total_assets`);
      seriesResults.pboc_total_assets = await fetchAndStorePbocSeries('pboc_total_assets');
      allErrors.push(...seriesResults.pboc_total_assets.errors);
    } catch (error) {
      seriesResults.pboc_total_assets = { stored: 0, errors: [String(error)] };
      allErrors.push(`PBOC: ${error}`);
    }

    // 2. Fetch FX rates
    console.log(`[${runId}] Fetching FX rates...`);
    const fxResults = await fetchAllFredFxSeries();
    for (const [pair, result] of Object.entries(fxResults)) {
      allErrors.push(...result.errors);
    }

    // 3. Normalize components (convert to USD, align dates)
    console.log(`[${runId}] Normalizing components...`);
    const normalizationResult = await normalizeAllComponents();
    allErrors.push(...normalizationResult.errors);

    // 4. Calculate global liquidity for all frequencies
    console.log(`[${runId}] Calculating global liquidity...`);
    const calculationResults: Record<string, { calculated: number; errors: string[] }> = {};
    
    const frequencies = options.frequencies || ['daily', 'weekly', 'monthly'];
    const endDate = options.endDate || new Date();
    const startDate = options.startDate || new Date('2000-01-01');

    for (const freq of frequencies) {
      try {
        calculationResults[freq] = await calculateAndStoreGlobalLiquidity(startDate, endDate, freq);
        allErrors.push(...calculationResults[freq].errors);
      } catch (error) {
        calculationResults[freq] = { calculated: 0, errors: [String(error)] };
        allErrors.push(`Calculation ${freq}: ${error}`);
      }
    }

    // 5. Update source health
    await updateSourceHealth(seriesResults, fxResults);

    const completedAt = new Date();
    const status = allErrors.length === 0 ? 'success' : allErrors.length < 5 ? 'partial' : 'failed';

    await prisma.ingestionRun.update({
      where: { id: runId },
      data: {
        status,
        completedAt,
        seriesFetched: Object.values(seriesResults).reduce((sum, r) => sum + r.stored, 0),
        seriesFailed: Object.values(seriesResults).filter((r) => r.errors.length > 0).length,
        errors: allErrors.length > 0 ? allErrors : [],
      },
    });

    return {
      runId,
      runType,
      status,
      startedAt,
      completedAt,
      seriesResults,
      fxResults,
      normalizationResult,
      calculationResults,
      totalErrors: allErrors.length,
    };
  } catch (error) {
    const completedAt = new Date();
    await prisma.ingestionRun.update({
      where: { id: runId },
      data: {
        status: 'failed',
        completedAt,
        errors: [String(error)],
      },
    });
    throw error;
  }
}

async function updateSourceHealth(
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