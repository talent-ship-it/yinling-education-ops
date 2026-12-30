import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { mergeConcurrentPayload } from "../lib/concurrent-payload-merge";
import { undoPayrollLocks } from "../lib/payroll-lock-undo";
import { canPollAbsentPayrollMonth, createPayrollWriteGuard, loadCommittedPayrollForExport, createPayrollAbsentMonthWake, payrollUndoFailure, payrollWriteRejection, PayrollWriteConflict, previousMelbournePayrollMonth } from "../lib/payroll-month";

test("a local lock merged after a 409 cannot enter the salary workbook at the server version", async () => {
  const first = { id: "A", status: "需核对", amount: 40, bankAccount: "synthetic" };
  const second = { id: "B", status: "需核对", amount: 80, bankAccount: "synthetic" };
  const baseline = [first, second];
  const saved = [first, { ...second, paymentNote: "other tab" }];
  const merged = mergeConcurrentPayload(baseline, [{ ...first, status: "已锁定" }, second], saved);
  assert.equal(merged.conflicts, 0);
  assert.equal(merged.value[0].status, "已锁定");
  const row = { entity: "payroll", version: 4, payload: saved };
  const read = async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(url, "/api/app-state?entities=payroll");
    assert.equal(init?.cache, "no-store");
    return Response.json({ rows: [row] });
  };
  await assert.rejects(loadCommittedPayrollForExport(read, 4, merged.value), /薪资/);
  await assert.rejects(loadCommittedPayrollForExport(read, 3, saved), /薪资/);
  await assert.rejects(loadCommittedPayrollForExport(read, 4, [{ ...first, bankAccount: "other" }, saved[1]]), /薪资/);
  for (const rows of [[], [row, row], [{ ...row, entity: "students" }], [{ ...row, payload: null }]]) {
    await assert.rejects(loadCommittedPayrollForExport(async () => Response.json({ rows }), 4, saved), /薪资/);
  }
  await assert.rejects(loadCommittedPayrollForExport(async () => Response.json({ rows: [row] }, { status: 403 }), 4, saved), /薪资/);
  const confirmed = await loadCommittedPayrollForExport(read, 4, saved);
  assert.deepEqual(confirmed, saved);
  assert.notEqual(confirmed[0], saved[0]);
});

test("single and batch undo wait for an unrelated edit and use the latest confirmed rows", async () => {
  for (const count of [1, 2]) {
    const guard = createPayrollWriteGuard();
    const receipts = Array.from({ length: count }, (_, index) => {
      const before = { id: String(index), status: "可审核", note: "reviewed" };
      return { before, after: { ...before, status: "已锁定" } };
    });
    const other = { id: "other", status: "需核对", note: "saved edit" };
    let rows = receipts.map(({ after }) => after);
    const edit = Promise.withResolvers<void>();
    const undo = Promise.withResolvers<void>();
    const saving = guard.commit(async () => {
      await edit.promise;
      rows = [other, ...rows];
    });
    let attempted = 0;
    const reverting = guard.commit(async () => {
      attempted++;
      const next = undoPayrollLocks(rows, receipts);
      await undo.promise;
      rows = next;
    }, "undo");
    assert.equal(attempted, 0);
    edit.resolve();
    await saving;
    const exportableDuringUndo = guard.ready();
    undo.resolve();
    await reverting;
    assert.equal(exportableDuringUndo, false);
    assert.equal(attempted, 1);
    assert.deepEqual(rows, [other, ...receipts.map(({ before }) => before)]);
    assert.equal(guard.ready(), true);
  }
});

test("a queued undo is retryable after a failed edit and never runs twice", async () => {
  const guard = createPayrollWriteGuard();
  const edit = Promise.withResolvers<void>();
  const saving = guard.commit(() => edit.promise);
  let attempts = 0;
  const undo = () => guard.commit(async () => ++attempts, "undo");
  const queued = undo();
  await assert.rejects(undo(), /正在保存/);
  await assert.rejects(guard.commit(async () => "another edit"), /正在保存/);
  edit.reject(new Error("409"));
  await assert.rejects(saving, /409/);
  await assert.rejects(queued, { name: "PayrollUndoDeferredError" });
  assert.equal(attempts, 0);
  assert.equal(guard.ready(), false);
  assert.equal(await undo(), 1);
  assert.equal(guard.ready(), true);
});

test("a delayed 409 uses the newer polled payroll without applying the older response", () => {
  const before = { id: "a", status: "可审核", note: "reviewed" };
  const after = { ...before, status: "已锁定" };
  const other = { ...before, id: "b", note: "newer" };
  const latest = [after, other];
  const current = { entity: "payroll", version: 6, updated_at: "", updated_by: "", payload: [after, { ...other, note: "older" }] };
  const conflict = payrollWriteRejection(409, { current }, 5, 7, latest);
  assert.ok(conflict);
  assert.equal(conflict.current, null);
  const retry = (rows: typeof latest) => payrollUndoFailure(conflict.error, () => undoPayrollLocks(rows, [{ before, after }])).retry;
  assert.equal(retry(latest), true);
  assert.equal(retry([{ ...after, note: "replaced" }, other]), false);
  assert.equal(payrollWriteRejection(409, { current }, 5, 5, [after])?.current, current);
  assert.equal(payrollWriteRejection(409, { current }, 5, 6, latest)?.error.hasCurrent, false);
  assert.equal(payrollWriteRejection(409, {}, 5, 7, latest)?.error.hasCurrent, false);
  assert.equal(payrollWriteRejection(409, { current }, 7, 7, latest)?.error.hasCurrent, false);
  assert.equal(payrollWriteRejection(200, {}, 5, 5, latest), null);
});

test("permission loss rejects the write and queued undo without offering a retry", async () => {
  for (const status of [401, 403, 409]) {
    const current = { entity: "payroll", version: 6, payload: [], updated_at: "", updated_by: "" };
    const result = payrollWriteRejection(status, { current, accessChanged: status === 409 }, 5, 7, []);
    assert.ok(result);
    assert.equal(result.current, null);
    const guard = createPayrollWriteGuard();
    const saving = guard.commit(async () => { throw result.error; });
    const queued = guard.commit(async () => assert.fail("must not attempt undo"), "undo");
    for (const request of [saving, queued]) {
      await assert.rejects(request, (error) => {
        const failure = payrollUndoFailure(error, () => assert.fail("no accessible locks"));
        assert.match(failure.message, /权限/);
        return !failure.retry && error === result.error;
      });
    }
    assert.equal(guard.ready(), false);
  }
});

test("an undo PUT conflict offers a manual retry only for a complete unchanged lock set", async () => {
  const receipts = ["a", "b"].map((id) => {
    const before = { id, status: "可审核", note: "reviewed" };
    return { before, after: { ...before, status: "已锁定" } };
  });
  const other = { id: "c", status: "需核对", note: "remote edit" };
  const [a, b] = receipts.map((receipt) => receipt.after);
  const guard = createPayrollWriteGuard();
  let rows = [a, b];
  const undo = () => undoPayrollLocks(rows, receipts);
  const conflict = new PayrollWriteConflict("409", true);
  await assert.rejects(guard.commit(async () => {
    undo();
    rows = [other, b, a];
    throw conflict;
  }, "undo"), (error) => error === conflict);
  assert.equal(guard.ready(), false);
  assert.equal(payrollUndoFailure(conflict, undo).retry, true);
  assert.deepEqual(rows, [other, b, a]);
  for (const stale of [[a], [a, b, b], [a, { ...b, note: "changed" }]]) {
    assert.equal(payrollUndoFailure(conflict, () => undoPayrollLocks(stale, receipts)).retry, false);
  }
  assert.equal(payrollUndoFailure(new PayrollWriteConflict("access changed", false), undo).retry, false);
  assert.equal(payrollUndoFailure(new Error("unknown"), undo).retry, false);
  await guard.commit(async () => { rows = undo(); }, "undo");
  assert.deepEqual(rows, [other, receipts[1].before, receipts[0].before]);
  assert.equal(guard.ready(), true);
});

test("payroll writes block export while saving and after conflict until a successful retry", async () => {
  const guard = createPayrollWriteGuard();
  assert.equal(guard.ready(), true);
  const conflict = guard.commit(async () => { throw new Error("409"); });
  assert.equal(guard.ready(), false);
  await assert.rejects(guard.commit(async () => "duplicate"), /保存/);
  await assert.rejects(conflict, /409/);
  assert.equal(guard.ready(), false);
  assert.equal(await guard.commit(async () => "saved"), "saved");
  assert.equal(guard.ready(), true);
});

test("defaults to the previous Melbourne calendar month across UTC and year boundaries", () => {
  assert.equal(previousMelbournePayrollMonth(new Date("2026-09-30T13:59:00.000Z")), "2026-08");
  assert.equal(previousMelbournePayrollMonth(new Date("2026-09-30T14:01:00.000Z")), "2026-09");
  assert.equal(previousMelbournePayrollMonth(new Date("2026-12-31T13:01:00.000Z")), "2026-12");
  assert.equal(previousMelbournePayrollMonth(new Date("2027-01-01T00:00:00.000Z")), "2026-12");
});

test("payroll view keeps a manually selected month and exports the complete hours template", async () => {
  const source = await readFile(new URL("../app/operations-client.tsx", import.meta.url), "utf8");
  assert.match(source, /const activePayrollMonth = payrollMonthSelection \|\| previousMelbournePayrollMonth\(new Date\(\)\)/u);
  assert.match(source, /onChange=\{\(event\) => \{\s*setPayrollMonthSelection\(event\.target\.value\)/u);
  assert.match(source, /exportCurrentPayroll = async .* = "hours_complete", template\?: SalaryRates, review\?: SalaryReview\) =>/u);
  assert.match(source, /onClick=\{\(\) => void exportCurrentPayroll\(\)\}/u);
  assert.match(source, /downloadPayrollExcel\(\{[\s\S]*exportMode: mode,/u);
});

test("absent-month refresh is read-only and discards a response after month cleanup", async () => {
  const source = await readFile(new URL("../app/operations-client.tsx", import.meta.url), "utf8");
  const start = source.indexOf("if (!canPollAbsentPayrollMonth({");
  const end = source.indexOf("}, [active, activePayrollMonth, canViewPayroll", start);
  const refresh = source.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.match(refresh, /feed: jiaowubaoCompletedLessonFeed/u);
  assert.match(refresh, /loadAllJiaowubaoCompletedLessonPages\(\{ month: activePayrollMonth, signal \}\)/u);
  assert.match(refresh, /if \(signal\.aborted\) return;\s*setJiaowubaoCompletedLessonError\(false\);\s*setJiaowubaoCompletedLessonFeed\(feed\)/u);
  assert.match(refresh, /poller\.stop\(\)/u);
  assert.doesNotMatch(refresh, /syncJiaowubaoCompletedLessons|method:\s*"POST"/u);
});

test("absent-month refresh requires a non-future month, absent feed and idle payroll view", () => {
  const ready = {
    canView: true, active: "payroll", month: "2026-09", currentMonth: "2026-10",
    feed: { state: "absent", month: "2026-09" }, loading: false, syncing: false, exporting: false,
  };
  assert.equal(canPollAbsentPayrollMonth(ready), true);
  assert.equal(canPollAbsentPayrollMonth({ ...ready, month: "2026-10", feed: { state: "absent", month: "2026-10" } }), true);
  assert.equal(canPollAbsentPayrollMonth({ ...ready, month: "2026-10" }), false);
  assert.equal(canPollAbsentPayrollMonth({ ...ready, feed: { state: "complete", month: "2026-09" } }), false);
  assert.equal(canPollAbsentPayrollMonth({ ...ready, feed: { state: "absent", month: "2026-08" } }), false);
  assert.equal(canPollAbsentPayrollMonth({ ...ready, active: "schedule" }), false);
  assert.equal(canPollAbsentPayrollMonth({ ...ready, loading: true }), false);
  assert.equal(canPollAbsentPayrollMonth({ ...ready, syncing: true }), false);
  assert.equal(canPollAbsentPayrollMonth({ ...ready, exporting: true }), false);
});

test("a hidden in-flight read re-arms the remaining wait when the payroll page becomes visible", () => {
  let now = 0;
  let hidden = false;
  let wakeCount = 0;
  const timers = new Map<number, { callback: () => void; delay: number }>();
  let nextTimer = 0;
  const clock = createPayrollAbsentMonthWake({
    wake: () => { wakeCount += 1; },
    isHidden: () => hidden,
    now: () => now,
    schedule: (callback, delay) => {
      const id = ++nextTimer;
      timers.set(id, { callback: () => { timers.delete(id); callback(); }, delay });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    cancel: (timer) => { timers.delete(timer as unknown as number); },
  });
  now = 60_000;
  clock.markStarted();
  hidden = true;
  now = 65_000;
  hidden = false;
  clock.resume();
  assert.equal(wakeCount, 0);
  assert.equal(timers.get(1)?.delay, 55_000);
  now = 120_000;
  timers.get(1)?.callback();
  assert.equal(wakeCount, 1);
  clock.markError();
  now = 150_000;
  clock.resume();
  assert.equal(timers.get(2)?.delay, 90_000);
  clock.stop();
  assert.equal(timers.size, 0);
});
