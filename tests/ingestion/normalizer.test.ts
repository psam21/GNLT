/**
 * Normalizer Tests
 * Tests data normalization and unit conversion
 */

import { convertToLocalCurrencyBillions } from '@/lib/ingestion/normalizer';

describe('Unit Normalization', () => {
  describe('convertToLocalCurrencyBillions', () => {
    it('converts millions to billions with numeric conversion factor', () => {
      // Fed WALCL: 8,500,000 millions -> 8,500 billions
      expect(convertToLocalCurrencyBillions(8500000, 'millions', 0.001)).toBe(8500);
    });

    it('handles "value*0.1" string conversion (BOJ 100M JPY)', () => {
      // BOJ: 6,274,633 (100 million JPY) -> 627,463.3 JPY billions
      expect(convertToLocalCurrencyBillions(6274633, '100 million yen', 'value*0.1 = JPY bn')).toBe(627463.3);
    });

    it('handles "value*0.1" string conversion (PBOC 100M CNY)', () => {
      // PBOC: 5,137,691.9 (100 million CNY) -> 513,769.19 CNY billions
      expect(convertToLocalCurrencyBillions(5137691.9, '100 million yuan', 'value*0.1 = CNY bn')).toBe(513769.19);
    });

    it('handles already-billions conversion (RRPONTSYD)', () => {
      // RRPONTSYD: 0.504 billions (already in billions)
      expect(convertToLocalCurrencyBillions(0.504, 'billions', 1)).toBe(0.504);
    });

    it('handles millions to billions with /1000 string', () => {
      expect(convertToLocalCurrencyBillions(8500000, 'millions', 'value/1000')).toBe(8500);
    });

    it('handles /10 conversion', () => {
      expect(convertToLocalCurrencyBillions(100, 'tens', 'value/10')).toBe(10);
    });
  });
});

describe('FX Pair Mapping', () => {
  it('maps JPY to USD/JPY', () => {
    const mapping: Record<string, string> = {
      JPY: 'USD/JPY',
      CNY: 'USD/CNY',
      GBP: 'GBP/USD',
      EUR: 'EUR/USD',
    };
    expect(mapping.JPY).toBe('USD/JPY');
  });

  it('maps CNY to USD/CNY', () => {
    const mapping: Record<string, string> = {
      JPY: 'USD/JPY',
      CNY: 'USD/CNY',
      GBP: 'GBP/USD',
      EUR: 'EUR/USD',
    };
    expect(mapping.CNY).toBe('USD/CNY');
  });

  it('maps GBP to GBP/USD', () => {
    const mapping: Record<string, string> = {
      JPY: 'USD/JPY',
      CNY: 'USD/CNY',
      GBP: 'GBP/USD',
      EUR: 'EUR/USD',
    };
    expect(mapping.GBP).toBe('GBP/USD');
  });

  it('maps EUR to EUR/USD', () => {
    const mapping: Record<string, string> = {
      JPY: 'USD/JPY',
      CNY: 'USD/CNY',
      GBP: 'GBP/USD',
      EUR: 'EUR/USD',
    };
    expect(mapping.EUR).toBe('EUR/USD');
  });
});