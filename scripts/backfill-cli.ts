import { loadEnvConfig } from '@next/env';
import type { PrismaClient } from '@prisma/client';
import type { BackfillPhase, BackfillPhaseResult } from '@/lib/ingestion/backfill';

type BackfillCommand = BackfillPhase | 'all';

export async function runBackfillCli(command: BackfillCommand): Promise<void> {
  loadEnvConfig(process.cwd(), false);
  const [{ prisma }, { parseBackfillOptions, runBackfill, runBackfillPhase }] = await Promise.all([
    import('@/lib/data/prisma'),
    import('@/lib/ingestion/backfill'),
  ]);
  const startedAt = Date.now();

  try {
    const options = parseBackfillOptions(process.argv.slice(2));
    const endDate = options.endDate ?? new Date();
    console.log(`Starting ${command === 'all' ? 'phased backfill' : `${command} backfill`}...`);
    console.log(`Date range: ${options.startDate?.toISOString().slice(0, 10) ?? 'delta'} to ${endDate.toISOString().slice(0, 10)}`);

    const isFullBackfill = command === 'all';
    const results = isFullBackfill
      ? await runBackfill({ ...options, endDate }, printPhaseResult)
      : [await runBackfillPhase(command, { ...options, endDate })];

    if (!isFullBackfill) {
      for (const result of results) printPhaseResult(result);
    }

    if (command === 'all') await printDataSummary(prisma);

    const totalErrors = results.reduce((sum, result) => sum + result.errors.length, 0);
    console.log(`Backfill ${totalErrors === 0 ? 'completed' : 'completed with errors'} in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    if (totalErrors > 0) process.exitCode = 1;
  } catch (error) {
    console.error('Backfill failed:', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

async function printDataSummary(prisma: PrismaClient): Promise<void> {
  const [rawCount, fxCount, normalizedCount, liquidityCount, healthCount] = await Promise.all([
    prisma.rawObservation.count(),
    prisma.fxObservation.count(),
    prisma.normalizedComponent.count(),
    prisma.globalLiquidityObservation.count(),
    prisma.sourceHealth.count(),
  ]);

  console.log('\n=== Backfill Summary ===');
  console.log(`Raw observations: ${rawCount}`);
  console.log(`FX observations: ${fxCount}`);
  console.log(`Normalized components: ${normalizedCount}`);
  console.log(`Global liquidity observations: ${liquidityCount}`);
  console.log(`Source health records: ${healthCount}`);

  const latestLiquidity = await prisma.globalLiquidityObservation.findFirst({
    where: { frequency: 'monthly' },
    orderBy: { observationDate: 'desc' },
  });

  if (!latestLiquidity) return;

  console.log(`Latest monthly liquidity: $${(Number(latestLiquidity.globalNetLiquidityUsd) / 1000).toFixed(2)}T`);
  console.log(`As of: ${latestLiquidity.observationDate.toISOString().slice(0, 10)}`);
  console.log(`Peak: $${latestLiquidity.peakValueUsd ? (Number(latestLiquidity.peakValueUsd) / 1000).toFixed(2) : 'N/A'}T`);
  console.log(`Gap from peak: $${latestLiquidity.gapFromPeakUsd ? (Number(latestLiquidity.gapFromPeakUsd) / 1000).toFixed(2) : 'N/A'}T (${latestLiquidity.gapFromPeakPct?.toFixed(1) ?? 'N/A'}%)`);
}

function printPhaseResult(result: BackfillPhaseResult): void {
  console.log(`\n=== ${result.phase} (${result.startDate.toISOString().slice(0, 10)} to ${result.endDate.toISOString().slice(0, 10)}) ===`);
  for (const [key, count] of Object.entries(result.counts)) {
    console.log(`${key}: ${count}`);
  }
  if (result.errors.length > 0) {
    console.error(`Errors (${result.errors.length}):`);
    for (const error of result.errors) console.error(`  ${error}`);
  }
}
