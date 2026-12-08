import { isDatabaseConnectionError } from './errors';

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function retryDatabaseOperation<T>(
  operationName: string,
  operation: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isDatabaseConnectionError(error) || attempt >= maxRetries) throw error;
      console.warn(
        `${operationName} lost its database connection; retrying (${attempt + 1}/${maxRetries})`
      );
      await wait(500 * (attempt + 1));
    }
  }

  throw new Error(`${operationName} retry loop exited unexpectedly`);
}
