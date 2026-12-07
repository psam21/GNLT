'use client';

import React from 'react';

interface HistoricalContextProps {
  peakValueTrillions: number | null;
  peakDate: string | null;
  latestValueTrillions: number | null;
  latestDate: string | null;
  gapFromPeakTrillions: number | null;
  gapFromPeakPct: number | null;
  referencePeakTrillions: number;
  referenceCurrentTrillions: number;
  className?: string;
}

export function HistoricalContext({
  peakValueTrillions,
  peakDate,
  latestValueTrillions,
  latestDate,
  gapFromPeakTrillions,
  gapFromPeakPct,
  referencePeakTrillions = 30,
  referenceCurrentTrillions = 25,
  className = '',
}: HistoricalContextProps) {
  return (
    <div className={className}>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Calculated Peak</p>
          <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            {peakValueTrillions !== null ? `$${peakValueTrillions.toFixed(2)}T` : 'N/A'}
          </p>
          {peakDate && (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {new Date(peakDate).toLocaleDateString()}
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Latest Value</p>
          <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            {latestValueTrillions !== null ? `$${latestValueTrillions.toFixed(2)}T` : 'N/A'}
          </p>
          {latestDate && (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {new Date(latestDate).toLocaleDateString()}
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Gap from Peak</p>
          <p className="mt-2 text-3xl font-bold text-red-600 dark:text-red-400">
            {gapFromPeakTrillions !== null ? `$${gapFromPeakTrillions.toFixed(2)}T` : 'N/A'}
          </p>
          {gapFromPeakPct !== null && (
            <p className="mt-1 text-sm text-red-600 dark:text-red-400">
              ({gapFromPeakPct.toFixed(1)}% below peak)
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Reference Levels</p>
          <div className="mt-2 space-y-1 text-sm">
            <p className="text-slate-900 dark:text-white">
              <span className="font-medium">Thesis Peak:</span> ~${referencePeakTrillions}T (2021–2022)
            </p>
            <p className="text-slate-900 dark:text-white">
              <span className="font-medium">Thesis Current:</span> ~${referenceCurrentTrillions}T
            </p>
          </div>
        </div>
      </div>

      <div className="bg-slate-50 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 p-4">
        <h4 className="font-medium text-slate-900 dark:text-white mb-2">Methodology Note</h4>
        <p className="text-sm text-slate-700 dark:text-slate-300">
          The calculated peak and gap are derived from the application's own sourced dataset using the 
          central-bank-balance-sheet formula. The reference levels of ${referencePeakTrillions}T and 
          ${referenceCurrentTrillions}T are contextual reference points from the supplied thesis, 
          not calculated values. If the calculated series differs from these approximate reference levels, 
          the calculated values are displayed and methodology differences are documented.
        </p>
      </div>
    </div>
  );
}