'use client';

import React from 'react';

interface FxPanelProps {
  rates: Array<{
    pair: string;
    quoteConvention: string;
    rate: number | null;
    observationDate: string | null;
    change?: number;
    changePercent?: number;
  }>;
  className?: string;
}

export function FxPanel({ rates, className = '' }: FxPanelProps) {
  const formatRate = (pair: string, rate: number | null) => {
    if (rate === null) return 'N/A';
    if (pair === 'USD/JPY' || pair === 'USD/CNY') {
      return rate.toFixed(2);
    }
    return rate.toFixed(4);
  };

  const getChangeColor = (change?: number) => {
    if (change === undefined || change === null) return 'text-slate-500';
    return change > 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400';
  };

  return (
    <div className={className}>
      <div className="mb-4 p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-200 dark:border-blue-800">
        <h4 className="font-medium text-blue-900 dark:text-blue-100 mb-2">USD Denominator Effect</h4>
        <p className="text-sm text-blue-800 dark:text-blue-200">
          Foreign central bank assets are converted to USD using historical exchange rates. 
          A stronger USD (higher USD/JPY, USD/CNY; lower GBP/USD, EUR/USD) reduces the USD value 
          of foreign assets. A weaker USD increases it. This translation effect is separate from 
          actual balance sheet changes in local currency.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {rates.map((fx) => (
          <div
            key={fx.pair}
            className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-4"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="font-medium text-slate-900 dark:text-white">{fx.pair}</span>
              {fx.observationDate && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {new Date(fx.observationDate).toLocaleDateString()}
                </span>
              )}
            </div>
            <div className="text-2xl font-bold text-slate-900 dark:text-white font-mono">
              {formatRate(fx.pair, fx.rate)}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{fx.quoteConvention}</p>
            {(fx.change !== undefined || fx.changePercent !== undefined) && (
              <div className="mt-2 flex items-center gap-2">
                <span className={`text-sm font-medium ${getChangeColor(fx.change)}`}>
                  {fx.change !== undefined && fx.change !== null 
                    ? `${fx.change > 0 ? '+' : ''}${fx.change.toFixed(fx.pair.includes('JPY') || fx.pair.includes('CNY') ? 2 : 4)}`
                    : 'N/A'}
                </span>
                {fx.changePercent !== undefined && fx.changePercent !== null && (
                  <span className={`text-sm font-medium ${getChangeColor(fx.changePercent)}`}>
                    ({fx.changePercent > 0 ? '+' : ''}{fx.changePercent.toFixed(2)}%)
                  </span>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="mt-6">
        <h4 className="font-medium text-slate-900 dark:text-white mb-3">Conversion Convention</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-700">
                <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Pair</th>
                <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Quote Convention</th>
                <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">USD = Local × Rate</th>
              </tr>
            </thead>
            <tbody>
              {rates.map((fx) => (
                <tr key={fx.pair} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2 px-3 font-mono text-slate-900 dark:text-white">{fx.pair}</td>
                  <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{fx.quoteConvention}</td>
                  <td className="py-2 px-3">
                    {fx.quoteConvention.includes('per 1 USD') ? (
                      <span className="text-red-600 dark:text-red-400">No (divide)</span>
                    ) : (
                      <span className="text-green-600 dark:text-green-400">Yes (multiply)</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}