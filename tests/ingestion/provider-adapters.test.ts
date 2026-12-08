import { aggregateBoeComponentObservations, parseBoeDate } from '@/lib/sources/boe';
import { fetchFredSeries } from '@/lib/sources/fred';
import { findBalanceSheetLink, parsePbocHtmlTable } from '@/lib/sources/pboc';

describe('FRED adapter', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses the public CSV endpoint when the configured API key is invalid', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('observation_date,WALCL\n2026-12-02,6737773\n', { status: 200 })
    );
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const observations = await fetchFredSeries('WALCL', 'invalid-key');

    expect(observations).toEqual([{ date: '2026-12-02', value: '6737773' }]);
    expect(String(fetchMock.mock.calls[0][0])).toContain('fredgraph.csv?id=WALCL');
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('user-agent')).toContain('GNLT/1.0');
    expect(console.warn).toHaveBeenCalledWith(
      'FRED_API_KEY has an invalid format; using the public CSV endpoint.'
    );
  });

  it('uses the public CSV endpoint when no API key is configured', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('observation_date,WALCL\n2026-12-02,6737773\n', { status: 200 })
    );

    await fetchFredSeries('WALCL');

    expect(String(fetchMock.mock.calls[0][0])).toContain('fredgraph.csv?id=WALCL');
  });
});

describe('BoE adapter', () => {
  it('parses the IADB date formats and rejects invalid calendar dates', () => {
    expect(parseBoeDate('02 Dec 2026')).toEqual(new Date('2026-12-02T00:00:00.000Z'));
    expect(parseBoeDate('02/Dec/2026')).toEqual(new Date('2026-12-02T00:00:00.000Z'));
    expect(parseBoeDate('2026-12-02')).toEqual(new Date('2026-12-02T00:00:00.000Z'));
    expect(() => parseBoeDate('31/Feb/2026')).toThrow('Invalid BoE date');
  });

  it('sums component series by observation date and surfaces invalid values', () => {
    const result = aggregateBoeComponentObservations([
      { date: '02 Dec 2026', value: '100', seriesCode: 'RPWB67A' },
      { date: '02/Dec/2026', value: '25.5', seriesCode: 'RPWZ4TJ' },
      { date: '09 Dec 2026', value: 'invalid', seriesCode: 'RPWB67A' },
    ], ['RPWB67A', 'RPWZ4TJ']);

    expect(result.observations).toEqual([{
      date: '2026-12-02',
      value: '125.5',
      seriesCode: 'weekly_components:RPWB67A+RPWZ4TJ',
    }]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('Invalid BoE value for RPWB67A on 09 Dec 2026');
  });
});

describe('PBOC adapter', () => {
  it('finds the attachment following the balance-sheet label', () => {
    expect(findBalanceSheetLink(
      '<h2>Balance Sheet of&nbsp; Monetary Authority</h2><a href="/report/balance-sheet.htm">htm</a>',
      'https://www.pbc.gov.cn/annual/index.html'
    )).toBe('https://www.pbc.gov.cn/report/balance-sheet.htm');
  });

  it('parses month labels in chronological order and skips unpublished months', () => {
    const html = `
      <table>
        <tr><td>Item</td><td>2026.01</td><td>2026.02</td><td>2026.03</td></tr>
        <tr><td>总资产&nbsp; Total Assets</td><td>493,189.91</td><td>499862.79</td><td></td></tr>
      </table>
    `;

    expect(parsePbocHtmlTable(html, 2026)).toEqual([
      { period: '2026-01', value: '493189.91' },
      { period: '2026-02', value: '499862.79' },
    ]);
  });
});
