import { structurallyEqual } from "./concurrent-payload-merge";
import { fetchJsonWithTimeout, type SharedStateFetch } from "./shared-state-recovery";

/** All payroll edits, locks and undos share one explicit save queue. */
export function createPayrollWriteGuard() {
  let state: "ready" | "saving" | "failed" = "ready";
  return {
    ready: () => state === "ready",
    async commit<T>(save: () => Promise<T>) {
      if (state === "saving") throw new Error("薪资正在保存，请稍后重试。");
      state = "saving";
      try {
        const receipt = await save();
        state = "ready";
        return receipt;
      } catch (error) {
        state = "failed";
        throw error;
      }
    },
  };
}

/** A 409 can advance the version while retaining an uncommitted local lock. */
export async function loadCommittedPayrollForExport<T>(
  fetchImpl: SharedStateFetch,
  version: number,
  reviewed: readonly T[],
): Promise<readonly T[]> {
  const { response, body } = await fetchJsonWithTimeout<{ rows?: unknown }>(
    fetchImpl, "/api/app-state?entities=payroll", { cache: "no-store" },
  );
  const rows = body?.rows;
  const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  if (!response.ok || row?.entity !== "payroll" || !Number.isSafeInteger(version) || version < 1
    || row.version !== version || !Array.isArray(row.payload) || !structurallyEqual(row.payload, reviewed)) {
    throw new Error("薪资记录与服务器已保存的版本不一致，请刷新后重新核对。");
  }
  return row.payload;
}

export function previousMelbournePayrollMonth(now: Date) {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Melbourne",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("墨尔本月份无效。");
  }
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

export const PAYROLL_ABSENT_POLL_DELAY_MS = 60_000;
export const PAYROLL_ABSENT_ERROR_DELAY_MS = 120_000;

function isAvailableAbsentMonth(month: string, currentMonth: string, feed: { state: string; month: string } | null) {
  return month <= currentMonth && feed?.state === "absent" && feed.month === month;
}

export function canPollAbsentPayrollMonth(input: Readonly<{
  canView: boolean;
  active: string;
  month: string;
  currentMonth: string;
  feed: { state: string; month: string } | null;
  loading: boolean;
  syncing: boolean;
  exporting: boolean;
}>) {
  return input.canView && input.active === "payroll"
    && isAvailableAbsentMonth(input.month, input.currentMonth, input.feed)
    && !input.loading && !input.syncing && !input.exporting;
}

export function createPayrollAbsentMonthWake<TTimer>(input: Readonly<{
  wake: () => void;
  isHidden: () => boolean;
  now: () => number;
  schedule: (callback: () => void, delay: number) => TTimer;
  cancel: (timer: TTimer) => void;
}>) {
  let nextAllowedAt = input.now() + PAYROLL_ABSENT_POLL_DELAY_MS;
  let timer: TTimer | undefined;
  const clear = () => {
    if (timer !== undefined) input.cancel(timer);
    timer = undefined;
  };
  return {
    markStarted() {
      nextAllowedAt = input.now() + PAYROLL_ABSENT_POLL_DELAY_MS;
      clear();
    },
    markError() {
      nextAllowedAt = input.now() + PAYROLL_ABSENT_ERROR_DELAY_MS;
      clear();
    },
    resume() {
      clear();
      if (input.isHidden()) return;
      const remaining = nextAllowedAt - input.now();
      if (remaining <= 0) input.wake();
      else timer = input.schedule(() => {
        timer = undefined;
        if (!input.isHidden()) input.wake();
      }, remaining);
    },
    stop: clear,
  };
}
