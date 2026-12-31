import { pinPayrollWrite } from "./jiaowubao-completed-lesson-payroll-evidence";
import { currentBranchReview, type PayrollBranchReview } from "./payroll-branch-review";
import { payrollSettlement, validDetailRates, type PayrollDetailRate, type PayrollHourAdjustment } from "./payroll-settlement";
import type { SalaryAnnotation, SalaryRates } from "./payroll-export";

type Currency = "CNY" | "AUD" | "NZD";
type BaseRow = {
  detailRates?: readonly PayrollDetailRate[];
  zeroHourSourceKeys?: readonly string[];
  id: string; teacherId: string; status: string; source?: string; sourceHours?: number | null;
  sourceRevision?: string; sourceProjectionRevision?: string; sourceTeacherRevision?: string; month?: string;
  currency?: Currency; rateRange?: number[]; section?: string; teacherName?: string; branchReview?: PayrollBranchReview;
  hourAdjustment?: PayrollHourAdjustment; bankAccount?: string; bankBsb?: string; bankName?: string; paymentNote?: string;
  lines?: { sourceKey?: string; evidenceOnly?: boolean }[]; annotations?: readonly SalaryAnnotation[];
};

const clean = (s?: string) => !s || /^(?:待核对|待确认|缺少数据|未知|unknown|n\/?a)$/iu.test(s.trim()) ? "" : s.trim();

/** Pass the roster name. The payroll display name is editable and never decides a zero rate. */
export function isTestAccountName(name: unknown) {
  return typeof name === "string" && name.trim().startsWith("测试账号");
}

type RosterLink = { teacherId?: string | null; teacherName?: string | null };
type RosterEvidence = readonly { teachers: readonly RosterLink[] }[];

/** Every roster name recorded for this teacher ID must agree, whatever the record order. */
export function rosterTestAccount(teacherId: string | null | undefined, lessons: RosterEvidence, schedules: RosterEvidence) {
  if (!teacherId) return false;
  const links = [...lessons, ...schedules].flatMap((item) => item.teachers).filter((link) => link.teacherId === teacherId);
  return links.length > 0 && links.every((link) => isTestAccountName(link.teacherName));
}

/** A confirmed zero has no payee, tier or grade to settle. The roster decides separately who may use it. */
export function confirmedZeroRate({ rateRange, detailRates }: { rateRange?: readonly number[]; detailRates?: readonly unknown[] }) {
  return rateRange?.[0] === 0 && !detailRates?.length;
}

/** Default rates to save. Zero is kept only when typed for an eligible account with no paid detail. */
export function savedRateRange(entered: string, rates: readonly number[], mayBeUnpaid: boolean) {
  const paid = [...new Set(rates.filter((rate) => rate > 0))].sort((a, b) => a - b);
  return !paid.length && mayBeUnpaid && entered.trim() !== "" && Number(entered) === 0 ? [0] : paid;
}

export function initialSheetDraft(row: BaseRow, testAccount = false) {
  const branch = currentBranchReview(row.branchReview, row) ? row.branchReview.branch : "";
  const rate = row.rateRange?.[0];
  return {
    testAccount, teacherName: clean(row.teacherName), rate: rate || (testAccount && confirmedZeroRate(row)) ? String(rate) : "",
    currency: row.currency ?? "" as Currency | "", bankName: clean(row.bankName), bankBsb: clean(row.bankBsb),
    bankAccount: clean(row.bankAccount), paymentNote: row.paymentNote ?? "", branch, verified: Boolean(branch),
    tier: ["教务宝已消课", "教师薪资"].includes(row.section ?? "") ? "" : clean(row.section),
    detailRates: (row.detailRates ?? []).map((item) => ({ ...item, rate: String(item.rate) })),
    annotations: [...row.annotations ?? []],
  };
}
export type SheetDraft = ReturnType<typeof initialSheetDraft>;
export type SheetEdit<T> = { original: T; sourceIndex: number | null; draft: SheetDraft; branchRequired: boolean; excluded: number };
export type SheetVersion = { month: string; sourceRevision: string; sourceProjectionRevision: string; operator: string; teacherRevisions?: ReadonlyMap<string, string> };

export function regionChange(draft: SheetDraft, currency: SheetDraft["currency"]) {
  const preserve = !draft.currency || draft.currency === currency;
  return { currency, bankAccount: preserve ? draft.bankAccount : "",
    bankBsb: preserve && currency === "AUD" ? draft.bankBsb : "",
    bankName: preserve && currency !== "AUD" ? draft.bankName : "" };
}

function takeAnnotationSources(entry: SalaryAnnotation, keys: Set<unknown>) {
  const { binding, sourceKey } = entry;
  if (binding === undefined) return keys.delete(sourceKey);
  return binding !== null && typeof binding.trial === "boolean" && Array.isArray(binding.sourceKeys)
    && binding.sourceKeys[0] === sourceKey && binding.sourceKeys.length <= keys.size
    && Object.keys(binding).every((field) => field === "trial" || field === "sourceKeys")
    && binding.sourceKeys.every((key) => typeof key === "string" && keys.delete(key));
}

export function validSalaryAnnotations(value: unknown, lines: readonly { sourceKey?: unknown }[]) {
  if (!Array.isArray(value) || value.length > lines.length) return false;
  const keys = new Set(lines.map((item) => item.sourceKey));
  return value.every((a: SalaryAnnotation) => a && typeof a.sourceKey === "string" && takeAnnotationSources(a, keys)
    && typeof a.grade === "string" && a.grade.length <= 48 && typeof a.note === "string" && a.note.length <= 250
    && Object.keys(a).every((key) => ["sourceKey", "grade", "note", "binding"].includes(key)));
}

function fxNumber(raw: string) {
  if (!raw.trim()) return undefined;
  if (!/^\d{1,6}(?:\.\d{1,6})?$/u.test(raw.trim()) || !(Number(raw) > 0)) throw new Error("汇率须为正数，最多六位小数。");
  return Number(raw);
}
export function conversionRates(aud: string, nzd: string): SalaryRates {
  return { AUD: fxNumber(aud), NZD: fxNumber(nzd) };
}

export const issueLabels = {
  source: "来源冲突", branch: "分校待核实", currency: "结算地区", rate: "时薪", grade: "年级",
  tier: "薪资分层", bank: "收款资料", fx: "汇率", name: "教师姓名",
};

type SalaryAmount = Pick<BaseRow, "currency" | "source" | "rateRange" | "detailRates"> & { amount: number; paymentReviewOnly?: boolean };

export function payrollSubtotal(rows: SalaryAmount[], currency: Currency) {
  const priced = rows.filter((row) => row.currency === currency && !row.paymentReviewOnly
    && (row.source !== "jiaowubao-completed-lessons" || !!row.rateRange?.[0] || confirmedZeroRate(row)));
  return priced.length ? priced.reduce((sum, row) => sum + row.amount, 0) : undefined;
}

export function validSheetRate(rate: string) {
  return /^\d{1,9}(?:\.\d{1,2})?$/u.test(rate.trim()) && Number(rate) > 0;
}

export function draftRate({ testAccount, rate, detailRates }: Pick<SheetDraft, "testAccount" | "rate" | "detailRates">) {
  if (validSheetRate(rate)) return Number(rate);
  return /^0(?:\.0{1,2})?$/u.test(rate.trim()) && testAccount && !detailRates.length ? 0 : undefined;
}

function settlementIssues(draft: SheetDraft, fx: SalaryRates) {
  const issues: string[] = [];
  const { currency } = draft;
  if (!currency) return issues;
  if (draftRate(draft) !== 0 && !completeBank({ ...draft, currency })) issues.push("bank");
  if (currency !== "CNY" && !fx[currency]) issues.push("fx");
  return issues;
}

function draftIssues(draft: SheetDraft, grade: string) {
  const issues: string[] = [];
  if (!clean(draft.teacherName)) issues.push("name");
  if (!draft.currency) issues.push("currency");
  const rate = draftRate(draft);
  if (rate === 0) return issues;
  if (!rate) issues.push("rate");
  if (!salaryValueSupplied(grade)) issues.push("grade");
  if (!salaryValueSupplied(draft.tier)) issues.push("tier");
  return issues;
}

export function sheetIssues(draft: SheetDraft, flags: { source: boolean; branch: boolean; excluded: number; grade: string; fx: SalaryRates }) {
  const issues: string[] = [];
  if (flags.source) return ["source"];
  if (flags.excluded) issues.push("source");
  if (flags.branch && !flags.excluded && (!draft.verified || !clean(draft.branch))) issues.push("branch");
  return [...issues, ...draftIssues(draft, flags.grade), ...settlementIssues(draft, flags.fx)];
}

export type SheetFocus = { teacher: string; keys: ReadonlySet<string> };

export function sheetSelection<T extends { id: string; issues: string[]; sourceKey?: string }>(
  items: T[], teacher: string, filter: string, focus?: SheetFocus,
) {
  return items.filter((item) => {
    if (teacher && item.id !== teacher) return false;
    // A valid keystroke can clear the issue before the operator finishes typing.
    if (focus?.teacher === item.id && item.sourceKey && focus.keys.has(item.sourceKey)) return true;
    return !filter || (filter === "issues" ? item.issues.length > 0 : item.issues.includes(filter));
  });
}

function reviewBranch<T extends BaseRow>(edit: SheetEdit<T>, version: SheetVersion) {
  const { verified, branch } = edit.draft;
  if (!verified && !branch.trim()) return undefined;
  if (!verified) throw new Error("请勾选已核实分校，待核实时请先留空。");
  const review = { teacherId: edit.original.teacherId, month: version.month, branch: branch.trim(),
    sourceRevision: version.sourceRevision, sourceProjectionRevision: version.sourceProjectionRevision,
    reviewedBy: version.operator, reviewedAt: new Date().toISOString() };
  if (!edit.branchRequired || edit.excluded || !currentBranchReview(review, edit.original)) throw new Error("请核实分校及课时来源。");
  const prior = edit.original.branchReview;
  return currentBranchReview(prior, edit.original) && prior.branch === review.branch ? prior : review;
}

export function salaryValueSupplied(value: unknown) {
  return typeof value === "string" && !!clean(value) && !/^(?:待补|待核实|未填写|无|[-—~/]+)$/u.test(value.trim());
}

export function completeBank(row: Pick<BaseRow, "currency" | "bankAccount" | "bankBsb" | "bankName">) {
  if (typeof row.bankAccount !== "string" || !/^[0-9][0-9 -]*$/u.test(row.bankAccount.trim()) || !/[1-9]/u.test(row.bankAccount)) return false;
  return row.currency === "AUD"
    ? typeof row.bankBsb === "string" && /^\d{3}[- ]?\d{3}$/u.test(row.bankBsb.trim()) && /[1-9]/u.test(row.bankBsb)
    : salaryValueSupplied(row.bankName);
}

function completeGrades(row: Partial<BaseRow>) {
  const zeros = new Set(row.zeroHourSourceKeys);
  const required = row.lines?.filter((line) => !line.sourceKey || !zeros.has(line.sourceKey));
  const graded = new Set(row.annotations?.filter((a) => salaryValueSupplied(a.grade)).flatMap((a) => a.binding?.sourceKeys ?? [a.sourceKey]));
  return !!required?.length && required.every((line) => line.sourceKey && graded.has(line.sourceKey));
}

export function salaryBlockReason(row: Partial<BaseRow>) {
  if (row.source === "jiaowubao-completed-lessons" && (row.sourceHours ?? 0) <= 0) return "教师实际课时须大于零。";
  if (!salaryValueSupplied(row.teacherName)) return "请先填写教师姓名。";
  if (!row.currency) return "请选择结算地区。";
  if (confirmedZeroRate(row)) return null;
  if (!validSheetRate(String(row.rateRange?.[0]))) return "请先确认时薪。";
  if (!completeBank(row)) return "请先补齐收款资料。";
  if (!salaryValueSupplied(row.section) || ["教务宝已消课", "教师薪资"].includes(row.section!)) return "请先确认薪资分层。";
  if (!completeGrades(row)) return "请先补齐学生年级。";
  return null;
}

function enteredRates(original: BaseRow, draft: SheetDraft) {
  const detailRates = draft.detailRates.map((item) => ({ ...item, rate: Number(item.rate) }));
  if (draft.detailRates.some((item) => !validSheetRate(item.rate)) || !validDetailRates(detailRates, original.lines ?? [])) {
    throw new Error("请核对明细时薪及对应学生。");
  }
  if (detailRates.length && original.hourAdjustment) throw new Error("有明细时薪时，请先核对并撤销整月课时调整。");
  return detailRates;
}

function requireDraftFields(draft: SheetDraft) {
  if (!clean(draft.teacherName)) throw new Error("请填写教师姓名。");
  if (draft.rate && draftRate(draft) === undefined) throw new Error("请填写正数时薪，最多两位小数。");
}

function checkedTerms<T extends BaseRow>(edit: SheetEdit<T>) {
  const { original, draft } = edit;
  const { currency } = draft;
  requireDraftFields(draft);
  const rate = Number(draft.rate);
  const detailRates = enteredRates(original, draft);
  const settlement = payrollSettlement(original.sourceHours ?? -1, currency ? rate : 0, original.hourAdjustment, detailRates);
  if (!settlement || !validSalaryAnnotations(draft.annotations, original.lines ?? [])) throw new Error("请重新核对学生和课时。");
  return { currency: currency || undefined, rate, settlement, detailRates: detailRates.length ? detailRates : undefined };
}

function updatedSalary<T extends BaseRow>(edit: SheetEdit<T>, version: SheetVersion) {
  const { original, draft } = edit;
  const { currency, rate, settlement, detailRates } = checkedTerms(edit);
  const branchReview = reviewBranch(edit, version);
  const updated: T & { branchReview?: PayrollBranchReview; amount: number; bankBsb?: string } = {
    ...original, teacherName: draft.teacherName.trim(), currency, detailRates, rateRange: draft.rate ? [rate] : [], annotations: draft.annotations,
    section: clean(draft.tier) || "教务宝已消课", bankAccount: clean(draft.bankAccount), bankName: clean(draft.bankName),
    bankBsb: !currency || currency === "AUD" ? clean(draft.bankBsb) : undefined, paymentNote: draft.paymentNote.trim(),
    amount: settlement.amount, teacherTotalAmount: settlement.amount, lineAmount: undefined, branchReview,
    status: "需核对", lockedBy: undefined, lockedAt: undefined,
  };
  if (!edit.excluded && (!edit.branchRequired || branchReview) && !salaryBlockReason(updated)) updated.status = "可审核";
  return updated;
}

function sameSource(row: BaseRow, version: SheetVersion) {
  return row.month === version.month && row.source === "jiaowubao-completed-lessons" && row.status !== "已锁定"
    && row.sourceRevision === version.sourceRevision && row.sourceProjectionRevision === version.sourceProjectionRevision
    && row.lines?.length && row.lines.every((line) => line.evidenceOnly);
}

export function commitSheetEdits<T extends BaseRow>(current: T[], edits: SheetEdit<T>[], version: SheetVersion) {
  const rows = [...current];
  const touched = new Set<string>();
  for (const edit of edits) {
    const { original, sourceIndex } = edit;
    const saved = sourceIndex === null ? original : rows[sourceIndex];
    const previous = saved && pinPayrollWrite(saved, { month: version.month, revision: version.sourceRevision,
      projectionRevision: version.sourceProjectionRevision, teacherRevisions: version.teacherRevisions });
    const duplicate = rows.some((item, i) => i !== sourceIndex && (item.id === original.id
      || item.teacherId === original.teacherId && item.month === version.month));
    if (!previous || previous.id !== original.id || previous.teacherId !== original.teacherId
      || !sameSource(previous, version) || duplicate || touched.has(previous.teacherId)) throw new Error("薪资或来源已变化，请重新核对。");
    touched.add(previous.teacherId);
    try {
      const basis = { ...previous, zeroHourSourceKeys: original.zeroHourSourceKeys };
      const updated = updatedSalary({ ...edit, original: basis }, version);
      rows[sourceIndex ?? rows.length] = updated;
    } catch (error) {
      throw new Error(`${original.teacherName} · ${error instanceof Error ? error.message : "请检查填写内容"}`);
    }
  }
  return rows;
}
