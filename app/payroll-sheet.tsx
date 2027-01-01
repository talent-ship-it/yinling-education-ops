"use client";

import { payrollRowIsCurrent } from "@/lib/jiaowubao-completed-lesson-payroll-evidence";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, Save, Search } from "lucide-react";
import { branchCoverage, completeHourGroups, completeHourRecords, payrollStudentDetails, payrollZeroHourSourceKeys } from "@/lib/payroll-complete-hours";
import { commitSheetEdits, conversionRates, draftRate, regionChange, initialSheetDraft, issueLabels, rosterTestAccount, sheetIssues, sheetSelection, validSheetRate,
  type SheetDraft, type SheetFocus, type SheetVersion } from "@/lib/payroll-sheet-editor";
import { payrollSettlement } from "@/lib/payroll-settlement";
import type { PayrollTeacher } from "@/lib/payroll-branch-review";
import type { SalaryPreview, SalaryRates, SalaryReview } from "@/lib/payroll-export";
import { gradeQueries, gradeResponse, gradeReviewFor, gradeReviewLabels, previous, referenceRows, sheetReferences, titledFor, withoutZeroRates, type MasterStudent, type SalaryBasis, type Suggestions } from "@/lib/payroll-reference";
import { blankRates, monthDrafts, monthSheet, type MonthSheet } from "@/lib/payroll-month-import";
import { melbourneHourDate } from "@/lib/monthly-hour-period";
import type { JiaowubaoCompletedLessonFeed } from "./jiaowubao-completed-month-evidence";
import type { PayrollDisplayRow, PayrollRow } from "./operations-client";
import styles from "./payroll-sheet.module.css";

const ReadOnly = createContext(false);
const GradeReviews = createContext<ReadonlyMap<string, string> | undefined>(undefined);

function SheetInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const locked = useContext(ReadOnly);
  return <input {...props} disabled={locked || props.disabled} />;
}

type Drafts = Map<string, SheetDraft>;
export type SheetState = { stamp: string; edits: Drafts };
type Props = {
  feed: JiaowubaoCompletedLessonFeed; rows: PayrollDisplayRow[]; teachers: PayrollTeacher[]; operator: string;
  history: PayrollRow[]; students: MasterStudent[];
  state: SheetState; stamp: string; setState: (state: SheetState) => void;
  canExport: boolean; busy: boolean; exportSheet: (rates: SalaryRates, review: SalaryReview) => void;
  save: (updater: (rows: PayrollRow[]) => PayrollRow[]) => Promise<void>;
  edit: (row: PayrollDisplayRow, options: { blocked: boolean }) => ReactNode; lock: (row: PayrollDisplayRow) => void;
  block: (row: PayrollDisplayRow) => string | null;
};
const currencies = { CNY: "国内 · CNY", AUD: "澳洲 · AUD", NZD: "新西兰 · NZD" };
const price = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const readTime = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const perPage = 12;

function sourceBlocked(row: PayrollDisplayRow | undefined, feed: Props["feed"]) {
  return !row || !!row.paymentReviewOnly || row.source !== "jiaowubao-completed-lessons" || row.sourceHours == null
    || !payrollRowIsCurrent(row, feed);
}

function singleStudent(group: ReturnType<typeof completeHourRecords>) {
  const ids = new Set(group.flatMap((event) => event.lessons.map((lesson) => lesson.studentId)));
  return ids.size === 1 ? [...ids][0] : undefined;
}

function activeTeacher(draft: SheetDraft | null, row?: PayrollDisplayRow) {
  return draft && row?.status !== "已锁定" ? row?.teacherId : undefined;
}

function openDraft(row: PayrollDisplayRow | undefined, source: ReturnType<typeof sourceBlocked>, testAccount: boolean) {
  return row && !source ? initialSheetDraft(row, testAccount) : null;
}

function sheetGroups(feed: Props["feed"], rows: Props["rows"], teachers: Props["teachers"]) {
  const roleRecords = completeHourRecords({ lessons: feed.items, schedules: feed.scheduleEvents }, feed.month);
  const groups = completeHourGroups(roleRecords, (record) => record.teacherKey);
  const byKey = new Map(teachers.map((item) => [item.identityKey, item]));
  const byTeacher = new Map(rows.map((row) => [row.teacherId, row]));
  return groups.map((records) => {
    const id = records[0].teacherKey;
    const summary = byKey.get(id);
    const row = summary?.teacherId ? byTeacher.get(summary.teacherId) : undefined;
    const name = row?.teacherName ?? records[0].teacherName;
    const branch = summary?.branchDraft;
    const draftKeys = branch?.keys;
    const detail = payrollStudentDetails(records, draftKeys).map((student) => ({ ...student,
      studentId: singleStudent(student.group), identity: student.group[0].studentKey, trial: student.binding.trial,
      ambiguous: student.group.some((event) => event.issues.some((issue) => /姓名|身份|冲突|未分配|缺少学生|异常/u.test(issue))),
    }));
    const source = sourceBlocked(row, feed);
    const testAccount = rosterTestAccount(summary?.teacherId, feed.items, feed.scheduleEvents);
    const draft = openDraft(row, source, testAccount);
    const teacherId = activeTeacher(draft, row);
    const zeroHourSourceKeys = payrollZeroHourSourceKeys(records, draftKeys);
    return { id, row, detail, name, testAccount, draft, branch, source, teacherId, zeroHourSourceKeys };
  }).filter((group) => group.detail.length && (group.row?.sourceHours !== 0 || group.detail.some((item) => item.excluded && item.hours)));
}
type Group = ReturnType<typeof sheetGroups>[number] & { suggestion?: Suggestions };

function matchingTerms(draft: SheetDraft, basis?: Suggestions) {
  if (draft.currency && draft.currency !== basis?.currency) return;
  return basis && draft.detailRates.length ? withoutZeroRates(basis) : basis;
}
function previewRate(draft: SheetDraft, sourceKey: string, basis?: Suggestions) {
  const override = draft.detailRates.find((d) => d.sourceKey === sourceKey);
  const value = override?.rate ?? draft.rate;
  if (value) return draftRate({ ...draft, rate: value });
  return basis?.rates.get(sourceKey);
}
function referenceLabel(draft: SheetDraft, values: SalaryPreview) {
  return Boolean((!draft.currency && values.currency) || (!draft.rate && values.rate !== undefined && !draft.detailRates.length) || (!draft.tier && values.tier));
}
function preview(group: Group, draft: SheetDraft | null, item: Group["detail"][number], grade: string): SalaryPreview | undefined {
  if (!draft || !item.sourceKey || item.excluded || !group.teacherId) return;
  const basis = matchingTerms(draft, group.suggestion);
  const values = previewValues(draft, item.sourceKey, basis);
  const suggestedGrade = group.suggestion?.grades.get(item.sourceKey);
  return { ...values, reference: referenceLabel(draft, values), grade: grade || suggestedGrade, gradeReference: !grade && !!suggestedGrade };
}
function previewValues(draft: SheetDraft, sourceKey: string, basis?: Suggestions) {
  const currency = draft.currency || basis?.currency;
  const rate = currency ? previewRate(draft, sourceKey, basis) : undefined;
  return { currency, rate, tier: draft.tier || basis?.tier };
}

function flagInvalidPrice(draft: SheetDraft | null, key: string | undefined, issues: string[]) {
  const override = draft?.detailRates.find((d) => d.sourceKey === key);
  if (override && !validSheetRate(override.rate) && !issues.includes("rate")) issues.push("rate");
}

function displayRows(group: Group, draft: SheetDraft | null, fx: SalaryRates) {
  return group.detail.map((item) => {
    const annotation = draft?.annotations.find((a) => a.sourceKey === item.sourceKey);
    const { grade = "", note = "" } = annotation ?? {};
    const issues = draft ? sheetIssues(draft, {
      source: item.excluded, branch: !!group.branch, excluded: group.branch?.excluded ?? 0, grade, fx,
    }) : ["source"];
    flagInvalidPrice(draft, item.sourceKey, issues);
    if (item.ambiguous && !issues.includes("source")) issues.push("source");
    return { ...item, id: group.id, issues, grade, note, preview: preview(group, draft, item, grade) };
  });
}
// Use the whole committed worksheet plus whitelisted suggestions. Exclude unsaved changes and payment details.
function reviewFlags(groups: Group[], rates: SalaryRates): SalaryReview {
  return new Map(groups.map((group) => [group.id, displayRows(group, group.draft, rates).map((item) => ({
    sourceKey: item.sourceKey, issues: item.issues, preview: item.preview,
    draft: !group.draft ? "absent" as const : item.excluded ? "excluded" as const : "included" as const,
  }))]));
}

type Detail = ReturnType<typeof displayRows>[number] & { hit?: boolean };
type Update = (value: Partial<SheetDraft>) => void;

function salaryChanges(groups: Group[], drafts: Drafts, rows: PayrollRow[], version: SheetVersion) {
  const edits = Array.from(drafts, ([key, draft]) => {
    const group = groups.find((g) => g.id === key);
    if (!group?.row || !group.draft) throw new Error("薪资来源有变化，请重新核对。");
    const { sourceIndex, viewKey, paymentReviewOnly, ...original } = group.row;
    if (!viewKey || paymentReviewOnly) throw new Error("请先核对来源。");
    original.zeroHourSourceKeys = group.zeroHourSourceKeys;
    return { sourceIndex, original, draft, branchRequired: !!group.branch, excluded: group.branch?.excluded ?? 0 };
  });
  return commitSheetEdits(rows, edits, version);
}

function fieldProps(label: string, value: string, change: (value: string) => void, problem = false) {
  return { "aria-label": label, "aria-invalid": problem, title: problem ? `${label} · 待核对` : label,
    placeholder: problem ? "待补" : "—", value, autoComplete: "off", onChange: (event: { target: { value: string } }) => change(event.target.value) };
}

function useGradeReview(item: Detail) {
  const reviews = useContext(GradeReviews);
  if (item.grade || item.preview?.grade || item.trial || item.ambiguous) return;
  return gradeReviewFor(item.name, reviews);
}

function NoteCells({ draft, item, update }: { draft: SheetDraft; item: Detail; update: Update }) {
  const review = useGradeReview(item);
  const set = (field: "grade" | "note", value: string) => {
    const entry = { sourceKey: item.sourceKey, binding: item.binding, grade: item.grade, note: item.note, [field]: value };
    const annotations = draft.annotations.filter((a) => a.sourceKey !== item.sourceKey);
    if (entry.grade || entry.note) annotations.push(entry);
    update({ annotations });
  };
  return <>
    <td><SheetInput maxLength={48} {...fieldProps(`${item.name} 年级`, item.grade, (v) => set("grade", v), item.issues.includes("grade"))}
      placeholder={item.preview?.grade || (draftRate(draft) === 0 ? "—" : "待补")} />{!item.grade && item.preview?.grade && <small>腾讯参考</small>}
      {review &&
        <small className={styles.flag}>腾讯总表{review}</small>}</td>
    <td><SheetInput maxLength={250} {...fieldProps(`${item.name} 薪资备注`, item.note, (v) => set("note", v))} /></td>
  </>;
}

function BankFields({ draft, update, span }: { draft: SheetDraft; update: Update; span: number }) {
  const domestic = draft.currency === "CNY";
  const missing = (value: string) => !!draft.currency && draftRate(draft) !== 0 && !value.trim();
  const account = <SheetInput key="account" type="text" className={styles.account} maxLength={100} {...fieldProps("收款账号", draft.bankAccount,
    (bankAccount) => update({ bankAccount }), missing(draft.bankAccount))} />;
  const bank = draft.currency === "AUD"
    ? <SheetInput key="bsb" maxLength={20} {...fieldProps("BSB", draft.bankBsb, (bankBsb) => update({ bankBsb }), missing(draft.bankBsb))} />
    : <SheetInput key="bank" maxLength={100} {...fieldProps("开户行", draft.bankName, (bankName) => update({ bankName }), missing(draft.bankName))} />;
  return <>
    <td rowSpan={span}><label>{domestic ? "银行账号" : draft.currency === "AUD" ? "BSB" : "开户行"}{domestic ? account : bank}</label></td>
    <td rowSpan={span}><label>{domestic ? "开户行" : "收款账号"}{domestic ? bank : account}</label></td>
  </>;
}

function previousBank(group: Group, draft: SheetDraft) {
  const canUse = draft.currency && group.suggestion?.currency === draft.currency && draft.teacherName === group.name
    && !draft.bankAccount && !draft.bankBsb && !draft.bankName;
  return canUse ? group.suggestion?.bank : undefined;
}

function tierPlaceholder({ suggestion }: Group, draft: SheetDraft) {
  if (suggestion?.tier && (!draft.currency || suggestion.currency === draft.currency)) return `上月 ${suggestion.tier}`;
  return draftRate(draft) === 0 ? "—" : "待补";
}

function TeacherFields({ draft, group, issues, update, span }: { draft: SheetDraft; group: Group; issues: string[]; update: Update; span: number }) {
  const bank = previousBank(group, draft);
  const readOnly = useContext(ReadOnly);
  return <>
    <td rowSpan={span}><SheetInput maxLength={80} {...fieldProps("薪资分层", draft.tier, (tier) => update({ tier }), issues.includes("tier"))}
      placeholder={tierPlaceholder(group, draft)} /></td>
    <BankFields draft={draft} update={update} span={span} />
    <td rowSpan={span}><SheetInput maxLength={250} {...fieldProps("付款备注", draft.paymentNote, (paymentNote) => update({ paymentNote }))} />
      {bank && !readOnly && <button className="text-button" type="button" title="上月已锁定记录，仅供核对。请与签约资料确认后保存。"
        onClick={() => update(bank)}>带入上月收款资料</button>}</td>
    <td rowSpan={span}>{group.branch ? group.branch.excluded ? <span className={styles.flag}>另有 {group.branch.excluded} 节待核</span> : <>
      <SheetInput maxLength={80} {...fieldProps("授课分校", draft.branch, (branch) => update({ branch, verified: false }), issues.includes("branch"))} />
      <label className={styles.verify}><SheetInput type="checkbox" checked={draft.verified} disabled={!draft.branch.trim()}
        onChange={(event) => update({ verified: event.target.checked })} />已核实 {group.branch.candidates} 节</label>
    </> : "已匹配"}</td>
  </>;
}

function SheetSearch({ value, set }: { value: string; set: (value: string) => void }) {
  return <label className={styles.search}><Search size={16} aria-hidden />
    <input type="search" aria-label="搜索老师或学生" placeholder="搜索老师或学生" autoComplete="off" value={value} onChange={(event) => set(event.target.value)} />
  </label>;
}

const issueChips = { source: "来源待核对", branch: "分校待核实", currency: "缺地区", rate: "缺时薪", grade: "缺年级", tier: "缺分层", bank: "缺收款资料", fx: "缺汇率", name: "缺姓名" };

function IssueFilters({ ctx }: { ctx: ReturnType<typeof useSheet> }) {
  const { matched, filter, setFilter, changePage } = ctx;
  const chips = Object.entries(issueChips).map(([key, label]) => ({ key, label,
    count: matched.filter((entry) => entry.details.some((item) => item.issues.includes(key))).length }));
  const choose = (key: string) => { setFilter(key); changePage(1); };
  return <div className={styles.chips} role="group" aria-label="按缺失项筛选">
    <button type="button" aria-pressed={!filter} onClick={() => choose("")}>全部老师 <b>{matched.length}</b></button>
    {chips.filter(({ key, count }) => count || key === filter).map(({ key, label, count }) => <button type="button" key={key}
      className={styles.issue} aria-pressed={filter === key} onClick={() => choose(filter === key ? "" : key)}>{label} <b>{count}</b></button>)}
  </div>;
}

function Exchange({ code, value, set, required }: { code: string; value: string; set: (value: string) => void; required: boolean }) {
  return <label className={styles.exchange}>{code} → CNY<input inputMode="decimal" maxLength={13}
    {...fieldProps(`${code} 兑人民币汇率`, value, set, required && !value.trim())} placeholder="汇率" /></label>;
}

function gridStatus(row: PayrollDisplayRow | undefined, dirty: boolean, issues: string[]) {
  if (!row || row.paymentReviewOnly) return "来源待核";
  if (dirty) return "未保存";
  if (row.status === "已锁定") return row.status;
  return issues.length ? `${issues.length} 项待处理` : row.status;
}

function termChanges(draft: SheetDraft, basis?: Suggestions) {
  const fields: Partial<SheetDraft> = {};
  if (!basis?.currency) return fields;
  if (!draft.currency && !draft.bankAccount && !draft.bankName && !draft.bankBsb) fields.currency = basis.currency;
  if (!draft.tier && basis.tier) fields.tier = basis.tier;
  return fields;
}
function rateChanges(group: Group, draft: SheetDraft, basis: Suggestions): Partial<SheetDraft> {
  if (basis.rate !== undefined) return { rate: String(basis.rate) };
  return blankRates(group.detail, draft.detailRates, Boolean(group.row?.hourAdjustment), (sourceKey) => basis.rates.get(sourceKey));
}
function applySuggestion(group: Group, draft: SheetDraft) {
  if (!group.suggestion) return;
  const basis = matchingTerms(draft, group.suggestion);
  const fields = termChanges(draft, basis);
  if ((draft.currency || fields.currency) && !draft.rate && basis) Object.assign(fields, rateChanges(group, draft, basis));
  const annotations = gradeChanges(group, draft, group.suggestion);
  if (annotations) fields.annotations = annotations;
  return Object.keys(fields).length ? fields : undefined;
}
function gradeChanges(group: Group, draft: SheetDraft, basis: Suggestions) {
  let changed = false;
  const annotations = [...draft.annotations];
  for (const { sourceKey, binding } of group.detail) {
    if (!sourceKey) continue;
    const grade = basis.grades.get(sourceKey);
    const i = annotations.findIndex((a) => a.sourceKey === sourceKey);
    if (!grade || annotations[i]?.grade) continue;
    if (i < 0) annotations.push({ sourceKey, binding, grade, note: "" });
    else annotations[i] = { ...annotations[i], grade };
    changed = true;
  }
  return changed ? annotations : undefined;
}

// One locked or unresolved teacher would reject the whole batch on save.
function canFill({ row, draft, teacherId }: Group, { history, feed }: Pick<Props, "history" | "feed">) {
  if (!draft || !teacherId || !row?.viewKey || row.paymentReviewOnly || row.status === "已锁定") return false;
  return !history.some((item, i) => i !== row.sourceIndex && (item.id === row.id || (item.teacherId === teacherId && item.month === feed.month)));
}
/** A saved region that disagrees, or saved bank details without a region, needs a person first. */
function regionUnclear(draft: SheetDraft, currency: Suggestions["currency"]) {
  if (!currency) return false;
  return draft.currency ? draft.currency !== currency : Boolean(draft.bankAccount || draft.bankBsb || draft.bankName);
}
/** The finished workbook leaves some grades blank; the live roster fills those in the same step. */
function withRosterGrades(groups: Group[], drafts: Drafts): Drafts {
  const result = new Map(drafts);
  for (const group of groups) {
    const draft = result.get(group.id) ?? group.draft;
    const annotations = draft && group.suggestion && gradeChanges(group, draft, group.suggestion);
    if (annotations) result.set(group.id, { ...draft, annotations });
  }
  return result;
}
/** Every blank the references can fill, as unsaved drafts for one review. */
function suggestedDrafts(groups: Group[], props: Pick<Props, "history" | "feed">): Drafts {
  const drafts: Drafts = new Map();
  for (const group of groups) {
    if (!group.draft || !canFill(group, props) || regionUnclear(group.draft, group.suggestion?.currency)) continue;
    const fields = applySuggestion(group, group.draft);
    const bank = previousBank(group, { ...group.draft, ...fields });
    if (fields || bank) drafts.set(group.id, { ...group.draft, ...fields, ...bank } as SheetDraft);
  }
  return drafts;
}

function NameCell({ number, draft, group, span, update, dirty, issues, actions }: {
  number: number; draft: SheetDraft | null; group: Group; span: number; update: Update; dirty: boolean; issues: string[]; actions: ReactNode;
}) {
  const reference = draft && applySuggestion(group, draft);
  const readOnly = useContext(ReadOnly);
  return <th rowSpan={span} scope="rowgroup">
    <div className={styles.identity}><small>{number}</small>{draft ? <SheetInput maxLength={100} {...fieldProps("教师姓名", draft.teacherName,
      (teacherName) => update({ teacherName }), issues.includes("name"))} /> : <strong>{group.name}</strong>}</div>
    <div className={styles.status}><span className={issues.length && !dirty ? styles.missing : undefined} title={issues.map((key) => issueLabels[key as keyof typeof issueLabels]).join("、")}>{gridStatus(group.row, dirty, issues)}</span>{actions}
      {reference && <button type="button" className="text-button" disabled={readOnly}
        title="带入空白项，需核实后保存。全部学生都有参考价才带入默认时薪，不同价的学生单独带入。" onClick={() => update(reference)}>采用参考</button>}</div>
  </th>;
}

function DetailRate({ draft, item, update, first }: { draft: SheetDraft; item: Detail; update: Update; first: boolean }) {
  const value = draft.detailRates.find((r) => r.sourceKey === item.sourceKey)?.rate ?? "";
  const hours = item.hours;
  const set = (rate: string) => {
    const detailRates = draft.detailRates.filter((r) => r.sourceKey !== item.sourceKey);
    if (rate && item.sourceKey && hours) detailRates.push({ sourceKey: item.sourceKey, rate, hours });
    update({ detailRates });
  };
  return <td>{first && <label>默认时薪<SheetInput inputMode="decimal" maxLength={12}
    {...fieldProps("本月时薪", draft.rate, (rate) => update({ rate }), draftRate(draft) === undefined)} /></label>}
    {!item.excluded && !!hours && item.sourceKey && <SheetInput inputMode="decimal" maxLength={12}
      {...fieldProps(`${item.name} 明细时薪`, value, set, !!value && !validSheetRate(value))}
      placeholder={draft.rate ? `默认 ${draft.rate}` : "单独时薪"} />}</td>;
}

function RateCells({ draft, update, span, issues, readOnly, suggestion }: {
  suggestion?: Suggestions;
  draft: SheetDraft; update: Update; span: number; issues: string[]; readOnly: boolean;
}) {
  return <>
    <td rowSpan={span}><select disabled={readOnly} aria-label="结算地区与币种" value={draft.currency} aria-invalid={issues.includes("currency")}
      onChange={(event) => update(regionChange(draft, event.target.value as SheetDraft["currency"]))}>
      <option value="" disabled>{suggestion?.currency ? `上月 · ${currencies[suggestion.currency]}` : "待选择"}</option>{Object.entries(currencies).map(([code, label]) => <option value={code} key={code}>{label}</option>)}
    </select>{issues.includes("fx") && <small className={styles.flag}>缺汇率</small>}</td>
  </>;
}

function show(v?: number | null) {
  return v == null ? "—" : price.format(v);
}

function rateHint(item: Detail) {
  if (item.issues.includes("rate") && item.preview?.reference && item.preview.rate !== undefined) {
    return <small>上月 {item.preview.rate} {item.preview.currency} / 小时</small>;
  }
}

function Learner({ item, source }: { item: Detail; source: boolean }) {
  return <>
    <td className={item.issues.includes("source") ? styles.flag : ""}>{item.hit ? <mark>{item.name.replaceAll("（关联待核对）", "")}</mark> : item.name.replaceAll("（关联待核对）", "")}
      {rateHint(item)}
      {item.excluded ? <small>未计入</small> : item.ambiguous || source ? <small>待核对</small> : null}</td>
    <td className={styles.number}>{item.hours ?? "待核"}</td>
  </>;
}

function Amounts({ row, settlement, span }: { row?: PayrollDisplayRow; settlement: ReturnType<typeof payrollSettlement>; span: number }) {
  return <>
    <td className={styles.number} rowSpan={span}>{settlement?.hours ?? row?.sourceHours ?? "—"}
      {row?.hourAdjustment && <small title={row.hourAdjustment.reason}>含调整 {row.hourAdjustment.hours}</small>}</td>
    <td className={styles.number} rowSpan={span}><strong>{show(settlement?.amount)}</strong></td>
  </>;
}

function subtotal(item: Detail, draft: SheetDraft, priced: boolean) {
  const rate = priced && item.sourceKey ? previewRate(draft, item.sourceKey) : undefined;
  return show(item.excluded || rate === undefined || item.hours === null ? null : item.hours * rate);
}

function teacherProjection(row: Group["row"], draft: SheetDraft | null) {
  const rate = draft ? draftRate(draft) : undefined;
  const details = draft?.detailRates.map((r) => ({ ...r, rate: validSheetRate(r.rate) ? Number(r.rate) : NaN }));
  const settlement = row && rate !== undefined && draft?.currency ? payrollSettlement(row.sourceHours ?? -1, rate, row.hourAdjustment, details) : null;
  return { rate, settlement };
}

function TeacherRows({ group, draft, details, number, actions, update, dirty, readOnly }: {
  group: Group; draft: SheetDraft | null; details: Detail[]; number: number; actions: ReactNode; update: Update; dirty: boolean; readOnly: boolean;
}) {
  const span = details.length;
  const issues = Array.from(new Set(details.flatMap((item) => item.issues)));
  const row = group.row;
  const { settlement } = teacherProjection(row, draft);
  const priced = { span, update, issues };
  return <ReadOnly.Provider value={readOnly}><tbody aria-label={group.name} data-readonly={readOnly || undefined}>
    {details.map((item, i) => <tr key={item.sourceKey ?? i}>
      {!i && <NameCell {...priced} number={number} draft={draft} dirty={dirty} actions={actions} group={group} />}
      <Learner item={item} source={!draft} />
      {!draft ? <td colSpan={12} className={styles.flag}>老师或课节待核对</td> : <>
        <DetailRate draft={draft} item={item} update={update} first={i === 0} />
        {!i && <RateCells {...priced} draft={draft} readOnly={readOnly} suggestion={group.suggestion} />}
        <td className={styles.number}>{subtotal(item, draft, !!settlement)}</td>
        {!i && <Amounts row={row} settlement={settlement} span={span} />}
        {item.excluded || !item.sourceKey ? <td colSpan={2}>来源待核对</td> : <NoteCells draft={draft} item={item} update={update} />}
        {!i && <TeacherFields {...priced} draft={draft} group={group} />}
      </>}
    </tr>)}
  </tbody></ReadOnly.Provider>;
}

function rateInfo(aud: string, nzd: string) {
  try {
    return { rates: conversionRates(aud, nzd), error: "" };
  } catch {
    return { rates: {}, error: "每种汇率须为正数，最多六位小数。" };
  }
}
function prepareGroups(props: Pick<Props, "feed" | "rows" | "teachers" | "history" | "students">, basis?: SalaryBasis,
  roster?: ReadonlyMap<string, string>): Group[] | null {
  try {
    const groups = sheetGroups(props.feed, props.rows, props.teachers);
    const references = sheetReferences(props.feed.month, groups, props.history, props.students, basis, roster);
    return groups.map((group) => ({ ...group, suggestion: references.get(group.id) }));
  } catch {
    return null;
  }
}

function sheetActions(props: Props, group: Group, blocked: boolean) {
  const row = group.row;
  if (!row) return null;
  const reason = props.block(row) ?? (row.sourceIndex === null ? "请先补填并保存本月时薪和结算地区" : null);
  return <>
    {props.edit(row, { blocked })}
    {row.status !== "已锁定" && <button type="button" onClick={() => props.lock(row)} disabled={blocked || !!reason}
      title={reason || "锁定已保存的薪资"}>锁定</button>}
  </>;
}

const headers = ["教师姓名", "学生姓名", "课时", "本月时薪", "地区 / 币种", "合计", "总课时", "预计总薪资", "年级", "薪资备注", "薪资分层", "账号 / BSB", "开户行 / ACC", "付款备注", "授课分校"];
const widths = [180, 175, 70, 96, 144, 96, 88, 110, 104, 166, 128, 155, 166, 170, 155];

// Teacher edits cover the whole month, so a student match keeps every row of that teacher visible.
function searchRows(names: (string | undefined)[], items: Detail[], query: string, editing: boolean) {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return items;
  const rows = items.map((item) => ({ ...item, hit: item.name.toLocaleLowerCase().includes(term) }));
  const found = editing || names.some((name) => name?.toLocaleLowerCase().includes(term)) || rows.some((item) => item.hit);
  return found ? rows : [];
}

function selection(groups: Group[], edits: Drafts, fx: SalaryRates, query: string, filter: string, focus?: SheetFocus) {
  return groups.map((group, i) => {
    const draft = edits.get(group.id) ?? group.draft;
    const items = searchRows([group.name, draft?.teacherName], displayRows(group, draft, fx), query, focus?.teacher === group.id);
    const found = sheetSelection(items, "", filter, focus);
    const details = query.trim() && found.length ? items : found;
    return { group, draft, details, number: i + 1 };
  }).filter((entry) => entry.details.length);
}

function sheetViews(groups: Group[], edits: Drafts, fx: SalaryRates, query: string, filter: string, focus?: SheetFocus) {
  // Counts use the real search result; only the displayed rows keep the teacher being edited.
  return { matched: selection(groups, edits, fx, query, ""), visible: selection(groups, edits, fx, query, filter, focus) };
}

const issueColumn: Record<string, number> = { rate: 3, currency: 4, fx: 4, grade: 8, tier: 10, bank: 11, branch: 14 };

function useSheetViewport(filter: string, query: string, page: number, empty: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pane = viewport.current;
    if (!pane) return;
    const col = pane.querySelectorAll("thead th")[issueColumn[filter]] as HTMLElement | undefined;
    pane.scrollLeft = col ? Math.max(0, col.offsetLeft - widths[0] - 12) : 0;
    pane.scrollTop = 0;
  }, [filter, query, page, empty]);
  return viewport;
}

function useReferences(month: string, source: string) {
  const [data, setData] = useState<{ source: string; basis: SalaryBasis }>();
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState("");
  const load = async (file: File, fill: (sheet: MonthSheet) => void) => {
    setLoading(true);
    setProblem("");
    setData(undefined);
    try {
      const maxArchiveBytes = 6 * 1024 * 1024;
      if (file.size > maxArchiveBytes || !/\.xlsx$/iu.test(file.name)) throw new Error();
      const { readLocalXlsx } = await import("@/lib/xlsx-reader");
      const book = await readLocalXlsx(new Uint8Array(await file.arrayBuffer()), { limits: {
        maxArchiveBytes, maxTotalUncompressedBytes: 16 * 1024 * 1024, maxRowsPerWorksheet: 12000, maxCellsPerWorksheet: 160000,
      } });
      const { rows } = book.worksheets[0];
      if (titledFor(month, rows[0])) fill(monthSheet(rows));
      else setData({ source, basis: referenceRows(month, rows) });
    } catch {
      setProblem("无法读取。请选本月或上月完整薪资表（.xlsx，6 MB 以内），首张表须含教师分区。");
    } finally { setLoading(false); }
  };
  return { basis: data?.source === source ? data.basis : undefined, loading, problem, load,
    clear: () => { setData(undefined); setProblem(""); } };
}

async function loadGrades(month: string, items: Props["feed"]["items"], signal: AbortSignal): Promise<RosterResult> {
  const pupils = gradeQueries(items);
  if (!pupils.length) return { grades: new Map<string, string>(), reviews: new Map<string, string>() };
  const response = await fetch("/api/payroll/grades", { method: "POST", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month, pupils }) });
  if (!response.ok) throw new Error("grade_lookup_failed");
  const data = await response.json();
  return { grades: gradeResponse(month, pupils, data), reviews: gradeReviewLabels(pupils, data.reviews),
    readAt: readTime.format(new Date()) };
}

type RosterResult = { readAt?: string; grades?: Map<string, string>; reviews?: Map<string, string> };
// The roster holds today's grades only, so older months must not use it.
function rosterMonth({ state, month }: Props["feed"]) {
  const today = melbourneHourDate().slice(0, 7);
  return state === "complete" && [today, previous(today)].includes(month);
}

function useRoster(feed: Props["feed"], source: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<RosterResult & { id: string }>();
  const { month, items } = feed;
  const active = rosterMonth(feed);
  const id = active ? JSON.stringify([source, attempt]) : "";
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 75000);
    let current = true;
    void loadGrades(month, items, controller.signal).then((lookup) => {
      if (current) setResult({ id, ...lookup });
    }).catch(() => { if (current) setResult({ id }); }).finally(() => clearTimeout(timeout));
    return () => { current = false; clearTimeout(timeout); controller.abort(); };
  }, [id, month, items]);
  const resolved = active && result?.id === id;
  const { grades, reviews, readAt }: RosterResult = resolved ? result : {};
  return { loading: active && !resolved, grades, reviews, readAt, failed: resolved && !grades, retry: () => setAttempt((n) => n + 1) };
}

function useFill(props: Props, groups: Group[] | null, setError: (text: string) => void, changePage: (n: number) => void) {
  const { history, feed } = props;
  const suggested = useMemo(() => suggestedDrafts(groups ?? [], { history, feed }), [groups, history, feed]);
  const fill = (drafts: Drafts) => {
    setError(drafts.size ? "" : "没有可带入的空白项。");
    if (!drafts.size) return;
    changePage(1);
    props.setState({ stamp: props.stamp, edits: drafts });
  };
  const fillMonth = (sheet: MonthSheet) => {
    const open = new Set(groups?.filter((group) => canFill(group, props)).map((group) => group.id));
    const drafts = new Map([...monthDrafts(groups ?? [], sheet)].filter(([id]) => open.has(id)));
    fill(withRosterGrades((groups ?? []).filter((group) => open.has(group.id)), drafts));
  };
  // A file read may finish after the month or view changed; only the sheet still on screen may receive it.
  const receive = useRef<((sheet: MonthSheet) => void) | null>(null);
  useEffect(() => {
    receive.current = fillMonth;
    return () => { receive.current = null; };
  });
  return { suggested, fill, receiveMonth: (sheet: MonthSheet) => receive.current?.(sheet) };
}

function useRates() {
  const [aud, setAud] = useState("");
  const [nzd, setNzd] = useState("");
  const { rates, error: rateError } = rateInfo(aud, nzd);
  return { aud, setAud, nzd, setNzd, rates, rateError };
}

function useSheet(props: Props) {
  const { feed, rows, teachers, history, students, state: { edits, stamp }, busy } = props;
  const source = JSON.stringify([feed.month, feed.revision, feed.projectionRevision, props.operator]);
  const refs = useReferences(feed.month, source);
  const roster = useRoster(feed, source);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [focus, setFocus] = useState<SheetFocus>();
  const exchange = useRates();
  const { rates } = exchange;
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const groups = useMemo(() => prepareGroups({ feed, rows, teachers, history, students }, refs.basis, roster.grades),
    [feed, rows, teachers, history, students, refs.basis, roster.grades]);
  const list = groups ?? [];
  const stale = edits.size > 0 && stamp !== props.stamp;
  const blocked = busy || saving || stale || refs.loading;
  const { matched, visible } = sheetViews(list, edits, rates, query, filter, focus);
  const pages = Math.max(1, Math.ceil(visible.length / perPage));
  const current = Math.min(pages, page);
  const displayed = visible.slice((current - 1) * perPage, current * perPage);
  const changePage = (n: number) => { setFocus(undefined); setPage(n); };
  const reset = () => { props.setState({ stamp: "", edits: new Map() }); setError(""); setFocus(undefined); };
  const update = (id: string, draft: SheetDraft | null, details: Detail[], value: Partial<SheetDraft>) => {
    if (!draft || blocked) return;
    setFocus({ teacher: id, keys: new Set(details.map((d) => d.sourceKey)) });
    setError("");
    props.setState({ stamp: props.stamp, edits: new Map(edits).set(id, { ...draft, ...value }) });
  };
  const { suggested, fill, receiveMonth } = useFill(props, groups, setError, changePage);
  const importFile = (file: File) => refs.load(file, receiveMonth);
  const save = async () => {
    if (blocked || !edits.size || !feed.revision || !feed.projectionRevision) return;
    const version = { month: feed.month, sourceRevision: feed.revision, sourceProjectionRevision: feed.projectionRevision, teacherRevisions: feed.teacherRevisions, operator: props.operator };
    setSaving(true);
    try {
      await props.save((current) => salaryChanges(list, edits, current, version));
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存未完成，请重新核对。");
    } finally {
      setSaving(false);
    }
  };
  const uses = (currency: string) => list.some((g) => (edits.get(g.id) ?? g.draft)?.currency === currency);
  return { groups, edits, query, setQuery, matched, visible, changePage, filter, setFilter, ...exchange, uses,
    save, refs, roster, error: error || refs.problem, saving, blocked, reset, stale, displayed, current, pages, update,
    suggested, fill, importFile };
}

function GradeStatus({ ctx, disabled }: { ctx: ReturnType<typeof useSheet>; disabled: boolean }) {
  const { roster } = ctx;
  if (roster.loading) return <small role="status">正在读取年级…</small>;
  if (roster.failed) return <small role="alert" className={styles.missing}>年级读取失败<button className="text-button" type="button"
    disabled={disabled} onClick={roster.retry}>重试</button></small>;
  if (roster.readAt) return <small role="status">腾讯年级 {roster.readAt} <button className="text-button" type="button"
    disabled={disabled} onClick={roster.retry}>重新读取</button></small>;
  return null;
}
function ApplyAll({ ctx, disabled }: { ctx: ReturnType<typeof useSheet>; disabled: boolean }) {
  const { suggested, edits, fill } = ctx;
  if (!suggested.size || edits.size) return null;
  return <button type="button" className="secondary-button" disabled={disabled} onClick={() => fill(suggested)}>全部采用参考 ({suggested.size})</button>;
}
function ReferencePicker({ ctx }: { ctx: ReturnType<typeof useSheet> }) {
  const file = useRef<HTMLInputElement>(null);
  const { refs, blocked, edits, groups } = ctx;
  const disabled = blocked || ctx.roster.loading || edits.size > 0;
  const matches = groups?.filter((group) => group.suggestion?.currency).length ?? 0;
  const prices = groups?.reduce((n, group) => n + (group.suggestion?.rates.size ?? 0), 0) ?? 0;
  return <>
    <GradeStatus ctx={ctx} disabled={disabled} />
    <input hidden ref={file} type="file" accept=".xlsx" aria-label="选择薪资表" onChange={(e) => {
      const item = e.target.files?.[0];
      e.target.value = "";
      if (item && !disabled) void ctx.importFile(item);
    }} />
    <button type="button" disabled={disabled} className="secondary-button" title="本月表：带入空白的地区、时薪、年级、分层和收款资料。上月表：仅作参考。文件不上传，核对后再保存。"
      onClick={() => file.current?.click()}>{refs.loading ? "正在匹配…" : "导入薪资表"}</button>
    <ApplyAll ctx={ctx} disabled={disabled} />
    {refs.basis && <button type="button" className="text-button" disabled={disabled} onClick={refs.clear}>移除参考</button>}
    {(refs.basis || matches > 0) && <small role="status">{matches} 位有地区参考，{prices} 条有时薪参考</small>}
  </>;
}

function SheetToolbar({ ctx, props }: { ctx: ReturnType<typeof useSheet>; props: Props }) {
  const { groups, edits, query, setQuery, changePage, save, saving, blocked, reset, rates, rateError, aud, setAud, nzd, setNzd, uses } = ctx;
  if (!groups) return null;
  const disabled = [blocked, ctx.roster.loading, !props.canExport, !!edits.size, !!rateError].some(Boolean);
  const dirty = edits.size > 0;
  return (<div className={styles.toolbar}>
      <SheetSearch value={query} set={(value) => { setQuery(value); changePage(1); }} />
      <ReferencePicker ctx={ctx} />
      <div className={styles.spacer} />
      <div className={styles.rates} role="group" aria-label="本次导出汇率">
        <Exchange code="AUD" value={aud} set={setAud} required={uses("AUD")} />
        <Exchange code="NZD" value={nzd} set={setNzd} required={uses("NZD")} />
      </div>
      {dirty && <button type="button" className="text-button" disabled={saving} onClick={reset}>放弃修改</button>}
      <button type="button" className={dirty ? "primary-button" : "secondary-button"} disabled={blocked || !dirty} onClick={() => void save()}>
        <Save size={16} />{saving ? "保存中…" : `保存修改${dirty ? ` (${edits.size})` : ""}`}</button>
      <button type="button" className={dirty ? "secondary-button" : "primary-button"} disabled={disabled}
        onClick={() => props.exportSheet(rates, reviewFlags(groups, rates))}>
        <Download size={16} />{props.feed.provisional ? "导出月中核对 Excel" : "导出整月 Excel"}</button>
    </div>);
}

function SheetAlert({ stale, error, rateError }: { stale: boolean; error: string; rateError: string }) {
  if (!stale && !error && !rateError) return null;
  return <p role="alert" className={styles.alert}>{stale ? "资料已更新。请先核对并放弃旧修改，再重新填写。" : error || rateError}</p>;
}

export default function PayrollSheet(props: Props) {
  const ctx = useSheet(props);
  const viewport = useSheetViewport(ctx.filter, ctx.query, ctx.current, !ctx.visible.length);
  const { groups, edits, visible, changePage, blocked, displayed, current, pages, update } = ctx;
  if (!groups) return <div className="form-notice" role="alert">
    课时有重复或月份不符，请先核对来源。
    {edits.size > 0 && <button type="button" className="text-button" disabled={ctx.saving} onClick={ctx.reset}>放弃修改</button>}
  </div>;
  const disableActions = blocked || !!edits.size;
  const coverage = props.feed.state === "complete" ? branchCoverage(props.feed.items) : null;
  return <section className={styles.sheet} aria-label="教师薪资工作表">
    <SheetToolbar ctx={ctx} props={props} />
    <div className={styles.meta}>
      <IssueFilters ctx={ctx} />
      <div className={styles.spacer} />
      {coverage && <span className={styles.missing}>{coverage}</span>}
      <span role="status">{visible.reduce((n, item) => n + item.details.length, 0)} 条明细 · 截至 {props.feed.dataThrough}{props.feed.provisional ? "（月中，暂不能锁定）" : ""}</span>
    </div>
    <SheetAlert {...ctx} />
    {visible.length ? <div ref={viewport} className={styles.viewport} role="region" aria-label="薪资明细，可横向滚动" tabIndex={0}>
      <table onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement) || event.nativeEvent.isComposing) return;
        event.preventDefault();
        const inputs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input:enabled,select:enabled"));
        inputs[inputs.indexOf(event.target) + (event.shiftKey ? -1 : 1)]?.focus();
      }}>
        <colgroup>{widths.map((width, i) => <col key={i} style={{ width }} />)}</colgroup>
        <thead><tr>{headers.map((label, i) => <th key={i} scope="col">{label}</th>)}</tr></thead>
        <GradeReviews.Provider value={ctx.roster.reviews}>
          {displayed.map(({ group, draft, details, number }) => <TeacherRows key={group.id} group={group} draft={draft}
            details={details} number={number} actions={sheetActions(props, group, disableActions)} dirty={edits.has(group.id)}
            readOnly={blocked || group.row?.status === "已锁定"} update={(patch) => update(group.id, draft, details, patch)} />)}
        </GradeReviews.Provider>
      </table>
    </div> : <p className={styles.empty}>没有符合条件的明细</p>}
    {pages > 1 && <footer className={styles.meta}>
      <div className={styles.spacer} />
      <button type="button" className="secondary-button" onClick={() => changePage(current - 1)} disabled={current === 1}>上一页</button>
      <span>{current} / {pages}</span>
      <button type="button" className="secondary-button" onClick={() => changePage(current + 1)} disabled={current === pages}>下一页</button>
    </footer>}
  </section>;
}
