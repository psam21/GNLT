const RETRYABLE_STATUS_THRESHOLD = 500;

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= RETRYABLE_STATUS_THRESHOLD;
}

function isRetryableNetworkError(error: unknown): boolean {
  return error instanceof TypeError;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function fetchWithRetry(
  input: string | URL,
  init?: RequestInit,
  maxRetries = 2
): Promise<Response> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(input, init);
      if (attempt < maxRetries && isRetryableStatus(response.status)) {
        await response.body?.cancel();
        await wait(500 * (attempt + 1));
        continue;
      }
      return response;
    } catch (error) {
      if (attempt >= maxRetries || !isRetryableNetworkError(error)) throw error;
      await wait(500 * (attempt + 1));
    }
  }

  throw new Error('Fetch retry loop exited unexpectedly');
}
