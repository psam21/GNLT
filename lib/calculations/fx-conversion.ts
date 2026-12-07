/**
 * FX Conversion Engine
 * Converts foreign currency central bank assets to USD using historical FX rates
 */

import { prisma } from '@/lib/data/prisma';
import { COMPONENT_KEYS, DEDUCTION_KEYS, getSeriesByKey, getFxByPair } from '@/lib/config/series-registry';
import { convertToUsd, getFxRateForDate } from '@/lib/sources/fx';

export interface NormalizedComponentInput {
  componentKey: string;
  observationDate: Date;
  localCurrencyValue: number;
  localCurrency: string;
  publicationDate?: Date;
  isEstimated?: boolean;
  isCarriedForward?: boolean;
  rawObservationId?: string;
}

export interface NormalizedComponentOutput extends NormalizedComponentInput {
  usdValue: number;
  fxRate: number;
  fxPair: string;
  fxObservationDate: Date;
  fxIsCarriedForward: boolean;
}

/**
 * Convert a single component observation to USD
 */
export async function convertComponentToUsd(
  input: NormalizedComponentInput
): Promise<NormalizedComponentOutput> {
  const seriesMeta = getSeriesByKey(input.componentKey);
  if (!seriesMeta) {
    throw new Error(`Unknown component: ${input.componentKey}`);
  }

  // USD components don't need conversion
  if (input.localCurrency === 'USD') {
    return {
      ...input,
      usdValue: input.localCurrencyValue,
      fxRate: 1,
      fxPair: 'USD/USD',
      fxObservationDate: input.observationDate,
      fxIsCarriedForward: false,
    };
  }

  // Determine FX pair for this currency
  const fxPair = getFxPairForCurrency(input.localCurrency);
  if (!fxPair) {
    throw new Error(`No FX pair configured for currency: ${input.localCurrency}`);
  }

  const fxMeta = getFxByPair(fxPair);
  if (!fxMeta) {
    throw new Error(`FX metadata not found for pair: ${fxPair}`);
  }

  // Get FX rate as of the component's observation date
  const fxResult = await getFxRateForDate(fxPair, input.observationDate, 'FRED', true, 30);
  
  if (!fxResult) {
    throw new Error(`No FX rate available for ${fxPair} as of ${input.observationDate.toISOString().split('T')[0]}`);
  }

  const usdValue = convertToUsd(input.localCurrencyValue, fxResult.rate, fxMeta.quote);

  return {
    ...input,
    usdValue,
    fxRate: fxResult.rate,
    fxPair,
    fxObservationDate: fxResult.observationDate,
    fxIsCarriedForward: fxResult.isCarriedForward,
  };
}

function getFxPairForCurrency(currency: string): string | null {
  const mapping: Record<string, string> = {
    JPY: 'USD/JPY',
    CNY: 'USD/CNY',
    GBP: 'GBP/USD',
    EUR: 'EUR/USD',
  };
  return mapping[currency] || null;
}

/**
 * Convert all components for a given date to USD
 */
export async function convertAllComponentsForDate(
  date: Date
): Promise<NormalizedComponentOutput[]> {
  const results: NormalizedComponentOutput[] = [];

  for (const componentKey of COMPONENT_KEYS) {
    // Get the latest normalized component for this date (or carried forward)
    const component = await prisma.normalizedComponent.findFirst({
      where: {
        componentKey,
        observationDate: { lte: date },
      },
      orderBy: { observationDate: 'desc' },
    });

    if (!component) {
      // Component not available for this date
      continue;
    }

    const input: NormalizedComponentInput = {
      componentKey,
      observationDate: component.observationDate,
      localCurrencyValue: Number(component.localCurrencyValue),
      localCurrency: component.localCurrency,
      publicationDate: component.publicationDate || undefined,
      isEstimated: component.isEstimated,
      isCarriedForward: component.isCarriedForward,
      rawObservationId: component.rawObservationId || undefined,
    };

    try {
      const converted = await convertComponentToUsd(input);
      results.push(converted);
    } catch (error) {
      console.error(`Failed to convert ${componentKey} for ${date.toISOString()}:`, error);
      // Continue with other components
    }
  }

  return results;
}

/**
 * Calculate FX impact decomposition for a component between two dates
 * Returns the portion of USD change attributable to FX vs local currency change
 */
export interface FxDecomposition {
  componentKey: string;
  previousDate: Date;
  currentDate: Date;
  previousLocalValue: number;
  currentLocalValue: number;
  previousFxRate: number;
  currentFxRate: number;
  previousUsdValue: number;
  currentUsdValue: number;
  localCurrencyChange: number;      // Change due to local currency balance sheet movement
  fxTranslationEffect: number;      // Change due to FX rate movement
  totalUsdChange: number;
}

export async function calculateFxDecomposition(
  componentKey: string,
  previousDate: Date,
  currentDate: Date
): Promise<FxDecomposition | null> {
  const seriesMeta = getSeriesByKey(componentKey);
  if (!seriesMeta) return null;

  // Get local currency values for both dates
  const prevComponent = await prisma.normalizedComponent.findFirst({
    where: { componentKey, observationDate: { lte: previousDate } },
    orderBy: { observationDate: 'desc' },
  });

  const currComponent = await prisma.normalizedComponent.findFirst({
    where: { componentKey, observationDate: { lte: currentDate } },
    orderBy: { observationDate: 'desc' },
  });

  if (!prevComponent || !currComponent) return null;

  const fxPair = getFxPairForCurrency(seriesMeta.nativeCurrency);
  if (!fxPair) return null;

  const fxMeta = getFxByPair(fxPair);
  if (!fxMeta) return null;

  // Get FX rates for both dates
  const prevFx = await getFxRateForDate(fxPair, prevComponent.observationDate, 'FRED', true, 30);
  const currFx = await getFxRateForDate(fxPair, currComponent.observationDate, 'FRED', true, 30);

  if (!prevFx || !currFx) return null;

  const prevLocalValue = Number(prevComponent.localCurrencyValue);
  const currLocalValue = Number(currComponent.localCurrencyValue);
  const prevFxRate = prevFx.rate;
  const currFxRate = currFx.rate;

  const prevUsdValue = convertToUsd(prevLocalValue, prevFxRate, fxMeta.quote);
  const currUsdValue = convertToUsd(currLocalValue, currFxRate, fxMeta.quote);

  // Decomposition:
  // Total USD change = currUsdValue - prevUsdValue
  // Local currency effect = (currLocalValue - prevLocalValue) * prevFxRate (using previous FX rate)
  // FX translation effect = currLocalValue * (currFxRate - prevFxRate)
  const localCurrencyChange = (currLocalValue - prevLocalValue) * prevFxRate;
  const fxTranslationEffect = currLocalValue * (currFxRate - prevFxRate);
  const totalUsdChange = currUsdValue - prevUsdValue;

  // Verify: localCurrencyChange + fxTranslationEffect ≈ totalUsdChange
  const verificationDiff = Math.abs((localCurrencyChange + fxTranslationEffect) - totalUsdChange);
  if (verificationDiff > 0.01) {
    console.warn(`FX decomposition verification failed for ${componentKey}: diff=${verificationDiff}`);
  }

  return {
    componentKey,
    previousDate: prevComponent.observationDate,
    currentDate: currComponent.observationDate,
    previousLocalValue: prevLocalValue,
    currentLocalValue: currLocalValue,
    previousFxRate: prevFxRate,
    currentFxRate: currFxRate,
    previousUsdValue: prevUsdValue,
    currentUsdValue: currUsdValue,
    localCurrencyChange,
    fxTranslationEffect,
    totalUsdChange,
  };
}

/**
 * Calculate FX decomposition for all foreign components between two dates
 */
export async function calculateAllFxDecompositions(
  previousDate: Date,
  currentDate: Date
): Promise<FxDecomposition[]> {
  const foreignComponents = COMPONENT_KEYS.filter((key) => {
    const meta = getSeriesByKey(key);
    return meta && meta.nativeCurrency !== 'USD';
  });

  const results: FxDecomposition[] = [];
  for (const key of foreignComponents) {
    const decomp = await calculateFxDecomposition(key, previousDate, currentDate);
    if (decomp) results.push(decomp);
  }
  return results;
}