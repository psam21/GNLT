/**
 * People's Bank of China (PBOC) Provider Adapter
 * Scrapes data from PBOC official website (Balance Sheet of Monetary Authority)
 * Note: This is a fragile HTML scrape as documented in the spec
 */

import { SERIES_REGISTRY, SeriesMetadata } from '@/lib/config/series-registry';
import { prisma } from '@/lib/data/prisma';
import { isDatabaseConnectionError } from '@/lib/data/errors';
import { DateRange, isWithinDateRange } from './date-range';
import { get as httpGet } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';

const PBOC_BASE_URL = process.env.PBOC_BASE_URL || 'https://www.pbc.gov.cn';
const PBOC_USER_AGENT = 'Mozilla/5.0 (compatible; GNLT/1.0; +https://github.com/psam21/GNLT)';
const MAX_PBOC_REQUEST_RETRIES = 1;

interface PbocHttpResponse {
  body: Buffer;
  contentType: string | undefined;
}

export interface PbocObservation {
  period: string; // YYYY-MM format
  value: string;
  publishedDate?: string;
}

export interface PbocFetchResult {
  observations: PbocObservation[];
  errors: string[];
}

function isRetryablePbocError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
  return ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH'].includes(code) ||
    /PBOC .* error: (?:429|5\d{2})\b|PBOC request timed out/i.test(error.message);
}

function getPbocResponse(
  url: string,
  label: string,
  redirects = 0,
  retries = MAX_PBOC_REQUEST_RETRIES
): Promise<PbocHttpResponse> {
  const target = new URL(url);
  const get = target.protocol === 'https:' ? httpsGet : target.protocol === 'http:' ? httpGet : null;
  if (!get) throw new Error(`Unsupported protocol for PBOC ${label}: ${target.protocol}`);

  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = get(target, {
      family: 4,
      headers: {
        Accept: 'text/html',
        'User-Agent': PBOC_USER_AGENT,
      },
    }, resolve);

    request.setTimeout(30_000, () => {
      request.destroy(new Error(`PBOC request timed out for ${label}`));
    });
    request.on('error', reject);
  }).then(async (response) => {
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400) {
      const location = response.headers.location;
      response.resume();
      if (!location) throw new Error(`PBOC redirect for ${label} did not include a location`);
      if (redirects >= 5) throw new Error(`Too many redirects while fetching PBOC ${label}`);
      return getPbocResponse(new URL(location, target).toString(), label, redirects + 1, retries);
    }

    if (status < 200 || status >= 300) {
      response.resume();
      throw new Error(`PBOC ${label} error: ${status} ${response.statusMessage ?? ''}`.trim());
    }

    const chunks: Buffer[] = [];
    for await (const chunk of response) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }

    return {
      body: Buffer.concat(chunks),
      contentType: response.headers['content-type'],
    };
  }).catch(async (error: unknown) => {
    if (retries === 0 || !isRetryablePbocError(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 500));
    return getPbocResponse(url, label, redirects, retries - 1);
  });
}

function decodePbocHtml({ body, contentType }: PbocHttpResponse): string {
  const headerCharset = contentType?.match(/charset\s*=\s*["']?([^"';\s]+)/i)?.[1];
  const meta = body.subarray(0, 4096).toString('latin1');
  const metaCharset = meta.match(/charset\s*=\s*["']?([^"';\s/>]+)/i)?.[1];
  const charset = (headerCharset ?? metaCharset)?.toLowerCase();

  if (charset?.startsWith('gb')) return new TextDecoder('gbk').decode(body);
  if (charset?.startsWith('utf')) return new TextDecoder('utf-8').decode(body);
  if (charset) throw new Error(`Unsupported PBOC page encoding: ${charset}`);

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return new TextDecoder('gbk').decode(body);
  }
}

export async function fetchPbocLatestYearIndex(year: number): Promise<string> {
  const url = `${PBOC_BASE_URL}/diaochatongjisi/116219/116319/${year}ntjsj/hbtjgl/index.html`;
  return decodePbocHtml(await getPbocResponse(url, `index page for ${year}`));
}

export function findBalanceSheetLink(html: string, baseUrl = PBOC_BASE_URL): string | null {
  const heading = /货币当局资产负债表|Balance Sheet of(?:\s|&nbsp;|&#160;|<[^>]*>)*Monetary Authority/i.exec(html);
  if (!heading) return null;

  const attachment = html
    .slice(heading.index + heading[0].length)
    .match(/href\s*=\s*["']([^"']+\.htm(?:\?[^"']*)?)["']/i);
  if (!attachment) return null;

  const link = attachment[1].replace(/&amp;/gi, '&');
  return new URL(link, baseUrl).toString();
}

export async function fetchPbocBalanceSheet(url: string): Promise<string> {
  return decodePbocHtml(await getPbocResponse(url, 'balance sheet'));
}

function getCellText(cellHtml: string): string {
  return cellHtml
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function getRowCells(rowHtml: string): string[] {
  return [...rowHtml.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
    .map((match) => getCellText(match[1]));
}

function parsePbocPeriod(cell: string): { year: number; month: number; period: string } | null {
  const match = cell.match(/(?:^|\D)(\d{4})[./-](0?[1-9]|1[0-2])(?:\D|$)/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return { year, month, period: `${year}-${String(month).padStart(2, '0')}` };
}

export function parsePbocHtmlTable(html: string, year: number): PbocObservation[] {
  const observations: PbocObservation[] = [];

  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((match) => getRowCells(match[1]));
  const periodCells = rows.find((cells) => cells.some((cell) => parsePbocPeriod(cell)));
  const totalAssetsCells = rows.find((cells) =>
    cells.some((cell) => /(?:总资产|Total\s*Assets)/i.test(cell))
  );
  if (!periodCells || !totalAssetsCells) return observations;

  for (let index = 0; index < periodCells.length; index++) {
    const parsedPeriod = parsePbocPeriod(periodCells[index]);
    if (!parsedPeriod || parsedPeriod.year !== year) continue;

    const value = totalAssetsCells[index]?.replace(/,/g, '').trim();
    if (!value || !/^-?\d+(?:\.\d+)?$/.test(value)) continue;

    observations.push({ period: parsedPeriod.period, value });
  }

  return observations;
}

export async function fetchPbocTotalAssets(
  years: number[] = [new Date().getUTCFullYear()]
): Promise<PbocFetchResult> {
  const allObservations: PbocObservation[] = [];
  const errors: string[] = [];

  for (const year of years) {
    try {
      const indexHtml = await fetchPbocLatestYearIndex(year);
      const indexUrl = `${PBOC_BASE_URL}/diaochatongjisi/116219/116319/${year}ntjsj/hbtjgl/index.html`;
      const balanceSheetUrl = findBalanceSheetLink(indexHtml, indexUrl);
      
      if (!balanceSheetUrl) {
        errors.push(`Could not find Balance Sheet link for PBOC ${year}`);
        continue;
      }

      const balanceSheetHtml = await fetchPbocBalanceSheet(balanceSheetUrl);
      const observations = parsePbocHtmlTable(balanceSheetHtml, year);
      if (observations.length === 0) {
        errors.push(`No PBOC balance-sheet observations parsed for ${year}`);
      }
      allObservations.push(...observations);
    } catch (error) {
      errors.push(`Failed to fetch PBOC data for ${year}: ${error}`);
    }
  }

  if (errors.length > 0 && allObservations.length === 0) {
    throw new Error(errors.join('; '));
  }

  // Deduplicate by period (keep latest)
  const byPeriod = new Map<string, PbocObservation>();
  for (const obs of allObservations) {
    const existing = byPeriod.get(obs.period);
    if (!existing || obs.publishedDate && (!existing.publishedDate || obs.publishedDate > existing.publishedDate)) {
      byPeriod.set(obs.period, obs);
    }
  }

  return {
    observations: Array.from(byPeriod.values()).sort((a, b) => a.period.localeCompare(b.period)),
    errors,
  };
}

function periodToDate(period: string): Date {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)); // End of month
}

export async function storePbocObservations(
  seriesKey: string,
  seriesMeta: SeriesMetadata,
  observations: PbocObservation[],
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const errors: string[] = [];
  let stored = 0;

  for (const obs of observations) {
    try {
      const observationDate = periodToDate(obs.period);
      const nativeValue = parseFloat(obs.value);

      if (!isWithinDateRange(observationDate, dateRange)) continue;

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
      if (isDatabaseConnectionError(error)) throw error;
      errors.push(`Failed to store ${seriesKey} on ${obs.period}: ${error}`);
    }
  }

  return { stored, errors };
}

export async function fetchAndStorePbocSeries(
  seriesKey: string,
  dateRange: DateRange = {}
): Promise<{ stored: number; errors: string[] }> {
  const seriesMeta = SERIES_REGISTRY.find((s) => s.key === seriesKey);
  if (!seriesMeta) {
    throw new Error(`Series ${seriesKey} not found in registry`);
  }

  const firstYear = dateRange.startDate?.getUTCFullYear() ?? new Date().getUTCFullYear();
  const lastYear = dateRange.endDate?.getUTCFullYear() ?? new Date().getUTCFullYear();
  const years = dateRange.startDate || dateRange.endDate
    ? firstYear <= lastYear
      ? Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index)
      : []
    : undefined;
  const result = await fetchPbocTotalAssets(years);
  const stored = await storePbocObservations(seriesKey, seriesMeta, result.observations, dateRange);
  return {
    stored: stored.stored,
    errors: [...result.errors, ...stored.errors],
  };
}