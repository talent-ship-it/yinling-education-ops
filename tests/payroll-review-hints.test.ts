import assert from "node:assert/strict";
import test from "node:test";
import { payrollGrades, gradeReviews } from "../lib/payroll-grades";
import { gradeReviewLabels, gradeReviewFor, gradeResponse } from "../lib/payroll-reference";
import { branchCoverage } from "../lib/payroll-complete-hours";

const pupil = { name: "Alex林小明（NSW）", original: "Alex林小明", member: "42" };

test("unmatched Tencent rows give bounded manual evidence only, with the header counted", () => {
  const rows = [["Other Name", "NSW", "Y10", "42"], ["Alec林小明", "", "Y5", ""], ["Amy林小明", "", "Y6", ""],
    ["Alex林小红", "NSW", "Y7", ""], ["Alex林小明", "WA", "Y9", ""]];
  const grades = payrollGrades([pupil], rows);
  assert.deepEqual(grades, [null]);
  assert.deepEqual(gradeReviews([pupil], rows, grades), [[
    { row: 2, reason: "编号相同，姓名不同", confidence: "中" },
    { row: 6, reason: "地区冲突或未知", confidence: "低" },
    { row: 3, reason: "姓名相差一字", confidence: "低" },
  ]]);
  assert.deepEqual(grades, [null]);
});

test("duplicate names, aliases and spelling evidence never transfer a grade", () => {
  const row = ["Alex林小明", "NSW", "Y8", "42"];
  for (const [rows, reason] of [
    [[row, row], "重名"], [[["Amy林小明", "", "Y4", ""]], "中文名相同，疑似别名"],
    [[["Alex林小红", "NSW", "Y5", ""]], "姓名相差一字"],
  ] as const) {
    const input = rows.map((entry) => [...entry]);
    const grades = payrollGrades([pupil], input);
    assert.deepEqual(grades, [null]);
    assert.deepEqual(gradeReviews([pupil], input, grades)[0][0], { row: 2, reason, confidence: "低" });
  }
  const short = { name: "Eva（VIC）", original: "Eva", member: "9" };
  const given = [["Eva王小红", "VIC", "Y8", ""], ["Eva", "VIC", "Y11", ""]];
  assert.deepEqual(payrollGrades([short], given), [null]);
  assert.deepEqual(gradeReviews([short], given, [null]), [[{ row: 3, reason: "同名待核", confidence: "低" }]]);
  const grades = payrollGrades([pupil], [row]);
  assert.deepEqual(grades, ["Y8"]);
  assert.deepEqual(gradeReviews([pupil], [row], grades), [[]]);
});

test("branch coverage counts source learners, including orphan evidence, independently of teacher roles", () => {
  const missing = { branchId: "~" };
  const present = { branchId: "7" };
  assert.equal(branchCoverage([]), null);
  assert.equal(branchCoverage([present]), null);
  assert.equal(branchCoverage([missing, missing]), "全表分校缺失（2/2 条消课记录）");
  assert.equal(branchCoverage([present, missing]), "部分分校缺失（1/2 条消课记录）");
});

test("review labels are separate from the automatic grade map and hidden for duplicate source identities", () => {
  const reviews = [[{ row: 5, reason: "重名", confidence: "低" }]];
  const labels = gradeReviewLabels([pupil], reviews);
  assert.equal(gradeReviewFor(pupil.name, labels), "第5行 · 重名（把握低）");
  assert.equal(gradeResponse("2026-12", [pupil], { month: "2026-12", grades: [null] }).size, 0);
  assert.equal(gradeReviewLabels([pupil, { ...pupil, member: "3" }], [reviews[0], []]).size, 0);
  assert.equal(gradeReviewLabels([pupil], [[{ row: 1, reason: "重名", confidence: "低" }]]).size, 0);
});