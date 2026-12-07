'use client';

import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Cell,
} from 'recharts';

interface ComponentBreakdownProps {
  components: Array<{
    key: string;
    displayName: string;
    currentValueTrillions: number;
    isDeduction: boolean;
    isCarriedForward: boolean;
    observationDate: string;
    nativeCurrency: string;
  }>;
  height?: number;
  className?: string;
}

const COMPONENT_COLORS: Record<string, string> = {
  fed_total_assets: '#0ea5e9',
  boj_total_assets: '#22c55e',
  pboc_total_assets: '#f97316',
  boe_total_assets: '#8b5cf6',
  ecb_total_assets: '#ec4899',
  fed_on_rrp: '#ef4444',
  us_tga: '#dc2626',
};

export function ComponentBreakdown({
  components,
  height = 300,
  className = '',
}: ComponentBreakdownProps) {
  const chartData = components.map((c) => ({
    name: c.displayName,
    value: c.currentValueTrillions,
    isDeduction: c.isDeduction,
    color: COMPONENT_COLORS[c.key] || '#64748b',
  }));

  const totalAssets = components
    .filter((c) => !c.isDeduction)
    .reduce((sum, c) => sum + c.currentValueTrillions, 0);
  const totalDeductions = components
    .filter((c) => c.isDeduction)
    .reduce((sum, c) => sum + c.currentValueTrillions, 0);
  const netLiquidity = totalAssets - totalDeductions;

  if (chartData.length === 0) {
    return (
      <div className={`h-[${height}px] flex items-center justify-center bg-slate-50 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 ${className}`}>
        <p className="text-slate-500 dark:text-slate-400">No component data available</p>
      </div>
    );
  }

  return (
    <div className={className}>
      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="bg-green-50 dark:bg-green-900/20 rounded-lg p-4 border border-green-200 dark:border-green-800">
          <p className="text-sm font-medium text-green-800 dark:text-green-200">Total Assets</p>
          <p className="text-2xl font-bold text-green-900 dark:text-green-100">${totalAssets.toFixed(2)}T</p>
        </div>
        <div className="bg-red-50 dark:bg-red-900/20 rounded-lg p-4 border border-red-200 dark:border-red-800">
          <p className="text-sm font-medium text-red-800 dark:text-red-200">Total Deductions</p>
          <p className="text-2xl font-bold text-red-900 dark:text-red-100">${totalDeductions.toFixed(2)}T</p>
        </div>
        <div className="bg-blue-50 dark:bg-blue-900/20 rounded-lg p-4 border border-blue-200 dark:border-blue-800">
          <p className="text-sm font-medium text-blue-800 dark:text-blue-200">Net Liquidity</p>
          <p className="text-2xl font-bold text-blue-900 dark:text-blue-100">${netLiquidity.toFixed(2)}T</p>
        </div>
      </div>

      <div className="h-[${height}px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} layout="vertical" margin={{ top: 10, right: 30, left: 10, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
            <XAxis type="number" tickFormatter={(v) => `$${v.toFixed(1)}T`} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={160} />
            <Tooltip
              contentStyle={{
                backgroundColor: '#fff',
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
              }}
            />
            <Legend />
            <Bar dataKey="value" name="Value" radius={[0, 4, 4, 0]}>
              {chartData.map((entry, index) => (
                <Cell key={`cell-${index}`} fill={entry.color} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-700">
              <th className="text-left py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Component</th>
              <th className="text-right py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Value (T)</th>
              <th className="text-center py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Currency</th>
              <th className="text-center py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Obs. Date</th>
              <th className="text-center py-2 px-3 font-medium text-slate-500 dark:text-slate-400">Status</th>
            </tr>
          </thead>
          <tbody>
            {components.map((c) => (
              <tr key={c.key} className="border-b border-slate-100 dark:border-slate-800">
                <td className="py-2 px-3 text-slate-900 dark:text-white">
                  <span className={`inline-flex items-center gap-2 ${c.isDeduction ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`}>
                    {c.isDeduction ? '−' : '+'} {c.displayName}
                  </span>
                </td>
                <td className="py-2 px-3 text-right font-mono text-slate-900 dark:text-white">
                  {c.currentValueTrillions.toFixed(2)}
                </td>
                <td className="py-2 px-3 text-center text-slate-500 dark:text-slate-400 font-mono">
                  {c.nativeCurrency}
                </td>
                <td className="py-2 px-3 text-center text-slate-500 dark:text-slate-400">
                  {new Date(c.observationDate).toLocaleDateString()}
                </td>
                <td className="py-2 px-3 text-center">
                  {c.isCarriedForward ? (
                    <span className="px-2 py-0.5 text-xs font-medium bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200 rounded">
                      Carried Forward
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200 rounded">
                      Fresh
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}