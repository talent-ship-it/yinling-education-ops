import assert from "node:assert/strict";
import test from "node:test";
import { commitSheetEdits, initialSheetDraft, sheetIssues, conversionRates, sheetSelection, validSalaryAnnotations } from "../lib/payroll-sheet-editor";

const row = { teacherId: "t1", teacherName: "Teacher One", month: "2026-12", id: "row", source: "jiaowubao-completed-lessons",
  sourceHours: 1.5, sourceRevision: "one", sourceProjectionRevision: "two", status: "需核对", rateRange: [] as number[],
  lines: [{ sourceKey: "key", evidenceOnly: true }], amount: 0, lineCount: 1 };
const original = initialSheetDraft(row);
const draft = { ...original, rate: "25.55", currency: "AUD" as const, bankAccount: "00001234", bankBsb: "001200", branch: "School 1", verified: true,
  annotations: [{ sourceKey: "key", grade: "Y10", note: "check" }], tier: "senior" };
const edit = { original: row, sourceIndex: null, draft, branchRequired: true, excluded: 0 };
const version = { month: row.month, sourceRevision: "one", sourceProjectionRevision: "two", operator: "Approver" };

test("worksheet edits preserve evidence, require separate approval and reject a stale index or version", () => {
  const [updated] = commitSheetEdits([], [edit], version);
  assert.equal(updated.amount, 38.33);
  assert.equal(updated.status, "可审核");
  assert.equal(updated.branchReview?.reviewedBy, version.operator);
  assert.equal(updated.bankBsb, "001200");
  assert.equal(updated.lines, row.lines);
  assert.deepEqual(updated.annotations, draft.annotations);
  assert.throws(() => commitSheetEdits([row], [edit], version), /变化/);
  assert.throws(() => commitSheetEdits([], [edit], { ...version, month: "2026-11" }), /变化/);
  assert.throws(() => commitSheetEdits([], [edit], { ...version, sourceProjectionRevision: "different" }), /变化/);
  assert.throws(() => commitSheetEdits([], [{ ...edit, excluded: 1 }], version), /分校/);
  assert.throws(() => commitSheetEdits([], [{ ...edit, draft: { ...draft, verified: false } }], version), /核实/);
  assert.throws(() => commitSheetEdits([], [{ ...edit, draft: { ...draft, rate: "0" } }], version), /时薪/);
  assert.throws(() => commitSheetEdits([{ ...row, status: "已锁定" }], [{ ...edit, sourceIndex: 0 }], version), /变化/);
  assert.equal(commitSheetEdits([], [{ ...edit, draft: { ...draft, branch: "", verified: false } }], version)[0].status, "需核对");
});

test("worksheet binds student notes to the same teacher's source, preserves text, filters problems independently", () => {
  assert.ok(validSalaryAnnotations(draft.annotations, row.lines));
  assert.equal(validSalaryAnnotations([...draft.annotations, ...draft.annotations], row.lines), false);
  assert.equal(validSalaryAnnotations([{ ...draft.annotations[0], sourceKey: "other" }], row.lines), false);
  assert.equal(validSalaryAnnotations([{ ...draft.annotations[0], note: "x".repeat(251) }], row.lines), false);
  const withGroup = (binding: unknown) => validSalaryAnnotations([{ ...draft.annotations[0], binding }], row.lines);
  assert.ok(withGroup({ trial: false, sourceKeys: ["key"] }));
  for (const binding of [null, {}, { trial: true, sourceKeys: [] }, { trial: "yes", sourceKeys: ["key"] },
    { trial: false, sourceKeys: ["key", "another"] }, { trial: true, sourceKeys: ["key", "key"] },
    { trial: false, sourceKeys: ["key"], unexpected: 1 }]) assert.equal(withGroup(binding), false);
  const flags = { source: false, branch: true, excluded: 0, grade: "", fx: {} };
  const issues = sheetIssues(original, flags);
  assert.ok(["branch", "grade", "rate", "currency"].every((key) => issues.includes(key)));
  assert.deepEqual(sheetIssues(draft, { ...flags, grade: "Y10" }), ["fx"]);
  assert.deepEqual(sheetIssues(draft, { ...flags, grade: "Y10", fx: { AUD: 4.8 } }), []);
  assert.ok(sheetIssues(draft, { ...flags, excluded: 1 }).includes("source"));
  assert.deepEqual(conversionRates("4.23456", ""), { AUD: 4.23456, NZD: undefined });
  assert.throws(() => conversionRates("", "1,5"), /汇率/);
  const rows = [{ id: "t1", issues: ["grade"] }, { id: "t1", issues: ["currency"] }, { id: "t2", issues: ["grade"] }];
  assert.deepEqual(sheetSelection(rows, "t1", "grade"), [rows[0]]);
  assert.equal(sheetSelection(rows, "", "issues").length, 3);
});

test("keep the edited learner in a filtered list until the editor releases it", () => {
  const rows = [
    { id: "t1", sourceKey: "l1", issues: [] as string[] },
    { id: "t1", sourceKey: "l2", issues: ["grade"] },
    { id: "t1", sourceKey: "l3", issues: [] },
    { id: "t2", sourceKey: "l1", issues: [] },
  ];
  const editing = { teacher: "t1", keys: new Set(["l1", "l2"]) };
  assert.deepEqual(sheetSelection(rows, "", "grade", editing), rows.slice(0, 2));
  assert.deepEqual(sheetSelection(rows, "", "grade"), [rows[1]]);
});
