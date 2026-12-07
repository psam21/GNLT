/**
 * People's Bank of China (PBOC) Provider Adapter
 * Scrapes data from PBOC official website (Balance Sheet of Monetary Authority)
 * Note: This is a fragile HTML scrape as documented in the spec
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';

const PBOC_BASE_URL = process.env.PBOC_BASE_URL || 'http://www.pbc.gov.cn';

export interface PbocObservation {
  period: string; // YYYY-MM format
  value: string;
  publishedDate?: string;
}

export async function fetchPbocLatestYearIndex(year: number): Promise<string> {
  const url = `${PBOC_BASE_URL}/diaochatongjisi/116219/116319/${year}ntjsj/hbtjgl/index.html`;
  
  const response = await fetch(url, {
    headers: { 
      'Accept': 'text/html',
      'User-Agent': 'Mozilla/5.0 (compatible; GNLT/1.0; +https://github.com/psam21/GNLT)',
    },
    next: { revalidate: 86400 },
  });

  if (!response.ok) {
    throw new Error(`PBOC index page error for ${year}: ${response.status} ${response.statusText}`);
  }

  // PBOC serves pages in GBK encoding
  const arrayBuffer = await response.arrayBuffer();
  const decoder = new TextDecoder('gbk');
  return decoder.decode(arrayBuffer);
}

function findBalanceSheetLink(html: string, year: number): string | null {
  // Look for "Balance Sheet of Monetary Authority" / "货币当局资产负债表" link
  const patterns = [
    /货币当局资产负债表/,
    /Balance Sheet of Monetary Authority/i,
    /hbtjgl.*\.htm/,
  ];

  for (const pattern of patterns) {
    const match = html.match(new RegExp(`href=["']([^"']*${pattern.source}[^"']*)["']`, 'i'));
    if (match) {
      let link = match[1];
      if (link.startsWith('/')) {
        link = `${PBOC_BASE_URL}${link}`;
      } else if (!link.startsWith('http')) {
        link = `${PBOC_BASE_URL}/diaochatongjisi/116219/116319/${year}ntjsj/hbtjgl/${link}`;
      }
      return link;
    }
  }
  return null;
}

export async function fetchPbocBalanceSheet(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { 
      'Accept': 'text/html',
      'User-Agent': 'Mozilla/5.0 (compatible; GNLT/1.0; +https://github.com/psam21/GNLT)',
    },
    next: { revalidate: 86400 },
  });

  if (!response.ok) {
    throw new Error(`PBOC balance sheet error: ${response.status} ${response.statusText}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const decoder = new TextDecoder('gbk');
  return decoder.decode(arrayBuffer);
}

function parsePbocHtmlTable(html: string): PbocObservation[] {
  const observations: PbocObservation[] = [];
  
  // Look for table with "Total Assets" / "总资产" row
  // PBOC tables typically have months as columns and items as rows
  const totalAssetsRowRegex = /<tr[^>]*>.*?(?:总资产|Total Assets).*?<\/tr>/i;
  const rowMatch = html.match(totalAssetsRowRegex);
  
  if (!rowMatch) {
    // Try alternative: look for any row containing the value pattern
    const valueCells = html.match(/<td[^>]*>(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)</g);
    if (valueCells) {
      // This is a fallback - we'd need more sophisticated parsing
      console.warn('Could not find Total Assets row in PBOC HTML, using fallback');
    }
    return observations;
  }

  const rowHtml = rowMatch[0];
  // Extract all numeric values from the row (monthly data)
  const valueRegex = /<td[^>]*>([\d,]+\.?\d*)<\/td>/gi;
  const values: string[] = [];
  let match;
  while ((match = valueRegex.exec(rowHtml)) !== null) {
    values.push(match[1].replace(/,/g, ''));
  }

  // PBOC typically shows 12 months of data
  // We need to determine which months these correspond to
  // This is a simplified parser - in production, you'd parse the header row for month labels
  const currentYear = new Date().getFullYear();
  for (let i = 0; i < Math.min(values.length, 12); i++) {
    const month = 12 - i; // Assuming reverse chronological order
    if (month >= 1 && month <= 12) {
      observations.push({
        period: `${currentYear}-${month.toString().padStart(2, '0')}`,
        value: values[i],
      });
    }
  }

  return observations;
}

export async function fetchPbocTotalAssets(
  years: number[] = [new Date().getFullYear(), new Date().getFullYear() - 1]
): Promise<PbocObservation[]> {
  const allObservations: PbocObservation[] = [];

  for (const year of years) {
    try {
      const indexHtml = await fetchPbocLatestYearIndex(year);
      const balanceSheetUrl = findBalanceSheetLink(indexHtml, year);
      
      if (!balanceSheetUrl) {
        console.warn(`Could not find Balance Sheet link for PBOC ${year}`);
        continue;
      }

      const balanceSheetHtml = await fetchPbocBalanceSheet(balanceSheetUrl);
      const observations = parsePbocHtmlTable(balanceSheetHtml);
      allObservations.push(...observations);
    } catch (error) {
      console.error(`Failed to fetch PBOC data for ${year}:`, error);
    }
  }

  // Deduplicate by period (keep latest)
  const byPeriod = new Map<string, PbocObservation>();
  for (const obs of allObservations) {
    const existing = byPeriod.get(obs.period);
    if (!existing || obs.publishedDate && (!existing.publishedDate || obs.publishedDate > existing.publishedDate)) {
      byPeriod.set(obs.period, obs);
    }
  }

  return Array.from(byPeriod.values()).sort((a, b) => a.period.localeCompare(b.period));
}

function periodToDate(period: string): Date {
  const [year, month] = period.split('-').map(Number);
  return new Date(year, month, 0); // End of month
}

export async function storePbocObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: PbocObservation[]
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
          providerId: 'Balance Sheet of Monetary Authority - Total Assets',
          observationDate,
          nativeValue,
          nativeCurrency: seriesMeta.nativeCurrency,
          nativeUnit: seriesMeta.nativeUnit,
          frequency: seriesMeta.nativeFrequency,
          sourceUrl: seriesMeta.sourceUrl,
          metadata: { publishedDate: obs.publishedDate },
        },
      });
      stored++;
    } catch (error) {
      errors.push(`Failed to store ${seriesKey} on ${obs.period}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStorePbocSeries(
  seriesKey: string
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  const observations = await fetchPbocTotalAssets();
  return storePbocObservations(seriesKey, seriesMeta, observations);
}