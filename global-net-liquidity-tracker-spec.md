# Global Net Liquidity Tracker
## Product and Engineering Specification

**Purpose:** Build a production-ready web application that tracks global net liquidity on a daily, weekly, and monthly basis.

**Deployment:** Vercel  
**Source control:** GitHub  
**Suggested application stack:** Next.js (App Router), TypeScript, Tailwind CSS, Recharts, and a persistent database or durable data store appropriate for Vercel.

---

## 1. Product vision

Create a clean, reliable macroeconomic dashboard that calculates and visualizes global net liquidity using a central-bank-balance-sheet approach associated with the definition below.

The application should make it easy to answer:

- What is the latest estimate of global net liquidity?
- Is liquidity expanding or contracting over daily, weekly, and monthly horizons?
- Which central-bank balance sheets are contributing to the movement?
- How much of the movement is attributable to changes in foreign-exchange rates rather than changes in local-currency balance sheets?
- How does the current level compare with the 2021–2022 peak and the subsequent range?

The app is an analytical tracker, not a trading signal or investment-advice product.

## 2. Definition and calculation

### 2.1 Core formula

Calculate global net liquidity as:

**Global Net Liquidity (USD) = Fed total assets + BOJ total assets + PBOC total assets + BOE total assets + ECB total assets − Federal Reserve ON RRP − US Treasury General Account (TGA)**

All five central-bank balance sheets must be converted into USD before aggregation.

Where:

- **Fed:** Federal Reserve total assets, in USD.
- **BOJ:** Bank of Japan total assets, converted from JPY to USD.
- **PBOC:** People's Bank of China total assets, converted from CNY to USD.
- **BOE:** Bank of England total assets, converted from GBP to USD.
- **ECB:** European Central Bank total assets, converted from EUR to USD.
- **ON RRP:** Federal Reserve overnight reverse repurchase agreement facility, in USD. Subtract this amount.
- **TGA:** US Treasury General Account balance, in USD. Subtract this amount.

Use consistent units internally, preferably USD billions. Display the headline result in USD trillions, with the option to inspect USD billions.

### 2.2 Important methodological rule

Do not silently substitute M2, monetary base, reserves, or another liquidity proxy for any of the balance-sheet series above.

The five central-bank balance-sheet components and the two US liquidity deductions must remain individually visible and auditable.

### 2.3 USD denominator effect

Because foreign central-bank assets are translated into USD, exchange-rate movements affect the reported aggregate even when the underlying local-currency balance sheets do not change.

The application must therefore:

1. Convert each foreign balance sheet into USD using the selected FX convention.
2. Show the FX rate used for each conversion.
3. Calculate and display the USD-denominated contribution of each institution.
4. Include an explanatory note that a stronger USD generally reduces the USD value of foreign central-bank assets, while a weaker USD generally increases it.
5. Where feasible, provide a decomposition of the change in global net liquidity into:
   - Local-currency balance-sheet movement.
   - FX translation effect.
   - RRP movement.
   - TGA movement.

Do not describe the FX effect as a change in the underlying local-currency balance sheet.

### 2.4 Historical context

The supplied thesis is that global net liquidity peaked near **USD 30 trillion in 2021–2022** and has subsequently remained around **USD 25 trillion**, approximately **USD 5 trillion below that peak**.

Treat these as contextual reference points, not hard-coded facts or targets. The app must calculate the historical peak and current gap from its own sourced dataset. If the calculated series differs from these approximate reference levels, display the calculated values and make the methodology and data differences visible.

---

## 3. Time-series and aggregation rules

The dashboard must support three views:

- **Daily**
- **Weekly**
- **Monthly**

### 3.1 Source frequency versus display frequency

Not every underlying central-bank series is published daily. Do not fabricate daily observations or imply that a monthly observation is a daily update.

For every source series, retain:

- Observation date: the date the value describes.
- Publication/release date, if available.
- Retrieval timestamp.
- Original frequency.
- Original value and unit.
- Converted USD value, where applicable.
- Source name and source URL.
- Whether the value is observed, estimated, or carried forward.

When a source has a lower frequency than the selected chart frequency, carry forward the latest available observation only as a clearly labelled **last available observation**. Show its observation date and age. Visually distinguish stale/carried-forward data from a fresh observation.

### 3.2 Weekly aggregation

Use a consistent weekly convention, preferably the latest available observation for each component within the week. Document the convention in the UI.

Do not average daily values for some components while using week-end values for others.

### 3.3 Monthly aggregation

Use the latest available observation for each component within the calendar month. Document the convention in the UI.

### 3.4 Alignment

For every calculated point, align component observations using a transparent as-of-date rule. The calculation must never combine values without exposing their respective observation dates.

If components have different observation dates, show a data freshness indicator and identify the oldest contributing observation.

---

## 4. Data sources and ingestion

Use official primary sources wherever possible. Build a source-adapter layer so that providers can be changed without rewriting the calculation engine.

Potential source families include:

| Component | Preferred source family | Notes |
|---|---|---|
| Federal Reserve total assets | Federal Reserve / FRED | Use the total-assets series and preserve its native frequency |
| Fed ON RRP | Federal Reserve Bank of New York / FRED | Use the overnight reverse repo facility series |
| US Treasury General Account | US Treasury / FRED | Use the TGA balance series |
| Bank of Japan total assets | Bank of Japan official statistics | Preserve JPY units and native frequency |
| PBOC total assets | People's Bank of China official statistics | Preserve CNY units and native frequency |
| Bank of England total assets | Bank of England official statistics | Preserve GBP units and native frequency |
| ECB total assets | European Central Bank official data | Preserve EUR units and native frequency |
| FX rates | Official central-bank or reputable market-data source | USD conversion convention must be consistent and documented |

These are source families, not permission to assume a particular series identifier. Before implementation, verify the exact series, units, frequency, release schedule, licensing, API access, and historical coverage.

### 4.1 Source registry

Create a central configuration/registry for every series with fields such as:

- `series_key`
- `display_name`
- `institution`
- `provider`
- `provider_series_id`
- `source_url`
- `native_currency`
- `native_unit`
- `native_frequency`
- `conversion_factor`
- `enabled`
- `notes`

Keep API keys and credentials in Vercel environment variables. Never commit secrets to GitHub or expose private credentials in client-side code.

### 4.2 Data ingestion requirements

- Fetch and backfill historical data on initial setup.
- Refresh data on a scheduled basis using Vercel Cron or an equivalent scheduled job.
- Support manual refresh by an administrator or protected endpoint.
- Make ingestion idempotent: rerunning a fetch must not create duplicate observations.
- Store raw observations separately from normalized/calculated values.
- Record retrieval time, source response metadata, and errors.
- Retry transient provider failures with sensible limits.
- Do not overwrite a valid observation with a missing, malformed, or implausible response.
- Flag revisions to historical source data and recalculate affected dates.
- Display the last successful refresh time and per-source health.

If a provider has no usable API, implement a clearly documented alternative ingestion method. Do not silently scrape fragile pages as though they were stable APIs.

### 4.3 Data quality checks

Implement validation for:

- Missing values.
- Unexpected units or currency changes.
- Duplicate observations.
- Large unexplained jumps.
- Stale observations.
- FX rates outside plausible ranges.
- Negative values where the series definition should not permit them.
- Provider revisions.

A failed check should flag the affected component and calculation. Do not quietly replace missing data with zero.

---

## 5. Currency conversion

Convert foreign-currency assets to USD using a documented FX convention.

For example:

- JPY assets × USD per JPY, or JPY assets ÷ JPY per USD.
- CNY assets × USD per CNY, or CNY assets ÷ CNY per USD.
- GBP assets × USD per GBP, or GBP assets ÷ GBP per USD.
- EUR assets × USD per EUR, or EUR assets ÷ EUR per USD.

Choose one convention and use it consistently. Make the direction explicit in code and UI to avoid inversion errors.

### FX policy

- Prefer a consistent daily reference rate for daily conversion where available.
- For weekly and monthly views, apply the same as-of-date convention used by the component observations, or clearly document a separate FX convention.
- Do not use today's FX rate to convert every historical observation.
- Preserve the original FX observation and date used for each conversion.
- If an FX observation is unavailable, use the latest available rate only with a stale-data flag.
- Store both local-currency and USD-converted values.

### FX impact analysis

Where possible, calculate a constant-FX comparison:

1. Calculate the current period using current FX rates.
2. Recalculate the same local-currency balance-sheet values using the previous period's FX rates.
3. Attribute the difference to FX translation.
4. Label the result as an analytical decomposition, including the exact method used.

---

## 6. Dashboard and user experience

Build a responsive, desktop-first dashboard that also works well on mobile. The design should feel like a polished macro research terminal: restrained, data-dense, legible, and fast. Avoid decorative dashboards, excessive gradients, and unnecessary animations.

### 6.1 Main dashboard

The top section should contain:

**Headline metric**
- Latest global net liquidity.
- Unit: USD trillions.
- Observation/as-of date.
- Change over the selected period.
- Percentage change over the selected period.
- Data freshness status.

**Timeframe selector**
- Daily
- Weekly
- Monthly

**Primary chart**
- Historical global net liquidity line chart.
- Default to the longest reliable common historical range.
- Allow range selection: 1Y, 3Y, 5Y, 10Y, All.
- Show values on hover.
- Show the 2021–2022 historical peak, calculated from data.
- Show the current value and gap from the calculated peak.
- Clearly indicate periods with carried-forward or stale observations.

**Change summary**
- Daily change.
- Weekly change.
- Monthly change.
- 3-month change.
- Year-to-date change.
- 1-year change.

Only show a percentage or absolute change when both comparison observations are valid and sufficiently aligned.

### 6.2 Component breakdown

Show a stacked contribution chart or equivalent breakdown containing:

- Fed total assets.
- BOJ total assets converted to USD.
- PBOC total assets converted to USD.
- BOE total assets converted to USD.
- ECB total assets converted to USD.
- Less: ON RRP.
- Less: TGA.

Use clear visual treatment for subtracted components. The user must be able to inspect each component's current value, prior-period value, absolute change, currency, and observation date.

### 6.3 FX panel

Show:

- USD/JPY.
- USD/CNY.
- USD/GBP.
- USD/EUR.
- Latest rate and observation date.
- Period change.
- A short explanation of how USD strength/weakness affects the USD-denominated aggregate.

Ensure displayed pair direction matches the conversion formula.

### 6.4 Historical context panel

Show:

- Calculated all-time/highest historical value in the available dataset.
- Date of that peak.
- Latest value.
- Absolute gap from peak.
- Percentage gap from peak.
- Approximate reference levels of USD 30T and USD 25T, clearly labelled as contextual reference levels from the supplied thesis rather than calculated data.

### 6.5 Data and methodology page

Provide a dedicated page that documents:

- Formula.
- Included institutions and deductions.
- Source provider and exact series identifier for each component.
- Units and currency conversions.
- FX convention.
- Observation alignment.
- Daily/weekly/monthly aggregation rules.
- Missing/stale-data handling.
- Last refresh timestamp.
- Known limitations and revisions.

Every chart or metric should be traceable to its component data.

---

## 7. Suggested application architecture

Use a maintainable architecture with clear separation between UI, data ingestion, normalization, calculation, and persistence.

Suggested structure:

```text
/
├── app/
│   ├── page.tsx                  # Main dashboard
│   ├── methodology/page.tsx      # Formula and data methodology
│   ├── sources/page.tsx          # Source registry and data health
│   └── api/
│       ├── refresh/route.ts      # Protected manual refresh
│       └── cron/route.ts         # Scheduled ingestion endpoint
├── components/
│   ├── LiquidityChart.tsx
│   ├── MetricCard.tsx
│   ├── ComponentBreakdown.tsx
│   ├── FxPanel.tsx
│   ├── DateRangeSelector.tsx
│   └── DataFreshness.tsx
├── lib/
│   ├── sources/                  # Provider-specific adapters
│   ├── ingestion/                # Fetch, validate, normalize
│   ├── calculations/
│   │   ├── global-liquidity.ts
│   │   ├── fx-conversion.ts
│   │   └── period-aggregation.ts
│   ├── data/                     # Persistence and query layer
│   └── config/
│       └── series-registry.ts
├── scripts/
│   └── backfill.ts
├── tests/
│   ├── calculations/
│   ├── ingestion/
│   └── fixtures/
├── public/
├── .env.example
├── README.md
└── package.json
```

This is a suggested structure. Adjust it where the chosen database or framework conventions require it.

### 7.1 Persistence

Use a persistent database suitable for deployment on Vercel, such as Postgres through a Vercel-compatible provider.

At minimum, persist:

- Raw source observations.
- FX observations.
- Normalized component observations.
- Calculated global liquidity observations.
- Ingestion run logs.
- Source health and validation flags.

Do not rely on local filesystem writes or in-memory state for production persistence. Vercel deployments are ephemeral.

### 7.2 API design

Create read endpoints for:

- Latest global net liquidity.
- Historical global net liquidity by frequency and date range.
- Component breakdown.
- FX rates.
- Source health and last refresh.

Create protected endpoints for:

- Scheduled ingestion.
- Manual refresh.
- Historical backfill or recalculation, if exposed beyond local scripts.

Validate query parameters and protect administrative operations with a secret or suitable authentication.

---

## 8. Calculation-engine requirements

Implement the calculation engine as pure, independently testable functions.

For each aligned observation date:

1. Read each central bank's total assets in its native currency.
2. Convert BOJ, PBOC, BOE, and ECB values to USD using the applicable historical FX rates.
3. Read Fed total assets in USD.
4. Read ON RRP and TGA in USD.
5. Calculate the net total.
6. Store the component values, FX rates, observation dates, and resulting total.
7. Attach data-quality and freshness flags.

Do not calculate a total if a required component is missing unless the product explicitly supports a partial-data mode. If partial-data mode is implemented, it must be opt-in, prominently labelled, and must never be presented as the complete global net liquidity figure.

### Example pseudocode

```ts
globalNetLiquidityUsd =
  fedTotalAssetsUsd +
  bojTotalAssetsUsd +
  pbocTotalAssetsUsd +
  boeTotalAssetsUsd +
  ecbTotalAssetsUsd -
  fedOvernightRrpUsd -
  treasuryGeneralAccountUsd;
```

All terms must use the same unit before calculation.

---

## 9. Testing and verification

Create automated tests for:

### Formula tests
- Correct addition of the five central-bank balance sheets.
- Correct subtraction of ON RRP and TGA.
- Correct unit normalization.
- Correct FX conversion direction.
- Correct handling of zero and missing values.

### Time-series tests
- Daily, weekly, and monthly aggregation.
- Different source observation dates.
- Carried-forward values and stale-data flags.
- Historical FX applied to historical observations.
- Revisions and recalculation.

### Data-quality tests
- Missing provider response.
- Malformed payload.
- Unexpected currency or unit.
- Duplicate observation.
- Implausible jump.
- Stale source.

### Regression tests
Create fixtures with known inputs and expected outputs. Include at least one test that independently verifies the complete formula from raw local-currency values through FX conversion and USD aggregation.

Do not use live API values as the only test fixtures.

---

## 10. Security, reliability, and operations

- Store secrets only in environment variables.
- Provide `.env.example` with variable names and descriptions, never real secrets.
- Protect cron and manual refresh endpoints.
- Validate and sanitize all external provider responses.
- Add sensible request timeouts and retry limits.
- Log ingestion errors without exposing secrets.
- Add a clear error state when data cannot be refreshed.
- Preserve the last valid calculated dataset during provider outages.
- Make the dashboard usable from stored data even if a provider is temporarily unavailable.
- Add basic accessibility support and responsive layouts.

---

## 11. Deployment and GitHub workflow

The finished project must:

1. Be committed to a GitHub repository.
2. Include a useful README with local setup, environment variables, data sources, calculation methodology, testing, and deployment instructions.
3. Deploy successfully to Vercel.
4. Support automatic Vercel deployments from the configured GitHub branch.
5. Include a production environment-variable checklist.
6. Include database setup and migration instructions.
7. Include a scheduled refresh configuration.
8. Include a documented initial historical backfill process.

Do not claim deployment or GitHub publication is complete unless those actions have actually been performed and verified. If credentials or account authorization are unavailable, produce the complete repository-ready project and provide exact steps for the user to connect GitHub and Vercel.

---

## 12. Acceptance criteria

The project is complete when all of the following are true:

- [ ] The application runs locally using documented instructions.
- [ ] The application builds successfully for production.
- [ ] The main dashboard displays a calculated global net liquidity series.
- [ ] The formula uses all five specified central-bank balance sheets.
- [ ] ON RRP and TGA are subtracted.
- [ ] Foreign balance sheets are converted using historical FX rates.
- [ ] Daily, weekly, and monthly views work and use documented aggregation rules.
- [ ] Lower-frequency source data is never misrepresented as a fresh daily observation.
- [ ] Each component and its observation date can be inspected.
- [ ] The dashboard shows the historical peak and current gap using calculated data.
- [ ] The USD denominator effect is explained and, where feasible, decomposed.
- [ ] Source URLs, series identifiers, units, and refresh timestamps are visible.
- [ ] Missing or stale data is flagged rather than silently replaced with zero.
- [ ] Automated calculation and ingestion tests pass.
- [ ] Secrets are not committed to GitHub.
- [ ] Persistent storage is configured for production.
- [ ] Vercel deployment instructions are complete.
- [ ] GitHub-to-Vercel deployment workflow is documented.

---

## 13. Build instructions for the coding agent

Build the complete application, not just a static mockup.

Work in this order:

1. Inspect and verify the official data sources and exact series identifiers. Record source URLs, units, native frequencies, and historical coverage.
2. Design the data model and source registry.
3. Implement provider adapters and historical backfill.
4. Implement normalization, FX conversion, alignment, and the calculation engine.
5. Add automated tests using fixed fixtures.
6. Implement persistence and scheduled ingestion.
7. Build the dashboard, component breakdown, FX panel, and methodology/source pages.
8. Configure environment variables, GitHub repository structure, and Vercel deployment.
9. Run tests and production build. Fix all errors.
10. Provide a concise completion report listing what works, the deployed URL if deployed, the GitHub repository if created, data-source limitations, and any remaining manual setup.

### Non-negotiable implementation rules

- Do not use hard-coded sample values as if they were live market or central-bank data.
- Do not invent historical observations.
- Do not silently substitute a different liquidity formula.
- Do not use current FX rates to convert the entire historical series.
- Do not conceal missing or stale data.
- Do not present a partial component sum as the complete metric.
- Do not claim that a GitHub repository or Vercel deployment exists unless verified.
- Prioritize calculation integrity and source transparency over visual polish.
