import assert from "node:assert/strict";
import test from "node:test";
import { payrollReviewRows, payrollTeachers } from "../lib/payroll-branch-review";

import {
  completeJiaowubaoCompletedMonthEvidencePages,
  jiaowubaoCompletedMonthEvidenceMatchesExportVersion,
  jiaowubaoCompletedMonthEvidenceReadyForPayrollLock,
  jiaowubaoCompletedMonthEvidenceReadyForExport,
  parseJiaowubaoCompletedMonthEvidencePage,
} from "../app/jiaowubao-completed-month-evidence";

const revision = `sha256:${"a".repeat(64)}`;
const projectionRevision = `sha256:${"b".repeat(64)}`;
const publishedAt = "2026-08-31T14:00:00.000Z";

function lessonFeed() {
  return {
    state: "complete",
    source: "lessons",
    month: "2026-08",
    revision,
    rowCount: 1,
    pageIndex: 0,
    pageCount: 1,
    publishedAt,
    projectionRevision,
    items: [{
      sourceKey: "jwb-open-api:lesson:branch-1:cal-1:member-1",
      branchId: "branch-1",
      calendarId: "cal-1",
      memberId: "member-1",
      memberName: "试听学员 A",
      lessonDate: "2026-08-05",
      timeTitle: "19:00-20:00",
      hours: 1,
      isTrial: true,
      attendanceCode: -1,
      attendanceTitle: "已到达",
      courseTitle: "Zachary 张泽富 (WA)",
      teamTitle: null,
      studentId: "stu-1",
      studentName: "Zachary 张泽富",
      displayStudentName: "Zachary 张泽富",
      studentMatch: "trial_course_title",
      teachers: [{
        role: "primary",
        sourceTeacherId: "teacher-1",
        sourceTeacherName: "Crystal Wong",
        teacherId: "tea-1",
        teacherName: "Crystal Wong",
        teacherMatch: "source_id",
      }],
    }],
  };
}

function scheduleFeed() {
  return {
    state: "complete",
    source: "schedules",
    month: "2026-08",
    revision,
    rowCount: 1,
    pageIndex: 0,
    pageCount: 1,
    publishedAt,
    projectionRevision,
    items: [{
      sourceKey: "jwb-open-api:schedule:cal-1",
      calendarId: "cal-1",
      lessonDate: "2026-08-05",
      timeTitle: "19:00-20:00",
      courseTitle: "Zachary 张泽富 (WA)",
      teamTitle: null,
      teachers: [{
        role: "primary",
        sourceTeacherId: "teacher-1",
        sourceTeacherName: "Crystal Wong",
        sourceTeacherHours: 1,
        teacherId: "tea-1",
        teacherName: "Crystal Wong",
        teacherMatch: "source_id",
      }],
    }],
  };
}

function completeEvidence() {
  return completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage(lessonFeed())],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage(scheduleFeed())],
  });
}

test("participant and schedule pages retain source IDs and flag conflicting identifiers", () => {
  const lesson = { ...lessonFeed(), items: [{ ...lessonFeed().items[0], courseId: "10", teamId: "11" }] };
  const schedule = { ...scheduleFeed(), items: [{ ...scheduleFeed().items[0], courseId: "10", teamId: "12" }] };
  const result = completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage(lesson)],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage(schedule)],
  });
  assert.deepEqual([result.items[0].courseId, result.items[0].teamId], ["10", "11"]);
  assert.deepEqual([result.scheduleEvents[0].courseId, result.scheduleEvents[0].teamId], ["10", "12"]);
  assert.equal(result.teachers[0].sourceHours, null);
  for (const page of [lesson, schedule]) {
    assert.throws(() => parseJiaowubaoCompletedMonthEvidencePage({ ...page, items: [{ ...page.items[0], courseId: {} }] }));
  }
});

test("ambiguous roles preserve directory conflicts on both pages without assigning a teacher", () => {
  for (const feed of [lessonFeed(), scheduleFeed()]) {
    const item = feed.items[0];
    const role = item.teachers[0];
    const parse = (link: unknown) => parseJiaowubaoCompletedMonthEvidencePage({ ...feed, items: [{ ...item, teachers: [link] }] });
    const disputed = { ...role, teacherId: null, teacherName: null, teacherMatch: "ambiguous", blockedTeacherIds: ["tea-1", "tea-2"] };
    const parsed = parse(disputed).items[0].teachers[0];
    assert.equal(parsed.teacherId, null);
    assert.deepEqual(parsed.blockedTeacherIds, ["tea-1", "tea-2"]);
    assert.throws(() => parse({ ...role, blockedTeacherIds: ["tea-1"] }));
    for (const blockedTeacherIds of [[], [null], [""], ["tea-1", "tea-1"], "tea-1"]) {
      assert.throws(() => parse({ ...disputed, blockedTeacherIds }));
    }
  }
});

test("parses revision-pinned participant and schedule pages before completing a month", () => {
  const parsed = completeEvidence();
  assert.equal(parsed.state, "complete");
  assert.equal(parsed.items[0]?.studentName, "Zachary 张泽富");
  assert.equal(parsed.items[0]?.displayStudentName, "Zachary 张泽富");
  assert.equal(parsed.teachers[0]?.sourceHours, 1);
  assert.equal(parsed.publishedAt, publishedAt);
  assert.equal(parsed.projectionRevision, projectionRevision);
});

test("uses source + mapping revisions as identity, not an informational publication timestamp", () => {
  const laterSchedulePublication = scheduleFeed();
  laterSchedulePublication.publishedAt = "2026-08-31T14:05:00.000Z";
  const completed = completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage(lessonFeed())],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage(laterSchedulePublication)],
  });
  assert.equal(completed.state, "complete");
  assert.equal(completed.publishedAt, publishedAt);

  const changedMapping = scheduleFeed();
  changedMapping.projectionRevision = `sha256:${"c".repeat(64)}`;
  assert.throws(() => completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage(lessonFeed())],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage(changedMapping)],
  }), /来源版本不一致/);
});

test("payroll locking fails closed while a dual-source month is loading, stale, or unresolved", () => {
  const complete = completeEvidence();
  assert.equal(jiaowubaoCompletedMonthEvidenceReadyForPayrollLock({
    feed: complete, month: "2026-08", loading: false, error: false, syncing: false,
  }), true);
  for (const input of [
    { feed: complete, month: "2026-08", loading: true, error: false, syncing: false },
    { feed: complete, month: "2026-08", loading: false, error: true, syncing: false },
    { feed: complete, month: "2026-08", loading: false, error: false, syncing: true },
    { feed: complete, month: "2026-09", loading: false, error: false, syncing: false },
    { feed: null, month: "2026-08", loading: false, error: false, syncing: false },
  ]) {
    assert.equal(jiaowubaoCompletedMonthEvidenceReadyForPayrollLock(input), false);
  }
});

test("export freshness pins month, source revision, mapping revision and both source row counts", () => {
  const current = completeEvidence();
  assert.equal(jiaowubaoCompletedMonthEvidenceMatchesExportVersion({
    current,
    fresh: { ...current, publishedAt: "2026-08-31T14:05:00.000Z" },
    month: "2026-08",
  }), true, "publication time is informational rather than snapshot identity");

  for (const fresh of [
    null,
    { ...current, state: "absent" as const },
    { ...current, month: "2026-07" },
    { ...current, revision: null },
    { ...current, projectionRevision: null },
    { ...current, revision: `sha256:${"c".repeat(64)}` },
    { ...current, projectionRevision: `sha256:${"d".repeat(64)}` },
    { ...current, rowCount: current.rowCount + 1 },
    { ...current, scheduleRowCount: current.scheduleRowCount + 1 },
  ]) {
    assert.equal(jiaowubaoCompletedMonthEvidenceMatchesExportVersion({
      current,
      fresh,
      month: "2026-08",
    }), false);
  }
  assert.equal(jiaowubaoCompletedMonthEvidenceMatchesExportVersion({
    current,
    fresh: current,
    month: "2026-07",
  }), false);
  assert.equal(jiaowubaoCompletedMonthEvidenceMatchesExportVersion({
    current: { ...current, revision: null, projectionRevision: null },
    fresh: { ...current, revision: null, projectionRevision: null },
    month: "2026-08",
  }), false);
});

test("rejects raw supplier fields, mismatched keys, and incomplete page sizes", () => {
  const withRaw = lessonFeed() as Record<string, unknown>;
  withRaw.raw = { secret: "not allowed" };
  assert.throws(() => parseJiaowubaoCompletedMonthEvidencePage(withRaw), /禁止字段/);

  const mismatchedKey = lessonFeed();
  mismatchedKey.items[0]!.sourceKey = "jwb-open-api:lesson:branch-1:cal-1:other-member";
  assert.throws(() => parseJiaowubaoCompletedMonthEvidencePage(mismatchedKey), /sourceKey/);

  const mismatchedCount = lessonFeed();
  mismatchedCount.rowCount = 2;
  assert.throws(() => parseJiaowubaoCompletedMonthEvidencePage(mismatchedCount), /行数/);
});

test("accepts an explicitly empty, unpublished monthly snapshot only", () => {
  const absentPage = {
    state: "absent",
    month: "2026-09",
    revision: null,
    rowCount: 0,
    pageIndex: 0,
    pageCount: 0,
    publishedAt: null,
    projectionRevision: null,
    items: [],
  };
  const absent = completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage({ ...absentPage, source: "lessons" })],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage({ ...absentPage, source: "schedules" })],
  });
  assert.equal(absent.state, "absent");
  assert.equal(absent.rowCount, 0);
});

test("allows the documented maximum component IDs without truncating a source key", () => {
  const feed = lessonFeed();
  const branchId = `b${"a".repeat(159)}`;
  const calendarId = `c${"a".repeat(159)}`;
  const memberId = `m${"a".repeat(159)}`;
  const item = feed.items[0]!;
  item.branchId = branchId;
  item.calendarId = calendarId;
  item.memberId = memberId;
  item.sourceKey = `jwb-open-api:lesson:${branchId}:${calendarId}:${memberId}`;

  const parsed = parseJiaowubaoCompletedMonthEvidencePage(feed);
  assert.equal(parsed.items[0]?.sourceKey.length, item.sourceKey.length);
  assert.ok(item.sourceKey.length > 240);
});

test("rejects source-key components that could collide with its delimiters", () => {
  const feed = lessonFeed();
  const item = feed.items[0]!;
  item.branchId = "branch:one";
  item.sourceKey = `jwb-open-api:lesson:${item.branchId}:${item.calendarId}:${item.memberId}`;
  assert.throws(() => parseJiaowubaoCompletedMonthEvidencePage(feed), /sourceKey|branchId/);
});

test("review rows count a paired historical group once without clearing source issues", () => {
  const lesson = lessonFeed();
  const schedule = scheduleFeed();
  const disputed = { teacherId: null, teacherName: null, teacherMatch: "ambiguous", blockedTeacherIds: ["tea-1"] };
  const students = ["member-1", "member-2"].map((memberId) => ({
    ...lesson.items[0], memberId, branchId: "~", sourceKey: `jwb-open-api:lesson:~:cal-1:${memberId}`,
    teachers: [{ ...lesson.items[0].teachers[0], ...disputed }],
  }));
  const event = { ...schedule.items[0], teachers: [{ ...schedule.items[0].teachers[0], ...disputed }] };
  const project = (timeTitle: string) => completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage({ ...lesson, rowCount: students.length, items: students })],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage({ ...schedule, items: [{ ...event, timeTitle }] })],
  });
  const month = project(event.timeTitle);
  const [row] = payrollReviewRows(month, month.teachers);
  assert.equal(row.countLabel, "1 节课");
  assert.equal(row.summary.sourceLessonCount, 2);
  assert.equal(row.summary.sourceHours, null);
  assert.equal(row.summary.teacherId, null);
  assert.ok(row.summary.unresolvedLessonCount > 0);
  const conflict = project("20:00-21:00");
  assert.equal(payrollReviewRows(conflict, conflict.teachers)[0].countLabel, "2 条来源记录");
});

test("review rows retain conflicting roles for one teacher while pairing the independent primary", () => {
  const lesson = lessonFeed();
  const schedule = scheduleFeed();
  const assistant = { role: "assistant", sourceTeacherId: "82", sourceTeacherName: "Tutor Three",
    teacherId: "tea-3", teacherName: "Tutor Three", teacherMatch: "source_id" };
  const third = { ...assistant, role: "third", sourceTeacherId: "83", teacherMatch: "unique_name" };
  const item = { ...lesson.items[0], branchId: "~", sourceKey: "jwb-open-api:lesson:~:cal-1:member-1",
    teachers: [...lesson.items[0].teachers, assistant, third] };
  const event = { ...schedule.items[0], teachers: [...schedule.items[0].teachers,
    { ...assistant, sourceTeacherHours: 0.5 }, { ...third, sourceTeacherHours: 0.75 }] };
  const month = completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage({ ...lesson, items: [item] })],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage({ ...schedule, items: [event] })],
  });
  const rows = payrollReviewRows(month, payrollTeachers(month));
  const conflict = rows.find((row) => row.summary.teacherId === "tea-3")!;
  assert.equal(conflict.summary.sourceLessonCount, 3);
  assert.equal(conflict.summary.sourceHours, null);
  assert.equal(conflict.summary.branchDraft, undefined);
  assert.equal(conflict.countLabel, "3 条来源记录");
  assert.equal(rows.find((row) => row.summary.teacherId === "tea-1")?.countLabel, "1 节课");
});

test("review rows separate known and historical lessons from conflicting source records in the same month", () => {
  const lesson = lessonFeed();
  const schedule = scheduleFeed();
  const items = ["branch-1", "~", "~"].map((branchId, i) => ({
    ...lesson.items[0], branchId, calendarId: `cal-${i}`, sourceKey: `jwb-open-api:lesson:${branchId}:cal-${i}:member-1`,
  }));
  const events = items.map(({ calendarId, timeTitle }, i) => ({
    ...schedule.items[0], calendarId, sourceKey: `jwb-open-api:schedule:${calendarId}`, timeTitle: i === 2 ? "20:00-21:00" : timeTitle,
  }));
  const month = completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage({ ...lesson, rowCount: items.length, items })],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage({ ...schedule, rowCount: events.length, items: events })],
  });
  assert.equal(month.teachers[0].sourceLessonCount, 5);
  assert.equal(payrollReviewRows(month, month.teachers)[0].countLabel, "2 节课 · 2 条来源记录");
  assert.equal(payrollReviewRows(month, payrollTeachers(month))[0].countLabel, "2 节课");
});

test("accepts only the reserved unknown-branch marker and keeps it review-only", () => {
  const feed = lessonFeed();
  const item = feed.items[0]!;
  item.branchId = "~";
  item.sourceKey = `jwb-open-api:lesson:~:${item.calendarId}:${item.memberId}`;
  const schedule = scheduleFeed();

  const completed = completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage(feed)],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage(schedule)],
  });
  assert.equal(completed.items[0]?.branchId, "~");
  assert.equal(completed.teachers[0]?.sourceHours, null);
  assert.ok((completed.teachers[0]?.unresolvedLessonCount ?? 0) > 0);

  for (const invalid of ["~~", "unknown~branch", "0", "000"]) {
    const malformed = lessonFeed();
    malformed.items[0]!.branchId = invalid;
    malformed.items[0]!.sourceKey = `jwb-open-api:lesson:${invalid}:cal-1:member-1`;
    assert.throws(() => parseJiaowubaoCompletedMonthEvidencePage(malformed), /sourceKey|branchId/);
  }
});

test("only releases teacher credits after both complete source feeds are present", () => {
  const first = lessonFeed();
  first.rowCount = 2;
  first.pageCount = 1;
  first.items.push({
    ...first.items[0]!,
    sourceKey: "jwb-open-api:lesson:branch-1:cal-1:member-2",
    memberId: "member-2",
    memberName: "Rita Wu",
    studentId: "stu-2",
    studentName: "Rita Wu",
    displayStudentName: "Rita Wu",
    studentMatch: "unique_name",
  });
  first.items[0]!.hours = 4;
  const schedule = scheduleFeed();
  const page = parseJiaowubaoCompletedMonthEvidencePage(first);
  const schedulePage = parseJiaowubaoCompletedMonthEvidencePage(schedule);
  const feed = completeJiaowubaoCompletedMonthEvidencePages({ lessonPages: [page], schedulePages: [schedulePage] });
  assert.equal(feed.rowCount, 2);
  assert.equal(feed.teachers.length, 1);
  assert.equal(feed.teachers[0]?.sourceHours, 1);
  assert.equal(feed.teachers[0]?.trialSourceHours, 1);
  assert.equal(feed.teachers[0]?.sourceLessonCount, 1);
  assert.equal(feed.teachers[0]?.studentLineCount, 2);
  assert.equal(feed.items.reduce((total, item) => total + item.hours, 0), 5);

  const incompleteFirst = lessonFeed();
  incompleteFirst.rowCount = 251;
  incompleteFirst.pageCount = 2;
  incompleteFirst.items = Array.from({ length: 250 }, (_, index) => ({
    ...incompleteFirst.items[0]!,
    sourceKey: `jwb-open-api:lesson:branch-1:cal-1:member-${index + 1}`,
    memberId: `member-${index + 1}`,
  }));
  const incompletePage = parseJiaowubaoCompletedMonthEvidencePage(incompleteFirst);
  assert.throws(() => completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [incompletePage],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage(scheduleFeed())],
  }), /尚未读取完成/);

  const reset = parseJiaowubaoCompletedMonthEvidencePage({
    state: "reset",
    source: "lessons",
    month: "2026-08",
    revision,
    rowCount: 1,
    pageIndex: 1,
    pageCount: 1,
    publishedAt,
    projectionRevision: null,
    items: [],
  });
  assert.throws(() => completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [reset],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage(scheduleFeed())],
  }), /已更新/);
});

test("canonicalizes valid pages by page index before handing evidence to Excel", () => {
  const first = lessonFeed();
  first.rowCount = 251;
  first.pageCount = 2;
  first.items = Array.from({ length: 250 }, (_, index) => ({
    ...first.items[0]!,
    sourceKey: `jwb-open-api:lesson:branch-1:cal-1:member-${index + 1}`,
    memberId: `member-${index + 1}`,
  }));
  const second = {
    ...first,
    pageIndex: 1,
    items: [{
      ...first.items[0]!,
      sourceKey: "jwb-open-api:lesson:branch-1:cal-1:member-251",
      memberId: "member-251",
    }],
  };
  const completed = completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [
      parseJiaowubaoCompletedMonthEvidencePage(second),
      parseJiaowubaoCompletedMonthEvidencePage(first),
    ],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage(scheduleFeed())],
  });
  assert.equal(completed.items[0]?.memberId, "member-1");
  assert.equal(completed.items.at(-1)?.memberId, "member-251");
});


test("partial evidence stays exportable but cannot lock payroll, including after month close", () => {
  const coverage = { dataThrough: "2026-08-20", provisional: true };
  const feed = completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage({ ...lessonFeed(), ...coverage })],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage({ ...scheduleFeed(), ...coverage })],
  });
  const input = { feed, month: "2026-08", loading: false, error: false, syncing: false };
  assert.equal(jiaowubaoCompletedMonthEvidenceReadyForExport(input), true);
  assert.equal(jiaowubaoCompletedMonthEvidenceReadyForPayrollLock(input), false);
  assert.equal(jiaowubaoCompletedMonthEvidenceReadyForPayrollLock({ ...input, feed: { ...feed, provisional: undefined } }), false);
  assert.equal(jiaowubaoCompletedMonthEvidenceMatchesExportVersion({ current: feed, fresh: { ...feed, dataThrough: "2026-08-21" }, month: "2026-08" }), false);
  assert.throws(() => parseJiaowubaoCompletedMonthEvidencePage({ ...lessonFeed(), dataThrough: "2026-08-04", provisional: true }), /截止/);
  assert.throws(() => completeJiaowubaoCompletedMonthEvidencePages({
    lessonPages: [parseJiaowubaoCompletedMonthEvidencePage({ ...lessonFeed(), ...coverage })],
    schedulePages: [parseJiaowubaoCompletedMonthEvidencePage({ ...scheduleFeed(), ...coverage, dataThrough: "2026-08-21" })],
  }), /来源版本/);
});
