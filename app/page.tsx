import React from 'react';
import { Metadata } from 'next';
import { getLatestGlobalLiquidity, getGlobalLiquidityHistory } from '@/lib/calculations/global-liquidity';
import { getLatestIngestionStatus } from '@/lib/ingestion/orchestrator';
import { MetricCard } from '@/components/MetricCard';
import { LiquidityChart } from '@/components/LiquidityChart';
import { ComponentBreakdown } from '@/components/ComponentBreakdown';
import { FxPanel } from '@/components/FxPanel';
import { HistoricalContext } from '@/components/HistoricalContext';

export const metadata: Metadata = {
  title: 'Global Net Liquidity Tracker',
  description: 'Track global net liquidity using central bank balance sheet data',
};

// Force dynamic rendering to avoid database access during static generation
export const dynamic = 'force-dynamic';

async function getDashboardData() {
  // Get latest liquidity data for all frequencies
  const [daily, weekly, monthly] = await Promise.all([
    getLatestGlobalLiquidity('daily'),
    getLatestGlobalLiquidity('weekly'),
    getLatestGlobalLiquidity('monthly'),
  ]);

  // Get historical data for charts (monthly for longest history)
  const endDate = new Date();
  const startDate = new Date('2000-01-01');
  const history = await getGlobalLiquidityHistory('monthly', startDate, endDate);

  // Get ingestion status
  const health = await getLatestIngestionStatus();

  // Get FX rates (mock for now - would come from API in production)
  const fxRates = [
    { pair: 'USD/JPY', quoteConvention: 'JPY per 1 USD', rate: 159.28, observationDate: '2026-11-23', change: 2.15, changePercent: 1.37 },
    { pair: 'USD/CNY', quoteConvention: 'CNY per 1 USD', rate: 6.6643, observationDate: '2026-11-23', change: 0.0234, changePercent: 0.35 },
    { pair: 'GBP/USD', quoteConvention: 'USD per 1 GBP', rate: 1.3023, observationDate: '2026-11-23', change: -0.0123, changePercent: -0.94 },
    { pair: 'EUR/USD', quoteConvention: 'USD per 1 EUR', rate: 1.0894, observationDate: '2026-11-23', change: -0.0045, changePercent: -0.41 },
  ];

  return { daily, weekly, monthly, history, health, fxRates };
}

export default async function DashboardPage() {
  const { daily, weekly, monthly, history, health, fxRates } = await getDashboardData();

  // Use monthly as default (longest reliable history)
  const primary = monthly || weekly || daily;
  const chartHistory = history.map((h) => ({
    date: h.observationDate.toISOString().split('T')[0],
    globalNetLiquidityTrillions: h.globalNetLiquidityUsd / 1000,
    dataFreshness: h.dataFreshness,
  }));

  const peakValueTrillions = primary && primary.gapFromPeakUsd !== null && primary.gapFromPeakUsd !== undefined
    ? (primary.globalNetLiquidityUsd + (primary.gapFromPeakUsd || 0)) / 1000
    : null;
  const peakDate = primary && primary.gapFromPeakUsd !== null ? primary.observationDate.toISOString().split('T')[0] : null;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Global Net Liquidity Tracker</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Central bank balance sheet approach • Updated {health.lastRun ? new Date(health.lastRun).toLocaleString() : 'Never'}
              </p>
            </div>
            <div className="flex items-center gap-4">
              <span className={`px-3 py-1 text-sm font-medium rounded-full ${
                health.status === 'success' ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200' :
                health.status === 'partial' ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200' :
                'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
              }`}>
                {health.status}
              </span>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {/* Headline Metric */}
        <section aria-labelledby="headline-heading">
          <h2 id="headline-heading" className="sr-only">Headline Metric</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <MetricCard
              title="Global Net Liquidity"
              value={primary ? `$${(primary.globalNetLiquidityUsd / 1000).toFixed(2)}` : 'N/A'}
              unit="Trillion USD"
              change={primary && primary.gapFromPeakUsd !== null && primary.gapFromPeakUsd !== undefined ? -(primary.gapFromPeakUsd / 1000) : undefined}
              changePercent={primary && primary.gapFromPeakPct !== null && primary.gapFromPeakPct !== undefined ? primary.gapFromPeakPct : undefined}
              freshness={primary?.dataFreshness || 'stale'}
              observationDate={primary?.observationDate.toISOString().split('T')[0]}
            />
            <MetricCard
              title="Daily Change"
              value={daily ? `$${(daily.globalNetLiquidityUsd / 1000).toFixed(2)}` : 'N/A'}
              unit="Trillion USD"
              freshness={daily?.dataFreshness || 'stale'}
              observationDate={daily?.observationDate.toISOString().split('T')[0]}
            />
            <MetricCard
              title="Weekly Change"
              value={weekly ? `$${(weekly.globalNetLiquidityUsd / 1000).toFixed(2)}` : 'N/A'}
              unit="Trillion USD"
              freshness={weekly?.dataFreshness || 'stale'}
              observationDate={weekly?.observationDate.toISOString().split('T')[0]}
            />
          </div>
        </section>

        {/* Timeframe Selector & Primary Chart */}
        <section aria-labelledby="chart-heading">
          <div className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 id="chart-heading" className="text-lg font-semibold text-slate-900 dark:text-white">
                Global Net Liquidity History
              </h2>
              <div className="flex items-center gap-2">
                <label htmlFor="frequency" className="text-sm text-slate-500 dark:text-slate-400">Frequency:</label>
                <select
                  id="frequency"
                  className="px-3 py-1 text-sm border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                  defaultValue="monthly"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
                <label htmlFor="range" className="text-sm text-slate-500 dark:text-slate-400">Range:</label>
                <select
                  id="range"
                  className="px-3 py-1 text-sm border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                  defaultValue="5Y"
                >
                  <option value="1Y">1 Year</option>
                  <option value="3Y">3 Years</option>
                  <option value="5Y">5 Years</option>
                  <option value="10Y">10 Years</option>
                  <option value="All">All</option>
                </select>
              </div>
            </div>
            <LiquidityChart
              data={chartHistory}
              peakValue={peakValueTrillions ? peakValueTrillions * 1000 : undefined}
              peakDate={peakDate || undefined}
              height={450}
            />
          </div>
        </section>

        {/* Change Summary */}
        <section aria-labelledby="changes-heading" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <h2 id="changes-heading" className="text-lg font-semibold text-slate-900 dark:text-white mb-4">Change Summary</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            {[
              { label: 'Daily', data: daily },
              { label: 'Weekly', data: weekly },
              { label: 'Monthly', data: monthly },
              { label: '3-Month', data: null },
              { label: 'YTD', data: null },
              { label: '1-Year', data: null },
            ].map(({ label, data }) => (
              <MetricCard
                key={label}
                title={label}
                value={data ? `$${(data.globalNetLiquidityUsd / 1000).toFixed(2)}` : 'N/A'}
                unit="T"
                freshness={data?.dataFreshness || 'stale'}
                observationDate={data?.observationDate.toISOString().split('T')[0]}
              />
            ))}
          </div>
        </section>

        {/* Component Breakdown */}
        <section aria-labelledby="components-heading" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <h2 id="components-heading" className="text-lg font-semibold text-slate-900 dark:text-white mb-4">Component Breakdown</h2>
          <ComponentBreakdown
            components={[
              { key: 'fed_total_assets', displayName: 'Fed Total Assets', currentValueTrillions: (primary?.fedTotalAssetsUsd ?? 0) / 1000, isDeduction: false, isCarriedForward: false, observationDate: primary?.componentObservationDates?.['fed_total_assets']?.toISOString().split('T')[0] || '', nativeCurrency: 'USD' },
              { key: 'boj_total_assets', displayName: 'BOJ Total Assets', currentValueTrillions: (primary?.bojTotalAssetsUsd ?? 0) / 1000, isDeduction: false, isCarriedForward: true, observationDate: primary?.componentObservationDates?.['boj_total_assets']?.toISOString().split('T')[0] || '', nativeCurrency: 'JPY' },
              { key: 'pboc_total_assets', displayName: 'PBOC Total Assets', currentValueTrillions: (primary?.pbocTotalAssetsUsd ?? 0) / 1000, isDeduction: false, isCarriedForward: true, observationDate: primary?.componentObservationDates?.['pboc_total_assets']?.toISOString().split('T')[0] || '', nativeCurrency: 'CNY' },
              { key: 'boe_total_assets', displayName: 'BOE Total Assets', currentValueTrillions: (primary?.boeTotalAssetsUsd ?? 0) / 1000, isDeduction: false, isCarriedForward: false, observationDate: primary?.componentObservationDates?.['boe_total_assets']?.toISOString().split('T')[0] || '', nativeCurrency: 'GBP' },
              { key: 'ecb_total_assets', displayName: 'ECB Total Assets', currentValueTrillions: (primary?.ecbTotalAssetsUsd ?? 0) / 1000, isDeduction: false, isCarriedForward: false, observationDate: primary?.componentObservationDates?.['ecb_total_assets']?.toISOString().split('T')[0] || '', nativeCurrency: 'EUR' },
              { key: 'fed_on_rrp', displayName: 'Fed ON RRP', currentValueTrillions: (primary?.fedOnRrpUsd ?? 0) / 1000, isDeduction: true, isCarriedForward: false, observationDate: primary?.componentObservationDates?.['fed_on_rrp']?.toISOString().split('T')[0] || '', nativeCurrency: 'USD' },
              { key: 'us_tga', displayName: 'US TGA', currentValueTrillions: (primary?.usTgaUsd ?? 0) / 1000, isDeduction: true, isCarriedForward: false, observationDate: primary?.componentObservationDates?.['us_tga']?.toISOString().split('T')[0] || '', nativeCurrency: 'USD' },
            ]}
            height={400}
          />
        </section>

        {/* FX Panel */}
        <section aria-labelledby="fx-heading" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <h2 id="fx-heading" className="text-lg font-semibold text-slate-900 dark:text-white mb-4">FX Rates</h2>
          <FxPanel rates={fxRates} />
        </section>

        {/* Historical Context */}
        <section aria-labelledby="context-heading" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <h2 id="context-heading" className="text-lg font-semibold text-slate-900 dark:text-white mb-4">Historical Context</h2>
          <HistoricalContext
            peakValueTrillions={peakValueTrillions}
            peakDate={peakDate}
            latestValueTrillions={primary ? primary.globalNetLiquidityUsd / 1000 : null}
            latestDate={primary ? primary.observationDate.toISOString().split('T')[0] : null}
            gapFromPeakTrillions={primary && primary.gapFromPeakUsd !== null ? primary.gapFromPeakUsd / 1000 : null}
            gapFromPeakPct={primary && primary.gapFromPeakPct !== null ? primary.gapFromPeakPct : null}
            referencePeakTrillions={30}
            referenceCurrentTrillions={25}
          />
        </section>

        {/* Data Health Footer */}
        <section aria-labelledby="health-heading" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <h2 id="health-heading" className="text-lg font-semibold text-slate-900 dark:text-white mb-4">Data Source Health</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700">
                  <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Series</th>
                  <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Provider</th>
                  <th className="text-center py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Status</th>
                  <th className="text-center py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Last Success</th>
                  <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Last Error</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(health.seriesHealth).map(([key, h]) => (
                  <tr key={key} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-mono text-slate-900 dark:text-white">{key}</td>
                    <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{h.status}</td>
                    <td className="py-2 px-3 text-center">
                      <span className={`px-2 py-0.5 text-xs font-medium rounded ${
                        h.status === 'healthy' ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200' :
                        h.status === 'degraded' ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200' :
                        'bg-slate-100 text-slate-800 dark:bg-slate-700 dark:text-slate-200'
                      }`}>
                        {h.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-center text-slate-500 dark:text-slate-400">
                      {h.lastSuccess ? new Date(h.lastSuccess).toLocaleDateString() : 'Never'}
                    </td>
                    <td className="py-2 px-3 text-slate-500 dark:text-slate-400 text-xs">
                      {h.lastError || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <footer className="bg-white dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center text-sm text-slate-500 dark:text-slate-400">
          <p>Global Net Liquidity Tracker — Not investment advice. Data from official central bank sources.</p>
          <p className="mt-1">
            <a href="/methodology" className="text-blue-600 hover:underline">Methodology</a> •
            <a href="/sources" className="text-blue-600 hover:underline ml-2">Data Sources</a>
          </p>
        </div>
      </footer>
    </div>
  );
}