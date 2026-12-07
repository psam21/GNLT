import React from 'react';
import { Metadata } from 'next';
import { SERIES_REGISTRY, FX_REGISTRY, COMPONENT_KEYS, DEDUCTION_KEYS } from '@/lib/config/series-registry';

export const metadata: Metadata = {
  title: 'Methodology - Global Net Liquidity Tracker',
  description: 'Calculation methodology, formula, and data sources for the Global Net Liquidity Tracker',
};

export default function MethodologyPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Methodology</h1>
          <p className="mt-2 text-slate-600 dark:text-slate-400">
            How global net liquidity is calculated, sourced, and aggregated
          </p>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
        {/* Formula Section */}
        <section id="formula" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-8">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-white mb-6">Core Formula</h2>
          
          <div className="bg-slate-50 dark:bg-slate-900 rounded-lg p-6 font-mono text-lg overflow-x-auto mb-8">
            <pre className="text-slate-900 dark:text-white">
{`Global Net Liquidity (USD) = 
  Fed Total Assets
+ BOJ Total Assets (converted to USD)
+ PBOC Total Assets (converted to USD)
+ BOE Total Assets (converted to USD)
+ ECB Total Assets (converted to USD)
− Fed ON RRP
− US Treasury General Account (TGA)`}
            </pre>
          </div>

          <p className="text-slate-700 dark:text-slate-300 mb-6">
            All five central bank balance sheets are converted to USD before aggregation using historical 
            exchange rates. The two US liquidity deductions (ON RRP and TGA) are already in USD.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-white mb-3">Components (Added)</h3>
              <ul className="space-y-2 text-slate-700 dark:text-slate-300">
                {COMPONENT_KEYS.map((key) => {
                  const meta = SERIES_REGISTRY.find((s) => s.key === key);
                  return (
                    <li key={key} className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-green-500"></span>
                      <span className="font-medium">{meta?.displayName || key}</span>
                      <span className="text-slate-500 dark:text-slate-400 ml-2">({meta?.nativeCurrency} {meta?.nativeUnit})</span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-white mb-3">Deductions (Subtracted)</h3>
              <ul className="space-y-2 text-slate-700 dark:text-slate-300">
                {DEDUCTION_KEYS.map((key) => {
                  const meta = SERIES_REGISTRY.find((s) => s.key === key);
                  return (
                    <li key={key} className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-red-500"></span>
                      <span className="font-medium">{meta?.displayName || key}</span>
                      <span className="text-slate-500 dark:text-slate-400 ml-2">({meta?.nativeCurrency} {meta?.nativeUnit})</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </section>

        {/* FX Conversion Section */}
        <section id="fx-conversion" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-8">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-white mb-6">Currency Conversion</h2>
          
          <p className="text-slate-700 dark:text-slate-300 mb-6">
            Foreign currency assets are converted to USD using historical exchange rates. The conversion 
            direction is critical and documented for each pair:
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700">
                  <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Pair</th>
                  <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Quote Convention</th>
                  <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">USD = Local × Rate?</th>
                  <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Formula</th>
                </tr>
              </thead>
              <tbody>
                {FX_REGISTRY.map((fx) => (
                  <tr key={fx.pair} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-mono text-slate-900 dark:text-white">{fx.pair}</td>
                    <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{fx.quote}</td>
                    <td className="py-2 px-3 text-center">
                      {fx.quote.includes('per 1 USD') ? (
                        <span className="text-red-600 dark:text-red-400">No (divide)</span>
                      ) : (
                        <span className="text-green-600 dark:text-green-400">Yes (multiply)</span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono text-sm text-slate-700 dark:text-slate-300">
                      {fx.quote.includes('per 1 USD') 
                        ? `USD = Local / ${fx.pair.split('/')[0]} per USD`
                        : `USD = Local × ${fx.pair.split('/')[1]} per ${fx.pair.split('/')[0]}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-6 p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-200 dark:border-blue-800">
            <h3 className="font-medium text-blue-900 dark:text-blue-100 mb-2">USD Denominator Effect</h3>
            <p className="text-sm text-blue-800 dark:text-blue-200">
              Because foreign central bank assets are translated into USD, exchange rate movements affect 
              the reported aggregate even when underlying local currency balance sheets don't change. 
              A stronger USD generally reduces the USD value of foreign assets; a weaker USD increases it. 
              The application calculates and displays an FX translation effect decomposition where feasible.
            </p>
          </div>
        </section>

        {/* Aggregation Rules Section */}
        <section id="aggregation" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-8">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-white mb-6">Time-Series Aggregation Rules</h2>
          
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                title: 'Daily',
                description: 'Latest available observation for each component on each business day. Lower-frequency data carried forward with stale flag.',
                convention: 'As-of-date alignment: each component uses its latest observation ≤ target date',
              },
              {
                title: 'Weekly',
                description: 'Latest available observation for each component within the week (Monday-Sunday).',
                convention: 'Week ending Sunday: latest observation for each component within the week',
              },
              {
                title: 'Monthly',
                description: 'Latest available observation for each component within the calendar month.',
                convention: 'Calendar month: latest observation for each component within the month',
              },
            ].map((item) => (
              <div key={item.title} className="bg-slate-50 dark:bg-slate-900 rounded-lg p-6 border border-slate-200 dark:border-slate-700">
                <h3 className="font-semibold text-slate-900 dark:text-white mb-2">{item.title}</h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 mb-3">{item.description}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">{item.convention}</p>
              </div>
            ))}
          </div>

          <div className="mt-6 p-4 bg-yellow-50 dark:bg-yellow-900/20 rounded-lg border border-yellow-200 dark:border-yellow-800">
            <h3 className="font-medium text-yellow-900 dark:text-yellow-100 mb-2">Stale Data Handling</h3>
            <p className="text-sm text-yellow-800 dark:text-yellow-200">
              When a source has lower frequency than the selected chart frequency, the latest available 
              observation is carried forward only as a clearly labelled "last available observation". 
              Its observation date and age are shown. Stale/carried-forward data is visually distinguished 
              from fresh observations. The dashboard never fabricates daily observations or implies that 
              a monthly observation is a daily update.
            </p>
          </div>
        </section>

        {/* Data Quality Section */}
        <section id="data-quality" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-8">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-white mb-6">Data Quality Checks</h2>
          
          <ul className="space-y-3 text-slate-700 dark:text-slate-300">
            {[
              'Missing values detection',
              'Unexpected units or currency changes',
              'Duplicate observations',
              'Large unexplained jumps (threshold-based)',
              'Stale observations (beyond expected publication lag)',
              'FX rates outside plausible ranges',
              'Negative values where series definition should not permit them',
              'Provider revisions (historical data changes)',
            ].map((check) => (
              <li key={check} className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 mt-1.5 rounded-full bg-green-500 flex-shrink-0"></span>
                <span>{check}</span>
              </li>
            ))}
          </ul>

          <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
            A failed check flags the affected component and calculation. The system does not quietly 
            replace missing data with zero or interpolate without explicit labeling.
          </p>
        </section>

        {/* Limitations Section */}
        <section id="limitations" className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-8">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-white mb-6">Known Limitations</h2>
          
          <ul className="space-y-3 text-slate-700 dark:text-slate-300">
            <li><strong>PBOC:</strong> No official API; data scraped from HTML/PDF pages (fragile, GBK encoding)</li>
            <li><strong>BoE:</strong> No single weekly total assets series after Sep 2014; weekly total constructed from components (estimate, ~90% coverage)</li>
            <li><strong>ECB:</strong> SDMX API sometimes blocked by WAF; FRED mirror used as fallback</li>
            <li><strong>FX Rates:</strong> FRED H.10 has ~1-2 week lag; ECB/BoJ used for fresher cross-checks</li>
            <li><strong>BoE FX:</strong> Excluded from Open Government Licence (third-party licensed); used only as internal cross-check</li>
            <li><strong>Historical Coverage:</strong> Varies by series (earliest: 1998 for BOJ/ECB, 2002 for Fed/TGA)</li>
            <li><strong>Frequency Mismatch:</strong> Daily/weekly/monthly views carry forward lower-frequency data with explicit stale flags</li>
          </ul>
        </section>
      </main>

      <footer className="bg-white dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center text-sm text-slate-500 dark:text-slate-400">
          <p>Global Net Liquidity Tracker — Not investment advice.</p>
          <p className="mt-1">
            <a href="/" className="text-blue-600 hover:underline">Dashboard</a> •
            <a href="/sources" className="text-blue-600 hover:underline ml-2">Data Sources</a>
          </p>
        </div>
      </footer>
    </div>
  );
}