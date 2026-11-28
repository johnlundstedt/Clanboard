import { useCallback, useState } from "react";
import { checkContent } from "./api.js";
import { moderationErrorFor, precheckContent } from "./moderation.js";

export function useModerationField(field, checker = checkContent) {
  const [error, setError] = useState("");

  const check = useCallback(
    async (value) => {
      let issue = null;
      try {
        issue = await precheckContent(field, value, checker);
      } catch {
        return;
      }
      setError(issue?.message || "");
      if (issue) throw issue;
    },
    [checker, field]
  );

  const capture = useCallback(
    (err) => {
      const message = moderationErrorFor(err, field) || err?.message || "Unable to save this change.";
      setError(message);
      return err;
    },
    [field]
  );

  return { error, setError, check, capture };
}
