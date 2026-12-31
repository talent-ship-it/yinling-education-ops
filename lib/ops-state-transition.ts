import { sameTeacherEvidence } from "./jiaowubao-completed-lesson-payroll-evidence";
import { currentBranchReview } from "./payroll-branch-review";
import { linesCoverHours, linesMatchPayable, payrollAdjustmentReview, payrollSettlement, validDetailRates, validHourAdjustment } from "./payroll-settlement";
import { isTestAccountName, salaryBlockReason, confirmedZeroRate, validSalaryAnnotations, validSheetRate } from "./payroll-sheet-editor";
import { isLessonDuration } from "./lesson-duration";
import { meetingIdForOccurrenceValue } from "./bbb-analytics";
import {
  BookingCapacityServiceError,
  futureReservedPackageHours,
} from "./booking-capacity-service";
import type { OpsAccessContext } from "./ops-access";
import type { OpsStateRow } from "./ops-store";
import {
  isManagedTrialPaymentTask,
  managedTrialPaymentTaskLifecycleChange,
} from "./managed-trial-payment";
import {
  DEFAULT_TEACHING_CONTROL_WATCHER,
  isCanonicalTaskDueAt,
  isFrozenLegacyTask,
} from "./ops-tasks";
import {
  expandLessonOccurrences,
  type LegacyLessonSeries,
  type LessonOccurrence,
  type LessonOccurrenceOverride,
} from "./lesson-occurrences";
import {
  getLessonPackageBalance,
  type StudentLessonPackage,
} from "./student-records";
import {
  LP_RESULT_STATUSES,
  LP_WORKFLOW_TYPES,
  validateLpResultStatus,
  type LpResultStatus,
  type LpWorkflowType,
} from "./lp-workflows";
import { isTrialLedgerWorkflow } from "./trial-ledger";
import {
  assertValidTeacherAvailability,
  expandTeacherAvailability,
  type TeacherAvailabilityWindow,
} from "./teacher-availability";

type RecordValue = Record<string, unknown>;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const SHA256_PATTERN = /^sha256:[a-f0-9]{64}$/u;
const BOOKING_PARENT_STATUSES = new Set(["待确认", "已确认"]);
const EDITABLE_OCCURRENCE_FIELDS = new Set([
  "occurrenceId",
  "status",
  "date",
  "start",
  "durationMinutes",
  // Older clients materialize the already-effective teacher on every edit.
  // The semantic comparison in assertOccurrenceEdit permits only that no-op.
  "teacherId",
  "classroom",
]);
const OCCURRENCE_SCHEDULE_FIELDS = new Set([
  "status",
  "date",
  "start",
  "durationMinutes",
]);
const SETTLEMENT_FIELDS = new Set([
  "settledAt",
  "settledBy",
  "attendanceReference",
  "attendanceReasons",
  "settlementOverrideReason",
  "studentId",
  "packageId",
  "subjectId",
]);
const OPERATION_CONFIRMATION_FIELDS = new Set([
  "affectedOccurrenceIds",
  "confirmationAction",
  "confirmationCommandKey",
  "confirmedAt",
  "confirmedBy",
]);
const OPERATION_TYPES = new Set([
  "调课",
  "请假",
  "学生请假",
  "老师请假",
  "停课",
  "代课",
  "换老师",
  "老师离职",
]);
const ARCHIVED_STUDENT_REFERENCE_ENTITIES = new Set([
  "tasks",
  "lpItems",
  "operations",
  "renewals",
  "messages",
  "files",
  "bookings",
]);
const ATOMIC_ATTACHMENT_FILE_ID = /^(?:FU|REPORT)-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ATOMIC_ATTACHMENT_SOURCE = /^\/api\/fu-attachments\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TEACHER_MANUAL_EDIT_FIELDS = new Set([
  "acceptsStudents",
  "availabilityStatus",
  "availabilityUpdated",
  "availabilityWindows",
  "newStudentCapacity",
]);
const TEACHER_AVAILABILITY_STATUSES = new Set(["可接新生", "暂停接新", "待确认"]);
const STUDENT_STATUSES = new Set([
  "在读",
  "不活跃 + 无课时",
  "活跃 + 无课时",
  "活跃 + 有课时",
  "不活跃 + 有课时",
  "在读 + 加课待排",
]);
const STUDENT_IMPORT_OWNED_FIELDS = new Set([
  "sourceRow",
  "masterSourceKey",
  "jwbMemId",
  "jwbMatchStatus",
  "jwbSourceRow",
  "remainingHours",
  "contractHours",
  "contractEffectiveDate",
  "firstJwbHourEntryDate",
  "studentNumberJwbDateCandidate",
  "packageCoverage",
  "jwbSyncedAt",
  "jwbSyncStatus",
]);
const STUDENT_FILE_SECTIONS = new Set(["lp", "report", "fu"]);
const PAYROLL_STATUSES = new Set(["需核对", "可审核", "已锁定"]);
const PAYROLL_CURRENCIES = new Set(["CNY", "AUD", "NZD"]);
const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export class OpsStateTransitionError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 = 403,
  ) {
    super(message);
    this.name = "OpsStateTransitionError";
  }
}

function invalid(message: string): never {
  throw new OpsStateTransitionError(message, 400);
}

function forbidden(message: string): never {
  throw new OpsStateTransitionError(message, 403);
}

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function same(left: unknown, right: unknown) {
  return canonical(left) === canonical(right);
}

function requiredText(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim()) invalid(`${label} 格式不正确。`);
  return value.trim();
}

function isValidDateOrTimestamp(value: unknown) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return false;
  if (!DATE_PATTERN.test(value)) return true;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function records(value: unknown, label: string): RecordValue[] {
  if (!Array.isArray(value) || !value.every(isRecord)) invalid(`${label} 资料格式不正确。`);
  const result = value as RecordValue[];
  const ids = result.map((item) => requiredText(item.id, `${label}.id`));
  if (new Set(ids).size !== ids.length) invalid(`${label} 含有重复 ID。`);
  return result;
}

function rowsFor(rows: readonly OpsStateRow[], entity: string) {
  const row = rows.find((candidate) => candidate.entity === entity);
  if (!row) invalid(`${entity} 共享资料不存在。`);
  return records(row.payload, entity);
}

function byId(items: readonly RecordValue[]) {
  return new Map(items.map((item) => [requiredText(item.id, "record.id"), item]));
}

function omit(value: RecordValue, fields: ReadonlySet<string>) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !fields.has(key)));
}

function changedFields(left: RecordValue | undefined, right: RecordValue | undefined) {
  const keys = new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})]);
  return [...keys].filter((key) => !same(left?.[key], right?.[key]));
}

function studentId(value: RecordValue | undefined) {
  return typeof value?.studentId === "string" ? value.studentId.trim() : "";
}

function archivedStudentIds(rows: readonly OpsStateRow[]) {
  return new Set(rowsFor(rows, "students")
    .filter((student) => student.importArchived === true)
    .map((student) => requiredText(student.id, "student.id")));
}

function assertArchivedStudentReferencesReadOnly(input: {
  entity: string;
  currentPayload: unknown;
  nextPayload: unknown;
  rows: readonly OpsStateRow[];
}) {
  if (!ARCHIVED_STUDENT_REFERENCE_ENTITIES.has(input.entity)) return;
  const archivedIds = archivedStudentIds(input.rows);
  if (!archivedIds.size) return;
  const current = byId(records(input.currentPayload, input.entity));
  const next = byId(records(input.nextPayload, input.entity));
  const ids = new Set([...current.keys(), ...next.keys()]);
  for (const id of ids) {
    const before = current.get(id);
    const after = next.get(id);
    if (same(before, after)) continue;
    if (archivedIds.has(studentId(before)) || archivedIds.has(studentId(after))) {
      forbidden("已归档学生的历史业务资料只能查看，不能新增、修改或删除。");
    }
  }
}

function isAtomicAttachmentFile(value: RecordValue | undefined) {
  return Boolean(value && (
    (typeof value.id === "string" && ATOMIC_ATTACHMENT_FILE_ID.test(value.id))
    || (typeof value.source === "string" && ATOMIC_ATTACHMENT_SOURCE.test(value.source))
  ));
}

function assertAtomicAttachmentFilesReadOnly(currentPayload: unknown, nextPayload: unknown) {
  const current = byId(records(currentPayload, "files"));
  const next = byId(records(nextPayload, "files"));
  for (const id of new Set([...current.keys(), ...next.keys()])) {
    const before = current.get(id);
    const after = next.get(id);
    if (same(before, after)) continue;
    if (isAtomicAttachmentFile(before) || isAtomicAttachmentFile(after)) {
      forbidden("FU 与 Report 附件索引只能由原子上传流程更新。");
    }
  }
}

function assertStudentFilesTransition(currentPayload: unknown, nextPayload: unknown) {
  assertAtomicAttachmentFilesReadOnly(currentPayload, nextPayload);
  const current = byId(records(currentPayload, "files"));
  const next = byId(records(nextPayload, "files"));
  for (const [id, file] of next) {
    if (same(current.get(id), file)) continue;
    requiredText(file.studentId, "file.studentId");
    requiredText(file.title, "file.title");
    requiredText(file.type, "file.type");
    requiredText(file.source, "file.source");
    if (!isValidDateOrTimestamp(file.addedAt)) {
      invalid("文件登记时间格式不正确。");
    }
    if (file.recordSection !== undefined && !STUDENT_FILE_SECTIONS.has(String(file.recordSection))) {
      invalid("文件资料分组格式不正确。");
    }
  }
}

function addDays(value: string, days: number) {
  if (!DATE_PATTERN.test(value)) invalid("课次日期格式不正确。");
  const result = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(result.valueOf()) || result.toISOString().slice(0, 10) !== value) {
    invalid("课次日期不是有效日期。");
  }
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function bookingSeries(value: RecordValue): LegacyLessonSeries {
  const duration = value.duration;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
    invalid("排课时长格式不正确。");
  }
  return {
    id: requiredText(value.id, "booking.id"),
    date: requiredText(value.date, "booking.date"),
    start: requiredText(value.start, "booking.start"),
    duration,
    recurring: value.recurring === true,
    ...(typeof value.repeatCount === "number" ? { repeatCount: value.repeatCount } : {}),
    ...(typeof value.recurrenceIntervalDays === "number" ? { recurrenceIntervalDays: value.recurrenceIntervalDays } : {}),
    ...(typeof value.recurrenceEndDate === "string" ? { recurrenceEndDate: value.recurrenceEndDate } : {}),
    studentId: requiredText(value.studentId, "booking.studentId"),
    teacherId: requiredText(value.teacherId, "booking.teacherId"),
    ...(typeof value.packageId === "string" && value.packageId.trim() ? { packageId: value.packageId.trim() } : {}),
    ...(typeof value.course === "string" && value.course.trim() ? { course: value.course.trim() } : {}),
  };
}

function bookingOverrides(value: RecordValue): LessonOccurrenceOverride[] {
  const raw = value.occurrenceOverrides;
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.every(isRecord)) invalid("单节课程资料格式不正确。");
  const overrides = raw as LessonOccurrenceOverride[];
  const ids = overrides.map((item) => requiredText(item.occurrenceId, "occurrenceId"));
  if (new Set(ids).size !== ids.length) invalid("单节课程资料含有重复课次 ID。");
  return overrides;
}

function expandBooking(value: RecordValue, rangeStart: string, rangeEnd: string) {
  try {
    return expandLessonOccurrences(bookingSeries(value), {
      rangeStart,
      rangeEnd,
      overrides: bookingOverrides(value),
    });
  } catch (error) {
    invalid(error instanceof Error ? `排课资料无效：${error.message}` : "排课资料无效。");
  }
}

function sourceDateForOccurrence(occurrenceId: string, seriesId: string) {
  const prefix = `${seriesId}:`;
  if (!occurrenceId.startsWith(prefix)) forbidden("课次 ID 与课程系列不一致。");
  const sourceDate = occurrenceId.slice(prefix.length);
  if (!DATE_PATTERN.test(sourceDate)) forbidden("课次 ID 格式不正确。");
  addDays(sourceDate, 0);
  return sourceDate;
}

function zonedParts(instant: Date, timezone: string) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(instant);
  } catch {
    invalid("排课时区格式不正确。");
  }
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.get("year")),
    month: Number(values.get("month")),
    day: Number(values.get("day")),
    hour: Number(values.get("hour")),
    minute: Number(values.get("minute")),
    second: Number(values.get("second")),
  };
}

function offsetMs(instant: Date, timezone: string) {
  const parts = zonedParts(instant, timezone);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - instant.getTime();
}

function occurrenceInstant(occurrence: LessonOccurrence, booking: RecordValue) {
  const timezone = requiredText(booking.timezone, "booking.timezone");
  if (!DATE_PATTERN.test(occurrence.date) || !TIME_PATTERN.test(occurrence.start)) {
    invalid("课次日期或时间格式不正确。");
  }
  const [year, month, day] = occurrence.date.split("-").map(Number);
  const [hour, minute] = occurrence.start.split(":").map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  const first = new Date(wallClock - offsetMs(new Date(wallClock), timezone));
  const instant = new Date(wallClock - offsetMs(first, timezone));
  const roundTrip = zonedParts(instant, timezone);
  if (
    roundTrip.year !== year
    || roundTrip.month !== month
    || roundTrip.day !== day
    || roundTrip.hour !== hour
    || roundTrip.minute !== minute
  ) {
    invalid("所选时间在该时区不存在。");
  }
  return instant;
}

function occurrencesNear(booking: RecordValue, date: string) {
  const rangeStart = addDays(date, -8);
  const rangeEnd = addDays(date, 8);
  const occurrences = expandBooking(booking, rangeStart, rangeEnd);
  const included = new Set(occurrences.map((item) => item.occurrenceId));
  for (const override of bookingOverrides(booking)) {
    if (!override.date || override.date < addDays(date, -1) || override.date > addDays(date, 1)) continue;
    const sourceDate = sourceDateForOccurrence(override.occurrenceId, requiredText(booking.id, "booking.id"));
    for (const occurrence of expandBooking(booking, sourceDate, sourceDate)) {
      if (!included.has(occurrence.occurrenceId)) {
        included.add(occurrence.occurrenceId);
        occurrences.push(occurrence);
      }
    }
  }
  return occurrences;
}

function assertClassroom(value: unknown, occurrenceId: string) {
  if (!isRecord(value)) invalid("在线教室资料格式不正确。");
  const allowed = new Set(["occurrenceId", "meetingId", "status", "createdAt"]);
  if (Object.keys(value).some((field) => !allowed.has(field))) forbidden("在线教室包含不能由通用保存修改的字段。");
  if (value.occurrenceId !== occurrenceId) forbidden("在线教室课次 ID 不一致。");
  if (value.meetingId !== meetingIdForOccurrenceValue(occurrenceId)) forbidden("在线教室会议 ID 不正确。");
  if (!["ready", "running", "ended"].includes(String(value.status))) invalid("在线教室状态不正确。");
  if (typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt))) invalid("在线教室创建时间不正确。");
}

function assertTeacherAvailability(
  occurrence: LessonOccurrence,
  booking: RecordValue,
  teacher: RecordValue,
) {
  if (!Array.isArray(teacher.availabilityWindows)) forbidden("所选老师没有已确认的月度 AVA。");
  const start = occurrenceInstant(occurrence, booking);
  const end = new Date(start.getTime() + occurrence.scheduledDurationMinutes * 60_000);
  let availability;
  try {
    availability = expandTeacherAvailability(teacher.availabilityWindows as TeacherAvailabilityWindow[], {
      from: addDays(start.toISOString().slice(0, 10), -1),
      to: addDays(start.toISOString().slice(0, 10), 1),
      displayTimezone: "UTC",
    });
  } catch {
    forbidden("所选老师的月度 AVA 资料无效。");
  }
  if (!availability.some((window) =>
    window.teacherId === occurrence.teacherId
    && Date.parse(window.startsAt) <= start.getTime()
    && Date.parse(window.endsAt) >= end.getTime())) {
    forbidden("所选课次不在老师已确认的月度 AVA 内。");
  }
}

function assertNoOccurrenceConflict(
  occurrence: LessonOccurrence,
  booking: RecordValue,
  bookings: readonly RecordValue[],
) {
  const start = occurrenceInstant(occurrence, booking);
  const end = new Date(start.getTime() + occurrence.scheduledDurationMinutes * 60_000);
  for (const candidateBooking of bookings) {
    for (const candidate of occurrencesNear(candidateBooking, occurrence.date)) {
      if (candidate.occurrenceId === occurrence.occurrenceId) continue;
      if (["cancelled", "leave"].includes(candidate.status)) continue;
      if (candidate.studentId !== occurrence.studentId && candidate.teacherId !== occurrence.teacherId) continue;
      const candidateStart = occurrenceInstant(candidate, candidateBooking);
      const candidateEnd = new Date(candidateStart.getTime() + candidate.scheduledDurationMinutes * 60_000);
      if (start < candidateEnd && candidateStart < end) {
        forbidden("所选课次与学生或老师的现有课程冲突。");
      }
    }
  }
}

function assertOccurrenceEdit(input: {
  currentBooking: RecordValue;
  nextBooking: RecordValue;
  currentOverride?: RecordValue;
  nextOverride?: RecordValue;
  bookings: readonly RecordValue[];
  teachers: readonly RecordValue[];
  context: OpsAccessContext;
}) {
  const occurrenceId = requiredText(input.nextOverride?.occurrenceId ?? input.currentOverride?.occurrenceId, "occurrenceId");
  const changed = changedFields(input.currentOverride, input.nextOverride);
  if (changed.some((field) => !EDITABLE_OCCURRENCE_FIELDS.has(field))) {
    forbidden("单节课程只能修改时间、取消状态或在线教室资料。");
  }
  if (changed.some((field) => SETTLEMENT_FIELDS.has(field))) {
    forbidden("课次结算资料只能由专用结算流程修改。");
  }
  const currentStatus = input.currentOverride?.status;
  const nextStatus = input.nextOverride?.status;
  if ([currentStatus, nextStatus].some((status) => ["completed", "abnormal", "leave"].includes(String(status)))) {
    forbidden("完成、异常和请假课次只能由专用流程修改。");
  }
  if (input.currentBooking.status === "已完成" || input.nextBooking.status === "已完成") {
    forbidden("已完成课程系列不能通过通用保存修改课次。");
  }

  const seriesId = requiredText(input.nextBooking.id, "booking.id");
  const sourceDate = sourceDateForOccurrence(occurrenceId, seriesId);
  const currentOccurrence = expandBooking(input.currentBooking, sourceDate, sourceDate)
    .find((item) => item.occurrenceId === occurrenceId);
  if (!currentOccurrence) forbidden("只能修改课程系列中真实存在的具体课次。");
  const nextOccurrence = expandBooking(input.nextBooking, sourceDate, sourceDate)
    .find((item) => item.occurrenceId === occurrenceId);
  if (!nextOccurrence) forbidden("修改后的具体课次不存在。");
  const currentTeacherId = requiredText(currentOccurrence.teacherId, "currentOccurrence.teacherId");
  const nextTeacherId = requiredText(nextOccurrence.teacherId, "nextOccurrence.teacherId");
  if (input.context.teacher && !input.context.teacherIds.has(currentTeacherId)) {
    forbidden("老师账号只能修改分配给自己的具体课次。");
  }
  if (currentTeacherId !== nextTeacherId) {
    forbidden("单节课程不能通过通用保存更换老师，请使用代课或永久换老师专用流程。");
  }
  if (!["confirmed", "cancelled"].includes(nextOccurrence.status)) {
    forbidden("通用单节修改只允许确认或取消。");
  }

  if (input.nextOverride?.classroom !== undefined) {
    assertClassroom(input.nextOverride.classroom, occurrenceId);
    if (nextOccurrence.status !== "confirmed") forbidden("已取消课次不能修改在线教室资料。");
  }

  const scheduleChanged = changed.some((field) => OCCURRENCE_SCHEDULE_FIELDS.has(field));
  if (!scheduleChanged || nextOccurrence.status === "cancelled") return;
  if (!isLessonDuration(nextOccurrence.scheduledDurationMinutes)) invalid("单节课程时长须为 15–360 的整数分钟。");
  const teacherId = nextTeacherId;
  requiredText(nextOccurrence.studentId, "occurrence.studentId");
  const teacher = input.teachers.find((candidate) => candidate.id === teacherId);
  if (!teacher) forbidden("所选老师不存在。");
  if (input.context.teacher && !input.context.teacherIds.has(teacherId)) {
    forbidden("老师账号不能把课次改给其他老师。");
  }
  assertTeacherAvailability(nextOccurrence, input.nextBooking, teacher);
  assertNoOccurrenceConflict(nextOccurrence, input.nextBooking, input.bookings);
}

function assertPackageReservationGrowth(input: {
  currentBookings: readonly RecordValue[];
  nextBookings: readonly RecordValue[];
  changedPairs: ReadonlySet<string>;
  rows: readonly OpsStateRow[];
  now: Date;
}) {
  if (!Number.isFinite(input.now.getTime())) invalid("排课校验时间不正确。");
  if (!input.changedPairs.size) return;
  const students = byId(rowsFor(input.rows, "students"));
  for (const pair of input.changedPairs) {
    const [studentId, packageId] = pair.split("\u0000");
    const student = students.get(studentId);
    if (!student) forbidden("排课关联的学生不存在。");
    const lessonPackages = Array.isArray(student.lessonPackages)
      ? student.lessonPackages.filter(isRecord)
      : [];
    const lessonPackage = lessonPackages.find((candidate) => candidate.id === packageId);
    if (!lessonPackage) forbidden("排课关联的共享课包不存在。");

    let beforeReserved: number;
    let afterReserved: number;
    let available: number;
    try {
      beforeReserved = futureReservedPackageHours({
        bookings: input.currentBookings,
        studentId,
        packageId,
        now: input.now,
      });
      afterReserved = futureReservedPackageHours({
        bookings: input.nextBookings,
        studentId,
        packageId,
        now: input.now,
      });
      available = getLessonPackageBalance(lessonPackage as StudentLessonPackage).remainingHours;
    } catch (error) {
      if (error instanceof BookingCapacityServiceError) invalid(error.message);
      invalid(error instanceof Error ? `共享课包资料无效：${error.message}` : "共享课包资料无效。");
    }

    // Existing over-reservation must not make a reduction impossible to save.
    // Only a generic occurrence edit that increases the future reservation is
    // responsible for proving that the new total still fits the package.
    if (afterReserved > beforeReserved + 0.000001 && afterReserved > available + 0.000001) {
      forbidden(`共享课包未来排课共 ${afterReserved} 小时，超过剩余 ${available} 小时。`);
    }
  }
}

function assertBookingsTransition(input: {
  currentPayload: unknown;
  nextPayload: unknown;
  rows: readonly OpsStateRow[];
  context: OpsAccessContext;
  now?: Date;
}) {
  const current = records(input.currentPayload, "bookings");
  const next = records(input.nextPayload, "bookings");
  const currentById = byId(current);
  const nextById = byId(next);
  if (currentById.size !== nextById.size || [...currentById.keys()].some((id) => !nextById.has(id))) {
    forbidden("新增、删除或整组修改排课必须使用专用排课流程。");
  }
  const teachers = rowsFor(input.rows, "teachers");
  const changedReservationPairs = new Set<string>();
  let changedOccurrenceCount = 0;
  for (const [id, currentBooking] of currentById) {
    const nextBooking = nextById.get(id)!;
    if (!same(
      omit(currentBooking, new Set(["status", "occurrenceOverrides"])),
      omit(nextBooking, new Set(["status", "occurrenceOverrides"])),
    )) {
      forbidden("课程系列的学生、老师、科目、课包和排课规则只能由专用排课流程修改。");
    }
    const statusChanged = !same(currentBooking.status, nextBooking.status);
    if (statusChanged && (!BOOKING_PARENT_STATUSES.has(String(currentBooking.status)) || !BOOKING_PARENT_STATUSES.has(String(nextBooking.status)))) {
      forbidden("课程完成状态只能按具体课次通过专用流程更新。");
    }

    const currentOverrides = new Map(bookingOverrides(currentBooking).map((item) => [item.occurrenceId, item as RecordValue]));
    const nextOverrides = new Map(bookingOverrides(nextBooking).map((item) => [item.occurrenceId, item as RecordValue]));
    const occurrenceIds = new Set([...currentOverrides.keys(), ...nextOverrides.keys()]);
    for (const occurrenceId of occurrenceIds) {
      const before = currentOverrides.get(occurrenceId);
      const after = nextOverrides.get(occurrenceId);
      if (same(before, after)) continue;
      changedOccurrenceCount += 1;
      if (statusChanged || changedOccurrenceCount > 1) {
        forbidden("每次通用保存只能修改一个具体课次，且不能同时修改课程系列状态。");
      }
      assertOccurrenceEdit({
        currentBooking,
        nextBooking,
        currentOverride: before,
        nextOverride: after,
        bookings: next,
        teachers,
        context: input.context,
      });
      if (changedFields(before, after).some((field) => OCCURRENCE_SCHEDULE_FIELDS.has(field))) {
        const studentId = requiredText(nextBooking.studentId, "booking.studentId");
        const packageId = typeof nextBooking.packageId === "string" ? nextBooking.packageId.trim() : "";
        if (nextBooking.kind !== "试听" && packageId) {
          changedReservationPairs.add(`${studentId}\u0000${packageId}`);
        }
      }
    }
  }
  assertPackageReservationGrowth({
    currentBookings: current,
    nextBookings: next,
    changedPairs: changedReservationPairs,
    rows: input.rows,
    now: input.now ? new Date(input.now.getTime()) : new Date(),
  });
}

function assertOperationsTransition(currentPayload: unknown, nextPayload: unknown, rows: readonly OpsStateRow[]) {
  const current = records(currentPayload, "operations");
  const next = records(nextPayload, "operations");
  const currentById = byId(current);
  const nextById = byId(next);
  if ([...currentById.keys()].some((id) => !nextById.has(id))) {
    forbidden("异常记录不能通过通用保存删除。");
  }
  const students = byId(rowsFor(rows, "students"));
  const teachers = byId(rowsFor(rows, "teachers"));

  for (const operation of next) {
    const id = requiredText(operation.id, "operation.id");
    const existing = currentById.get(id);
    if (!existing) {
      if (operation.status !== "待处理") forbidden("新异常记录必须从待处理状态开始。");
      if (operation.type === "老师离职") {
        forbidden("老师离职记录必须使用专用原子创建流程。");
      }
      if ([...OPERATION_CONFIRMATION_FIELDS].some((field) => Object.hasOwn(operation, field))) {
        forbidden("异常最终确认资料只能由专用确认流程生成。");
      }
      if (Object.hasOwn(operation, "chosenTeacherId")) forbidden("新异常记录不能预先写入代课确认人选。");
      if (!OPERATION_TYPES.has(String(operation.type))) invalid("异常类型不正确。");
      const studentId = requiredText(operation.studentId, "operation.studentId");
      if (!students.has(studentId)) forbidden("异常记录关联的学生不存在。");
      continue;
    }

    const changed = changedFields(existing, operation);
    if (!changed.length) continue;
    if (existing.status !== "待处理" || operation.status !== "待处理") {
      forbidden("异常最终确认只能使用专用确认流程。");
    }
    if (changed.some((field) => field !== "chosenTeacherId")) {
      forbidden("待处理异常只能通过通用保存选择候选老师。");
    }
    if (operation.chosenTeacherId !== undefined) {
      const teacherId = requiredText(operation.chosenTeacherId, "operation.chosenTeacherId");
      if (!teachers.has(teacherId)) forbidden("所选候选老师不存在。");
      const recommended = Array.isArray(existing.recommendedTeacherIds)
        ? existing.recommendedTeacherIds.filter((value): value is string => typeof value === "string")
        : [];
      if (!recommended.includes(teacherId)) forbidden("所选老师不在已记录的候选范围内。");
    }
  }
}

function assertTaskWatchers(task: RecordValue) {
  if (!Array.isArray(task.watchers)) invalid("每个任务都必须有合法的关注人清单。");
  const watchers = task.watchers as unknown[];
  if (!watchers.length || !watchers.every((watcher) => typeof watcher === "string"
    && watcher.length <= 120
    && watcher.trim()
    && watcher === watcher.trim())) {
    invalid("任务关注人必须是非空、已去除首尾空格的账号名称。");
  }
  const normalized = watchers.map((watcher) => (watcher as string).toLocaleLowerCase());
  if (new Set(normalized).size !== normalized.length) invalid("任务关注人不能重复。");
  if (!watchers.includes(DEFAULT_TEACHING_CONTROL_WATCHER)) {
    forbidden(`每个任务都必须保留 ${DEFAULT_TEACHING_CONTROL_WATCHER} 关注人。`);
  }
}

function assertTaskDeadline(task: RecordValue) {
  if (isFrozenLegacyTask(task)) {
    invalid("冻结的历史截止时间证据不能通过通用任务保存创建或修改。");
  }
  if (task.status === "done") return;
  if (!isCanonicalTaskDueAt(task.dueAt)) {
    invalid("开放任务必须有准确的截止日期和时间，不能使用历史描述或缺失时间。");
  }
  const hasRule = task.ruleKey !== undefined || task.anchorBookingId !== undefined;
  if (hasRule && (typeof task.ruleKey !== "string" || !task.ruleKey.trim()
    || typeof task.anchorBookingId !== "string" || !task.anchorBookingId.trim())) {
    invalid("规则任务必须绑定权威业务锚点。");
  }
}

function assertTasksTransition(currentPayload: unknown, nextPayload: unknown) {
  const current = byId(records(currentPayload, "tasks"));
  const next = records(nextPayload, "tasks");
  const managedExamTask = (task: RecordValue) => task.category === "考试"
    && typeof task.ruleKey === "string"
    && /^exam:[^:]+:(planning|care|recall|results)$/.test(task.ruleKey)
    && task.anchorBookingId === `exam:${task.ruleKey.split(":")[1]}`;
  const nextIds = new Set(next.map((task) => requiredText(task.id, "task.id")));
  for (const [taskId, task] of current) {
    if (isFrozenLegacyTask(task) && !nextIds.has(taskId)) {
      forbidden("缺少准确截止时间的历史任务已冻结，不能删除历史证据。");
    }
    if (managedExamTask(task) && !nextIds.has(taskId)) {
      forbidden("考试提醒只能由专用考试流程删除或关闭。");
    }
    if (isManagedTrialPaymentTask(task) && !nextIds.has(taskId)) {
      forbidden("试听收费提醒只能由专用收费流程删除或关闭。");
    }
  }
  for (const task of next) {
    const existing = current.get(requiredText(task.id, "task.id"));
    if (existing && isFrozenLegacyTask(existing)) {
      if (same(existing, task)) continue;
      forbidden("冻结任务只能由专用修复或权威工作流解冻，通用保存不能解冻。");
    }
    if ((!existing && managedExamTask(task))
      || (existing && !same(existing, task) && (managedExamTask(existing) || managedExamTask(task)))) {
      forbidden("考试提醒只能由专用考试流程创建、完成或恢复。");
    }
    if ((!existing && isManagedTrialPaymentTask(task))
      || (existing && !same(existing, task)
        && (isManagedTrialPaymentTask(existing) || isManagedTrialPaymentTask(task)))) {
      if (existing && managedTrialPaymentTaskLifecycleChange(existing, task)) {
        assertTaskDeadline(task);
        assertTaskWatchers(task);
        continue;
      }
      forbidden("试听收费提醒只能由专用收费流程创建、完成或恢复。");
    }
    // This narrow no-op exception lets application code and the one-time
    // watcher backfill be deployed in either order. Any new or edited task is
    // immediately held to the canonical recipient contract.
    if (existing && same(existing, task)) continue;
    assertTaskDeadline(task);
    assertTaskWatchers(task);
  }
}

function assertTeachersTransition(currentPayload: unknown, nextPayload: unknown) {
  const current = records(currentPayload, "teachers");
  const next = records(nextPayload, "teachers");
  const currentById = byId(current);
  const nextById = byId(next);
  if (currentById.size !== nextById.size
    || [...currentById.keys()].some((id) => !nextById.has(id))) {
    forbidden("新增或删除老师必须使用正式教师导入流程。");
  }
  for (const teacher of next) {
    const teacherId = requiredText(teacher.id, "teacher.id");
    const existing = currentById.get(teacherId)!;
    const changed = changedFields(existing, teacher);
    if (changed.some((field) => !TEACHER_MANUAL_EDIT_FIELDS.has(field))) {
      forbidden("老师身份、腾讯科目、导入来源及其他非人工审核字段不能通过通用保存修改。");
    }
    const assignments = teacher.capacityAssignments ?? [];
    if (!Array.isArray(assignments) || !assignments.every((value) => typeof value === "string" && value.trim())) {
      invalid("老师容量占用资料格式不正确。");
    }
    if (new Set(assignments).size !== assignments.length) invalid("老师容量占用不能重复。");
    if (!same(existing.capacityAssignments ?? [], assignments)) {
      forbidden("老师容量占用只能由专用排课流程更新。");
    }
    if (typeof teacher.acceptsStudents !== "boolean") {
      invalid("老师接新状态必须是布尔值。");
    }
    const capacity = teacher.newStudentCapacity;
    if (capacity !== undefined && (!Number.isSafeInteger(capacity) || (capacity as number) < 0)) {
      invalid("老师可接新生数量必须是非负安全整数。");
    }
    if (capacity === 0 && teacher.acceptsStudents) {
      forbidden("可接新生数量为 0 时不能开放接新。");
    }
    if (teacher.availabilityStatus !== undefined
      && !TEACHER_AVAILABILITY_STATUSES.has(String(teacher.availabilityStatus))) {
      invalid("老师 AVA 状态不正确。");
    }
    if (teacher.availabilityWindows !== undefined) {
      if (!Array.isArray(teacher.availabilityWindows)) invalid("老师 AVA 时段格式不正确。");
      try {
        const windows = teacher.availabilityWindows as TeacherAvailabilityWindow[];
        assertValidTeacherAvailability(windows);
        if (windows.some((window) => window.teacherId !== teacherId)) {
          forbidden("老师 AVA 时段不能引用其他老师。");
        }
      } catch (error) {
        if (error instanceof OpsStateTransitionError) throw error;
        invalid(error instanceof Error ? `老师 AVA 时段无效：${error.message}` : "老师 AVA 时段无效。");
      }
    }
  }
}

function packages(value: RecordValue) {
  const raw = value.lessonPackages;
  if (raw === undefined) return [];
  return records(raw, "lessonPackages");
}

function ledger(value: RecordValue) {
  const raw = value.lessonLedger;
  if (raw === undefined) return [];
  return records(raw, "lessonLedger");
}

function history(value: RecordValue, field: string) {
  const raw = value[field];
  if (raw === undefined) return [];
  return records(raw, field);
}

function assertAppendOnlyHistory(
  current: readonly RecordValue[],
  next: readonly RecordValue[],
  label: string,
) {
  const currentById = byId(current);
  const nextById = byId(next);
  for (const [id, entry] of currentById) {
    if (!nextById.has(id) || !same(entry, nextById.get(id))) {
      forbidden(`${label}只能追加，已有记录不能删除或修改。`);
    }
  }
}

function assertPurchaseBreakdown(purchase: RecordValue) {
  const hasPurchasedHours = Object.hasOwn(purchase, "purchasedHours");
  const hasBonusHours = Object.hasOwn(purchase, "bonusHours");
  if (hasPurchasedHours !== hasBonusHours) {
    invalid("课包购买记录必须同时提供购买课时和赠送课时。");
  }
  if (!hasPurchasedHours) return;
  if (typeof purchase.purchasedHours !== "number"
    || !Number.isFinite(purchase.purchasedHours)
    || purchase.purchasedHours < 0
    || typeof purchase.bonusHours !== "number"
    || !Number.isFinite(purchase.bonusHours)
    || purchase.bonusHours < 0) {
    invalid("课包购买记录的购买课时和赠送课时必须是非负数字。");
  }
  if (typeof purchase.hours !== "number" || !Number.isFinite(purchase.hours)
    || Math.round((purchase.purchasedHours + purchase.bonusHours) * 1_000_000)
      !== Math.round(purchase.hours * 1_000_000)) {
    invalid("课包购买记录的购买课时与赠送课时合计必须等于总课时。");
  }
}

function assertPurchaseRecords(currentPackage: RecordValue, nextPackage: RecordValue) {
  const current = history(currentPackage, "purchaseRecords");
  const next = history(nextPackage, "purchaseRecords");
  assertAppendOnlyHistory(current, next, "课包购买记录");
  next.forEach(assertPurchaseBreakdown);
  const currentIds = new Set(current.map((purchase) => requiredText(purchase.id, "purchase.id")));
  for (const purchase of next.filter((candidate) => !currentIds.has(requiredText(candidate.id, "purchase.id")))) {
    if (typeof purchase.hours !== "number" || !Number.isFinite(purchase.hours) || purchase.hours <= 0) {
      invalid("新增课包购买课时必须是正数。");
    }
    if (!isValidDateOrTimestamp(purchase.purchasedAt)) {
      invalid("新增课包购买时间格式不正确。");
    }
  }
}

function assertValidLessonPackageRecord(lessonPackage: RecordValue) {
  try {
    getLessonPackageBalance(lessonPackage as StudentLessonPackage);
  } catch (error) {
    invalid(error instanceof Error ? `课包资料无效：${error.message}` : "课包资料无效。");
  }
  for (const purchase of history(lessonPackage, "purchaseRecords")) {
    if (!isValidDateOrTimestamp(purchase.purchasedAt)) {
      invalid("课包购买时间格式不正确。");
    }
    if (purchase.note !== undefined && typeof purchase.note !== "string") {
      invalid("课包购买备注格式不正确。");
    }
  }
}

function subjectPackageBindings(lessonPackages: ReadonlyMap<string, RecordValue>) {
  const bindings = new Map<string, Set<string>>();
  for (const [packageId, lessonPackage] of lessonPackages) {
    if (!Array.isArray(lessonPackage.subjectIds)) continue;
    for (const subjectId of lessonPackage.subjectIds) {
      if (typeof subjectId !== "string" || !subjectId.trim()) continue;
      const normalized = subjectId.trim();
      const packageIds = bindings.get(normalized) ?? new Set<string>();
      packageIds.add(packageId);
      bindings.set(normalized, packageIds);
    }
  }
  return bindings;
}

function sameStringSet(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

function assertLessonPackageSubjectBindings(
  currentPackages: ReadonlyMap<string, RecordValue>,
  nextPackages: ReadonlyMap<string, RecordValue>,
) {
  const currentBindings = subjectPackageBindings(currentPackages);
  const nextBindings = subjectPackageBindings(nextPackages);
  for (const subjectId of new Set([...currentBindings.keys(), ...nextBindings.keys()])) {
    const before = currentBindings.get(subjectId) ?? new Set<string>();
    const after = nextBindings.get(subjectId) ?? new Set<string>();
    if (sameStringSet(before, after)) continue;
    if (after.size > 1) forbidden(`科目 ${subjectId} 只能绑定一个课包。`);
    for (const removedPackageId of [...before].filter((packageId) => !after.has(packageId))) {
      const removedPackage = currentPackages.get(removedPackageId);
      if (!removedPackage) continue;
      let remainingHours: number;
      try {
        remainingHours = getLessonPackageBalance(removedPackage as StudentLessonPackage).remainingHours;
      } catch {
        forbidden(`科目 ${subjectId} 的原课包资料异常，不能通过通用保存解绑。`);
      }
      if (remainingHours !== 0) {
        forbidden(`科目 ${subjectId} 的原课包仍有余额，不能解绑或改绑。`);
      }
    }
  }
}

function assertStudentImportOwnedFields(existing: RecordValue | undefined, student: RecordValue) {
  for (const field of STUDENT_IMPORT_OWNED_FIELDS) {
    if (!existing && Object.hasOwn(student, field)) {
      forbidden("教务宝汇总、匹配与导入来源字段只能由正式导入流程写入。");
    }
    if (existing && !same(existing[field], student[field])) {
      forbidden("教务宝汇总、匹配与导入来源字段只能由正式导入流程修改。");
    }
  }
}

function assertNewStudentFollowUps(current: readonly RecordValue[], next: readonly RecordValue[]) {
  const currentIds = new Set(current.map((entry) => requiredText(entry.id, "followUp.id")));
  for (const followUp of next.filter((entry) => !currentIds.has(requiredText(entry.id, "followUp.id")))) {
    if (!isValidDateOrTimestamp(followUp.followedUpAt)) {
      invalid("学生跟进时间格式不正确。");
    }
    if (followUp.note !== undefined && typeof followUp.note !== "string") {
      invalid("学生跟进备注格式不正确。");
    }
  }
}

function assertStudentsTransition(currentPayload: unknown, nextPayload: unknown) {
  const current = records(currentPayload, "students");
  const next = records(nextPayload, "students");
  const currentById = byId(current);
  const nextById = byId(next);
  const studentNumbers = new Set<string>();
  if ([...currentById.keys()].some((id) => !nextById.has(id))) {
    forbidden("学生档案不能通过通用保存删除。");
  }
  for (const student of next) {
    const existing = currentById.get(requiredText(student.id, "student.id"));
    assertStudentImportOwnedFields(existing, student);
    if (student.status !== undefined && !STUDENT_STATUSES.has(String(student.status))) {
      invalid("学生状态不正确。");
    }
    if (existing?.status !== undefined && student.status === undefined) {
      invalid("已有学生不能移除学生状态。");
    }
    const studentNumber = student.studentNumber;
    if (studentNumber !== undefined && (typeof studentNumber !== "string" || !/^\d{11}$/.test(studentNumber))) {
      invalid("学生编号必须为 YYYYMMDD 加三位流水号。");
    }
    // The database owns allocation.  A browser must not pre-allocate a number
    // from a stale local list: concurrent new students are serialized by the
    // ops_state row lock and receive their number in the write trigger.
    if (!existing && studentNumber !== undefined) {
      forbidden("新建学生的学生编号由服务器自动分配。");
    }
    if (typeof studentNumber === "string") {
      if (studentNumbers.has(studentNumber)) forbidden("学生编号不能重复。");
      studentNumbers.add(studentNumber);
    }
    if (existing && existing.studentNumber === undefined && studentNumber !== undefined) {
      forbidden("学生编号只能由服务器补发。");
    }
    if (existing && existing.studentNumber !== undefined && !same(existing.studentNumber, studentNumber)) {
      forbidden("学生编号由系统分配后不可修改。");
    }
    const studentNumberDateSource = student.studentNumberDateSource;
    if (studentNumberDateSource !== undefined && studentNumberDateSource !== "jwb_first_positive_contract"
      && studentNumberDateSource !== "formal_import_date"
      && studentNumberDateSource !== "system_entry_date") {
      invalid("学生编号日期来源格式不正确。");
    }
    if (studentNumberDateSource !== undefined && studentNumber === undefined) {
      invalid("学生编号日期来源必须与学生编号一起保存。");
    }
    if (!existing && studentNumberDateSource !== undefined) {
      forbidden("新建学生的学生编号日期来源由服务器自动分配。");
    }
    if (existing && !same(existing.studentNumberDateSource, studentNumberDateSource)) {
      forbidden("学生编号日期来源只能由正式导入或服务器分配流程修改。");
    }
    // Import provenance is a server-owned boundary. In particular, a generic
    // browser write cannot pretend to be a formal master import in order to
    // obtain a historical JWB-dated student number.
    if (!existing && Object.hasOwn(student, "importSource")) {
      forbidden("正式导入标记只能由正式导入流程写入。");
    }
    if (existing && !same(existing.importSource, student.importSource)) {
      forbidden("学生导入来源只能由正式导入流程修改。");
    }
    if (
      (!existing && Object.hasOwn(student, "historicalJwbSnapshot"))
      || (existing && !same(existing.historicalJwbSnapshot, student.historicalJwbSnapshot))
    ) {
      forbidden("教务宝历史快照只能由正式导入流程写入或修改。");
    }
    if (existing?.importArchived === true && !same(existing, student)) {
      forbidden("已归档学生档案只能查看，不能通过通用保存修改。");
    }
    if (
      (!existing && (Object.hasOwn(student, "importArchived") || Object.hasOwn(student, "importArchivedReason")))
      || (existing && (
        !same(existing.importArchived, student.importArchived)
        || !same(existing.importArchivedReason, student.importArchivedReason)
      ))
    ) {
      forbidden("学生导入归档标记只能由正式导入流程修改。");
    }
    if (existing && !same(ledger(existing), ledger(student))) {
      forbidden("学生扣课时流水只能由专用课次结算流程更新。");
    }
    if (!existing && ledger(student).length) {
      forbidden("新增学生不能预写扣课时流水。");
    }
    if (existing && !same(existing.exams ?? [], student.exams ?? [])) {
      forbidden("学生考试记录只能由专用考试流程更新。");
    }
    if (!existing && student.exams !== undefined
      && (!Array.isArray(student.exams) || student.exams.length)) {
      forbidden("新增学生不能预写考试记录。");
    }
    const currentPackages = byId(existing ? packages(existing) : []);
    const nextPackages = byId(packages(student));
    if ([...currentPackages.keys()].some((id) => !nextPackages.has(id))) {
      forbidden("已有课包不能通过通用保存删除。");
    }
    for (const [packageId, lessonPackage] of nextPackages) {
      const currentPackage = currentPackages.get(packageId);
      if (currentPackage && same(currentPackage, lessonPackage)) continue;
      assertValidLessonPackageRecord(lessonPackage);
      if (currentPackage && !same(currentPackage.consumedHours ?? 0, lessonPackage.consumedHours ?? 0)) {
        forbidden("课包已消耗课时只能由专用课次结算流程更新。");
      }
      if (currentPackage) assertPurchaseRecords(currentPackage, lessonPackage);
      if (!currentPackage && Number(lessonPackage.consumedHours ?? 0) !== 0) {
        forbidden("新课包不能预写已消耗课时。");
      }
      if (!currentPackage) {
        for (const purchase of history(lessonPackage, "purchaseRecords")) {
          if (typeof purchase.hours !== "number" || !Number.isFinite(purchase.hours) || purchase.hours <= 0) {
            invalid("新课包购买课时必须是正数。");
          }
          assertPurchaseBreakdown(purchase);
          if (!isValidDateOrTimestamp(purchase.purchasedAt)) {
            invalid("新课包购买时间格式不正确。");
          }
        }
      }
    }
    assertLessonPackageSubjectBindings(currentPackages, nextPackages);
    const currentFollowUps = existing ? history(existing, "followUpHistory") : [];
    const nextFollowUps = history(student, "followUpHistory");
    if (existing) {
      assertAppendOnlyHistory(currentFollowUps, nextFollowUps, "学生跟进历史");
    }
    assertNewStudentFollowUps(currentFollowUps, nextFollowUps);
  }
}

function assertLpItemsTransition(currentPayload: unknown, nextPayload: unknown) {
  const current = records(currentPayload, "lpItems");
  const next = records(nextPayload, "lpItems");
  const currentById = byId(current);
  const nextById = byId(next);
  if ([...currentById.keys()].some((id) => !nextById.has(id))) {
    forbidden("LP 工作流不能通过通用保存删除。");
  }
  for (const item of next) {
    const existing = currentById.get(requiredText(item.id, "lpItem.id"));
    if (existing && (isTrialLedgerWorkflow(existing) || isTrialLedgerWorkflow(item))) {
      const dedicatedFields = [
        "resultStatus",
        "trialLedgerOverrides",
        "trialPaid",
        "trialLpFinalized",
        "trialLedgerNote",
        "trialLedgerAudit",
      ] as const;
      if (dedicatedFields.some((field) => !same(existing[field], item[field]))) {
        forbidden("试听复盘台账只能由专用字段级原子流程修改。");
      }
    }
    if ((!existing || !same(existing.resultStatus, item.resultStatus)) && item.resultStatus !== undefined) {
      if (typeof item.workflowType !== "string"
        || !(LP_WORKFLOW_TYPES as readonly string[]).includes(item.workflowType)
        || typeof item.resultStatus !== "string"
        || !(LP_RESULT_STATUSES as readonly string[]).includes(item.resultStatus)) {
        invalid("LP 业务结果或工作流类型不正确。");
      }
      try {
        validateLpResultStatus(item.workflowType as LpWorkflowType, item.resultStatus as LpResultStatus);
      } catch {
        invalid("LP 业务结果不适用于当前工作流类型。");
      }
    }
    if (!existing) continue;
    if (!same(existing.trialSchedule, item.trialSchedule) || !same(existing.trialScheduleReview, item.trialScheduleReview)) {
      forbidden("教务宝试听排课关联只能由专用原子同步流程修改。");
    }
    for (const field of ["revisions", "stageAudit", "resultAudit"] as const) {
      assertAppendOnlyHistory(history(existing, field), history(item, field), `LP ${field}`);
    }
    const currentRevision = existing.revisionNumber ?? 0;
    const nextRevision = item.revisionNumber ?? 0;
    if (!Number.isSafeInteger(currentRevision) || !Number.isSafeInteger(nextRevision) || (nextRevision as number) < (currentRevision as number)) {
      forbidden("LP 修订版本号不能回退。");
    }
  }
  for (const item of next) {
    if (!currentById.has(requiredText(item.id, "lpItem.id")) && (item.trialSchedule !== undefined || item.trialScheduleReview !== undefined)) {
      forbidden("新增 LP 不能预写教务宝试听排课关联。");
    }
  }
}

function isPayrollLedger(value: RecordValue) {
  return value.kind === "teacher_hours" || value.kind === "reversal";
}

function payrollRecords(value: unknown): RecordValue[] {
  if (!Array.isArray(value) || !value.every(isRecord)) invalid("payroll 资料格式不正确。");
  const result = value as RecordValue[];
  result.forEach((item) => requiredText(item.id, "payroll.id"));
  return result;
}

function payrollGroups(items: readonly RecordValue[]) {
  const grouped = new Map<string, RecordValue[]>();
  for (const item of items) {
    const id = requiredText(item.id, "payroll.id");
    grouped.set(id, [...(grouped.get(id) ?? []), item]);
  }
  return grouped;
}

function canonicalCounts(items: readonly RecordValue[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = canonical(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function assertPayrollSummary(summary: RecordValue) {
  if (summary.kind !== undefined) invalid("薪资汇总类型不正确。");
  if (summary.studentId !== undefined) invalid("薪资汇总不能伪造学生课时流水引用。");
  requiredText(summary.id, "payroll.id");
  requiredText(summary.teacherId, "payroll.teacherId");
  requiredText(summary.teacherName, "payroll.teacherName");
  requiredText(summary.section, "payroll.section");
  if (typeof summary.month !== "string" || !PAYROLL_MONTH_PATTERN.test(summary.month)) {
    invalid("薪资月份格式不正确。");
  }
  if (!PAYROLL_STATUSES.has(String(summary.status))) invalid("薪资状态不正确。");
  if (summary.bankBsb !== undefined && typeof summary.bankBsb !== "string") invalid("BSB 必须使用文本。");
  const partial = summary.source === "jiaowubao-completed-lessons" && summary.status === "需核对" && summary.currency === undefined;
  if (!partial && (typeof summary.currency !== "string" || !PAYROLL_CURRENCIES.has(summary.currency))) invalid("薪资币种不正确。");

  for (const field of ["lessons", "trialLessons", "amount"] as const) {
    if (typeof summary[field] !== "number" || !Number.isFinite(summary[field])) {
      invalid("薪资课时与金额必须是有限数字。");
    }
  }
  for (const field of ["teacherTotalHours", "teacherTotalAmount", "lineAmount"] as const) {
    if (summary[field] !== undefined
      && (typeof summary[field] !== "number" || !Number.isFinite(summary[field]))) {
      invalid("薪资汇总数值格式不正确。");
    }
  }
  for (const field of ["sourceHours", "sourceLessonCount", "sourceNoShowHours", "hourVariance"] as const) {
    if (summary[field] !== undefined && summary[field] !== null
      && (typeof summary[field] !== "number" || !Number.isFinite(summary[field]))) {
      invalid("薪资来源核对数值格式不正确。");
    }
  }
  for (const field of ["sourceRevision", "sourceProjectionRevision", "sourceTeacherRevision"] as const) {
    if (summary[field] !== undefined
      && (typeof summary[field] !== "string" || !SHA256_PATTERN.test(summary[field] as string))) {
      invalid("薪资来源版本格式不正确。");
    }
  }
  if (summary.sourceTeacherRevision !== undefined && (!summary.sourceRevision || summary.source !== "jiaowubao-completed-lessons")) {
    invalid("教师课时核对必须对应教务宝来源。");
  }
  if ((summary.sourceRevision === undefined) !== (summary.sourceProjectionRevision === undefined)) {
    invalid("薪资来源版本必须成对保存。");
  }
  if (summary.teacherTotalAmount !== undefined
    && Math.round((summary.teacherTotalAmount as number) * 100) !== Math.round((summary.amount as number) * 100)) {
    invalid("老师薪资总额必须与建议金额一致。");
  }
  if (summary.lineAmount !== undefined
    && Math.round((summary.lineAmount as number) * 100) !== Math.round((summary.amount as number) * 100)) {
    invalid("薪资明细金额必须与建议金额一致。");
  }

  if (!Array.isArray(summary.rateRange)
    || !summary.rateRange.every((rate) => typeof rate === "number" && Number.isFinite(rate) && rate >= 0)) {
    invalid("薪资费率范围格式不正确。");
  }
  if (!Array.isArray(summary.lines) || !summary.lines.every(isRecord)) {
    invalid("薪资学生明细格式不正确。");
  }
  if (!Number.isSafeInteger(summary.lineCount) || (summary.lineCount as number) < 0
    || summary.lineCount !== summary.lines.length) {
    invalid("薪资明细数量格式不正确。");
  }

  const lines = summary.lines as RecordValue[];
  const evidenceOnlyLines = lines.filter((line) => line.evidenceOnly === true);
  if (lines.some((line) => line.evidenceOnly !== undefined && typeof line.evidenceOnly !== "boolean")) {
    invalid("薪资学生明细来源证据标记格式不正确。");
  }
  const hasEvidenceOnlyLines = evidenceOnlyLines.length > 0;
  if (summary.annotations !== undefined && (!hasEvidenceOnlyLines || !validSalaryAnnotations(summary.annotations, lines))) {
    invalid("年级和备注须对应该教师本月的学生来源记录。");
  }
  if (summary.zeroHourSourceKeys !== undefined && (!hasEvidenceOnlyLines || !Array.isArray(summary.zeroHourSourceKeys))) {
    invalid("零课时记录须对应教务宝来源。");
  }
  const detailRates = summary.detailRates;
  if (detailRates !== undefined && (!hasEvidenceOnlyLines || !validDetailRates(detailRates, lines))) invalid("明细时薪无效。");
  if (summary.rateRange[0] === 0 && Array.isArray(detailRates) && detailRates.length) invalid("0 元时薪不能与明细时薪同时使用。");
  const adjustment = summary.hourAdjustment;
  if (adjustment !== undefined && (summary.source !== "jiaowubao-completed-lessons" || !hasEvidenceOnlyLines || !validHourAdjustment(adjustment))) {
    invalid("调整须对应教务宝教师课时，填写有效的增减课时和原因。");
  }
  if (hasEvidenceOnlyLines) {
    if (summary.source !== "jiaowubao-completed-lessons" || evidenceOnlyLines.length !== lines.length) {
      invalid("教务宝来源证据明细必须保持完整且不能与薪资分摊明细混用。");
    }
    if (summary.lineAmount !== undefined) {
      invalid("教务宝来源证据明细不能作为薪资分摊金额。");
    }
    if (typeof summary.teacherTotalHours !== "number" || !Number.isFinite(summary.teacherTotalHours)
      || summary.teacherTotalHours < 0
      || Math.round((summary.teacherTotalHours as number) * 10_000) !== Math.round(((summary.lessons as number) + (summary.trialLessons as number)) * 10_000)) {
      invalid("教务宝来源老师总课时格式不正确。");
    }
    if (typeof summary.sourceHours !== "number" || !Number.isFinite(summary.sourceHours)
      || Math.round((summary.sourceHours as number) * 10_000) !== Math.round((summary.teacherTotalHours as number) * 10_000)) {
      invalid("教务宝来源课时必须与老师总课时一致。");
    }
    if (summary.rateRange.length > 1) {
      invalid("教务宝来源薪资只能使用一个默认课时费。");
    }
    const teacherRate = (summary.rateRange[0] as number | undefined) ?? 0;
    const settlement = payrollSettlement(summary.teacherTotalHours, partial ? 0 : teacherRate, adjustment, detailRates);
    if (teacherRate && !validSheetRate(String(teacherRate))) invalid("教务宝时薪须为正数，最多两位小数。");
    if (summary.status !== "需核对") {
      const reason = salaryBlockReason(summary);
      if (reason) invalid(reason);
    }
    if (!settlement || summary.amount !== settlement.amount || summary.teacherTotalAmount !== settlement.amount) {
      invalid("教务宝来源薪资必须按调整后的计薪课时与默认课时费计算。");
    }
  } else if (lines.some((line) => line.evidenceOnly !== undefined)) {
    invalid("普通薪资明细不能包含来源证据标记。");
  }

  let lineTotal = 0;
  for (const line of lines) {
    requiredText(line.studentName, "payroll.line.studentName");
    if (typeof line.hours !== "number" || !Number.isFinite(line.hours)
      || typeof line.rate !== "number" || !Number.isFinite(line.rate) || line.rate < 0
      || typeof line.subtotal !== "number" || !Number.isFinite(line.subtotal)) {
      invalid("薪资学生明细课时、费率或小计格式不正确。");
    }
    if (Math.round(line.hours * line.rate * 100) !== Math.round(line.subtotal * 100)) {
      invalid("薪资学生明细小计与课时费计算不一致。");
    }
    if (line.evidenceOnly === true && (line.rate !== 0 || line.subtotal !== 0)) {
      invalid("教务宝来源证据明细不能写入学生薪资分摊。");
    }
    lineTotal += line.subtotal;
  }
  if (!hasEvidenceOnlyLines && summary.lines.length
    && Math.round(lineTotal * 100) !== Math.round((summary.amount as number) * 100)) {
    invalid("薪资学生明细合计必须与建议金额一致。");
  }
  if ((summary.amount as number) < 0 && !summary.lines.length) {
    invalid("负数薪资必须提供可核对的冲销明细。");
  }
  if (summary.status === "已锁定") {
    requiredText(summary.lockedBy, "payroll.lockedBy");
    if (!isValidDateOrTimestamp(summary.lockedAt)) invalid("薪资锁定时间格式不正确。");
  }
}

function assertRefreshedPayrollAdjustment(current: RecordValue, next: RecordValue) {
  if (!next.sourceRevision) invalid("教务宝薪资不能移除来源版本。");
  if (!validHourAdjustment(current.hourAdjustment)) return;
  const review = payrollAdjustmentReview(current.hourAdjustment, next.hourAdjustment, next);
  if (!same(next.hourAdjustmentReview, review)) {
    invalid("教务宝来源已更新。请确认保留、修改或取消原计薪课时调整。");
  }
}

function payrollSourceChanged(current: RecordValue, next: RecordValue) {
  if (current.sourceRevision !== next.sourceRevision) return true;
  if (sameTeacherEvidence(current, next)) return false;
  return current.sourceProjectionRevision !== next.sourceProjectionRevision
    || (current.sourceTeacherRevision !== undefined && current.sourceTeacherRevision !== next.sourceTeacherRevision);
}

function assertPayrollEvidenceTransition(current: RecordValue | undefined, next: RecordValue) {
  if (current?.source !== "jiaowubao-completed-lessons") return;
  if (current.source !== next.source || current.month !== next.month) {
    invalid("教务宝薪资不能更换来源或更改月份。");
  }
  // A new snapshot or mapping is re-projected by assertJiaowubaoPayrollAuthority before persistence.
  if (payrollSourceChanged(current, next)) {
    assertRefreshedPayrollAdjustment(current, next);
    return;
  }
  const evidence = ["sourceHours", "sourceLessonCount", "teacherTotalHours", "lessons", "trialLessons", "lines"];
  if (evidence.some((key) => !same(current[key], next[key]))) {
    invalid("同一版本的教务宝原始课时和学生明细不能修改。请在计薪课时中填写增减值。");
  }
}

function repinnedApproval(current: RecordValue, next: RecordValue): RecordValue {
  if (!sameTeacherEvidence(current, next)) return current;
  const sourceProjectionRevision = next.sourceProjectionRevision;
  const branchReview = currentBranchReview(current.branchReview, current)
    ? { ...current.branchReview, sourceProjectionRevision } : current.branchReview;
  return { ...current, sourceProjectionRevision, ...(branchReview !== undefined && { branchReview }) };
}

// Approval is a separate action. Locking may only add the reviewer, time and display note.
function approvalSource(current: RecordValue, next: RecordValue) {
  // A legacy row can acquire its first server-verified proof only on the exact old pair.
  return current.source === "jiaowubao-completed-lessons" && current.sourceTeacherRevision === undefined && next.sourceTeacherRevision !== undefined
    && current.sourceRevision === next.sourceRevision && current.sourceProjectionRevision === next.sourceProjectionRevision
    ? { ...current, sourceTeacherRevision: next.sourceTeacherRevision } : repinnedApproval(current, next);
}

function hasPayrollTerms(next: RecordValue) {
  return Array.isArray(next.lines) && !!next.lines.length && Array.isArray(next.rateRange)
    && (Number(next.rateRange[0]) > 0 || confirmedZeroRate(next));
}

// Teacher evidence rows are priced by salaryBlockReason. Every other row must price its own hours.
function hasUnpricedHours(next: RecordValue) {
  const lines = next.lines as RecordValue[];
  if (lines.some((line) => line.evidenceOnly === true)) return false;
  const [defaultRate] = next.rateRange as unknown[];
  const taught = lines.filter((line) => line.hours !== 0);
  const hours = Number(next.lessons) + Number(next.trialLessons);
  const total = Number(next.teacherTotalHours ?? hours);
  // Lesson hours can be gross of a reversal, so compare them with the lines in the same direction only.
  const gross = taught.filter((line) => Math.sign(Number(line.hours)) === Math.sign(hours));
  if (taught.length) return taught.some((line) => !(Number(line.rate) > 0)) || !linesCoverHours(gross, hours) || !linesMatchPayable(taught, total, next.source);
  return (hours !== 0 || total !== 0) && !(Number(defaultRate) > 0);
}

function mixesZeroRate(next: RecordValue) {
  const paid = (rate: unknown) => Number(rate) > 0;
  return next.amount !== 0 || (next.rateRange as unknown[]).some(paid) || (next.lines as RecordValue[]).some((line) => paid(line.rate));
}

function assertPayrollRate(next: RecordValue, teacherName: unknown) {
  const approving = next.status !== "需核对";
  if ((next.rateRange as unknown[])[0] === 0) {
    if (mixesZeroRate(next)) invalid("0 元时薪不能与明细时薪或金额同时使用。");
    const confirming = approving || next.source === "jiaowubao-completed-lessons";
    if (confirming && !isTestAccountName(teacherName)) invalid("只有测试账号可以确认 0 元时薪，请填写正数时薪。");
    return;
  }
  if (approving && hasUnpricedHours(next)) invalid("请先确认全部课时的时薪。只有测试账号可以确认 0 元。");
}

function assertPayrollLockTransition(current: RecordValue | undefined, next: RecordValue) {
  if (next.status !== "已锁定") return;
  if (!current || current.status === "已锁定") invalid("请先保存修改并重新核对，再锁定薪资。");
  const withoutApproval = (row: RecordValue) => ({
    ...row, status: undefined, lockedBy: undefined, lockedAt: undefined, note: undefined,
  });
  const original = approvalSource(current, next);
  if (!same(withoutApproval(original), withoutApproval(next))) invalid("不能在锁定时同时修改薪资资料。");
  if (next.source === "jiaowubao-completed-lessons" && !hasPayrollTerms(next)) invalid("请先确认课时费。");
}

function assertPayrollTransition(currentPayload: unknown, nextPayload: unknown, rows: readonly OpsStateRow[], context: OpsAccessContext) {
  const current = payrollRecords(currentPayload);
  const next = payrollRecords(nextPayload);
  const currentLedger = current.filter(isPayrollLedger);
  const nextLedger = next.filter(isPayrollLedger);
  const currentLedgerCounts = canonicalCounts(currentLedger);
  const nextLedgerCounts = canonicalCounts(nextLedger);
  if (currentLedger.length !== nextLedger.length
    || currentLedgerCounts.size !== nextLedgerCounts.size
    || [...currentLedgerCounts].some(([entry, count]) => nextLedgerCounts.get(entry) !== count)) {
    forbidden("老师课时流水只能由专用课次结算流程更新。");
  }

  const currentSummaries = payrollGroups(current.filter((item) => !isPayrollLedger(item)));
  const nextSummaries = payrollGroups(next.filter((item) => !isPayrollLedger(item)));
  for (const [id, currentGroup] of currentSummaries) {
    const nextGroup = nextSummaries.get(id) ?? [];
    if (nextGroup.length < currentGroup.length) {
      forbidden("薪资汇总记录不能通过通用保存删除。");
    }
    if (nextGroup.length > currentGroup.length) {
      forbidden("已有薪资 ID 不能新增重复记录。");
    }
  }
  for (const [id, nextGroup] of nextSummaries) {
    if (!currentSummaries.has(id) && nextGroup.length !== 1) {
      forbidden("新增薪资记录不能使用重复 ID。");
    }
  }
  const teacherNames = new Map(rowsFor(rows, "teachers")
    .map((teacher) => [requiredText(teacher.id, "teacher.id"), teacher.name]));
  const nextSummaryList = [...nextSummaries.values()].flat();
  for (const [id, nextGroup] of nextSummaries) {
    const currentGroup = currentSummaries.get(id) ?? [];
    for (const [index, summary] of nextGroup.entries()) {
      const existing = currentGroup[index];
      if (existing && same(existing, summary)) continue;
      assertPayrollSummary(summary);
      if (summary.branchReview !== undefined) {
        if (summary.source !== "jiaowubao-completed-lessons" || !currentBranchReview(summary.branchReview, summary)) {
          invalid("分校核实记录与本月薪资来源不一致。");
        }
        if (!context.fullAdmin || (!same(existing && repinnedApproval(existing, summary).branchReview, summary.branchReview) && summary.branchReview.reviewedBy !== context.actor)) {
          forbidden("分校必须由当前管理员核实。");
        }
      }
      assertPayrollEvidenceTransition(existing, summary);
      assertPayrollLockTransition(existing, summary);
      const nextTeacherId = requiredText(summary.teacherId, "payroll.teacherId");
      if (existing) {
        if (requiredText(existing.teacherId, "payroll.teacherId") !== nextTeacherId) {
          forbidden("已有薪资记录不能更换老师。");
        }
      } else if (!teacherNames.has(nextTeacherId)) {
        forbidden("新增薪资记录必须选择现有老师。");
      }
      assertPayrollRate(summary, teacherNames.get(nextTeacherId));

      const pairChanged = !existing
        || existing.teacherId !== summary.teacherId
        || existing.month !== summary.month;
      if (pairChanged && nextSummaryList.some((candidate) => candidate !== summary
        && candidate.teacherId === summary.teacherId
        && candidate.month === summary.month)) {
        forbidden("同一老师同一月份只能有一条薪资记录。");
      }
    }
  }
}

/**
 * Enforces cross-entity business invariants after role/scope merging and before
 * the generic JSON entity write. Dedicated atomic APIs call the store directly
 * and therefore remain the only writers for settlement/capacity/confirmation.
 */
export function assertOpsStateTransition(input: {
  entity: string;
  currentPayload: unknown;
  nextPayload: unknown;
  rows: readonly OpsStateRow[];
  context: OpsAccessContext;
  /** One captured clock value for deterministic future-reservation checks. */
  now?: Date;
}) {
  assertArchivedStudentReferencesReadOnly(input);
  switch (input.entity) {
    case "bookings":
      assertBookingsTransition(input);
      return;
    case "operations":
      assertOperationsTransition(input.currentPayload, input.nextPayload, input.rows);
      return;
    case "tasks":
      assertTasksTransition(input.currentPayload, input.nextPayload);
      return;
    case "teachers":
      assertTeachersTransition(input.currentPayload, input.nextPayload);
      return;
    case "students":
      assertStudentsTransition(input.currentPayload, input.nextPayload);
      return;
    case "lpItems":
      assertLpItemsTransition(input.currentPayload, input.nextPayload);
      return;
    case "payroll":
      assertPayrollTransition(input.currentPayload, input.nextPayload, input.rows, input.context);
      return;
    case "files":
      assertStudentFilesTransition(input.currentPayload, input.nextPayload);
      return;
    default:
      return;
  }
}
