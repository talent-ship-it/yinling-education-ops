import assert from "node:assert/strict";
import test from "node:test";
import { gradeReviews, payrollGrades, readGradeRoster } from "../lib/payroll-grades";
import { gradeQueries, gradeResponse } from "../lib/payroll-reference";
import { readFileSync } from "node:fs";

const pupil = { name: "Alex 林小明（VIC）", member: "42", original: "Alex林小明" };
const roster = ["Alex林小明", "墨尔本", "Y8", "42"];

test("grade lookup only sends distinct real learners and rejects stale, conflicting or incomplete responses", () => {
  const lesson = { memberName: pupil.original, memberId: pupil.member, displayStudentName: pupil.name, isTrial: false, studentMatch: "source_id" };
  const queries = gradeQueries([lesson, lesson, { ...lesson, memberId: "1", isTrial: true },
    { ...lesson, memberId: "2", studentMatch: "ambiguous" }, { ...lesson, memberId: "3", studentMatch: "trial_course_title" }]);
  assert.deepEqual(queries, [pupil, { name: `${pupil.name}（试听）`, original: pupil.original, member: "1" }]);
  const month = "2026-12";
  queries.pop();
  assert.deepEqual([...gradeResponse(month, queries, { month, grades: ["Y8"] })], [["alex 林小明(vic)", "Y8"]]);
  assert.throws(() => gradeResponse(month, queries, { month: "2026-11", grades: ["Y8"] }));
  assert.throws(() => gradeResponse(month, queries, { month, grades: [] }));
  assert.equal(gradeResponse(month, [pupil, pupil], { month, grades: [null, "Y7"] }).size, 0);
});

test("payroll grade endpoint checks elevation, recent month and sheet version before returning only grades and review hints", () => {
  const route = readFileSync(new URL("../app/api/payroll/grades/route.ts", import.meta.url), "utf8");
  assert.match(route, /getCurrentDemoSession[\s\S]*if \(!hasFullAdminAccess[\s\S]*403[\s\S]*await readRoster\(/u);
  assert.match(route, /readRoster\([\s\S]+if \(!openMonth\(month\)\) throw/u);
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

test("the whole sheet is read, columns are found by header, and incomplete pages are rejected", async () => {
  const header = ["姓名", "教务", "年级", "特殊备注", "所在地", " 教务宝学员编号 "];
  const rows = [header, [roster[0], "Staff", "Y8", "line 1\nline, 2", roster[1], "42"]];
  const csv = (items: string[][]) => items.map((row) => row.map((v) => `"${v}"`).join(",")).join("\n") + "\n";
  const calls: number[][] = [];
  const read = async (...range: [number, number, number, number]) => {
    calls.push(range);
    return csv(rows.slice(range[0], range[1] + 1));
  };
  const load = () => readGradeRoster(rows.length, header.length, read);
  assert.deepEqual(await load(), [roster]);
  assert.deepEqual(calls, [[0, 0, 0, 5], [1, 1, 0, 5]]);
  await assert.rejects(readGradeRoster(3, 6, read));
  await assert.rejects(readGradeRoster(2, 7, read));
  await assert.rejects(readGradeRoster(2, 6, async () => ""));
  for (const [at, name] of [[5, "编号"], [1, "年级"]] as const) {
    const saved = header[at];
    header[at] = name;
    calls.length = 0;
    await assert.rejects(load());
    assert.ok(calls.every(([start]) => start === 0));
    header[at] = saved;
  }
});

test("a blank grade stays blank whatever the notes say", async () => {
  for (const note of ["2026年Year7", "兄长苏乙乙//2026年Y9//本人实际为2026年Y3", "课程：2026年Y6 Edutest Writing"]) {
    const read = async (start: number) => start ? `Name,VIC,,,"${note}"\n` : "姓名,所在地,年级,教务宝学员编号,特殊备注\n";
    assert.deepEqual(await readGradeRoster(2, 5, read), [["Name", "VIC", "", ""]]);
  }
});

test("sibling, partner and retired-account notes do not hide the same full name", () => {
  const find = (name: string, label: string, place = "NSW", grade = "Year6") =>
    payrollGrades([{ name: `${name}（NSW）`, original: name, member: "9" }], [[label, place, grade, ""]])[0];
  for (const label of ["Amy王小明（妹妹：Zoe王小红）", "Amy王小明（Rose）", "Amy 王小明(姐：Zoe）", "Amy王小明（Zoe的妹妹）"]) assert.equal(find("Amy王小明", label), "Year6");
  assert.equal(find("【旧】Amy王小明", "Amy王小明"), "Year6");
  assert.equal(find("1️⃣Amy王小明", "Amy王小明", "NSW", "大一上"), "大一上");
  assert.equal(find("Amy王小明", "Amy王小明（Zoe）"), null);
  assert.equal(find("Amy王小明", "Amy王小明（Rose）", "WA"), null);
  assert.equal(find("Zoe王小红", "Amy王小明（妹妹：Zoe王小红）"), null);
  const row = ["Amy王小明", "NSW", "Year6", ""];
  const both = ["Amy王小明", "【旧】Amy王小明"].map((name, i) => ({ name, original: name, member: String(i) }));
  assert.deepEqual(payrollGrades(both, [row]), ["Year6", "Year6"]);
});

test("a trial is matched by a unique Chinese name only, never by the shared account", () => {
  const trial = (name: string, rows: string[][]) => payrollGrades([{ name: `${name}（试听）`, original: name, member: "trial", shared: true }], rows);
  const row = ["Amy王小明", "NSW", "Year6", "77"];
  assert.deepEqual(trial("Amy王小明", [row]), ["Year6"]);
  assert.deepEqual(trial("Amy王小明（WA）", [row]), [null]);
  assert.deepEqual(trial("Amy王小明", [row, row]), [null]);
  assert.deepEqual(trial("Sample Pupil", [["Sample Pupil", "NSW", "Year6", ""]]), [null]);
  const shared = { memberName: "试听学员A", memberId: "5", displayStudentName: "Amy王小明", isTrial: true, studentMatch: "trial_course_title" };
  assert.deepEqual(gradeQueries([shared, { ...shared, memberId: "6" }]), [{ name: "Amy王小明（试听）", original: "Amy王小明", member: "trial", shared: true }]);
});

test("a trial title on an ordinary account keeps its student number and location", () => {
  const lesson = (memberId: string, place = "") => ({ memberName: `苏甲甲${place}`, memberId, displayStudentName: `苏甲甲${place}`,
    isTrial: false, studentMatch: "source_id", courseTitle: "期末测试" });
  const row = ["苏甲甲", "VIC", "Year8", "202"];
  assert.deepEqual(payrollGrades(gradeQueries([lesson("202")]), [row]), ["Year8"]);
  assert.deepEqual(payrollGrades(gradeQueries([lesson("101"), lesson("202")]), [row]), [null, null]);
  assert.deepEqual(payrollGrades(gradeQueries([lesson("202", "（WA）")]), [row]), [null]);
  const shared = { ...lesson("5"), memberName: "试听学员A", studentMatch: "trial_course_title" };
  assert.equal(gradeQueries([shared]).length, 1);
  assert.deepEqual(gradeQueries([shared, { ...shared, studentMatch: "ambiguous" }]), []);
  const mixed = payrollGrades(gradeQueries([lesson("101"), lesson("202"), shared]), [row]);
  assert.deepEqual(mixed, [null, null, null]);
});

test("conflicting locations and family notes are never dropped with the annotation", () => {
  const pupil = (name: string, member: string) => ({ name, original: name, member });
  const row = ["苏甲甲", "", "Year6", ""];
  assert.deepEqual(payrollGrades([pupil("苏甲甲（VIC）", "101"), pupil("【旧】苏甲甲（WA）", "202")], [row]), [null, null]);
  assert.deepEqual(payrollGrades([pupil("苏甲甲（小宁的姐姐）", "1")], [["苏甲甲（小宁的妹妹）", "", "Year6", ""]]), [null]);
  assert.deepEqual(payrollGrades([pupil("苏甲甲（小宁的妹妹）", "1")], [["苏甲甲（小宁的妹妹）", "", "Year6", ""]]), ["Year6"]);
});

test("oversized roster cells are skipped without slow matching", () => {
  const pupil = { name: "苏甲甲", original: "苏甲甲", member: "1" };
  const rows = [[`苏甲甲${"(rose)".repeat(8000)}`, "", "Year6", ""], ["a".repeat(62000), "", "Year6", ""], ["苏甲甲", "", `Year${" ".repeat(60000)}x`, ""]];
  const started = performance.now();
  const grades = payrollGrades([pupil], rows);
  assert.deepEqual(grades, [null]);
  gradeReviews([pupil], rows, grades);
  assert.ok(performance.now() - started < 500);
});

test("shared trials with conflicting locations, disagreeing family notes and a literal trial number stay blank", () => {
  const trial = (name: string) => ({ name: `${name}（试听）`, original: name, member: "trial", shared: true });
  const row = ["苏甲甲", "", "Year8", "202"];
  assert.deepEqual(payrollGrades([trial("苏甲甲（WA）"), trial("苏甲甲（VIC）")], [row]), [null, null]);
  assert.deepEqual(payrollGrades([trial("苏甲甲（WA）")], [row]), ["Year8"]);
  const sister = ["苏甲甲（小宁的姐姐）", "", "Year9", ""];
  const pupil = { name: "苏甲甲（小宁的姐姐）", original: "苏甲甲（小宁的妹妹）", member: "101" };
  assert.deepEqual(payrollGrades([pupil], [sister]), [null]);
  assert.deepEqual(payrollGrades([{ ...pupil, original: pupil.name }], [sister]), ["Year9"]);
  assert.deepEqual(payrollGrades([{ name: "苏甲甲", original: "苏甲甲", member: "trial" }], [row]), [null]);
});
