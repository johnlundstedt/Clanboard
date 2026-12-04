export const DEFAULT_SPEECH_RATE = 1;
export const MIN_SPEECH_RATE = 0.5;
export const MAX_SPEECH_RATE = 1.5;

export function normalizeSpeechRate(value: unknown): number {
  const rate = Number(value);
  if (!Number.isFinite(rate) || rate < MIN_SPEECH_RATE || rate > MAX_SPEECH_RATE) {
    return DEFAULT_SPEECH_RATE;
  }
  return rate;
}

export function clampSpeechRate(value: unknown): number {
  const rate = Number(value);
  if (!Number.isFinite(rate)) return DEFAULT_SPEECH_RATE;
  return Math.min(MAX_SPEECH_RATE, Math.max(MIN_SPEECH_RATE, rate));
}
