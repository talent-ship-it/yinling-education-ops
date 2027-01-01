import { expect, test, type Page } from "@playwright/test";

const month = "2026-09";
const entities = ["students", "teachers", "tasks", "bookings", "courses", "lpItems", "operations", "renewals", "payroll", "messages", "files", "audit"];

function evidence(source: string) {
  const items = Array.from({ length: 16 }, (_, index) => {
    const common = { calendarId: `cal-${index}`, lessonDate: `${month}-07`, timeTitle: "19:00-20:00", courseTitle: `Synthetic Course ${index}`, teamTitle: null };
    const teacher = { role: "primary", sourceTeacherId: `source-${index}`, sourceTeacherName: `Synthetic Teacher ${index}`, teacherId: null, teacherName: null, teacherMatch: "unmatched" };
    return source === "schedules"
      ? { ...common, sourceKey: `jwb-open-api:schedule:cal-${index}`, teachers: [{ ...teacher, sourceTeacherHours: 1 }] }
      : { ...common, sourceKey: `jwb-open-api:lesson:branch-1:cal-${index}:member-${index}`, branchId: "branch-1", memberId: `member-${index}`, memberName: `Synthetic Student ${index}`,
        hours: 1, isTrial: false, attendanceCode: 1, attendanceTitle: "已到达", studentId: null, studentName: null, displayStudentName: null, studentMatch: "unmatched", teachers: [teacher] };
  });
  return { state: "complete", source, month, revision: `sha256:${"a".repeat(64)}`, projectionRevision: `sha256:${"b".repeat(64)}`, rowCount: items.length,
    pageIndex: 0, pageCount: 1, publishedAt: "2026-10-01T00:00:00.000Z", dataThrough: "2026-09-30", provisional: false, items };
}

async function openPayroll(page: Page) {
  const empty = Object.fromEntries(entities.map((entity) => [entity, []]));
  const versions = Object.fromEntries(entities.map((entity) => [entity, 1]));
  const snapshots = {
    managedExamSnapshot: { versions: { students: 1, tasks: 1 }, students: [] },
    managedTrialPaymentSnapshot: { versions: { students: 1, tasks: 1, bookings: 1, lpItems: 1 }, students: [] },
  };
  const rows = entities.map((entity) => ({ entity, payload: [], version: 1, updated_at: "2026-10-01T00:00:00.000Z", updated_by: "synthetic" }));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-10-05T00:00:00.000Z"));
  await page.context().route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case "/api/demo-session": return route.fulfill({ json: { ok: true, user: "Nixon", role: "admin", mustChangePassword: false } });
      case "/api/nixon-session": return route.fulfill({ json: { ok: true } });
      case "/api/app-snapshot": return route.fulfill({ json: { ...empty, versions, ...snapshots } });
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

for (const [name, width, height] of [["desktop", 1185, 726], ["wide", 1600, 900], ["tablet", 800, 1000], ["phone", 390, 844]] as const) {
  test(`payroll uses the full width and keeps both views usable on ${name}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const errors = await openPayroll(page);
    await expect(page.locator(".sidebar")).toBeHidden();
    const main = (await page.locator(".main-stage").boundingBox())!;
    expect([main.x, main.width]).toEqual([0, width]);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    expect(await fits()).toBe(true);
    await page.screenshot({ path: info.outputPath(`${name}-sheet.png`) });

    const views = page.getByRole("group", { name: "薪资视图" });
    if (name === "phone") expect((await views.boundingBox())!.width).toBe((await page.locator(".view-heading").boundingBox())!.width);
    await views.getByRole("button", { name: "审核与同步" }).click();
    await expect(page.locator(".payroll-summary")).toBeVisible();
    await expect(page.locator(".topbar-brand")).toBeVisible();
    const active = views.getByRole("button", { name: "审核与同步" });
    await expect(active).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => await active.evaluate((button) => getComputedStyle(button).backgroundColor)
      !== await views.getByRole("button", { name: "工作表" }).evaluate((button) => getComputedStyle(button).backgroundColor)).toBe(true);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    await expect(page.getByRole("button", { name: "同步教务宝已消课" })).toBeVisible();
    expect(await fits()).toBe(true);
    await page.screenshot({ path: info.outputPath(`${name}-review.png`) });
    await views.getByRole("button", { name: "工作表" }).click();
    await expect(page.getByRole("region", { name: "教师薪资工作表" })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
