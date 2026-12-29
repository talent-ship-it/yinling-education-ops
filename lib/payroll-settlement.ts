/** Original role hours and individual attendance records remain immutable. */
export type PayrollHourAdjustment = Readonly<{ hours: number; reason: string }>;

function scaled(value: number, scale: number) {
  const units = Math.round(value * scale);
  return Number.isSafeInteger(units) && units / scale === value ? units : NaN;
}

export function validHourAdjustment(value: unknown): value is PayrollHourAdjustment {
  if (typeof value !== "object" || !value || Array.isArray(value)) return false;
  const { hours, reason } = value as Partial<PayrollHourAdjustment>;
  return typeof hours === "number" && hours !== 0 && Number.isFinite(scaled(hours, 10000))
    && typeof reason === "string" && reason.trim().length > 0 && reason.length <= 200;
}

/** Tie each decision to the exact source and teacher mapping the operator has just reviewed. */
export function payrollAdjustmentReview(
  previous: PayrollHourAdjustment,
  adjustment: unknown,
  source: { sourceRevision?: unknown; sourceProjectionRevision?: unknown },
) {
  const retained = validHourAdjustment(adjustment)
    && previous.hours === adjustment.hours && previous.reason === adjustment.reason;
  const action = adjustment === undefined ? "cancel" : retained ? "keep" : "change";
  return { action, sourceRevision: source.sourceRevision, sourceProjectionRevision: source.sourceProjectionRevision };
}

/** Four decimal places for role hours and whole cents for rates. Round once per teacher. */
export function payrollSettlement(sourceHours: number, rate: number, adjustment?: PayrollHourAdjustment) {
  if (adjustment !== undefined && (!validHourAdjustment(adjustment) || sourceHours <= 0 || rate <= 0)) return null;
  const units = scaled(sourceHours, 10000) + (adjustment ? scaled(adjustment.hours, 10000) : 0);
  const product = units * scaled(rate, 100);
  if (sourceHours < 0 || rate < 0 || units < 0 || !Number.isSafeInteger(units)
    || !Number.isSafeInteger(product + 5000)) return null;
  return { hours: units / 10000, amount: Math.floor((product + 5000) / 10000) / 100 };
}
