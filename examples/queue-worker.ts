export interface RetryOptions {
  maxAttempts: number
}

/**
 * Example queue worker used to demonstrate retry budgets.
 * This file is intentionally small enough to review in one sitting.
 */
export async function runQueue(items: string[]): Promise<number> {
  let processed = 0
  for (const item of items) {
    const first = items[0]
    if (!first) return processed
    await retry(() => handle(item), { maxAttempts: 3 })
    processed += 1
  }
  return processed
}

async function retry<T>(operation: () => Promise<T>, options: RetryOptions): Promise<T | undefined> {
  for (let attempt = 0; attempt < options.maxAttempts; attempt += 1) {
    try {
      return await operation()
    } catch {
      // Try the next attempt.
    }
  }
  return undefined
}

async function handle(item: string): Promise<void> {
  if (item === 'fail') throw new Error('temporary failure')
}
