/**
 * Component Breakdown API
 * Returns individual component values for the latest observation
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/data/prisma';
import { COMPONENT_KEYS, DEDUCTION_KEYS, getSeriesByKey } from '@/lib/config/series-registry';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const frequency = searchParams.get('frequency') as 'daily' | 'weekly' | 'monthly' || 'monthly';
  const date = searchParams.get('date');

  try {
    const targetDate = date ? new Date(date) : new Date();
    
    // Get latest global liquidity observation to find the calculation date
    const latestLiquidity = await prisma.globalLiquidityObservation.findFirst({
      where: {
        frequency,
        observationDate: { lte: targetDate },
      },
      orderBy: { observationDate: 'desc' },
    });

    if (!latestLiquidity) {
      return NextResponse.json({ error: 'No liquidity data available' }, { status: 404 });
    }

    const calcDate = latestLiquidity.observationDate;

    // Get all component values for this calculation date
    const componentKeys = [...COMPONENT_KEYS, ...DEDUCTION_KEYS];
    const components = await Promise.all(
      componentKeys.map(async (key) => {
        const seriesMeta = getSeriesByKey(key);
        if (!seriesMeta) return null;

        const component = await prisma.normalizedComponent.findFirst({
          where: {
            componentKey: key,
            observationDate: { lte: calcDate },
          },
          orderBy: { observationDate: 'desc' },
        });

        if (!component) return null;

        // Also get prior period for change calculation
        const priorComponent = await prisma.normalizedComponent.findFirst({
          where: {
            componentKey: key,
            observationDate: { lt: component.observationDate },
          },
          orderBy: { observationDate: 'desc' },
        });

        const currentValue = Number(component.usdValue);
        const priorValue = priorComponent ? Number(priorComponent.usdValue) : null;
        const absoluteChange = priorValue !== null ? currentValue - priorValue : null;
        const percentChange = priorValue !== null && priorValue !== 0 
          ? ((currentValue - priorValue) / priorValue) * 100 
          : null;

        return {
          key,
          displayName: seriesMeta.displayName,
          institution: seriesMeta.institution,
          currentValue,
          currentValueTrillions: currentValue / 1000,
          priorValue,
          priorValueTrillions: priorValue ? priorValue / 1000 : null,
          absoluteChange,
          absoluteChangeTrillions: absoluteChange ? absoluteChange / 1000 : null,
          percentChange,
          observationDate: component.observationDate.toISOString().split('T')[0],
          priorObservationDate: priorComponent?.observationDate.toISOString().split('T')[0] || null,
          nativeCurrency: seriesMeta.nativeCurrency,
          nativeUnit: seriesMeta.nativeUnit,
          isCarriedForward: component.isCarriedForward,
          isEstimated: component.isEstimated,
          isDeduction: DEDUCTION_KEYS.includes(key as any),
        };
      })
    );

    const validComponents = components.filter((c) => c !== null);

    return NextResponse.json({
      calculationDate: calcDate.toISOString().split('T')[0],
      frequency,
      components: validComponents,
    });
  } catch (error) {
    console.error('Components API error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch component data', details: String(error) },
      { status: 500 }
    );
  }
}