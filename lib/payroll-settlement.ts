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

/** Priced lines must account for every payroll hour in the same direction: a reversal needs negative hours.
 * Ledger hours keep six decimals, so a gap below one 0.0001 hour unit is rounding, not a missing price. */
export function linesCoverHours(lines: readonly { hours?: unknown }[], hours: number) {
  const covered = lines.reduce((sum, line) => sum + Number(line.hours), 0);
  return hours === 0 || Math.round((covered - hours) * Math.sign(hours) * 1e6) > -100;
}

/** Lesson ledger lines add up to the payable total, so an excess means a missing reversal. So does any net reversal.
 * Older manual rows may list each student of a group lesson and exceed the teacher total. */
export function linesMatchPayable(lines: readonly { hours?: unknown }[], hours: number, source: unknown) {
  if (source !== "lesson-occurrence-ledger" && hours >= 0) return linesCoverHours(lines, hours);
  return Math.abs(Math.round((lines.reduce((sum, line) => sum + Number(line.hours), 0) - hours) * 1e6)) < 100;
}

export type PayrollDetailRate = Readonly<{ sourceKey: string; hours: number; rate: number }>;

export function validDetailRates(value: unknown, lines: readonly { sourceKey?: unknown }[]): value is PayrollDetailRate[] {
  if (!Array.isArray(value) || value.length > lines.length) return false;
  const keys = new Set(lines.map((line) => line.sourceKey));
  return value.every((entry) => entry && typeof entry.sourceKey === "string" && keys.delete(entry.sourceKey)
    && validPriceUnits(entry) && Object.keys(entry).every((key) => ["sourceKey", "rate", "hours"].includes(key)));
}

function validPriceUnits(entry: PayrollDetailRate) {
  return typeof entry.rate === "number" && entry.rate > 0 && entry.rate < 1e9 && Number.isSafeInteger(scaled(entry.rate, 100))
    && typeof entry.hours === "number" && entry.hours > 0 && Number.isSafeInteger(scaled(entry.hours, 10000));
}

export function detailRatesMatch(rates: readonly PayrollDetailRate[], groups: readonly {
  sourceKey: string; hours: number | null; excluded: boolean;
}[]) {
  const hours = new Map(groups.filter((g) => !g.excluded).map((g) => [g.sourceKey, g.hours]));
  return rates.every((entry) => hours.get(entry.sourceKey) === entry.hours && hours.delete(entry.sourceKey));
}

export function detailPrice(pay: { hourlyRate: number; detailRates?: readonly PayrollDetailRate[] }, key?: string) {
  return pay.detailRates?.find((entry) => entry.sourceKey === key)?.rate ?? pay.hourlyRate;
}

/** Four decimal places for role hours and whole cents for rates. Round once per teacher. */
export function payrollSettlement(sourceHours: number, rate: number, adjustment?: PayrollHourAdjustment,
  rates: readonly PayrollDetailRate[] = []) {
  if (adjustment !== undefined && (!validHourAdjustment(adjustment) || sourceHours <= 0 || rate < 0 || rates.length)) return null;
  const units = scaled(sourceHours, 10000) + (adjustment ? scaled(adjustment.hours, 10000) : 0);
  let remaining = units, product = 0;
  for (const entry of rates) {
    const quantity = scaled(entry.hours, 10000);
    if (!(quantity > 0) || !(entry.rate > 0)) return null;
    remaining -= quantity;
    product += quantity * scaled(entry.rate, 100);
  }
  product += remaining * scaled(rate, 100);
  if (sourceHours < 0 || rate < 0 || remaining < 0 || !Number.isSafeInteger(units)
    || !Number.isSafeInteger(product + 5000)) return null;
  return { hours: units / 10000, amount: rate ? Math.floor((product + 5000) / 10000) / 100 : 0 };
}
