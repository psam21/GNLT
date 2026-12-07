/**
 * Data Normalizer
 * Converts raw observations to normalized components with USD conversion
 */

import { prisma } from '@/lib/data/prisma';
import { SERIES_REGISTRY, COMPONENT_KEYS, DEDUCTION_KEYS, getSeriesByKey } from '@/lib/config/series-registry';
import { convertComponentToUsd, NormalizedComponentInput } from '@/lib/calculations/fx-conversion';
import { getAlignedComponentDates } from '@/lib/calculations/period-aggregation';

export interface NormalizationResult {
  normalized: number;
  errors: string[];
}

/**
 * Normalize all components for all dates that have raw observations
 */
export async function normalizeAllComponents(): Promise<NormalizationResult> {
  const errors: string[] = [];
  let normalized = 0;

  const componentKeys = [...COMPONENT_KEYS, ...DEDUCTION_KEYS];

  for (const key of componentKeys) {
    try {
      const count = await normalizeComponent(key);
      normalized += count;
    } catch (error) {
      errors.push(`Normalization failed for ${key}: ${error}`);
    }
  }

  return { normalized, errors };
}

/**
 * Normalize a single component: convert raw observations to USD-normalized components
 */
async function normalizeComponent(componentKey: string): Promise<number> {
  const seriesMeta = getSeriesByKey(componentKey);
  if (!seriesMeta) {
    throw new Error(`Unknown component: ${componentKey}`);
  }

  // Get all raw observations for this component
  const rawObservations = await prisma.rawObservation.findMany({
    where: { seriesKey: componentKey },
    orderBy: { observationDate: 'asc' },
  });

  let count = 0;
  const errors: string[] = [];

  for (const raw of rawObservations) {
    try {
      // Convert native value to local currency billions
      const localCurrencyValue = convertToLocalCurrencyBillions(
        Number(raw.nativeValue),
        raw.nativeUnit,
        seriesMeta.conversionToBillions
      );

      // For USD components, we can normalize directly
      // For foreign components, we need FX conversion
      let usdValue: number;
      let fxRate = 1;
      let fxPair = 'USD/USD';
      let fxObservationDate = raw.observationDate;
      let fxIsCarriedForward = false;

      if (raw.nativeCurrency === 'USD') {
        usdValue = localCurrencyValue;
      } else {
        // Need FX conversion - this will be done in the calculation step
        // For now, store the local currency value and mark for FX conversion
        usdValue = localCurrencyValue; // Placeholder, will be updated by calculation engine
        fxPair = getFxPairForCurrency(raw.nativeCurrency);
      }

      await prisma.normalizedComponent.upsert({
        where: {
          componentKey_observationDate: {
            componentKey,
            observationDate: raw.observationDate,
          },
        },
        update: {
          localCurrencyValue,
          localCurrency: raw.nativeCurrency,
          usdValue,
          fxRate,
          fxPair,
          fxObservationDate,
          isEstimated: raw.isEstimated,
          isCarriedForward: raw.isCarriedForward,
          rawObservationId: raw.id,
        },
        create: {
          componentKey,
          observationDate: raw.observationDate,
          publicationDate: raw.publicationDate,
          localCurrencyValue,
          localCurrency: raw.nativeCurrency,
          usdValue,
          fxRate,
          fxPair,
          fxObservationDate,
          isEstimated: raw.isEstimated,
          isCarriedForward: raw.isCarriedForward,
          rawObservationId: raw.id,
        },
      });

      count++;
    } catch (error) {
      errors.push(`Failed to normalize ${componentKey} for ${raw.observationDate.toISOString()}: ${error}`);
    }
  }

  return count;
}

export function convertToLocalCurrencyBillions(
  nativeValue: number,
  nativeUnit: string,
  conversionToBillions: number | string
): number {
  if (typeof conversionToBillions === 'number') {
    return Math.round(nativeValue * conversionToBillions * 10000) / 10000;
  }
  
  // Handle string expressions like "value*0.1 = JPY bn"
  if (typeof conversionToBillions === 'string') {
    if (conversionToBillions.includes('*0.1')) {
      return Math.round(nativeValue * 0.1 * 10000) / 10000;
    }
    if (conversionToBillions.includes('/1000')) {
      return Math.round(nativeValue / 1000 * 10000) / 10000;
    }
    if (conversionToBillions.includes('/10')) {
      return Math.round(nativeValue / 10 * 10000) / 10000;
    }
  }
  
  // Default: assume millions to billions
  return Math.round(nativeValue / 1000 * 10000) / 10000;
}

function getFxPairForCurrency(currency: string): string {
  const mapping: Record<string, string> = {
    JPY: 'USD/JPY',
    CNY: 'USD/CNY',
    GBP: 'GBP/USD',
    EUR: 'EUR/USD',
  };
  return mapping[currency] || 'USD/USD';
}

/**
 * Re-normalize foreign components with actual FX rates
 * This should be run after FX rates are fetched
 */
export async function renormalizeWithFxRates(): Promise<NormalizationResult> {
  const errors: string[] = [];
  let normalized = 0;

  const foreignKeys = COMPONENT_KEYS.filter((key) => {
    const meta = getSeriesByKey(key);
    return meta && meta.nativeCurrency !== 'USD';
  });

  for (const key of foreignKeys) {
    try {
      const count = await renormalizeComponentWithFx(key);
      normalized += count;
    } catch (error) {
      errors.push(`FX renormalization failed for ${key}: ${error}`);
    }
  }

  return { normalized, errors };
}

async function renormalizeComponentWithFx(componentKey: string): Promise<number> {
  const seriesMeta = getSeriesByKey(componentKey);
  if (!seriesMeta || seriesMeta.nativeCurrency === 'USD') return 0;

  const fxPair = getFxPairForCurrency(seriesMeta.nativeCurrency);
  
  // Get all normalized components that need FX update
  const components = await prisma.normalizedComponent.findMany({
    where: {
      componentKey,
      fxPair: { not: fxPair }, // Not yet converted with correct FX
    },
    orderBy: { observationDate: 'asc' },
  });

  let count = 0;
  const errors: string[] = [];

  for (const comp of components) {
    try {
      const input: NormalizedComponentInput = {
        componentKey,
        observationDate: comp.observationDate,
        localCurrencyValue: Number(comp.localCurrencyValue),
        localCurrency: comp.localCurrency,
        publicationDate: comp.publicationDate || undefined,
        isEstimated: comp.isEstimated,
        isCarriedForward: comp.isCarriedForward,
        rawObservationId: comp.rawObservationId || undefined,
      };

      const converted = await convertComponentToUsd(input);

      await prisma.normalizedComponent.update({
        where: { id: comp.id },
        data: {
          usdValue: converted.usdValue,
          fxRate: converted.fxRate,
          fxPair: converted.fxPair,
          fxObservationDate: converted.fxObservationDate,
        },
      });

      count++;
    } catch (error) {
      errors.push(`Failed to FX-convert ${componentKey} for ${comp.observationDate.toISOString()}: ${error}`);
    }
  }

  return count;
}

/**
 * Carry forward lower-frequency data to higher-frequency dates
 * Implements the "last available observation" rule from spec section 3.1
 */
export async function carryForwardLowerFrequencyData(
  targetFrequency: 'daily' | 'weekly' | 'monthly',
  startDate: Date,
  endDate: Date
): Promise<NormalizationResult> {
  const errors: string[] = [];
  let normalized = 0;

  const componentKeys = [...COMPONENT_KEYS, ...DEDUCTION_KEYS];

  for (const key of componentKeys) {
    try {
      const count = await carryForwardComponent(key, targetFrequency, startDate, endDate);
      normalized += count;
    } catch (error) {
      errors.push(`Carry forward failed for ${key}: ${error}`);
    }
  }

  return { normalized, errors };
}

async function carryForwardComponent(
  componentKey: string,
  targetFrequency: 'daily' | 'weekly' | 'monthly',
  startDate: Date,
  endDate: Date
): Promise<number> {
  const seriesMeta = getSeriesByKey(componentKey);
  if (!seriesMeta) return 0;

  // Check if this component's native frequency is lower than target
  const nativeFreq = seriesMeta.nativeFrequency.toLowerCase();
  const needsCarryForward = shouldCarryForward(nativeFreq, targetFrequency);
  
  if (!needsCarryForward) return 0;

  // Get all existing normalized observations for this component
  const existing = await prisma.normalizedComponent.findMany({
    where: {
      componentKey,
      observationDate: { gte: startDate, lte: endDate },
    },
    orderBy: { observationDate: 'asc' },
  });

  if (existing.length === 0) return 0;

  // Generate target dates
  const targetDates = generateTargetDates(targetFrequency, startDate, endDate);
  
  let count = 0;
  let lastObservation = existing[0];

  for (const targetDate of targetDates) {
    // Find the latest observation ≤ target date
    const applicable = existing
      .filter((o) => o.observationDate <= targetDate)
      .pop();

    if (!applicable) continue;

    // If this target date doesn't have an observation yet, create carried-forward one
    const existingAtTarget = await prisma.normalizedComponent.findUnique({
      where: {
        componentKey_observationDate: {
          componentKey,
          observationDate: targetDate,
        },
      },
    });

    if (!existingAtTarget) {
      await prisma.normalizedComponent.create({
        data: {
          componentKey,
          observationDate: targetDate,
          publicationDate: applicable.publicationDate,
          localCurrencyValue: applicable.localCurrencyValue,
          localCurrency: applicable.localCurrency,
          usdValue: applicable.usdValue,
          fxRate: applicable.fxRate,
          fxPair: applicable.fxPair,
          fxObservationDate: applicable.fxObservationDate,
          isEstimated: true,
          isCarriedForward: true,
          rawObservationId: applicable.rawObservationId,
        },
      });
      count++;
    }

    lastObservation = applicable;
  }

  return count;
}

function shouldCarryForward(nativeFrequency: string, targetFrequency: string): boolean {
  const native = nativeFrequency.toLowerCase();
  
  if (targetFrequency === 'daily') {
    return !native.includes('daily');
  }
  if (targetFrequency === 'weekly') {
    return native.includes('monthly') || native.includes('quarterly');
  }
  if (targetFrequency === 'monthly') {
    return native.includes('quarterly');
  }
  return false;
}

function generateTargetDates(
  frequency: 'daily' | 'weekly' | 'monthly',
  startDate: Date,
  endDate: Date
): Date[] {
  const dates: Date[] = [];
  const current = new Date(startDate);
  
  switch (frequency) {
    case 'daily':
      current.setHours(0, 0, 0, 0);
      break;
    case 'weekly':
      const dayOfWeek = current.getDay();
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      current.setDate(current.getDate() + mondayOffset);
      current.setHours(0, 0, 0, 0);
      break;
    case 'monthly':
      current.setDate(1);
      current.setHours(0, 0, 0, 0);
      break;
  }

  while (current <= endDate) {
    dates.push(new Date(current));
    
    switch (frequency) {
      case 'daily':
        current.setDate(current.getDate() + 1);
        break;
      case 'weekly':
        current.setDate(current.getDate() + 7);
        break;
      case 'monthly':
        current.setMonth(current.getMonth() + 1);
        break;
    }
  }

  return dates;
}