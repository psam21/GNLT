# Global Net Liquidity Tracker

A production-ready web application that tracks global net liquidity on a daily, weekly, and monthly basis using a central-bank-balance-sheet approach.

## Overview

This application calculates and visualizes **Global Net Liquidity** as defined by:

```
Global Net Liquidity (USD) = 
  Fed Total Assets + BOJ Total Assets + PBOC Total Assets + BOE Total Assets + ECB Total Assets
  − Fed ON RRP − US Treasury General Account (TGA)
```

All foreign central bank balance sheets are converted to USD using **historical exchange rates** (not current rates), preserving the FX translation effect as a separate analytical component.

## Features

- **Multi-frequency views**: Daily, Weekly, Monthly with documented aggregation rules
- **Component breakdown**: Each central bank's contribution visible and auditable
- **FX panel**: Exchange rates with conversion convention documentation
- **Historical context**: Calculated peak, current gap, and reference levels
- **Data transparency**: Source URLs, series IDs, observation dates, freshness indicators
- **Stale data handling**: Lower-frequency data carried forward with explicit labels
- **FX decomposition**: Separates local-currency balance sheet changes from FX translation effects

## Data Sources

| Component | Source | Series ID | Frequency |
|-----------|--------|-----------|-----------|
| Fed Total Assets | FRED | WALCL | Weekly (Wed) |
| Fed ON RRP | FRED | RRPONTSYD | Daily |
| US TGA | FRED | WDTGAL | Weekly (Wed) |
| BOJ Total Assets | BOJ API | BS01'MABJMTA | Monthly |
| PBOC Total Assets | PBOC Website | Balance Sheet Table | Monthly (scraped) |
| BOE Total Assets | BoE IADB | RPQB75A + components | Weekly/Quarterly |
| ECB Total Assets | ECB SDMX | ILM.W.U2.C.T000000.Z5.Z01 | Weekly (Fri) |
| FX Rates | FRED H.10 | DEXJPUS, DEXCHUS, DEXUSUK, DEXUSEU | Daily |

## Tech Stack

- **Framework**: Next.js 14 (App Router)
- **Language**: TypeScript
- **Styling**: Tailwind CSS
- **Charts**: Recharts
- **Database**: PostgreSQL (Prisma ORM)
- **Deployment**: Vercel
- **Testing**: Jest

## Getting Started

### Prerequisites

- Node.js 22.x or 24.x (Vercel uses 24.x)
- PostgreSQL database
- FRED API key (optional; public FRED CSV endpoints are used when no valid key is configured)

### Installation

```bash
# Clone the repository
git clone https://github.com/psam21/GNLT.git
cd GNLT

# Install dependencies
npm install

# Set up environment variables
cp .env.example .env
# Edit .env with your DATABASE_URL and FRED_API_KEY

# Optional: pull production variables from a linked Vercel project into an ignored local file
vercel env pull .env.production.local --environment production

# Generate Prisma client
npx prisma generate

# Run database migrations
npx prisma migrate dev --name init

# Populate data incrementally in ordered phases. Each phase can be restarted.
npm run backfill:sources
npm run backfill:fx
npm run backfill:normalize
npm run backfill:carry-forward
npm run backfill:calculate

# Or run all phases in order
npm run backfill

# Bootstrap historical coverage explicitly if a database has only recent/partial data
npm run backfill -- --from 1998-01-01

# Limit a run to a date range and selected output frequencies
npm run backfill:sources -- --from 2024-01-01 --to 2024-12-31
npm run backfill -- --from 2024-01-01 --to 2024-12-31 --frequencies weekly,monthly

# Start development server
npm run dev
```

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `DATABASE_URL` | PostgreSQL connection string | Yes |
| `DATABASE_URL_POOLED` | Optional pooled PostgreSQL connection; preferred when set | No |
| `PRISMA_DATABASE_URL` | Optional Prisma-specific fallback when other database URLs are not set | No |
| `FRED_API_KEY` | Optional FRED API key; public CSV endpoints work without it | No |
| `CRON_SECRET` | Secret for Vercel cron endpoint | Yes |
| `REFRESH_SECRET` | Secret for manual refresh endpoint | Yes |
| `BOJ_API_BASE_URL` | BOJ API base (optional) | No |
| `BOE_IADB_BASE_URL` | BoE IADB base (optional) | No |
| `ECB_SDMX_BASE_URL` | ECB SDMX base (optional) | No |
| `PBOC_BASE_URL` | PBOC base URL (optional) | No |

## Project Structure

```
/
├── app/
│   ├── page.tsx                 # Main dashboard
│   ├── methodology/page.tsx     # Formula and methodology docs
│   ├── sources/page.tsx         # Source registry and data health
│   └── api/
│       ├── cron/route.ts        # Scheduled ingestion (Vercel Cron)
│       ├── refresh/route.ts     # Manual refresh endpoint
│       ├── liquidity/route.ts   # Global liquidity data API
│       ├── components/route.ts  # Component breakdown API
│       ├── fx/route.ts          # FX rates API
│       └── health/route.ts      # Source health API
├── components/
│   ├── MetricCard.tsx
│   ├── LiquidityChart.tsx
│   ├── ComponentBreakdown.tsx
│   ├── FxPanel.tsx
│   └── HistoricalContext.tsx
├── lib/
│   ├── config/
│   │   └── series-registry.ts   # Source metadata registry
│   ├── sources/
│   │   ├── date-range.ts       # Provider date-window utilities
│   │   ├── fred.ts              # FRED adapter
│   │   ├── boj.ts               # BOJ adapter
│   │   ├── ecb.ts               # ECB adapter
│   │   ├── boe.ts               # BoE adapter
│   │   ├── pboc.ts              # PBOC scraper
│   │   └── fx.ts                # FX rates adapter
│   ├── calculations/
│   │   ├── global-liquidity.ts  # Core calculation engine
│   │   ├── fx-conversion.ts     # FX conversion & decomposition
│   │   └── period-aggregation.ts # Daily/weekly/monthly rules
│   ├── ingestion/
│   │   ├── backfill.ts         # Incremental backfill phase orchestration
│   │   ├── orchestrator.ts      # Ingestion coordination
│   │   └── normalizer.ts        # Data normalization
│   └── data/
│       └── prisma.ts            # Prisma client
├── prisma/
│   └── schema.prisma            # Database schema
├── scripts/
│   ├── backfill.ts              # Runs the incremental phases in order
│   ├── backfill-sources.ts      # Raw source observations
│   ├── backfill-fx.ts           # Historical FX rates
│   ├── backfill-normalize.ts    # USD-normalized components
│   ├── backfill-carry-forward.ts # Higher-frequency aligned components
│   └── backfill-calculate.ts    # Global liquidity calculations
├── tests/
│   ├── calculations/
│   └── ingestion/
└── public/
```

### Incremental backfill phases

Backfill phases are idempotent and can be run separately or resumed after a failure.
Without `--from`, source and FX phases overlap their latest stored observations by a
frequency-specific window so provider corrections are picked up without downloading
the entire history on each run. Normalization, carry-forward, and calculation use the
latest raw/normalized overlap as their starting point. On an empty database, the
source adapters start from their configured coverage dates.
The source overlap is 14 days for daily, 28 days for weekly, 62 days for monthly
and PBOC monthly data, and 120 days for quarterly data. PBOC's annual page is fetched
for the year containing the overlap date, while only the overlap window is updated.

Run phases in this order:

1. `npm run backfill:sources` fetches raw observations.
2. `npm run backfill:fx` fetches historical exchange rates.
3. `npm run backfill:normalize` converts raw observations to normalized USD components.
4. `npm run backfill:carry-forward` creates daily, weekly, or monthly carried-forward values.
5. `npm run backfill:calculate` calculates global liquidity for the selected frequencies.

`npm run backfill` runs all five phases sequentially and prints a database summary.
Every command accepts optional `--from YYYY-MM-DD` and `--to YYYY-MM-DD` arguments.
The all-phases, carry-forward, and calculate commands also accept
`--frequencies daily,weekly,monthly`. Errors are printed in full and cause a non-zero
exit status. Local commands load `.env.production.local` (if present) before importing
Prisma; `DATABASE_URL_POOLED` is preferred, followed by `DATABASE_URL` and
`PRISMA_DATABASE_URL`.

## Key Methodological Principles

1. **No proxy substitution**: Uses actual central bank balance sheet totals, not M2/monetary base/reserves
2. **Historical FX conversion**: Each observation converted using the FX rate from its observation date
3. **Transparent aggregation**: Lower-frequency data carried forward with explicit "last available observation" labels
4. **Component visibility**: All 7 series (5 assets + 2 deductions) individually inspectable
5. **FX decomposition**: Where feasible, separates local-currency changes from FX translation effects
6. **Source traceability**: Every value traceable to its official source with URL and series ID

## Deployment

### Vercel

1. Connect your GitHub repository to Vercel
2. Add environment variables in Vercel dashboard
3. Configure Vercel Cron for scheduled ingestion:
   ```json
   // vercel.json
   {
     "crons": [{
       "path": "/api/cron",
       "schedule": "0 6 * * *"
     }]
   }
   ```
4. Deploy

### Database

Use a Vercel-compatible PostgreSQL provider (Neon, Supabase, Railway, etc.)

## Testing

```bash
# Run all tests
npm test

# Run with coverage
npm test -- --coverage
```

## API Endpoints

| Endpoint | Description | Auth |
|----------|-------------|------|
| `GET /api/liquidity` | Global liquidity history | None |
| `GET /api/components` | Component breakdown | None |
| `GET /api/fx` | FX rates | None |
| `GET /api/health` | Source health status | None |
| `GET /api/refresh` | Ingestion status | Bearer REFRESH_SECRET |
| `POST /api/refresh` | Trigger manual refresh | Bearer REFRESH_SECRET |
| `GET /api/cron` | Scheduled ingestion | Bearer CRON_SECRET |

## License

MIT License - See LICENSE file for details.

## Disclaimer

This application is an analytical tracker, not a trading signal or investment advice product. Data sourced from official central bank publications and FRED. Always verify with primary sources for critical decisions.
