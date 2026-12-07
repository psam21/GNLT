'use client';

import React from 'react';

interface MetricCardProps {
  title: string;
  value: string | number;
  change?: string | number;
  changePercent?: string | number;
  unit?: string;
  freshness?: 'fresh' | 'stale' | 'mixed';
  observationDate?: string;
  className?: string;
}

export function MetricCard({
  title,
  value,
  change,
  changePercent,
  unit,
  freshness = 'fresh',
  observationDate,
  className = '',
}: MetricCardProps) {
  const freshnessColors = {
    fresh: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
    stale: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
    mixed: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200',
  };

  const freshnessLabels = {
    fresh: 'Fresh',
    stale: 'Stale',
    mixed: 'Mixed',
  };

  const changeValue = typeof change === 'string' ? parseFloat(change) : change;
  const changePercentValue = typeof changePercent === 'string' ? parseFloat(changePercent) : changePercent;
  
  const isPositive = changeValue !== undefined && changeValue > 0;
  const isNegative = changeValue !== undefined && changeValue < 0;

  return (
    <div className={`bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6 ${className}`}>
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">{title}</p>
          <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            {value}
            {unit && <span className="text-lg font-normal text-slate-500 dark:text-slate-400 ml-1">{unit}</span>}
          </p>
          {(change !== undefined || changePercent !== undefined) && (
            <div className="mt-2 flex items-center gap-2">
              <span className={`text-sm font-medium ${isPositive ? 'text-green-600 dark:text-green-400' : isNegative ? 'text-red-600 dark:text-red-400' : 'text-slate-500'}`}>
                {isPositive ? '+' : ''}{changeValue?.toLocaleString(undefined, { maximumFractionDigits: 2 })}
              </span>
              {changePercent !== undefined && (
                <span className={`text-sm font-medium ${isPositive ? 'text-green-600 dark:text-green-400' : isNegative ? 'text-red-600 dark:text-red-400' : 'text-slate-500'}`}>
                  ({isPositive ? '+' : ''}{changePercentValue?.toFixed(2)}%)
                </span>
              )}
            </div>
          )}
          {observationDate && (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              As of {new Date(observationDate).toLocaleDateString()}
            </p>
          )}
        </div>
        <span className={`px-2 py-1 text-xs font-medium rounded-full ${freshnessColors[freshness]}`}>
          {freshnessLabels[freshness]}
        </span>
      </div>
    </div>
  );
}