/**
 * Bank of Japan (BOJ) Provider Adapter
 * Fetches data from BOJ Time-Series Data Search API
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';

const BOJ_API_BASE = process.env.BOJ_API_BASE_URL || 'https://www.stat-search.boj.or.jp/api/v1';

export interface BojObservation {
  period: string;
  value: string;
}

export async function fetchBojSeries(
  db: string,
  code: string,
  startDate: string = '199804'
): Promise<BojObservation[]> {
  const url = `${BOJ_API_BASE}/getDataCode?format=csv&lang=en&db=${db}&code=${code}&startDate=${startDate}`;
  
  const response = await fetch(url, {
    headers: { 
      'Accept': 'text/csv',
      'User-Agent': 'GNLT/1.0 (+https://github.com/psam21/GNLT)',
    },
    next: { revalidate: 86400 },
  });

  if (!response.ok) {
    throw new Error(`BOJ API error for ${db}.${code}: ${response.status} ${response.statusText}`);
  }

  const csvText = await response.text();
  return parseBojCsv(csvText);
}

function parseBojCsv(csvText: string): BojObservation[] {
  const lines = csvText.trim().split('\n');
  if (lines.length < 2) return [];

  const observations: BojObservation[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const [period, value] = line.split(',');
    if (period && value && value !== 'ND') {
      observations.push({ period: period.trim(), value: value.trim() });
    }
  }
  return observations;
}

function periodToDate(period: string): Date {
  const year = parseInt(period.slice(0, 4), 10);
  const month = parseInt(period.slice(4, 6), 10);
  return new Date(year, month, 0);
}

export async function storeBojObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: BojObservation[]
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  let stored = 0;

  for (const obs of observations) {
    try {
      const observationDate = periodToDate(obs.period);
      const nativeValue = parseFloat(obs.value);

      if (isNaN(nativeValue)) {
        errors.push(`Invalid value for ${seriesKey} on ${obs.period}: ${obs.value}`);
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
      errors.push(`Failed to store ${seriesKey} on ${obs.period}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStoreBojSeries(
  seriesKey: string
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  const match = seriesMeta.providerSeriesId.match(/db=([^,]+), code=([^)]+)/);
  if (!match) {
    throw new Error(`Could not parse BOJ providerSeriesId: ${seriesMeta.providerSeriesId}`);
  }
  const [, db, code] = match;

  const observations = await fetchBojSeries(db, code);
  return storeBojObservations(seriesKey, seriesMeta, observations);
}