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

- Node.js 18+
- PostgreSQL database
- FRED API key (free from [FRED](https://fred.stlouisfed.org/docs/api/api_key.html))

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

# Generate Prisma client
npx prisma generate

# Run database migrations
npx prisma migrate dev --name init

# Run historical backfill (populates database with historical data)
npx tsx scripts/backfill.ts

# Start development server
npm run dev
```

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `DATABASE_URL` | PostgreSQL connection string | Yes |
| `FRED_API_KEY` | FRED API key for US data and FX | Yes |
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
│   │   ├── orchestrator.ts      # Ingestion coordination
│   │   └── normalizer.ts        # Data normalization
│   └── data/
│       └── prisma.ts            # Prisma client
├── prisma/
│   └── schema.prisma            # Database schema
├── scripts/
│   └── backfill.ts              # Historical backfill script
├── tests/
│   ├── calculations/
│   └── ingestion/
└── public/
```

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
