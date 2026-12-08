import { COMPONENT_KEYS, DEDUCTION_KEYS, FX_REGISTRY, SERIES_REGISTRY } from '@/lib/config/series-registry';
import { calculateAndStoreGlobalLiquidity } from '@/lib/calculations/global-liquidity';
import { prisma } from '@/lib/data/prisma';
import { retryDatabaseOperation } from '@/lib/data/retry';
import {
  getDeltaStartDate,
  getFxContextStartDate,
  getIncrementalFxStartDate,
  getIncrementalRawStartDate,
  getSeriesCoverageStartDate,
  getSeriesOverlapDays,
} from './incremental';
import { carryForwardLowerFrequencyData, normalizeAllComponents } from './normalizer';
import { updateSourceHealth } from './orchestrator';
import { fetchAndStoreBoeSeries } from '@/lib/sources/boe';
import { fetchAndStoreBojSeries } from '@/lib/sources/boj';
import { DateRange } from '@/lib/sources/date-range';
import { fetchAndStoreEcbSeries } from '@/lib/sources/ecb';
import { fetchAndStoreFredSeries } from '@/lib/sources/fred';
import { fetchAndStorePbocSeries } from '@/lib/sources/pboc';
import { fetchAndStoreFredFxSeries } from '@/lib/sources/fx';

export type BackfillFrequency = 'daily' | 'weekly' | 'monthly';
export type BackfillPhase = 'sources' | 'fx' | 'normalize' | 'carry-forward' | 'calculate';

export interface BackfillOptions {
  startDate?: Date;
  endDate?: Date;
  frequencies?: BackfillFrequency[];
}

export interface BackfillPhaseResult {
  phase: BackfillPhase;
  startDate: Date;
  endDate: Date;
  counts: Record<string, number>;
  errors: string[];
}

const DEFAULT_FREQUENCIES: BackfillFrequency[] = ['daily', 'weekly', 'monthly'];
const COMPONENT_SERIES_KEYS = [...COMPONENT_KEYS, ...DEDUCTION_KEYS];

export function parseBackfillOptions(args: string[]): BackfillOptions {
  const parsed: BackfillOptions = {};
  const seen = new Set<string>();

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') continue;

    const separatorIndex = arg.indexOf('=');
    const name = separatorIndex === -1 ? arg : arg.slice(0, separatorIndex);
    const inlineValue = separatorIndex === -1 ? undefined : arg.slice(separatorIndex + 1);
    if (!['--from', '--to', '--frequencies'].includes(name)) {
      throw new Error(`Unknown backfill option: ${arg}`);
    }
    if (seen.has(name)) throw new Error(`Backfill option provided more than once: ${name}`);
    seen.add(name);

    const value = inlineValue ?? args[++index];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`);

    if (name === '--from') parsed.startDate = parseDate(value, name);
    if (name === '--to') parsed.endDate = parseDate(value, name);
    if (name === '--frequencies') parsed.frequencies = parseFrequencies(value);
  }

  if (parsed.startDate && parsed.endDate && parsed.startDate > parsed.endDate) {
    throw new Error('--from must be on or before --to');
  }

  return parsed;
}

function parseDate(value: string, option: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${option} must use YYYY-MM-DD format`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`${option} is not a valid date: ${value}`);
  }
  return parsed;
}

function parseFrequencies(value: string): BackfillFrequency[] {
  const supported = new Set<BackfillFrequency>(['daily', 'weekly', 'monthly']);
  const frequencies = value.split(',').map((frequency) => frequency.trim()).filter(Boolean);
  const unsupported = frequencies.filter((frequency) => !supported.has(frequency as BackfillFrequency));
  if (frequencies.length === 0 || unsupported.length > 0) {
    throw new Error(`--frequencies must be a comma-separated list of daily, weekly, monthly; received ${value}`);
  }
  return [...new Set(frequencies as BackfillFrequency[])];
}

function minDate(dates: Date[], fallback: Date): Date {
  return dates.reduce((earliest, date) => date < earliest ? date : earliest, fallback);
}

function isValidRange(range: DateRange): boolean {
  return !range.startDate || !range.endDate || range.startDate <= range.endDate;
}

async function getNormalizedStartDate(endDate: Date): Promise<Date> {
  const starts: Date[] = [];

  for (const seriesKey of COMPONENT_SERIES_KEYS) {
    const coverageStart = getSeriesCoverageStartDate(seriesKey);
    const [latestRaw, latestNormalized] = await retryDatabaseOperation(
      `Read normalization high-water mark for ${seriesKey}`,
      () => Promise.all([
        prisma.rawObservation.findFirst({
          where: { seriesKey, observationDate: { lte: endDate } },
          orderBy: { observationDate: 'desc' },
          select: { observationDate: true },
        }),
        prisma.normalizedComponent.findFirst({
          where: { componentKey: seriesKey, observationDate: { lte: endDate } },
          orderBy: { observationDate: 'desc' },
          select: { observationDate: true },
        }),
      ])
    );

    if (!latestRaw) continue;
    if (!latestNormalized) {
      starts.push(coverageStart);
      continue;
    }

    const highWaterDate = latestRaw.observationDate < latestNormalized.observationDate
      ? latestRaw.observationDate
      : latestNormalized.observationDate;
    starts.push(getDeltaStartDate(
      highWaterDate,
      coverageStart,
      getSeriesOverlapDays(seriesKey)
    ));
  }

  const earliestCoverage = minDate(
    COMPONENT_SERIES_KEYS.map(getSeriesCoverageStartDate),
    endDate
  );
  return minDate(starts, earliestCoverage);
}

function createResult(
  phase: BackfillPhase,
  startDate: Date,
  endDate: Date,
  counts: Record<string, number>,
  errors: string[]
): BackfillPhaseResult {
  return { phase, startDate, endDate, counts, errors };
}

async function runSourcesPhase(options: BackfillOptions, endDate: Date): Promise<BackfillPhaseResult> {
  const counts: Record<string, number> = {};
  const errors: string[] = [];
  const starts: Date[] = [];

  for (const series of SERIES_REGISTRY) {
    const startDate = options.startDate ?? await getIncrementalRawStartDate(series.key, endDate);
    const range = { startDate, endDate };
    if (!isValidRange(range)) continue;
    starts.push(startDate);

    try {
      let result: { stored: number; errors: string[] };
      switch (series.provider) {
        case 'FRED':
          result = await retryDatabaseOperation(
            `Fetch/store ${series.key}`,
            () => fetchAndStoreFredSeries(series.key, process.env.FRED_API_KEY, range)
          );
          break;
        case 'BOJ Time-Series Data Search API':
          result = await retryDatabaseOperation(
            `Fetch/store ${series.key}`,
            () => fetchAndStoreBojSeries(series.key, range)
          );
          break;
        case 'ECB Data Portal (SDMX 2.1 REST)':
          result = await retryDatabaseOperation(
            `Fetch/store ${series.key}`,
            () => fetchAndStoreEcbSeries(series.key, range)
          );
          break;
        case 'BoE Statistical Interactive Database (IADB)':
          result = await retryDatabaseOperation(
            `Fetch/store ${series.key}`,
            () => fetchAndStoreBoeSeries(series.key, range)
          );
          break;
        case 'PBOC Statistics Dept (Balance Sheet of Monetary Authority)':
          result = await retryDatabaseOperation(
            `Fetch/store ${series.key}`,
            () => fetchAndStorePbocSeries(series.key, range)
          );
          break;
        default:
          throw new Error(`Unsupported provider for ${series.key}: ${series.provider}`);
      }
      counts[series.key] = result.stored;
      errors.push(...result.errors.map((error) => `${series.key}: ${error}`));
    } catch (error) {
      counts[series.key] = 0;
      errors.push(`${series.key}: ${error}`);
    }
  }

  return createResult(
    'sources',
    minDate(starts, options.startDate ?? endDate),
    endDate,
    counts,
    errors
  );
}

async function runFxPhase(options: BackfillOptions, endDate: Date): Promise<BackfillPhaseResult> {
  const counts: Record<string, number> = {};
  const errors: string[] = [];
  const starts: Date[] = [];

  for (const fxSeries of FX_REGISTRY) {
    const startDate = options.startDate
      ? getFxContextStartDate(fxSeries.pair, options.startDate)
      : await getIncrementalFxStartDate(fxSeries.pair, endDate);
    const range = { startDate, endDate };
    if (!isValidRange(range)) continue;
    starts.push(startDate);

    try {
      const result = await retryDatabaseOperation(
        `Fetch/store FX ${fxSeries.pair}`,
        () => fetchAndStoreFredFxSeries(fxSeries.pair, range)
      );
      counts[fxSeries.pair] = result.stored;
      errors.push(...result.errors.map((error) => `${fxSeries.pair}: ${error}`));
    } catch (error) {
      counts[fxSeries.pair] = 0;
      errors.push(`${fxSeries.pair}: ${error}`);
    }
  }

  return createResult('fx', minDate(starts, options.startDate ?? endDate), endDate, counts, errors);
}

async function runNormalizationPhase(options: BackfillOptions, endDate: Date): Promise<BackfillPhaseResult> {
  const startDate = options.startDate ?? await getNormalizedStartDate(endDate);
  const result = await normalizeAllComponents(startDate, endDate);
  return createResult('normalize', startDate, endDate, { normalized: result.normalized }, result.errors);
}

async function runCarryForwardPhase(options: BackfillOptions, endDate: Date): Promise<BackfillPhaseResult> {
  const startDate = options.startDate ?? await getNormalizedStartDate(endDate);
  const counts: Record<string, number> = {};
  const errors: string[] = [];

  for (const frequency of options.frequencies ?? DEFAULT_FREQUENCIES) {
    const result = await carryForwardLowerFrequencyData(frequency, startDate, endDate);
    counts[frequency] = result.normalized;
    errors.push(...result.errors.map((error) => `${frequency}: ${error}`));
  }

  return createResult('carry-forward', startDate, endDate, counts, errors);
}

async function runCalculationPhase(options: BackfillOptions, endDate: Date): Promise<BackfillPhaseResult> {
  const startDate = options.startDate ?? await getNormalizedStartDate(endDate);
  const counts: Record<string, number> = {};
  const errors: string[] = [];

  for (const frequency of options.frequencies ?? DEFAULT_FREQUENCIES) {
    const result = await retryDatabaseOperation(
      `${frequency} backfill calculations`,
      () => calculateAndStoreGlobalLiquidity(startDate, endDate, frequency)
    );
    counts[frequency] = result.calculated;
    errors.push(...result.errors.map((error) => `${frequency}: ${error}`));
  }

  return createResult('calculate', startDate, endDate, counts, errors);
}

async function executeBackfillPhase(
  phase: BackfillPhase,
  options: BackfillOptions = {}
): Promise<BackfillPhaseResult> {
  const endDate = options.endDate ?? new Date();

  switch (phase) {
    case 'sources':
      return runSourcesPhase(options, endDate);
    case 'fx':
      return runFxPhase(options, endDate);
    case 'normalize':
      return runNormalizationPhase(options, endDate);
    case 'carry-forward':
      return runCarryForwardPhase(options, endDate);
    case 'calculate':
      return runCalculationPhase(options, endDate);
  }
}

function getPhaseHealthResults(result: BackfillPhaseResult): Record<string, { stored: number; errors: string[] }> {
  return Object.fromEntries(
    Object.entries(result.counts).map(([key, stored]) => [
      key,
      {
        stored,
        errors: result.errors
          .filter((error) => error.startsWith(`${key}:`))
          .map((error) => error.slice(key.length + 1).trim()),
      },
    ])
  );
}

export async function runBackfillPhase(
  phase: BackfillPhase,
  options: BackfillOptions = {}
): Promise<BackfillPhaseResult> {
  const runId = `backfill_${phase}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const startedAt = new Date();
  await retryDatabaseOperation('Create backfill run', () => prisma.ingestionRun.create({
    data: {
      id: runId,
      runType: 'backfill',
      status: 'running',
      startedAt,
      metadata: { phase },
    },
  }));

  try {
    const result = await executeBackfillPhase(phase, options);
    if (phase === 'sources') {
      await retryDatabaseOperation(
        'Update source health',
        () => updateSourceHealth(getPhaseHealthResults(result), {})
      );
    }
    if (phase === 'fx') {
      await retryDatabaseOperation(
        'Update FX source health',
        () => updateSourceHealth({}, getPhaseHealthResults(result))
      );
    }

    const completedAt = new Date();
    const uniqueFailedKeys = new Set(
      result.errors.map((error) => error.split(':', 1)[0])
    );
    const status = result.errors.length === 0
      ? 'success'
      : result.errors.length < 5
        ? 'partial'
        : 'failed';
    const seriesFetched = phase === 'sources' || phase === 'fx'
      ? Object.values(result.counts).reduce((sum, count) => sum + count, 0)
      : 0;

    await retryDatabaseOperation('Complete backfill run', () => prisma.ingestionRun.update({
      where: { id: runId },
      data: {
        status,
        completedAt,
        seriesFetched,
        seriesFailed: uniqueFailedKeys.size,
        errors: result.errors,
        metadata: {
          phase,
          startDate: result.startDate.toISOString(),
          endDate: result.endDate.toISOString(),
          frequencies: options.frequencies ?? DEFAULT_FREQUENCIES,
          counts: result.counts,
        },
      },
    }));

    return result;
  } catch (error) {
    await retryDatabaseOperation('Mark backfill run failed', () => prisma.ingestionRun.update({
      where: { id: runId },
      data: {
        status: 'failed',
        completedAt: new Date(),
        errors: [String(error)],
      },
    }));
    throw error;
  }
}

export async function runBackfill(
  options: BackfillOptions = {},
  onPhaseComplete?: (result: BackfillPhaseResult) => void
): Promise<BackfillPhaseResult[]> {
  const endDate = options.endDate ?? new Date();
  const processingStartDate = options.startDate ?? await getNormalizedStartDate(endDate);
  const sourceOptions = { ...options, endDate };
  const derivedOptions = { ...options, startDate: processingStartDate, endDate };
  const phases: Array<[BackfillPhase, BackfillOptions]> = [
    ['sources', sourceOptions],
    ['fx', sourceOptions],
    ['normalize', derivedOptions],
    ['carry-forward', derivedOptions],
    ['calculate', derivedOptions],
  ];
  const results: BackfillPhaseResult[] = [];

  for (const [phase, phaseOptions] of phases) {
    console.log(`\nStarting backfill phase: ${phase}`);
    const result = await runBackfillPhase(phase, phaseOptions);
    results.push(result);
    onPhaseComplete?.(result);
    console.log(`Completed backfill phase: ${phase}`);
  }

  return results;
}
