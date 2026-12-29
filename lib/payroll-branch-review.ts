import { isJiaowubaoCompletedLessonUnknownBranchId as unknownBranch } from "./jiaowubao-completed-lesson-branch";
import {
  jiaowubaoCompletedLessonTeacherIdentityKey as teacherKey,
  matchesBranchCandidate, scheduleMatchesGroup, type JiaowubaoCompletedLessonTeacherSummary,
} from "./jiaowubao-completed-lesson-reconciliation";
import type { PayrollExportLessonEvidence as Lesson, PayrollExportScheduleEvidence as Schedule, PayrollExportTeacherLink as Link } from "./payroll-export";

export type PayrollBranchReview = Readonly<{
  teacherId: string;
  month: string;
  sourceRevision: string;
  sourceProjectionRevision: string;
  branch: string;
  reviewedBy: string;
  reviewedAt: string;
}>;

type ReviewTarget = {
  teacherId?: unknown; month?: unknown; sourceRevision?: unknown; sourceProjectionRevision?: unknown;
};

export function currentBranchReview(value: unknown, target: ReviewTarget): value is PayrollBranchReview {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const review = value as PayrollBranchReview;
  return Boolean(review.teacherId && review.teacherId === target.teacherId && review.month && review.month === target.month
    && review.sourceRevision && review.sourceRevision === target.sourceRevision
    && review.sourceProjectionRevision && review.sourceProjectionRevision === target.sourceProjectionRevision
    && typeof review.branch === "string" && review.branch === review.branch.trim() && review.branch.length <= 80
    && /[\p{L}\p{N}]/u.test(review.branch) && !/^(?:0+|未知|待核对|待确认|缺少数据|unknown|n\/?a)$/iu.test(review.branch)
    && typeof review.reviewedBy === "string" && review.reviewedBy.trim()
    && typeof review.reviewedAt === "string" && Number.isFinite(Date.parse(review.reviewedAt)));
}

type Draft = {
  sourceHours: number; trialSourceHours: number; sourceLessonCount: number;
  candidates: number; excluded: number; keys: Set<string>;
};

type Group = { members: Lesson[]; schedules: Schedule[] };

function matched(link: Link) {
  return link.teacherId && (link.teacherMatch === "unique_name" || link.teacherMatch === "source_id");
}

function eligible({ members, schedules }: Group, historical: boolean, id: string) {
  const first = members[0];
  const event = schedules[0];
  if (!first || schedules.length !== 1) return false;
  const roles = historical ? event.teachers : event.teachers.filter((role) => role.teacherId === id);
  if (!roles.length) return false;
  if (!roles.every((t) => matched(t) && t.sourceTeacherHours !== null && !t.sourceTeacherHoursIssue)) return false;
  if (!members.every((m) => m.branchId === first.branchId && m.displayStudentName?.trim() && m.hours !== null && !m.hoursIssue
    && m.isTrial === first.isTrial && roles.every((role) => m.teachers.some((t) => matched(t)
      && role.role === t.role && role.teacherId === t.teacherId)))) return false;
  return historical ? matchesBranchCandidate(event, members) : scheduleMatchesGroup(event, members);
}

function indexEvents(items: readonly Lesson[], events: readonly Schedule[]) {
  const groups = new Map<string, Group>();
  function get(id: string) {
    const group = groups.get(id) ?? { members: [], schedules: [] };
    groups.set(id, group);
    return group;
  }
  for (const item of items) get(item.calendarId).members.push(item);
  for (const event of events) get(event.calendarId).schedules.push(event);
  return groups.values();
}

function teachersBySource(rows: readonly (Lesson | Schedule)[]) {
  const bySource = new Map<string, Set<string>>();
  for (const role of rows.flatMap<Link>((row) => row.teachers)) {
    if (!role.sourceTeacherId) continue;
    const ids = bySource.get(role.sourceTeacherId) ?? new Set<string>();
    if (role.teacherId) ids.add(role.teacherId);
    for (const id of role.blockedTeacherIds ?? []) ids.add(id);
    if (ids.size) bySource.set(role.sourceTeacherId, ids);
  }
  return bySource;
}

function repeatedTeacherIds(rows: readonly (Lesson | Schedule)[]) {
  const conflicts = new Set<string>();
  for (const row of rows) {
    // The same role repeats for every learner. Only compare roles within one record.
    const seen = new Set<string>();
    for (const { teacherId } of row.teachers) {
      if (!teacherId) continue;
      if (seen.has(teacherId)) conflicts.add(teacherId);
      seen.add(teacherId);
    }
  }
  return conflicts;
}

function groupTeachers(group: Group, bySource: ReadonlyMap<string, ReadonlySet<string>>) {
  const rows = [...group.members, ...group.schedules];
  const ids = new Set<string>();
  const conflicts = repeatedTeacherIds(rows);
  for (const role of rows.flatMap((row) => row.teachers)) {
    if (role.teacherId) ids.add(role.teacherId);
    const linked = role.sourceTeacherId && bySource.get(role.sourceTeacherId);
    if (!linked || (role.teacherId && linked.size === 1)) continue;
    for (const id of linked) {
      ids.add(id);
      conflicts.add(id);
    }
  }
  return { ids, conflicts };
}

function collectCredit(draft: Draft, group: Group, id: string, valid: boolean, historical: boolean) {
  const hours = group.schedules[0]?.teachers.find((role) => role.teacherId === id)?.sourceTeacherHours;
  if (!valid || hours == null) {
    draft.excluded++;
    return;
  }
  draft.sourceHours = Number((draft.sourceHours + hours).toFixed(4));
  if (group.members[0].isTrial) draft.trialSourceHours = Number((draft.trialSourceHours + hours).toFixed(4));
  draft.sourceLessonCount++;
  if (historical) draft.candidates++;
  for (const member of group.members) draft.keys.add(member.sourceKey);
}

export function payrollBranchDrafts(items: readonly Lesson[], events: readonly Schedule[]) {
  const drafts = new Map<string, Draft>();
  const affected = new Set<string>();
  const bySource = teachersBySource([...items, ...events]);
  for (const group of indexEvents(items, events)) {
    const historical = group.members.some((m) => unknownBranch(m.branchId));
    const { ids, conflicts } = groupTeachers(group, bySource);
    for (const id of ids) {
      if (historical || conflicts.has(id)) affected.add(id);
      const blocked = historical ? conflicts.size > 0 : conflicts.has(id);
      const valid = !blocked && eligible(group, historical, id);
      const draft = drafts.get(id) ?? { sourceHours: 0, trialSourceHours: 0, sourceLessonCount: 0, candidates: 0, excluded: 0, keys: new Set<string>() };
      drafts.set(id, draft);
      collectCredit(draft, group, id, valid, historical);
    }
  }
  for (const id of drafts.keys()) if (!affected.has(id)) drafts.delete(id);
  return drafts;
}

export type PayrollTeacher = JiaowubaoCompletedLessonTeacherSummary & { branchDraft?: Draft };

export function payrollTeachers(input: {
  items: readonly Lesson[]; scheduleEvents: readonly Schedule[]; teachers: readonly JiaowubaoCompletedLessonTeacherSummary[];
}): PayrollTeacher[] {
  const drafts = payrollBranchDrafts(input.items, input.scheduleEvents);
  return input.teachers.map((teacher) => {
    const draft = teacher.teacherId && drafts.get(teacher.teacherId);
    if (!draft) return teacher;
    if (!draft.candidates) return { ...teacher, unresolvedLessonCount: Math.max(teacher.unresolvedLessonCount, draft.excluded) };
    return { ...teacher, branchDraft: draft, sourceHours: draft.sourceHours, trialSourceHours: draft.trialSourceHours,
      sourceLessonCount: draft.sourceLessonCount, unresolvedLessonCount: 0, unresolvedTrialLessonCount: 0,
      studentLineCount: draft.keys.size, missingStudentDisplayNameCount: 0 };
  });
}

type ReviewCount = { lessons: number; records: number };

function reviewPair({ members, schedules }: Group) {
  const first = members[0];
  if (!first || schedules.length !== 1 || !members.every((m) => m.branchId === first.branchId)) return;
  const [event] = schedules;
  const historical = unknownBranch(first.branchId);
  const matches = historical ? matchesBranchCandidate(event, members) : scheduleMatchesGroup(event, members);
  if (matches) return { event, historical };
}

function countReviewGroup(group: Group, counts: Map<string, ReviewCount>) {
  const pair = reviewPair(group);
  if (!pair) return;
  const { event, historical } = pair;
  const { members } = group;
  // Learner evidence is grouped by teacher, while the schedule retains each role.
  const repeated = repeatedTeacherIds([event, ...members]);
  for (const role of event.teachers) {
    if (role.teacherId && repeated.has(role.teacherId)) continue;
    const key = teacherKey(role);
    if (!members.every((m) => m.teachers.some((t) => t.role === role.role && teacherKey(t) === key))) continue;
    const count = counts.get(key) ?? { lessons: 0, records: 0 };
    count.lessons++;
    // Only unknown-branch pairs remain separate in the source summary.
    count.records += historical ? 2 : 1;
    counts.set(key, count);
  }
}

function reviewCountLabel(summary: PayrollTeacher, count?: ReviewCount) {
  if (summary.branchDraft) return `${summary.sourceLessonCount} 节课`;
  if (!count) return `${summary.sourceLessonCount} 条来源记录`;
  const remaining = summary.sourceLessonCount - count.records;
  return remaining ? `${count.lessons} 节课 · ${remaining} 条来源记录` : `${count.lessons} 节课`;
}

export function payrollReviewRows(
  feed: { items: readonly Lesson[]; scheduleEvents: readonly Schedule[] },
  teachers: readonly PayrollTeacher[],
) {
  if (!teachers.length) return [];
  const counts = new Map<string, ReviewCount>();
  for (const group of indexEvents(feed.items, feed.scheduleEvents)) countReviewGroup(group, counts);
  return teachers.map((summary) => ({
    summary,
    countLabel: reviewCountLabel(summary, counts.get(summary.identityKey)),
  }));
}

export function branchBlockReason(teacher: PayrollTeacher, row: ReviewTarget & { branchReview?: unknown }) {
  const draft = teacher.branchDraft;
  if (!draft) return null;
  if (draft.excluded) return `另有 ${draft.excluded} 节课未计入草稿，请先核对来源。`;
  return currentBranchReview(row.branchReview, row) ? null : "分校待核实，请在「编辑老师与费率」中核实分校后再锁定。";
}
