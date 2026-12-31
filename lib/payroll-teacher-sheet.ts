import type { SalaryTeacher } from "./payroll-complete-template";
import { detailPrice } from "./payroll-settlement";
import type { SalaryRates } from "./payroll-export";
import { completeHourSum } from "./payroll-complete-hours";
import { format as f, templateWidths } from "./payroll-sheet-format";

type Value = string | number | null;
type Cell = { value: Value; style: number; formula?: string; grade?: string };
type Pay = NonNullable<SalaryTeacher["pay"]>;
type Student = SalaryTeacher["students"][number];
const missing = "缺少数据";
const regions = {
  CNY: ["国内", "人民币元", "银行卡号", "开户行"],
  AUD: ["澳洲", "澳币刀", "BSB", "ACC"],
  NZD: ["新西兰", "新币刀", "", "账户信息"],
} as const;
const cell = (value: Value, style: number = f.normal): Cell => ({ value, style: value === missing ? f.missing : style });
const formula = (body: string, value: Value, style: number = f.money): Cell => ({ ...cell(value, style), formula: body });
const blank = () => Array.from({ length: 13 }, () => cell(null));
const sum = (range: string, count: number, value: Value, digits = 2, style: number = f.money) =>
  formula(`IF(COUNT(${range})=${count},ROUND(SUM(${range}),${digits}),"${missing}")`, value, style);

function bookRows() {
  const rows: Cell[][] = [];
  const merges: string[] = [];
  const rowHeights = new Map<number, number>();
  function add(input: Cell[], height = 31.5) {
    const n = rows.push(input);
    rowHeights.set(n, height);
    return n;
  }
  function title(text: string, top = false) {
    const row = blank();
    row[0] = cell(text, top ? f.title : f.region);
    const n = add(row, top ? 59.55 : 36.5);
    merges.push(`A${n}:I${n}`);
  }
  return { rows, merges, rowHeights, add, title };
}
type Book = ReturnType<typeof bookRows>;

function bankFields(pay: Pay) {
  const parts = pay.currency === "CNY" ? [pay.bankAccount, pay.bankName]
    : [pay.currency === "AUD" ? pay.bankBsb : pay.bankName, pay.bankAccount];
  return parts.map((v) => cell(v?.trim() || (pay.unpaid ? null : missing), pay.currency === "CNY" ? f.text : f.foreignText));
}

function memoCell(pay: Pay, item: Student, adjustment: boolean) {
  const annotation = pay.annotations?.find((a) => a.sourceKey === item.sourceKey);
  const note = [annotation?.note, item.note].filter(Boolean).join(" · ");
  const grade = adjustment ? "" : annotation?.grade.trim() || (pay.unpaid ? "" : missing);
  const memo = cell(grade && note ? `\n${note}` : note, pay.currency === "CNY" ? f.memo : f.foreignMemo);
  if (grade) memo.grade = grade;
  return memo;
}

function detailRow(pay: Pay, item: Student, n: number, color: number, adjustment = false) {
  if (item.hours === null) throw new Error("缺少计薪明细课时。");
  const row = blank();
  const domestic = pay.currency === "CNY";
  row[2] = cell(pay.branchReview ? item.name.replaceAll("（关联待核对）", "") : item.name, domestic ? color : f.foreignName);
  row[3] = cell(item.hours, domestic ? f.hours : f.foreignHours);
  const rate = detailPrice(pay, item.sourceKey);
  row[4] = cell(rate, domestic ? f.money : f.foreignMoney);
  row[5] = formula(`IF(AND(COUNT(D${n}:E${n})=2,E${n}>${pay.unpaid ? "=" : ""}0),ROUND(D${n}*E${n},6),"${missing}")`,
    Number((item.hours * rate).toFixed(6)), domestic ? f.money : f.foreignMoney);
  row[8] = memoCell(pay, item, adjustment);
  return row;
}

function heightFor(row: Cell[]) {
  const lines = row.slice(1).map(({ value, grade }, i) => (grade ? grade + String(value) : String(value ?? ""))
    .split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.replace(/[^\x00-\x7f]/gu, "xx").length * 1.65 / templateWidths[i + 1])), 0));
  return Math.min(409.5, Math.max(31.5, Math.max(...lines) * 19.5 + 3));
}

function teacherBlock(book: Book, teacher: SalaryTeacher, pay: Pay, index: number) {
  const details = [...teacher.students];
  if (pay.hourAdjustment) details.push({ name: "计薪课时调整", note: pay.hourAdjustment.reason, hours: pay.hourAdjustment.hours, sourceKey: "", excluded: false, preview: undefined });
  const start = book.rows.length + 1;
  const end = start + details.length - 1;
  const color = pay.currency === "CNY" ? [f.pink, f.orange, f.cyan, f.green][(index - 1) % 4] : f.overseas;
  details.forEach((item, i) => {
    const row = detailRow(pay, item, start + i, color, i === teacher.students.length);
    if (!i) {
      row[0] = cell(index, color);
      row[1] = cell(pay.teacherName, pay.currency === "CNY" ? f.bold : color);
      row[6] = sum(`D${start}:D${end}`, details.length, pay.payrollHours, 4, f.hours);
      row[7] = sum(`F${start}:F${end}`, details.length, pay.amount);
      row[9] = cell(pay.section !== "教务宝已消课" ? pay.section : pay.unpaid ? null : missing, f.tier);
      [row[10], row[11]] = bankFields(pay);
      row[12] = cell(pay.paymentNote || null, f.memo);
    }
    book.add(row, heightFor(row));
  });
  if (end > start) for (const col of "ABGHJKLM") book.merges.push(`${col}${start}:${col}${end}`);
}

function conversion(book: Book, code: "AUD" | "NZD", subtotal: number, amount: number | null, rate?: number) {
  const n = book.rows.length + 1;
  const row = blank();
  row[1] = cell(`${code} 折人民币`, f.bold);
  row[6] = cell(rate ?? missing, f.fx);
  const units = Math.round((amount ?? 0) * 100) * Math.round((rate ?? 0) * 1e6);
  if (!Number.isSafeInteger(units + 500000)) throw new Error("折算金额过大。");
  const value = amount === null ? missing : !amount ? 0 : rate ? Math.floor((units + 500000) / 1e6) / 100 : missing;
  row[7] = formula(`IF(ISNUMBER(H${subtotal}),IF(H${subtotal}=0,0,IF(AND(ISNUMBER(G${n}),G${n}>0),ROUND(H${subtotal}*G${n},2),"${missing}")),"${missing}")`, value, f.converted);
  row[8] = cell(`1 ${code} 兑人民币`, f.memo);
  book.add(row, 36.5);
  return { ref: `H${n}`, value };
}

function sectionHeading(book: Book, code: keyof typeof regions) {
  const [label, currency, bank, account] = regions[code];
  const domestic = code === "CNY";
  book.title(`${label}教师薪资`);
  book.add(["序号", domestic ? "教师姓名" : "Teacher Name", "学生姓名", domestic ? "课时（小时)" : "课时（小时）", "课时费单价（小时）",
    `合计（${currency}）`, "老师总课时（小时）", `老师总薪资\n（${currency}）`, "老师薪资备注", domestic ? "薪资分层" : null,
    bank || null, account, domestic ? "备注（NZ老师填NZD金额）" : null].map((v) => cell(v, f.heading)));
}

function sectionAmounts(book: Book, teachers: SalaryTeacher[], code: keyof typeof regions) {
  let count = 0, cents = 0, units = 0;
  for (const teacher of teachers) {
    if (teacher.pay?.currency !== code) continue;
    teacherBlock(book, teacher, teacher.pay, ++count);
    cents += Math.round(teacher.pay.amount * 100);
    units += Math.round(teacher.pay.payrollHours * 10000);
  }
  if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(units)) throw new Error("薪资小计超出安全范围。");
  return { count, cents, units };
}

function lockedAmount(row: Cell[], count: number, cents: number, pending: boolean) {
  if (pending) row[8] = cell(count ? "仅含已锁定教师" : "暂无已锁定工资", f.memo);
  return !count && pending ? null : cents / 100;
}

function asCny(book: Book, code: keyof typeof regions, subtotal: number, amount: number | null, rates: SalaryRates) {
  return code === "CNY" ? { ref: `H${subtotal}`, value: amount ?? missing } : conversion(book, code, subtotal, amount, rates[code]);
}

function region(book: Book, teachers: SalaryTeacher[], code: keyof typeof regions, rates: SalaryRates) {
  sectionHeading(book, code);
  const start = book.rows.length + 1;
  const { count, cents, units } = sectionAmounts(book, teachers, code);
  const lockedEnd = book.rows.length;
  const pending = reviewBlocks(book, teachers, count, code);
  const hours = completeHourSum([units / 10000, ...pending]);
  const end = book.rows.length;
  const row = blank();
  row[1] = cell(`${regions[code][0]}小计（${code}）`, f.bold);
  row[3] = end >= start ? sum(`D${start}:D${end}`, end - start + 1, hours ?? missing, 4, f.totalHours) : cell(0, f.totalHours);
  const amount = lockedAmount(row, count, cents, teachers.some((teacher) => !teacher.pay));
  if (pending.length) row[8] = cell("课时含待核，金额仅含已锁定教师", f.memo);
  row[5] = formula(`H${end + 1}`, amount ?? missing, f.total);
  row[7] = count ? sum(`H${start}:H${lockedEnd}`, count, cents / 100, 2, f.total) : cell(amount ?? missing, f.total);
  const subtotal = book.add(row, 36.5);
  const converted = asCny(book, code, subtotal, amount, rates);
  book.add([], code === "CNY" ? 31.5 : 29);
  return { converted, hours, ref: `D${subtotal}` };
}

function reviewGrade(item: Student, domestic: boolean) {
  const memo = cell(item.preview?.gradeReference ? "\n腾讯总表参考" : "", domestic ? f.memo : f.foreignMemo);
  memo.grade = item.preview?.grade || (item.preview?.rate === 0 ? "" : missing);
  return memo;
}
function reviewLine(item: Student, domestic: boolean, color: number) {
  const row = blank();
  const { rate, reference } = item.preview ?? {};
  row[2] = cell(item.name, domestic ? color : f.foreignName);
  row[3] = cell(item.hours ?? missing, f.hours);
  row[4] = cell(rate ?? missing, reference ? f.missing : f.money);
  row[5] = cell(rate === undefined ? missing : "待锁定", f.muted);
  row[8] = reviewGrade(item, domestic);
  return row;
}

function reviewNote(items: Student[], region?: keyof typeof regions) {
  if (items.some((s) => s.preview?.reference)) return "含上月参考，待核对";
  return region ? "待核对，未计入工资" : "地区或来源待核对";
}
function reviewBlocks(book: Book, teachers: SalaryTeacher[], index: number, region?: keyof typeof regions) {
  const hours: (number | null)[] = [];
  for (const teacher of teachers) {
    if (teacher.pay) continue;
    const items = teacher.students.filter((s) => s.preview?.currency === region);
    if (!items.length) continue;
    const first = book.rows.length + 1;
    const last = first + items.length - 1;
    const values = items.map((s) => s.hours);
    hours.push(...values);
    const color = region === "CNY" ? [f.pink, f.orange, f.cyan, f.green][index % 4] : f.overseas;
    const note = reviewNote(items, region);
    items.forEach((item, j) => {
      const row = reviewLine(item, region === "CNY", color);
      if (!j) {
        row[0] = cell(++index, color);
        row[1] = cell(teacher.name, region === "CNY" ? f.bold : color);
        row[6] = sum(`D${first}:D${last}`, items.length, completeHourSum(values) ?? missing, 4, f.hours);
        row[7] = cell(region ? "待锁定" : missing, f.muted);
        row[9] = cell(item.preview?.tier || (item.preview?.rate === 0 ? null : missing), f.tier);
        row[12] = cell(note, f.memo);
      }
      book.add(row, heightFor(row));
    });
    if (last > first) for (const col of "ABGHJKLM") book.merges.push(`${col}${first}:${col}${last}`);
  }
  return hours;
}

function pendingRows(book: Book, pending: SalaryTeacher[]) {
  if (!pending.some((t) => t.students.some((s) => !s.preview?.currency))) return null;
  book.title("待核对教师课时（未计入工资）");
  book.add(["序号", "教师姓名", "学生姓名", "课时（小时）", "课时费单价（小时）", "合计", "老师总课时（小时）", "老师总薪资", "老师薪资备注", "薪资分层", null, null, "备注"].map((v) => cell(v, f.heading)));
  const start = book.rows.length + 1;
  const total = completeHourSum(reviewBlocks(book, pending, 0));
  const end = book.rows.length;
  const n = book.add([cell(null), cell("待核对课时", f.bold), cell(null), sum(`D${start}:D${end}`, end - start + 1, total ?? missing, 4, f.hours)]);
  return { ref: `D${n}`, hours: total };
}

function convertedSum(regions: ReturnType<typeof region>[]) {
  const paid = regions.map((r) => r.converted);
  const cents = paid.reduce((s, c) => s + (typeof c.value === "number" ? Math.round(c.value * 100) : 0), 0);
  if (!Number.isSafeInteger(cents)) throw new Error("折算合计超出安全范围。");
  const converted = paid.every((c) => typeof c.value === "number") ? cents / 100 : missing;
  return sum(paid.map((c) => c.ref).join(","), paid.length, converted, 2, f.total);
}

function totalRow(book: Book, regions: ReturnType<typeof region>[], pending: ReturnType<typeof pendingRows>, hasPending: boolean, cutoff?: string) {
  const parts = pending ? [...regions, pending] : regions;
  const hours = completeHourSum(parts.map((item) => item.hours));
  const row = blank();
  row[0] = cell(cutoff ? "截至当日课时合计" : "本月总计（人民币元）", f.heading);
  row[3] = sum(parts.map((item) => item.ref).join(","), parts.length, hours ?? missing, 4, f.totalHours);
  row[7] = hasPending || cutoff ? cell(missing) : convertedSum(regions);
  row[8] = cell(cutoff ? "月中核对，不用于付款" : hasPending ? "含待核对课时，整月金额未齐" : "", f.memo);
  const n = book.add(row, 42);
  book.merges.push(`A${n}:C${n}`);
  return hours;
}

export function teacherSalarySheet(teachers: SalaryTeacher[], year: number, month: number, rates: SalaryRates, cutoff?: string) {
  for (const rate of [rates.AUD, rates.NZD]) {
    if (rate !== undefined && (!(rate > 0) || !Number.isSafeInteger(Math.round(rate * 1e6)) || Math.round(rate * 1e6) / 1e6 !== rate)) {
      throw new Error("汇率须为正数，最多六位小数。");
    }
  }
  const book = bookRows();
  book.title(`${year}年${month}月薪资统计表${cutoff ? ` · 月中核对（截至 ${cutoff}）` : ""}`, true);
  const subtotals = (["CNY", "AUD", "NZD"] as const).map((code) => region(book, teachers, code, rates));
  const pending = teachers.filter((t) => !t.pay);
  const hours = totalRow(book, subtotals, pendingRows(book, pending), pending.length > 0, cutoff);
  const head = book.add([cell("教务宝教师课时核对图", f.bold), cell(null), cell(null), cell(null), cell("本月核对", f.bold)], 29);
  const summary = [`${year} 年 ${month} 月 · 教师课时核对`, `已锁定 ${teachers.length - pending.length} 位    待核对 ${pending.length} 位`, `合计 ${hours ?? missing} 小时（含已锁定调整）`];
  const artwork = book.add([cell(null), cell(null), cell(null), cell(null), cell(summary.slice(1).join("\n"), f.memo)], 61.25);
  book.add([], 61.25);
  book.add([], 61.25);
  book.merges.push(`A${head}:D${head}`, `E${head}:H${head}`, `A${artwork}:D${artwork + 2}`, `E${artwork}:H${artwork + 2}`);
  return { name: "Sheet1", rows: book.rows, rowHeights: book.rowHeights, widths: templateWidths, merges: book.merges, artwork, summary };
}
