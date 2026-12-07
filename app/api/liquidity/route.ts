/**
 * Global Liquidity Data API
 * Returns calculated global net liquidity observations
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/data/prisma';
import { getLatestGlobalLiquidity, getGlobalLiquidityHistory } from '@/lib/calculations/global-liquidity';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const frequency = searchParams.get('frequency') as 'daily' | 'weekly' | 'monthly' || 'monthly';
  const startDate = searchParams.get('startDate');
  const endDate = searchParams.get('endDate');
  const latest = searchParams.get('latest') === 'true';

  try {
    if (latest) {
      const latestObs = await getLatestGlobalLiquidity(frequency);
      if (!latestObs) {
        return NextResponse.json({ error: 'No data available' }, { status: 404 });
      }
      return NextResponse.json({
        ...latestObs,
        globalNetLiquidityTrillions: latestObs.globalNetLiquidityUsd / 1000,
        components: {
          fedTotalAssetsTrillions: latestObs.fedTotalAssetsUsd / 1000,
          bojTotalAssetsTrillions: latestObs.bojTotalAssetsUsd / 1000,
          pbocTotalAssetsTrillions: latestObs.pbocTotalAssetsUsd / 1000,
          boeTotalAssetsTrillions: latestObs.boeTotalAssetsUsd / 1000,
          ecbTotalAssetsTrillions: latestObs.ecbTotalAssetsUsd / 1000,
          fedOnRrpTrillions: latestObs.fedOnRrpUsd / 1000,
          usTgaTrillions: latestObs.usTgaUsd / 1000,
        },
      });
    }

    const start = startDate ? new Date(startDate) : new Date('2000-01-01');
    const end = endDate ? new Date(endDate) : new Date();

    const history = await getGlobalLiquidityHistory(frequency, start, end);
    
    return NextResponse.json({
      frequency,
      data: history.map((obs) => ({
        date: obs.observationDate.toISOString().split('T')[0],
        globalNetLiquidityUsd: obs.globalNetLiquidityUsd,
        globalNetLiquidityTrillions: obs.globalNetLiquidityUsd / 1000,
        components: {
          fedTotalAssetsUsd: obs.fedTotalAssetsUsd,
          bojTotalAssetsUsd: obs.bojTotalAssetsUsd,
          pbocTotalAssetsUsd: obs.pbocTotalAssetsUsd,
          boeTotalAssetsUsd: obs.boeTotalAssetsUsd,
          ecbTotalAssetsUsd: obs.ecbTotalAssetsUsd,
          fedOnRrpUsd: obs.fedOnRrpUsd,
          usTgaUsd: obs.usTgaUsd,
        },
        dataFreshness: obs.dataFreshness,
        oldestComponentDate: obs.oldestComponentDate.toISOString().split('T')[0],
        gapFromPeakUsd: obs.gapFromPeakUsd,
        gapFromPeakPct: obs.gapFromPeakPct,
      })),
    });
  } catch (error) {
    console.error('Liquidity API error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch liquidity data', details: String(error) },
      { status: 500 }
    );
  }
}