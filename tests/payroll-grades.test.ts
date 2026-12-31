import assert from "node:assert/strict";
import test from "node:test";
import { payrollGrades, readGradeRoster } from "../lib/payroll-grades";
import { gradeQueries, gradeResponse } from "../lib/payroll-reference";
import { readFileSync } from "node:fs";

const pupil = { name: "Alex 林小明（VIC）", member: "42", original: "Alex林小明" };
const roster = ["Alex林小明", "墨尔本", "Y8", "42"];

test("grade lookup only sends distinct real learners and rejects stale, conflicting or incomplete responses", () => {
  const lesson = { memberName: pupil.original, memberId: pupil.member, displayStudentName: pupil.name, isTrial: false, studentMatch: "source_id" };
  const queries = gradeQueries([lesson, lesson, { ...lesson, memberId: "1", isTrial: true },
    { ...lesson, memberId: "2", studentMatch: "ambiguous" }, { ...lesson, memberId: "3", studentMatch: "trial_course_title" }]);
  assert.deepEqual(queries, [pupil]);
  const month = "2026-12";
  assert.deepEqual([...gradeResponse(month, queries, { month, grades: ["Y8"] })], [["alex 林小明(vic)", "Y8"]]);
  assert.throws(() => gradeResponse(month, queries, { month: "2026-11", grades: ["Y8"] }));
  assert.throws(() => gradeResponse(month, queries, { month, grades: [] }));
  assert.equal(gradeResponse(month, [pupil, pupil], { month, grades: [null, "Y7"] }).size, 0);
});

test("payroll grade endpoint checks elevation, current month and sheet version before returning only grades and review hints", () => {
  const route = readFileSync(new URL("../app/api/payroll/grades/route.ts", import.meta.url), "utf8");
  assert.match(route, /getCurrentDemoSession[\s\S]*if \(!hasFullAdminAccess[\s\S]*403[\s\S]*await readRoster\(/u);
  assert.match(route, /melbourneHourDate\(\)\.slice\(0, 7\)/u);
  assert.match(route, /private, no-store/u);
  assert.match(route, /modify_time !==/u);
  assert.match(route, /const grades = payrollGrades\(body.pupils, rows\);\s+return noStore\(\{ month, grades, reviews: gradeReviews\(body.pupils, rows, grades\) \}\)/u);
  assert.doesNotMatch(route, /set_cell_value|console\.|request\.url/u);
});

test("grade references require a unique full name, consistent member and compatible locations", () => {
  const match = (rows: string[][]) => payrollGrades([pupil], rows);
  assert.deepEqual(match([roster]), ["Y8"]);
  assert.deepEqual(match([[roster[0], "", "小学三年级", ""]]), ["小学三年级"]);
  assert.deepEqual(match([roster, roster]), [null]);
  assert.deepEqual(match([roster, ["Another Name", "", "Y8", "42"]]), [null]);
  for (const [column, value] of [[0, "林小明"], [1, "NSW"], [1, "unknown"], [2, ""], [2, "=4+5"], [3, "412"]] as const) {
    assert.deepEqual(match([roster.map((v, i) => i === column ? value : v)]), [null]);
  }
  for (const other of [{ ...pupil, member: "43" }, { ...pupil, name: "Alex林小明 (NSW)" }]) {
    assert.deepEqual(payrollGrades([pupil, other], [roster]), [null, null]);
  }
  for (const name of ["Alex", "Alex + Kim", "Alex 共享", "林小明、李同学", "林小明（未知）"]) {
    assert.deepEqual(payrollGrades([{ ...pupil, name, original: name }], [[name, "", "Y8", ""]]), [null]);
  }
  assert.deepEqual(payrollGrades([{ ...pupil, original: "Alex林小红" }], [roster]), [null]);
});

test("a blank code on a name match cannot hide another roster row claiming the lesson member", () => {
  const byName = [roster[0], roster[1], roster[2], ""];
  const owner = ["Other Student", "VIC", "Y7", pupil.member];
  const duplicate = ["Third Student", "VIC", "Y9", pupil.member];
  const lookup = (...rows: string[][]) => payrollGrades([pupil], rows);
  assert.deepEqual(lookup(byName, owner), [null]);
  assert.deepEqual(lookup(owner, duplicate, byName), [null]);
  assert.deepEqual(lookup(byName, ["", "", "", pupil.member]), [null]);
  assert.deepEqual(lookup(byName, [owner[0], owner[1], owner[2], "43"]), ["Y8"]);
  assert.deepEqual(lookup(roster), ["Y8"]);
});

test("only read verified A:C and AA, rejecting missing cells, a moved header or an incomplete page", async () => {
  const rows = [["姓名", "所在地", "年级", "教务宝学员编号"], roster];
  const calls: number[][] = [];
  const read = async (start: number, end: number, left: number, right: number) => {
    calls.push([start, end, left, right]);
    return left === 26 ? `${rows[start][3]}\n` : rows[start].slice(0, right + 1).join(",") + "\n";
  };
  assert.deepEqual(await readGradeRoster(2, read), [roster]);
  assert.deepEqual(calls, [[0, 0, 0, 2], [0, 0, 26, 26], [1, 1, 0, 2], [1, 1, 26, 26]]);
  await assert.rejects(readGradeRoster(3, read));
  await assert.rejects(readGradeRoster(2, async () => ""));
  assert.deepEqual(await readGradeRoster(3, async (a, b, c, d) => {
    if (!a) return read(a, b, c, d);
    return c === 26 ? "\n42\n" : '"A, B",,Y5\n' + roster.slice(0, 3).join(",") + "\n";
  }), [["A, B", "", "Y5", ""], roster]);
  rows[0][3] = "特殊备注";
  calls.length = 0;
  await assert.rejects(readGradeRoster(2, read));
  assert.ok(calls.every(([start]) => start === 0));
});
