"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, Filter, Save, Search } from "lucide-react";
import { completeHourGroups, completeHourRecords, payrollStudentDetails } from "@/lib/payroll-complete-hours";
import { commitSheetEdits, conversionRates, initialSheetDraft, issueLabels, sheetIssues, sheetSelection, validSheetRate,
  type SheetDraft, type SheetFocus, type SheetVersion } from "@/lib/payroll-sheet-editor";
import { payrollSettlement } from "@/lib/payroll-settlement";
import type { PayrollTeacher } from "@/lib/payroll-branch-review";
import type { SalaryRates, SalaryReview } from "@/lib/payroll-export";
import type { JiaowubaoCompletedLessonFeed } from "./jiaowubao-completed-month-evidence";
import type { PayrollDisplayRow, PayrollRow } from "./operations-client";
import styles from "./payroll-sheet.module.css";

const ReadOnly = createContext(false);

function SheetInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const locked = useContext(ReadOnly);
  return <input {...props} disabled={locked || props.disabled} />;
}

type Drafts = Map<string, SheetDraft>;
export type SheetState = { stamp: string; edits: Drafts };
type Props = {
  feed: JiaowubaoCompletedLessonFeed; rows: PayrollDisplayRow[]; teachers: PayrollTeacher[]; operator: string;
  state: SheetState; stamp: string; setState: (state: SheetState) => void;
  canExport: boolean; busy: boolean; exportSheet: (rates: SalaryRates, review: SalaryReview) => void;
  save: (updater: (rows: PayrollRow[]) => PayrollRow[]) => Promise<void>;
  edit: (row: PayrollDisplayRow, options: { blocked: boolean }) => ReactNode; lock: (row: PayrollDisplayRow) => void;
  block: (row: PayrollDisplayRow) => string | null;
};
const currencies = { CNY: "国内 · CNY", AUD: "澳洲 · AUD", NZD: "新西兰 · NZD" };
const price = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const perPage = 12;

function sourceBlocked(row: PayrollDisplayRow | undefined, feed: Props["feed"]) {
  return !row || !!row.paymentReviewOnly || row.source !== "jiaowubao-completed-lessons" || row.sourceHours == null
    || row.sourceRevision !== feed.revision || row.sourceProjectionRevision !== feed.projectionRevision;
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
    const detail = payrollStudentDetails(records).map((student) => ({ ...student,
      excluded: Boolean(branch && student.group.some((event) => event.lessons.some((l) => !branch.keys.has(l.sourceKey)))),
      ambiguous: student.group.some((event) => event.issues.some((issue) => /姓名|身份|冲突|未分配|缺少学生|异常/u.test(issue))),
    }));
    const source = sourceBlocked(row, feed);
    const draft = row && !source ? initialSheetDraft(row) : null;
    return { id, row, detail, name, draft, branch, source };
  }).filter((group) => group.detail.length && group.row?.sourceHours !== 0);
}
type Group = ReturnType<typeof sheetGroups>[number];

function displayRows(group: Group, draft: SheetDraft | null, fx: SalaryRates) {
  return group.detail.map((item) => {
    const annotation = draft?.annotations.find((a) => a.sourceKey === item.sourceKey);
    const { grade = "", note = "" } = annotation ?? {};
    const issues = draft ? sheetIssues(draft, {
      source: item.excluded, branch: !!group.branch, excluded: group.branch?.excluded ?? 0, grade, fx,
    }) : ["source"];
    if (item.ambiguous && !issues.includes("source")) issues.push("source");
    return { ...item, id: group.id, issues, grade, note };
  });
}
// Export only issue codes from the entire worksheet. Never copy unsaved inputs or private draft values.
function reviewFlags(groups: Group[], rates: SalaryRates): SalaryReview {
  return new Map(groups.map((group) => [group.id, displayRows(group, group.draft, rates).map((item) => ({
    sourceKey: item.sourceKey, issues: item.issues,
    draft: !group.draft ? "absent" as const : item.excluded ? "excluded" as const : "included" as const,
  }))]));
}

type Detail = ReturnType<typeof displayRows>[number];
type Update = (value: Partial<SheetDraft>) => void;

function salaryChanges(groups: Group[], drafts: Drafts, rows: PayrollRow[], version: SheetVersion) {
  const edits = Array.from(drafts, ([key, draft]) => {
    const group = groups.find((g) => g.id === key);
    if (!group?.row || !group.draft) throw new Error("薪资来源有变化，请重新核对。");
    const { sourceIndex, viewKey, paymentReviewOnly, ...original } = group.row;
    if (!viewKey || paymentReviewOnly) throw new Error("请先核对来源。");
    return { sourceIndex, original, draft, branchRequired: !!group.branch, excluded: group.branch?.excluded ?? 0 };
  });
  return commitSheetEdits(rows, edits, version);
}

function fieldProps(label: string, value: string, change: (value: string) => void, problem = false) {
  return { "aria-label": label, "aria-invalid": problem, title: problem ? `${label} · 待核对` : label,
    placeholder: problem ? "待补" : "—", value, autoComplete: "off", onChange: (event: { target: { value: string } }) => change(event.target.value) };
}

function NoteCells({ draft, item, update }: { draft: SheetDraft; item: Detail; update: Update }) {
  const set = (field: "grade" | "note", value: string) => {
    const entry = { sourceKey: item.sourceKey, binding: item.binding, grade: item.grade, note: item.note, [field]: value };
    const annotations = draft.annotations.filter((a) => a.sourceKey !== item.sourceKey);
    if (entry.grade || entry.note) annotations.push(entry);
    update({ annotations });
  };
  return <>
    <td><SheetInput maxLength={48} {...fieldProps(`${item.name} 年级`, item.grade, (v) => set("grade", v), item.issues.includes("grade"))} /></td>
    <td><SheetInput maxLength={250} {...fieldProps(`${item.name} 薪资备注`, item.note, (v) => set("note", v))} /></td>
  </>;
}

function BankFields({ draft, update, span }: { draft: SheetDraft; update: Update; span: number }) {
  const domestic = draft.currency === "CNY";
  const account = <SheetInput key="account" type="text" className={styles.account} maxLength={100} {...fieldProps("收款账号", draft.bankAccount,
    (bankAccount) => update({ bankAccount }), Boolean(draft.currency && !draft.bankAccount.trim()))} />;
  const bank = draft.currency === "AUD"
    ? <SheetInput key="bsb" maxLength={20} {...fieldProps("BSB", draft.bankBsb, (bankBsb) => update({ bankBsb }), !draft.bankBsb.trim())} />
    : <SheetInput key="bank" maxLength={100} {...fieldProps("开户行", draft.bankName, (bankName) => update({ bankName }), domestic && !draft.bankName.trim())} />;
  return <>
    <td rowSpan={span}><label>{domestic ? "银行账号" : draft.currency === "AUD" ? "BSB" : "开户行"}{domestic ? account : bank}</label></td>
    <td rowSpan={span}><label>{domestic ? "开户行" : "收款账号"}{domestic ? bank : account}</label></td>
  </>;
}

function TeacherFields({ draft, group, issues, update, span }: { draft: SheetDraft; group: Group; issues: string[]; update: Update; span: number }) {
  return <>
    <td rowSpan={span}><SheetInput maxLength={80} {...fieldProps("薪资分层", draft.tier, (tier) => update({ tier }), issues.includes("tier"))} /></td>
    <BankFields draft={draft} update={update} span={span} />
    <td rowSpan={span}><SheetInput maxLength={250} {...fieldProps("付款备注", draft.paymentNote, (paymentNote) => update({ paymentNote }))} /></td>
    <td rowSpan={span}>{group.branch ? group.branch.excluded ? <span className={styles.flag}>另有 {group.branch.excluded} 节待核</span> : <>
      <SheetInput maxLength={80} {...fieldProps("授课分校", draft.branch, (branch) => update({ branch, verified: false }), issues.includes("branch"))} />
      <label className={styles.verify}><SheetInput type="checkbox" checked={draft.verified} disabled={!draft.branch.trim()}
        onChange={(event) => update({ verified: event.target.checked })} />已核实 {group.branch.candidates} 节</label>
    </> : "已匹配"}</td>
  </>;
}

function SelectTeacher({ groups, selected, set }: { groups: Group[]; selected: string; set: (id: string) => void }) {
  return <label className={styles.picker}><Search size={14} aria-hidden />
    <select aria-label="筛选老师" value={selected} onChange={(event) => set(event.target.value)}>
      <option value="">全部老师</option>
      {groups.map(({ name, id }, index) => <option key={id} value={id}>{name} · {index + 1}</option>)}
    </select>
  </label>;
}

function Exchange({ code, value, set, required }: { code: string; value: string; set: (value: string) => void; required: boolean }) {
  return <label className={styles.exchange}>{code} → CNY<input inputMode="decimal" maxLength={13}
    {...fieldProps(`${code} 兑人民币汇率`, value, set, required && !value.trim())} placeholder="汇率" /></label>;
}

function gridStatus(row: PayrollDisplayRow | undefined, dirty: boolean, issues: string[]) {
  if (!row || row.paymentReviewOnly) return "来源待核";
  if (dirty) return "未保存";
  if (row.status === "已锁定") return row.status;
  return issues.length ? "待核对" : row.status;
}

function NameCell({ number, draft, group, span, update, dirty, issues, actions }: {
  number: number; draft: SheetDraft | null; group: Group; span: number; update: Update; dirty: boolean; issues: string[]; actions: ReactNode;
}) {
  return <th rowSpan={span} scope="rowgroup">
    <div className={styles.identity}><small>{number}</small>{draft ? <SheetInput maxLength={100} {...fieldProps("教师姓名", draft.teacherName,
      (teacherName) => update({ teacherName }), issues.includes("name"))} /> : <strong>{group.name}</strong>}</div>
    <div className={styles.status}><span>{gridStatus(group.row, dirty, issues)}</span>{actions}</div>
  </th>;
}

function RateCells({ draft, update, span, issues, readOnly }: {
  draft: SheetDraft; update: Update; span: number; issues: string[]; readOnly: boolean;
}) {
  return <>
    <td rowSpan={span}><SheetInput inputMode="decimal" maxLength={12} {...fieldProps("本月时薪", draft.rate, (rate) => update({ rate }), issues.includes("rate"))} /></td>
    <td rowSpan={span}><select disabled={readOnly} aria-label="结算地区与币种" value={draft.currency} aria-invalid={issues.includes("currency")}
      onChange={(event) => update({ currency: event.target.value as SheetDraft["currency"], bankAccount: "", bankName: "", bankBsb: "" })}>
      <option value="" disabled>待选择</option>{Object.entries(currencies).map(([code, label]) => <option value={code} key={code}>{label}</option>)}
    </select>{issues.includes("fx") && <small className={styles.flag}>缺汇率</small>}</td>
  </>;
}

function show(v?: number | null) {
  return v == null ? "—" : price.format(v);
}

function Learner({ item, source }: { item: Detail; source: boolean }) {
  return <>
    <td className={item.issues.includes("source") ? styles.flag : ""}>{item.name.replaceAll("（关联待核对）", "")}
      {item.excluded ? <small>未计入草稿</small> : item.ambiguous || source ? <small>来源待核对</small> : null}</td>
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

function subtotal(item: Detail, rate?: number) {
  return show(item.excluded || !rate || item.hours === null ? null : item.hours * rate);
}

function teacherProjection(row: Group["row"], draft: SheetDraft | null) {
  const rate = draft && validSheetRate(draft.rate) ? Number(draft.rate) : undefined;
  const settlement = row && rate && draft?.currency ? payrollSettlement(row.sourceHours ?? -1, rate, row.hourAdjustment) : null;
  return { rate, settlement };
}

function TeacherRows({ group, draft, details, number, actions, update, dirty, readOnly }: {
  group: Group; draft: SheetDraft | null; details: Detail[]; number: number; actions: ReactNode; update: Update; dirty: boolean; readOnly: boolean;
}) {
  const span = details.length;
  const issues = Array.from(new Set(details.flatMap((item) => item.issues)));
  const row = group.row;
  const { rate, settlement } = teacherProjection(row, draft);
  const priced = { span, update, issues };
  const previewRate = settlement ? rate : undefined;
  return <ReadOnly.Provider value={readOnly}><tbody aria-label={group.name} data-readonly={readOnly || undefined}>
    {details.map((item, i) => <tr key={item.sourceKey ?? i}>
      {!i && <NameCell {...priced} number={number} draft={draft} dirty={dirty} actions={actions} group={group} />}
      <Learner item={item} source={!draft} />
      {!draft ? <td colSpan={12} className={styles.flag}>仅列来源课时，需核对教师身份或课节资料</td> : <>
        {!i && <RateCells {...priced} draft={draft} readOnly={readOnly} />}
        <td className={styles.number}>{subtotal(item, previewRate)}</td>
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
function prepareGroups(props: Pick<Props, "feed" | "rows" | "teachers">) {
  try {
    return sheetGroups(props.feed, props.rows, props.teachers);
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

function selection(groups: Group[], edits: Drafts, fx: SalaryRates, teacher: string, filter: string, focus?: SheetFocus) {
  return groups.map((group, i) => {
    const draft = edits.get(group.id) ?? group.draft;
    const items = displayRows(group, draft, fx);
    const details = sheetSelection(items, teacher, filter, focus);
    return { group, draft, details, number: i + 1 };
  }).filter((entry) => entry.details.length);
}

const issueColumn: Record<string, number> = { rate: 3, currency: 4, grade: 8, tier: 10, bank: 11, branch: 14 };

function useSheetViewport(filter: string, teacher: string, page: number, empty: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pane = viewport.current;
    if (!pane) return;
    const col = pane.querySelectorAll("thead th")[issueColumn[filter]] as HTMLElement | undefined;
    pane.scrollLeft = col ? Math.max(0, col.offsetLeft - widths[0] - 12) : 0;
    pane.scrollTop = 0;
  }, [filter, teacher, page, empty]);
  return viewport;
}

function useSheet(props: Props) {
  const { feed, rows, teachers, state: { edits, stamp }, busy } = props;
  const [teacher, setTeacher] = useState("");
  const [filter, setFilter] = useState("");
  const [focus, setFocus] = useState<SheetFocus>();
  const [aud, setAud] = useState("");
  const [nzd, setNzd] = useState("");
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const groups = useMemo(() => prepareGroups({ feed, rows, teachers }), [feed, rows, teachers]);
  const list = groups ?? [];
  const { rates, error: rateError } = rateInfo(aud, nzd);
  const stale = edits.size > 0 && stamp !== props.stamp;
  const blocked = busy || saving || stale;
  const visible = selection(list, edits, rates, teacher, filter, focus);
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
  const save = async () => {
    if (blocked || !edits.size || !feed.revision || !feed.projectionRevision) return;
    const version = { month: feed.month, sourceRevision: feed.revision, sourceProjectionRevision: feed.projectionRevision, operator: props.operator };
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
  return { groups, edits, teacher, setTeacher, visible, changePage, filter, setFilter, aud, setAud, nzd, setNzd, uses,
    save, error, saving, blocked, reset, stale, rates, rateError, displayed, current, pages, update };
}

function SheetToolbar({ ctx, props }: { ctx: ReturnType<typeof useSheet>; props: Props }) {
  const { groups, edits, teacher, setTeacher, changePage, filter, setFilter, save, saving, blocked, reset, rates, rateError } = ctx;
  if (!groups) return null;
  const disabled = [blocked, !props.canExport, !!edits.size, !!rateError].some(Boolean);
  return (<div className={styles.toolbar}>
      <SelectTeacher groups={groups} selected={teacher} set={(id) => { setTeacher(id); changePage(1); }} />
      <label className={styles.picker}><Filter size={14} aria-hidden /><select aria-label="筛选问题单元格" value={filter}
        onChange={(e) => { setFilter(e.target.value); changePage(1); }}>
        <option value="">全部明细</option><option value="issues">只看问题格</option>
        {Object.entries(issueLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label>
      {(filter || teacher) && <button type="button" className="text-button" onClick={() => { setFilter(""); setTeacher(""); changePage(1); }}>清除筛选</button>}
      <div className={styles.spacer} />
      {edits.size > 0 && <button type="button" className="text-button" disabled={saving} onClick={reset}>放弃修改</button>}
      <button type="button" className="secondary-button" disabled={blocked || !edits.size} onClick={() => void save()}>
        <Save size={16} />{saving ? "保存中…" : `保存修改${edits.size ? ` (${edits.size})` : ""}`}</button>
      <button type="button" className="primary-button" disabled={disabled}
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
  const viewport = useSheetViewport(ctx.filter, ctx.teacher, ctx.current, !ctx.visible.length);
  const { groups, edits, visible, changePage, aud, setAud, nzd, setNzd, uses, blocked, displayed, current, pages, update } = ctx;
  if (!groups) return <div className="form-notice" role="alert">
    课时有重复或月份不符，请先核对来源。
    {edits.size > 0 && <button type="button" className="text-button" disabled={ctx.saving} onClick={ctx.reset}>放弃修改</button>}
  </div>;
  const disableActions = blocked || !!edits.size;
  return <section className={styles.sheet} aria-label="教师薪资工作表">
    <SheetToolbar ctx={ctx} props={props} />
    <div className={styles.meta}>
      <span role="status">{visible.length} / {groups.length} 位老师 · {visible.reduce((n, item) => n + item.details.length, 0)} 条明细</span>
      <span>{props.feed.provisional ? "月中仅核对课时，整月更新后可锁定" : "未锁定只导出课时"}</span>
      <div className={styles.spacer} />
      <span>本次导出汇率</span>
      <Exchange code="AUD" value={aud} set={setAud} required={uses("AUD")} />
      <Exchange code="NZD" value={nzd} set={setNzd} required={uses("NZD")} />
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
        {displayed.map(({ group, draft, details, number }) => <TeacherRows key={group.id} group={group} draft={draft}
          details={details} number={number} actions={sheetActions(props, group, disableActions)} dirty={edits.has(group.id)}
          readOnly={blocked || group.row?.status === "已锁定"} update={(patch) => update(group.id, draft, details, patch)} />)}
      </table>
    </div> : <p className={styles.empty}>没有符合条件的明细</p>}
    <footer className={styles.meta}>
      <span>黄色为待核对项 · 时薪适用于该老师当月全部课时</span><div className={styles.spacer} />
      <button type="button" className="secondary-button" onClick={() => changePage(current - 1)} disabled={current === 1}>上一页</button>
      <span>{current} / {pages}</span>
      <button type="button" className="secondary-button" onClick={() => changePage(current + 1)} disabled={current === pages}>下一页</button>
    </footer>
  </section>;
}
