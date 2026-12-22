export interface RateLimitOptions {
  maxEvents: number;
  windowMs: number;
}

/**
 * Cria um limitador de janela fixa por socket que diz se mais um evento pode ser processado.
 */
export function createRateLimiter(
  options: RateLimitOptions,
  now: () => number = Date.now
): () => boolean {
  let windowStart = now();
  let count = 0;

  return () => {
    const current = now();
    if (current - windowStart >= options.windowMs) {
      windowStart = current;
      count = 0;
    }
    count += 1;
    return count <= options.maxEvents;
  };
}
