import { retryDatabaseOperation } from '@/lib/data/retry';

describe('retryDatabaseOperation', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('retries transient database connections and returns the successful result', async () => {
    jest.useFakeTimers();
    const operation = jest.fn()
      .mockRejectedValueOnce(Object.assign(new Error('database connection dropped'), { code: 'P1001' }))
      .mockResolvedValue('connected');
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const result = retryDatabaseOperation('test operation', operation);
    await jest.runAllTimersAsync();

    await expect(result).resolves.toBe('connected');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('does not retry unrelated errors', async () => {
    const failure = new Error('invalid data');
    const operation = jest.fn().mockRejectedValue(failure);

    await expect(retryDatabaseOperation('test operation', operation)).rejects.toBe(failure);
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
