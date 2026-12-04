export function clanStatusNotice(status) {
  if (!status) return null;
  if (!status.read_only && status.billing_status !== "past_due" && status.billing_status !== "canceled") {
    return null;
  }

  const expired = status.read_only_reason === "trial_expired";
  const billing = status.read_only_reason === "billing_status";
  const title = expired
    ? "Trial expired"
    : billing
      ? status.billing_status === "canceled"
        ? "Subscription canceled"
        : "Payment past due"
      : status.read_only
        ? "Clan suspended"
        : "Payment past due";

  return {
    title,
    message: status.message || "Payment is past due. Update billing to keep full access.",
    urgent: !!status.read_only,
    needsBilling: expired || billing,
    canSelfManageBilling: status.upgrade_path === "checkout",
  };
}
