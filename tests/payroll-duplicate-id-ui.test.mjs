import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const clientPath = new URL("../app/operations-client.tsx", import.meta.url);

test("salary export uses committed summaries and blocks an unresolved write before download", async () => {
  const source = await readFile(clientPath, "utf8");
  const exportPath = source.slice(source.indexOf("const exportCurrentPayroll = async"), source.indexOf("downloadPayrollExcel({"));
  assert.ok(source.includes("payrollWrites.commit((attempt) => commitPayroll("));
  assert.ok(source.includes("loadCommittedPayrollForExport(fetch, payrollVersionAtStart, payrollState)"));
  assert.ok(exportPath.includes("committed = await loadSalarySummaries(salaryExport, payrollVersionAtStart)"));
  assert.ok(exportPath.includes("payrollWrites.ready()"));
  assert.ok(exportPath.includes("committedSalaryRow("));
  assert.ok(!source.includes("payrollVersionMatches("));
});

test("payroll rows use occurrence-safe display keys and source-indexed mutations", async () => {
  const source = await readFile(clientPath, "utf8");

  assert.match(source, /type PayrollDisplayRow = PayrollRow & \{[\s\S]*viewKey: string;[\s\S]*sourceIndex: number \| null;/);
  assert.match(source, /payrollDisplayKey\("persisted", row\.id, ordinal\)/);
  assert.match(source, /key=\{row\.viewKey\}/);
  assert.match(source, /setSelectedPayrollKey\(row\.viewKey\)/);
  assert.match(source, /setPayrollDraftSourceIndex\(selectedPayroll\.sourceIndex\)/);
  assert.match(source, /const draftSourceIndex = payrollDraftSourceIndex;/);
  assert.match(source, /index === targetIndex \? updated : row/);
  assert.doesNotMatch(source, /selectedPayrollId|setSelectedPayrollId/);
});

test("editing a saved payroll row replaces stale zero-hour groups with the refreshed draft", async () => {
  const source = await readFile(clientPath, "utf8");
  const submit = source.slice(source.indexOf("const submitPayrollEdit ="), source.indexOf("const submitLp ="));
  const update = submit.slice(submit.indexOf("...persistedDraft,"), submit.indexOf("salaryBlockReason(updated)"));
  assert.ok(update.includes("zeroHourSourceKeys: payrollDraft.zeroHourSourceKeys,"));
});

test("legacy review keeps verified student notes and requires consent to remove unmatched ones", async () => {
  const source = await readFile(clientPath, "utf8");
  const submit = source.slice(source.indexOf("const submitPayrollEdit ="), source.indexOf("const submitLp ="));
  assert.ok(source.includes("reviewSalaryAnnotations("));
  assert.ok(submit.includes("annotations: payrollDraft.annotations,"));
  assert.ok(submit.includes('!data.has("discardUnmatchedAnnotations")'));
  assert.ok(source.includes('name="discardUnmatchedAnnotations" required'));
});

test("a missing payroll snapshot leaves retry and discard reachable outside the sheet", async () => {
  const source = await readFile(clientPath, "utf8");
  const view = source.slice(source.indexOf("const sheetDirty ="), source.indexOf("<PayrollSheet key="));
  assert.ok(view.includes("!sheetFeed"));
  assert.ok(view.includes("重新读取快照"));
  assert.ok(view.includes("放弃修改"));
  assert.ok(view.includes('setPayrollSheetState({ stamp: "", edits: new Map() })'));
  assert.ok(source.includes("[jiaowubaoCompletedLessonReadMonth, payrollReadAttempt]"));
});

test("editing a refreshed source requires an explicit adjustment decision", async () => {
  const source = await readFile(clientPath, "utf8");
  assert.match(source, /hourAdjustment: persisted\.hourAdjustment,/);
  assert.match(source, /adjustmentNeedsReview: !payrollRowIsCurrent\(persisted, feed\)/);
  assert.match(source, /name="adjustmentDecision"[^>]+required/);
  assert.match(source, /payrollDraft\.hourAdjustment\.reason/);
  assert.match(source, /hourAdjustmentReview: review/);
});

test("payroll export and locking fail closed on stale or missing current JWB evidence", async () => {
  const source = await readFile(clientPath, "utf8");

  assert.match(source, /const \[jiaowubaoCompletedLessonExporting, setJiaowubaoCompletedLessonExporting\] = useState\(false\)/);
  assert.match(source, /const exportCurrentPayroll = async \(mode: "hours_complete" \| "salary_month"/);
  assert.match(source, /onConfirm: \(\) => exportCurrentPayroll\("salary_month", template, review\)/);
  assert.match(source, /onConfirm: \(\) => exportCurrentPayroll\("salary_month", \{\}, review\)/);
  assert.match(source, /if \(mode === "salary_month" && !template && !canExportSalary\) return null/);
  assert.match(source, /const reviewedFeed = reviewedPayrollFeed\(mode, template\)/);
  assert.match(source, /const paymentMode = freshFeed\.provisional \|\|/);
  assert.match(source, /template: salaryExport \? template : undefined/);
  assert.match(source, /onConfirm: \(\) => exportCurrentPayroll\("salary_month"\)/);
  assert.match(source, /salaryExport && salaryNeedsReview\(row\)/);
  assert.match(source, /function salaryNeedsReview[\s\S]*row\.status !== "已锁定"/);
  assert.match(source, /hourAdjustment: paymentMode === "review_only" \? undefined : row\.hourAdjustment/);
  assert.match(source, /name="hourDelta"/);
  assert.match(source, /name="adjustmentReason"/);
  assert.match(source, /freshFeed = await loadAllJiaowubaoCompletedLessonPages\(\{ month \}\)/);
  assert.match(source, /jiaowubaoCompletedMonthEvidenceMatchesExportVersion\(\{[\s\S]*current: reviewedFeed,[\s\S]*fresh: freshFeed,[\s\S]*month,[\s\S]*\}\)/);
  assert.match(source, /setJiaowubaoCompletedLessonFeed\(freshFeed\);[\s\S]*return;/);
  assert.match(source, /const currentEvidence = currentJiaowubaoPayrollExportEvidence\(source\)/);
  assert.match(source, /const sourceVersionIsCurrent = payrollRowIsCurrent\(row, freshFeed\)/);
  assert.match(source, /paymentMode = freshFeed\.provisional \|\| row\.paymentReviewOnly \|\| !source \|\| !sourceVersionIsCurrent[\s\S]*!jiaowubaoCompletedLessonCanGeneratePayroll\(source\.summary\) \|\| row\.status === "需核对"/);
  assert.match(source, /sourceHours: currentEvidence\.sourceHours,[\s\S]*sourceLessonCount: currentEvidence\.sourceLessonCount,[\s\S]*lines: currentEvidence\.lines/);
  assert.doesNotMatch(source, /source\?\.summary\.sourceHours \?\? row\.sourceHours/);
  assert.doesNotMatch(source, /lines: \(row\.lines \?\? \[\]\)\.map/);
  assert.match(source, /if \(!source\) \{[\s\S]*没有当前月份的教务宝来源资料，不能锁定或付款/);
  assert.match(source, /if \(!payrollRowIsCurrent\(row, feed\)\)/);
  assert.match(source, /pinPayrollWrite\(item, freshFeed\)/);
  assert.match(source, /pinPayrollWrite\(row, freshFeed\)/);
  assert.match(source, /const sourceReviewReason = currentFeedForRow && sourceEvidence[\s\S]*!source[\s\S]*当前月份没有教务宝来源资料[\s\S]*!payrollRowIsCurrent\(row, currentFeedForRow\)[\s\S]*JIAOWUBAO_PAYROLL_SOURCE_VERSION_REVIEW_REASON/);
  assert.match(source, /currentFeedForRow \? \{[\s\S]*sourceHours: null,[\s\S]*sourceLessonCount: null,[\s\S]*lines: \[\] as PayrollLine\[\]/);
  assert.match(source, /const canExportCurrentPayroll = jiaowubaoCompletedMonthEvidenceReadyForExport[\s\S]*&& !jiaowubaoCompletedLessonExporting/);
  assert.match(source, /jiaowubaoCompletedLessonExporting \? "校验来源…" : "导出课时"/);
});

test("payroll export pins live payroll state and separates source-read from workbook failures", async () => {
  const source = await readFile(clientPath, "utf8");
  const exportPath = source.slice(
    source.indexOf("const exportCurrentPayroll = async (mode:"),
    source.indexOf("return (", source.indexOf("const exportCurrentPayroll = async (mode:")),
  );

  assert.match(exportPath, /const renderedPayrollPayload = JSON\.stringify\(payrollState\)/);
  assert.match(exportPath, /const payrollPayloadAtStart = JSON\.stringify\(getCurrentPayrollState\(\)\)/);
  assert.match(exportPath, /const payrollVersionAtStart = getCurrentPayrollVersion\(\)/);
  assert.match(exportPath, /if \(payrollPayloadAtStart !== renderedPayrollPayload\)[\s\S]*薪资资料已更新，请核对后重试/);
  assert.match(exportPath, /const payrollSnapshotStillCurrent = \(\) => \([\s\S]*getCurrentPayrollVersion\(\) === payrollVersionAtStart[\s\S]*JSON\.stringify\(getCurrentPayrollState\(\)\) === payrollPayloadAtStart/);
  assert.equal((exportPath.match(/if \(!payrollSnapshotStillCurrent\(\)\)/g) ?? []).length, 2);
  assert.match(exportPath, /freshFeed\.teacherEvidenceSourceKeys\.entries\(\)/);
  assert.match(exportPath, /if \(!teacherLessonSourceKeysByTeacher\.has\(row\.teacherKey\)\)[\s\S]*teacherLessonSourceKeysByTeacher\.set\(row\.teacherKey, \[\]\)/);
  assert.match(exportPath, /teacherLessonSourceKeys,[\s\S]*matchCounts:/);
  assert.match(exportPath, /try \{[\s\S]*freshFeed = await loadAllJiaowubaoCompletedLessonPages\(\{ month \}\);[\s\S]*\} catch \{[\s\S]*导出前无法读取最新教务宝双源资料/);
  assert.match(exportPath, /downloadPayrollExcel\([\s\S]*\} catch \{[\s\S]*薪资工作簿校验或下载准备失败/);
  assert.doesNotMatch(exportPath, /薪资工作簿校验或下载准备失败[，\s\S]*来源不可用/);
});

test("payroll locking revalidates fresh JWB and the exact raw row after confirmation", async () => {
  const source = await readFile(clientPath, "utf8");
  const lockPath = source.slice(
    source.indexOf("const revalidateJiaowubaoPayrollLock = async"),
    source.indexOf("const exportCurrentPayroll = async (mode:"),
  );

  assert.match(lockPath, /freshFeed = await loadAllJiaowubaoCompletedLessonPages\(\{ month: activePayrollMonth \}\)/);
  assert.match(lockPath, /jiaowubaoCompletedMonthEvidenceMatchesExportVersion\(\{[\s\S]*current: reviewedFeed,[\s\S]*fresh: freshFeed/);
  assert.equal((lockPath.match(/await revalidateJiaowubaoPayrollLock\(/g) ?? []).length, 2);
  assert.equal((lockPath.match(/getCurrentPayrollState\(\)/g) ?? []).length, 2);
  assert.equal((lockPath.match(/payrollLockSnapshotIsCurrent\(/g) ?? []).length, 4);
  assert.equal((lockPath.match(/jiaowubaoPayrollSourceLockBlockReason\(currentRow, freshFeed\)/g) ?? []).length, 2);
  assert.match(lockPath, /onConfirm: async \(\) => \{[\s\S]*await revalidateJiaowubaoPayrollLock\(\[row\]\)[\s\S]*getCurrentPayrollState\(\)[\s\S]*mutatePayrollAndCommit/);
  assert.match(lockPath, /const expectedRows = readyTargets\.map[\s\S]*await revalidateJiaowubaoPayrollLock\(expectedRows\)[\s\S]*getCurrentPayrollState\(\)[\s\S]*mutatePayrollAndCommit/);
});

test("payroll mutation controls are disabled while a validated export is running", async () => {
  const source = await readFile(clientPath, "utf8");

  assert.match(source, /disabled=\{jiaowubaoCompletedLessonExporting\}[\s\S]*onClick=\{\(\) => setModal\("payrollNew"\)\}/);
  assert.match(source, /disabled=\{jiaowubaoCompletedLessonExporting \|\| !hasReadyJiaowubaoEvidenceForPayrollMonth[\s\S]*onClick=\{lockAllReadyPayroll\}/);
  const editor = source.slice(source.indexOf("const editPayrollTeacher ="), source.indexOf("const sheetDirty ="));
  assert.match(editor, /disabled=\{jiaowubaoCompletedLessonExporting \|\| options\?\.blocked\}/);
  assert.match(editor, /onClick=\{\(\) => \{[\s\S]*setModal\("payrollEdit"\)/);
  assert.match(source, /\{editPayrollTeacher\(selectedPayroll\)\}/);
  assert.match(source, /disabled=\{jiaowubaoCompletedLessonExporting \|\| Boolean\(jiaowubaoPayrollLockBlockReason\(selectedPayroll\)\)\}/);
});
