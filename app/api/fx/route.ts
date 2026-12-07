/**
 * FX Rates API
 * Returns current and historical FX rates
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/data/prisma';
import { FX_REGISTRY, getFxByPair } from '@/lib/config/series-registry';
import { getLatestFxRate, getFxRateForDate } from '@/lib/sources/fx';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const pair = searchParams.get('pair');
  const date = searchParams.get('date');
  const latest = searchParams.get('latest') === 'true';

  try {
    if (pair) {
      const fxMeta = getFxByPair(pair);
      if (!fxMeta) {
        return NextResponse.json({ error: `Unknown FX pair: ${pair}` }, { status: 404 });
      }

      const targetDate = date ? new Date(date) : new Date();
      
      if (latest || !date) {
        const rate = await getLatestFxRate(pair, targetDate);
        if (!rate) {
          return NextResponse.json({ error: 'No FX rate available' }, { status: 404 });
        }
        return NextResponse.json({
          pair,
          quoteConvention: fxMeta.quote,
          rate: rate.rate,
          observationDate: rate.observationDate.toISOString().split('T')[0],
          sourceUrl: fxMeta.url,
        });
      } else {
        const rate = await getFxRateForDate(pair, targetDate);
        if (!rate) {
          return NextResponse.json({ error: 'No FX rate available for date' }, { status: 404 });
        }
        return NextResponse.json({
          pair,
          quoteConvention: fxMeta.quote,
          rate: rate.rate,
          observationDate: rate.observationDate.toISOString().split('T')[0],
          isCarriedForward: rate.isCarriedForward,
          sourceUrl: fxMeta.url,
        });
      }
    }

    // Return all latest FX rates
    const results = await Promise.all(
      FX_REGISTRY.map(async (fxMeta) => {
        const rate = await getLatestFxRate(fxMeta.pair);
        return {
          pair: fxMeta.pair,
          quoteConvention: fxMeta.quote,
          rate: rate?.rate || null,
          observationDate: rate?.observationDate.toISOString().split('T')[0] || null,
          sourceUrl: fxMeta.url,
        };
      })
    );

    return NextResponse.json({ rates: results });
  } catch (error) {
    console.error('FX API error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch FX data', details: String(error) },
      { status: 500 }
    );
  }
}