/**
 * Scheduled Ingestion Endpoint (Vercel Cron)
 * Protected by CRON_SECRET
 */

import { NextRequest, NextResponse } from 'next/server';
import { runFullIngestion } from '@/lib/ingestion/orchestrator';

export async function GET(request: NextRequest): Promise<NextResponse> {
  // Verify cron secret
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;
  
  if (!cronSecret) {
    console.error('CRON_SECRET not configured');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    console.log('Starting scheduled ingestion...');
    const result = await runFullIngestion('scheduled');
    
    return NextResponse.json({
      success: result.status !== 'failed',
      runId: result.runId,
      status: result.status,
      duration: result.completedAt.getTime() - result.startedAt.getTime(),
      seriesFetched: Object.values(result.seriesResults).reduce((sum, r) => sum + r.stored, 0),
      errors: result.totalErrors,
    });
  } catch (error) {
    console.error('Scheduled ingestion failed:', error);
    return NextResponse.json(
      { error: 'Ingestion failed', details: String(error) },
      { status: 500 }
    );
  }
}