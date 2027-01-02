import { structurallyEqual } from "./concurrent-payload-merge";
import { fetchJsonWithTimeout, type SharedStateFetch, type SharedStateRow } from "./shared-state-recovery";

export class PayrollWriteConflict extends Error {
  constructor(message: string, readonly hasCurrent: boolean) {
    super(message);
  }
}

export function payrollWriteRejection<T>(
  status: number,
  body: { current?: SharedStateRow<T>; accessChanged?: boolean; error?: string },
  sentVersion: number,
  version: number,
  confirmed: T,
) {
  if (status === 401 || status === 403 || body.accessChanged) {
    return { current: null, error: new PayrollWriteConflict("薪资访问权限已变化，请刷新后核对。", false) };
  }
  if (status !== 409) return null;
  const row = body.current;
  const valid = row?.entity === "payroll" && Array.isArray(row.payload)
    && Number.isSafeInteger(row.version) && row.version >= sentVersion;
  // A poll can overtake the PUT. Never roll it back or trust divergent data at the same version.
  const hasCurrent = valid && (row.version !== version || structurallyEqual(row.payload, confirmed));
  return {
    current: valid && row.version > version ? row : null,
    error: new PayrollWriteConflict(body.error || "薪资保存冲突", hasCurrent),
  };
}

class PayrollUndoDeferredError extends Error {
  readonly name = "PayrollUndoDeferredError";
}

export function payrollUndoFailure(error: unknown, validateLocks: () => void) {
  if (error instanceof PayrollUndoDeferredError || (error instanceof PayrollWriteConflict && error.hasCurrent)) {
    try {
      validateLocks();
    } catch {
      return { retry: false, message: "薪资资料已更新，不能撤销旧的锁定。请重新核对当前记录。" };
    }
    return {
      retry: true,
      message: error instanceof PayrollUndoDeferredError ? error.message : "保存冲突，锁定尚未撤销。请核对后重试。",
    };
  }
  return { retry: false, message: error instanceof Error ? `撤销失败：${error.message}` : "撤销薪资锁定失败" };
}

/** Only an undo can wait behind a write. Its callback must check the latest lock receipts. */
export function createPayrollWriteGuard() {
  let pending: Promise<unknown> | undefined;
  let undoPending = false;
  let failed = false;
  let attempts = 0;
  return {
    ready: () => !pending && !failed,
    idle: () => !pending,
    /** Clears a failure once the server proves that same attempt was saved. */
    confirm(attempt: number) {
      if (!pending && attempt === attempts) failed = false;
    },
    async commit<T>(save: (attempt: number) => Promise<T>, intent: "write" | "undo" = "write") {
      if (pending && (intent !== "undo" || undoPending)) throw new Error("薪资正在保存，请稍后重试。");
      const attempt = attempts += 1;
      const request = (pending ?? Promise.resolve()).then(() => save(attempt), (error: unknown) => {
        if (error instanceof PayrollWriteConflict) throw error;
        throw new PayrollUndoDeferredError("上一笔薪资保存未确认，锁定尚未撤销。请核对后重试。");
      });
      pending = request;
      undoPending = intent === "undo";
      try {
        const receipt = await request;
        failed = false;
        return receipt;
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        if (pending === request) pending = undefined;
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
