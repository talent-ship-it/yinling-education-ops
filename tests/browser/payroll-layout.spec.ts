import { expect, test, type Page } from "@playwright/test";

const month = "2026-09";
const entities = ["students", "teachers", "tasks", "bookings", "courses", "lpItems", "operations", "renewals", "payroll", "messages", "files", "audit"];
const teachers = Array.from({ length: 8 }, (_, index) => ({ id: `teacher-${index * 2}`, name: `Synthetic Teacher ${index * 2}`, initials: "ST", subjects: ["Y8 English"],
  timezone: "Australia/Melbourne", availability: "", load: 0, capacity: 10, acceptsStudents: true, note: "", availabilityWindows: [] }));

function evidence(source: string) {
  const items = Array.from({ length: 16 }, (_, index) => {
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

async function openPayroll(page: Page) {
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
      case "/api/app-state": return route.fulfill({ json: url.searchParams.get("mode") === "versions" ? { versions: rows } : { rows, ...snapshots } });
      case "/api/audit": return route.fulfill({ json: { entries: [] } });
      case "/api/jiaowubao-open-api/completed-lessons":
        return route.request().method() === "GET" ? route.fulfill({ json: evidence(url.searchParams.get("source")!) }) : route.fulfill({ status: 403, json: {} });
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
