import { expect, test, type Page } from "@playwright/test";
import { crc32 } from "node:zlib";

const month = "2026-09";
const entities = ["students", "teachers", "tasks", "bookings", "courses", "lpItems", "operations", "renewals", "payroll", "messages", "files", "audit"];
const teacherList = (length: number) => Array.from({ length }, (_, index) => ({ id: `teacher-${index * 2}`, name: `Synthetic Teacher ${index * 2}`, initials: "ST", subjects: ["Y8 English"],
  timezone: "Australia/Melbourne", availability: "", load: 0, capacity: 10, acceptsStudents: true, note: "", availabilityWindows: [] }));

function evidence(source: string, length: number) {
  const items = Array.from({ length }, (_, index) => {
    const owner = index === 14 ? 0 : index;
    const common = { calendarId: `cal-${index}`, lessonDate: `${month}-${index === 14 ? "08" : "07"}`, timeTitle: "19:00-20:00", courseTitle: `Synthetic Course ${index}`, teamTitle: null };
    const teacher = { role: "primary", sourceTeacherId: `source-${owner}`, sourceTeacherName: `Synthetic Teacher ${owner}`, ...(index % 2
      ? { teacherId: null, teacherName: null, teacherMatch: "unmatched" }
      : { teacherId: `teacher-${owner}`, teacherName: `Synthetic Teacher ${owner}`, teacherMatch: "source_id" }) };
    return source === "schedules"
      ? { ...common, sourceKey: `jwb-open-api:schedule:cal-${index}`, teachers: [{ ...teacher, sourceTeacherHours: 1 }] }
      : { ...common, sourceKey: `jwb-open-api:lesson:branch-1:cal-${index}:member-${index}`, branchId: "branch-1", memberId: `member-${index}`, memberName: `Synthetic Student ${index}`,
        hours: 1, isTrial: false, attendanceCode: 1, attendanceTitle: "已到达", studentId: null, studentName: null, displayStudentName: `Synthetic Student ${index}`, studentMatch: "unmatched", teachers: [teacher] };
  });
  return { state: "complete", source, month, revision: `sha256:${"a".repeat(64)}`, projectionRevision: `sha256:${"b".repeat(64)}`, rowCount: items.length,
    pageIndex: 0, pageCount: 1, publishedAt: "2026-10-01T00:00:00.000Z", dataThrough: "2026-09-30", provisional: false, items };
}

type Put = { entity: string; payload: { teacherId: string }[]; expectedVersion: number };

type StateRow = { entity: string; payload: unknown[]; version: number };

function putState(rows: StateRow[], body: Put, reject: (body: Put) => boolean | "lost") {
  const row = rows.find((item) => item.entity === body.entity)!;
  const failure = { status: 503, json: { error: "Synthetic save failure" } };
  const verdict = reject(body);
  if (verdict === true || body.expectedVersion !== row.version) return failure;
  Object.assign(row, { payload: body.payload, version: row.version + 1 });
  return verdict === "lost" ? failure : { json: { row } };
}

function readState(rows: StateRow[], query: URLSearchParams, snapshots: object) {
  if (query.get("mode") === "versions") return { versions: rows };
  const asked = query.get("entities")?.split(",");
  return { rows: asked ? rows.filter((row) => asked.includes(row.entity)) : rows, ...snapshots };
}

async function openPayroll(page: Page, lessons = 16, rejectPut: (body: Put) => boolean | "lost" = () => true) {
  const teachers = teacherList(lessons / 2);
  const state = { ...Object.fromEntries(entities.map((entity) => [entity, [] as unknown[]])), teachers };
  const versions = Object.fromEntries(entities.map((entity) => [entity, 1]));
  const snapshots = {
    managedExamSnapshot: { versions: { students: 1, tasks: 1 }, students: [] },
    managedTrialPaymentSnapshot: { versions: { students: 1, tasks: 1, bookings: 1, lpItems: 1 }, students: [] },
  };
  const rows = entities.map((entity) => ({ entity, payload: entity === "teachers" ? teachers : [], version: 1, updated_at: "2026-10-01T00:00:00.000Z", updated_by: "synthetic" }));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-10-05T00:00:00.000Z"));
  await page.context().route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case "/api/demo-session": return route.fulfill({ json: { ok: true, user: "Nixon", role: "admin", mustChangePassword: false } });
      case "/api/nixon-session": return route.fulfill({ json: { ok: true } });
      case "/api/app-snapshot": return route.fulfill({ json: { ...state, versions, ...snapshots } });
      case "/api/app-state":
        if (route.request().method() === "PUT") return route.fulfill(putState(rows, route.request().postDataJSON(), rejectPut));
        return route.fulfill({ json: readState(rows, url.searchParams, snapshots) });
      case "/api/audit": return route.fulfill({ json: { entries: [] } });
      case "/api/jiaowubao-open-api/completed-lessons":
        return route.request().method() === "GET" ? route.fulfill({ json: evidence(url.searchParams.get("source")!, lessons) }) : route.fulfill({ status: 403, json: {} });
      default: return route.fulfill({ status: 403, json: { error: "Unbound synthetic read" } });
    }
  });
  await page.goto("/#section=payroll");
  await expect(page.getByRole("region", { name: "教师薪资工作表" })).toBeVisible();
  return errors;
}

for (const [name, width, height, hasTouch] of [["desktop", 1185, 726, false], ["wide", 1600, 900, false], ["tablet", 800, 1000, false], ["touch-tablet", 800, 1000, true], ["phone", 390, 844, false]] as const) {
  test.describe(name, () => {
  test.use({ hasTouch });
  test(`payroll uses the full width and keeps both views usable on ${name}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const errors = await openPayroll(page);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(hasTouch);
    await expect(page.locator(".sidebar")).toBeHidden();
    const main = (await page.locator(".main-stage").boundingBox())!;
    expect([main.x, main.width]).toEqual([0, width]);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    expect(await fits()).toBe(true);
    await expect(page.getByRole("heading", { level: 1, name: "课时与薪资" })).toBeVisible();
    await expect(page.locator("[data-global-search-trigger]")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`${name}-sheet.png`) });
    const missing = page.getByRole("group", { name: "按缺失项筛选" }).getByRole("button", { name: /缺时薪/ });
    await missing.click();
    await expect(missing).toHaveAttribute("aria-pressed", "true");
    await missing.click();
    const search = page.getByRole("searchbox", { name: "搜索老师或学生" });
    const grid = page.getByRole("region", { name: "薪资明细，可横向滚动" });
    await search.fill("Synthetic Student 14");
    await expect(grid.locator("mark")).toHaveText("Synthetic Student 14");
    await expect(grid).toContainText("Synthetic Student 0");
    const chips = page.getByRole("group", { name: "按缺失项筛选" });
    const noGrade = chips.getByRole("button", { name: /缺年级/ });
    await grid.getByLabel("Synthetic Student 14 年级", { exact: true }).fill("Y8");
    await noGrade.click();
    await expect(noGrade).toHaveAttribute("aria-pressed", "true");
    await expect(grid.locator("mark")).toHaveText("Synthetic Student 14");
    await expect(grid).toContainText("Synthetic Student 0");
    await grid.getByLabel("Synthetic Student 0 年级", { exact: true }).fill("Y8");
    await expect(noGrade).toHaveText("缺年级 0");
    await expect(grid).toContainText("Synthetic Student 0");
    await search.fill("Synthetic Teacher 0");
    await expect(page.getByText("没有符合条件的明细")).toBeVisible();
    await noGrade.click();
    const teacherName = grid.getByRole("textbox", { name: /教师姓名/ }).first();
    await teacherName.fill("Draft Name");
    await search.fill("Draft Name");
    await teacherName.fill("Other Name");
    await expect(teacherName).toHaveValue("Other Name");
    await expect(chips.getByRole("button", { name: /全部老师/ })).toHaveText("全部老师 0");
    await page.getByRole("button", { name: "放弃修改" }).click();
    for (const control of await page.locator(".payroll-controls :is(button,input)").all())
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(width <= 760 || hasTouch ? 44 : 40);
    await search.fill("Synthetic Student 14");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(400);
    await page.screenshot({ path: info.outputPath(`${name}-dark.png`) });
    await page.emulateMedia({ colorScheme: "light" });
    await search.fill("没有这个人");
    await expect(page.getByText("没有符合条件的明细")).toBeVisible();
    await search.fill("");
    await expect(grid).toBeVisible();

    const views = page.getByRole("group", { name: "薪资视图" });
    if (name === "phone") expect((await views.boundingBox())!.width).toBe((await page.locator(".payroll-controls").boundingBox())!.width);
    await views.getByRole("button", { name: "审核与同步" }).click();
    await expect(page.locator(".payroll-summary")).toBeVisible();
    await expect(page.locator(".topbar-brand")).toBeVisible();
    const active = views.getByRole("button", { name: "审核与同步" });
    await expect(active).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => await active.evaluate((button) => getComputedStyle(button).backgroundColor)
      !== await views.getByRole("button", { name: "工作表" }).evaluate((button) => getComputedStyle(button).backgroundColor)).toBe(true);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    await expect(page.getByRole("button", { name: "同步教务宝" })).toBeVisible();
    expect(await fits()).toBe(true);
    await page.screenshot({ path: info.outputPath(`${name}-review.png`) });
    await views.getByRole("button", { name: "工作表" }).click();
    await expect(page.getByRole("region", { name: "教师薪资工作表" })).toBeVisible();
    expect(errors).toEqual([]);
  });
  });
}

function storedZip(files: Record<string, string>) {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path), data = Buffer.from(text);
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), shared, name, data]);
    locals.push(local);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00"), shared, tail, name]));
    offset += local.length;
  }
  const end = Buffer.alloc(18);
  end.writeUInt16LE(central.length, 4);
  end.writeUInt16LE(central.length, 6);
  end.writeUInt32LE(Buffer.concat(central).length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...locals, ...central, Buffer.from("PK\x05\x06"), end]);
}

function workbook(rows: (string | number | null)[][]) {
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packageRel = "http://schemas.openxmlformats.org/package/2006/relationships";
  const cells = rows.map((row, i) => `<row r="${i + 1}">${row.map((value, c) => {
    const at = `${String.fromCharCode(65 + c)}${i + 1}`;
    return value === null ? "" : typeof value === "number" ? `<c r="${at}"><v>${value}</v></c>` : `<c r="${at}" t="inlineStr"><is><t>${value}</t></is></c>`;
  }).join("")}</row>`).join("");
  return storedZip({
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0"?><Relationships xmlns="${packageRel}"><Relationship Id="r1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Sheet1" sheetId="1" r:id="r1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="${packageRel}"><Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet xmlns="${main}"><sheetData>${cells}</sheetData></worksheet>`,
  });
}

const headings = ["序号", "教师姓名", "学生姓名", "课时（小时）", "课时费单价（小时）", "合计（澳币刀）", "老师总课时（小时）", "老师总薪资（澳币刀）", "老师薪资备注", null, "BSB", "ACC", null];
const upload = (page: Page, buffer: Buffer) =>
  page.getByLabel("选择薪资表").setInputFiles({ name: "sheet.xlsx", mimeType: "application/octet-stream", buffer });

test("one finished monthly sheet fills every matched teacher without saving", async ({ page }) => {
  const errors = await openPayroll(page);
  const teacher = (no: number, student: number, rate: number) => [no, `Synthetic Teacher ${student}`, `Synthetic Student ${student}`, 1, rate, null, null, null, "Year8", "$40", "001-234", "00112233"];
  const buffer = workbook([["2026年9月薪资统计表"], ["澳洲教师薪资"], headings,
    teacher(1, 0, 40), [null, null, "Synthetic Student 14", 1, 45, null, null, null, "Year9"], teacher(2, 2, 50)]);
  await upload(page, buffer);
  await expect(page.getByRole("button", { name: "保存修改 (2)" })).toBeEnabled();
  const grid = page.getByRole("region", { name: "薪资明细，可横向滚动" });
  const first = grid.locator('tbody[aria-label="Synthetic Teacher 0"]');
  await expect(first.getByLabel("本月时薪", { exact: true })).toHaveValue("40");
  await expect(first.getByLabel("Synthetic Student 14 明细时薪", { exact: true })).toHaveValue("45");
  await expect(first.getByLabel("Synthetic Student 14 年级", { exact: true })).toHaveValue("Year9");
  await expect(first.getByLabel("收款账号", { exact: true })).toHaveValue("00112233");
  await expect(first).toContainText("85.00");
  await page.getByRole("button", { name: "放弃修改" }).click();
  await expect(first.getByLabel("本月时薪", { exact: true })).toHaveValue("");
  expect(errors).toEqual([]);
});

test("a large save keeps confirmed teachers and retries only the rest after a failure", async ({ page }) => {
  const puts: Put[] = [];
  const errors = await openPayroll(page, 36, (body) => body.entity !== "payroll" || puts.push(body) === 2);
  const filled = teacherList(18).filter((teacher) => teacher.id !== "teacher-14");
  await upload(page, workbook([["2026年9月薪资统计表"], ["澳洲教师薪资"], headings,
    ...filled.map(({ id, name }, i) => [i + 1, name, `Synthetic Student ${id.slice(8)}`, 1, 40])]));
  await page.getByRole("button", { name: "保存修改 (17)" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "已保存 15 位，其余 2 位未保存" })).toBeVisible();
  await page.getByRole("button", { name: "保存修改 (2)" }).click();
  await expect(page.getByRole("button", { name: "保存修改", exact: true })).toBeDisabled();
  await expect(page.getByText("工作表已保存，锁定需另行确认")).toBeVisible();
  expect(puts.map((put) => [put.payload.length, put.expectedVersion])).toEqual([[15, 1], [17, 2], [17, 2]]);
  expect(new Set(puts[2]!.payload.map((row) => row.teacherId)).size).toBe(17);
  await expect(page.locator('tbody[aria-label="Synthetic Teacher 0"]').getByLabel("Synthetic Student 0 明细时薪", { exact: true })).toHaveValue("40");
  await expect(page.locator('tbody[aria-label="Synthetic Teacher 2"]').getByLabel("本月时薪", { exact: true })).toHaveValue("40");
  expect(errors).toEqual([]);
});

const saveButton = (page: Page, left: number) => page.getByRole("button", { name: `保存修改 (${left})` });
const wakePoll = (page: Page) => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });

// 33 teachers need three writes. The second write is stored, but its receipt is lost.
async function openLostReceipt(page: Page) {
  const puts: Put[] = [];
  const errors = await openPayroll(page, 68, (body) => body.entity !== "payroll" || (puts.push(body) === 2 && "lost"));
  const filled = teacherList(34).filter((teacher) => teacher.id !== "teacher-14");
  await upload(page, workbook([["2026年9月薪资统计表"], ["澳洲教师薪资"], headings,
    ...filled.map(({ id, name }, i) => [i + 1, name, `Synthetic Student ${id.slice(8)}`, 1, 40])]));
  return { puts, errors };
}

async function expectThreeWrites(page: Page, puts: Put[]) {
  await expect(page.getByText("工作表已保存，锁定需另行确认")).toBeVisible();
  await expect(page.getByRole("button", { name: "保存修改", exact: true })).toBeDisabled();
  expect(puts.map((put) => [put.payload.length, put.expectedVersion])).toEqual([[15, 1], [30, 2], [33, 3]]);
}

test("a lost receipt is settled by the next poll and only the unsent teachers stay unsaved", async ({ page }) => {
  const { puts, errors } = await openLostReceipt(page);
  let offline = true;
  await page.route("**/api/app-state?*", (route) => offline ? route.fulfill({ status: 503, json: {} }) : route.fallback());
  await saveButton(page, 33).click();
  await expect(page.getByRole("alert").filter({ hasText: "已确认保存 15 位，15 位结果待确认，3 位未保存" })).toBeVisible();
  offline = false;
  await wakePoll(page);
  await expect(page.getByRole("alert").filter({ hasText: "上一批已确认保存，其余 3 位未保存" })).toBeVisible();
  await saveButton(page, 3).click();
  await expectThreeWrites(page, puts);
  expect(errors).toEqual([]);
});

test("a poll that overtakes the recovery read confirms the write and the save continues", async ({ page }) => {
  const { puts, errors } = await openLostReceipt(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let reads = 0;
  await page.route(/\/api\/app-state\?entities=/u, async (route) => {
    if (puts.length !== 2 || ++reads > 1) return route.fallback();
    await held;
    return route.fulfill({ status: 503, json: {} });
  });
  await saveButton(page, 33).click();
  await expect.poll(() => reads).toBe(1);
  const polled = page.waitForResponse((response) => response.url().includes("/api/app-state?entities=") && response.ok());
  await wakePoll(page);
  await (await polled).finished();
  await page.waitForTimeout(200);
  release();
  await expectThreeWrites(page, puts);
  expect(errors).toEqual([]);
});

test("another administrator's newer version leaves the sent teachers unconfirmed, not unsaved", async ({ page }) => {
  const { puts, errors } = await openLostReceipt(page);
  await page.route(/\/api\/app-state\?entities=/u, (route) => {
    if (puts.length !== 2) return route.fallback();
    const payload = [...puts[1]!.payload, { ...puts[1]!.payload[0], id: "other-month", month: "2026-08" }];
    return route.fulfill({ json: { rows: [{ entity: "payroll", payload, version: 4, updated_at: "2026-10-05T00:00:00.000Z", updated_by: "other" }] } });
  });
  await saveButton(page, 33).click();
  await expect(page.getByRole("alert").filter({ hasText: "已确认保存 15 位，15 位结果待确认，3 位未保存" })).toBeVisible();
  await expect(saveButton(page, 18)).toBeDisabled();
  expect(puts).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("the salary export opens again once the last lost receipt is confirmed", async ({ page }) => {
  const puts: Put[] = [];
  const errors = await openPayroll(page, 36, (body) => body.entity !== "payroll" || (puts.push(body) === 2 && "lost"));
  const filled = teacherList(18).filter((teacher) => teacher.id !== "teacher-14");
  await upload(page, workbook([["2026年9月薪资统计表"], ["澳洲教师薪资"], headings,
    ...filled.map(({ id, name }, i) => [i + 1, name, `Synthetic Student ${id.slice(8)}`, 1, 40])]));
  let offline = true;
  await page.route("**/api/app-state?*", (route) => offline ? route.fulfill({ status: 503, json: {} }) : route.fallback());
  await saveButton(page, 17).click();
  await expect(page.getByRole("alert").filter({ hasText: "已确认保存 15 位，2 位结果待确认，0 位未保存" })).toBeVisible();
  offline = false;
  await wakePoll(page);
  await expect(page.getByRole("button", { name: "保存修改", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "导出整月 Excel" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "确认导出工资表" }).click();
  await download;
  expect(puts).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("reopening the worksheet during a save keeps it locked until the save ends", async ({ page }) => {
  const puts: Put[] = [];
  const errors = await openPayroll(page, 36, (body) => body.entity !== "payroll" || puts.push(body) < 0);
  const filled = teacherList(18).filter((teacher) => teacher.id !== "teacher-14");
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let waiting = false;
  await page.route("**/api/app-state", async (route) => {
    if (puts.length === 1 && route.request().postDataJSON()?.entity === "payroll") { waiting = true; await held; }
    return route.fallback();
  });
  await upload(page, workbook([["2026年9月薪资统计表"], ["澳洲教师薪资"], headings,
    ...filled.map(({ id, name }, i) => [i + 1, name, `Synthetic Student ${id.slice(8)}`, 1, 40])]));
  await saveButton(page, 17).click();
  await expect.poll(() => waiting).toBe(true);
  await page.evaluate(() => { location.hash = "section=ava-calendar"; });
  await expect(page.getByRole("region", { name: "教师薪资工作表" })).toBeHidden();
  await page.goBack();
  const rate = page.locator('tbody[aria-label="Synthetic Teacher 2"]').getByLabel("本月时薪", { exact: true });
  await expect(rate).toBeVisible();
  await expect(rate).not.toBeEditable();
  release();
  await expect(page.getByText("工作表已保存，锁定需另行确认")).toBeVisible();
  await expect(rate).toBeEditable();
  await expect(rate).toHaveValue("40");
  expect(puts.map((put) => put.expectedVersion)).toEqual([1, 2]);
  expect(errors).toEqual([]);
});

test("last month rereads the roster and the import fills only its blank grades", async ({ page }) => {
  let reads = 0;
  await page.route("**/api/payroll/grades", (route) => {
    reads += 1;
    const { month: asked, pupils } = route.request().postDataJSON();
    return route.fulfill({ json: { month: asked, grades: pupils.map(() => "Year7"), reviews: pupils.map(() => []) } });
  });
  const errors = await openPayroll(page);
  await expect(page.getByText(/^腾讯年级/)).toBeVisible();
  const before = reads;
  await page.getByRole("button", { name: "重新读取" }).click();
  await expect.poll(() => reads).toBe(before + 1);
  await expect(page.getByRole("button", { name: "导入薪资表" })).toBeEnabled();
  await upload(page, workbook([["2026年9月薪资统计表"], ["澳洲教师薪资"], headings,
    [1, "Synthetic Teacher 0", "Synthetic Student 0", 1, 40, null, null, null, "Year8"], [null, null, "Synthetic Student 14", 1, 45]]));
  const first = page.locator('tbody[aria-label="Synthetic Teacher 0"]');
  await expect(first.getByLabel("Synthetic Student 0 年级", { exact: true })).toHaveValue("Year8");
  await expect(first.getByLabel("Synthetic Student 14 年级", { exact: true })).toHaveValue("Year7");
  await expect(page.locator('tbody[aria-label="Synthetic Teacher 2"]').getByLabel("Synthetic Student 2 年级", { exact: true })).toHaveValue("Year7");
  expect(errors).toEqual([]);
});

test("a file that finishes reading after the view changed fills nothing", async ({ page }) => {
  const errors = await openPayroll(page);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      await new Promise<void>((resolve) => window.addEventListener("finish-read", () => resolve(), { once: true }));
      document.body.dataset.read = "done";
      return read.call(this);
    };
  });
  await upload(page, workbook([["2026年9月薪资统计表"], ["澳洲教师薪资"], headings, [1, "Synthetic Teacher 2", "Synthetic Student 2", 1, 50]]));
  await expect(page.getByRole("button", { name: "正在匹配…" })).toBeVisible();
  const views = page.getByRole("group", { name: "薪资视图" });
  await views.getByRole("button", { name: "审核与同步" }).click();
  await expect(page.locator(".payroll-summary")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-read")));
  await expect(page.locator("body")).toHaveAttribute("data-read", "done");
  await page.waitForTimeout(500);
  await expect(views.getByRole("button", { name: "工作表" })).toBeEnabled();
  await views.getByRole("button", { name: "工作表" }).click();
  await expect(page.getByRole("button", { name: "导入薪资表" })).toBeEnabled();
  await expect(page.locator('tbody[aria-label="Synthetic Teacher 2"]').getByLabel("本月时薪", { exact: true })).toHaveValue("");
  expect(errors).toEqual([]);
});

test("all references apply at once and keep different student rates", async ({ page }) => {
  const errors = await openPayroll(page);
  await upload(page, workbook([["2026年8月薪资统计表"], ["澳洲教师薪资"], headings,
    [1, "Synthetic Teacher 0", "Synthetic Student 0", 1, 40], [null, null, "Synthetic Student 14", 1, 60], [2, "Synthetic Teacher 2", "Synthetic Student 2", 1, 50]]));
  await page.getByRole("button", { name: "全部采用参考 (2)" }).click();
  await expect(page.getByRole("button", { name: "保存修改 (2)" })).toBeEnabled();
  const first = page.locator('tbody[aria-label="Synthetic Teacher 0"]');
  await expect(first.getByLabel("本月时薪", { exact: true })).toHaveValue("40");
  await expect(first.getByLabel("Synthetic Student 14 明细时薪", { exact: true })).toHaveValue("60");
  await expect(first).toContainText("100.00");
  await expect(page.locator('tbody[aria-label="Synthetic Teacher 2"]').getByLabel("本月时薪", { exact: true })).toHaveValue("50");
  expect(errors).toEqual([]);
});
