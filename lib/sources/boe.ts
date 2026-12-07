/**
 * Bank of England (BoE) Provider Adapter
 * Fetches data from BoE Statistical Interactive Database (IADB)
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';

const BOE_IADB_BASE = process.env.BOE_IADB_BASE_URL || 'https://www.bankofengland.co.uk/boeapps/database';

export interface BoeObservation {
  date: string; // DD/Mon/YYYY format
  value: string;
  seriesCode: string;
}

export async function fetchBoeSeries(
  seriesCodes: string[],
  dateFrom: string = '01/Jan/2013'
): Promise<BoeObservation[]> {
  const codesParam = seriesCodes.join(',');
  const url = `${BOE_IADB_BASE}/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=${encodeURIComponent(dateFrom)}&Dateto=now&SeriesCodes=${codesParam}&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N`;
  
  const response = await fetch(url, {
    headers: { 
      'Accept': 'text/csv',
      'User-Agent': 'Mozilla/5.0 (compatible; GNLT/1.0; +https://github.com/psam21/GNLT)',
    },
    next: { revalidate: 86400 },
  });

  if (!response.ok) {
    throw new Error(`BoE IADB error for ${codesParam}: ${response.status} ${response.statusText}`);
  }

  const csvText = await response.text();
  return parseBoeCsv(csvText, seriesCodes);
}

function parseBoeCsv(csvText: string, expectedCodes: string[]): BoeObservation[] {
  const lines = csvText.trim().split('\n');
  if (lines.length < 2) return [];

  // BoE IADB CSV format with CSVF=TN:
  // First row: date, code1, code2, ...
  // Subsequent rows: DD/Mon/YYYY, value1, value2, ...
  const headers = lines[0].split(',');
  const dateIndex = 0;
  const codeIndices = new Map<string, number>();
  
  expectedCodes.forEach((code) => {
    const idx = headers.findIndex((h) => h.trim() === code);
    if (idx !== -1) codeIndices.set(code, idx);
  });

  const observations: BoeObservation[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const date = cols[dateIndex]?.trim();
    if (!date) continue;

    for (const [code, idx] of codeIndices) {
      const value = cols[idx]?.trim();
      if (value && value !== '' && value !== 'ND') {
        observations.push({ date, value, seriesCode: code });
      }
    }
  }
  return observations;
}

function parseBoeDate(dateStr: string): Date {
  // Format: DD/Mon/YYYY (e.g., "02/Dec/2026")
  const [dayStr, monthStr, yearStr] = dateStr.split('/');
  const day = parseInt(dayStr, 10);
  const monthMap: Record<string, number> = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
  };
  const month = monthMap[monthStr];
  const year = parseInt(yearStr, 10);
  return new Date(year, month, day);
}

export async function storeBoeObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: BoeObservation[]
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  let stored = 0;

  for (const obs of observations) {
    try {
      const observationDate = parseBoeDate(obs.date);
      const nativeValue = parseFloat(obs.value);

      if (isNaN(nativeValue)) {
        errors.push(`Invalid value for ${seriesKey} on ${obs.date}: ${obs.value}`);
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
          providerId: obs.seriesCode,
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
      errors.push(`Failed to store ${seriesKey} on ${obs.date}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStoreBoeSeries(
  seriesKey: string
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  // For BoE total assets, we need to fetch multiple component series
  // and sum them for weekly, or use the quarterly total
  const alternatives = seriesMeta.alternatives as Record<string, unknown> | undefined;
  const weeklyComponents = alternatives?.weekly_components as string[] | undefined;
  
  let seriesCodes: string[];
  if (weeklyComponents && weeklyComponents.length > 0) {
    seriesCodes = weeklyComponents;
  } else {
    // Fallback to quarterly total
    seriesCodes = ['RPQB75A'];
  }

  const observations = await fetchBoeSeries(seriesCodes);
  return storeBoeObservations(seriesKey, seriesMeta, observations);
}