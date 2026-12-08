/**
 * Data Normalizer
 * Converts raw observations to normalized components with USD conversion
 */

import { prisma } from '@/lib/data/prisma';
import { isDatabaseConnectionError } from '@/lib/data/errors';
import { retryDatabaseOperation } from '@/lib/data/retry';
import { SERIES_REGISTRY, COMPONENT_KEYS, DEDUCTION_KEYS, getSeriesByKey } from '@/lib/config/series-registry';
import { convertComponentToUsd } from '@/lib/calculations/fx-conversion';
import { chunkArray } from '@/lib/sources/date-range';

export interface NormalizationResult {
  normalized: number;
  errors: string[];
}

/**
 * Normalize all components for all dates that have raw observations
 */
export async function normalizeAllComponents(
  startDate?: Date,
  endDate?: Date
): Promise<NormalizationResult> {
  const errors: string[] = [];
  let normalized = 0;

  const componentKeys = [...COMPONENT_KEYS, ...DEDUCTION_KEYS];

  for (const key of componentKeys) {
    try {
      const result = await retryDatabaseOperation(
        `Normalization for ${key}`,
        () => normalizeComponent(key, startDate, endDate)
      );
      normalized += result.normalized;
      errors.push(...result.errors);
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
      errors.push(`Normalization failed for ${key}: ${error}`);
    }
  }

  return { normalized, errors };
}

/**
 * Normalize a single component: convert raw observations to USD-normalized components
 */
async function normalizeComponent(
  componentKey: string,
  startDate?: Date,
  endDate?: Date
): Promise<NormalizationResult> {
  const seriesMeta = getSeriesByKey(componentKey);
  if (!seriesMeta) {
    throw new Error(`Unknown component: ${componentKey}`);
  }

  // Get all raw observations for this component
  const rawObservations = await prisma.rawObservation.findMany({
    where: {
      seriesKey: componentKey,
      ...(startDate || endDate
        ? {
          observationDate: {
            ...(startDate ? { gte: startDate } : {}),
            ...(endDate ? { lte: endDate } : {}),
          },
        }
        : {}),
    },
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

      const converted = await convertComponentToUsd({
        componentKey,
        observationDate: raw.observationDate,
        localCurrencyValue,
        localCurrency: raw.nativeCurrency,
        publicationDate: raw.publicationDate || undefined,
        isEstimated: raw.isEstimated,
        isCarriedForward: raw.isCarriedForward,
        rawObservationId: raw.id,
      });

      await prisma.normalizedComponent.upsert({
        where: {
          componentKey_observationDate: {
            componentKey,
            observationDate: raw.observationDate,
          },
        },
        update: {
          publicationDate: raw.publicationDate,
          localCurrencyValue,
          localCurrency: raw.nativeCurrency,
          usdValue: converted.usdValue,
          fxRate: converted.fxRate,
          fxPair: converted.fxPair,
          fxObservationDate: converted.fxObservationDate,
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
          usdValue: converted.usdValue,
          fxRate: converted.fxRate,
          fxPair: converted.fxPair,
          fxObservationDate: converted.fxObservationDate,
          isEstimated: raw.isEstimated,
          isCarriedForward: raw.isCarriedForward,
          rawObservationId: raw.id,
        },
      });

      count++;
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
      errors.push(`Failed to normalize ${componentKey} for ${raw.observationDate.toISOString()}: ${error}`);
    }
  }

  return { normalized: count, errors };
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
      const count = await retryDatabaseOperation(
        `Carry-forward for ${key} (${targetFrequency})`,
        () => carryForwardComponent(key, targetFrequency, startDate, endDate)
      );
      normalized += count;
    } catch (error) {
      if (isDatabaseConnectionError(error)) throw error;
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

  const dateFilter = {
    gte: startDate,
    lte: endDate,
  };
  const [observationsInRange, existingInRange, previousObservation] = await Promise.all([
    prisma.normalizedComponent.findMany({
      where: {
        componentKey,
        isCarriedForward: false,
        observationDate: dateFilter,
      },
      orderBy: { observationDate: 'asc' },
    }),
    prisma.normalizedComponent.findMany({
      where: {
        componentKey,
        observationDate: dateFilter,
      },
      orderBy: { observationDate: 'asc' },
    }),
    prisma.normalizedComponent.findFirst({
      where: {
        componentKey,
        isCarriedForward: false,
        observationDate: { lt: startDate },
      },
      orderBy: { observationDate: 'desc' },
    }),
  ]);

  if (observationsInRange.length === 0 && !previousObservation) return 0;

  const existingByDate = new Map(
    existingInRange.map((observation) => [observation.observationDate.getTime(), observation])
  );
  const targetDates = generateTargetDates(targetFrequency, startDate, endDate);
  let sourceIndex = 0;
  let applicable = previousObservation;
  const rowsToCreate: Array<{
    componentKey: string;
    observationDate: Date;
    publicationDate: Date | null;
    localCurrencyValue: typeof existingInRange[number]['localCurrencyValue'];
    localCurrency: string;
    usdValue: typeof existingInRange[number]['usdValue'];
    fxRate: typeof existingInRange[number]['fxRate'];
    fxPair: string;
    fxObservationDate: Date;
    isEstimated: boolean;
    isCarriedForward: boolean;
    rawObservationId: string | null;
  }> = [];
  const updatesBySource = new Map<string, {
    ids: string[];
    data: {
      publicationDate: Date | null;
      localCurrencyValue: typeof existingInRange[number]['localCurrencyValue'];
      localCurrency: string;
      usdValue: typeof existingInRange[number]['usdValue'];
      fxRate: typeof existingInRange[number]['fxRate'];
      fxPair: string;
      fxObservationDate: Date;
      isEstimated: boolean;
      isCarriedForward: boolean;
      rawObservationId: string | null;
    };
  }>();

  for (const targetDate of targetDates) {
    while (
      sourceIndex < observationsInRange.length &&
      observationsInRange[sourceIndex].observationDate <= targetDate
    ) {
      applicable = observationsInRange[sourceIndex];
      sourceIndex++;
    }

    if (!applicable) continue;

    const existingAtTarget = existingByDate.get(targetDate.getTime());
    const carriedForwardData = {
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
    };

    if (!existingAtTarget) {
      rowsToCreate.push({
        componentKey,
        observationDate: targetDate,
        ...carriedForwardData,
      });
    } else if (
      existingAtTarget.isCarriedForward &&
      (
        existingAtTarget.publicationDate?.getTime() !== carriedForwardData.publicationDate?.getTime() ||
        existingAtTarget.localCurrencyValue.toString() !== carriedForwardData.localCurrencyValue.toString() ||
        existingAtTarget.localCurrency !== carriedForwardData.localCurrency ||
        existingAtTarget.usdValue.toString() !== carriedForwardData.usdValue.toString() ||
        existingAtTarget.fxRate.toString() !== carriedForwardData.fxRate.toString() ||
        existingAtTarget.fxPair !== carriedForwardData.fxPair ||
        existingAtTarget.fxObservationDate.getTime() !== carriedForwardData.fxObservationDate.getTime() ||
        existingAtTarget.isEstimated !== carriedForwardData.isEstimated ||
        existingAtTarget.rawObservationId !== carriedForwardData.rawObservationId
      )
    ) {
      const updates = updatesBySource.get(applicable.id) ?? { ids: [], data: carriedForwardData };
      updates.ids.push(existingAtTarget.id);
      updatesBySource.set(applicable.id, updates);
    }
  }

  let created = 0;
  for (const chunk of chunkArray(rowsToCreate, 500)) {
    const result = await prisma.normalizedComponent.createMany({
      data: chunk,
      skipDuplicates: true,
    });
    created += result.count;
  }

  const updateOperations = [];
  for (const { ids, data } of updatesBySource.values()) {
    for (const idChunk of chunkArray(ids, 500)) {
      updateOperations.push(prisma.normalizedComponent.updateMany({
        where: { id: { in: idChunk } },
        data,
      }));
    }
  }
  if (updateOperations.length > 0) await prisma.$transaction(updateOperations);

  return created;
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
  const current = new Date(Date.UTC(
    startDate.getUTCFullYear(),
    startDate.getUTCMonth(),
    startDate.getUTCDate()
  ));
  
  switch (frequency) {
    case 'daily':
      break;
    case 'weekly': {
      const dayOfWeek = current.getUTCDay();
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      current.setUTCDate(current.getUTCDate() + mondayOffset);
      while (current < startDate) current.setUTCDate(current.getUTCDate() + 7);
      break;
    }
    case 'monthly':
      current.setUTCDate(1);
      while (current < startDate) current.setUTCMonth(current.getUTCMonth() + 1);
      break;
  }

  const dates: Date[] = [];
  while (current <= endDate) {
    dates.push(new Date(current));
    
    switch (frequency) {
      case 'daily':
        current.setUTCDate(current.getUTCDate() + 1);
        break;
      case 'weekly':
        current.setUTCDate(current.getUTCDate() + 7);
        break;
      case 'monthly':
        current.setUTCMonth(current.getUTCMonth() + 1);
        break;
    }
  }

  return dates;
}