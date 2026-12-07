#!/usr/bin/env tsx
/**
 * Historical Backfill Script
 * Populates the database with historical data from all sources
 * Run with: npx tsx scripts/backfill.ts
 */

import { runFullIngestion } from '@/lib/ingestion/orchestrator';
import { prisma } from '@/lib/data/prisma';
import { carryForwardLowerFrequencyData } from '@/lib/ingestion/normalizer';
import { renormalizeWithFxRates } from '@/lib/ingestion/normalizer';

async function main() {
  console.log('Starting historical backfill...');
  const startTime = Date.now();

  try {
    // 1. Full ingestion (fetches all historical data from sources)
    console.log('\n=== Step 1: Fetching all historical source data ===');
    const ingestionResult = await runFullIngestion('backfill', {
      startDate: new Date('1998-01-01'),
      endDate: new Date(),
      frequencies: ['daily', 'weekly', 'monthly'],
    });

    console.log(`Ingestion completed: ${ingestionResult.status}`);
    console.log(`Series fetched: ${Object.values(ingestionResult.seriesResults).reduce((sum, r) => sum + r.stored, 0)}`);
    console.log(`FX rates fetched: ${Object.values(ingestionResult.fxResults).reduce((sum, r) => sum + r.stored, 0)}`);
    console.log(`Normalized: ${ingestionResult.normalizationResult.normalized}`);
    console.log(`Calculations: daily=${ingestionResult.calculationResults.daily?.calculated}, weekly=${ingestionResult.calculationResults.weekly?.calculated}, monthly=${ingestionResult.calculationResults.monthly?.calculated}`);
    console.log(`Errors: ${ingestionResult.totalErrors}`);

    if (ingestionResult.totalErrors > 0) {
      console.log('\nErrors:');
      for (const [key, result] of Object.entries(ingestionResult.seriesResults)) {
        if (result.errors.length > 0) {
          console.log(`  ${key}: ${result.errors.join(', ')}`);
        }
      }
      for (const [key, result] of Object.entries(ingestionResult.fxResults)) {
        if (result.errors.length > 0) {
          console.log(`  FX ${key}: ${result.errors.join(', ')}`);
        }
      }
      if (ingestionResult.normalizationResult.errors.length > 0) {
        console.log(`  Normalization: ${ingestionResult.normalizationResult.errors.join(', ')}`);
      }
      for (const [freq, result] of Object.entries(ingestionResult.calculationResults)) {
        if (result.errors.length > 0) {
          console.log(`  Calculation ${freq}: ${result.errors.join(', ')}`);
        }
      }
    }

    // 2. Re-normalize foreign components with actual FX rates
    console.log('\n=== Step 2: Re-normalizing with FX rates ===');
    const fxNormResult = await renormalizeWithFxRates();
    console.log(`FX re-normalized: ${fxNormResult.normalized}`);
    if (fxNormResult.errors.length > 0) {
      console.log(`Errors: ${fxNormResult.errors.join(', ')}`);
    }

    // 3. Carry forward lower-frequency data to daily/weekly
    console.log('\n=== Step 3: Carrying forward to daily frequency ===');
    const dailyCarryResult = await carryForwardLowerFrequencyData('daily', new Date('1998-01-01'), new Date());
    console.log(`Daily carry-forward: ${dailyCarryResult.normalized}`);
    if (dailyCarryResult.errors.length > 0) {
      console.log(`Errors: ${dailyCarryResult.errors.join(', ')}`);
    }

    console.log('\n=== Step 4: Carrying forward to weekly frequency ===');
    const weeklyCarryResult = await carryForwardLowerFrequencyData('weekly', new Date('1998-01-01'), new Date());
    console.log(`Weekly carry-forward: ${weeklyCarryResult.normalized}`);
    if (weeklyCarryResult.errors.length > 0) {
      console.log(`Errors: ${weeklyCarryResult.errors.join(', ')}`);
    }

    console.log('\n=== Step 5: Carrying forward to monthly frequency ===');
    const monthlyCarryResult = await carryForwardLowerFrequencyData('monthly', new Date('1998-01-01'), new Date());
    console.log(`Monthly carry-forward: ${monthlyCarryResult.normalized}`);
    if (monthlyCarryResult.errors.length > 0) {
      console.log(`Errors: ${monthlyCarryResult.errors.join(', ')}`);
    }

    // 4. Recalculate global liquidity after carry-forward
    console.log('\n=== Step 6: Recalculating global liquidity ===');
    const recalcResult = await runFullIngestion('backfill', {
      startDate: new Date('1998-01-01'),
      endDate: new Date(),
      frequencies: ['daily', 'weekly', 'monthly'],
    });
    console.log(`Recalculation: daily=${recalcResult.calculationResults.daily?.calculated}, weekly=${recalcResult.calculationResults.weekly?.calculated}, monthly=${recalcResult.calculationResults.monthly?.calculated}`);

    // 5. Print summary statistics
    console.log('\n=== Backfill Summary ===');
    const rawCount = await prisma.rawObservation.count();
    const fxCount = await prisma.fxObservation.count();
    const normCount = await prisma.normalizedComponent.count();
    const liqCount = await prisma.globalLiquidityObservation.count();
    const healthCount = await prisma.sourceHealth.count();

    console.log(`Raw observations: ${rawCount}`);
    console.log(`FX observations: ${fxCount}`);
    console.log(`Normalized components: ${normCount}`);
    console.log(`Global liquidity observations: ${liqCount}`);
    console.log(`Source health records: ${healthCount}`);

    const latestLiquidity = await prisma.globalLiquidityObservation.findFirst({
      where: { frequency: 'monthly' },
      orderBy: { observationDate: 'desc' },
    });

    if (latestLiquidity) {
      console.log(`\nLatest monthly liquidity: $${(Number(latestLiquidity.globalNetLiquidityUsd) / 1000).toFixed(2)}T`);
      console.log(`As of: ${latestLiquidity.observationDate.toISOString().split('T')[0]}`);
      console.log(`Peak: $${latestLiquidity.peakValueUsd ? (Number(latestLiquidity.peakValueUsd) / 1000).toFixed(2) : 'N/A'}T`);
      console.log(`Gap from peak: $${latestLiquidity.gapFromPeakUsd ? (Number(latestLiquidity.gapFromPeakUsd) / 1000).toFixed(2) : 'N/A'}T (${latestLiquidity.gapFromPeakPct?.toFixed(1) || 'N/A'}%)`);
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`\nBackfill completed in ${duration}s`);

  } catch (error) {
    console.error('Backfill failed:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();