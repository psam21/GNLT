const DATABASE_CONNECTION_ERROR_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017']);
const DATABASE_CONNECTION_ERROR_MESSAGE =
  /can't reach database server|connection (?:timed out|terminated|closed)|timed out fetching a new connection|server has closed the connection/i;

export function isDatabaseConnectionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
  return DATABASE_CONNECTION_ERROR_CODES.has(code) ||
    DATABASE_CONNECTION_ERROR_MESSAGE.test(error.message);
}
