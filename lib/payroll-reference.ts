import type { XlsxRow } from "./xlsx-reader";
import { lessonLearner } from "./payroll-complete-hours";
import { completeBank, validSheetRate } from "./payroll-sheet-editor";
import type { SalaryPreview } from "./payroll-export";

type Region = NonNullable<SalaryPreview["currency"]>;
type Learner = { name: string; sourceKey?: string; studentId?: string | null; identity?: string;
  trial: boolean; excluded: boolean; ambiguous: boolean };
type Target = { id: string; name: string; testAccount?: boolean; teacherId?: string; detail: Learner[] };
type History = { teacherName?: string; source?: string; bankBsb?: string; bankName?: string; bankAccount?: string;
  teacherId: string; month?: string; currency?: Region; status: string; lockedBy?: string;
  detailRates?: readonly unknown[]; lockedAt?: string; section?: string; rateRange?: number[]; lines?: { studentId?: string | null; isTrial?: boolean }[] };
export type MasterStudent = { id: string; name: string; importSource?: string; importArchived?: boolean; jwbMatchStatus?: string };
type Prior = { currency: Region; tier?: string; pairs: Map<string, number | null> };
export type SalaryBasis = Map<string, Prior | null>;
export type Suggestions = { bank?: ReturnType<typeof priorPayment>; currency?: Region; tier?: string; rate?: number; rates: Map<string, number>; grades: Map<string, string> };

const key = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
/** Payment labels after a name do not make a different teacher. */
export const teacherKey = (name: string) => key(name.replace(/（(?:对公|支付宝)）\s*$/u, ""));
export const learnerKey = (name: string) => key(name.replace(/（关联待核对）$/u, ""));
type LessonIdentity = { displayStudentName: string | null; memberName: string | null; memberId: string; studentMatch: string; isTrial: boolean; courseTitle?: string | null };
function clearName(value: string | null | undefined): value is string {
  return Boolean(value) && !/试听|共享|、/u.test(value!);
}
type GradePupil = { name: string; original: string; member: string; shared?: boolean };
function gradePupil(lesson: LessonIdentity, learner: ReturnType<typeof lessonLearner>): GradePupil | undefined {
  const { displayStudentName: name, memberName: original, memberId: member } = lesson;
  if (!clearName(name) || !original || !member || lesson.studentMatch === "ambiguous") return;
  // A shared trial account carries many children, so its number proves nothing.
  if (learner.shared) return { name: learner.name, original: name, member: "trial", shared: true };
  if (lesson.studentMatch === "trial_course_title" || !clearName(original)) return;
  return { name: learner.trial ? learner.name : name, original, member };
}
export function gradeQueries(lessons: readonly LessonIdentity[]) {
  const pupils = new Map<string, GradePupil>();
  const unclear = new Set<string>();
  for (const lesson of lessons) {
    const learner = lessonLearner(lesson);
    const pupil = gradePupil(lesson, learner);
    if (pupil) pupils.set(JSON.stringify([pupil.name, pupil.original, pupil.member, pupil.shared]), pupil);
    // Trial rows are looked up by label, so one unclear lesson makes that label unusable.
    else if (learner.trial) unclear.add(key(learner.name));
  }
  return [...pupils.values()].filter((pupil) => !unclear.has(key(pupil.name)));
}
export function gradeResponse(month: string, pupils: ReturnType<typeof gradeQueries>, data: { month?: string; grades?: unknown }) {
  const values = data?.grades;
  if (data?.month !== month || !Array.isArray(values) || values.length !== pupils.length) throw new Error("invalid_grade_response");
  const result = new Map<string, string>();
  const blocked = new Set<string>();
  pupils.forEach((pupil, index) => {
    const name = key(pupil.name), grade = clean(values[index], 48);
    if (!grade || (result.has(name) && result.get(name) !== grade)) blocked.add(name);
    else result.set(name, grade);
  });
  for (const name of blocked) result.delete(name);
  return result;
}

// Manual review text stays outside grades, salary suggestions and saved annotations.
export function gradeReviewLabels(pupils: ReturnType<typeof gradeQueries>, reviews: unknown) {
  const labels = new Map<string, string>();
  if (!Array.isArray(reviews) || reviews.length !== pupils.length) return labels;
  const seen = new Set<string>();
  pupils.forEach((pupil, i) => {
    const name = key(pupil.name);
    if (seen.has(name)) { labels.delete(name); return; }
    seen.add(name);
    const entries = reviews[i];
    if (!Array.isArray(entries) || !entries.length || entries.length > 3) return;
    const lines = entries.map((entry) => {
      if (!Number.isSafeInteger(entry?.row) || entry.row < 2 || entry.row > 20_000
        || !["中", "低"].includes(entry.confidence) || typeof entry.reason !== "string"
        || !/^[\p{Script=Han}，]{1,20}$/u.test(entry.reason)) return "";
      return `第${entry.row}行 · ${entry.reason}（把握${entry.confidence}）`;
    });
    if (lines.every(Boolean)) labels.set(name, lines.join("；"));
  });
  return labels;
}

export function gradeReviewFor(name: string, reviews?: ReadonlyMap<string, string>) {
  return reviews?.get(learnerKey(name));
}

export function previous(month: string) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}
export function clean(value: unknown, max: number) {
  if (typeof value !== "string") return;
  const text = value.trim();
  if (text && text.length <= max && !/^(?:[=+@-]|未知|待核|待确认|缺少数据|未填|unknown|n\/?a$|教务宝已消课|教师薪资)/iu.test(text)) return text;
}
export function value(row: XlsxRow, column: number) {
  const cell = row.cells.find((c) => c.column === column);
  return cell?.formula === undefined && (cell?.type === "string" || cell?.type === "number") ? cell.value : null;
}
export function header(row: XlsxRow) {
  return value(row, 1) === "序号" && ["教师姓名", "Teacher Name"].includes(String(value(row, 2)))
    && value(row, 3) === "学生姓名" && value(row, 5) === "课时费单价（小时）";
}
export const sections = new Map<string, Region>([["国内教师薪资", "CNY"], ["澳洲教师薪资", "AUD"], ["新西兰教师薪资", "NZD"]]);

/** The first cell names the month. Mid-month drafts carry a longer title and never match. */
export function titledFor(month: string, row?: XlsxRow) {
  const [y, m] = month.split("-");
  const title = row && value(row, 1);
  return title === `${y}年${Number(m)}月薪资统计表` || title === `${y}年${m}月薪资统计表`;
}
function validatePeriod(month: string, row?: XlsxRow) {
  if (!titledFor(previous(month), row)) throw new Error("请选择上月完整的教师薪资表。");
}
export function pendingTeacher(row: XlsxRow) {
  return value(row, 8) === "待锁定" || /上月参考|地区或来源待核对|待核对，未计入工资/u.test(String(value(row, 13)));
}
/** A named row that cannot be read may still be a second record, so that name gets no reference. */
function blockName(row: XlsxRow, history: SalaryBasis) {
  const name = clean(value(row, 2), 100);
  if (name) history.set(teacherKey(name), null);
  return null;
}
function teacherStart(row: XlsxRow, region: Region | undefined, history: SalaryBasis) {
  const name = clean(value(row, 2), 100);
  if (!name || !clean(value(row, 3), 200) || typeof value(row, 4) !== "number") return blockName(row, history);
  const id = teacherKey(name);
  const teacher = !region || history.has(id) || pendingTeacher(row) ? null : { currency: region, tier: clean(value(row, 10), 80), pairs: new Map() };
  history.set(id, teacher);
  return teacher;
}
export function rateValue(row: XlsxRow) {
  const rate = value(row, 5), hours = value(row, 4);
  if (typeof rate !== "number" || (rate !== 0 && !validSheetRate(String(rate))) || typeof hours !== "number" || hours <= 0) return null;
  if (value(row, 6) === "待锁定" || /待核|上月参考/u.test(String(value(row, 13)))) return null;
  return rate;
}
function addPair(row: XlsxRow, teacher: Prior | null) {
  const student = clean(value(row, 3), 200);
  if (!teacher || !student) return null;
  if (student === "计薪课时调整") return teacher;
  const id = learnerKey(student);
  teacher.pairs.set(id, teacher.pairs.has(id) ? null : rateValue(row));
  return teacher;
}
export function continuation(row: XlsxRow) {
  return row.cells.every((c) => c.column > 2 || (c.formula === undefined && c.value == null));
}
/** A number typed as text is still a teacher row, not a section title. */
export const numberText = (label: string) => /^\s*-?\d+(?:\.\d+)?\s*$/u.test(label);
/** A repeated header or a text number continues the section. Later names under any other label only count as conflicts. */
function afterLabel(label: string, row: XlsxRow, current: Region | undefined, history: SalaryBasis) {
  if (header(row)) return current;
  blockName(row, history);
  return numberText(label) ? current : undefined;
}
function readRegion(rows: readonly XlsxRow[], start: number, region: Region | undefined, history: SalaryBasis) {
  let teacher: Prior | null = null;
  let index = start, current = region;
  for (; index < rows.length; index++) {
    const row = rows[index], label = value(row, 1);
    if (typeof label === "string") {
      if (sections.has(label) || /员工薪资|本月总计/u.test(label)) break;
      teacher = null;
      current = afterLabel(label, row, current, history);
      continue;
    }
    if (typeof label === "number") teacher = teacherStart(row, current, history);
    else if (!continuation(row)) teacher = blockName(row, history);
    teacher = addPair(row, teacher);
  }
  return index;
}

function openSection(region: Region, next: XlsxRow | undefined, seen: Set<Region>) {
  if (seen.has(region) || !next || !header(next)) throw new Error("教师薪资表分区或表头不符。");
  seen.add(region);
}

// Read only teacher sections. Never propagate old draft terms, employee rows, bank details or cached formula results.
export function referenceRows(month: string, rows: readonly XlsxRow[]): SalaryBasis {
  validatePeriod(month, rows[0]);
  const history: SalaryBasis = new Map();
  const seen = new Set<Region>();
  for (let i = 1; i < rows.length; i++) {
    const label = String(value(rows[i], 1));
    if (/员工薪资|本月总计/u.test(label)) break;
    const region = sections.get(label);
    if (region) openSection(region, rows[i + 1], seen);
    // Names outside a teacher section are read too, but only as conflicts.
    i = readRegion(rows, region ? i + 2 : i, region, history) - 1;
  }
  if (!seen.size || !history.size) throw new Error("上月表中没有可参考的教师分区。");
  return history;
}

function uniqueBy<T>(items: readonly T[], getKey: (item: T) => string) {
  const map = new Map<string, T | null>();
  for (const item of items) {
    const id = getKey(item);
    map.set(id, map.has(id) ? null : item);
  }
  return map;
}
function priorLocked(saved?: History | null) {
  return saved?.status === "已锁定" && saved.lockedBy && saved.lockedAt && saved.currency ? saved : undefined;
}
export function accountNumber(text?: string) {
  // A BSB typed in the account column must stay missing.
  return text && /^\d(?:[ -]?\d){4,}$/u.test(text) && /[1-9]/u.test(text) && !/^\d{3}[ -]\d{3}$/u.test(text) ? text : undefined;
}
function priorPayment(row: History | undefined, name: string) {
  if (row?.source !== "jiaowubao-completed-lessons" || !row.teacherName || key(row.teacherName) !== key(name)
    || !completeBank(row)) return;
  const bankAccount = accountNumber(row.bankAccount?.trim());
  if (!bankAccount) return;
  return row.currency === "AUD" ? { bankAccount, bankBsb: row.bankBsb } : { bankAccount, bankName: row.bankName };
}
function conflicting(locked?: History, file?: Prior) {
  return Boolean(locked && file && locked.currency !== file.currency);
}
function teacherTerms(saved: History | null | undefined, file: Prior | null | undefined) {
  const locked = priorLocked(saved);
  if (saved === null || file === null || conflicting(locked, file)) return {};
  return { currency: locked ? locked.currency : file?.currency, tier: previousTier(locked, file), locked, file };
}
function previousTier(locked?: History, file?: Prior) {
  return clean(locked?.section, 80) ?? file?.tier;
}
function comparableRate(locked: History, amount?: number) {
  const rates = locked.detailRates?.length ? undefined : locked.rateRange;
  if (rates?.length !== 1 || !(rates[0] === 0 || validSheetRate(String(rates[0])))
    || (amount !== undefined && amount !== rates[0])) return;
  return rates;
}

function rateFor(row: Learner, terms: ReturnType<typeof teacherTerms>) {
  const { file, locked } = terms;
  const amount = file?.pairs.get(learnerKey(row.name));
  if (amount === null) return;
  if (!locked) return amount;
  const rates = comparableRate(locked, amount);
  if (!rates) return;
  if (previousLearner(locked, row)) return rates[0];
  return amount;
}
function previousLearner(locked: History, row: Learner) {
  return locked.lines?.some((l) => Boolean(row.studentId) && l.studentId === row.studentId && l.isTrial === false);
}
function ambiguousNames(groups: Target[], students: MasterStudent[]) {
  const names = new Map<string, string>();
  const blocked = new Set<string>();
  const remember = (name: string, id: string) => {
    if (names.has(name) && names.get(name) !== id) blocked.add(name);
    names.set(name, id);
  };
  for (const s of students) {
    if (!s.importArchived) remember(key(s.name), s.id);
    if (s.jwbMatchStatus === "ambiguous") blocked.add(key(s.name));
  }
  for (const group of groups) {
    for (const row of group.detail) {
      const id = row.studentId || row.identity;
      if (id) remember(learnerKey(row.name), id);
    }
  }
  return blocked;
}
function candidate(row: Learner, children: Map<string, Learner | null>, blocked: ReadonlySet<string>) {
  const name = learnerKey(row.name);
  return !row.trial && !row.ambiguous && !blocked.has(name) && children.get(name) === row
    && !/、|试听|待核对姓名|未分配|共享/u.test(name);
}
/** A trial may show its grade for reference; prices still need a confirmed learner. */
function gradeCandidate(row: Learner, children: Map<string, Learner | null>, blocked: ReadonlySet<string>) {
  if (row.trial) return /\(试听\)$/u.test(learnerKey(row.name)) && !/、/u.test(row.name);
  return candidate(row, children, blocked);
}
function uniformRate(rates: Map<string, number>, count: number, file?: Prior) {
  if (rates.size !== count || new Set(rates.values()).size !== 1) return;
  const [rate] = rates.values();
  if (file && [...file.pairs.values()].some((value) => value !== rate)) return;
  return rate;
}
function rosterGrades(active: Learner[], children: Map<string, Learner | null>, roster: ReadonlyMap<string, string> | undefined, blocked: ReadonlySet<string>) {
  const grades = new Map<string, string>();
  for (const item of active) {
    const grade = clean(roster?.get(learnerKey(item.name)), 48);
    if (item.sourceKey && grade && gradeCandidate(item, children, blocked)) grades.set(item.sourceKey, grade);
  }
  return grades;
}
function suggest(group: Target, terms: ReturnType<typeof teacherTerms>, roster: ReadonlyMap<string, string> | undefined, blocked: ReadonlySet<string>) {
  const { currency, tier } = terms;
  const rates = new Map<string, number>();
  const active = group.detail.filter((item) => !item.excluded);
  const children = uniqueBy(group.detail, (d) => learnerKey(d.name));
  const grades = rosterGrades(active, children, roster, blocked);
  for (const item of active) {
    if (!item.sourceKey || !candidate(item, children, blocked)) continue;
    const rate = rateFor(item, terms);
    if (currency && (rate || (rate === 0 && group.testAccount))) rates.set(item.sourceKey, rate);
  }
  const rate = uniformRate(rates, active.length, terms.file);
  return { currency, tier, grades, rates, rate, bank: priorPayment(terms.locked, group.name) };
}

/** A zero rate only applies to the whole month, so it cannot sit beside detail rates. */
export function withoutZeroRates(basis: Suggestions): Suggestions {
  return { ...basis, rate: basis.rate || undefined, rates: new Map([...basis.rates].filter(([, rate]) => rate > 0)) };
}

/** Never mark a suggestion as reviewed, transfer a grade across months, or extrapolate a rate to new learners. */
export function sheetReferences(month: string, groups: Target[], history: History[], students: MasterStudent[], file?: SalaryBasis,
  roster?: ReadonlyMap<string, string>) {
  const prior = previous(month);
  const previousRows = uniqueBy(history.filter((r) => r.month === prior), (r) => r.teacherId);
  const names = uniqueBy(groups, (group) => teacherKey(group.name));
  const blocked = ambiguousNames(groups, students);
  const result = new Map<string, Suggestions>();
  for (const group of groups) {
    if (!group.teacherId || group.id !== `internal:${group.teacherId}`) continue;
    const name = teacherKey(group.name);
    const terms = teacherTerms(previousRows.get(group.teacherId), names.get(name) ? file?.get(name) : undefined);
    const hints = suggest(group, terms, roster, blocked);
    if (group.detail.some((item) => !item.excluded) && (hints.currency || hints.grades.size)) result.set(group.id, hints);
  }
  return result;
}
