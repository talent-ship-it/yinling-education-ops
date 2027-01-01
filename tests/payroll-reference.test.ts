import test from "node:test";
import assert from "node:assert/strict";
import { referenceRows, sheetReferences, withoutZeroRates } from "../lib/payroll-reference";
import type { XlsxRow } from "../lib/xlsx-reader";

function line(index: number, ...items: (number | string | null)[]): XlsxRow {
  return { index, cells: items.map((value, i) => ({ column: i + 1, row: index, reference: String.fromCharCode(65 + i) + index,
    type: value === null ? "blank" : typeof value === "number" ? "number" : "string", value })) };
}
const head = [line(1, "2026年12月薪资统计表"), line(2, "国内教师薪资"),
  line(3, "序号", "教师姓名", "学生姓名", "课时（小时)", "课时费单价（小时）")];
const old = line(4, 1, "H Tea", "Student A", 2, 25, null, null, null, "Y1", "A", "PRIVATE");
const record = { name: "Student A（关联待核对）", sourceKey: "s", studentId: "aa", trial: false, excluded: false, ambiguous: false };
const target = { id: "internal:tt", teacherId: "tt", name: "H Tea", detail: [record] };
const period = "2027-01";
const master = { id: "aa", name: "Student A", importSource: "master", masterSourceKey: "key", year: "Year 10" };
const data = (lines: XlsxRow[]) => referenceRows(period, [...head, ...lines]);

test("bank suggestions require one complete same-ID locked prior record and empty matching destination", () => {
  const saved = { teacherId: "tt", teacherName: "H Tea", month: "2026-12", currency: "AUD" as const, status: "已锁定", lockedBy: "a", lockedAt: "2027-01-01",
    source: "jiaowubao-completed-lessons", bankBsb: "001-234", bankAccount: "00112233" };
  const get = (...items: (typeof saved)[]) => sheetReferences(period, [target], items, [master]).get(target.id)?.bank;
  assert.deepEqual(get(saved), { bankBsb: saved.bankBsb, bankAccount: saved.bankAccount });
  assert.equal(get(saved, saved), undefined);
  for (const fields of [{ teacherId: "other" }, { teacherName: "Other" }, { month: "2026-11" }, { bankBsb: "~" }, { bankAccount: "待核对" },
    { source: "manual" }, { status: "需核对" }, { lockedBy: "" }, { bankAccount: "=1+1" }, { bankBsb: "12" },
    { bankAccount: "1234" }, { bankAccount: "1--2345" }, { bankAccount: "001 234" }]) {
    assert.equal(get({ ...saved, ...fields }), undefined);
  }
});

test("teacher and student references are scoped to one prior month, never old grades or bank cells", () => {
  const basis = data([old]);
  const info = sheetReferences(period, [target], [], [master], basis, new Map([["student a", "Year 10"]])).get(target.id)!;
  assert.equal(info.currency, "CNY");
  assert.equal(info.rate, 25);
  assert.equal(info.tier, "A");
  assert.equal(info.grades.get("s"), "Year 10");
  assert.doesNotMatch(JSON.stringify([...basis]), /PRIVATE|Y1"/);
  assert.throws(() => referenceRows("2027-02", [...head, old]));
  assert.throws(() => referenceRows(period, [line(1, "2026年12月薪资统计表 · 月中核对"), ...head.slice(1), old]));
});

test("unlocked exports, contradictory student identities and teacher-wide price changes stay unconfirmed", () => {
  const unsigned = line(4, 1, "H Tea", "Student A", 2, 25, "待锁定", 2, "待锁定", null, "A", null, null, "含上月参考，待核对");
  assert.equal(sheetReferences(period, [target], [], [], data([unsigned])).get(target.id)?.currency, undefined);
  const other = line(5, null, null, "Another", 1, 27);
  const hint = sheetReferences(period, [target], [], [], data([old, other])).get(target.id)!;
  assert.equal(hint.rates.get("s"), 25);
  assert.equal(hint.rate, undefined);
  const second = { ...master, id: "second", masterSourceKey: "second" };
  const clash = sheetReferences(period, [target], [], [master, second], data([old])).get(target.id)!;
  assert.equal(clash.rates.size, 0);
  assert.equal(clash.grades.size, 0);
  const existing = { ...record, name: "Student A", identity: "source-A" };
  const otherClass = { ...target, id: "internal:z", teacherId: "z", name: "Teacher Z",
    detail: [{ ...existing, studentId: "bb", identity: "source-B", sourceKey: "other" }] };
  const sameName = sheetReferences(period, [{ ...target, detail: [existing] }, otherClass], [], [], data([old]));
  assert.equal(sameName.get(target.id)?.rates.size, 0);
});

test("only the current roster supplies a grade, never the local student snapshot or a trial", () => {
  const live = new Map([["student a", "Year 11"]]);
  const hint = (records: typeof record[], grades?: Map<string, string>) =>
    sheetReferences(period, [{ ...target, detail: records }], [], [master], undefined, grades).get(target.id)?.grades.get("s");
  assert.equal(hint([record]), undefined);
  assert.equal(hint([record], live), "Year 11");
  for (const changed of [{ trial: true }, { excluded: true }, { ambiguous: true }]) {
    assert.equal(hint([{ ...record, ...changed }], live), undefined);
  }
  const trial = { ...record, name: "Student A（试听）（关联待核对）", trial: true, ambiguous: true };
  const own = new Map([["student a(试听)", "Year 5"]]);
  assert.equal(hint([trial], own), "Year 5");
  assert.equal(hint([trial], live), undefined);
  assert.equal(hint([{ ...trial, excluded: true }], own), undefined);
});

test("incomplete prior prices keep exact pair hints but cannot establish a uniform teacher rate", () => {
  for (const value of [null, "待核实", 0]) {
    const other = line(5, null, null, "Another", 1, value);
    const hint = sheetReferences(period, [target], [], [], data([old, other])).get(target.id)!;
    assert.equal(hint.rates.get("s"), 25);
    assert.equal(hint.rate, undefined);
  }
});

test("a test account keeps last month's zero rate as a hint, an ordinary teacher does not", () => {
  const last = { month: "2026-12", teacherId: "tt", status: "已锁定", currency: "AUD" as const, rateRange: [0],
    lockedBy: "admin", lockedAt: "2027-01-01", lines: [{ studentId: "aa", isTrial: false }] };
  for (const [name, testAccount, expected] of [["测试账号One", true, 0], ["H Tea", true, 0], ["H Tea", false, undefined],
    ["测试账号One", false, undefined]] as const) {
    const group = { ...target, name, testAccount };
    assert.equal(sheetReferences(period, [group], [{ ...last, teacherName: name }], []).get(target.id)?.rate, expected);
    const prior = line(4, 1, name, "Student A", 2, 0);
    assert.equal(sheetReferences(period, [group], [], [], data([prior])).get(target.id)?.rate, expected);
  }
});

test("detail rates drop only the zero hints from last month", () => {
  const terms = { currency: "CNY" as const, tier: "A", grades: new Map([["s", "Y7"]]), bank: undefined };
  assert.deepEqual(withoutZeroRates({ ...terms, rate: 0, rates: new Map([["s", 0], ["b", 0]]) }), { ...terms, rate: undefined, rates: new Map() });
  assert.deepEqual(withoutZeroRates({ ...terms, rate: 30, rates: new Map([["s", 30], ["b", 0]]) }), { ...terms, rate: 30, rates: new Map([["s", 30]]) });
});

test("reject price reuse across students, trials, duplicate teachers, formula cells and conflicts", () => {
  for (const changed of [{ name: "Other" }, { trial: true }, { ambiguous: true }, { excluded: true }]) {
    const group = { ...target, detail: [{ ...record, ...changed }] };
    assert.equal(sheetReferences(period, [group], [], [], data([old])).get(target.id)?.rates.size ?? 0, 0);
  }
  const dupe = { ...target, id: "internal:tt2", teacherId: "tt2" };
  assert.equal(sheetReferences(period, [target, dupe], [], [], data([old])).get(target.id)?.currency, undefined);
  const stale = { ...old, cells: old.cells.map((c) => c.column === 5 ? { ...c, formula: "=1" } : c) };
  for (const source of [[stale], [old, line(5, null, null, "Student A", 2, 29)], [old, line(5, 2, "H Tea", "Student A", 2, 25)]]) {
    assert.equal(sheetReferences(period, [target], [], [], data(source)).get(target.id)?.rate, undefined);
  }
});

test("payment labels neither hide a teacher nor separate two rows with the same name", () => {
  const labelled = line(4, 1, "H Tea（对公）", "Student A", 2, 25);
  assert.equal(sheetReferences(period, [target], [], [], data([labelled])).get(target.id)?.rate, 25);
  const other = line(5, 2, "H Tea（对公）", "Student A", 2, 30);
  const unnumbered = line(6, null, "H Tea（对公）", "Student A", 2, 30);
  const texted = line(6, "2", "H Tea（对公）", "Student A", 2, 30);
  const later = line(7, 3, "H Tea（对公）", "Student A", 2, 30);
  for (const rows of [[old, other], [other, old], [old, head[2], later], [later, head[2], old], [old, unnumbered], [old, texted],
    [old, line(6, "说明"), later], [old, line(6, "待核对教师课时"), later],
    [old, line(6, "待核对", "H Tea（支付宝）", "Student A", 2, 30)]]) {
    assert.equal(sheetReferences(period, [target], [], [], data(rows)).get(target.id)?.rates.size ?? 0, 0);
  }
  for (const label of ["待核对", " 待核对", "待确认", "2", 2, null]) {
    const early = line(2, label, "H Tea（支付宝）", "Student A", 2, 30);
    for (const rows of [[head[0], early, head[1], head[2], old], [...head, old, early]]) {
      const basis = referenceRows(period, rows);
      assert.equal(basis.get("h tea"), null);
      assert.equal(sheetReferences(period, [target], [], [], basis).get(target.id)?.rates.size ?? 0, 0);
    }
  }
  const next = line(7, 2, "Z", "Student Z", 1, 30);
  for (const between of [head[2], texted]) {
    assert.equal(data([old, between, next]).get("z")?.pairs.get("student z"), 30);
  }
});

test("one matched pair cannot become a uniform price for another learner, and locked history uses IDs", () => {
  const detail = [record, { ...record, sourceKey: "b", name: "Student B", studentId: "bb" }];
  const mixed = sheetReferences(period, [{ ...target, detail }], [], [], data([old])).get(target.id)!;
  assert.equal(mixed.rate, undefined);
  assert.equal(mixed.rates.get("s"), 25);
  assert.equal(mixed.rates.has("b"), false);
  const last = { month: "2026-12", teacherId: "tt", status: "已锁定", currency: "AUD" as const, rateRange: [30],
    lockedBy: "admin", lockedAt: "2027-01-01", lines: [{ studentId: "aa", isTrial: false }] };
  assert.equal(sheetReferences(period, [target], [last], []).get(target.id)?.rate, 30);
  assert.equal(sheetReferences(period, [target], [{ ...last, teacherId: "other" }], []).get(target.id)?.rate, undefined);
  assert.equal(sheetReferences(period, [target], [{ ...last, status: "需核对" }], []).get(target.id)?.rate, undefined);
  assert.equal(sheetReferences(period, [target], [last], [], data([old])).get(target.id)?.currency, undefined);
  assert.equal(sheetReferences(period, [target], [], [{ ...master, importSource: "manual_trial" }]).get(target.id)?.grades.size ?? 0, 0);
});
