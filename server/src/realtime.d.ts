export function setupRealtime(
  server: unknown,
  authenticate?: ((cookieHeader: string | null) => Promise<number | null>) | null
): void;
export function closeRealtime(): void;
export function broadcast(table: string, payload?: Record<string, unknown>): void;
