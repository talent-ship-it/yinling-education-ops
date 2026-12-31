import assert from "node:assert/strict";
import test from "node:test";
import { commitSheetEdits, regionChange, rosterTestAccount, savedRateRange, payrollSubtotal, initialSheetDraft, sheetIssues, conversionRates, sheetSelection, validSalaryAnnotations, salaryBlockReason } from "../lib/payroll-sheet-editor";

const row = { teacherId: "t1", teacherName: "Teacher One", month: "2026-12", id: "row", source: "jiaowubao-completed-lessons",
  sourceHours: 1.5, sourceRevision: "one", sourceProjectionRevision: "two", status: "需核对", rateRange: [] as number[],
  lines: [{ sourceKey: "key", evidenceOnly: true }], amount: 0, lineCount: 1 };
const original = initialSheetDraft(row);
const draft = { ...original, rate: "25.55", currency: "AUD" as const, bankAccount: "00001234", bankBsb: "001200", branch: "School 1", verified: true,
  annotations: [{ sourceKey: "key", grade: "Y10", note: "check" }], tier: "senior" };
const edit = { original: row, sourceIndex: null, draft, branchRequired: true, excluded: 0 };
const version = { month: row.month, sourceRevision: "one", sourceProjectionRevision: "two", operator: "Approver" };

test("partial draft saves accept grade or bank alone and never make an incomplete teacher eligible", () => {
  for (const fields of [{ annotations: draft.annotations }, { bankAccount: "00123" }, { bankBsb: "002100" }, { rate: "30" }]) {
    const [saved] = commitSheetEdits([], [{ ...edit, draft: { ...original, ...fields } }], version);
    assert.equal(saved.status, "需核对");
    assert.equal(saved.currency, undefined);
    assert.equal(saved.amount, 0);
    assert.deepEqual(initialSheetDraft(saved), { ...original, ...fields });
  }
  for (const missing of [{ tier: "教师薪资" }, { bankBsb: "" }, { annotations: [] }, { bankAccount: "缺少数据" }]) {
    const [saved] = commitSheetEdits([], [{ ...edit, draft: { ...draft, ...missing } }], version);
    assert.equal(saved.status, "需核对");
  }
});

test("explicit detail rates apply to teacher hours once, with unknown or ambiguous adjustments rejected", () => {
  const detailRates = [{ sourceKey: "key", hours: 0.5, rate: "35.56" }];
  const request = { ...edit, draft: { ...draft, detailRates } };
  const [saved] = commitSheetEdits([], [request], version);
  assert.equal(saved.amount, 43.33);
  assert.deepEqual(initialSheetDraft(saved).detailRates, detailRates);
  assert.deepEqual(saved.lines, row.lines);
  for (const invalid of [{ sourceKey: "unknown" }, { hours: 2 }, { rate: "0" }, { rate: "1.456" }]) {
    const input = { ...draft, detailRates: [{ ...detailRates[0], ...invalid }] };
    assert.throws(() => commitSheetEdits([], [{ ...edit, draft: input }], version));
  }
  const adjusted = { ...row, hourAdjustment: { hours: 0.5, reason: "changed" } };
  assert.throws(() => commitSheetEdits([], [{ ...request, original: adjusted }], version));
});

test("applying a region after partial save keeps compatible fields, switching currencies clears them", () => {
  const partial = { ...original, bankAccount: "0012", bankBsb: "003-011", bankName: "Bank" };
  assert.deepEqual(regionChange(partial, "AUD"), { currency: "AUD", bankAccount: "0012", bankBsb: "003-011", bankName: "" });
  assert.deepEqual(regionChange(draft, "NZD"), { currency: "NZD", bankAccount: "", bankBsb: "", bankName: "" });
});

test("money totals omit unknown and stale prices, preserving a confirmed zero", () => {
  const ready = { currency: "AUD" as const, source: row.source, rateRange: [10], amount: 0 };
  assert.equal(payrollSubtotal([row, { ...ready, rateRange: [] }], "AUD"), undefined);
  assert.equal(payrollSubtotal([ready], "AUD"), 0);
  assert.equal(payrollSubtotal([{ ...ready, amount: 30, paymentReviewOnly: true }, { ...ready, amount: 31 }], "AUD"), 31);
  assert.equal(payrollSubtotal([ready], "CNY"), undefined);
});

test("a test account settles at a confirmed zero rate, while every other teacher needs a positive rate", () => {
  const account = { ...row, teacherName: "测试账号One（校长）" };
  const unset = initialSheetDraft(account, true);
  const zero = { ...unset, rate: "0", currency: "AUD" as const, branch: "School 1", verified: true };
  const save = (fields: object) => commitSheetEdits([], [{ ...edit, original: account, draft: { ...zero, ...fields } }], version)[0];
  const flags = { source: false, branch: true, excluded: 0, grade: "", fx: { AUD: 4.7 } };
  const saved = save({});
  assert.deepEqual(saved.rateRange, [0]);
  assert.equal(saved.amount, 0);
  assert.equal(saved.status, "可审核");
  assert.equal(initialSheetDraft(saved, true).rate, "0");
  assert.equal(initialSheetDraft(saved).rate, "");
  assert.equal(payrollSubtotal([saved], "AUD"), 0);
  assert.deepEqual(sheetIssues(zero, flags), []);
  assert.equal(unset.rate, "");
  assert.ok(sheetIssues({ ...zero, rate: "" }, flags).includes("rate"));
  assert.equal(salaryBlockReason({ ...saved, rateRange: [] }), "请先确认时薪。");
  assert.equal(save({ teacherName: "Teacher Alias" }).status, "可审核", "the roster decides, not the display name");
  assert.throws(() => save({ testAccount: false }), /时薪/);
  assert.ok(sheetIssues({ ...zero, testAccount: false }, flags).includes("rate"));
  const link = (teacherName: string | null, teacherId = "t") => ({ teachers: [{ teacherId, teacherName }] });
  const named = link("测试账号One");
  assert.equal(rosterTestAccount("t", [named], [named, link("Other", "u")]), true);
  for (const other of [link("Tutor"), link("Teacher 测试账号"), link(null)]) {
    assert.equal(rosterTestAccount("t", [], [named, other]), false);
    assert.equal(rosterTestAccount("t", [], [other, named]), false);
  }
  assert.equal(rosterTestAccount("missing", [named], []), false);
  assert.throws(() => save({ detailRates: [{ sourceKey: "key", hours: 0.5, rate: "35" }] }), /时薪/);
});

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

test("sheet advances the global write pin only for a verified teacher and preserves branch review", () => {
  const sourceTeacherRevision = `sha256:${"d".repeat(64)}`;
  const saved = { ...row, sourceTeacherRevision, hourAdjustment: { hours: 1, reason: "Reason" },
    branchReview: { teacherId: row.teacherId, month: row.month, sourceRevision: "one", sourceProjectionRevision: "two",
      branch: draft.branch, reviewedAt: "2026-11-02T00:00:00.000Z", reviewedBy: "First" } };
  const change = { ...edit, original: saved, sourceIndex: 0 };
  const fresh = { ...version, sourceProjectionRevision: "three", teacherRevisions: new Map([[row.teacherId, sourceTeacherRevision]]) };
  const [result] = commitSheetEdits([saved], [change], fresh);
  assert.equal(result.sourceProjectionRevision, "three");
  assert.deepEqual(result.branchReview, { ...saved.branchReview, sourceProjectionRevision: "three" });
  assert.deepEqual(result.hourAdjustment, saved.hourAdjustment);
  assert.throws(() => commitSheetEdits([saved], [change], { ...fresh, teacherRevisions: new Map() }));
  assert.throws(() => commitSheetEdits([saved], [change], { ...fresh, sourceRevision: "new" }));
  assert.throws(() => commitSheetEdits([row], [change], fresh));
  assert.throws(() => commitSheetEdits([saved], [change], { ...fresh, teacherRevisions: new Map([[row.teacherId, "bad"]]) }));
});

test("a saved default keeps zero only when typed for an eligible account", () => {
  assert.deepEqual(savedRateRange("0", [0], true), [0]);
  assert.deepEqual(savedRateRange("0", [0], false), []);
  for (const blank of ["", "  "]) assert.deepEqual(savedRateRange(blank, [0], true), []);
  assert.deepEqual(savedRateRange("0", [30, 0], true), [30]);
  assert.deepEqual(savedRateRange("30", [45, 30, 45], false), [30, 45]);
});
