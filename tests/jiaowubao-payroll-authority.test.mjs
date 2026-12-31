import assert from "node:assert/strict";
import test from "node:test";

const { assertJiaowubaoPayrollAuthority, assertJiaowubaoPayrollProjectedSummary } = await import("../lib/jiaowubao-payroll-authority.ts");
const { projectJiaowubaoCompletedLessonRecord } = await import("../lib/jiaowubao-completed-lessons.ts");
const { projectJiaowubaoCompletedScheduleRecord } = await import("../lib/jiaowubao-completed-schedule.ts");
const { projectJiaowubaoCompletedLessonRecords } = await import("../lib/jiaowubao-completed-lesson-projection.ts");
const { payrollTeachers } = await import("../lib/payroll-branch-review.ts");

const period = { start: "2026-09-01", end: "2026-09-30" };
const lesson = {
  branch_id: 1, cal_id: 900, mem_id: 701, mem_title: "Student One", dated: "2026-09-02",
  hours: 1, type: 1, sign: 1, course_title: "Math", teacher_id: 80,
  teacher_title: "Tutor One", over: 1,
};
const schedule = {
  cal_id: 900, dated: "2026-09-02", course_title: "Math", teacher_id: 80,
  teacher_title: "Tutor One", teacher_hour: 1, over: 1,
};
const stateRows = [
  { entity: "students", version: 3, updated_at: "2026-10-01T00:00:00.000Z", updated_by: "test",
    payload: [{ id: "S1", name: "Student One", jwbSourceRow: "701" }] },
  { entity: "teachers", version: 4, updated_at: "2026-10-01T00:00:00.000Z", updated_by: "test",
    payload: [{ id: "T1", name: "Tutor One", jwbSourceRow: "80" }] },
];

function projection(lessonChanges = {}, scheduleChanges = {}, rows = stateRows) {
  return projectJiaowubaoCompletedLessonRecords({
    records: [projectJiaowubaoCompletedLessonRecord({ ...lesson, ...lessonChanges }, period)],
    scheduleRecords: [projectJiaowubaoCompletedScheduleRecord({ ...schedule, ...scheduleChanges }, period)],
    stateRows: rows,
  });
}

function summaryRow(projected) {
  const item = projected.items[0];
  const teacher = projected.teachers[0];
  return {
    teacherId: "T1", sourceHours: teacher.sourceHours,
    sourceLessonCount: teacher.sourceLessonCount, trialLessons: teacher.trialSourceHours,
    lines: [{
      sourceKey: item.sourceKey, hours: item.hours, hoursIssue: item.hoursIssue ?? null,
      isTrial: item.isTrial, sourceMemberId: item.memberId, studentId: item.studentId,
      studentMatch: item.studentMatch, studentName: item.displayStudentName,
      evidenceOnly: true, rate: 0, subtotal: 0,
    }],
  };
}

test("the server payroll precheck accepts a complete, reconciled source row", () => {
  const projected = projection();
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(summaryRow(projected), projected));
});

test("an all-zero teacher month cannot be approved by omitting the hidden source keys", () => {
  const source = projection({ hours: 1 }, { teacher_hour: 0 });
  const row = { ...summaryRow(source), month: "2026-09" };
  const { sourceKey } = row.lines[0];
  assert.equal(row.sourceHours, 0);
  const annotations = [{ sourceKey, grade: "Y7", note: "" }];
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status: "需核对" }, source));
  for (const status of ["可审核", "已锁定"]) {
    for (const zeroHourSourceKeys of [undefined, [], [sourceKey]]) {
      assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status, annotations, zeroHourSourceKeys }, source), /source_unverified/);
    }
  }
});

test("a teacher can lock a mixed month without grading a hidden zero-hour group", async () => {
  const { initialSheetDraft, commitSheetEdits, salaryBlockReason } = await import("../lib/payroll-sheet-editor.ts");
  const { completeHourRecords, payrollStudentDetails, payrollZeroHourSourceKeys } = await import("../lib/payroll-complete-hours.ts");
  const source = projectJiaowubaoCompletedLessonRecords({
    stateRows: [{ ...stateRows[0], payload: [...stateRows[0].payload, { id: "S2", name: "Student Two", jwbSourceRow: "702" }] }, stateRows[1]],
    records: [lesson, { ...lesson, cal_id: 901, mem_id: 702, mem_title: "Student Two" }]
      .map((item) => projectJiaowubaoCompletedLessonRecord(item, period)),
    scheduleRecords: [schedule, { ...schedule, cal_id: 901, teacher_hour: 0 }]
      .map((item) => projectJiaowubaoCompletedScheduleRecord(item, period)),
  });
  const month = "2026-09";
  const records = completeHourRecords({ lessons: source.items, schedules: source.scheduleEvents }, month);
  const details = payrollStudentDetails(records);
  assert.deepEqual(details.map((item) => item.hours), [1]);
  const lines = source.items.flatMap((item) => summaryRow({ ...source, items: [item] }).lines);
  assert.deepEqual(lines.map((line) => line.hours), [1, 1]);
  const [{ sourceKey, binding }] = details;
  const zeroHourSourceKeys = payrollZeroHourSourceKeys(records);
  assert.deepEqual(zeroHourSourceKeys, [lines.find((line) => line.sourceKey !== sourceKey).sourceKey]);
  const version = { month, sourceRevision: "one", sourceProjectionRevision: "two", operator: "Approver" };
  const original = { ...summaryRow(source), ...version, lines, teacherName: "Tutor One", id: "mixed", status: "需核对",
    source: "jiaowubao-completed-lessons", rateRange: [], zeroHourSourceKeys };
  const draft = { ...initialSheetDraft(original), currency: "AUD", rate: "30", tier: "B2", bankBsb: "001234", bankAccount: "002345",
    annotations: [{ sourceKey, binding, grade: "Y7", note: "" }] };
  const [saved] = commitSheetEdits([], [{ original, sourceIndex: null, draft, excluded: 0, branchRequired: false }], version);
  assert.equal(saved.status, "可审核");
  assert.equal(saved.amount, 30);
  const locked = { ...saved, status: "已锁定" };
  assert.equal(salaryBlockReason(locked), null);
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(locked, source));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...locked, zeroHourSourceKeys: [sourceKey] }, source));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...locked, annotations: [] }, source));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...locked, annotations: [{ ...draft.annotations[0], grade: "缺少数据" }] }, source));
});

test("only a roster test account may save and lock a zero rate, without grades", () => {
  const roster = (name) => [stateRows[0], { ...stateRows[1], payload: [{ ...stateRows[1].payload[0], name }] }];
  const title = "测试账号One";
  const source = projection({ teacher_title: title }, { teacher_title: title }, roster(title));
  const row = { ...summaryRow(source), month: "2026-09", teacherName: title, rateRange: [0], annotations: [] };
  const ordinary = projection();
  const renamed = (item) => ({ ...item, teacher_title: title });
  const mixed = projectJiaowubaoCompletedLessonRecords({
    stateRows: [{ ...stateRows[0], payload: [...stateRows[0].payload, { id: "S2", name: "Student Two", jwbSourceRow: "702" }] }, roster(title)[1]],
    records: [lesson, { ...lesson, cal_id: 901, mem_id: 702, mem_title: "Student Two" }]
      .map((item) => projectJiaowubaoCompletedLessonRecord(renamed(item), period)),
    scheduleRecords: [schedule, { ...schedule, cal_id: 901, teacher_hour: 0 }]
      .map((item) => projectJiaowubaoCompletedScheduleRecord(renamed(item), period)),
  });
  const zeroHour = mixed.items.find((item) => item.calendarId === "901").sourceKey;
  const noGrades = { ...summaryRow(mixed), month: "2026-09", teacherName: title, rateRange: [0], zeroHourSourceKeys: [zeroHour],
    lines: mixed.items.flatMap((item) => summaryRow({ ...mixed, items: [item] }).lines) };
  for (const status of ["需核对", "可审核", "已锁定"]) {
    assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary({ ...noGrades, status }, mixed));
    assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status }, source));
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...row, ...summaryRow(ordinary), status }, ordinary), /source_unverified/);
  }
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status: "已锁定", rateRange: [30] }, source), /source_unverified/);
});

test("detail rates and grades require the complete projected teacher group, not a pupil's hours", () => {
  const source = projection({ hours: 2 });
  const row = { ...summaryRow(source), month: "2026-09", status: "可审核" };
  const sourceKey = row.lines[0].sourceKey;
  const entry = { sourceKey, hours: 1, rate: 20 };
  const annotations = [{ sourceKey, grade: "Y7", note: "", binding: { sourceKeys: [sourceKey], trial: false } }];
  const valid = { ...row, detailRates: [entry], annotations };
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(valid, source));
  for (const change of [{ hours: 2 }, { sourceKey: "unrelated" }, { rate: -1 }]) {
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...valid, detailRates: [{ ...entry, ...change }] }, source));
  }
  const bad = { ...annotations[0], binding: { sourceKeys: [sourceKey], trial: true } };
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...valid, annotations: [bad] }, source));
});

function historicalCandidate() {
  const source = projection({ branch_id: undefined, time_title: "14:00", hours: 2 }, { time_title: "14:00" });
  const row = { ...summaryRow(source), month: "2026-09", sourceHours: 1, trialLessons: 0, sourceLessonCount: 1,
    sourceRevision: `sha256:${"a".repeat(64)}`, sourceProjectionRevision: `sha256:${"b".repeat(64)}`, status: "需核对" };
  const branchReview = { teacherId: row.teacherId, month: row.month, branch: "North", reviewedBy: "Nixon",
    reviewedAt: "2026-10-02T00:00:00.000Z", sourceRevision: row.sourceRevision, sourceProjectionRevision: row.sourceProjectionRevision };
  return { source, row, branchReview };
}

test("branch-less candidates allow a draft but require a current branch review to lock", () => {
  const { source, row, branchReview } = historicalCandidate();
  assert.equal(source.teachers[0].sourceHours, null);
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(row, source));
  for (const status of ["可审核", "已锁定"]) {
    for (const change of [undefined, { branch: " " }, { branch: "~" }, { teacherId: "T2" }, { month: "2026-08" },
      { sourceRevision: "stale" }, { sourceProjectionRevision: "stale" }, { reviewedBy: "" }]) {
      assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status,
        branchReview: change && { ...branchReview, ...change } }, source), /source_unverified/);
    }
    assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status, branchReview }, source));
  }
});

test("matching titles cannot override a conflicting course or team ID in a historical draft", () => {
  const { row, branchReview } = historicalCandidate();
  const locked = { ...row, status: "已锁定", branchReview };
  const base = { time_title: "14:00", team_title: "One" };
  for (const field of ["course_id", "team_id"]) {
    const learner = { ...base, branch_id: undefined, hours: 2, [field]: 10 };
    const conflict = projection(learner, { ...base, [field]: 20 });
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary(locked, conflict), /source_unverified/);
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary(row, conflict), /source_unverified/);
    assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(locked, projection(learner, { ...base, [field]: 10 })));
  }
});

test("conflicting participant times exclude a known-branch group and block a mixed month's lock", () => {
  const { row, source, branchReview } = historicalCandidate();
  const one = projection({ cal_id: 901, time_title: "14:00" }, { cal_id: 901 });
  const two = projection({ cal_id: 901, mem_id: 702, mem_title: "Student Two", time_title: "15:00" }, { cal_id: 901 });
  const mixed = { ...source, items: [...source.items, ...one.items, ...two.items],
    scheduleEvents: [...source.scheduleEvents, ...one.scheduleEvents] };
  const overpaid = { ...row, sourceHours: 2, sourceLessonCount: 2, status: "已锁定", branchReview,
    lines: [...row.lines, ...summaryRow(one).lines, ...summaryRow(two).lines] };
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary(overpaid, mixed), /source_unverified/);
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(row, mixed));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status: "已锁定", branchReview }, mixed));
});

test("a conflicting name still blocks the teacher linked by the same source ID, in either order", () => {
  const rows = structuredClone(stateRows);
  rows[1].payload.push({ id: "T2", name: "Tutor Two", jwbSourceRow: "81" });
  const { row, branchReview } = historicalCandidate();
  const first = { time_title: "14:00", branch_id: null, hours: 2 };
  const conflict = { time_title: "15:00", cal_id: 901, teacher_title: "Tutor Two" };
  for (const branch_id of [null, 1]) {
    for (const events of [[first, { ...conflict, branch_id }], [{ ...conflict, branch_id }, first]]) {
      const mixed = projectJiaowubaoCompletedLessonRecords({
        records: events.map((event) => projectJiaowubaoCompletedLessonRecord({ ...lesson, ...event }, period)),
        scheduleRecords: events.map((event) => projectJiaowubaoCompletedScheduleRecord({ ...schedule, ...event }, period)),
        stateRows: rows,
      });
      const disputed = mixed.items.find((item) => item.calendarId === "901").teachers[0];
      assert.equal(disputed.teacherMatch, "ambiguous");
      assert.equal(disputed.teacherId, null);
      assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(row, mixed));
      for (const status of ["可审核", "已锁定"]) {
        assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status, branchReview }, mixed), /source_unverified/);
      }
    }
  }
});

test("a source ID conflict blocks a teacher whose valid lesson only has a name", () => {
  const { row, branchReview } = historicalCandidate();
  const rows = structuredClone(stateRows);
  rows[1].payload.push({ id: "T2", name: "Tutor Two", jwbSourceRow: "81" });
  const first = { teacher_id: undefined, time_title: "14:00" };
  const valid = projection({ ...first, branch_id: undefined, hours: 2 }, first, rows);
  const locked = { ...row, status: "已锁定", branchReview };
  assert.equal(valid.items[0].teachers[0].teacherMatch, "unique_name");
  assert.equal(valid.items[0].teachers[0].sourceTeacherId, null);
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(locked, valid));
  for (const branch_id of [null, 1]) {
    const conflict = { cal_id: 901, time_title: "15:00", teacher_title: "Tutor Two" };
    const disputed = projection({ ...conflict, branch_id }, conflict, rows);
    const mixed = { ...valid, items: [...valid.items, ...disputed.items],
      scheduleEvents: [...valid.scheduleEvents, ...disputed.scheduleEvents] };
    assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(row, mixed));
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary(locked, mixed), /source_unverified/);
    for (const item of [disputed.items[0], disputed.scheduleEvents[0]]) {
      assert.equal(item.teachers[0].teacherId, null);
      assert.equal(item.teachers[0].teacherMatch, "ambiguous");
      assert.deepEqual(item.teachers[0].blockedTeacherIds, ["T1"]);
    }
  }
});

test("a disputed directory ID blocks the month even when every branch is known", () => {
  const rows = structuredClone(stateRows);
  rows[1].payload.push({ id: "T2", name: "Tutor Two", jwbSourceRow: "81" });
  const valid = projection({ teacher_id: null }, { teacher_id: null }, rows);
  const conflict = { cal_id: 901, teacher_title: "Tutor Two" };
  const disputed = projection(conflict, conflict, rows);
  const locked = { ...summaryRow(valid), status: "已锁定" };
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(locked, valid));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary(locked, {
    ...valid, items: [...valid.items, ...disputed.items], scheduleEvents: [...valid.scheduleEvents, ...disputed.scheduleEvents],
  }), /source_unverified/);
});

function sharedRoleMonth(slot, firstBranch, sharedBranch = 1, extra = {}) {
  const rows = structuredClone(stateRows);
  rows[1].payload.push({ id: "T2", name: "Tutor Two", jwbSourceRow: "81" },
    { id: "T3", name: "Tutor Three", jwbSourceRow: "82" });
  const shared = { cal_id: 901, branch_id: sharedBranch, time_title: "15:00",
    teacher_id: 80, teacher_title: "Tutor Two", teacher_hour: 3 };
  if (slot === "teacher") Object.assign(shared, { teacher_s: 80, teacher_s_title: "Tutor Two", teacher_s_hour: 3 });
  const events = [
    { teacher_id: null, branch_id: 1, time_title: "13:00" },
    { cal_id: 902, branch_id: firstBranch, time_title: "14:00", teacher_id: 82, teacher_title: "Tutor Three" },
    { ...shared, [slot === "teacher" ? "teacher_id" : slot]: 82, [`${slot}_title`]: "Tutor Three", [`${slot}_hour`]: 0.5, ...extra },
  ];
  const source = projectJiaowubaoCompletedLessonRecords({
    records: events.map((event) => projectJiaowubaoCompletedLessonRecord({ ...lesson, ...event }, period)),
    scheduleRecords: events.map((event) => projectJiaowubaoCompletedScheduleRecord({ ...schedule, ...event }, period)),
    stateRows: rows,
  });
  const { row, branchReview } = historicalCandidate();
  const locked = { ...row, teacherId: "T3", status: "已锁定", sourceHours: 1.5, sourceLessonCount: 2,
    lines: source.items.slice(1).map((item) => ({ ...row.lines[0], sourceKey: item.sourceKey, hours: item.hours })),
    ...(firstBranch == null ? { branchReview: { ...branchReview, teacherId: "T3" } } : {}) };
  return { source, locked };
}

for (const slot of ["teacher_s", "teacher_t", "teacher"]) {
  for (const branch of [1, null]) {
    test(`a directory conflict does not block ${slot} in a known-branch lesson, other branch ${branch}`, () => {
      const { source, locked } = sharedRoleMonth(slot, branch);
      const owner = { ...summaryRow(projection()), status: "已锁定" };
      assert.equal(owner.lines[0].sourceKey, source.items[0].sourceKey);
      assert.throws(() => assertJiaowubaoPayrollProjectedSummary(owner, source), /source_unverified/);
      assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(locked, source));
      for (const change of [{ sourceHours: 4 }, { lines: locked.lines.slice(0, 1) }, { sourceLessonCount: 1 }]) {
        assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...locked, ...change }, source), /source_unverified/);
      }
      if (branch == null) assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...locked, branchReview: undefined }, source), /source_unverified/);
    });
  }
}

const duplicateRole = { teacher_t: 83, teacher_t_title: "Tutor Three", teacher_t_hour: 0.75 };

test("two roles resolving to one teacher cannot be locked as a combined or partial known-branch month", () => {
  const { source, locked } = sharedRoleMonth("teacher_s", 1, 1, duplicateRole);
  const roles = source.scheduleEvents[2].teachers.slice(1);
  assert.deepEqual(roles.map((t) => [t.teacherId, t.teacherMatch]), [["T3", "source_id"], ["T3", "unique_name"]]);
  const raw = source.teachers.find((teacher) => teacher.teacherId === "T3");
  const combined = { ...locked, sourceHours: raw.sourceHours, sourceLessonCount: raw.sourceLessonCount };
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary(combined, source), /source_unverified/);
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...locked, sourceHours: 1, sourceLessonCount: 1,
    lines: locked.lines.slice(0, 1) }, source), /source_unverified/);
  assert.equal(payrollTeachers(source).find((t) => t.teacherId === "T3").unresolvedLessonCount, 1);
});

test("a repeated teacher stays pending without blocking a separate verified primary", () => {
  const { source, locked } = sharedRoleMonth("teacher_s", 1, 1, { ...duplicateRole, teacher_id: 81 });
  const primary = { ...locked, teacherId: "T2", sourceHours: 3, sourceLessonCount: 1, lines: locked.lines.slice(1) };
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(primary, source));
  assert.equal(payrollTeachers(source).find((t) => t.teacherId === "T3").unresolvedLessonCount, 1);
});

test("a repeated teacher role cannot be cleared by a branch review on another lesson", () => {
  const { source, locked } = sharedRoleMonth("teacher_s", null, 1, duplicateRole);
  const clean = { ...locked, sourceHours: 1, sourceLessonCount: 1, lines: locked.lines.slice(0, 1) };
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary({ ...clean, status: "需核对" }, source));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary(clean, source), /source_unverified/);
});

test("an independent role still requires matching evidence and its own valid hours", () => {
  const { source, locked } = sharedRoleMonth("teacher_s", null);
  const [first, second, shared] = source.scheduleEvents;
  const [primary, assistant] = shared.teachers;
  for (const change of [{ timeTitle: "18:00" }, { teachers: [primary] }, { teachers: [primary, { ...assistant, teacherId: "T2" }] },
    { teachers: [primary, { ...assistant, sourceTeacherHours: null }] }, { teachers: [primary, { ...assistant, teacherMatch: "ambiguous" }] }]) {
    const altered = { ...source, scheduleEvents: [first, second, { ...shared, ...change }] };
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary(locked, altered), /source_unverified/);
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...locked, sourceHours: 1, sourceLessonCount: 1,
      lines: locked.lines.slice(0, 1) }, altered), /source_unverified/);
  }
  const missing = sharedRoleMonth("teacher_s", null, null);
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary(missing.locked, missing.source), /source_unverified/);
});

test("reviewing a branch cannot override a different teacher, ambiguous schedule or changed hours", () => {
  const { source, row, branchReview } = historicalCandidate();
  const confirmed = { ...row, status: "已锁定", branchReview };
  for (const changed of [{ sourceHours: 2 }, { lines: [] }, { sourceLessonCount: 2 }, { trialLessons: 1 }]) {
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...confirmed, ...changed }, source));
  }
  const schedule = source.scheduleEvents[0];
  for (const scheduleEvents of [[], [schedule, schedule], [{ ...schedule, timeTitle: null }],
    [{ ...schedule, teamTitle: "other" }], [{ ...schedule, teachers: [] }],
    [{ ...schedule, teachers: [{ ...schedule.teachers[0], teacherId: "T2" }] }]]) {
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary(confirmed, { ...source, scheduleEvents }));
  }
});

test("a separate unnamed learner stays out of the same teacher's draft and blocks monthly approval", () => {
  const first = projection({ branch_id: null, time_title: "14:00" }, { time_title: "14:00" });
  const second = projection({ branch_id: null, time_title: "15:00", cal_id: 901 }, { time_title: "15:00", cal_id: 901 });
  const source = { ...first, items: [...first.items, { ...second.items[0], displayStudentName: null }],
    scheduleEvents: [...first.scheduleEvents, ...second.scheduleEvents] };
  const { row, branchReview } = historicalCandidate();
  row.lines = summaryRow(first).lines;
  assert.doesNotThrow(() => assertJiaowubaoPayrollProjectedSummary(row, source));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...row, sourceHours: 2 }, source));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...row, status: "已锁定", branchReview }, source));
});

test("server projection rejects replacing raw hours and offsetting the change with an adjustment", () => {
  const projected = projection({ hours: 2 }, { teacher_hour: 2 });
  const original = summaryRow(projected);
  assert.equal(original.sourceHours, 2);
  const changedLines = original.lines.map((line) => ({ ...line, hours: 3 }));
  const adjusted = { ...original, hourAdjustment: { hours: -1, reason: "核对" } };
  assertJiaowubaoPayrollProjectedSummary(adjusted, projected);
  for (const changed of [{ sourceHours: 3 }, { lines: changedLines }, { sourceHours: 3, lines: changedLines }]) {
    assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ ...adjusted, ...changed }, projected),
      /jiaowubao_payroll_source_unverified/u);
  }
});

test("the server payroll precheck rejects conflicting ID and name teacher proofs", () => {
  const rows = structuredClone(stateRows);
  rows[1].payload.push({ id: "T2", name: "Tutor Two" });
  const projected = projection({ teacher_title: "Tutor Two" }, { teacher_title: "Tutor Two" }, rows);
  assert.equal(projected.scheduleEvents[0].teachers[0].teacherMatch, "ambiguous");
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ teacherId: "T1", lines: [] }, projected),
    /jiaowubao_payroll_source_unverified/u);
});

test("the server payroll precheck rejects a source course conflict", () => {
  const projected = projection({ course_title: "English" });
  assert.ok(projected.teachers.some((teacher) => teacher.unresolvedLessonCount > 0));
  assert.throws(() => assertJiaowubaoPayrollProjectedSummary({ teacherId: "T1", lines: [] }, projected),
    /jiaowubao_payroll_source_unverified/u);
});

test("reordered unchanged JWB object keys do not trigger a source fetch for a manual payroll edit", async () => {
  const currentPayload = [{ id: "J1", source: "jiaowubao-completed-lessons", sourceRevision: "old", teacherId: "T1" },
    { id: "manual", amount: 1 }];
  const nextPayload = [{ teacherId: "T1", sourceRevision: "old", source: "jiaowubao-completed-lessons", id: "J1" },
    { id: "manual", amount: 2 }];
  await assert.doesNotReject(assertJiaowubaoPayrollAuthority({ currentPayload, nextPayload, stateRows: [] }));
});
