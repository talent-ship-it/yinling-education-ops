import assert from "node:assert/strict";
import test from "node:test";

import { createPayrollWriteGuard } from "@/lib/payroll-month";
import { PAYROLL_SAVE_BATCH_SIZE, PayrollSaveUnconfirmed, savePayrollInBatches, staleReceiptError, withoutSaved } from "@/lib/payroll-save-batches";
import { matchesCommittedSharedPayload } from "@/lib/shared-state-recovery";

const edits = new Map(Array.from({ length: 97 }, (_, index) => [`T${index}`, index] as const));

test("every edit is saved once, in order, and leaves the unsaved list only after its write succeeds", async () => {
  const log: string[] = [];
  const written: string[] = [];
  let left = new Map(edits);
  await savePayrollInBatches(edits, async (part) => {
    assert.ok(part.size <= PAYROLL_SAVE_BATCH_SIZE);
    await Promise.resolve();
    written.push(...part.keys());
    log.push("write");
  }, (part) => {
    left = withoutSaved(left, part);
    assert.equal(left.size, edits.size - written.length);
    log.push("saved");
  });
  assert.deepEqual(written, [...edits.keys()]);
  assert.equal(left.size, 0);
  assert.deepEqual(log, Array.from({ length: 7 }, () => ["write", "saved"]).flat());
});

test("a failed write stops the save and keeps every unconfirmed edit for a retry", async () => {
  let remaining = new Map(edits);
  let writes = 0;
  const failSecond = async () => { if (++writes === 2) throw new Error("stopped"); };
  await assert.rejects(savePayrollInBatches(edits, failSecond, (part) => { remaining = withoutSaved(remaining, part); }), /已保存 15 位，其余 82 位未保存：stopped/u);
  assert.equal(writes, 2);
  assert.deepEqual([...remaining], [...edits].slice(15));
  await savePayrollInBatches(remaining, failSecond, (part) => { remaining = withoutSaved(remaining, part); });
  assert.equal(remaining.size, 0);
});

test("a first failure keeps its original error", async () => {
  const error = new Error("first");
  await assert.rejects(savePayrollInBatches(edits, async () => { throw error; }, () => assert.fail()), (e) => e === error);
});

test("a lost receipt is reported apart from saved and unsent edits", async () => {
  let writes = 0;
  const lose = async () => { if (++writes === 2) throw new PayrollSaveUnconfirmed("lost"); };
  await assert.rejects(savePayrollInBatches(edits, lose, () => {}), /已确认保存 15 位，15 位结果待确认，67 位未保存：lost/u);
  await assert.rejects(savePayrollInBatches(new Map([["T0", 1]]), async () => { throw new PayrollSaveUnconfirmed("lost"); }, () => assert.fail()),
    /已确认保存 0 位，1 位结果待确认，0 位未保存：lost/u);
});

test("a draft changed after it was sent stays unsaved", () => {
  const sent = { rate: 71 }, changed = { rate: 177 };
  assert.deepEqual([...withoutSaved(new Map([["A", sent], ["B", changed]]), new Map([["A", sent], ["B", sent]]))], [["B", changed]]);
});

test("a failed write leaves the guard idle but not ready, and a running write is not idle", async () => {
  const guard = createPayrollWriteGuard();
  const running = guard.commit(async () => { throw new Error("stopped"); });
  assert.equal(guard.idle(), false);
  await assert.rejects(running);
  assert.deepEqual([guard.idle(), guard.ready()], [true, false]);
  await guard.commit(async () => 1);
  assert.equal(guard.ready(), true);
});

test("a late confirmation clears only its own failed attempt", async () => {
  const guard = createPayrollWriteGuard();
  const sent: number[] = [];
  const fail = () => assert.rejects(guard.commit(async (attempt) => { sent.push(attempt); throw new Error("lost"); }));
  await fail();
  await fail();
  guard.confirm(sent[0]!);
  assert.equal(guard.ready(), false);
  guard.confirm(sent[1]!);
  assert.equal(guard.ready(), true);
});

test("an undo queued at once does not take over the attempt of the write before it", async () => {
  const guard = createPayrollWriteGuard();
  let sent = 0;
  const write = guard.commit(async (attempt) => { sent = attempt; throw new Error("lost"); });
  const undo = guard.commit(async () => assert.fail(), "undo");
  await Promise.all([assert.rejects(write, /lost/u), assert.rejects(undo, /锁定尚未撤销/u)]);
  assert.equal(sent, 1);
  guard.confirm(sent);
  assert.equal(guard.ready(), false);
});

test("only payroll treats an overtaken receipt as unconfirmed", () => {
  assert.ok(staleReceiptError("payroll") instanceof PayrollSaveUnconfirmed);
  assert.equal(staleReceiptError("tasks") instanceof PayrollSaveUnconfirmed, false);
});

test("a recovered payroll payload matches regardless of key order, but not different values", () => {
  const sent = [{ id: "P1", amount: 1, bankBsb: undefined }];
  assert.equal(matchesCommittedSharedPayload("payroll", [{ amount: 1, id: "P1" }], sent), true);
  assert.equal(matchesCommittedSharedPayload("payroll", [{ amount: 2, id: "P1" }], sent), false);
});
