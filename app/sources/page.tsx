import React from 'react';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Data Sources - Global Net Liquidity Tracker',
  description: 'Official data sources, series identifiers, and refresh status',
};

export default function SourcesPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Data Sources</h1>
          <p className="mt-2 text-slate-600 dark:text-slate-400">
            Official sources, series identifiers, and data health for all components
          </p>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <p>Sources page - simplified</p>
      </main>
    </div>
  );
}
