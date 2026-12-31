import assert from "node:assert/strict";
import test from "node:test";
import { buildPayrollXlsx, payrollXlsxFilename, type PayrollExportEvidence, type PayrollWorkbookExport } from "../lib/payroll-export";
import { readXlsx } from "../lib/xlsx-reader";
import { payrollBranchDrafts } from "../lib/payroll-branch-review";
import { completeHourRecords, payrollStudentDetails, reviewSalaryAnnotations } from "../lib/payroll-complete-hours";
import { jiaowubaoCompletedLessonTeacherIdentityKey as teacherKey } from "../lib/jiaowubao-completed-lesson-reconciliation";

const teacher = { role: "primary" as const, sourceTeacherId: "source-1", sourceTeacherName: "Teacher One", teacherId: "teacher-1", teacherName: "Teacher One", teacherMatch: "source_id" };
test("source refresh keeps only the same learner group and rebinds the first worksheet key", () => {
  const evidence = fixture();
  const lesson = { ...evidence.lessons[0], sourceKey: "jwb-open-api:lesson:1:9:1" };
  const partner = { ...lesson, sourceKey: "jwb-open-api:lesson:1:9:2", memberId: "m2", studentId: "s2" };
  const input = { ...evidence, lessons: [lesson, partner] };
  const lines = workbook(input).rows[0].lines;
  const binding = payrollStudentDetails(completeHourRecords(input, "2026-09"))[0].binding;
  const annotations = [{ sourceKey: lesson.sourceKey, binding, grade: "Y10", note: "group note" }];
  const saved = { lines, annotations };
  const records = completeHourRecords(input, "2026-09");
  const unchanged = reviewSalaryAnnotations(saved, [...lines].reverse(), records);
  assert.deepEqual(unchanged.annotations, annotations);
  assert.deepEqual(unchanged.unmatchedAnnotations, []);
  for (const change of [{ studentId: "different" }, { sourceMemberId: "new" }, { studentName: "Other" }, { isTrial: true }]) {
    const current = [lines[0], { ...lines[1], ...change }];
    const blocked = reviewSalaryAnnotations(saved, current, records);
    assert.deepEqual(blocked.annotations, []);
    assert.deepEqual(blocked.unmatchedAnnotations, annotations);
  }
  assert.deepEqual(reviewSalaryAnnotations(saved, lines.slice(0, 1), records).annotations, []);
  assert.deepEqual(reviewSalaryAnnotations(saved, lines, []).annotations, []);
  const earlier = input.lessons.map((item) => ({ ...item, sourceKey: item.sourceKey.replace(":9:", ":8:"), calendarId: "cal-2" }));
  const newEvidence = { lessons: [...earlier, ...input.lessons], schedules: [
    ...input.schedules, { ...input.schedules[0], calendarId: "cal-2", sourceKey: "schedule-2" },
  ] };
  const current = workbook({ ...input, ...newEvidence }).rows[0].lines;
  const rebound = reviewSalaryAnnotations(saved, current, completeHourRecords(newEvidence, "2026-09"));
  const updated = payrollStudentDetails(completeHourRecords(newEvidence, "2026-09"))[0].binding;
  assert.deepEqual(rebound.annotations, [{ ...annotations[0], sourceKey: earlier[0].sourceKey, binding: updated }]);
});

test("withdrawn lesson moves the worksheet note only to an unchanged surviving roster", () => {
  const evidence = fixture();
  const pair = (calendarId: string) => ["1", "2"].map((memberId) => ({
    ...evidence.lessons[0], calendarId, branchId: "1", memberId, studentId: `student-${memberId}`,
    displayStudentName: `Learner ${memberId}`, sourceKey: `jwb-open-api:lesson:1:${calendarId}:${memberId}`,
  }));
  const first = pair("8");
  const remaining = pair("9");
  const schedules = ["8", "9"].map((calendarId) => ({ ...evidence.schedules[0], calendarId, sourceKey: `schedule-${calendarId}` }));
  const original = { ...evidence, lessons: [...first, ...remaining], schedules };
  const lines = workbook(original).rows[0].lines;
  const binding = payrollStudentDetails(completeHourRecords(original, "2026-09"))[0].binding;
  const annotation = { sourceKey: first[0].sourceKey, binding, grade: "Y10", note: "group note" };
  const saved = { lines, annotations: [annotation] };
  const current = { ...evidence, lessons: [...remaining].reverse(), schedules: schedules.slice(1) };
  const next = workbook(current).rows[0].lines;
  const records = completeHourRecords(current, "2026-09");
  assert.deepEqual(reviewSalaryAnnotations(saved, next, records), {
    annotations: [{ ...annotation, sourceKey: remaining[0].sourceKey, binding: payrollStudentDetails(records)[0].binding }], unmatchedAnnotations: [],
  });

  const unmatched = { annotations: [], unmatchedAnnotations: [annotation] };
  const currentOnly = reviewSalaryAnnotations({ ...saved, lines: lines.slice(0, 2) }, next, records);
  assert.deepEqual(currentOnly, unmatched);
  assert.deepEqual(reviewSalaryAnnotations(saved, [lines[1], ...next], records), unmatched);
  for (const change of [{ studentId: "other" }, { studentName: "Other" }, { isTrial: true },
    { sourceMemberId: "other" }]) {
    const amended = { ...lines[3], ...change };
    const previous = { ...saved, lines: [...lines.slice(0, 3), amended] };
    assert.deepEqual(reviewSalaryAnnotations(previous, [next[1], amended], records), unmatched);
  }
  // The course title changes the actual row type even when the raw isTrial flag stays false.
  const reclassified = completeHourRecords({
    lessons: remaining.map((lesson) => ({ ...lesson, courseTitle: "试听" })),
    schedules: [{ ...schedules[1], courseTitle: "试听" }],
  }, "2026-09");
  const trialLines = next.map((line) => ({ ...line, note: "2026-09-15 · 16:00-18:00 · 试听" }));
  assert.equal(reclassified[0].trial, true);
  assert.equal(reclassified[0].lessons.length, 2);
  assert.deepEqual(reviewSalaryAnnotations(saved, trialLines, reclassified), unmatched);
  const duplicate = { ...annotation, sourceKey: remaining[0].sourceKey, grade: "Y11" };
  const collision = reviewSalaryAnnotations({ lines, annotations: [annotation, duplicate] }, next, records);
  assert.deepEqual(collision, { annotations: [], unmatchedAnnotations: [annotation, duplicate] });
  const alternate = pair("10").map((lesson) => ({ ...lesson, courseTitle: "试听" }));
  const split = { ...current, lessons: [...remaining, ...alternate], schedules: [schedules[1],
    { ...schedules[1], calendarId: "10", sourceKey: "schedule-10", courseTitle: "试听" },
  ] };
  const splitLines = workbook(split).rows[0].lines;
  const splitRecords = completeHourRecords(split, "2026-09");
  assert.equal(new Set(splitRecords.map((record) => record.trial)).size, 2);
  const previouslyTogether = { ...annotation, binding: { trial: false, sourceKeys: [...binding.sourceKeys, ...alternate.map((l) => l.sourceKey)] } };
  const beforeSplit = { annotations: [previouslyTogether], lines: [...lines.slice(0, 2), ...splitLines] };
  assert.deepEqual(reviewSalaryAnnotations(beforeSplit, splitLines, splitRecords), { annotations: [], unmatchedAnnotations: [previouslyTogether] });
});

test("a schedule-only trial never transfers its note to a regular row with the same members", () => {
  const evidence = fixture();
  const pair = (calendarId: string) => ["1", "2"].map((memberId) => ({
    ...evidence.lessons[0], calendarId, branchId: "1", memberId, studentId: `student-${memberId}`,
    courseTitle: null, displayStudentName: `Learner ${memberId}`, sourceKey: `jwb-open-api:lesson:1:${calendarId}:${memberId}`,
  }));
  const first = pair("8");
  const second = pair("9");
  const source = (firstTitle: string, secondTitle: string) => ({ ...evidence, lessons: [...first, ...second],
    schedules: [firstTitle, secondTitle].map((courseTitle, i) => ({ ...evidence.schedules[0], courseTitle,
      calendarId: i ? "9" : "8", sourceKey: `schedule-${i}` })),
  });
  const original = source("试听", "English");
  const records = completeHourRecords(original, "2026-09");
  assert.deepEqual(records.map((r) => [r.trial, r.lessons.length]), [[true, 2], [false, 2]]);
  const [trialRow, regularRow] = payrollStudentDetails(records);
  assert.match(trialRow.name, /（试听）/u);
  assert.doesNotMatch(regularRow.name, /（试听）/u);
  assert.deepEqual(trialRow.binding, { trial: true, sourceKeys: first.map((l) => l.sourceKey) });
  const trial = { sourceKey: first[0].sourceKey, binding: trialRow.binding, grade: "Y10", note: "trial only" };
  const saved = { lines: workbook(original).rows[0].lines, annotations: [trial] };
  const current = { ...original, lessons: second, schedules: original.schedules.slice(1) };
  const review = (after: PayrollExportEvidence) => reviewSalaryAnnotations(saved, workbook(after).rows[0].lines,
    completeHourRecords(after, "2026-09"));
  const unmatched = { annotations: [], unmatchedAnnotations: [trial] };
  assert.deepEqual(review(current), unmatched);
  const regular = { sourceKey: second[0].sourceKey, binding: regularRow.binding, grade: "Y11", note: "regular only" };
  const next = workbook(current).rows[0].lines;
  const kept = completeHourRecords(current, "2026-09");
  assert.deepEqual(reviewSalaryAnnotations({ ...saved, annotations: [trial, regular] }, next, kept), {
    annotations: [regular], unmatchedAnnotations: [trial],
  });
  const legacy = { sourceKey: trial.sourceKey, grade: trial.grade, note: trial.note };
  assert.deepEqual(reviewSalaryAnnotations({ ...saved, annotations: [legacy] }, next, kept), {
    annotations: [], unmatchedAnnotations: [legacy],
  });
  assert.deepEqual(review(source("English", "English")), unmatched);
  assert.deepEqual(review({ ...current, schedules: [{ ...current.schedules[0], courseTitle: "试听" }] }), unmatched);
});

test("regular notes follow a new first lesson in a test-prep class after a schedule-only trial is withdrawn", () => {
  const evidence = fixture();
  const group = (calendarId: string, courseTitle: string | null, teamTitle: string) => ({
    lessons: ["1", "2"].map((memberId) => ({ ...evidence.lessons[0], calendarId, branchId: "1", memberId,
      studentId: `student-${memberId}`, displayStudentName: `Learner ${memberId}`, courseTitle, teamTitle,
      sourceKey: `jwb-open-api:lesson:1:${calendarId}:${memberId}` })),
    schedule: { ...evidence.schedules[0], calendarId, sourceKey: `schedule-${calendarId}`, courseTitle: courseTitle ?? "试听", teamTitle },
  });
  const retained = group("9", "英语", "常规班");
  const snapshot = (first: ReturnType<typeof group>) => {
    const lessons = [...first.lessons, ...retained.lessons];
    const input = { ...evidence, lessons, schedules: [first.schedule, retained.schedule] };
    const records = completeHourRecords(input, "2026-09");
    const lines = workbook(input).rows[0].lines.map((line, i) => {
      const item = lessons[i];
      return { ...line, note: [item.lessonDate, item.timeTitle, item.courseTitle, item.teamTitle].filter(Boolean).join(" · ") };
    });
    return { records, lines, details: payrollStudentDetails(records) };
  };
  const before = snapshot(group("7", null, "体验班"));
  const [trial, regular] = before.details.map(({ sourceKey, binding }) => ({ sourceKey, binding,
    grade: binding.trial ? "Y8" : "Y11", note: binding.trial ? "trial only" : "regular only" }));
  assert.deepEqual(before.details.map((detail) => detail.binding.trial), [true, false]);
  const saved = { lines: before.lines, annotations: [trial, regular] };
  for (const teamTitle of ["测试备考班", "试听后常规班"]) {
    const added = group("8", "英语", teamTitle);
    const after = snapshot(added);
    assert.deepEqual(after.records.map((record) => [record.trial, record.lessons.length]), [[false, 2], [false, 2]]);
    const sourceKeys = [...added.lessons, ...retained.lessons].map((lesson) => lesson.sourceKey);
    assert.deepEqual(reviewSalaryAnnotations(saved, after.lines, after.records), {
      annotations: [{ ...regular, sourceKey: sourceKeys[0], binding: { trial: false, sourceKeys } }], unmatchedAnnotations: [trial],
    });
  }
});

function fixture(): PayrollExportEvidence {
  return {
    revision: `sha256:${"a".repeat(64)}`, projectionRevision: `sha256:${"b".repeat(64)}`, publishedAt: "2026-10-02T00:00:00.000Z",
    lessonRowCount: 1, scheduleRowCount: 1, teacherLessonSourceKeys: [],
    matchCounts: { matchedStudents: 1, unmatchedStudents: 0, ambiguousStudents: 0, matchedTeachers: 1, unmatchedTeachers: 0, ambiguousTeachers: 0 },
    lessons: [{ sourceKey: "lesson-1", branchId: "branch-1", calendarId: "cal-1", memberId: "member-1", memberName: "Learner One",
      displayStudentName: "Learner One", studentId: "student-1", studentName: "Learner One", studentMatch: "source_id", lessonDate: "2026-09-15",
      timeTitle: "16:00-18:00", hours: 1.75, isTrial: false, attendanceCode: 1, attendanceTitle: "已到达", courseTitle: "English", teamTitle: "One", teachers: [teacher] }],
    schedules: [{ sourceKey: "schedule-1", calendarId: "cal-1", lessonDate: "2026-09-15", timeTitle: "16:00-18:00", courseTitle: "English", teamTitle: "One", teachers: [{ ...teacher, sourceTeacherHours: 1 }] }],
  };
}
function workbook(evidence: PayrollExportEvidence, month = "2026-09"): PayrollWorkbookExport {
  const roles = new Map([...evidence.lessons.flatMap((lesson) => lesson.teachers), ...evidence.schedules.flatMap((schedule) => schedule.teachers)].map((role) => [teacherKey(role), role]));
  const rows = [...roles].map(([key, role]) => {
    const lessons = evidence.lessons.filter((lesson) => lesson.teachers.some((link) => teacherKey(link) === key));
    return {
      teacherKey: key, teacherId: role.teacherId, teacherName: role.teacherName ?? "Pending", month, section: "Teachers", currency: "AUD" as const,
      status: "需核对", payrollHours: 0, sourceHours: null, amount: 987654, bankName: "PRIVATE BANK", bankAccount: "PRIVATE ACCOUNT", paymentNote: "PRIVATE PAYMENT",
      paymentMode: "review_only" as const,
      lines: lessons.map((lesson) => ({ studentName: lesson.displayStudentName ?? `${lesson.memberName ?? lesson.memberId}（待核对姓名）`,
        hours: lesson.hours, hoursIssue: lesson.hoursIssue, sourceKey: lesson.sourceKey, sourceMemberId: lesson.memberId, studentId: lesson.studentId,
        studentMatch: lesson.studentMatch, isTrial: lesson.isTrial, evidenceOnly: true, rate: 0, subtotal: 0 })),
    };
  });
  return { month, generatedAt: "2026-10-02T01:00:00.000Z", exportMode: "hours_complete", rows,
    evidence: { ...evidence, lessonRowCount: evidence.lessons.length, scheduleRowCount: evidence.schedules.length,
      teacherLessonSourceKeys: rows.map((row) => ({ teacherKey: row.teacherKey, sourceKeys: row.lines.map((line) => line.sourceKey) })) } };
}
async function sheets(input: PayrollWorkbookExport) {
  const result = await readXlsx(buildPayrollXlsx(input));
  return result.worksheets.map((sheet) => ({ name: sheet.name, rows: sheet.rows.map((row) => row.cells.map((cell) => cell.value)) }));
}

test("unmatched hours can stay without a currency while payable exports still require a region", async () => {
  const input = workbook(fixture());
  const pending = { ...input, rows: input.rows.map((row) => ({ ...row, currency: undefined })) };
  assert.ok((await sheets(pending))[0].rows.length > 0);
  const salary = salaryInput();
  assert.throws(() => buildPayrollXlsx({ ...salary, rows: [{ ...salary.rows[0], currency: undefined }] }), /币种/);
});

test("complete export preserves the four reference sheets and uses teacher role hours", async () => {
  const input = workbook(fixture());
  const result = await sheets(input);
  assert.deepEqual(result.map((sheet) => sheet.name), ["Sheet1", "学生明细", "课节原始明细", "数据说明"]);
  assert.equal(result[0].rows[0][0], "2026年9月教务宝课时表");
  assert.deepEqual(result[0].rows[2], ["序号", "教师姓名", "学生姓名", "课时（小时）", "课时费单价（小时）", "合计（待补费率）", "老师总课时（小时）", "老师总薪资（待补）", "老师薪资备注"]);
  assert.equal(result[0].rows[3][3], 1); assert.equal(result[0].rows[3][6], 1);
  for (const index of [4, 5, 7]) assert.ok(!result[0].rows[3][index]);
  assert.equal(result[1].rows[1][3], 1); assert.equal(result[1].rows[1][4], 1);
  assert.equal(result[1].rows[1][6], "2026-09-15 至 2026-09-15");
  assert.equal(result[1].rows[1][7], "已到达 1；请假 0；未签到 0");
  assert.equal(result[2].rows[1][5], 1);
  const source = new Map(result[3].rows.slice(2).map((row) => [row[0], row[1]]));
  assert.equal(source.get("教师总课时"), 1); assert.equal(source.get("学员总课时"), 1.75);
  assert.equal(source.get("来源修订"), input.evidence!.revision);
  assert.equal(source.get("映射修订"), input.evidence!.projectionRevision);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|987654|api\/cal\/list/u);
  assert.equal(payrollXlsxFilename("2027-01", "hours_complete"), "2027年01月教务宝课时表_完整版.xlsx");
});

test("a group lesson counts each teacher role once and does not allocate group hours to individual students", async () => {
  const evidence = fixture();
  const assistant = { ...teacher, role: "assistant" as const, teacherId: "teacher-2", sourceTeacherId: "source-2", teacherName: "Assistant" };
  const lessons = [evidence.lessons[0], { ...evidence.lessons[0], sourceKey: "lesson-2", memberId: "member-2", studentId: "student-2", memberName: "Learner Two", displayStudentName: "Learner Two" }].map((lesson) => ({ ...lesson, teachers: [teacher, assistant] }));
  const result = await sheets(workbook({ ...evidence, lessons, schedules: [{ ...evidence.schedules[0], teachers: [...evidence.schedules[0].teachers, { ...assistant, sourceTeacherHours: 0.5 }] }] }));
  assert.equal(result[2].rows.length, 3);
  assert.equal(result[2].rows.slice(1).reduce((sum, row) => sum + Number(row[5]), 0), 1.5);
  assert.equal(result[1].rows.slice(1).reduce((sum, row) => sum + Number(row[3]), 0), 1.5);
  assert.match(String(result[1].rows[1][2]), /Learner One.*Learner Two/u);
  assert.match(String(result[1].rows[1][9]), /小组课合列/u);
});

test("missing and conflicting role sources remain unknown and never use student hours or scheduled duration", async () => {
  const evidence = fixture();
  const missing = await sheets(workbook({ ...evidence, schedules: [] }));
  assert.equal(missing[0].rows[3][3], "待核对"); assert.equal(missing[2].rows[1][5], "待核对");
  assert.match(String(missing[2].rows[1][12]), /缺少可核实的排课角色关联/u);
  const missingSource = new Map(missing[3].rows.slice(2).map((row) => [row[0], row[1]]));
  assert.equal(missingSource.get("待核对课节"), 1);
  const noRoles = await sheets(workbook({ ...evidence, schedules: [{ ...evidence.schedules[0], teachers: [] }] }));
  const noRoleSource = new Map(noRoles[3].rows.slice(2).map((row) => [row[0], row[1]]));
  assert.equal(noRoleSource.get("老师角色明细行数"), 0);
  assert.equal(noRoleSource.get("教师总课时"), "待核对");
  const mismatch = { ...teacher, teacherId: "teacher-2", sourceTeacherId: "source-2", teacherName: "Other Teacher", sourceTeacherHours: 1 };
  const conflict = await sheets(workbook({ ...evidence, schedules: [{ ...evidence.schedules[0], teachers: [mismatch] }] }));
  assert.equal(conflict[2].rows.length, 3);
  assert.ok(conflict[2].rows.slice(1).some((row) => row[5] === "待核对"));
  assert.match(JSON.stringify(conflict), /双源课节资料冲突待核对/u);
});

test("finite outliers retain their source value while unsafe totals stay unknown", async () => {
  const evidence = fixture();
  const anomalous = (hours: number) => workbook({ ...evidence, schedules: [{ ...evidence.schedules[0], teachers: [{ ...teacher, sourceTeacherHours: hours, sourceTeacherHoursIssue: "out_of_range" }] }] });
  const result = await sheets(anomalous(58.53));
  assert.equal(result[2].rows[1][5], 58.53); assert.equal(result[0].rows[3][6], 58.53);
  assert.match(String(result[2].rows[1][12]), /老师角色课时待核对/u);
  const unsafe = await sheets(anomalous(1e13));
  assert.equal(unsafe[2].rows[1][5], "10000000000000"); assert.equal(unsafe[0].rows[3][6], "待核对");
  assert.throws(() => buildPayrollXlsx(anomalous(Infinity)), /课时格式无效/u);
});

test("shared trial candidates and unknown names retain raw accounts without becoming confirmed identities", async () => {
  const evidence = fixture();
  const lesson = { ...evidence.lessons[0], memberName: "试听学员B", displayStudentName: "Candidate One", studentMatch: "trial_course_title" };
  const result = await sheets(workbook({ ...evidence, lessons: [lesson] }));
  assert.equal(result[2].rows[1][6], "试听学员B"); assert.equal(result[2].rows[1][7], "Candidate One（试听）");
  assert.equal(result[2].rows[1][10], "是"); assert.match(String(result[2].rows[1][12]), /候选待核对/u);
  const unknown = await sheets(workbook({ ...evidence, lessons: [{ ...lesson, displayStudentName: null }] }));
  assert.match(String(unknown[0].rows[3][8]), /待核对/u);
  assert.equal(unknown[2].rows[1][6], "试听学员B");
});

test("complete export rejects duplicate schedule evidence, invalid dates and incomplete source mapping", () => {
  const evidence = fixture();
  assert.throws(() => buildPayrollXlsx(workbook({ ...evidence, schedules: [evidence.schedules[0], evidence.schedules[0]] })), /重复排课来源键/u);
  assert.throws(() => completeHourRecords({ ...evidence, lessons: [{ ...evidence.lessons[0], lessonDate: "2026-09-31" }] }, "2026-09"), /无效的课节日期/u);
  assert.throws(() => buildPayrollXlsx({ ...workbook(evidence), evidence: { ...workbook(evidence).evidence!, teacherLessonSourceKeys: [] } }), /不完整或不一致/u);
  assert.throws(() => buildPayrollXlsx({ ...workbook(evidence), evidence: undefined }), /缺少完整双源快照/u);
});

test("complete template follows selected month across years and treats spreadsheet formulas as plain names", async () => {
  const evidence = fixture();
  const name = '=HYPERLINK("https://example.invalid")';
  const result = await sheets(workbook({ ...evidence, lessons: [{ ...evidence.lessons[0], displayStudentName: name, lessonDate: "2027-01-02" }], schedules: [{ ...evidence.schedules[0], lessonDate: "2027-01-02" }] }, "2027-01"));
  assert.equal(result[0].rows[0][0], "2027年1月教务宝课时表"); assert.equal(result[1].rows[1][2], name);
  assert.match(JSON.stringify(result[3].rows), /2027-01-01 至 2027-01-31/u);
});

test("zero hours stay numeric and test teacher accounts remain explicitly pending", async () => {
  const evidence = fixture();
  const role = { ...teacher, sourceTeacherName: "测试老师账号", teacherName: "测试老师账号", sourceTeacherHours: 0 };
  const result = await sheets(workbook({ ...evidence, lessons: [{ ...evidence.lessons[0], hours: 0, teachers: [role] }], schedules: [{ ...evidence.schedules[0], teachers: [role] }] }));
  assert.equal(result[0].rows[3][3], 0); assert.equal(result[0].rows[3][6], 0);
  assert.equal(result[2].rows[1][5], 0); assert.match(String(result[2].rows[1][12]), /测试老师账号待核对/u);
});

test("repeated teacher-student lessons aggregate role hours, dates and attendance across courses", async () => {
  const evidence = fixture();
  const lessons = [evidence.lessons[0], { ...evidence.lessons[0], sourceKey: "lesson-2", calendarId: "cal-2", lessonDate: "2026-09-22", attendanceTitle: "请假" },
    { ...evidence.lessons[0], sourceKey: "lesson-3", calendarId: "cal-3", lessonDate: "2026-09-23", courseTitle: "Maths" }];
  const schedules = lessons.map((lesson) => ({ ...evidence.schedules[0], sourceKey: `schedule-${lesson.calendarId}`, calendarId: lesson.calendarId, lessonDate: lesson.lessonDate, courseTitle: lesson.courseTitle }));
  const result = await sheets(workbook({ ...evidence, lessons, schedules }));
  assert.equal(result[0].rows.length, 4); assert.equal(result[0].rows[3][3], 3); assert.equal(result[0].rows[3][6], 3);
  assert.equal(result[1].rows.length, 3); assert.equal(result[1].rows[1][3], 2); assert.equal(result[1].rows[1][4], 2);
  assert.equal(result[1].rows[1][6], "2026-09-15 至 2026-09-22"); assert.equal(result[1].rows[1][7], "已到达 1；请假 1；未签到 0");
});


test("historical branch-less rows can show only explicitly pending candidate associations", async () => {
  const evidence = fixture();
  const result = await sheets(workbook({ ...evidence, lessons: [{ ...evidence.lessons[0], branchId: "~" }] }));
  assert.equal(result[0].rows[3][3], 1); assert.match(String(result[0].rows[3][2]), /关联待核对/u);
  assert.match(String(result[1].rows[1][2]), /关联待核对/u);
  assert.match(String(result[2].rows[1][7]), /关联待核对/u);
  assert.match(String(result[2].rows[1][12]), /分校来源缺失.*候选/u);
  assert.match(JSON.stringify(result[3].rows), /全表分校缺失.*课节原始明细/u);
  const partial = await sheets(workbook({ ...evidence, lessons: [evidence.lessons[0],
    { ...evidence.lessons[0], calendarId: "cal-2", sourceKey: "lesson-2", branchId: "~" }] }));
  assert.match(JSON.stringify(partial[3].rows), /部分分校缺失（1\/2/u);
  assert.ok(partial[2].rows.some((row) => row[0] === "cal-2" && String(row[12]).includes("分校来源缺失")));
  const other = { ...evidence.lessons[0], sourceKey: "lesson-2", memberId: "member-2", studentId: "student-2", displayStudentName: "Learner Two", branchId: "~" };
  const grouped = await sheets(workbook({ ...evidence, lessons: [{ ...evidence.lessons[0], branchId: "~" }, other] }));
  for (const [sheet, column] of [[0, 2], [1, 2], [2, 7]]) {
    const name = String(grouped[sheet].rows[sheet === 0 ? 3 : 1][column]);
    assert.equal(name, "Learner One（关联待核对）、Learner Two（关联待核对）");
  }
});

test("conflicting metadata never assigns role hours to a learner", async () => {
  const evidence = fixture();
  for (const change of [{ lessonDate: "2026-09-16" }, { timeTitle: "11:00-12:00" }, { courseTitle: "Different" }, { teamTitle: "Different" }]) {
    const result = await sheets(workbook({ ...evidence, lessons: [{ ...evidence.lessons[0], ...change }] }));
    const detail = result[1].rows.slice(1);
    assert.equal(detail.find((row) => row[2] === "Learner One")?.[3], "待核对");
    assert.equal(detail.find((row) => String(row[2]).includes("未分配老师课时"))?.[3], 1);
    assert.equal(result[0].rows[3][6], 1);
  }
});

test("distinct schedule sources sharing a calendar retain both credits without assigning them to the learner", async () => {
  const evidence = fixture();
  const result = await sheets(workbook({ ...evidence, schedules: [evidence.schedules[0], { ...evidence.schedules[0], sourceKey: "schedule-duplicate-calendar", teachers: [{ ...teacher, sourceTeacherHours: 2 }] }] }));
  assert.equal(result[2].rows.length, 4);
  assert.deepEqual(result[2].rows.slice(1).map((row) => row[5]).sort(), [1, 2, "待核对"]);
  assert.equal(result[0].rows[3][6], 3);
  assert.equal(result[1].rows.slice(1).find((row) => row[2] === "Learner One")?.[3], "待核对");
});

test("multiple branches and extra schedule teacher roles keep learner hours unallocated", async () => {
  const evidence = fixture();
  const other = { ...evidence.lessons[0], sourceKey: "lesson-other-branch", branchId: "other", memberId: "member-2", displayStudentName: "Other Learner" };
  const branches = await sheets(workbook({ ...evidence, lessons: [evidence.lessons[0], other] }));
  assert.ok(branches[1].rows.slice(1).filter((row) => !String(row[2]).includes("未分配老师课时")).every((row) => row[3] === "待核对"));
  const roles = await sheets(workbook({ ...evidence, schedules: [{ ...evidence.schedules[0], teachers: [...evidence.schedules[0].teachers, { ...teacher, role: "assistant", sourceTeacherId: "assistant", teacherId: "assistant", sourceTeacherHours: 0.5 }] }] }));
  assert.ok(roles[1].rows.slice(1).filter((row) => row[2] === "Learner One").every((row) => row[3] === "待核对"));
});


test("absent schedule metadata cannot hide contradictory learner facts", async () => {
  const evidence = fixture();
  const other = { ...evidence.lessons[0], sourceKey: "lesson-2", memberId: "member-2", studentId: "student-2", displayStudentName: "Learner Two", timeTitle: "11:00-12:00", courseTitle: "Maths", teamTitle: "Another class" };
  const result = await sheets(workbook({ ...evidence, lessons: [evidence.lessons[0], other], schedules: [{ ...evidence.schedules[0], timeTitle: null, courseTitle: null, teamTitle: null }] }));
  assert.equal(result[2].rows.length, 4);
  assert.ok(result[1].rows.slice(1).filter((row) => !String(row[2]).includes("未分配老师课时")).every((row) => row[3] === "待核对"));
  assert.equal(result[0].rows[3][6], 1);
});

test("conflicting learners retain each source date, time, course, name and attendance", async () => {
  const evidence = fixture();
  const other = { ...evidence.lessons[0], sourceKey: "lesson-2", memberId: "member-2", studentId: "student-2", memberName: "Learner Two", displayStudentName: "Learner Two", lessonDate: "2026-09-16", timeTitle: "11:00-12:00", courseTitle: "Maths", attendanceTitle: "请假" };
  const result = await sheets(workbook({ ...evidence, lessons: [evidence.lessons[0], other] }));
  const raw = result[2].rows.slice(1);
  assert.equal(raw.length, 3);
  assert.deepEqual(raw.filter((row) => row[5] === "待核对").map((row) => [row[1], row[2], row[6], row[8], row[9]]), [
    ["2026-09-15", "16:00-18:00", "Learner One", "English", "已到达"],
    ["2026-09-16", "11:00-12:00", "Learner Two", "Maths", "请假"],
  ]);
  assert.equal(raw.filter((row) => typeof row[5] === "number").reduce((sum, row) => sum + Number(row[5]), 0), 1);
});


test("learner-only teachers do not obscure known schedule totals or add physical role events", async () => {
  const evidence = fixture();
  const otherTeacher = { ...teacher, teacherId: "teacher-2", sourceTeacherId: "source-2", teacherName: "Pending Teacher", sourceTeacherName: "Pending Teacher" };
  const result = await sheets(workbook({ ...evidence, lessons: [{ ...evidence.lessons[0], teachers: [otherTeacher] }] }));
  const source = new Map(result[3].rows.slice(2).map((row) => [row[0], row[1]]));
  assert.equal(source.get("教师总课时"), 1);
  assert.equal(source.get("老师角色明细行数"), 1);
  const pendingTeacher = result[0].rows.slice(3).find((row) => row[1] === "Pending Teacher")!;
  assert.equal(pendingTeacher[6], "待核对"); assert.match(String(pendingTeacher[8]), /课节 待核对/u);
  const detail = result[1].rows.slice(1).find((row) => row[1] === "Pending Teacher")!;
  assert.equal(detail[3], "待核对"); assert.equal(detail[4], "待核对");
});


test("unallocated trial schedule credits keep the course flag without student allocation", async () => {
  const evidence = fixture();
  for (const courseTitle of ["试听 English", "测试 English"]) {
    for (const lessons of [[], evidence.lessons]) {
      const result = await sheets(workbook({ ...evidence, lessons, schedules: [{ ...evidence.schedules[0], courseTitle }] }));
      const rawCredit = result[2].rows.slice(1).find((row) => row[5] === 1)!;
      assert.equal(rawCredit[10], "是"); assert.match(String(rawCredit[7]), /未分配老师课时/u);
      const detailCredit = result[1].rows.slice(1).find((row) => row[3] === 1)!;
      assert.equal(detailCredit[8], "试听"); assert.match(String(result[0].rows[3][8]), /试听 1/u);
      const source = new Map(result[3].rows.slice(2).map((row) => [row[0], row[1]]));
      assert.equal(source.get("试听/测试账号或课程标识课节"), 1);
      assert.equal(source.get("老师角色明细行数"), 1);
      if (!lessons.length) {
        assert.match(String(rawCredit[12]), /缺少学生消课记录/u);
        assert.doesNotMatch(String(rawCredit[12]), /冲突/u);
      }
    }
  }
});


test("partial months export the same four sheets with exact cutoff and blank salary fields", async () => {
  const evidence = { ...fixture(), dataThrough: "2026-09-20", provisional: true };
  const input = workbook(evidence);
  const result = await sheets(input);
  assert.deepEqual(result.map((sheet) => sheet.name), ["Sheet1", "学生明细", "课节原始明细", "数据说明"]);
  assert.match(JSON.stringify(result[3].rows), /2026-09-01 至 2026-09-20/u);
  assert.match(JSON.stringify(result[3].rows), /月中核对版/u);
  for (const index of [4, 5, 7]) assert.ok(!result[0].rows[3][index]);
  assert.throws(() => buildPayrollXlsx({ ...input, exportMode: undefined }), /月中/u);
  assert.throws(() => buildPayrollXlsx(workbook({ ...evidence, dataThrough: "2026-09-14" })), /截止/u);
});

test("worksheet prices different groups by role hours and refuses forged detail totals", async () => {
  const original = salaryInput();
  const { lessons, schedules } = original.evidence!;
  const other = { ...lessons[0], sourceKey: "third", calendarId: "c2", memberId: "m3", studentId: "s3", displayStudentName: "Third" };
  const second = { ...schedules[0], sourceKey: "slot-2", calendarId: "c2" };
  const input = workbook({ ...fixture(), lessons: [...lessons, other], schedules: [...schedules, second] });
  const pay = { ...original.rows[0], lines: input.rows[0].lines, hourAdjustment: undefined, sourceHours: 2, payrollHours: 2, amount: 75,
    detailRates: [{ sourceKey: "third", rate: 40, hours: 1 }] };
  const sheet = { ...input, exportMode: "salary_month" as const, rows: [pay], template: { NZD: 3 } };
  const [result] = await sheets(sheet);
  assert.deepEqual(result.rows.find((r) => r[2] === "Third")?.slice(3, 6), [1, 40, 40]);
  assert.equal(result.rows.find((r) => r[1] === "Teacher One")?.[7], 75);
  for (const bad of [{ sourceKey: "second" }, { hours: 0.5 }]) {
    const detailRates = [{ ...pay.detailRates[0], ...bad }];
    assert.throws(() => buildPayrollXlsx({ ...sheet, rows: [{ ...pay, detailRates }] }));
  }
});

function salaryInput(): PayrollWorkbookExport {
  const evidence = fixture();
  const second = { ...evidence.lessons[0], sourceKey: "second", memberId: "m2", studentId: "s2", displayStudentName: "Learner Two" };
  const input = workbook({ ...evidence, lessons: [...evidence.lessons, second] });
  const row = { ...input.rows[0], currency: "NZD" as const, paymentMode: "payable" as const, status: "已锁定",
    sourceHours: 1, payrollHours: 1.25, hourlyRate: 35, amount: 43.75, hourAdjustment: { hours: 0.25, reason: "补课确认" },
    lockedBy: "approver", lockedAt: "2026-10-02T00:03:00Z" };
  return { ...input, exportMode: "salary_month", rows: [row] };
}

test("draft filters exclude schedule-only hours and split partially eligible student groups", async () => {
  const base = fixture();
  const first = { ...base.lessons[0], branchId: "~" };
  const credit = (n: number) => ({ ...base.schedules[0], sourceKey: `schedule-${n}`, calendarId: `cal-${n}`,
    teachers: [{ ...teacher, sourceTeacherHours: n }] });
  for (const mixed of [false, true]) {
    const rejected = { ...first, sourceKey: "lesson-3", calendarId: "cal-3", teamTitle: null };
    const lessons = mixed ? [first, rejected] : [first];
    const schedules = mixed ? [credit(1), credit(2), credit(3)] : [credit(1), credit(2)];
    const draft = payrollBranchDrafts(lessons, schedules).get(teacher.teacherId)!;
    assert.equal(draft.sourceHours, 1);
    assert.deepEqual([...draft.keys], [first.sourceKey]);
    const input = workbook({ ...base, lessons, schedules });
    const details = payrollStudentDetails(completeHourRecords({ lessons, schedules }, input.month), draft.keys);
    const review = new Map([[input.rows[0].teacherKey, details.map((item) => ({
      sourceKey: item.sourceKey, draft: item.excluded ? "excluded" as const : "included" as const, issues: [],
    }))]]);
    const [, detail] = await sheets({ ...input, exportMode: "salary_month", template: {}, review });
    const byStatus = (status: string) => detail.rows.slice(3).filter((r) => r[3] === status).map((r) => r[2]);
    assert.deepEqual(byStatus("已计入"), [1]);
    assert.deepEqual(byStatus("未计入"), mixed ? [2, 3] : [2]);
    assert.equal(detail.rows[1][3], mixed ? 6 : 3);
    const stale = details.map((item) => ({ sourceKey: item.sourceKey, draft: "included" as const, issues: [] }));
    const [, checked] = await sheets({ ...input, exportMode: "salary_month", template: {},
      review: new Map([[input.rows[0].teacherKey, stale]]) });
    assert.deepEqual(checked.rows.slice(3).map((row) => row[3]), detail.rows.slice(3).map((row) => row[3]));
  }
});

test("a saved teacher and reference in the same currency keep separate hours and payment totals", async () => {
  const b = fixture();
  const next = { ...teacher, teacherId: "teacher-2", sourceTeacherId: "source-2", teacherName: "Teacher Two", sourceTeacherName: "Teacher Two" };
  const pair = workbook({ ...b, lessons: [...b.lessons, { ...b.lessons[0], sourceKey: "lesson-2", calendarId: "cal-2", teachers: [next] }],
    schedules: [...b.schedules, { ...b.schedules[0], sourceKey: "schedule-2", calendarId: "cal-2", teachers: [{ ...next, sourceTeacherHours: 2 }] }] });
  const locked = { ...pair.rows[0], status: "已锁定", lockedBy: "manager", lockedAt: "2026-10-02T00:00:00Z", paymentMode: "payable" as const,
    hourlyRate: 35, amount: 35, sourceHours: 1, payrollHours: 1, currency: "CNY" as const };
  const preview = { currency: "CNY" as const, grade: "Y7", gradeReference: true, rate: 42, reference: true };
  const review = new Map([[pair.rows[1].teacherKey, [{ sourceKey: "lesson-2", draft: "included" as const, issues: ["branch"], preview }]]]);
  const input = { ...pair, exportMode: "salary_month" as const, rows: [locked, pair.rows[1]], template: {}, review };
  const [main, pending] = await sheets(input);
  const subtotal = main.rows.find((r) => String(r[1]).includes("国内小计"))!;
  assert.deepEqual([subtotal[3], subtotal[7]], [3, 35]);
  assert.equal(main.rows.find((r) => String(r[0]).includes("本月总计"))?.[7], "缺少数据");
  const row = main.rows.find((r) => r[1] === "Teacher Two")!;
  assert.deepEqual(row.slice(3, 8), [2, 42, "待锁定", 2, "待锁定"]);
  assert.match(String(row[8]), /Y7.*腾讯/su);
  assert.equal(pending.rows.length, 4);
  assert.equal(pending.rows[3][0], "Teacher Two");
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE|987654/u);
});

test("draft template restores the region, grade, reference rate and hours without unlocking pay", async () => {
  const data = workbook(fixture());
  const review = new Map([[data.rows[0].teacherKey, [{ sourceKey: "lesson-1", draft: "included" as const,
    issues: ["branch"], preview: { currency: "CNY" as const, grade: "Y9", tier: "Tier A", rate: 36, reference: true } }]]]);
  const input = { ...data, exportMode: "salary_month" as const, template: {}, review,
    evidence: { ...data.evidence!, dataThrough: "2026-09-20", provisional: true } };
  const [main, pending] = await sheets(input);
  const detail = main.rows.find((r) => r[1] === "Teacher One")!;
  assert.deepEqual(detail.slice(3, 8), [1, 36, "待锁定", 1, "待锁定"]);
  assert.match(String(detail[8]), /Y9/);
  assert.equal(detail[9], "Tier A");
  assert.match(String(detail[12]), /上月/);
  assert.equal(main.rows.find((r) => String(r[1]).includes("国内小计"))?.[3], 1);
  assert.equal(main.rows.find((r) => String(r[0]).includes("合计"))?.[3], 1);
  assert.equal(main.rows.find((r) => String(r[0]).includes("合计"))?.[7], "缺少数据");
  assert.equal(pending.rows.length, 4);
  assert.doesNotMatch(JSON.stringify(main), /PRIVATE|987654/u);
  const denied = new Map([[data.rows[0].teacherKey, [{ ...review.get(data.rows[0].teacherKey)![0], draft: "excluded" as const }]]]);
  const [rejected] = await sheets({ ...input, review: denied });
  assert.doesNotMatch(JSON.stringify(rejected), /Tier A|Y9|PRIVATE/u);
  assert.equal(rejected.rows.find((r) => r[1] === "Teacher One")?.[4], "缺少数据");
});

test("monthly review exports the actual cutoff and filterable pending hours without payroll data", async () => {
  const base = salaryInput();
  const input = { ...base, template: {}, evidence: { ...base.evidence!, dataThrough: "2026-09-20", provisional: true },
    rows: [{ ...base.rows[0], paymentMode: "review_only" as const, annotations: [{ sourceKey: "lesson-1", grade: "SECRET", note: "SECRET" }] }],
    review: new Map([[base.rows[0].teacherKey, [{ sourceKey: "lesson-1", draft: "excluded" as const, issues: ["source", "SECRET"] }]]]) };
  const result = await sheets(input);
  assert.deepEqual(result.map((s) => s.name), ["Sheet1", "待核对明细"]);
  const [salary, detail] = result.map((s) => s.rows);
  assert.match(String(salary[0][0]), /月中核对.*2026-09-20/u);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|SECRET|43\.75|补课确认/u);
  assert.equal(salary.find((r) => r[1] === "Teacher One")?.[3], 1);
  assert.equal(salary.find((r) => String(r[1]).includes("国内小计"))?.[7], "缺少数据");
  assert.equal(salary.find((r) => String(r[0]).includes("合计"))?.[7], "缺少数据");
  assert.deepEqual(detail[1].slice(1, 4), [1, "可见课时", 1]);
  assert.equal(detail[3][0], "Teacher One");
  assert.deepEqual(String(detail[3][1]).split("、").sort(), ["Learner One", "Learner Two"]);
  assert.equal(detail[3][2], 1);
  assert.ok(detail[3].includes("未计入"));
  assert.match(JSON.stringify(detail[3]), /来源冲突/u);
  const xml = new TextDecoder().decode(buildPayrollXlsx(input));
  assert.match(xml, /autoFilter ref="A3:[A-Z]4"/);
  assert.match(xml, /SUBTOTAL\(109,C4:C4\)/);
  assert.equal(payrollXlsxFilename(input.month, input.exportMode, input.evidence.dataThrough), "2026年09月教师薪资表_月中核对_截至2026-09-20.xlsx");
  assert.throws(() => buildPayrollXlsx({ ...input, rows: base.rows }), /月中/);
  assert.throws(() => buildPayrollXlsx({ ...input, template: undefined }), /月中/);
  assert.throws(() => buildPayrollXlsx({ ...input, generatedAt: "2026-09-19T21:00:00.000Z" }), /昨日|截止/);
  assert.throws(() => buildPayrollXlsx({ ...input, evidence: { ...input.evidence, dataThrough: "2026-09-14" } }), /截止/);
});

test("worksheet exports all twelve closed months with independent teacher, conversion and monthly totals", async () => {
  const base = salaryInput();
  for (let m = 1; m <= 12; m++) {
    const month = `2026-${String(m).padStart(2, "0")}`;
    const date = new Date(Date.UTC(2026, m, 0)).toISOString().slice(0, 10);
    const evidence = { ...base.evidence!, dataThrough: date, provisional: false,
      lessons: base.evidence!.lessons.map((r) => ({ ...r, lessonDate: date })),
      schedules: base.evidence!.schedules.map((r) => ({ ...r, lessonDate: date })) };
    const input = { ...base, evidence, month, generatedAt: "2027-01-01T01:00:00.000Z", template: { NZD: 3.25 },
      rows: [{ ...base.rows[0], month, teacherName: `Updated ${month}` }] };
    const [sheet] = await sheets(input);
    assert.equal(sheet.rows[0][0], `2026年${m}月薪资统计表`);
    assert.equal(sheet.rows.find((r) => r[1] === `Updated ${month}`)?.[7], 43.75);
    assert.equal(sheet.rows.find((r) => r[0] === "本月总计（人民币元）")?.[7], 142.19);
  }
});

test("template keeps one worksheet, group formulas, current notes, leading zeros and explicit conversion", async () => {
  const source = salaryInput();
  const row = { ...source.rows[0], bankAccount: "0012345", bankName: "Synthetic Bank", section: "Tier One",
    annotations: [{ sourceKey: "lesson-1", grade: "Year 9", note: "=1+1" }] };
  const input = { ...source, rows: [row], template: { NZD: 3.25 } };
  const result = await sheets(input);
  assert.deepEqual(result.map((s) => s.name), ["Sheet1"]);
  const rows = result[0].rows;
  assert.equal(rows[0][0], "2026年9月薪资统计表");
  assert.equal(rows[2][9], "薪资分层");
  const first = rows.find((r) => r[1] === "Teacher One")!;
  assert.deepEqual(first.slice(3, 8), [1, 35, 35, 1.25, 43.75]);
  assert.match(String(first[8]), /Year 9.*=1\+1/s);
  assert.deepEqual(first.slice(9, 12), ["Tier One", "Synthetic Bank", "0012345"]);
  assert.equal(rows.find((r) => r[0] === "本月总计（人民币元）")?.[7], 142.19);
  const xml = new TextDecoder().decode(buildPayrollXlsx(input));
  assert.match(xml, /mergeCell ref="A1:I1"/);
  assert.match(xml, /mergeCell ref="K(\d+):K\d+"/);
  assert.match(xml, /width="37.1875"/);
  assert.match(xml, /paperSize="9" orientation="portrait"/);
  assert.doesNotMatch(xml, /<f>=?1\+1<\/f>/);
  assert.equal((await sheets({ ...input, template: {} }))[0].rows.find((r) => r[0] === "本月总计（人民币元）")?.[7], "缺少数据");
  assert.throws(() => buildPayrollXlsx({ ...input, template: { NZD: -1 } }), /汇率/);
});

test("a locked test account lists its hours at zero pay, while any other zero rate is refused", async () => {
  const source = salaryInput();
  const named = (teacherName: string) => {
    const rename = <T extends { teachers: readonly object[] }>(item: T) => ({ ...item, teachers: item.teachers.map((link) => ({ ...link, teacherName })) });
    return { ...source.evidence!, lessons: source.evidence!.lessons.map(rename), schedules: source.evidence!.schedules.map(rename) } as PayrollExportEvidence;
  };
  const account = { ...source.rows[0], teacherName: "测试账号One（校长）", currency: "AUD" as const, section: "教务宝已消课",
    bankName: "", bankBsb: "", bankAccount: "", annotations: [], hourAdjustment: undefined, payrollHours: 1, hourlyRate: 0, amount: 0 };
  const input = { ...source, evidence: named(account.teacherName), rows: [account], template: { AUD: 4.7 } };
  for (const template of [input.template, undefined]) {
    const [main] = await sheets({ ...input, template });
    const row = main.rows.find((r) => r[1] === account.teacherName)!;
    assert.deepEqual(row.slice(3, 8), [1, 0, 0, 1, 0]);
    assert.doesNotMatch(JSON.stringify(row), /缺少数据/u);
    assert.equal(main.rows.find((r) => r.some((value) => String(value).includes("小计（AUD）")))?.[7], 0);
  }
  const [main] = await sheets(input);
  assert.equal(main.rows.find((r) => r[0] === "本月总计（人民币元）")?.[7], 0);
  const xml = new TextDecoder().decode(buildPayrollXlsx(input));
  assert.match(xml, /E\d+(?:>|&gt;)=0\)/u);
  const draft = { ...input, template: {}, rows: [{ ...account, paymentMode: "review_only" as const }],
    review: new Map([[account.teacherKey, [{ sourceKey: "lesson-1", draft: "included" as const, issues: ["branch"],
      preview: { currency: "AUD" as const, rate: 0 } }]]]) };
  const [pending] = await sheets(draft);
  const waiting = pending.rows.find((r) => r[4] === 0)!;
  assert.deepEqual(waiting.slice(3, 8), [1, 0, "待锁定", 1, "待锁定"]);
  assert.doesNotMatch(JSON.stringify(waiting), /缺少数据/u);
  const adjusted = { ...account, hourAdjustment: { hours: 0.25, reason: "补课" }, payrollHours: 1.25 };
  const [extra] = await sheets({ ...input, rows: [adjusted] });
  assert.equal(extra.rows.find((r) => r[1] === account.teacherName)?.[7], 0);
  // The payroll row still says 测试账号, but the lesson evidence names an ordinary teacher.
  const ordinary = named("Teacher One");
  assert.throws(() => buildPayrollXlsx({ ...input, evidence: ordinary }), /锁定/u);
  assert.throws(() => buildPayrollXlsx({ ...draft, evidence: ordinary }), /预填/u);
});

test("template never copies draft money or private notes and keeps incomplete totals visibly missing", async () => {
  const source = salaryInput();
  const input = { ...source, template: { NZD: 3 }, rows: [{ ...source.rows[0], paymentMode: "review_only" as const,
    annotations: [{ sourceKey: "lesson-1", grade: "SECRET GRADE", note: "SECRET NOTE" }] }] };
  const result = await sheets(input);
  const main = result[0].rows;
  assert.doesNotMatch(JSON.stringify(result), /SECRET|PRIVATE|43\.75|补课确认/u);
  assert.equal(main.find((r) => r[1] === "Teacher One")?.[3], 1);
  assert.equal(main.find((r) => r[0] === "本月总计（人民币元）")?.[7], "缺少数据");
  assert.equal((await sheets({ ...input, exportMode: "hours_complete" } )).length, 4);
});

test("salary month uses teacher role hours once, includes the correction, and preserves the private hours-only export", async () => {
  const input = salaryInput();
  const result = await sheets(input);
  assert.equal(payrollXlsxFilename(input.month, input.exportMode), "2026年09月教师薪资表.xlsx");
  const rows = result[0].rows;
  const teacher = rows.find((r) => r[1] === "Teacher One")!;
  assert.deepEqual(String(teacher[2]).split("、").sort(), ["Learner One", "Learner Two"]);
  assert.deepEqual(teacher.slice(3, 8), [1, 35, 35, 1.25, 43.75]);
  assert.equal(teacher[11], "PRIVATE ACCOUNT");
  assert.equal(rows.find((r) => r[2] === "计薪课时调整")?.[5], 8.75);
  assert.equal(rows.find((r) => r[0] === "新西兰小计（NZD）")?.[7], 43.75);
  const hoursOnly = await sheets({ ...input, exportMode: "hours_complete" });
  assert.doesNotMatch(JSON.stringify(hoursOnly), /PRIVATE|补课确认|43\.75/u);
});

test("salary month requires branch verification for historical evidence even on a locked row", async () => {
  const input = salaryInput();
  const evidence = { ...input.evidence!, lessons: input.evidence!.lessons.map((row) => ({ ...row, branchId: "~" })) };
  const row = input.rows[0];
  const branchReview = { teacherId: row.teacherId!, month: input.month, branch: "North", reviewedBy: "admin",
    reviewedAt: "2026-10-02T00:00:00.000Z", sourceRevision: evidence.revision!, sourceProjectionRevision: evidence.projectionRevision! };
  const verified = { ...row, branchReview };
  assert.throws(() => buildPayrollXlsx({ ...input, evidence }), /分校/);
  for (const change of [{ month: "2026-10" }, { teacherId: "teacher-2" }, { sourceProjectionRevision: "stale" }]) {
    assert.throws(() => buildPayrollXlsx({ ...input, evidence, rows: [{ ...row, branchReview: { ...branchReview, ...change } }] }), /分校/);
  }
  const pending = await sheets({ ...input, evidence, rows: [{ ...row, status: "需核对", paymentMode: "review_only" }] });
  assert.doesNotMatch(JSON.stringify(pending), /PRIVATE|补课确认|43\.75/u);
  const result = await sheets({ ...input, evidence, rows: [verified] });
  assert.deepEqual(result[0].rows.find((r) => r[1] === "Teacher One")!.slice(3, 8), [1, 35, 35, 1.25, 43.75]);
  assert.match(JSON.stringify(result[0]), /North/u);
  const [template] = await sheets({ ...input, evidence, rows: [verified], template: {} });
  assert.doesNotMatch(JSON.stringify(template), /关联待核对|分校来源缺失/u);
  assert.doesNotMatch(JSON.stringify(result[0]), /分校来源缺失/u);
  assert.match(JSON.stringify(result[2]), /分校来源缺失/u);
  const hoursOnly = await sheets({ ...input, evidence, rows: [verified], exportMode: "hours_complete" });
  assert.doesNotMatch(JSON.stringify(hoursOnly), /North|PRIVATE|补课确认|43\.75/u);
});

test("a disputed role blocks a reviewed salary by its source ID without reassigning its hours", async () => {
  const input = salaryInput();
  const base = input.evidence!;
  const disputed = { ...teacher, teacherId: null, teacherName: null, teacherMatch: "ambiguous", sourceTeacherName: "Other" };
  const mixed = workbook({ ...base, lessons: [
    ...base.lessons.map((item) => ({ ...item, branchId: "~" })),
    { ...base.lessons[0], sourceKey: "lesson-2", calendarId: "cal-2", teachers: [disputed] },
  ], schedules: [...base.schedules, { ...base.schedules[0], sourceKey: "schedule-2", calendarId: "cal-2",
    teachers: [{ ...disputed, sourceTeacherHours: 3 }] }] });
  const branchReview = { teacherId: teacher.teacherId, month: input.month, branch: "North", reviewedBy: "admin",
    reviewedAt: "2026-10-02T00:00:00.000Z", sourceRevision: base.revision!, sourceProjectionRevision: base.projectionRevision! };
  const salary = { ...mixed, exportMode: "salary_month" as const };
  assert.throws(() => buildPayrollXlsx({ ...salary, rows: [{ ...input.rows[0], branchReview }, mixed.rows[1]] }), /分校/);
  const pending = await sheets(salary);
  assert.doesNotMatch(JSON.stringify(pending), /PRIVATE|补课确认|43\.75/u);
  assert.match(JSON.stringify(pending), /老师身份待核对/u);
});

test("a disputed directory ID prevents payment for a name-only match", () => {
  const input = salaryInput();
  const base = input.evidence!;
  const valid = { ...teacher, teacherMatch: "unique_name", sourceTeacherId: null };
  const disputed = { ...teacher, teacherMatch: "ambiguous", teacherId: null, teacherName: null,
    sourceTeacherName: "Other", blockedTeacherIds: [teacher.teacherId] };
  const mixed = workbook({ ...base, lessons: [
    ...base.lessons.map((item) => ({ ...item, branchId: "~", teachers: [valid] })),
    { ...base.lessons[0], sourceKey: "lesson-2", calendarId: "cal-2", teachers: [disputed] },
  ], schedules: [
    { ...base.schedules[0], teachers: [{ ...valid, sourceTeacherHours: 1 }] },
    { ...base.schedules[0], sourceKey: "schedule-2", calendarId: "cal-2", teachers: [{ ...disputed, sourceTeacherHours: 3 }] },
  ] });
  const branchReview = { teacherId: teacher.teacherId, month: input.month, branch: "North", reviewedBy: "admin",
    reviewedAt: "2026-10-02T00:00:00.000Z", sourceRevision: base.revision!, sourceProjectionRevision: base.projectionRevision! };
  assert.throws(() => buildPayrollXlsx({ ...mixed, exportMode: "salary_month",
    rows: [{ ...input.rows[0], branchReview }, mixed.rows[1]] }), /分校/);
});

test("salary pays only the verified assistant in a known-branch lesson with a disputed primary", async () => {
  const input = salaryInput();
  const base = input.evidence!;
  const assistant = { ...teacher, role: "assistant" as const };
  const disputed = { ...teacher, sourceTeacherId: "source-2", sourceTeacherName: "Disputed", teacherId: null,
    teacherName: null, teacherMatch: "ambiguous", blockedTeacherIds: ["teacher-2"] };
  const mixed = workbook({ ...base, lessons: base.lessons.map((item) => ({ ...item, teachers: [disputed, assistant] })),
    schedules: [{ ...base.schedules[0], teachers: [{ ...disputed, sourceTeacherHours: 3 }, { ...assistant, sourceTeacherHours: 1 }] }] });
  const result = await sheets({ ...mixed, exportMode: "salary_month", rows: [mixed.rows[0], input.rows[0]] });
  const rows = result[0].rows;
  assert.deepEqual(rows.find((r) => r[1] === "Teacher One")!.slice(3, 8), [1, 35, 35, 1.25, 43.75]);
  const pending = rows.find((r) => r[1] === "Disputed")!;
  assert.equal(pending[3], 3);
  assert.ok([4, 5, 6, 7, 10, 11, 12].every((index) => !pending[index]));
  assert.match(String(pending[8]), /老师身份待核对/u);
});

test("salary rejects two roles resolving to one teacher even when their combined hours equal a lock", async () => {
  const input = salaryInput();
  const base = input.evidence!;
  const assistant = { ...teacher, role: "assistant" as const };
  const third = { ...teacher, role: "third" as const, sourceTeacherId: "source-3", teacherMatch: "unique_name" };
  const duplicate = workbook({ ...base, lessons: base.lessons.map((item) => ({ ...item, teachers: [assistant, third] })),
    schedules: [{ ...base.schedules[0], teachers: [assistant, third].map((role) => ({ ...role, sourceTeacherHours: 0.5 })) }] });
  assert.throws(() => buildPayrollXlsx({ ...input, evidence: duplicate.evidence }), /不能导出工资/);
  const pending = await sheets({ ...duplicate, exportMode: "salary_month" });
  const row = pending[0].rows.find((r) => r[1] === "Teacher One")!;
  assert.ok([4, 5, 6, 7, 10, 11, 12].every((index) => !row[index]));
  assert.equal((await sheets(duplicate)).length, 4);
});

test("salary month withholds unapproved details, rejects incomplete sources and mismatched totals", async () => {
  const input = salaryInput();
  const row = input.rows[0];
  for (const status of ["需核对", "可审核"]) {
    const result = await sheets({ ...input, rows: [{ ...row, status, paymentMode: "review_only" }] });
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|补课确认|43\.75/u);
    assert.match(JSON.stringify(result[0]), /待核对/);
  }
  assert.throws(() => buildPayrollXlsx({ ...input, rows: [{ ...row, amount: 35 }] }));
  assert.throws(() => buildPayrollXlsx({ ...input, rows: [{ ...row, status: "需核对" }] }));
  assert.throws(() => buildPayrollXlsx({ ...input, evidence: { ...input.evidence!, dataThrough: "2026-09-20", provisional: true } }));
  assert.throws(() => buildPayrollXlsx({ ...input, evidence: { ...input.evidence!, projectionRevision: null } }));
});

test("salary separates currencies, preserves text and includes pending hours without making them payable", async () => {
  const input = salaryInput();
  const teacher = input.rows[0];
  const row = { ...teacher, currency: "AUD" as const, bankBsb: "001234", bankAccount: "=text",
    hourlyRate: 10.01, hourAdjustment: { hours: -0.5, reason: "=adjustment" }, payrollHours: 0.5, amount: 5.01 };
  const first = async (item: typeof row) => (await sheets({ ...input, rows: [item] }))[0].rows;
  const rows = await first(row);
  const pay = rows.find((r) => r[1] === "Teacher One")!;
  assert.deepEqual(pay.slice(6, 8), [0.5, 5.01]);
  assert.deepEqual(pay.slice(10, 12), ["001234", "=text"]);
  assert.equal(rows.find((r) => r[2] === "计薪课时调整")?.[8], "=adjustment");
  assert.equal(rows.find((r) => r[0] === "本月总计")?.[4], "缺少数据");
  const pending = await first({ ...row, paymentMode: "review_only" });
  assert.equal(pending.find((r) => r[0] === "待核对课时")?.[3], 1);
  assert.equal(pending.find((r) => r[0] === "本月总计")?.[1], 1);
  assert.equal(pending.find((r) => r[0] === "本月总计")?.[4], "缺少数据");
  assert.doesNotMatch(JSON.stringify(pending), /001234|=text|=adjustment/u);
  assert.throws(() => buildPayrollXlsx({ ...input, rows: [{ ...row, teacherId: "wrong" }] }));
  assert.throws(() => buildPayrollXlsx({ ...input, rows: [{ ...row, hourlyRate: 0, amount: 0 }] }));
});
