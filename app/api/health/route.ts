/**
 * Source Health API
 * Returns ingestion status and per-source health
 */

import { NextRequest, NextResponse } from 'next/server';
import { getLatestIngestionStatus } from '@/lib/ingestion/orchestrator';
import { SERIES_REGISTRY, FX_REGISTRY } from '@/lib/config/series-registry';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const status = await getLatestIngestionStatus();
    
    // Add registry info for reference
    const seriesInfo = SERIES_REGISTRY.map((s) => ({
      key: s.key,
      displayName: s.displayName,
      institution: s.institution,
      provider: s.provider,
      nativeFrequency: s.nativeFrequency,
      coverageStart: s.coverageStart,
    }));

    const fxInfo = FX_REGISTRY.map((f) => ({
      pair: f.pair,
      quoteConvention: f.quote,
      start: f.start,
    }));

    return NextResponse.json({
      lastIngestionRun: status.lastRun,
      ingestionStatus: status.status,
      seriesHealth: status.seriesHealth,
      seriesRegistry: seriesInfo,
      fxRegistry: fxInfo,
    });
  } catch (error) {
    console.error('Health API error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch health data', details: String(error) },
      { status: 500 }
    );
  }
}