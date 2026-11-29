export const DEFAULT_SPEECH_RATE = 1;
export const MIN_SPEECH_RATE = 0.5;
export const MAX_SPEECH_RATE = 1.5;

let activeTaskId = null;

function synthesisFor(options) {
  if (options.synthesis !== undefined) return options.synthesis;
  if (typeof window === "undefined") return null;
  return window.speechSynthesis || null;
}

function utteranceFor(options) {
  if (options.Utterance !== undefined) return options.Utterance;
  if (typeof window === "undefined") return null;
  return typeof window.SpeechSynthesisUtterance === "function"
    ? window.SpeechSynthesisUtterance
    : null;
}

export function isSpeechSupported() {
  return typeof window !== "undefined" &&
    typeof window.speechSynthesis?.speak === "function" &&
    typeof window.SpeechSynthesisUtterance === "function";
}

export function normalizeSpeechRate(value) {
  const rate = Number(value);
  if (!Number.isFinite(rate) || rate < MIN_SPEECH_RATE || rate > MAX_SPEECH_RATE) {
    return DEFAULT_SPEECH_RATE;
  }
  return rate;
}

export function buildSpeechText(task) {
  const name = typeof task?.name === "string" ? task.name.trim() : "";
  const description = typeof task?.description === "string" ? task.description.trim() : "";
  return [name, description].filter(Boolean).join(". ");
}

export function cancelTaskSpeech(taskId = null, options = {}) {
  if (taskId !== null && activeTaskId !== taskId) return false;
  activeTaskId = null;
  const synthesis = synthesisFor(options);
  if (typeof synthesis?.cancel === "function") synthesis.cancel();
  return true;
}

export function speakTask(task, options = {}) {
  const synthesis = synthesisFor(options);
  const Utterance = utteranceFor(options);
  if (typeof synthesis?.speak !== "function" || typeof Utterance !== "function") return null;

  cancelTaskSpeech(null, options);
  const text = buildSpeechText(task);
  if (!text) return null;

  const utterance = new Utterance(text);
  utterance.rate = normalizeSpeechRate(options.rate);
  const id = options.taskId ?? task?.id ?? null;
  activeTaskId = id;
  utterance.onend = () => {
    if (activeTaskId === id) activeTaskId = null;
  };
  utterance.onerror = () => {
    if (activeTaskId === id) activeTaskId = null;
  };
  synthesis.speak(utterance);
  return utterance;
}
