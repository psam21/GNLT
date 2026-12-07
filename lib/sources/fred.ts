/**
 * FRED (Federal Reserve Economic Data) Provider Adapter
 * Fetches data from FRED API or CSV endpoints
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';

const FRED_API_BASE = 'https://api.stlouisfed.org/fred';
const FRED_CSV_BASE = 'https://fred.stlouisfed.org/graph/fredgraph.csv';

export interface FredObservation {
  date: string;
  value: string;
}

export interface FredSeriesResponse {
  observations: FredObservation[];
}

export async function fetchFredSeries(
  seriesId: string,
  apiKey?: string,
  useCsv = false
): Promise<FredObservation[]> {
  if (useCsv || !apiKey) {
    return fetchFredSeriesCsv(seriesId);
  }
  return fetchFredSeriesApi(seriesId, apiKey);
}

async function fetchFredSeriesApi(
  seriesId: string,
  apiKey: string
): Promise<FredObservation[]> {
  const url = `${FRED_API_BASE}/series/observations?series_id=${seriesId}&api_key=${apiKey}&file_type=json&sort_order=asc`;
  
  const response = await fetch(url, {
    headers: { 'Accept': 'application/json' },
    next: { revalidate: 3600 },
  });

  if (!response.ok) {
    throw new Error(`FRED API error for ${seriesId}: ${response.status} ${response.statusText}`);
  }

  const data: FredSeriesResponse = await response.json();
  return data.observations
    .filter((obs) => obs.value !== '.')
    .map((obs) => ({
      date: obs.date,
      value: obs.value,
    }));
}

async function fetchFredSeriesCsv(seriesId: string): Promise<FredObservation[]> {
  const url = `${FRED_CSV_BASE}?id=${seriesId}`;
  
  const response = await fetch(url, {
    headers: { 'Accept': 'text/csv' },
    next: { revalidate: 3600 },
  });

  if (!response.ok) {
    throw new Error(`FRED CSV error for ${seriesId}: ${response.status} ${response.statusText}`);
  }

  const csvText = await response.text();
  return parseFredCsv(csvText, seriesId);
}

function parseFredCsv(csvText: string, seriesId: string): FredObservation[] {
  const lines = csvText.trim().split('\n');
  if (lines.length < 2) return [];

  const headers = lines[0].split(',');
  const dateIndex = headers.findIndex((h) => h.toLowerCase().includes('date'));
  const valueIndex = headers.findIndex((h) => h === seriesId || h.toLowerCase().includes('value'));

  if (dateIndex === -1 || valueIndex === -1) {
    throw new Error(`Could not parse FRED CSV for ${seriesId}: headers=${headers.join(',')}`);
  }

  const observations: FredObservation[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const date = cols[dateIndex]?.trim();
    const value = cols[valueIndex]?.trim();
    if (date && value && value !== '.') {
      observations.push({ date, value });
    }
  }
  return observations;
}

export async function storeRawObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: FredObservation[]
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  let stored = 0;

  for (const obs of observations) {
    try {
      const observationDate = new Date(obs.date);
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
      errors.push(`Failed to store ${seriesKey} on ${obs.date}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStoreFredSeries(
  seriesKey: string,
  apiKey?: string
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  const observations = await fetchFredSeries(seriesMeta.providerSeriesId, apiKey);
  return storeRawObservations(seriesKey, seriesMeta, observations);
}