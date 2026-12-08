import { fetchWithRetry } from '@/lib/sources/http';

describe('fetchWithRetry', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('retries transient server responses and returns the successful response', async () => {
    jest.useFakeTimers();
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const request = fetchWithRetry('https://example.test/data');
    await jest.runAllTimersAsync();
    const response = await request;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(response.status).toBe(200);
  });

  it('retries transient network failures and surfaces non-transient errors', async () => {
    jest.useFakeTimers();
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const request = fetchWithRetry('https://example.test/data');
    await jest.runAllTimersAsync();
    await expect(request).resolves.toMatchObject({ status: 200 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset().mockResolvedValue(new Response('bad request', { status: 400 }));
    const badRequest = await fetchWithRetry('https://example.test/data');
    expect(badRequest.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
