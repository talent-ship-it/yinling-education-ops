import test from "node:test";
import assert from "node:assert/strict";
import { monthDrafts, monthSheet } from "../lib/payroll-month-import";
import { titledFor } from "../lib/payroll-reference";
import { initialSheetDraft } from "../lib/payroll-sheet-editor";
import type { XlsxRow } from "../lib/xlsx-reader";

type Cell = number | string | null;
function line(index: number, ...items: Cell[]): XlsxRow {
  return { index, cells: items.map((value, i) => ({ column: i + 1, row: index, reference: String.fromCharCode(65 + i) + index,
    type: value === null ? "blank" : typeof value === "number" ? "number" : "string", value })) };
}
const row = (no: number | null, teacher: string | null, student: string, hours: number, rate: Cell, grade: Cell = null, ...terms: Cell[]) =>
  [no, teacher, student, hours, rate, null, null, null, grade, ...terms];
const headings: Cell[] = ["序号", "Teacher Name", "学生姓名", "课时（小时）", "课时费单价（小时）", "合计（澳币刀）", "老师总课时（小时）", "老师总薪资\n（澳币刀）", "老师薪资备注", null, "BSB", "ACC", null];
const sheet = (region: string, ...rows: Cell[][]) => monthSheet([["2026年12月薪资统计表"], [region], headings, ...rows, ["本月总计"], row(9, "After Total", "A", 1, 1)]
  .map((items, i) => line(i + 1, ...items)));
const base = { id: "row", teacherId: "t", teacherName: "H Tea", status: "需核对" };
const detail = (name: string, hours: number, sourceKey = name) =>
  ({ name, hours, sourceKey, excluded: false, binding: { trial: false, sourceKeys: [sourceKey] } });
const group = (items: ReturnType<typeof detail>[], saved = {}, testAccount = false) => ({ id: "internal:t", teacherId: "t", name: "H Tea",
  draft: initialSheetDraft({ ...base, ...saved }, testAccount), detail: items, row: {} });
const fill = (target: ReturnType<typeof group>, source: ReturnType<typeof monthSheet>) => monthDrafts([target], source).get(target.id);
const aud = "澳洲教师薪资";

test("only the exact month title is accepted", () => {
  assert.equal(titledFor("2026-12", line(1, "2026年12月薪资统计表")), true);
  assert.equal(titledFor("2026-11", line(1, "2026年12月薪资统计表")), false);
  assert.equal(titledFor("2026-12", line(1, "2026年12月薪资统计表 · 月中核对")), false);
});

test("one import fills region, rates, grades, tier and payment for the whole teacher", () => {
  const source = sheet(aud, row(1, "H Tea（对公）", "A", 2, 40, "Year5\n腾讯总表", "$40", "001-234", "00112233", "付款前确认"),
    row(null, null, "B", 1.5, 45, "不分年级"), row(null, null, "C", 1, 40, "同 10 月"));
  const draft = fill(group([detail("A（关联待核对）", 2, "a"), detail("B", 1.5, "b"), detail("C", 1, "c")]), source)!;
  assert.equal(draft.currency, "AUD");
  assert.equal(draft.rate, "40");
  assert.deepEqual(draft.detailRates, [{ sourceKey: "b", hours: 1.5, rate: "45" }]);
  assert.deepEqual(draft.annotations.map((entry) => [entry.sourceKey, entry.grade]), [["a", "Year5"]]);
  assert.deepEqual([draft.tier, draft.bankBsb, draft.bankAccount, draft.paymentNote], ["$40", "001-234", "00112233", "付款前确认"]);
  assert.equal(draft.verified, false);
  assert.equal(source.has("after total"), false);
});

test("a grade typed as a number is imported and not treated as blank", () => {
  const draft = fill(group([detail("A", 2)]), sheet(aud, row(1, "H Tea", "A", 2, 40, 8)))!;
  assert.deepEqual(draft.annotations.map((entry) => entry.grade), ["8"]);
});

test("a changed, repeated or unpriced lesson never receives a default rate", () => {
  const items = [detail("A", 2), detail("B", 1)];
  for (const second of [row(null, null, "B", 3, 40), row(null, null, "B", 1, "缺少数据"), row(null, null, "Other", 1, 40)]) {
    const draft = fill(group(items), sheet(aud, row(1, "H Tea", "A", 2, 40), second))!;
    assert.equal(draft.rate, "");
    assert.deepEqual(draft.detailRates.map((entry) => entry.sourceKey), ["A"]);
  }
  const repeated = fill(group([detail("A", 2, "x"), detail("A", 2, "y")]), sheet(aud, row(1, "H Tea", "A", 2, 40)))!;
  assert.deepEqual([repeated.rate, repeated.detailRates], ["", []]);
});

test("saved values are kept and a different saved region blocks the import", () => {
  const source = sheet(aud, row(1, "H Tea", "A", 2, 40, "Year5", "$40", "001-234", "00112233"));
  const saved = { currency: "AUD" as const, rateRange: [50], section: "Mine", bankAccount: "999" };
  const draft = fill(group([detail("A", 2)], saved), source)!;
  assert.deepEqual([draft.rate, draft.tier, draft.bankAccount, draft.bankBsb, draft.detailRates], ["50", "Mine", "999", "", []]);
  assert.equal(draft.annotations[0].grade, "Year5");
  assert.equal(fill(group([detail("A", 2)], { currency: "NZD" }), source), undefined);
  assert.equal(fill(group([detail("A", 2)], { bankAccount: "999" }), source), undefined);
});

test("a saved student rate is kept while the other students are filled", () => {
  const saved = { currency: "AUD" as const, detailRates: [{ sourceKey: "A", hours: 2, rate: 50 }] };
  const source = sheet(aud, row(1, "H Tea", "A", 2, 40), row(null, null, "B", 1, 60));
  const draft = fill(group([detail("A", 2), detail("B", 1)], saved), source)!;
  assert.equal(draft.rate, "50");
  assert.deepEqual(draft.detailRates, [{ sourceKey: "A", hours: 2, rate: "50" }, { sourceKey: "B", hours: 1, rate: "60" }]);
  const partial = fill(group([detail("A", 2), detail("B", 1), detail("C", 1)], saved), source)!;
  assert.equal(partial.rate, "");
});

test("misplaced bank numbers, duplicate teachers and ordinary zero rates stay missing", () => {
  const swapped = fill(group([detail("A", 2)]), sheet(aud, row(1, "H Tea", "A", 2, 0, null, null, "00112233", "001-234")))!;
  assert.deepEqual([swapped.bankBsb, swapped.bankAccount, swapped.rate], ["", "", ""]);
  assert.equal(fill(group([detail("A", 2)], {}, true), sheet(aud, row(1, "H Tea", "A", 2, 0)))!.rate, "0");
  const twice = sheet(aud, row(1, "H Tea", "A", 2, 40), row(2, "H Tea（支付宝）", "A", 2, 40), row(3, "Z", "Z", 1, 1));
  assert.equal(fill(group([detail("A", 2)]), twice), undefined);
  const target = group([detail("A", 2)]);
  const source = sheet(aud, row(1, "H Tea", "A", 2, 40));
  assert.equal(monthDrafts([target, { ...target, id: "internal:other" }], source).size, 0);
  const pending = sheet(aud, row(1, "Z", "Z", 1, 1), ["待核对教师课时（未计入工资）"], row(2, "H Tea", "A", 2, 40));
  assert.equal(fill(target, pending), undefined);
  const described = sheet(aud, row(1, "Z", "Z", 1, 1), ["待核对教师课时（未计入工资）", "说明文字"], row(2, "H Tea", "A", 2, 40));
  assert.equal(fill(target, described), undefined);
  for (const label of ["...", "1.2.3"]) {
    const odd = sheet(aud, row(1, "Z", "Z", 1, 1), [label, "待核对教师课时（未计入工资）"], row(2, "H Tea", "A", 2, 40));
    assert.equal(fill(target, odd), undefined);
  }
  const adjusted = { ...group([detail("A", 2), detail("B", 1)]), row: { hourAdjustment: { hours: 1, reason: "x" } } };
  assert.equal(fill(adjusted, sheet(aud, row(1, "H Tea", "A", 2, 40), row(null, null, "B", 1, 45)))!.rate, "");
});

test("a moved column is refused instead of reading the total as the rate", () => {
  const moved = [...headings];
  [moved[4], moved[5]] = [moved[5], moved[4]];
  const repeated = [["2026年12月薪资统计表"], [aud], headings, row(1, "Z", "Z", 1, 1), moved, row(2, "H Tea", "A", 2, 80)];
  assert.throws(() => monthSheet(repeated.map((items, i) => line(i + 1, ...items))), /表头不符/u);
  const totals = [...headings];
  [totals[6], totals[7]] = [totals[7], totals[6]];
  for (const head of [moved, totals, headings.slice(0, 5), headings.map((text) => text === "BSB" ? "ACC" : text === "ACC" ? "BSB" : text)]) {
    const rows = [["2026年12月薪资统计表"], [aud], head, row(1, "H Tea", "A", 2, 40)];
    assert.throws(() => monthSheet(rows.map((items, i) => line(i + 1, ...items))), /表头不符/u);
  }
});

test("a named row without a proper number never joins or duplicates another teacher", () => {
  const items = [detail("A", 2), detail("B", 1)];
  const draft = fill(group(items), sheet(aud, row(1, "H Tea", "A", 2, 40), row(null, "Other", "B", 1, 45)))!;
  assert.deepEqual([draft.rate, draft.detailRates.map((entry) => entry.sourceKey)], ["", ["A"]]);
  for (const number of [-1, 0, 1.5]) {
    assert.equal(fill(group(items), sheet(aud, row(number, "H Tea", "A", 2, 40), row(3, "Z", "Z", 1, 1))), undefined);
  }
  const textNumber: Cell[] = ["2", "H Tea", "A", 2, 40];
  assert.equal(fill(group(items), sheet(aud, row(1, "H Tea", "A", 2, 40), textNumber, row(3, "Z", "Z", 1, 1))), undefined);
});

test("unconfirmed exports and unusable bank numbers are not imported", () => {
  const target = group([detail("A", 2)]), other = row(2, "Z", "Z", 1, 1);
  const pending = row(1, "H Tea", "A", 2, 40);
  pending[7] = "待锁定";
  assert.equal(fill(target, sheet(aud, pending, other)), undefined);
  const noted = row(1, "H Tea", "A", 2, 40, null, null, null, null, "含上月参考，待核对");
  assert.equal(fill(target, sheet(aud, noted, other)), undefined);
  for (const [bsb, account] of [["000-000", "00112233"], ["001-234", "0000000"], ["001-234", "001 234"], ["001-234", "1--"]]) {
    const draft = fill(target, sheet(aud, row(1, "H Tea", "A", 2, 40, null, null, bsb, account)))!;
    assert.deepEqual([draft.rate, draft.bankBsb, draft.bankAccount], ["40", "", ""]);
  }
});
