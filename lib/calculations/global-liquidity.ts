/**
 * Global Net Liquidity Calculation Engine
 * Pure functions for calculating global net liquidity from normalized components
 */

import { prisma } from '@/lib/data/prisma';
import { COMPONENT_KEYS, DEDUCTION_KEYS, getSeriesByKey } from '@/lib/config/series-registry';
import { convertAllComponentsForDate } from './fx-conversion';

export interface GlobalLiquidityInputs {
  fedTotalAssetsUsd: number;
  bojTotalAssetsUsd: number;
  pbocTotalAssetsUsd: number;
  boeTotalAssetsUsd: number;
  ecbTotalAssetsUsd: number;
  fedOnRrpUsd: number;
  usTgaUsd: number;
}

export interface GlobalLiquidityResult {
  frequency: string;
  observationDate: Date;
  fedTotalAssetsUsd: number;
  bojTotalAssetsUsd: number;
  pbocTotalAssetsUsd: number;
  boeTotalAssetsUsd: number;
  ecbTotalAssetsUsd: number;
  fedOnRrpUsd: number;
  usTgaUsd: number;
  globalNetLiquidityUsd: number;
  componentObservationDates: Record<string, Date>;
  dataFreshness: 'fresh' | 'stale' | 'mixed';
  oldestComponentDate: Date;
  gapFromPeakUsd: number | null;
  gapFromPeakPct: number | null;
}

/**
 * Core calculation: Global Net Liquidity = Sum of 5 CB assets - ON RRP - TGA
 * All inputs must be in USD billions
 */
export function calculateGlobalNetLiquidity(inputs: GlobalLiquidityInputs): number {
  const assetsSum = 
    inputs.fedTotalAssetsUsd +
    inputs.bojTotalAssetsUsd +
    inputs.pbocTotalAssetsUsd +
    inputs.boeTotalAssetsUsd +
    inputs.ecbTotalAssetsUsd;

  const deductionsSum = inputs.fedOnRrpUsd + inputs.usTgaUsd;

  return assetsSum - deductionsSum;
}

/**
 * Calculate global liquidity for a specific date using available components
 */
export async function calculateGlobalLiquidityForDate(
  date: Date,
  frequency: 'daily' | 'weekly' | 'monthly'
): Promise<GlobalLiquidityResult | null> {
  // Get all converted components for this date
  const components = await convertAllComponentsForDate(date);
  
  if (components.length === 0) {
    return null;
  }

  // Build inputs object
  const inputs: Partial<GlobalLiquidityInputs> = {};
  const componentObservationDates: Record<string, Date> = {};

  for (const comp of components) {
    const value = comp.usdValue;
    componentObservationDates[comp.componentKey] = comp.observationDate;

    switch (comp.componentKey) {
      case 'fed_total_assets':
        inputs.fedTotalAssetsUsd = value;
        break;
      case 'boj_total_assets':
        inputs.bojTotalAssetsUsd = value;
        break;
      case 'pboc_total_assets':
        inputs.pbocTotalAssetsUsd = value;
        break;
      case 'boe_total_assets':
        inputs.boeTotalAssetsUsd = value;
        break;
      case 'ecb_total_assets':
        inputs.ecbTotalAssetsUsd = value;
        break;
    }
  }

  // Get deduction components (USD, no FX conversion needed)
  for (const deductionKey of DEDUCTION_KEYS) {
    const deduction = await prisma.normalizedComponent.findFirst({
      where: { componentKey: deductionKey, observationDate: { lte: date } },
      orderBy: { observationDate: 'desc' },
    });

    if (deduction) {
      componentObservationDates[deductionKey] = deduction.observationDate;
      const value = Number(deduction.usdValue); // Already in USD
      
      switch (deductionKey) {
        case 'fed_on_rrp':
          inputs.fedOnRrpUsd = value;
          break;
        case 'us_tga':
          inputs.usTgaUsd = value;
          break;
      }
    }
  }

  // Check if we have all required components
  const requiredKeys = [...COMPONENT_KEYS, ...DEDUCTION_KEYS];
  const missingKeys = requiredKeys.filter((key) => !(key in inputs));
  
  if (missingKeys.length > 0) {
    console.warn(`Missing components for ${date.toISOString()}: ${missingKeys.join(', ')}`);
    // Could return partial result with a flag, but spec says don't calculate if required component missing
    return null;
  }

  const globalNetLiquidityUsd = calculateGlobalNetLiquidity(inputs as GlobalLiquidityInputs);

  // Determine data freshness
  const now = new Date();
  const observationDates = Object.values(componentObservationDates);
  const oldestComponentDate = new Date(Math.min(...observationDates.map((d) => d.getTime())));
  const maxAgeDays = Math.floor((now.getTime() - oldestComponentDate.getTime()) / (1000 * 60 * 60 * 24));
  
  let dataFreshness: 'fresh' | 'stale' | 'mixed' = 'fresh';
  const hasStale = components.some((c) => c.isCarriedForward) || 
    Object.values(componentObservationDates).some((d) => Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24)) > 30);
  const allFresh = components.every((c) => !c.isCarriedForward) &&
    Object.values(componentObservationDates).every((d) => Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24)) <= 7);
  
  if (hasStale && !allFresh) dataFreshness = 'mixed';
  else if (hasStale) dataFreshness = 'stale';

  return {
    frequency,
    observationDate: date,
    fedTotalAssetsUsd: inputs.fedTotalAssetsUsd!,
    bojTotalAssetsUsd: inputs.bojTotalAssetsUsd!,
    pbocTotalAssetsUsd: inputs.pbocTotalAssetsUsd!,
    boeTotalAssetsUsd: inputs.boeTotalAssetsUsd!,
    ecbTotalAssetsUsd: inputs.ecbTotalAssetsUsd!,
    fedOnRrpUsd: inputs.fedOnRrpUsd!,
    usTgaUsd: inputs.usTgaUsd!,
    globalNetLiquidityUsd,
    componentObservationDates,
    dataFreshness,
    oldestComponentDate,
    gapFromPeakUsd: null,
    gapFromPeakPct: null,
  };
}

/**
 * Calculate and store global liquidity observations for a date range
 */
export async function calculateAndStoreGlobalLiquidity(
  startDate: Date,
  endDate: Date,
  frequency: 'daily' | 'weekly' | 'monthly'
): Promise<{ calculated: number; errors: string[] }> {
  const errors: string[] = [];
  let calculated = 0;

  // Get all dates that have at least some component data
  const dates = await getCalculationDates(startDate, endDate, frequency);

  for (const date of dates) {
    try {
      const result = await calculateGlobalLiquidityForDate(date, frequency);
      
      if (!result) {
        errors.push(`Insufficient data for ${frequency} calculation on ${date.toISOString().split('T')[0]}`);
        continue;
      }

      // Calculate peak and gap
      const peak = await getHistoricalPeak(frequency, date);
      let gapFromPeakUsd: number | null = null;
      let gapFromPeakPct: number | null = null;
      
      if (peak) {
        gapFromPeakUsd = peak.peakValueUsd - result.globalNetLiquidityUsd;
        gapFromPeakPct = (gapFromPeakUsd / peak.peakValueUsd) * 100;
      }

      await prisma.globalLiquidityObservation.upsert({
        where: {
          frequency_observationDate: {
            frequency,
            observationDate: date,
          },
        },
        update: {
          fedTotalAssetsUsd: result.fedTotalAssetsUsd,
          bojTotalAssetsUsd: result.bojTotalAssetsUsd,
          pbocTotalAssetsUsd: result.pbocTotalAssetsUsd,
          boeTotalAssetsUsd: result.boeTotalAssetsUsd,
          ecbTotalAssetsUsd: result.ecbTotalAssetsUsd,
          fedOnRrpUsd: result.fedOnRrpUsd,
          usTgaUsd: result.usTgaUsd,
          globalNetLiquidityUsd: result.globalNetLiquidityUsd,
          peakValueUsd: peak?.peakValueUsd || null,
          peakDate: peak?.peakDate || null,
          gapFromPeakUsd,
          gapFromPeakPct,
          dataFreshness: result.dataFreshness,
          oldestComponentDate: result.oldestComponentDate,
        },
        create: {
          frequency,
          observationDate: date,
          fedTotalAssetsUsd: result.fedTotalAssetsUsd,
          bojTotalAssetsUsd: result.bojTotalAssetsUsd,
          pbocTotalAssetsUsd: result.pbocTotalAssetsUsd,
          boeTotalAssetsUsd: result.boeTotalAssetsUsd,
          ecbTotalAssetsUsd: result.ecbTotalAssetsUsd,
          fedOnRrpUsd: result.fedOnRrpUsd,
          usTgaUsd: result.usTgaUsd,
          globalNetLiquidityUsd: result.globalNetLiquidityUsd,
          peakValueUsd: peak?.peakValueUsd || null,
          peakDate: peak?.peakDate || null,
          gapFromPeakUsd,
          gapFromPeakPct,
          dataFreshness: result.dataFreshness,
          oldestComponentDate: result.oldestComponentDate,
        },
      });

      calculated++;
    } catch (error) {
      errors.push(`Failed to calculate ${frequency} for ${date.toISOString().split('T')[0]}: ${error}`);
    }
  }

  return { calculated, errors };
}

async function getCalculationDates(
  startDate: Date,
  endDate: Date,
  frequency: 'daily' | 'weekly' | 'monthly'
): Promise<Date[]> {
  // Get all dates that have at least one component observation
  const componentKeys = [...COMPONENT_KEYS, ...DEDUCTION_KEYS];
  
  const observations = await prisma.normalizedComponent.findMany({
    where: {
      componentKey: { in: componentKeys },
      observationDate: { gte: startDate, lte: endDate },
    },
    select: { observationDate: true },
    distinct: ['observationDate'],
    orderBy: { observationDate: 'asc' },
  });

  const dates = observations.map((o) => o.observationDate);
  
  // For weekly/monthly, we might want to generate regular intervals
  // but spec says use latest available observation within period
  return dates;
}

interface PeakInfo {
  peakValueUsd: number;
  peakDate: Date;
}

async function getHistoricalPeak(
  frequency: string,
  asOfDate: Date
): Promise<PeakInfo | null> {
  const peakObs = await prisma.globalLiquidityObservation.findFirst({
    where: {
      frequency,
      observationDate: { lte: asOfDate },
    },
    orderBy: { globalNetLiquidityUsd: 'desc' },
  });

  if (!peakObs) return null;

  return {
    peakValueUsd: Number(peakObs.globalNetLiquidityUsd),
    peakDate: peakObs.observationDate,
  };
}

/**
 * Get the latest global liquidity observation
 */
export async function getLatestGlobalLiquidity(
  frequency: 'daily' | 'weekly' | 'monthly'
): Promise<GlobalLiquidityResult | null> {
  const latest = await prisma.globalLiquidityObservation.findFirst({
    where: { frequency },
    orderBy: { observationDate: 'desc' },
  });

  if (!latest) return null;

  // Get component observation dates
  const componentKeys = ['fed_total_assets', 'boj_total_assets', 'pboc_total_assets', 'boe_total_assets', 'ecb_total_assets', 'fed_on_rrp', 'us_tga'];
  const componentDates: Record<string, Date> = {};
  
  for (const key of componentKeys) {
    const comp = await prisma.normalizedComponent.findFirst({
      where: { componentKey: key, observationDate: { lte: latest.observationDate } },
      orderBy: { observationDate: 'desc' },
    });
    if (comp) {
      componentDates[key] = comp.observationDate;
    }
  }

  return {
    frequency: latest.frequency,
    observationDate: latest.observationDate,
    fedTotalAssetsUsd: Number(latest.fedTotalAssetsUsd),
    bojTotalAssetsUsd: Number(latest.bojTotalAssetsUsd),
    pbocTotalAssetsUsd: Number(latest.pbocTotalAssetsUsd),
    boeTotalAssetsUsd: Number(latest.boeTotalAssetsUsd),
    ecbTotalAssetsUsd: Number(latest.ecbTotalAssetsUsd),
    fedOnRrpUsd: Number(latest.fedOnRrpUsd),
    usTgaUsd: Number(latest.usTgaUsd),
    globalNetLiquidityUsd: Number(latest.globalNetLiquidityUsd),
    componentObservationDates: componentDates,
    dataFreshness: latest.dataFreshness as 'fresh' | 'stale' | 'mixed',
    oldestComponentDate: latest.oldestComponentDate || latest.observationDate,
    gapFromPeakUsd: latest.gapFromPeakUsd ? Number(latest.gapFromPeakUsd) : null,
    gapFromPeakPct: latest.gapFromPeakPct ? Number(latest.gapFromPeakPct) : null,
  };
}

/**
 * Get historical global liquidity series for charting
 */
export async function getGlobalLiquidityHistory(
  frequency: 'daily' | 'weekly' | 'monthly',
  startDate: Date,
  endDate: Date
): Promise<GlobalLiquidityResult[]> {
  const observations = await prisma.globalLiquidityObservation.findMany({
    where: {
      frequency,
      observationDate: { gte: startDate, lte: endDate },
    },
    orderBy: { observationDate: 'asc' },
  });

  return observations.map((obs) => ({
    frequency: obs.frequency,
    observationDate: obs.observationDate,
    fedTotalAssetsUsd: Number(obs.fedTotalAssetsUsd),
    bojTotalAssetsUsd: Number(obs.bojTotalAssetsUsd),
    pbocTotalAssetsUsd: Number(obs.pbocTotalAssetsUsd),
    boeTotalAssetsUsd: Number(obs.boeTotalAssetsUsd),
    ecbTotalAssetsUsd: Number(obs.ecbTotalAssetsUsd),
    fedOnRrpUsd: Number(obs.fedOnRrpUsd),
    usTgaUsd: Number(obs.usTgaUsd),
    globalNetLiquidityUsd: Number(obs.globalNetLiquidityUsd),
    componentObservationDates: {},
    dataFreshness: obs.dataFreshness as 'fresh' | 'stale' | 'mixed',
    oldestComponentDate: obs.oldestComponentDate || obs.observationDate,
    gapFromPeakUsd: obs.gapFromPeakUsd ? Number(obs.gapFromPeakUsd) : null,
    gapFromPeakPct: obs.gapFromPeakPct ? Number(obs.gapFromPeakPct) : null,
  }));
}