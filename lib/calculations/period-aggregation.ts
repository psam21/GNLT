/**
 * Period Aggregation Engine
 * Handles daily, weekly, and monthly aggregation rules per spec
 */

import { prisma } from '@/lib/data/prisma';
import { COMPONENT_KEYS, DEDUCTION_KEYS, getSeriesByKey } from '@/lib/config/series-registry';

export type Frequency = 'daily' | 'weekly' | 'monthly';

export interface AggregationRule {
  frequency: Frequency;
  description: string;
  convention: string;
}

/**
 * Aggregation rules per spec section 3
 */
export const AGGREGATION_RULES: Record<Frequency, AggregationRule> = {
  daily: {
    frequency: 'daily',
    description: 'Use latest available observation for each component on each business day. Carry forward lower-frequency data with stale flag.',
    convention: 'As-of-date alignment: each component uses its latest observation ≤ target date',
  },
  weekly: {
    frequency: 'weekly',
    description: 'Use latest available observation for each component within the week (Monday-Sunday). Document convention in UI.',
    convention: 'Week ending Sunday: latest observation for each component within the week',
  },
  monthly: {
    frequency: 'monthly',
    description: 'Use latest available observation for each component within the calendar month.',
    convention: 'Calendar month: latest observation for each component within the month',
  },
};

/**
 * Generate a series of dates for a given frequency between start and end
 */
export function generateFrequencyDates(
  startDate: Date,
  endDate: Date,
  frequency: Frequency
): Date[] {
  const dates: Date[] = [];
  const current = new Date(startDate);
  
  // Normalize to start of period (using UTC to avoid timezone issues)
  switch (frequency) {
    case 'daily':
      current.setUTCHours(0, 0, 0, 0);
      break;
    case 'weekly':
      // Start from Monday of the week containing startDate
      const dayOfWeek = current.getUTCDay(); // 0=Sun, 1=Mon, ...
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      current.setUTCDate(current.getUTCDate() + mondayOffset);
      current.setUTCHours(0, 0, 0, 0);
      break;
    case 'monthly':
      current.setUTCDate(1);
      current.setUTCHours(0, 0, 0, 0);
      break;
  }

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

export function getPeriodEndDates(
  observationDates: Date[],
  frequency: Frequency
): Date[] {
  if (frequency === 'daily') return observationDates;

  const periodEnds = new Map<string, Date>();
  for (const date of observationDates) {
    let periodKey: string;
    if (frequency === 'weekly') {
      const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
      const dayOfWeek = monday.getUTCDay();
      monday.setUTCDate(monday.getUTCDate() + (dayOfWeek === 0 ? -6 : 1 - dayOfWeek));
      periodKey = monday.toISOString().slice(0, 10);
    } else {
      periodKey = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    }

    const currentEnd = periodEnds.get(periodKey);
    if (!currentEnd || date > currentEnd) periodEnds.set(periodKey, date);
  }

  return [...periodEnds.values()].sort((first, second) => first.getTime() - second.getTime());
}

/**
 * For a given target date and frequency, find the applicable observation date for each component
 * This implements the "as-of-date alignment" rule from spec section 3.4
 */
export async function getAlignedComponentDates(
  targetDate: Date,
  frequency: Frequency
): Promise<Record<string, { observationDate: Date; isCarriedForward: boolean; ageDays: number }>> {
  const componentKeys = [...COMPONENT_KEYS, ...DEDUCTION_KEYS];
  const result: Record<string, { observationDate: Date; isCarriedForward: boolean; ageDays: number }> = {};

  for (const key of componentKeys) {
    const seriesMeta = getSeriesByKey(key);
    if (!seriesMeta) continue;

    // Find the latest observation ≤ target date
    const observation = await prisma.normalizedComponent.findFirst({
      where: {
        componentKey: key,
        observationDate: { lte: targetDate },
      },
      orderBy: { observationDate: 'desc' },
    });

    if (!observation) {
      // No data available for this component
      continue;
    }

    const ageDays = Math.floor(
      (targetDate.getTime() - observation.observationDate.getTime()) / (1000 * 60 * 60 * 24)
    );

    // Determine if this is carried forward based on native frequency
    const isCarriedForward = isCarriedForwardForFrequency(
      seriesMeta.nativeFrequency,
      frequency,
      ageDays
    );

    result[key] = {
      observationDate: observation.observationDate,
      isCarriedForward,
      ageDays,
    };
  }

  return result;
}

export function isCarriedForwardForFrequency(
  nativeFrequency: string,
  targetFrequency: Frequency,
  ageDays: number
): boolean {
  // If native frequency is lower than target, it's carried forward
  const nativeFreqLower = nativeFrequency.toLowerCase();
  
  if (targetFrequency === 'daily') {
    // Daily target: anything not daily is carried forward
    if (!nativeFreqLower.includes('daily')) return true;
  }
  
  if (targetFrequency === 'weekly') {
    // Weekly target: monthly/quarterly are carried forward
    if (nativeFreqLower.includes('monthly') || nativeFreqLower.includes('quarterly')) return true;
  }
  
  if (targetFrequency === 'monthly') {
    // Monthly target: quarterly is carried forward
    if (nativeFreqLower.includes('quarterly')) return true;
  }
  
  // Also consider age: if data is very old relative to its native frequency
  if (nativeFreqLower.includes('daily') && ageDays > 5) return true; // More than a week old for daily
  if (nativeFreqLower.includes('weekly') && ageDays > 14) return true; // More than 2 weeks for weekly
  if (nativeFreqLower.includes('monthly') && ageDays > 60) return true; // More than 2 months for monthly
  
  return false;
}

/**
 * Get the "as-of" date for a calculation - the date of the oldest component
 */
export function getAsOfDate(
  alignedDates: Record<string, { observationDate: Date }>
): Date {
  const dates = Object.values(alignedDates).map((d) => d.observationDate);
  if (dates.length === 0) return new Date();
  return new Date(Math.min(...dates.map((d) => d.getTime())));
}

/**
 * Check if a component observation is "fresh" for the target frequency
 */
export function isObservationFresh(
  nativeFrequency: string,
  targetFrequency: Frequency,
  ageDays: number
): boolean {
  return !isCarriedForwardForFrequency(nativeFrequency, targetFrequency, ageDays);
}

/**
 * Get data freshness status for a calculation
 */
export function getDataFreshnessStatus(
  alignedDates: Record<string, { isCarriedForward: boolean; ageDays: number }>
): 'fresh' | 'stale' | 'mixed' {
  const values = Object.values(alignedDates);
  if (values.length === 0) return 'stale';
  
  const allFresh = values.every((v) => !v.isCarriedForward && v.ageDays <= 7);
  const anyStale = values.some((v) => v.isCarriedForward || v.ageDays > 30);
  
  if (allFresh) return 'fresh';
  if (anyStale) return 'stale';
  return 'mixed';
}

/**
 * Format frequency for display
 */
export function formatFrequency(frequency: Frequency): string {
  switch (frequency) {
    case 'daily': return 'Daily';
    case 'weekly': return 'Weekly';
    case 'monthly': return 'Monthly';
  }
}

/**
 * Get date range presets for chart selector
 */
export interface DateRangePreset {
  label: string;
  months: number;
}

export const DATE_RANGE_PRESETS: DateRangePreset[] = [
  { label: '1Y', months: 12 },
  { label: '3Y', months: 36 },
  { label: '5Y', months: 60 },
  { label: '10Y', months: 120 },
  { label: 'All', months: 0 }, // 0 means all available data
];

/**
 * Calculate start date for a preset
 */
export function getPresetStartDate(preset: DateRangePreset, endDate: Date = new Date()): Date {
  if (preset.months === 0) {
    // Return a very early date
    return new Date('1990-01-01');
  }
  const start = new Date(endDate);
  start.setMonth(start.getMonth() - preset.months);
  return start;
}