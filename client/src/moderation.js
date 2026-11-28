export const MODERATION_PLACEHOLDER = "Hidden by family-friendly filter";
export const MODERATION_FALLBACK_MESSAGE = "Please use family-friendly language for this field.";

export function moderationMessage(error) {
  if (!error) return "";
  if (typeof error.code === "string" && error.code.startsWith("content_moderation.")) {
    return error.message || MODERATION_FALLBACK_MESSAGE;
  }
  return error.message || "";
}

export function isModerationError(error, field) {
  if (!error || typeof error.code !== "string" || !error.code.startsWith("content_moderation.")) {
    return false;
  }
  return !field || error.field === field;
}

export function moderationErrorFor(error, field) {
  return isModerationError(error, field) ? moderationMessage(error) : "";
}

export async function precheckContent(field, value, check) {
  if (typeof value !== "string" || !value.trim()) return null;
  const result = await check(field, value);
  if (!result || result.allowed) return null;
  return {
    field: result.field || field,
    code: result.code || "content_moderation.blocked",
    message: moderationMessage(result),
  };
}

export function maskModeratedText(value, flagged, placeholder = MODERATION_PLACEHOLDER) {
  return flagged ? placeholder : value;
}
