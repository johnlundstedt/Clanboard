import assert from "node:assert/strict";
import { clanStatusNotice } from "../src/status.js";

assert.equal(clanStatusNotice(null), null);
assert.equal(
  clanStatusNotice({ read_only: false, billing_status: "active", read_only_reason: null }),
  null
);

assert.deepEqual(
  clanStatusNotice({
    read_only: true,
    billing_status: "active",
    read_only_reason: "unverified",
    message: "Verify your email.",
    billing_email: "owner@example.com",
    upgrade_path: "verify_email",
  }),
  {
    title: "Verify your email",
    message: "Verify your email.",
    urgent: true,
    showResend: true,
    needsBilling: false,
    canSelfManageBilling: false,
  }
);

assert.equal(
  clanStatusNotice({
    read_only: true,
    billing_status: "active",
    read_only_reason: "trial_expired",
    message: "Trial ended.",
    upgrade_path: "checkout",
  }).title,
  "Trial expired"
);

assert.equal(
  clanStatusNotice({
    read_only: true,
    billing_status: "canceled",
    read_only_reason: "billing_status",
    message: "Canceled.",
    upgrade_path: "checkout",
  }).title,
  "Subscription canceled"
);

assert.equal(
  clanStatusNotice({
    read_only: false,
    billing_status: "past_due",
    read_only_reason: null,
    message: "Payment failed.",
    upgrade_path: "checkout",
  }).title,
  "Payment past due"
);

console.log("status banners verified");
