/**
 * Manual Refresh Endpoint
 * Protected by REFRESH_SECRET
 */

import { NextRequest, NextResponse } from 'next/server';
import { runFullIngestion } from '@/lib/ingestion/orchestrator';
import { getLatestIngestionStatus } from '@/lib/ingestion/orchestrator';

export async function GET(request: NextRequest): Promise<NextResponse> {
  // Verify refresh secret
  const authHeader = request.headers.get('authorization');
  const refreshSecret = process.env.REFRESH_SECRET;
  
  if (!refreshSecret) {
    console.error('REFRESH_SECRET not configured');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  if (authHeader !== `Bearer ${refreshSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const status = await getLatestIngestionStatus();
    return NextResponse.json({
      lastRun: status.lastRun,
      status: status.status,
      seriesHealth: status.seriesHealth,
    });
  } catch (error) {
    console.error('Failed to get ingestion status:', error);
    return NextResponse.json(
      { error: 'Failed to get status', details: String(error) },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  // Verify refresh secret
  const authHeader = request.headers.get('authorization');
  const refreshSecret = process.env.REFRESH_SECRET;
  
  if (!refreshSecret) {
    console.error('REFRESH_SECRET not configured');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  if (authHeader !== `Bearer ${refreshSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const { startDate, endDate, frequencies } = body;

    console.log('Starting manual refresh...');
    const result = await runFullIngestion('manual', {
      startDate: startDate ? new Date(startDate) : undefined,
      endDate: endDate ? new Date(endDate) : undefined,
      frequencies,
    });
    
    return NextResponse.json({
      success: result.status !== 'failed',
      runId: result.runId,
      status: result.status,
      duration: result.completedAt.getTime() - result.startedAt.getTime(),
      seriesFetched: Object.values(result.seriesResults).reduce((sum, r) => sum + r.stored, 0),
      errors: result.totalErrors,
      details: {
        seriesResults: result.seriesResults,
        fxResults: result.fxResults,
        normalizationResult: result.normalizationResult,
        carryForwardResults: result.carryForwardResults,
        calculationResults: result.calculationResults,
      },
    });
  } catch (error) {
    console.error('Manual refresh failed:', error);
    return NextResponse.json(
      { error: 'Refresh failed', details: String(error) },
      { status: 500 }
    );
  }
}