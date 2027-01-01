import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { DEMO_COOKIE_NAME, getCurrentDemoSession } from "@/lib/demo-auth";
import { hasFullAdminAccess, NIXON_COOKIE_NAME } from "@/lib/nixon-auth";
import { melbourneHourDate } from "@/lib/monthly-hour-period";
import { gradeReviews, payrollGrades, readGradeRoster } from "@/lib/payroll-grades";
import { previous } from "@/lib/payroll-reference";
import { callTencentDocsTool } from "@/lib/tencent-docs-smartsheet";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;

// Resolve the private file within the approved account. A same-title copy must never be selected.
const fileFingerprint = "ba791d3c1da900e400b995ce75bfbe2ca85d3e54e5db40cfcaca219dc3b4db22";
const sheetId = "f7mh7n";
function noStore(payload: unknown, status = 200) {
  return NextResponse.json(payload, { status, headers: { "Cache-Control": "private, no-store" } });
}
async function findRoster(token: string) {
  const { list } = await callTencentDocsTool({ token, name: "manage.search_file", arguments: {
    search_key: "学员信息管理", search_type: "title", file_types: ["sheet"], disable_ai_search: true, size: 50,
  } });
  if (!Array.isArray(list)) throw new Error("grade_search_failed");
  const matches = list.filter((file) => typeof file?.file_id === "string"
    && createHash("sha256").update(file.file_id).digest("hex") === fileFingerprint);
  if (matches.length !== 1 || !matches[0].modify_time) throw new Error("grade_file_unavailable");
  return matches[0] as { file_id: string; modify_time: string };
}
async function readRoster(token: string) {
  const file = await findRoster(token);
  const { file_id } = file;
  const { sheets } = await callTencentDocsTool({ token, name: "sheet.get_sheet_info", arguments: { file_id } });
  if (!Array.isArray(sheets)) throw new Error("grade_sheet_unavailable");
  const targets = sheets.filter((sheet) => sheet?.sheet_id === sheetId && sheet.sheet_type === "worksheet" && !sheet.hidden);
  if (targets.length !== 1) throw new Error("grade_sheet_unavailable");
  const rows = await readGradeRoster(targets[0].row_count, targets[0].col_count, async (start_row, end_row, start_col, end_col) => {
    const result = await callTencentDocsTool({ token, name: "sheet.get_cell_data", arguments: {
      file_id, sheet_id: sheetId, start_row, end_row, start_col, end_col, return_csv: true,
    } });
    return result.csv_data;
  });
  if ((await findRoster(token)).modify_time !== file.modify_time) throw new Error("grade_roster_changed");
  return rows;
}
function validPupils(pupils: unknown): pupils is Parameters<typeof payrollGrades>[0] {
  return Array.isArray(pupils) && pupils.length > 0 && pupils.length <= 3000 && pupils.every((pupil) =>
    [undefined, true].includes(pupil?.shared) && [pupil?.name, pupil?.member, pupil?.original].every((v) => typeof v === "string" && v.length <= 200 && v.trim()));
}

async function checkAccess() {
  const jar = await cookies();
  const resolved = await getCurrentDemoSession(jar.get(DEMO_COOKIE_NAME)?.value);
  if (!("session" in resolved)) return noStore({ error: "请重新登录。" }, resolved.status);
  if (!hasFullAdminAccess(resolved.session, jar.get(NIXON_COOKIE_NAME)?.value)) {
    return noStore({ error: "仅超级管理员可核对年级。" }, 403);
  }
}
function validRequest(request: Request) {
  const size = Number(request.headers.get("content-length"));
  return request.headers.get("content-type")?.startsWith("application/json") && Number.isSafeInteger(size) && size > 0 && size <= 512_000;
}

// The roster holds today's grades only, so older months must not use it.
function openMonth(month: unknown) {
  const today = melbourneHourDate().slice(0, 7);
  return month === today || month === previous(today);
}

// Read-only lookup. Keep the requested identities out of URLs, Tencent calls and error messages.
export async function POST(request: Request) {
  const denied = await checkAccess();
  if (denied) return denied;
  if (!validRequest(request)) return noStore({ error: "年级核对请求无效。" }, 400);
  const body = await request.json().catch(() => null);
  const month = body?.month;
  if (!openMonth(month) || !validPupils(body.pupils)) return noStore({ error: "仅可核对本月或上月学生。" }, 400);
  try {
    const rows = await readRoster(process.env.TENCENT_DOCS_TOKEN?.trim() ?? "");
    if (!openMonth(month)) throw new Error("grade_month_changed");
    const grades = payrollGrades(body.pupils, rows);
    return noStore({ month, grades, reviews: gradeReviews(body.pupils, rows, grades) });
  } catch {
    return noStore({ error: "腾讯总表暂时无法核对，未使用历史年级。" }, 503);
  }
}
