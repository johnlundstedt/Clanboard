export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

export function requireEmail(value: unknown, message: string): string {
  const email = normalizeEmail(value);
  if (!email) throw new Error(message);
  return email;
}
