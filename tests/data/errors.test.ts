import { isDatabaseConnectionError } from '@/lib/data/errors';

describe('isDatabaseConnectionError', () => {
  it.each(['P1001', 'P1002', 'P1008', 'P1017'])('recognizes Prisma connection code %s', (code) => {
    expect(isDatabaseConnectionError(Object.assign(new Error('database operation failed'), { code }))).toBe(true);
  });

  it('recognizes connection failures without a Prisma error code', () => {
    expect(isDatabaseConnectionError(new Error("Can't reach database server"))).toBe(true);
    expect(isDatabaseConnectionError(new Error('Timed out fetching a new connection from the connection pool'))).toBe(true);
  });

  it('does not classify unrelated failures as database connection errors', () => {
    expect(isDatabaseConnectionError(new Error('Invalid observation value'))).toBe(false);
    expect(isDatabaseConnectionError('P1001')).toBe(false);
  });
});
