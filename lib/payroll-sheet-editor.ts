import { currentBranchReview, type PayrollBranchReview } from "./payroll-branch-review";
import { payrollSettlement, type PayrollHourAdjustment } from "./payroll-settlement";
import type { SalaryAnnotation, SalaryRates } from "./payroll-export";

type Currency = "CNY" | "AUD" | "NZD";
type BaseRow = {
  id: string; teacherId: string; status: string; source?: string; sourceHours?: number | null;
  sourceRevision?: string; sourceProjectionRevision?: string; month?: string;
  currency?: Currency; rateRange?: number[]; section?: string; teacherName?: string; branchReview?: PayrollBranchReview;
  hourAdjustment?: PayrollHourAdjustment; bankAccount?: string; bankBsb?: string; bankName?: string; paymentNote?: string;
  lines?: { sourceKey?: string; evidenceOnly?: boolean }[]; annotations?: readonly SalaryAnnotation[];
};

const clean = (s?: string) => !s || /^(?:待核对|待确认|缺少数据|未知|unknown|n\/?a)$/iu.test(s.trim()) ? "" : s.trim();
export function initialSheetDraft(row: BaseRow) {
  const branch = currentBranchReview(row.branchReview, row) ? row.branchReview.branch : "";
  return {
    teacherName: clean(row.teacherName), rate: row.rateRange?.[0] ? String(row.rateRange[0]) : "",
    currency: row.currency ?? "" as Currency | "", bankName: clean(row.bankName), bankBsb: clean(row.bankBsb),
    bankAccount: clean(row.bankAccount), paymentNote: row.paymentNote ?? "", branch, verified: Boolean(branch),
    tier: ["教务宝已消课", "教师薪资"].includes(row.section ?? "") ? "" : clean(row.section),
    annotations: [...row.annotations ?? []],
  };
}
export type SheetDraft = ReturnType<typeof initialSheetDraft>;
export type SheetEdit<T> = { original: T; sourceIndex: number | null; draft: SheetDraft; branchRequired: boolean; excluded: number };
export type SheetVersion = { month: string; sourceRevision: string; sourceProjectionRevision: string; operator: string };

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

export function validSheetRate(rate: string) {
  return /^\d{1,9}(?:\.\d{1,2})?$/u.test(rate.trim()) && Number(rate) > 0;
}

function settlementIssues(draft: SheetDraft, fx: SalaryRates) {
  const issues: string[] = [];
  const { currency } = draft;
  if (!currency) return issues;
  if (!clean(draft.bankAccount) || (currency === "AUD" && !clean(draft.bankBsb))
    || (currency === "CNY" && !clean(draft.bankName))) issues.push("bank");
  if (currency !== "CNY" && !fx[currency]) issues.push("fx");
  return issues;
}

function draftIssues(draft: SheetDraft, grade: string) {
  const issues: string[] = [];
  if (!clean(draft.teacherName)) issues.push("name");
  if (!draft.currency) issues.push("currency");
  if (!validSheetRate(draft.rate)) issues.push("rate");
  if (!clean(grade)) issues.push("grade");
  if (!clean(draft.tier)) issues.push("tier");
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

function checkedTerms<T extends BaseRow>(edit: SheetEdit<T>) {
  const { original, draft } = edit;
  const { currency } = draft;
  if (!clean(draft.teacherName)) throw new Error("请填写教师姓名。");
  if (!currency) throw new Error("请选择结算地区。");
  if (!validSheetRate(draft.rate)) throw new Error("请填写正数时薪，最多两位小数。");
  const rate = Number(draft.rate);
  const settlement = payrollSettlement(original.sourceHours ?? -1, rate, original.hourAdjustment);
  if (!settlement || !validSalaryAnnotations(draft.annotations, original.lines ?? [])) throw new Error("请重新核对学生和课时。");
  return { currency, rate, settlement };
}

function updatedSalary<T extends BaseRow>(edit: SheetEdit<T>, version: SheetVersion) {
  const { original, draft } = edit;
  const { currency, rate, settlement } = checkedTerms(edit);
  const branchReview = reviewBranch(edit, version);
  const updated: T & { branchReview?: PayrollBranchReview; amount: number; bankBsb?: string } = {
    ...original, teacherName: draft.teacherName.trim(), currency, rateRange: [rate], annotations: draft.annotations,
    section: clean(draft.tier) || "教务宝已消课", bankAccount: clean(draft.bankAccount), bankName: clean(draft.bankName),
    bankBsb: currency === "AUD" ? clean(draft.bankBsb) : undefined, paymentNote: draft.paymentNote.trim(),
    amount: settlement.amount, teacherTotalAmount: settlement.amount, lineAmount: undefined, branchReview,
    status: edit.branchRequired && !branchReview ? "需核对" : "可审核", lockedBy: undefined, lockedAt: undefined,
  };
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
    const previous = sourceIndex === null ? original : rows[sourceIndex];
    const duplicate = rows.some((item, i) => i !== sourceIndex && (item.id === original.id
      || item.teacherId === original.teacherId && item.month === version.month));
    if (!previous || previous.id !== original.id || previous.teacherId !== original.teacherId
      || !sameSource(previous, version) || duplicate || touched.has(previous.teacherId)) throw new Error("薪资或来源已变化，请重新核对。");
    touched.add(previous.teacherId);
    try {
      const updated = updatedSalary({ ...edit, original: previous }, version);
      rows[sourceIndex ?? rows.length] = updated;
    } catch (error) {
      throw new Error(`${original.teacherName} · ${error instanceof Error ? error.message : "请检查填写内容"}`);
    }
  }
  return rows;
}
