import assert from "node:assert/strict";
import test from "node:test";
import { jiaowubaoPayrollSourceVersionIsCurrent as current } from "../lib/jiaowubao-completed-lesson-payroll-evidence.ts";

const revision = `sha256:${"a".repeat(64)}`;
const before = `sha256:${"b".repeat(64)}`;
const after = `sha256:${"c".repeat(64)}`;
const proof = `sha256:${"d".repeat(64)}`;
const reviewed = { persistedSourceRevision: revision, currentSourceRevision: revision,
  persistedProjectionRevision: before, currentProjectionRevision: after,
  persistedTeacherRevision: proof, currentTeacherRevision: proof };

test("unrelated roster changes retain reviewed pay only with matching local evidence", () => {
  assert.equal(current(reviewed), true);
  for (const change of [{ currentSourceRevision: after }, { persistedTeacherRevision: undefined },
    { currentTeacherRevision: undefined }, { persistedProjectionRevision: null }, { currentProjectionRevision: null },
    { currentTeacherRevision: before, currentProjectionRevision: before },
    { persistedTeacherRevision: "bad", currentTeacherRevision: "bad" }]) {
    assert.equal(current({ ...reviewed, ...change }), false);
  }
  assert.equal(current({ ...reviewed, persistedTeacherRevision: undefined, currentProjectionRevision: before }), true);
});

import { reconcileJiaowubaoCompletedLessonEvidence as reconcile } from "../lib/jiaowubao-completed-lesson-reconciliation.ts";
import * as versionsModule from "../lib/payroll-teacher-revision.ts";
import * as evidence from "../app/jiaowubao-completed-month-evidence.ts";

function month() {
  const items = ["A", "B"].map((id) => ({
    sourceKey: `lesson:${id}`, calendarId: id, branchId: "1", memberId: id, memberName: id,
    lessonDate: "2026-09-02", timeTitle: null, courseTitle: "Math", teamTitle: null,
    hours: 1, isTrial: false, attendanceCode: 1, attendanceTitle: null,
    studentId: `s${id}`, studentName: id, displayStudentName: id, studentMatch: "source_id",
    teachers: [{ role: "primary", sourceTeacherId: id, sourceTeacherName: id, teacherId: id,
      teacherName: id, teacherMatch: "source_id" }],
  }));
  const scheduleEvents = items.map(({ calendarId, teachers, lessonDate, courseTitle, teamTitle, timeTitle }) => ({
    sourceKey: `schedule:${calendarId}`, calendarId, lessonDate, courseTitle, teamTitle, timeTitle,
    teachers: [{ ...teachers[0], sourceTeacherHours: 1 }],
  }));
  return { state: "complete", revision, projectionRevision: before, month: "2026-09", items, scheduleEvents };
}

async function digest(feed) {
  const result = await evidence.withPayrollTeacherRevisions({ ...feed,
    ...reconcile(feed.items, feed.scheduleEvents) });
  return result.teacherRevisions.get("A");
}

test("teacher proof follows both sources, blocks conflicts and isolates unrelated events", async () => {
  const feed = month();
  const initial = await digest(feed);
  assert.match(initial, /^sha256:[a-f0-9]{64}$/u);
  const other = month();
  other.projectionRevision = after;
  other.items[1].studentName = "Changed";
  other.scheduleEvents[1].teachers[0].teacherName = "Changed";
  other.items.reverse();
  assert.equal(await digest(other), initial);
  for (const alter of [
    (data) => { data.items[0].studentId = "new"; },
    (data) => { data.items[0].studentMatch = "ambiguous"; },
    (data) => { data.items[0].branchId = "~"; },
    (data) => { data.scheduleEvents[0].teachers[0].teacherName = "New"; },
    (data) => { data.scheduleEvents[0].teachers[0].sourceTeacherHours = 2; },
    (data) => { data.items[1].teachers[0].blockedTeacherIds = ["A"]; },
    (data) => { data.items[1].teachers[0].sourceTeacherId = "A"; },
    (data) => { data.revision = after; },
    (data) => { data.month = "2026-08"; },
  ]) {
    const data = month();
    alter(data);
    assert.notEqual(await digest(data), initial);
  }
});

import * as versions from "../lib/jiaowubao-completed-lesson-payroll-evidence.ts";

test("a lock repins only verified rows and carries the original branch operator", () => {
  const row = { month: "2026-09", teacherId: "A", source: "jiaowubao-completed-lessons", sourceRevision: revision,
    sourceProjectionRevision: before, sourceTeacherRevision: proof, hourAdjustment: { hours: 1, reason: "Extra" },
    branchReview: { month: "2026-09", teacherId: "A", sourceRevision: revision, sourceProjectionRevision: before,
      branch: "North", reviewedBy: "Reviewer", reviewedAt: "2026-10-01T00:00:00Z" } };
  const fresh = { month: row.month, revision, projectionRevision: after, teacherRevisions: new Map([["A", proof]]) };
  const result = versions.pinPayrollWrite(row, fresh);
  assert.deepEqual(result, { ...row, sourceProjectionRevision: after,
    branchReview: { ...row.branchReview, sourceProjectionRevision: after } });
  for (const change of [{ month: "2026-10" }, { sourceRevision: after }, { sourceTeacherRevision: undefined },
    { teacherId: "B" }, { sourceTeacherRevision: before }, { branchReview: { ...row.branchReview, month: "2026-08" } }]) {
    assert.throws(() => versions.pinPayrollWrite({ ...row, ...change }, fresh));
  }
});

test("the server rejects forged or stale teacher evidence and still checks the complete month", async () => {
  const feed = month();
  const projection = { ...feed, ...reconcile(feed.items, feed.scheduleEvents) };
  const proofA = await digest(feed);
  const row = { teacherId: "A", sourceRevision: revision, sourceTeacherRevision: proofA, month: feed.month };
  await assert.doesNotReject(versionsModule.verifyPayrollTeacherRevisions([row], projection, feed.month, revision));
  for (const change of [{ sourceTeacherRevision: after }, { teacherId: "B" }, { teacherId: "unknown" }]) {
    await assert.rejects(versionsModule.verifyPayrollTeacherRevisions([row, { ...row, ...change }], projection, feed.month, revision));
  }
});

test("only a proved global repin is compatible with a pending approval or adjustment", () => {
  const row = { source: "jiaowubao-completed-lessons", sourceRevision: revision, sourceProjectionRevision: before,
    sourceTeacherRevision: proof, teacherId: "A", month: "2026-09" };
  const changed = { ...row, sourceProjectionRevision: after };
  assert.equal(versions.sameTeacherEvidence(row, changed), true);
  for (const change of [{ sourceTeacherRevision: after }, { sourceRevision: after }, { month: "2026-08" },
    { teacherId: "B" }, { source: "manual" }, { sourceTeacherRevision: undefined }]) {
    assert.equal(versions.sameTeacherEvidence(row, { ...changed, ...change }), false);
  }
  assert.equal(versions.sameTeacherEvidence({ ...row, sourceTeacherRevision: undefined }, { ...changed, sourceTeacherRevision: undefined }), false);
});

test("freshness accepts two separately pinned complete loads only with equal resolved teacher proofs", async () => {
  const data = month();
  const first = await evidence.withPayrollTeacherRevisions({ ...data, ...reconcile(data.items, data.scheduleEvents),
    rowCount: 2, scheduleRowCount: 2 });
  const fresh = { ...first, projectionRevision: after };
  const matches = (changes) => evidence.jiaowubaoCompletedMonthEvidenceMatchesExportVersion({
    current: first, fresh: { ...fresh, ...changes }, month: data.month });
  assert.equal(matches({}), true);
  for (const change of [{ teacherRevisions: undefined }, { teacherRevisions: new Map() }, { rowCount: 3 },
    { scheduleRowCount: 1 }, { provisional: true }, { revision: after }, { projectionRevision: null },
    { teacherRevisions: new Map([...first.teacherRevisions, ["B", proof]]) }]) assert.equal(matches(change), false);
});