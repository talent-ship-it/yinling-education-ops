import { monthlyHourCoverage } from "@/lib/monthly-hour-period";
import { payrollStudentDetails } from "./payroll-complete-hours";
import { payrollBranchDrafts } from "./payroll-branch-review";
import { teacherSalarySheet } from "./payroll-teacher-sheet";
import { format as f } from "./payroll-sheet-format";
import { confirmedZeroRate, issueLabels, rosterTestAccount, validSheetRate } from "./payroll-sheet-editor";
import { detailPrice, detailRatesMatch, payrollSettlement, validDetailRates } from "@/lib/payroll-settlement";
import type { PayrollExportRow, PayrollWorkbookExport, SalaryPreview } from "@/lib/payroll-export";
import { branchCoverage, completeHourAttendance, completeHourGroups, completeHourRecords, completeHourSum, missingBranchIssue, type CompleteHourRecord } from "@/lib/payroll-complete-hours";

type Value = string | number | null;
type Cell = Readonly<{ value: Value; style: number; formula?: string }>;
type Sheet = { name: string; rows: Cell[][]; widths: number[]; merges?: string[]; printA4?: boolean; rowHeights: Map<number, number> };
const cell = (value: Value, style = typeof value === "number" ? 19 : 18): Cell => ({ value, style });
const hours = (value: number | null, style = 16) => cell(value === null ? "待核对" : Math.abs(value) > 1_000_000_000_000 ? String(value) : value, style);
function total(records: readonly CompleteHourRecord[]) {
  const credits = records.filter((record) => record.credit);
  return credits.length ? completeHourSum(credits.map((record) => record.hours)) : null;
}
function count(records: readonly CompleteHourRecord[]) {
  const credits = records.filter((record) => record.credit);
  return new Set(credits.map((record) => record.eventKey)).size;
}
const issues = (records: readonly CompleteHourRecord[], branchReviewed = false) => [...new Set(records.flatMap((record) => record.issues))]
  .filter((issue) => !branchReviewed || issue !== missingBranchIssue).join("；");
const header = (labels: string[], style = 1) => labels.map((label) => cell(label, style));

function fitRows(rows: Cell[][], widths: number[], minimum = 22) {
  return new Map(rows.map((row, index) => {
    const lines = row.map((item, column) => String(item.value ?? "").split("\n").reduce((sum, part) => {
      const length = [...part].reduce((size, character) => size + (/[^\x00-\xff]/u.test(character) ? 2 : 1), 0);
      return sum + Math.max(1, Math.ceil(length / Math.max(1, widths[column] - 2)));
    }, 0));
    return [index + 1, Math.min(409.5, Math.max(minimum, Math.max(...lines, 1) * 14 + 4))];
  }));
}

function teacherGroups(records: CompleteHourRecord[]) {
  return completeHourGroups(records, (record) => record.teacherKey).sort((a, b) =>
    (total(b) ?? -Infinity) - (total(a) ?? -Infinity) || a[0].teacherName.localeCompare(b[0].teacherName));
}

function mainSheet(groups: CompleteHourRecord[][], year: number, month: number): Sheet {
  const rows: Cell[][] = [
    [cell(`${year}年${month}月教务宝课时表`, 2)],
    [cell("教务宝教师课时（完整学生明细，含试听学员）", 3)],
    header(["序号", "教师姓名", "学生姓名", "课时（小时）", "课时费单价（小时）", "合计（待补费率）", "老师总课时（小时）", "老师总薪资（待补）", "老师薪资备注"], 4),
  ];
  groups.forEach((records, index) => {
    const students = completeHourGroups(records, (record) => JSON.stringify([record.studentKey, record.trial])).sort((a, b) =>
      (total(b) ?? -Infinity) - (total(a) ?? -Infinity) || a[0].studentName.localeCompare(b[0].studentName));
    const color = 8 + (index % 3) * 2;
    const note = [`课节 ${count(records) || "待核对"}`, completeHourAttendance(records), `试听 ${count(records.filter((record) => record.trial))}`, issues(records)].filter(Boolean).join("；");
    students.forEach((student, studentIndex) => {
      const first = studentIndex === 0;
      rows.push([
        cell(first ? index + 1 : null, color), cell(first ? records[0].teacherName : null, color),
        cell(student[0].studentName, color + 1), hours(total(student), 6), cell(null, 5), cell(null, 5),
        first ? hours(total(records), 7) : cell(null, 5), cell(null, 5), cell(first ? note : null, 14),
      ]);
    });
  });
  const widths = [8, 21, 26, 14, 18, 18, 18, 18, 36];
  const rowHeights = fitRows(rows, widths);
  rowHeights.set(1, 42); rowHeights.set(2, 30); rowHeights.set(3, 32);
  return { name: "Sheet1", rows, widths, merges: ["A1:I1", "A2:I2"], rowHeights };
}

const salaryRegions = [
  ["CNY", "国内", "银行卡号", "开户行"], ["AUD", "澳洲", "BSB", "ACC"], ["NZD", "新西兰", "银行名称", "账户信息"],
] as const;

// Formula text is built only from fixed cell references. All user data stays in
// inline strings, including names, bank fields, and reasons starting with '='.
function calculated(formula: string, value: number | string, style = 20): Cell {
  return { formula, value, style: typeof value === "string" ? 7 : style };
}

function salaryRoleIsComplete(record: CompleteHourRecord) {
  return record.credit && record.hours !== null && record.hours >= 0
    && record.studentKey !== "unallocated" && record.lessons.length > 0;
}

function salaryLockMatches(row: PayrollExportRow, testAccount: boolean) {
  const { hourlyRate: rate } = row;
  return row.status === "已锁定" && row.lockedBy?.trim() && row.lockedAt && row.teacherId && rate !== undefined
    && (rate > 0 || (testAccount && confirmedZeroRate({ ...row, rateRange: [rate] }))) && row.teacherKey === `internal:${row.teacherId}`;
}

function agreesWithPayroll(settled: ReturnType<typeof payrollSettlement>, row: PayrollExportRow) {
  return settled?.hours === row.payrollHours && settled.amount === row.amount;
}

function checkDetailPricing(row: PayrollExportRow, records: CompleteHourRecord[]) {
  if (row.detailRates && (!validDetailRates(row.detailRates, row.lines) || !detailRatesMatch(row.detailRates, payrollStudentDetails(records)))) {
    throw new Error("明细时薪与老师课时不一致，请重新核对。");
  }
}

function checkedSalary(row: PayrollExportRow | undefined, records: CompleteHourRecord[], testAccount: boolean) {
  if (!row || row.paymentMode === "review_only") return null;
  const source = total(records);
  const rate = row.hourlyRate;
  if (!salaryLockMatches(row, testAccount)) throw new Error("工资导出需要核实老师身份及锁定记录。");
  if (rate === undefined || source === null || source !== row.sourceHours || !records.every(salaryRoleIsComplete)) {
    throw new Error("工资导出需要已锁定的老师和完整课时。");
  }
  checkDetailPricing(row, records);
  const settlement = payrollSettlement(source, rate, row.hourAdjustment, row.detailRates);
  if (!agreesWithPayroll(settlement, row)) {
    throw new Error("计薪课时或薪资不一致，请重新核对。");
  }
  return { ...row, hourlyRate: rate, unpaid: rate === 0 };
}

const missing = "缺少数据";
export type SalaryTeacher = ReturnType<typeof salaryTeachers>[number];
type SalaryPay = NonNullable<SalaryTeacher["pay"]>;

function checkPreviewText({ tier = "", grade = "" }: SalaryPreview) {
  if (tier.length > 80 || grade.length > 48) throw new Error("预填资料过长，请重新核对。");
}
function previewFields(value: SalaryPreview | undefined, testAccount: boolean): SalaryPreview | undefined {
  if (!value) return;
  checkPreviewText(value);
  const { currency, rate, tier, grade, reference } = value;
  const priced = rate === undefined || (currency && (validSheetRate(String(rate)) || (testAccount && rate === 0)));
  if (!priced || (currency && !salaryRegions.some(([code]) => code === currency))) throw new Error("预填资料无效，请重新核对。");
  return { currency, rate, tier, grade, reference, gradeReference: value.gradeReference };
}

function canPreview(row?: PayrollExportRow) {
  return Boolean(row?.teacherId && row.teacherKey === `internal:${row.teacherId}`);
}
function salaryTeachers(input: PayrollWorkbookExport, groups: CompleteHourRecord[][]) {
  const drafts = payrollBranchDrafts(input.evidence!.lessons, input.evidence!.schedules);
  const byTeacher = new Map(input.rows.map((row) => [row.teacherKey, row]));
  const teachers = groups.map((records) => {
    const row = byTeacher.get(records[0].teacherKey);
    byTeacher.delete(records[0].teacherKey);
    const testAccount = rosterTestAccount(row?.teacherId, input.evidence!.lessons, input.evidence!.schedules);
    const pay = checkedSalary(row, records, testAccount);
    const draft = row?.teacherId ? drafts.get(row.teacherId) : undefined;
    const details = payrollStudentDetails(records, draft?.candidates ? draft.keys : undefined);
    const flags = input.review?.get(records[0].teacherKey);
    const eligible = !pay && canPreview(row);
    const students = details.map(({ name, hours, sourceKey, group, excluded }, index) => {
      const flag = flags?.[index];
      const included = eligible && !excluded && sourceKey && flag?.sourceKey === sourceKey && flag.draft === "included";
      return { name, hours, sourceKey, excluded, note: issues(group, Boolean(pay?.branchReview)),
        preview: included ? previewFields(flag.preview, testAccount) : undefined };
    });
    return { key: records[0].teacherKey, name: pay?.teacherName ?? records[0].teacherName, students, pay };
  }).filter((teacher) => teacher.students.length > 0 && teacher.pay?.payrollHours !== 0);
  if ([...byTeacher.values()].some((row) => row.paymentMode === "payable" || (row.sourceHours ?? 0) > 0)) {
    throw new Error("缺少老师角色课时。");
  }
  return teachers;

}

function salaryBankColumns(pay: SalaryPay) {
  if (pay.currency === "CNY") return [pay.bankAccount, pay.bankName];
  return [pay.currency === "AUD" ? pay.bankBsb : pay.bankName, pay.bankAccount];
}

function salaryLines(students: SalaryTeacher["students"], pay: SalaryPay) {
  return pay.hourAdjustment
    ? [...students, { name: "计薪课时调整", hours: pay.hourAdjustment.hours, note: pay.hourAdjustment.reason }]
    : students;
}

function lineAmount(n: number, unpaid: boolean, value: number) {
  return calculated(`IF(AND(COUNT(D${n}:E${n})=2,E${n}>${unpaid ? "=" : ""}0),D${n}*E${n},"${missing}")`, value);
}

function appendTeacherRows(rows: Cell[][], teacher: SalaryTeacher, pay: SalaryPay, index: number) {
  const { students, name } = teacher;
  const details = salaryLines(students, pay);
  const start = rows.length + 1;
  const end = start + details.length - 1;
  const color = 8 + ((index - 1) % 3) * 2;
  const [k, l] = salaryBankColumns(pay);
  const bank = (value?: string) => value?.trim() || pay.unpaid ? cell(value?.trim() || null, 14) : cell(missing, 7);
  for (const detail of details) {
    const n = rows.length + 1;
    const head = n === start;
    if (detail.hours === null) throw new Error("缺少计薪明细课时。");
    const price = detailPrice(pay, "sourceKey" in detail ? detail.sourceKey : undefined);
    const sub = Number((detail.hours * price).toFixed(6));
    const line = [cell(detail.name, color + 1), cell(detail.hours, 21), cell(price, 20),
      lineAmount(n, pay.unpaid, sub)];
    const note = cell([head && pay.branchReview ? `已核实分校 · ${pay.branchReview.branch}` : "", detail.note].filter(Boolean).join(" · ") || null, 14);
    if (!head) {
      rows.push([cell(null), cell(null), ...line, cell(null), cell(null), note]);
      continue;
    }
    const sum = (column: string, digits: number, value: number, style: number) => {
      const range = `${column}${start}:${column}${end}`;
      return calculated(`IF(COUNT(${range})=${details.length},ROUND(SUM(${range}),${digits}),"${missing}")`, value, style);
    };
    rows.push([cell(index, color), cell(name, color), ...line,
      sum("D", 4, pay.payrollHours, 21), sum("F", 2, pay.amount, 20), note,
      cell(pay.section, 14), bank(k), bank(l), cell(pay.paymentNote ?? null, 14)]);
  }
}

function appendSalaryRegion(rows: Cell[][], teachers: SalaryTeacher[], labels: typeof salaryRegions[number]) {
  const [currency, region, bankLabel, accountLabel] = labels;
  rows.push(header(["序号", currency === "CNY" ? "教师姓名" : "Teacher Name", "学生姓名", "课时（小时）", "课时费单价（小时）",
    `合计（${currency}）`, "老师总课时（小时）", `老师总薪资（${currency}）`, "老师薪资备注", "教师类别", bankLabel, accountLabel, "备注"], 4));
  const first = rows.length + 1;
  let index = 0, cents = 0, units = 0;
  for (const teacher of teachers) {
    const pay = teacher.pay;
    if (!pay || pay.currency !== currency) continue;
    appendTeacherRows(rows, teacher, pay, ++index);
    cents += Math.round(pay.amount * 100);
    units += Math.round(pay.payrollHours * 10000);
    if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(units)) throw new Error("薪资小计超出安全范围。");
  }
  const end = rows.length;
  const sum = (column: string, places: number, value: number, style: number) => index === 0 ? cell(0, style)
    : calculated(`IF(COUNT(${column}${first}:${column}${end})=${index},ROUND(SUM(${column}${first}:${column}${end}),${places}),"${missing}")`, value, style);
  rows.push([cell(`${region}小计（${currency}）`, 17), cell(index), cell("位教师"), cell(null), cell(null), cell(null),
    sum("G", 4, units / 10000, 21), sum("H", 2, cents / 100, 20)]);
}

function appendPendingHours(rows: Cell[][], pending: SalaryTeacher[]) {
  const first = rows.length + 1;
  const pendingHours = pending.flatMap((teacher) => teacher.students.map((student) => student.hours));
  for (const [index, teacher] of pending.entries()) {
    teacher.students.forEach((student, n) => rows.push([cell(n ? null : index + 1), cell(n ? null : teacher.name),
      cell(student.name, 14), student.hours === null ? cell(missing, 7) : cell(student.hours, 21),
      cell(null), cell(null), cell(null), cell(null), cell(student.note || "待核对", 14)]));
  }
  const range = `D${first}:D${rows.length}`;
  const hours = completeHourSum(pendingHours);
  const total = pending.length ? calculated(`IF(COUNT(${range})=${pendingHours.length},ROUND(SUM(${range}),4),"${missing}")`, hours ?? missing, 21) : cell(0, 21);
  rows.push([cell("待核对课时", 17), cell(null), cell(null), total]);
  return { hours, ref: `D${rows.length}`, hasPending: pending.length > 0 };
}

function appendConvertedTotals(rows: Cell[][], subtotals: number[], pending: ReturnType<typeof appendPendingHours>) {
  rows.push(header(["币种", "计薪课时", "原币金额", "汇率", "折人民币"]));
  const first = rows.length + 1;
  salaryRegions.forEach(([code], i) => {
    const ref = subtotals[i];
    const source = rows[ref - 1];
    const n = rows.length + 1;
    rows.push([cell(code), calculated(`G${ref}`, Number(source[6].value), 21), calculated(`H${ref}`, Number(source[7].value)),
      i === 0 ? cell(1) : cell(missing, 7), calculated(`IF(AND(ISNUMBER(C${n}),OR(C${n}=0,AND(ISNUMBER(D${n}),D${n}>0))),IF(C${n}=0,0,ROUND(C${n}*D${n},2)),"${missing}")`,
        i === 0 || source[7].value === 0 ? Number(source[7].value) : missing)]);
  });
  const last = rows.length;
  const totals = rows.slice(first - 1, last);
  const hoursSum = completeHourSum(totals.map((row) => Number(row[1].value)));
  if (hoursSum === null) throw new Error("薪资汇总课时超出安全范围。");
  const converted = totals.some((row) => typeof row[4].value !== "number") ? missing : Number(totals[0][4].value);
  rows.push([cell("已锁定小计", 17), calculated(`IF(COUNT(B${first}:B${last})=3,ROUND(SUM(B${first}:B${last}),4),"${missing}")`, hoursSum, 21),
    cell(null), cell(null), calculated(`IF(COUNT(E${first}:E${last})=3,ROUND(SUM(E${first}:E${last}),2),"${missing}")`, converted)]);
  const allHours = completeHourSum([hoursSum, pending.hours]);
  const sum = `IF(AND(ISNUMBER(B${last + 1}),ISNUMBER(${pending.ref})),ROUND(B${last + 1}+${pending.ref},4),"${missing}")`;
  rows.push([cell("本月总计", 17), calculated(sum, allHours ?? missing, 21), cell(null), cell(null),
    pending.hasPending ? cell(missing, 7) : calculated(`E${last + 1}`, converted)]);
}

function salarySheet(input: PayrollWorkbookExport, groups: CompleteHourRecord[][], year: number, month: number): Sheet {
  const teachers = salaryTeachers(input, groups);
  const rows: Cell[][] = [[cell(`${year}年${month}月教师薪资统计表`, 2)]];
  const merges = ["A1:M1"];
  const subtotals: number[] = [];
  const section = (name: string) => {
    rows.push([cell(name, 3)]);
    merges.push(`A${rows.length}:M${rows.length}`);
  };
  for (const labels of salaryRegions) {
    section(`${labels[1]} · ${labels[0]} · 仅含已锁定薪资`);
    appendSalaryRegion(rows, teachers, labels);
    subtotals.push(rows.length);
  }
  const pending = teachers.filter((teacher) => !teacher.pay);
  section(`待核对 · ${pending.length} 位教师未计入工资，仅列来源课时`);
  const pendingHours = appendPendingHours(rows, pending);
  section("已锁定薪资汇总 · 请在 D 列填写本月已确认的外币兑人民币汇率");
  appendConvertedTotals(rows, subtotals, pendingHours);
  const widths = [21, 22, 30, 16, 17, 18, 17, 20, 32, 22, 26, 32, 36];
  const rowHeights = fitRows(rows, widths, 28);
  for (const ref of merges) rowHeights.set(Number(ref.slice(1, ref.indexOf(":"))), 40);
  return { name: "Sheet1", rows, widths, merges, rowHeights, printA4: true };
}

function detailSheet(groups: CompleteHourRecord[][]): Sheet {
  const rows = [header(["序号", "教师姓名", "学生姓名", "课时（小时）", "课节数", "课程名称", "课节日期范围", "签到情况", "类型", "数据来源"])];
  for (const teacher of groups) {
    const students = completeHourGroups(teacher, (record) => JSON.stringify([record.studentKey, record.course, record.trial]));
    students.sort((a, b) => a[0].studentName.localeCompare(b[0].studentName) || a[0].course.localeCompare(b[0].course));
    for (const records of students) {
      const record = records[0];
      const dates = records.map((item) => item.date).sort();
      rows.push([
        cell(rows.length), cell(record.teacherName), cell(record.studentName), hours(total(records)),
        cell(count(records) || "待核对"), cell(record.course), cell(`${dates[0]} 至 ${dates.at(-1)}`),
        cell(completeHourAttendance(records)), cell(record.trial ? "试听" : "常规"),
        cell(["教务宝课节原始记录汇总", issues(records)].filter(Boolean).join("；")),
      ]);
    }
  }
  const widths = [8, 21, 26, 14, 10, 36, 22, 23, 10, 26];
  return { name: "学生明细", rows, widths, rowHeights: fitRows(rows, widths) };
}

function rawSheet(records: CompleteHourRecord[]): Sheet {
  const rows = [header(["课节ID", "日期", "时间", "老师姓名", "角色", "老师课时", "教务宝原始学生/账号", "解析学生姓名", "课程名称", "签到状态", "试听", "结课状态", "数据来源"])];
  for (const record of records) {
    const attendance = record.lessons.length === 1 ? record.lessons[0].attendanceTitle ?? "签到待核对" : completeHourAttendance([record]);
    const source = [record.source, ...record.issues];
    if (!record.issues.includes(missingBranchIssue) && branchCoverage(record.lessons)) source.push("分校来源缺失");
    rows.push([
      cell(record.calendarId), cell(record.date), cell(record.time), cell(record.teacherName), cell(record.role), hours(record.hours),
      cell(record.originalNames), cell(record.studentName), cell(record.course), cell(attendance),
      cell(record.trial ? "是" : "否"), cell("已结课"), cell(source.join("；")),
    ]);
  }
  const widths = [13, 13, 14, 21, 11, 12, 28, 28, 36, 12, 8, 12, 24];
  return { name: "课节原始明细", rows, widths, rowHeights: fitRows(rows, widths) };
}

function sourceSheet(input: PayrollWorkbookExport, records: CompleteHourRecord[], groups: CompleteHourRecord[][], year: number, month: number): Sheet {
  const evidence = input.evidence!;
  const roleHours = total(records);
  const studentHours = completeHourSum(evidence.lessons.map((lesson) => lesson.hours));
  const coverage = monthlyHourCoverage(input.month, evidence.dataThrough, evidence.provisional);
  const coverageNote = branchCoverage(evidence.lessons);
  const otherIssues = records.filter((record) => record.issues.some((issue) => issue !== missingBranchIssue));
  const summary: [string, Value][] = [
    ["数据来源", `教务宝｜${coverage.start} 至 ${coverage.end}｜${coverage.provisional ? "月中核对版，不用于锁定薪资" : "完整月份"}｜已结课双源快照`],
    ["提取方式", "教务宝开放 API：query_schedule_list 老师角色课时；query_lesson_list 学生、课程与签到记录。"],
    ["课节记录", evidence.scheduleRowCount], ["教师人数", groups.length],
    ["教师总课时", roleHours ?? "待核对"], ["学员总课时", studentHours ?? "待核对"],
    ["试听/测试账号或课程标识课节", count(records.filter((record) => record.trial))],
    ["汇总规则", "按老师角色课时逐节汇总到老师—学生；小组课合列学生且只计一次角色课时，不按学生人数重复或拆分。缺失、冲突待核对，不用学生课时或排课时长代替。"],
    ["试听规则", "保留来源试听标记、共享试听账号或课程中的试听/测试标识。共享账号解析姓名是待核对候选；原始账号保留在《课节原始明细》。"],
    ...(coverageNote ? [["分校来源", `${coverageNote}。在《课节原始明细》筛选“数据来源”含“分校来源缺失”的行，按课节ID核对。`] as [string, Value]] : []),
    ["分校缺失以外待核对课节", new Set(otherIssues.map((record) => record.calendarId)).size],
    ["历史关联", "历史消课未提供分校时，只有唯一课节编号且日期、时间、课程、班级及老师角色资料一致，才展示待核对的候选学生关联；角色课时是来源值，不是已核准的学生分摊课时。其他来源冲突将角色课时与学生证据分行保留。"],
    ["核验结果", roleHours === null ? "存在未知老师课时，汇总待核对；不得据此锁定薪资。" : input.exportMode === "salary_month"
      ? `老师角色课时合计 ${roleHours} 小时，不含计薪调整。`
      : `老师明细合计 ${roleHours.toFixed(2)} 小时 = 老师角色课时合计 ${roleHours.toFixed(2)} 小时；工资待补。`],
    ["学生消课来源行数", evidence.lessonRowCount], ["老师角色明细行数", evidence.schedules.reduce((sum, schedule) => sum + schedule.teachers.length, 0)],
    ["异常学生来源课时数", evidence.lessons.filter((lesson) => lesson.hoursIssue || lesson.hours === null).length],
    ["异常老师角色课时数", evidence.schedules.flatMap((schedule) => schedule.teachers).filter((teacher) => teacher.sourceTeacherHoursIssue || teacher.sourceTeacherHours === null).length],
    ["待核对课节", new Set(records.filter((record) => record.issues.length > 0).map((record) => record.calendarId)).size],
    ["核对边界", input.exportMode === "salary_month"
      ? "仅列已锁定薪资。计薪调整单列，原始课时不变。学生合列后按教师角色课时计费，每位教师合计时四舍五入到分。未核实的汇率请留空。"
      : "异常有限课时保留原值并计入来源合计，仍须核对，不代表已核准工资。来源未知或合计超出安全数值范围时显示待核对；单价、工资及银行资料不导出。"],
    ["来源发布时间", evidence.publishedAt], ["来源修订", evidence.revision],
    ["映射修订", evidence.projectionRevision], ["导出时间", input.generatedAt],
  ];
  const rows = [[cell(`${year}年${month}月课时表：数据来源与核验`, 15)], [],
    ...summary.map(([label, value]) => [cell(label, 17), cell(value, typeof value === "number" ? 19 : 14)])];
  const widths = [24, 98, 8, 8, 8, 8];
  const rowHeights = fitRows(rows, widths, 30);
  rowHeights.set(1, 32); rowHeights.set(2, 22);
  return { name: "数据说明", rows, widths, merges: ["A1:F1"], rowHeights };
}

function draftLabel(excluded: boolean, state?: "included" | "excluded" | "absent") {
  if (!state || state === "absent") return "暂无草稿";
  return excluded || state === "excluded" ? "未计入" : "已计入";
}

function issueText(issues: readonly string[] = []) {
  const labels = Object.entries(issueLabels).filter(([key]) => issues.includes(key)).map(([, label]) => label);
  return labels.join("、") || "待审核";
}

function reviewSheet(teachers: SalaryTeacher[], input: PayrollWorkbookExport) {
  const pending = teachers.filter((teacher) => !teacher.pay);
  if (!pending.length) return null;
  const period = monthlyHourCoverage(input.month, input.evidence!.dataThrough, input.evidence!.provisional);
  const rows: Cell[][] = [];
  const amounts: (number | null)[] = [];
  for (const teacher of pending) {
    const flags = input.review?.get(teacher.key);
    teacher.students.forEach((student, index) => {
      const flag = flags?.[index];
      if (flag && flag.sourceKey !== student.sourceKey) throw new Error("教师课时明细已变化，请刷新工作表。");
      const draft = draftLabel(student.excluded, flag?.draft);
      amounts.push(student.hours);
      rows.push([cell(teacher.name, f.text), cell(student.name, f.text), cell(student.hours ?? missing, f.hours),
        cell(draft, draft === "已计入" ? f.text : f.missing), cell(issueText(flag?.issues), f.memo),
        cell(student.note, f.muted)]);
    });
  }
  const last = rows.length + 3;
  const visible = completeHourSum(amounts);
  const columns = ["教师姓名", "学生姓名", "来源课时", "课时计入草稿", "工作表待核项", "课时来源说明"];
  const widths = [29, 38, 16, 20, 42, 58];
  const data = [
    [cell(`${period.start} 至 ${period.end} · 待核对课时已在主表列出，请勿重复计入工资`, f.heading)],
    [cell("可见明细", f.bold), calculated(`SUBTOTAL(103,A4:A${last})`, rows.length, f.bold), cell("可见课时", f.bold),
      calculated(`IF(SUBTOTAL(102,C4:C${last})=B2,ROUND(SUBTOTAL(109,C4:C${last}),4),"${missing}")`, visible ?? missing, f.hours)],
    header(columns, f.heading), ...rows,
  ];
  const rowHeights = fitRows(data, widths.map((w) => w * 0.68), 30);
  rowHeights.set(1, 36);
  return { name: "待核对明细", rows: data, widths, rowHeights, freezeRows: 3, filterRow: 3,
    merges: ["A1:F1"], printA4: true, landscape: true };
}

export function completeHoursSheets(input: PayrollWorkbookExport, year: number, month: number) {
  if (!input.evidence) throw new Error("完整课时表缺少双源快照。");
  const records = completeHourRecords(input.evidence, input.month);
  const groups = teacherGroups(records);
  if (input.exportMode === "salary_month" && input.template) {
    const teachers = salaryTeachers(input, groups);
    const cutoff = input.evidence.provisional ? input.evidence.dataThrough ?? undefined : undefined;
    const main = teacherSalarySheet(teachers, year, month, cutoff ? {} : input.template, cutoff);
    const review = reviewSheet(teachers, input);
    return review ? [main, review] : [main];
  }
  const main = input.exportMode === "salary_month" ? salarySheet(input, groups, year, month) : mainSheet(groups, year, month);
  const sheets = [main, detailSheet(groups), rawSheet(records), sourceSheet(input, records, groups, year, month)];
  sheets[1].rowHeights.set(1, 30); sheets[2].rowHeights.set(1, 30);
  return sheets;
}

export function completeHoursStylesXml() {
  const fonts = [[10, "000000", false], [10, "FFFFFF", true], [24, "000000", true], [16, "000000", true],
    [11, "000000", true], [10, "C00000", true], [10, "000000", true], [16, "FFFFFF", true], [11, "000000", false]] as const;
  const fills = ["FFFFFF", "1F4E78", "FFD966", "E2F0D9", "F2F2F2", "E7E6E6", "FCE4EC", "D9EAF7", "E2F0D9"];
  const formats = [
    [8, -2, 0, "left", 0], [1, 1, 1, "center", 0], [2, 2, 0, "center", 0], [3, 3, 0, "center", 0],
    [4, 4, 1, "center", 0], [0, 0, 1, "center", 0], [0, 5, 1, "center", 164], [5, 0, 1, "center", 164],
    [6, 6, 1, "center", 0], [0, 6, 1, "left", 0], [6, 7, 1, "center", 0], [0, 7, 1, "left", 0],
    [6, 8, 1, "center", 0], [0, 8, 1, "left", 0], [0, 0, 1, "left", 0], [7, 1, 0, "center", 0],
    [0, 0, 1, "right", 164], [4, 7, 1, "left", 0], [0, 0, 1, "left", 0], [0, 0, 1, "right", 0],
    [6, 0, 1, "right", 165], [0, 5, 1, "right", 166],
  ] as const;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="0.##"/><numFmt numFmtId="165" formatCode="#,##0.00"/><numFmt numFmtId="166" formatCode="0.00##"/></numFmts>
<fonts count="${fonts.length}">${fonts.map(([size, color, bold]) => `<font>${bold ? "<b/>" : ""}<sz val="${size}"/><color rgb="FF${color}"/><name val="Carlito"/></font>`).join("")}</fonts>
<fills count="${fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.map((color) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/></patternFill></fill>`).join("")}</fills>
<borders count="2"><border/><border>${["left", "right", "top", "bottom"].map((side) => `<${side} style="thin"><color rgb="FFA6A6A6"/></${side}>`).join("")}</border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="8" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${formats.length}">${formats.map(([font, fill, border, align, number]) => `<xf numFmtId="${number}" fontId="${font}" fillId="${fill + 2}" borderId="${border}" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1"><alignment horizontal="${align}" vertical="center" wrapText="1"/></xf>`).join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}
