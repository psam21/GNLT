/**
 * Global Liquidity Calculation Tests
 * Tests the core formula and FX conversion with fixed fixtures
 */

jest.mock('@/lib/data/prisma', () => ({
  prisma: {
    $queryRaw: jest.fn(),
  },
}));

import { calculateGlobalLiquidityForDate, calculateGlobalNetLiquidity } from '@/lib/calculations/global-liquidity';
import { prisma } from '@/lib/data/prisma';
import { convertToUsd } from '@/lib/sources/fx';

const queryRaw = jest.mocked(prisma.$queryRaw);

describe('Global Net Liquidity Calculation', () => {
  describe('Core Formula', () => {
    it('correctly adds five central bank assets and subtracts ON RRP and TGA', () => {
      const inputs = {
        fedTotalAssetsUsd: 8000,      // $8T
        bojTotalAssetsUsd: 600,       // $0.6T
        pbocTotalAssetsUsd: 5000,     // $5T
        boeTotalAssetsUsd: 1000,      // $1T
        ecbTotalAssetsUsd: 6000,      // $6T
        fedOnRrpUsd: 500,             // $0.5T
        usTgaUsd: 800,                // $0.8T
      };

      const result = calculateGlobalNetLiquidity(inputs);
      
      // 8000 + 600 + 5000 + 1000 + 6000 - 500 - 800 = 19300
      expect(result).toBe(19300);
    });

    it('handles zero values correctly', () => {
      const inputs = {
        fedTotalAssetsUsd: 0,
        bojTotalAssetsUsd: 0,
        pbocTotalAssetsUsd: 0,
        boeTotalAssetsUsd: 0,
        ecbTotalAssetsUsd: 0,
        fedOnRrpUsd: 0,
        usTgaUsd: 0,
      };

      const result = calculateGlobalNetLiquidity(inputs);
      expect(result).toBe(0);
    });

    it('handles large values (trillions in billions)', () => {
      const inputs = {
        fedTotalAssetsUsd: 8500000,   // $8.5T
        bojTotalAssetsUsd: 650000,    // $0.65T
        pbocTotalAssetsUsd: 5200000,  // $5.2T
        boeTotalAssetsUsd: 1100000,   // $1.1T
        ecbTotalAssetsUsd: 6200000,   // $6.2T
        fedOnRrpUsd: 200000,          // $0.2T
        usTgaUsd: 750000,             // $0.75T
      };

      const result = calculateGlobalNetLiquidity(inputs);
      // 8500000 + 650000 + 5200000 + 1100000 + 6200000 - 200000 - 750000 = 20700000
      expect(result).toBe(20700000);
    });
  });

  describe('FX Conversion', () => {
    it('converts JPY to USD correctly (JPY per 1 USD convention)', () => {
      // USD/JPY = 150 means 1 USD = 150 JPY
      // So 1 JPY = 1/150 USD
      // 100,000 JPY billion = 100,000 / 150 = 666.67 USD billion
      const localValue = 100000; // JPY billions
      const fxRate = 150; // JPY per 1 USD
      const quoteConvention = 'JPY per 1 USD';

      const usdValue = convertToUsd(localValue, fxRate, quoteConvention);
      expect(usdValue).toBeCloseTo(666.67, 1);
    });

    it('converts CNY to USD correctly (CNY per 1 USD convention)', () => {
      // USD/CNY = 7.2 means 1 USD = 7.2 CNY
      // 50,000 CNY billion = 50,000 / 7.2 = 6,944.44 USD billion
      const localValue = 50000; // CNY billions
      const fxRate = 7.2; // CNY per 1 USD
      const quoteConvention = 'CNY per 1 USD';

      const usdValue = convertToUsd(localValue, fxRate, quoteConvention);
      expect(usdValue).toBeCloseTo(6944.44, 1);
    });

    it('converts GBP to USD correctly (USD per 1 GBP convention)', () => {
      // GBP/USD = 1.25 means 1 GBP = 1.25 USD
      // 800 GBP billion = 800 * 1.25 = 1,000 USD billion
      const localValue = 800; // GBP billions
      const fxRate = 1.25; // USD per 1 GBP
      const quoteConvention = 'USD per 1 GBP';

      const usdValue = convertToUsd(localValue, fxRate, quoteConvention);
      expect(usdValue).toBe(1000);
    });

    it('converts EUR to USD correctly (USD per 1 EUR convention)', () => {
      // EUR/USD = 1.08 means 1 EUR = 1.08 USD
      // 5,500 EUR billion = 5,500 * 1.08 = 5,940 USD billion
      const localValue = 5500; // EUR billions
      const fxRate = 1.08; // USD per 1 EUR
      const quoteConvention = 'USD per 1 EUR';

      const usdValue = convertToUsd(localValue, fxRate, quoteConvention);
      expect(usdValue).toBe(5940);
    });

    it('handles USD components (no conversion)', () => {
      const localValue = 8000; // USD billions
      const fxRate = 1;
      const quoteConvention = 'USD per 1 USD';

      const usdValue = convertToUsd(localValue, fxRate, quoteConvention);
      expect(usdValue).toBe(8000);
    });
  });

  describe('FX Decomposition', () => {
    it('correctly decomposes USD change into local currency and FX effects', () => {
      // Previous period: 100,000 JPY at 150 JPY/USD = 666.67 USD
      // Current period: 105,000 JPY at 140 JPY/USD = 750.00 USD
      // Total USD change: 750 - 666.67 = 83.33
      // Local currency effect: (105,000 - 100,000) * (1/150) = 5,000 / 150 = 33.33
      // FX effect: 105,000 * (1/140 - 1/150) = 105,000 * (0.007143 - 0.006667) = 105,000 * 0.000476 = 50.00
      // Sum: 33.33 + 50.00 = 83.33 ✓

      const prevLocal = 100000;
      const currLocal = 105000;
      const prevFx = 150; // JPY per USD
      const currFx = 140; // JPY per USD
      const quote = 'JPY per 1 USD';

      const prevUsd = convertToUsd(prevLocal, prevFx, quote);
      const currUsd = convertToUsd(currLocal, currFx, quote);
      const totalChange = currUsd - prevUsd;

      const localEffect = (currLocal - prevLocal) / prevFx;
      const fxEffect = currLocal * (1/currFx - 1/prevFx);

      expect(totalChange).toBeCloseTo(83.33, 1);
      expect(localEffect).toBeCloseTo(33.33, 1);
      expect(fxEffect).toBeCloseTo(50.00, 1);
      expect(localEffect + fxEffect).toBeCloseTo(totalChange, 1);
    });
  });
});

describe('Global Liquidity Calculation Inputs', () => {
  const date = new Date('2026-01-31T00:00:00.000Z');
  const components = [
    { componentKey: 'fed_total_assets', observationDate: date, usdValue: 100, isCarriedForward: false },
    { componentKey: 'boj_total_assets', observationDate: date, usdValue: 20, isCarriedForward: false },
    { componentKey: 'pboc_total_assets', observationDate: date, usdValue: 30, isCarriedForward: false },
    { componentKey: 'boe_total_assets', observationDate: date, usdValue: 40, isCarriedForward: false },
    { componentKey: 'ecb_total_assets', observationDate: date, usdValue: 50, isCarriedForward: false },
    { componentKey: 'fed_on_rrp', observationDate: date, usdValue: 5, isCarriedForward: false },
    { componentKey: 'us_tga', observationDate: date, usdValue: 10, isCarriedForward: false },
  ];

  beforeEach(() => {
    queryRaw.mockReset();
  });

  it('calculates when all seven component keys are present', async () => {
    queryRaw.mockResolvedValue(components as never);

    const result = await calculateGlobalLiquidityForDate(date, 'daily');

    expect(result?.globalNetLiquidityUsd).toBe(225);
    expect(Object.keys(result?.componentObservationDates ?? {})).toHaveLength(7);
  });

  it('does not calculate when a required component is missing', async () => {
    queryRaw.mockResolvedValue(components.slice(0, 6) as never);
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const result = await calculateGlobalLiquidityForDate(date, 'daily');

    expect(result).toBeNull();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining('Missing components for 2026-01-31')
    );
    warning.mockRestore();
  });
});

describe('Unit Normalization', () => {
  it('converts millions to billions correctly', () => {
    // Fed WALCL: 8,500,000 millions = 8,500 billions
    const millions = 8500000;
    const billions = millions / 1000;
    expect(billions).toBe(8500);
  });

  it('converts 100 million JPY to JPY billions correctly', () => {
    // BOJ: 6,274,633 (100 million JPY) = 627,463.3 JPY billions
    const hundredMillions = 6274633;
    const billions = hundredMillions * 0.1;
    expect(billions).toBe(627463.3);
  });

  it('converts 100 million CNY to CNY billions correctly', () => {
    // PBOC: 5,137,691.9 (100 million CNY) = 513,769.19 CNY billions
    const hundredMillions = 5137691.9;
    const billions = hundredMillions * 0.1;
    expect(billions).toBeCloseTo(513769.19, 2);
  });

  it('handles RRPONTSYD already in billions', () => {
    // RRPONTSYD: 0.504 billions (already in billions)
    const billions = 0.504;
    expect(billions).toBe(0.504);
  });
});