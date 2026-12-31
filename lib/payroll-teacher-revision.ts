import { payrollTeachers } from "./payroll-branch-review";
import type {
  JiaowubaoCompletedLessonStudentEvidence as Lesson,
  JiaowubaoCompletedScheduleEventEvidence as Schedule,
  JiaowubaoCompletedLessonTeacherSummary as Summary,
} from "./jiaowubao-completed-lesson-reconciliation";

type Projection = {
  items: readonly Lesson[];
  scheduleEvents: readonly Schedule[];
  teachers: readonly Summary[];
};

// The immutable revision pins raw supplier fields. Bind every resolved identity on
// the same calendar, including co-teachers, excluded learners and conflicts.
function mapping(row: Lesson | Schedule) {
  const roles = row.teachers.map((link) => [
    link.role, link.sourceTeacherId, link.sourceTeacherName, link.teacherId, link.teacherName,
    link.teacherMatch, [...link.blockedTeacherIds ?? []].sort(),
    "sourceTeacherHours" in link ? link.sourceTeacherHours : null,
    "sourceTeacherHoursIssue" in link ? link.sourceTeacherHoursIssue ?? null : null,
  ]);
  const learner = "studentId" in row ? [row.branchId, row.memberId, row.studentId, row.studentName,
    row.displayStudentName, row.studentMatch, row.hours, row.hoursIssue ?? null, row.isTrial] : null;
  return JSON.stringify([row.sourceKey, row.calendarId, learner, roles]);
}

function calendarTeachers(input: Projection) {
  const events = new Map<string, (Lesson | Schedule)[]>();
  const linked = new Map<string, Set<string>>();
  for (const row of [...input.items, ...input.scheduleEvents]) {
    const rows = events.get(row.calendarId) ?? [];
    rows.push(row);
    events.set(row.calendarId, rows);
    for (const role of row.teachers) {
      if (!role.sourceTeacherId) continue;
      const ids = linked.get(role.sourceTeacherId) ?? new Set<string>();
      if (role.teacherId) ids.add(role.teacherId);
      for (const id of role.blockedTeacherIds ?? []) ids.add(id);
      linked.set(role.sourceTeacherId, ids);
    }
  }
  return { events, linked };
}

function addRelatedTeachers(row: Lesson | Schedule, ids: Set<string>, linked: Map<string, Set<string>>) {
  for (const role of row.teachers) {
    if (role.teacherId) ids.add(role.teacherId);
    for (const id of role.blockedTeacherIds ?? []) ids.add(id);
    if (role.sourceTeacherId) for (const id of linked.get(role.sourceTeacherId) ?? []) ids.add(id);
  }
}

function teacherEvents(input: Projection) {
  const { events, linked } = calendarTeachers(input);
  const evidence = new Map<string, string[]>();
  for (const rows of events.values()) {
    const ids = new Set<string>();
    for (const row of rows) addRelatedTeachers(row, ids, linked);
    const facts = rows.map(mapping);
    for (const id of ids) {
      const local = evidence.get(id) ?? [];
      local.push(...facts);
      evidence.set(id, local);
    }
  }
  return evidence;
}

/** Compute only after the complete, globally pinned lesson + schedule read. */
export async function payrollTeacherRevisions(input: Projection, month: string, revision: string,
  teachers = payrollTeachers(input)) {
  const events = teacherEvents(input);
  const result = new Map<string, string>();
  const seen = new Set<string>();
  const encoder = new TextEncoder();
  const tasks: Promise<void>[] = [];
  for (const teacher of teachers) {
    const { teacherId, branchDraft } = teacher;
    if (!teacherId || !events.has(teacherId)) continue;
    if (seen.has(teacherId)) throw new Error("教师来源重复，请重新核对。");
    seen.add(teacherId);
    const payload = JSON.stringify(["payroll-teacher-v1", month, revision, teacherId, teacher.identityKey,
      teacher.teacherMatch, teacher.sourceHours, teacher.trialSourceHours, teacher.sourceLessonCount,
      teacher.unresolvedLessonCount, teacher.unresolvedTrialLessonCount, teacher.missingStudentDisplayNameCount,
      branchDraft && [branchDraft.candidates, branchDraft.excluded, [...branchDraft.keys].sort()],
      events.get(teacherId)!.sort()]);
    tasks.push(crypto.subtle.digest("SHA-256", encoder.encode(payload)).then((digest) => {
      const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      result.set(teacherId, `sha256:${hex}`);
    }));
  }
  await Promise.all(tasks);
  return result;
}

export async function verifyPayrollTeacherRevisions(rows: readonly Record<string, unknown>[],
  projection: Projection, month: string, revision: string, teachers = payrollTeachers(projection)) {
  const revisions = await payrollTeacherRevisions(projection, month, revision, teachers);
  for (const row of rows) {
    if (typeof row.teacherId !== "string" || !revisions.has(row.teacherId)
      || row.month !== month || row.sourceRevision !== revision
      || row.sourceTeacherRevision !== revisions.get(row.teacherId)) {
      throw new Error("jiaowubao_payroll_source_unverified");
    }
  }
}