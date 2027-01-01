import type { XlsxRow } from "./xlsx-reader";
import type { SalaryAnnotation } from "./payroll-export";
import { accountNumber, clean, continuation, header, learnerKey, numberText, pendingTeacher, rateValue, sections, teacherKey, value } from "./payroll-reference";
import { completeBank, validSheetRate, type SheetDraft } from "./payroll-sheet-editor";

type Currency = Exclude<SheetDraft["currency"], "">;
type Line = { rate?: number; grade?: string };
type Terms = Partial<Pick<SheetDraft, "tier" | "bankAccount" | "bankBsb" | "bankName" | "paymentNote">>;
type MonthTeacher = { currency: Currency; terms: Terms; lines: Map<string, Line | null> };
export type MonthSheet = Map<string, MonthTeacher | null>;
type Detail = { name: string; sourceKey?: string; hours: number | null; excluded: boolean; binding: SalaryAnnotation["binding"] };
type Group = { id: string; name: string; teacherId?: string; draft: SheetDraft | null; detail: Detail[]; row?: { hourAdjustment?: unknown } };

const lineKey = (name: string, hours: number) => `${learnerKey(name)}|${Math.round(hours * 10000)}`;

function payment(row: XlsxRow, currency: Currency): Terms {
  const left = clean(value(row, 11), 100), right = clean(value(row, 12), 100);
  if (currency === "CNY") return { bankAccount: accountNumber(left), bankName: right };
  const bankAccount = accountNumber(right);
  if (currency === "NZD") return { bankAccount, bankName: left };
  return completeBank({ currency, bankAccount, bankBsb: left }) ? { bankAccount, bankBsb: left } : {};
}
function gradeOf(row: XlsxRow) {
  const cell = value(row, 9);
  // Later lines only say where the grade came from.
  const grade = typeof cell === "string" || typeof cell === "number" ? clean(String(cell).split("\n")[0], 48) : undefined;
  return grade && !/不分年级|^同\s*\d+\s*月|待核|测试账号/u.test(grade) ? grade : undefined;
}
function addLine(row: XlsxRow, teacher: MonthTeacher) {
  const name = clean(value(row, 3), 200), hours = value(row, 4);
  if (!name || typeof hours !== "number") return;
  const id = lineKey(name, hours);
  teacher.lines.set(id, teacher.lines.has(id) ? null : { rate: rateValue(row) ?? undefined, grade: gradeOf(row) });
}
function startTeacher(row: XlsxRow, currency: Currency | undefined, sheet: MonthSheet) {
  const name = clean(value(row, 2), 100);
  if (!name) return null;
  const id = teacherKey(name);
  const teacher = !currency || sheet.has(id) || pendingTeacher(row) ? null : { currency, lines: new Map(),
    terms: { ...payment(row, currency), tier: clean(value(row, 10), 80), paymentNote: clean(value(row, 13), 250) } };
  sheet.set(id, teacher);
  return teacher;
}

/** A named row without a proper number could belong to anyone, so that name is never imported. */
function blockTeacher(row: XlsxRow, sheet: MonthSheet) {
  const name = clean(value(row, 2), 100);
  if (name) sheet.set(teacherKey(name), null);
}
const bankHeaders = { CNY: ["银行卡号|开户行"], AUD: ["BSB|ACC"], NZD: ["|账户信息", "银行名称|账户信息"] };
const headerLabels: [number, RegExp][] = [[4, /^课时（小时/u], [6, /^合计/u], [7, /^老师总课时/u], [8, /^老师总薪资/u],
  [9, /^老师薪资备注$/u], [10, /^(?:薪资分层|教师类别)?$/u], [13, /^(?:备注.*)?$/u]];
function headerText(row: XlsxRow, column: number) {
  return String(value(row, column) ?? "").replace(/\s/gu, "");
}
function checkHeader(row: XlsxRow | undefined, currency: Currency) {
  const known = row && header(row) && headerLabels.every(([column, label]) => label.test(headerText(row, column)))
    && bankHeaders[currency].includes(`${headerText(row, 11)}|${headerText(row, 12)}`);
  if (!known) throw new Error("教师薪资表分区或表头不符。");
}
function nextSection(label: string, row: XlsxRow, next: XlsxRow | undefined, current: Currency | undefined, sheet: MonthSheet) {
  if (label === "序号") {
    if (current) checkHeader(row, current);
    return current;
  }
  blockTeacher(row, sheet);
  if (numberText(label)) return current;
  const currency = sections.get(label);
  if (currency) checkHeader(next, currency);
  return currency;
}
function nextTeacher(row: XlsxRow, currency: Currency | undefined, sheet: MonthSheet) {
  const number = value(row, 1);
  if (typeof number === "number" && Number.isInteger(number) && number > 0) return startTeacher(row, currency, sheet);
  blockTeacher(row, sheet);
  return null;
}

/** Read a finished salary sheet for the month on screen. The caller has already checked its title. */
export function monthSheet(rows: readonly XlsxRow[]): MonthSheet {
  const sheet: MonthSheet = new Map();
  let currency: Currency | undefined;
  let teacher: MonthTeacher | null = null;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i], label = value(row, 1);
    if (typeof label === "string") {
      if (/员工薪资|总计/u.test(label)) break;
      teacher = null;
      currency = nextSection(label, row, rows[i + 1], currency, sheet);
      continue;
    }
    if (typeof label === "number" || !continuation(row)) teacher = nextTeacher(row, currency, sheet);
    if (teacher) addLine(row, teacher);
  }
  if (![...sheet.values()].some(Boolean)) throw new Error("薪资表中没有可带入的教师分区。");
  return sheet;
}

type Match = { item: Detail & { sourceKey: string; hours: number }; line?: Line | null };
function matchLines(group: Group, teacher: MonthTeacher): Match[] {
  const items = group.detail.filter((item): item is Match["item"] => !item.excluded && !!item.sourceKey && !!item.hours);
  const ids = items.map((item) => lineKey(item.name, item.hours));
  return items.map((item, i) => ({ item, line: ids.indexOf(ids[i]) === ids.lastIndexOf(ids[i]) ? teacher.lines.get(ids[i]) : undefined }));
}
function commonRate(rates: number[]) {
  const count = (rate: number) => rates.filter((other) => other === rate).length;
  return rates.reduce((best, rate) => count(rate) > count(best) ? rate : best);
}
type Lesson = Pick<Detail, "sourceKey" | "hours" | "excluded">;
function pricedLessons(lessons: readonly Lesson[], rateOf: (sourceKey: string) => number | undefined) {
  return lessons.flatMap(({ sourceKey, hours }) => {
    const rate = sourceKey && hours && hours > 0 ? rateOf(sourceKey) : undefined;
    return sourceKey && hours && rate ? [{ sourceKey, hours, rate }] : [];
  });
}
/** Price lessons that have no saved rate. The total needs a default, which also prices every other lesson, so all must be priced. */
export function blankRates(items: readonly Lesson[], saved: SheetDraft["detailRates"], adjusted: boolean,
  rateOf: (sourceKey: string) => number | undefined): Partial<SheetDraft> {
  const kept = new Map(saved.map(({ sourceKey, rate }) => [sourceKey, validSheetRate(rate) ? Number(rate) : undefined]));
  const lessons = items.filter((item) => !item.excluded && item.hours !== 0);
  const priced = pricedLessons(lessons, (key) => kept.has(key) ? kept.get(key) : rateOf(key));
  const base = priced.length > 0 && priced.length === lessons.length ? commonRate(priced.map((entry) => entry.rate)) : undefined;
  const added = priced.filter((entry) => !kept.has(entry.sourceKey) && entry.rate !== base).map((entry) => ({ ...entry, rate: String(entry.rate) }));
  // Detail rates cannot be saved beside an hour adjustment.
  if (adjusted && saved.length + added.length > 0) return {};
  return { ...(base !== undefined && { rate: String(base) }), ...(added.length > 0 && { detailRates: [...saved, ...added] }) };
}
function isFreeTest(draft: SheetDraft, matches: Match[]) {
  return draft.testAccount && !draft.detailRates.length && matches.every(({ line }) => line?.rate === 0);
}
function rateFields(group: Group, draft: SheetDraft, matches: Match[]): Partial<SheetDraft> {
  if (draft.rate || !matches.length) return {};
  if (isFreeTest(draft, matches)) return { rate: "0" };
  const rates = new Map(matches.map(({ item, line }) => [item.sourceKey, line?.rate]));
  return blankRates(group.detail, draft.detailRates, Boolean(group.row?.hourAdjustment), (key) => rates.get(key));
}
function gradeFields(draft: SheetDraft, matches: Match[]): Partial<SheetDraft> {
  const annotations = [...draft.annotations];
  let changed = false;
  for (const { item: { sourceKey, binding }, line } of matches) {
    const i = annotations.findIndex((entry) => entry.sourceKey === sourceKey);
    if (!line?.grade || annotations[i]?.grade) continue;
    if (i < 0) annotations.push({ sourceKey, binding, grade: line.grade, note: "" });
    else annotations[i] = { ...annotations[i], grade: line.grade };
    changed = true;
  }
  return changed ? { annotations } : {};
}
function termFields(draft: SheetDraft, { currency, terms }: MonthTeacher) {
  const { tier, paymentNote, ...bank } = terms;
  const empty = !draft.bankAccount && !draft.bankBsb && !draft.bankName;
  const wanted = { currency, tier, paymentNote, ...(empty && bank) };
  return Object.fromEntries(Object.entries(wanted).filter(([field, text]) => text && !draft[field as keyof SheetDraft])) as Partial<SheetDraft>;
}
function monthFields(group: Group, draft: SheetDraft, teacher: MonthTeacher) {
  const savedBank = draft.bankAccount || draft.bankBsb || draft.bankName;
  if (draft.currency ? draft.currency !== teacher.currency : savedBank) return {};
  const matches = matchLines(group, teacher);
  return { ...termFields(draft, teacher), ...rateFields(group, draft, matches), ...gradeFields(draft, matches) };
}

/** Fill blanks only, as unsaved drafts. Names must be unique on both sides; student and hours must both agree. */
export function monthDrafts(groups: readonly Group[], sheet: MonthSheet) {
  const names = groups.map((group) => teacherKey(group.name));
  const drafts = new Map<string, SheetDraft>();
  groups.forEach((group, i) => {
    const teacher = names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? sheet.get(names[i]) : undefined;
    if (!teacher || !group.draft || !group.teacherId) return;
    const fields = monthFields(group, group.draft, teacher);
    if (Object.keys(fields).length) drafts.set(group.id, { ...group.draft, ...fields });
  });
  return drafts;
}
