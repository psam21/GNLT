'use client';

import React, { useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';

interface LiquidityChartProps {
  data: Array<{
    date: string;
    globalNetLiquidityTrillions: number;
    dataFreshness?: string;
  }>;
  peakValue?: number;
  peakDate?: string;
  height?: number;
  className?: string;
}

export function LiquidityChart({
  data,
  peakValue,
  peakDate,
  height = 400,
  className = '',
}: LiquidityChartProps) {
  const chartData = useMemo(() => {
    return data.map((d) => ({
      date: d.date,
      value: d.globalNetLiquidityTrillions,
      freshness: d.dataFreshness,
    }));
  }, [data]);

  const peakValueTrillions = peakValue ? peakValue / 1000 : null;

  if (chartData.length === 0) {
    return (
      <div className={`h-[${height}px] flex items-center justify-center bg-slate-50 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 ${className}`}>
        <p className="text-slate-500 dark:text-slate-400">No data available</p>
      </div>
    );
  }

  const minValue = Math.min(...chartData.map((d) => d.value));
  const maxValue = Math.max(...chartData.map((d) => d.value));
  const padding = (maxValue - minValue) * 0.1 || 1;

  return (
    <div className={`w-full h-[${height}px] ${className}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(value) => new Date(value).toLocaleDateString(undefined, { month: 'short', year: '2-digit' })}
            tick={{ fontSize: 11, fill: '#64748b' }}
            axisLine={{ stroke: '#e2e8f0' }}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            tickFormatter={(value) => `${value.toFixed(1)}T`}
            tick={{ fontSize: 11, fill: '#64748b' }}
            axisLine={false}
            tickLine={false}
            domain={[minValue - padding, maxValue + padding]}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: '#fff',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
            }}
          />
          <Legend />
          {peakValueTrillions && peakDate && (
            <ReferenceLine
              y={peakValueTrillions}
              stroke="#ef4444"
              strokeDasharray="5 5"
              label={{
                value: `Peak: $${peakValueTrillions.toFixed(2)}T (${new Date(peakDate).toLocaleDateString()})`,
                position: 'top',
                fill: '#ef4444',
                fontSize: 11,
                fontWeight: 'bold',
              }}
            />
          )}
          <Line
            type="monotone"
            dataKey="value"
            name="Global Net Liquidity"
            stroke="#0ea5e9"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 6, strokeWidth: 2 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}