import assert from "node:assert/strict";
import {
  maskModeratedText,
  moderationErrorFor,
  moderationMessage,
  precheckContent,
} from "../src/moderation.js";

assert.equal(maskModeratedText("Dentist", false), "Dentist");
assert.equal(
  maskModeratedText("Dentist", true),
  "Hidden by family-friendly filter"
);

const descriptor = {
  field: "name",
  code: "content_moderation.blocked",
  message: "Please use family-friendly language for this field.",
};
assert.equal(moderationErrorFor(descriptor, "name"), descriptor.message);
assert.equal(moderationErrorFor(descriptor, "description"), "");
assert.equal(moderationMessage({ code: "other", message: "Failed" }), "Failed");

assert.equal(
  await precheckContent("name", "friendly", async () => ({ allowed: true })),
  null
);
assert.deepEqual(await precheckContent("name", "D4MN", async () => descriptor), {
  field: "name",
  code: "content_moderation.blocked",
  message: descriptor.message,
});

console.log("moderation helpers verified");
