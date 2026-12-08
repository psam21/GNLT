import { NormalizedComponent, Prisma } from '@prisma/client';

jest.mock('@/lib/data/prisma', () => ({
  prisma: {
    $transaction: jest.fn((operations: Promise<unknown>[]) => Promise.all(operations)),
    normalizedComponent: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

import { prisma } from '@/lib/data/prisma';
import { carryForwardLowerFrequencyData } from '@/lib/ingestion/normalizer';

const findMany = jest.mocked(prisma.normalizedComponent.findMany);
const findFirst = jest.mocked(prisma.normalizedComponent.findFirst);
const createMany = jest.mocked(prisma.normalizedComponent.createMany);
const updateMany = jest.mocked(prisma.normalizedComponent.updateMany);

function component(
  id: string,
  observationDate: string,
  overrides: Partial<NormalizedComponent> = {}
): NormalizedComponent {
  const date = new Date(`${observationDate}T00:00:00.000Z`);
  return {
    id,
    componentKey: 'boj_total_assets',
    observationDate: date,
    publicationDate: null,
    localCurrencyValue: new Prisma.Decimal(100),
    localCurrency: 'JPY',
    usdValue: new Prisma.Decimal(10),
    fxRate: new Prisma.Decimal(150),
    fxPair: 'USD/JPY',
    fxObservationDate: date,
    isEstimated: false,
    isCarriedForward: false,
    rawObservationId: `raw-${id}`,
    createdAt: date,
    updatedAt: date,
    ...overrides,
  };
}

describe('Incremental carry-forward', () => {
  function setupObservations(carriedValueIsStale = true) {
    findMany.mockReset();
    findFirst.mockReset();
    createMany.mockReset().mockResolvedValue({ count: 1 });
    updateMany.mockReset().mockResolvedValue({ count: 1 });
    const previous = component('previous', '2024-01-02');
    const source = component('source', '2024-01-04', {
      localCurrencyValue: new Prisma.Decimal(200),
      usdValue: new Prisma.Decimal(20),
    });
    const carried = component('carried', '2024-01-05', {
      isEstimated: true,
      isCarriedForward: true,
      fxObservationDate: source.observationDate,
      rawObservationId: source.rawObservationId,
      localCurrencyValue: new Prisma.Decimal(carriedValueIsStale ? 100 : 200),
      usdValue: new Prisma.Decimal(carriedValueIsStale ? 10 : 20),
    });
    const activeKeys = [
      'fed_total_assets',
      'boj_total_assets',
      'pboc_total_assets',
      'boe_total_assets',
      'ecb_total_assets',
      'us_tga',
    ];

    for (const key of activeKeys) {
      if (key === 'boj_total_assets') {
        findMany.mockResolvedValueOnce([source]).mockResolvedValueOnce([source, carried]);
        findFirst.mockResolvedValueOnce(previous);
      } else {
        findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
        findFirst.mockResolvedValueOnce(null);
      }
    }
  }

  beforeEach(() => setupObservations());

  it('uses the prior observation and refreshes stale carried-forward rows within the requested range', async () => {
    const result = await carryForwardLowerFrequencyData(
      'daily',
      new Date('2024-01-03T00:00:00.000Z'),
      new Date('2024-01-05T00:00:00.000Z')
    );

    expect(result).toEqual({ normalized: 1, errors: [] });
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([expect.objectContaining({
        componentKey: 'boj_total_assets',
        observationDate: new Date('2024-01-03T00:00:00.000Z'),
        usdValue: new Prisma.Decimal(10),
        isCarriedForward: true,
      })]),
      skipDuplicates: true,
    }));
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ['carried'] } },
      data: expect.objectContaining({ isCarriedForward: true }),
    }));
    expect(Number(updateMany.mock.calls[0]?.[0].data?.usdValue)).toBe(20);
  });

  it('does not rewrite carried-forward rows whose source values have not changed', async () => {
    setupObservations(false);

    const result = await carryForwardLowerFrequencyData(
      'daily',
      new Date('2024-01-03T00:00:00.000Z'),
      new Date('2024-01-05T00:00:00.000Z')
    );

    expect(result).toEqual({ normalized: 1, errors: [] });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
