/**
 * Source Registry for Global Net Liquidity Tracker
 * Contains verified metadata for all data series used in the calculation.
 * Verified against live endpoints as of 2026-12-07.
 */

export interface SeriesMetadata {
  key: string;
  displayName: string;
  institution: string;
  provider: string;
  providerSeriesId: string;
  title?: string;
  sourceUrl: string;
  originalSource: string;
  nativeCurrency: string;
  nativeUnit: string;
  conversionToBillions: number | string;
  nativeFrequency: string;
  coverageStart: string;
  api: string;
  licensing: string;
  releaseSchedule: string;
  notes?: string;
  alternatives?: Record<string, unknown>;
  fred_mirror?: string;
}

export interface FxSeriesMetadata {
  pair: string;
  id: string;
  quote: string;
  usdValueOfOneLocal: string;
  start: string;
  latest: string;
  url: string;
}

export const SERIES_REGISTRY: SeriesMetadata[] = [
  {
    key: 'fed_total_assets',
    displayName: 'Federal Reserve Total Assets',
    institution: 'Federal Reserve',
    provider: 'FRED',
    providerSeriesId: 'WALCL',
    title: 'Assets: Total Assets: Total Assets (Less Eliminations from Consolidation): Wednesday Level',
    sourceUrl: 'https://fred.stlouisfed.org/series/WALCL',
    originalSource: 'Board of Governors of the Federal Reserve System, H.4.1',
    nativeCurrency: 'USD',
    nativeUnit: 'millions',
    conversionToBillions: 0.001,
    nativeFrequency: 'weekly (as of Wednesday level)',
    coverageStart: '2002-12-18',
    api: 'FRED API https://api.stlouisfed.org/fred/series/observations?series_id=WALCL&file_type=json (api_key required); keyless CSV: https://fred.stlouisfed.org/graph/fredgraph.csv?id=WALCL',
    licensing: 'FRED API key + FRED API ToS; H.4.1 is Fed Board data (US federal government publication)',
    releaseSchedule: 'H.4.1 published Thursdays ~4:30pm ET for Wednesday close; lag ~1 day',
    notes: 'Wednesday level, not weekly average.',
  },
  {
    key: 'fed_on_rrp',
    displayName: 'Fed ON RRP',
    institution: 'Federal Reserve',
    provider: 'FRED',
    providerSeriesId: 'RRPONTSYD',
    title: 'Overnight Reverse Repurchase Agreements: Treasury Securities Sold by the Federal Reserve in the Temporary Open Market Operations',
    sourceUrl: 'https://fred.stlouisfed.org/series/RRPONTSYD',
    originalSource: 'Federal Reserve Bank of New York, Temporary Open Market Operations',
    nativeCurrency: 'USD',
    nativeUnit: 'billions',
    conversionToBillions: 1,
    nativeFrequency: 'daily (business days; blanks on non-operation days)',
    coverageStart: '2003-02-07',
    api: 'FRED API; CSV https://fred.stlouisfed.org/graph/fredgraph.csv?id=RRPONTSYD; official NY Fed: https://markets.newyorkfed.org/api/rp/reverserepo/propositions/search.json?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD',
    licensing: 'FRED API ToS; NY Fed public API, no key',
    releaseSchedule: 'Operation results same business day after the operation; FRED lag ~0-1 day',
    alternatives: {
      RRPONTTLD: 'Total securities sold in ON RRP, daily, billions, from 2003-02-07',
      WLRRAL: 'H.4.1 Reverse Repurchase Agreements Wednesday level, millions, weekly, from 2002-12-18. Includes foreign official/international RRP pool, so NOT equal to ON RRP facility.',
    },
    notes: 'Decide and document ON RRP vs total H.4.1 reverse repos. Values are tiny in late 2026 (~0.5bn).',
  },
  {
    key: 'us_tga',
    displayName: 'US Treasury General Account',
    institution: 'US Treasury',
    provider: 'FRED',
    providerSeriesId: 'WDTGAL',
    title: 'Liabilities and Capital: Liabilities: Deposits with F.R. Banks, Other Than Reserve Balances: U.S. Treasury, General Account: Wednesday Level',
    sourceUrl: 'https://fred.stlouisfed.org/series/WDTGAL',
    originalSource: 'Board of Governors, H.4.1',
    nativeCurrency: 'USD',
    nativeUnit: 'millions',
    conversionToBillions: 0.001,
    nativeFrequency: 'weekly (as of Wednesday)',
    coverageStart: '2002-12-18',
    api: 'FRED API / fredgraph.csv?id=WDTGAL',
    licensing: 'FRED ToS',
    releaseSchedule: 'Same H.4.1 release as WALCL (Thursday)',
    alternatives: {
      WTREGEN: 'Same account, WEEK AVERAGE (weekly ending Wednesday), millions, from 2002-12-18. Do not mix with the Wednesday-level WALCL.',
      daily_official: {
        provider: 'US Treasury FiscalData, Daily Treasury Statement',
        url: 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/dts/operating_cash_balance',
        unit: 'millions USD',
        frequency: 'daily',
        start: '2005-10-03',
        key_required: false,
        verified_match: 'DTS opening TGA on 2026-12-03 = 944665 = WDTGAL for 2026-12-02',
        lag: 'published the next business day (T+1)',
      },
    },
    notes: 'The spec daily/weekly design means TGA/RRP can be daily while Fed assets are weekly. As-of alignment is needed.',
  },
  {
    key: 'boj_total_assets',
    displayName: 'Bank of Japan Total Assets',
    institution: 'Bank of Japan',
    provider: 'BOJ Time-Series Data Search API',
    providerSeriesId: "BS01'MABJMTA (API: db=BS01, code=MABJMTA)",
    title: 'Bank of Japan Accounts/Assets/Total (Assets, or Liabilities and Net Assets)',
    sourceUrl: 'https://www.stat-search.boj.or.jp/',
    originalSource: 'Bank of Japan',
    nativeCurrency: 'JPY',
    nativeUnit: '100 million yen',
    conversionToBillions: 'value*0.1 = JPY bn',
    nativeFrequency: 'monthly (end of period)',
    coverageStart: '1998-04',
    api: 'GET https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=csv&lang=en&db=BS01&code=MABJMTA&startDate=199804 (no key). Metadata: .../api/v1/getMetadata?lang=en&db=BS01',
    licensing: 'Free, no key. API use notice: https://www.boj.or.jp/en/statistics/outline/notice_2026/not260218a.htm',
    releaseSchedule: 'Month-end value published ~3 days after month-end. Site refreshes at ~9:00/12:00/15:00 JST on business days.',
    fred_mirror: 'JPNASSETS (units 100 Million Yen, monthly end of period, from 1998-04-01; identical to BOJ API)',
    notes: 'Monthly only. Daily or weekly views must carry forward the month-end value and label it stale.',
  },
  {
    key: 'pboc_total_assets',
    displayName: 'PBOC Total Assets',
    institution: "People's Bank of China",
    provider: 'PBOC Statistics Dept (Balance Sheet of Monetary Authority)',
    providerSeriesId: 'No API code. Row label "Total Assets" / 总资产 in the table "Balance Sheet of Monetary Authority".',
    sourceUrl: 'http://www.pbc.gov.cn/diaochatongjisi/116219/116319/2026ntjsj/hbtjgl/index.html',
    originalSource: "People's Bank of China",
    nativeCurrency: 'CNY',
    nativeUnit: '100 million yuan',
    conversionToBillions: 'value*0.1 = CNY bn',
    nativeFrequency: 'monthly (month-end stock)',
    coverageStart: 'Official site: yearly pages verified for 2015-2026. CEIC reports data from Jan 2002.',
    api: 'No API. Scrape the yearly index page for the "Balance Sheet of Monetary Authority" row htm/xls link. htm served in GBK encoding. Third-party CSV: https://macrodatahub.com/zh/data/pboc-balance-sheet-561 (not official).',
    licensing: 'Copyright PBOC, no explicit open-data license found. Treat as publicly available but check terms.',
    releaseSchedule: 'About 10th-15th of the following month, alongside monthly financial statistics report.',
    notes: 'Fragile HTML scrape, so the spec requires documenting it as a non-API method. Layout/units stable across verified 2022-2026 PDFs.',
  },
  {
    key: 'boe_total_assets',
    displayName: 'Bank of England Total Assets',
    institution: 'Bank of England',
    provider: 'BoE Statistical Interactive Database (IADB)',
    providerSeriesId: 'RPQB75A (quarterly total); RPWB75A (weekly legacy, discontinued 2014-09-24); weekly components post-2014',
    title: 'Central Bank assets/liabilities total',
    sourceUrl: 'https://www.bankofengland.co.uk/weekly-report/balance-sheet-and-weekly-report',
    originalSource: 'Bank of England',
    nativeCurrency: 'GBP',
    nativeUnit: 'millions',
    conversionToBillions: 0.001,
    nativeFrequency: 'weekly (as at Wednesday close) for components; quarterly for full total',
    coverageStart: 'RPQB75A: 2013-09-30; RPWB75A: 2006-05-24 to 2014-09-24; weekly components: 2013-09-25 onward',
    api: 'CSV: https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=01/Jan/2013&Dateto=now&SeriesCodes=RPQB75A&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N. Browser-like User-Agent advisable.',
    licensing: 'UK Open Government Licence for Database; selected exchange-rate series excluded (third-party licensed). Balance-sheet series not excluded.',
    releaseSchedule: 'Weekly report published every Thursday. Consolidated balance sheet quarterly with multi-month lag.',
    notes: 'Weekly total assets must be constructed from components and labelled as estimate, or quarterly official total used. Splice RPWB75A (to 2014-09) with component sum. APF loan, not APF gilts, is the asset line. Do not use FRED BOEBSTAUKA.',
    alternatives: {
      weekly_components: [
        'RPWB67A (one-week reverse repos / short-term repo)',
        'RPWZ4TJ (indexed long-term repo)',
        'RPWZ4TK (contingent term repo facility)',
        'RPWZOQ4 (TFSME)',
        'RPWZ4TL (sterling bond holdings)',
        'RPWZ4TM (loan to Asset Purchase Facility)',
        'RPWZOI7 (APF temporary long-dated gilt purchases)',
        'RPWZ4TN (foreign currency reserve assets)',
      ],
    },
  },
  {
    key: 'ecb_total_assets',
    displayName: 'ECB Total Assets',
    institution: 'ECB / Eurosystem',
    provider: 'ECB Data Portal (SDMX 2.1 REST)',
    providerSeriesId: 'ILM.W.U2.C.T000000.Z5.Z01',
    title: 'Eurosystem consolidated statement: Total assets/liabilities, Euro area (changing composition), Weekly, end of period',
    sourceUrl: 'https://data.ecb.europa.eu/data/datasets/ILM/ILM.W.U2.C.T000000.Z5.Z01',
    originalSource: 'European Central Bank',
    nativeCurrency: 'EUR',
    nativeUnit: 'millions',
    conversionToBillions: 0.001,
    nativeFrequency: 'weekly (end of period, Friday)',
    coverageStart: 'W53 1998 (ECB portal); FRED ECBASSETSW starts 1999-01-01',
    api: 'https://data-api.ecb.europa.eu/service/data/ILM/W.U2.C.T000000.Z5.Z01?format=csvdata[&startPeriod=1998-12-31] (no key; Accept: text/csv). FRED mirror: ECBASSETSW (millions EUR, weekly, from 1999-01-01).',
    licensing: 'ECB statistics reusable with source acknowledgement; FRED copy carries "reprinted with permission" notice.',
    releaseSchedule: 'Weekly consolidated financial statement as at Friday, published following Tuesday (~4 days lag).',
    notes: "'Changing composition' series: composition changes with euro area enlargement. Also available: monthly FRED ECBASSETS (discontinued).",
  },
];

export const FX_REGISTRY: FxSeriesMetadata[] = [
  {
    pair: 'USD/JPY',
    id: 'DEXJPUS',
    quote: 'JPY per 1 USD',
    usdValueOfOneLocal: '1/rate',
    start: '1971-01-04',
    latest: '2026-11-23 = 159.28',
    url: 'https://fred.stlouisfed.org/series/DEXJPUS',
  },
  {
    pair: 'USD/CNY',
    id: 'DEXCHUS',
    quote: 'CNY per 1 USD',
    usdValueOfOneLocal: '1/rate',
    start: '1981-01-02',
    latest: '2026-11-23 = 6.6643',
    url: 'https://fred.stlouisfed.org/series/DEXCHUS',
  },
  {
    pair: 'GBP/USD',
    id: 'DEXUSUK',
    quote: 'USD per 1 GBP',
    usdValueOfOneLocal: 'rate',
    start: '1971-01-04',
    latest: '2026-11-23 = 1.3023',
    url: 'https://fred.stlouisfed.org/series/DEXUSUK',
  },
  {
    pair: 'EUR/USD',
    id: 'DEXUSEU',
    quote: 'USD per 1 EUR',
    usdValueOfOneLocal: 'rate',
    start: '1999-01-04',
    latest: '2026-11-23 = 1.0894',
    url: 'https://fred.stlouisfed.org/series/DEXUSEU',
  },
];

export const UNIT_NORMALIZATION: Record<string, string> = {
  WALCL: 'millions USD -> /1000 for bn',
  WDTGAL: 'millions USD -> /1000',
  RRPONTSYD: 'already billions USD',
  'boj MABJMTA': '100 million JPY -> *0.1 = JPY bn',
  'pboc Total Assets': '100 million CNY -> *0.1 = CNY bn',
  boe: 'millions GBP -> /1000',
  ecb: 'millions EUR -> /1000',
};

export function getSeriesByKey(key: string): SeriesMetadata | undefined {
  return SERIES_REGISTRY.find((s) => s.key === key);
}

export function getFxByPair(pair: string): FxSeriesMetadata | undefined {
  return FX_REGISTRY.find((f) => f.pair === pair);
}

export const COMPONENT_KEYS = [
  'fed_total_assets',
  'boj_total_assets',
  'pboc_total_assets',
  'boe_total_assets',
  'ecb_total_assets',
] as const;

export const DEDUCTION_KEYS = ['fed_on_rrp', 'us_tga'] as const;

export type ComponentKey = (typeof COMPONENT_KEYS)[number];
export type DeductionKey = (typeof DEDUCTION_KEYS)[number];