# 教师月表上线与验证

## 教师薪资表格补填与原版导出

已复现并修复班级名误判。工作表按实际试听分组和来源匹配，名单不再从拼接文字推断课型。回归含「测试备考班」「试听后常规班」，另用排课和消课同步改为试听验证阻断。56 项相关测试、隔离 npm test 2,927/2,927、TS、Fallow、API 边界通过。lint 0 错误、1 条原有警告。EGO 39 合成样本撤回 949 试听，保留 951 常规，补录 948 英语「测试备考班」，只提示试听备注。确认、刷新后常规补填保留，已换到 948，另行锁定后按单一老师筛选导出仍有 4 位。Excel 读回 2 小时 56.66 AUD / 261.77 CNY，5.5 小时待核，合计 7.5 小时，月金额「缺少数据」。未写真实薪资。待接续原复核及新版发布检查。

已推送 PR #167 `1e81d26e7c8b5f5d962a1ef199d43625e1d96db8`，树 `67655814afaade2f519623d53056d55c0393067e`，核实远端 16 个文件一致。原审查员 sa-0-c1d93c59 接续 deleg_cb11d2e3。GitHub 52749329902、52749326033，共 11 项均通过。实时跟踪 EOF 后逐项读取两组作业，均为 2,926 项应用、138 项浏览器、24 项接收服务和 SQL 通过。预览 8958509066 READY，构建体积合规。独立复核 BLOCK，试听备注已正确留待核对，但补录的同组常规课若班名含「测试」且成为新的首课，会误提示删除常规补填。暂停合入，复现后按实际分组和名单比对。

本地已修正仅排课标题标为试听时的串填。随年级备注保存原工作表的试听标记和课节键，重核仅从原行仍存在的同组课节匹配。切换课型、合并拆分、成员错配或旧记录缺匹配依据时保留明确核对。校验重复、跨行、越界来源。43 项针对性测试与隔离 npm test 2,926/2,926、TS、Fallow、API 边界通过。lint 0 错误、1 条既有警告。EGO 37 仅合成样本，缺分校且标题缺失时不可编辑。改用已知分校，撤回同组一节试听和一节常规，未确认不能删、取消保留三行补填。确认后仅移除试听备注，常规课由 948 绑定到 951，刷新后两行保留。单独锁定并从单一老师筛选导出，Excel 回读 4 位，合计 6.75 小时，已锁 1.25 小时 35.41 AUD / 163.59 CNY，5.5 小时待核、整月金额缺少数据。未改真实薪资。待原审查员复核和发布检查。

复核 BLOCK  提交 `71976d79dbc1b8d4976e143113ade011a856d928`，树 `8f8e527111789a04c9eff2cc4c7eee72d74f3d52` 已与远端 PR #167 核对。原审查员 sa-0-c1d93c59 接续 deleg_5e80ded7。GitHub 52744882834、52744877686 共 11 项检查通过，每组含 2,925 项应用、138 项浏览器、24 项接收服务测试及 SQL。主机预览 8957927744 READY，前端体积在原上限内。远端 16 个文件与本地提交一致。原跟踪连接 EOF，分开核对每项实际结果后确认通过。原审查员指出仅排课标题含试听时，撤回该节可将其年级备注误绑到同组常规行。暂停合并，补回归并按原工作表分组核对。

修订  `594dfc3e647399a0ba9df538448b83e855c906f0`，树 `9af63652765eeb946d8240d7bbb832173d668d54`。已推送同一 PR #167，远端分支和提交树一致。原审查员 sa-0-c1d93c59 接续只读复核 deleg_8be3294d。GitHub 52739783245、52739775067 各 2,924 项应用、138 项浏览器、24 项接收服务及 SQL 通过。共 11 项全绿，预览 8957320528 已就绪，构建体积符合上限。复核 BLOCK，同组两节课撤回绑定备注的首节后，另一节仍在但备注无法继承。本地新增回归已复现并修正。只继承同分校同成员且在两次快照中均有记录、唯一对应的组；成员、姓名、试听标记变更、部分撤回或备注冲突保留核对。隔离 npm test 2,925/2,925、TS、Fallow、API 边界通过，lint 0 错误，1 条原有警告。EGO 34 合成验收确认撤课后同组备注从 949 绑定至 951，小组 0.75 降至 0.25 小时。经详情保存、刷新、另行核实分校锁定，Excel I9 保留年级和备注。筛选一位仍导出 4 位，共 6.75 小时，5.5 小时待核，月金额显示缺少数据。待修订复核、远程检查和生产只读验收。

候选  PR #167，提交 `27b273f4911bcebfafc1ffd1f537be86719d4101`，树 `13545a5732a6ebdd6d4c868b35e68a1d3f2597b0`。首次 lint 的渲染期 ref 错误已修复，最终 lint 0 错误、1 条既有警告。GitHub 11/11，push 和 PR 各 2,921 项应用、138 项浏览器、24 项接收服务及 SQL 通过。Preview 8950599070 已就绪。审查员 sa-0-c1d93c59 首次复核 deleg_35020ccc 因会话压缩中断，未给出结论。接续复核 deleg_9a6da6b3 给出 BLOCK。旧详情在月份来源更新后会抹掉未变动的学员补填，快照不可用时草稿无法放弃。已在合成服务复现并修正。EGO 32 核实旧详情保存后两组年级及备注经重载和锁定后仍在 I8、I9，筛选单人仍含整月 4 位。模拟快照失败可重读恢复草稿或放弃并切换月份。隔离 npm test 2,924/2,924、TS、Fallow 和 API 边界通过，lint 0 错误、1 条原有警告。修正测试源后，单个学员改名只提示该条。未确认不能保存，取消可保留两组补填，明确移除后仅该条清空，刷新仍保留小组年级和备注。待原审查员复核修订版和远程发布检查。EGO 实测问题筛选下 Y10 输入完整且保留焦点，列定位正确。EGO 30 合成重验两个编辑入口、4 位跨教师筛选后批量保存、刷新、批量锁定，筛选一位仍导出整月。三地区计 6.75 小时，独立复算 10 个金额全符，折 406.77 元仅为测试。纯课时版 15 个金额格全空且无测试收款资料。正式验收只读，禁止修改真实薪资或下载。

目标  简化原薪资页，按月份、教师及问题格筛选，表内补填后导出整月。沿用原管理员权限、教师月时薪、双源角色课时、分校核实及另行锁定，来源问题不得手填放行。只用合成数据测试保存和导出。

基线  从 `4a14928917131de1f62eec5f2c4d4d9cadf5b9ee` 启动 `codex/payroll-template-grid-20261230`。原工作区仅有前次上线的本地任务记录，保留。10 月模板及 11 月同版文件已核实。仅使用无个人数据的表头、样式及布局，当月课时图重新生成。禁止复制上月数值、私人内容或打印机二进制配置。

选型  复用月快照、角色分组、并发保存、锁定检查和 Open XML 写入器。参考 Carbon 工具栏、W3C 键盘操作和 UI UX Pro Max 表单规则。ExcelJS 4.4.0（MIT，9 个依赖，更新超过一年）及 fflate 0.8.4（MIT，无运行依赖）均不引入，已有代码支持本次工作。npm audit --omit=dev 仍报告 3 项中危。

进度  工作表已接通月份、教师及问题筛选、补填、管理员核实、单独锁定和整月导出。旧工资明细与纯课时版保留在审核区。合成环境实测在缺年级筛选下输入 Y10 曾只留下 Y，已补回归，编辑时保留当前行。首次回读合成文件确认整月 4 位、已锁 1 位、待核 3 位、总课时 6.75、单表 13 列、1 张当月图片，未锁定无金额。下一步验收修订版与发布检查。

生产验收已完成  2026-12-30 01:22:49 珀斯时间，[PR #166](https://github.com/talent-ship-it/yinling-education-ops/pull/166) 已上线，正式域名指向 `4a14928917131de1f62eec5f2c4d4d9cadf5b9ee`，生产部署 `8937312349` 成功。主分支 `52573439031` 全部 4 项通过，含 2,916 项应用测试、138 项浏览器检查、24 项接收服务测试及 SQL。跟踪连接中断后已直接核实所有结果。应用依赖审计仍报 3 项中危，本次未调整依赖。

11 月线上核对  EGO 在正式域名切换后重新加载已登录的 2026-11 薪资页。待核区 3 组从 46、10、2 节更正为 23、5、1 节，合计 29 节，与前次来源核对一致。11 页共 101 份可选草稿，分校全部待核实，0 份可审核，0 份已锁定，单人和批量锁定均禁用。仅更正显示，保留来源异常。未同步、保存、锁定、撤销、下载或发送真实工资。原窗口已回到第 1 页。

待核区已合入  [PR #166](https://github.com/talent-ship-it/yinling-education-ops/pull/166) 修订提交 `f84f4f2ebfd29dec0d240ab8bfe6f418effb8d6c` 已由原审查员复查通过。GitHub 11 项检查全部通过，push 和 pull_request 各通过 2,916 项应用测试、138 项浏览器检查、24 项接收服务测试和 SQL 检查。预览部署 `8937110462` 成功。2026-12-30 01:19:50 珀斯时间合入 main `4a14928917131de1f62eec5f2c4d4d9cadf5b9ee`，文件树 `baeb99976355769f77b77defc681b94506c31569` 与复核版本一致。

待核区计数复查  [PR #166](https://github.com/talent-ship-it/yinling-education-ops/pull/166) 的第一版 `65dd550` 在同课两个角色归到同一教师时，误把一条消课证据和两条排课角色显示为一节。已复现并复用每条记录内的教师重复检查。配对的课节和未配对的来源记录分别标明单位，同课独立主讲仍计一节。仅调整只读面板，未修改工资和课时原始证据。

本机复测  240 项相关测试、隔离构建和 2,916 项单元测试通过。类型、架构、Fallow 通过，lint 无错误，保留一条原有警告。EGO 合成数据确认重复角色保留 3 条来源记录，独立主讲 1 节，另外两组 1 节和 2 节，待核区保持只读，分校待核草稿仍禁止锁定。提交后由原审查员复核，检查同一提交的 CI 和预览，再合入并在生产环境只读验收。

合入进度  PR #165 独立复核 `deleg_a59ace7e` 通过，审核提交 `b9ff5df28d9ba77c842b990e8249b0bf3420efe3`。预览 `8935915752` 和 11 项检查通过，已从两组日志分别确认 2,913 项应用、138 项浏览器、24 项接收器测试及 SQL。2026-12-30 00:35:07 HKT 合入 main `d24debcb65712026793b74468f2f280af5e66e88`，唯一父提交为 `9d995349d5abd0a8acd5c5cfe42443a5defbdddd`，树 `4082b21af141915beb1f786fec4514a962164cb8` 与复核版本一致。主线 `52565163054` 4 项检查和正式部署 `8936273314` 已通过，生产域名核实为该版本。EGO 只读核对了 2026-11 全部 11 页，101 份待核草稿均需核实分校，可审核和已锁定均为 0。未操作真实工资、同步或下载。

待核区计数  排课和消课各保存一份证据。历史缺分校课未进入草稿时，页面将两份证据当成了两节课。只修「教务宝待核对老师」的显示，保留原始证据、锁定及导出逻辑。

本机回归  旧版在同一组合成数据中将 1 节、2 节显示成 2 节、4 节。现在只对分校缺失且课节信息、课内角色和老师身份键一致的单一排课与消课组去重，保留时间冲突两侧。测试先复现 2 与 1 不等，修复后 238 项相关测试、完整构建和 2,914 项单元测试通过。类型、架构与 Fallow 通过，lint 保留一条旧警告。EGO 复查显示 1 节、2 节，状态和锁定限制保持原样。后续核对独立复核、CI、生产域名及同一月份的待核区。

2026-12-30  重复角色计薪修复  `deleg_1ecd0426` 超时后，原审查员 `sa-0-c1d93c59` 通过 `deleg_e44f7e5e` 确认原助教误拦已解决，但指出不同来源编号可能在同课匹配成同一教师。旧版丢弃了分校已知月份的重复角色异常。现按单条排课或消课记录识别重复的内部教师编号，保留该教师的整月阻断。其他已核实的独立角色仍可结算。历史缺分校课仍要求全部角色合格。

本机验收  旧版复现锁定和工资表错误。修复后 237 项相关测试通过，包含旧版工资表、小组课和多角色用例。首次构建触发已有 Next.js 安全提示，按提示重试 `npm test` 通过构建和 2,913 项测试，未升级依赖。静态检查通过，保留一条已有 lint 警告。EGO 合成测试中，重复角色教师的 1 和 1.25 小时均待核，争议主讲的 3 小时未付款。独立教师 1 小时锁定 NZD 80，撤销后付款字段已清空。已回读版本 2、3、4 及两份四页工作簿。待原审查员复核、GitHub 检查及预览均通过后再合入，核对生产部署和已登录的 2026-11 薪资页面。线上只读，未改真实薪资。

上一轮提交  `4f5300227f9d5e3991aba039a19523382180ad29`，树 `2c1fa5e43a96e88291f7ac3240a75939d390e95f`，父 `7e9b56d0198d25b1a21b0f6af3d8bdc95b0ad3e4`。已推送，PR #165 正文与 18 个路径均回读一致。`pull_request 52551830650` 和 `push 52551821448` 各 2,909 项应用、138 项浏览器、24 项接收器测试及 SQL 通过。GitHub 检查 11 项通过。Preview `8934584968` 成功，脚本 27429 和 906805 字节。独立复核未通过，未合入。

同课角色修复  分校已知的课节保留日期、时间、课程、班级、双源角色和学生明细的共同核对。教师档案来源冲突按涉及的内部教师编号隔离。其他教师按自己的角色核对身份和课时。缺分校的历史课仍要求所有角色合格。分校确认、锁定及导出条件不变。待同一审查员复核和新提交检查，全部通过后再合入并只读核对生产。

本机验收  先复现服务端和工资表 2 项误拦，修复后相关测试 228 项通过，拆分角色用例后专项 8 项通过。Next.js 原有安全提示中断 npm test，改为分开执行。npm run build 重试通过，npm run test:unit 2,909 项全部通过。Fallow、TypeScript、脚本、架构、差异检查通过，lint 0 错误、1 项旧警告。EGO 合成验收通过。争议主讲 3 小时单列待核且不付款，编号对应教师整月不可锁定。另一位老师兼任助教，锁定及撤销两本各 4 页的工资表回读正确。锁定后仅其 1 小时和 0.5 小时可结算，分别 NZD 80、40，共 NZD 120，撤销后无金额及收款。未改生产记录。

上轮拦截  `7e9b56d0198d25b1a21b0f6af3d8bdc95b0ad3e4`，树 `1d33b30f6f73765bfe98ef4f5f390124af1341e9`。已推送，PR #165 正文、父提交、18 个文件及模式已核对。预览部署 `8932774395` 成功，脚本 27429 和 906742 字节。原审查员 `sa-0-c1d93c59` 已接回 `deleg_b94de07e`，只查教师档案编号修复及相关影响。两组 CI 共 11 项通过。独立复核确认档案编号拦截生效，同时发现分校已知的课节会连带拦住身份明确的同课教师。此版本未合并。

本轮修复  从教师档案提取冲突来源编号关联的内部教师，仅用于阻止相应月份锁定及付款。争议角色仍不关联教师、不计入计薪课时。无论合格课是否只有姓名、有无缺分校课，页面、服务端和工资表均使用两份来源的同一判定。原工作树和 PR #165 保持不变。等待同一审查员复核及新版本 CI，全部通过后才可合并并只读核验生产。

本机验证  档案编号回归 4 项，相关测试 225 项，完整构建和测试 2,901 项通过。首次构建出现既有 Next.js 风险提示，重试通过。TypeScript、脚本类型、架构、Fallow 与差异检查通过，lint 0 错误、1 项原有警告。EGO 使用合成档案和实际投影生成两源。仅姓名匹配的教师可保存 1 小时加 0.25 调整，另有 1 节争议课，不能确认分校及锁定。批量只锁定另一位核实者。两本工资表各 4 页，争议 3 小时仅列待核，锁后仅无争议 1 小时列 NZD 80 和对应收款，撤销后付款字段均空。

上轮拦截  `31babd07d765a0d78e655583669a30066120a394`，树 `fa2968688b8ee17b1337b51dd077ab4650ec5c4b`，公司远端、父提交、18 个文件和 PR #165 已核。Vercel 预览 `8931983379` 成功，入口 27429 字节、登录后按需脚本 906407 字节。原 Hermes 审查员 `sa-0-c1d93c59` 已接回复核 `deleg_845f37b4`。GitHub 11 项检查通过，两组 CI 各通过 2,897 项应用测试、138 项浏览器测试、24 项接收器测试和 SQL 检查。原审查员确认编号、时间冲突两项已修复，另见教师档案编号漏拦截。合格课只填姓名、另一节编号和姓名冲突时，需用档案中的编号映射补齐阻断。未合并。

上轮复核  旧提交 `ca2a0f1` 虽通过 11 项检查和预览，仍被原审查员 `sa-0-c1d93c59` 在 `deleg_39fe5397` 拦截。三项问题均已用合成数据复现并修正。页面和服务端保留课程及班级编号，薪资草稿和导出共同检查两源及同一课节的学生记录。教师编号与姓名冲突只用于阻止整月锁定，不计争议课时。

冲突回归  相关测试 221 项、完整构建和测试 2,897 项通过。整理类型后 TypeScript、ESLint、Fallow 与差异检查通过，未改基线。EGO 合成复验两位教师各排除两节冲突课，只能保存草稿。另一个教师核实分校后可批量锁定，回读工作簿仅该教师含 NZD 80 和收款资料。调整后重锁并立即撤销，第二份工作簿三人均无金额和收款资料。结果仅留在本机 `branch-conflicts-14.json`。

分校待核草稿  已在原工作树实现双源候选草稿、混合异常隔离、管理员确认、重新核实和工资导出检查。复用既有时薪、调整、单人和批量锁定与撤销流程。原始对账及独立课时簿继续保留分校缺失状态。应用、接口和数据库权限不变。待独立复核、GitHub 检查、发布和生产只读验收。

本机验收  薪资等相关测试 216 项，完整构建和测试 2,892 项通过。EGO 使用三位合成教师和四节合成课，验证草稿调整、确认、锁定、混合异常、撤销和映射变化。回读 8 份合成工作簿，发现并修正工资页重复显示分校待核提示，保留原始明细标记。修正后 42 项导出测试、构建、静态检查和三份工作簿复验通过。Next.js 安全提示曾中断首次构建，原命令重试通过，未升级依赖。lint 零错误，保留原有未用函数警告。验收记录 `branch-acceptance11.json` 仅在本机。

当前状态  PR #164 已上线，独立复核、11 项合并前检查和主分支 4 项检查全部通过。生产域名 `app.insiderleadsedu.com` 已指向 `9d99534`。未修改真实工资、收款资料或权限，未下载或外发真实工资表。

生产验收未通过  已按授权接回登录后的 EGO「Heather 11月教师薪资核对」。新版管理员页面默认 2026-11，覆盖至 11 月 30 日。两份来源各 10 页，均返回 200。在工资表二次确认框核对月份、三种币种、未锁定仅列来源课时及收款提示后取消。未触发同步、保存、锁定或下载。未以 Heather 身份测试。

实际阻断  104 组均只读，102 组显示课时来源待核对、1 组教师匹配冲突、1 组未匹配。可编辑薪资为 0，无法在生产验证调课时与重算。对本页同版本的两份快照按页只读统计，两边各 2,299 条，课节编号逐条唯一，时间、课程、班级及教师角色一致。学生明细的分校均为未知，`lib/jiaowubao-completed-lesson-reconciliation.ts` 按既有规则拆开两份来源。页面 11,495 是累计检查项数。23 节教师匹配冲突，5 节未匹配，6 节缺学生显示名。其余 2,265 节只是核对候选，未据此确认课时、费率或付款。未直接调用供应商接口。仅保存汇总证据 `production-164-payroll-page-9d99534.json`。

已决定  仅为两份来源能严格对应的课节生成可调整草稿。管理员核实分校后才可锁定和导出金额。缺姓名和教师身份不清的课节仍待核。工作分支 `codex/payroll-branch-review-20261229` 从 `9d99534` 建立，保留原始来源和原有权限。先用合成数据覆核，再发布应用并只读验收。不得改动生产工资。

复用  沿用课时差异页的分校候选匹配、现有薪资定点计算和 Excel 导出。currency.js 2.0.4 为 MIT，无直接依赖，2021 年发布，不提供本项目的来源核对与复核功能。生产依赖审计有 3 项中危，无高危或严重项。不新增依赖。下方保留历史状态。

目标  在当前主线实现月度计薪课时调整、重算和分区工资导出，保留原始双源和课时表。使用合成数据测试，不修改真实工资，不扩大权限。

范围  分支 `codex/payroll-monthly-20261229` 从 `73cc635` 创建。保留共享目录的本地变更。按公司 GitHub 流程发布。浏览器只用 EGO。

决定  复用现有 `payroll-complete-hours`、`payroll-complete-template` 和 `openxml-xlsx`。ExcelJS 4.4.0 与 xlsx-populate 1.21.0 均为 MIT，分别有 9 和 4 个直接依赖，均已超过一年未更新。现有依赖能满足要求。npm audit 生产依赖有 3 个中等风险，未发现高危或严重项。

当前  已实现月度工作流，保留原权限、双源资料和课时表。新增时薪重算、带原因的调整、改后解锁和分币种工资表。教务宝仍按教师统一时薪计算。按币种分区，外币汇率留待填。未导入含私人支付信息的模板及图片。

验证  `npm test` 完成构建和 2879 项测试，`npm run lint` 无错误，保留一处原有警告。薪资相关测试 104 项通过。接口、复杂度、脚本类型检查通过。依赖审计有 3 项中危。EGO 在本机使用生产构建和内存合成数据完成调整、锁定、编辑解锁、再次锁定、下载。回读课时、待核与三币锁定工作簿，四个工资簿共 69 个公式独立重算一致。另在 EGO 中核验锁定后刷新。模拟薪资版本冲突和姓名映射更新，旧页面均未下载。刷新后再次导出的第六个工作簿不含旧金额、调整及收款字段。无真实业务数据写入。

复核  独立审查提出两项阻断意见。实际写入路径会对照教务宝双源投影核实原课时及学生明细。已在通用状态校验也拒绝同版本改动和移除教务宝来源。来源或映射更新后，保存须明确选择保留、修改或取消原调整。服务端核对选择和版本。补充状态与投影回归测试。EGO 验证不选择或选择与输入冲突时均不能保存。三种选择重新保存、锁定后分别得到 AUD 80、50、40，教师来源 1 小时和学生消耗 1.75 小时不变。另下载三本合成工作簿，独立重算 56 个公式，均与缓存一致。

发布  PR #164 首次提交 `c111f73`。两组应用构建与测试、浏览器和数据库检查通过。企业微信接收器的两组依赖审计均报高危，主线的接收器文件与首次提交相同。只更新接收器锁文件内 SDK 允许的传递依赖，保留 SDK 1.0.7 及原有检查。axios 1.20.0 升到 1.23.0，ws 8.21.3 升到 8.23.4。接收器本机审计无漏洞，已验证 SDK 导入。本机缺少测试用 flock 和 GNU timeout，接收器完整测试以 Ubuntu CI 为准。未部署或重启接收器。

核验  PR #164 已推送 `c111f73` 和 `c3cc23b`，基线 `73cc635`。11 项检查全通过。GitHub Actions 的 push 与 pull_request 分别为 `52427942959`、`52427948675`。两次各通过 2879 项应用测试、24 项接收器测试、138 项浏览器测试，接收器审计均为 0，应用生产依赖仍有 3 项中危。此前一次本机构建提示 Next.js 安全问题，重试与这两组构建通过，未升级 Next.js。GitHub 的 Preview 部署 `8919421676` 成功。最近的 Production `8141826687` 仍对应 `73cc635`，PR 未合并。

混合样本  用当前提交的导出代码生成三币种合成工资簿及课时簿。工资主表逐行核验 104 位教师、648 条明细、70 处调整、35 处小组课，零课时教师及明细未计入。待核 70.00 小时只计课时。工资簿 865 处公式独立重算无差异，课时簿不含合成收款及调整。未作原生 Excel 打印验收。

复核  `c3cc23b` 的原始课时保护、姓名映射刷新后调整选择均经原审查员复核通过。独立复核 另发现多页同时保存时，409 可能保留未提交的薪资锁定并进入付款表，结论 BLOCK。已在两个 EGO 标签页用合成数据重现。服务器为 `需核对`，旧下载包含未保存的锁定金额及测试收款信息。

修改  薪资保存、单人或批量锁定、撤销共用显式保存流程。服务端确认前不显示锁定，409 不自动合并重发。工资导出校验完整服务端记录和版本，单独核对来源、锁定状态并从已提交记录提取付款信息。保存中或失败时拦截工资导出。

发布  公司 Vercel 专用登录已恢复并通过账号、项目和旧版生产域名核验，登录辅助脚本清理报错未影响独立回读。未合并，未修改真实工资、生产数据，未外发文件。

冲突复验  两个 EGO 标签页用同一版本 5，第二页先保存为版本 6，第一页锁定得到 409，仍显示已锁定 0，确认导出不下载。服务端返回同版本不同内容、空记录或其他版本时同样拦截。延迟批量保存时按钮不可用，成功后可导出，再撤销。回读三份合成工作簿，单人只列 AUD 40，批量列 AUD 40 和 80，撤销后两人的工资和收款均为空。

本机  相关 143 项、架构、脚本类型和 Fallow 通过，lint 0 错误、1 处原有警告。Next.js 安全提示中止首次构建，同命令重试构建和 2882 项测试通过，未升级依赖。应用审计 3 项中危。

撤销请求冲突  `deleg_1a3f6ce8` 确认 `28d8c03` 的同页保存期间撤销已修好，另发现撤销请求本身遇到 409 时重试入口消失。旧版在 EGO 双页复现。现按冲突回执更新本地记录，前一笔保存或撤销请求冲突后先核对锁定记录，只有全部仍匹配才提供手动重试。无有效当前记录或权限变化时不使用冲突回执重试。每次重试按最新状态再核对，禁止无条件重发。

最新验收  146 项相关测试、2,885 项完整测试和构建通过。架构、脚本类型、Fallow 检查通过，未改检查基线。Lint 无错误，保留原有警告。Next.js 首次安全提示仍在。三位合成教师的 EGO 双页验收覆盖排队撤销本身发生冲突、两人批量连续冲突、前一笔保存冲突、批内一人已被另页改动。重试保留其他人的更改，原锁变化时整批旧撤销被拦截。尝试导出工资表时页面明确拦截，服务端版本保持 17。双页合成空间已关闭，本地测试服务已停止。

复核  原审查员在 `0bb20019dd86dcf5ac220e9a6518cffa85a8312e` 发现迟到的 409 和导出提示仍可能导致重试按钮消失。前序保存收到 403 时排队的撤销会误报可重试。已在 EGO 合成双页分别重现。

修复  收到有效但迟到的 409 时，保留轮询已确认的较新版本。按当前月份和原批次在薪资页显示重试按钮，导出拦截提示不覆盖按钮。显示和重试时均核验整批锁定，成功后移除。权限变化或 401、403 使排队的撤销停止，不提供重试。

本机验收  148 项相关测试、2,887 项完整测试和构建通过。架构、类型、Fallow 通过。Lint 无错误，保留一处已有警告。首次构建收到 Next.js 安全提示，原命令重试成功。生产依赖审计 3 项中危，无高危或严重项。包含开发工具的审计另有 2 项高危和 1 项严重。本次未变更应用依赖。

双页验收  版本 7 先于版本 6 的冲突回执到达，导出被拦截后仍可重试。单人撤销至版本 8，保留第三人的修改。批量连续两次冲突后在版本 13 恢复两人。前序保存 409 后版本 15 恢复原批次。前序 403 后版本 20 未变，无重试入口。另一页改动原锁，版本 25 先于版本 24 的冲突回执到达，整批旧撤销被拦截。仅用合成数据，空间已关闭。

审核结果  原审查员 `sa-0-c1d93c59` 在 `deleg_876f09b3` 复核 `11e13fbd3f0fba21a80afb70551127c3e5203336` 通过，确认三项问题均关闭。GitHub 提交、15 个文件、分支和说明已回读一致。本机合成服务已关闭。

发布检查  GitHub `push 52513583940` 和 `pull_request 52513593666` 均成功，每组 2,887 项应用、138 项浏览器及 24 项接收器测试通过，合计 11 项检查全部成功。预览部署 `8929740253` 就绪，匿名和登录后懒加载脚本分别为 27,429 和 900,882 字节，均在限制内。

正式发布  PR #164 于 `2026-12-29T11:56:10Z` 合并至 `9d995349d5abd0a8acd5c5cfe42443a5defbdddd`，父提交 `73cc635`，文件树与审查版本同为 `d49ae3147c39bf7957dbc9c2ce08ed1e07fd1a14`。main 的运行 `52515328061` 四项全部成功。GitHub Production `8929954006` 状态 `26104293495` 成功，URL 和提交与 Vercel `dpl_F14e4RJegeXY2mZR96ydXbk6UtJd` 及正式域名一致。Vercel 状态 `READY`，两项脚本实测 27,429 和 900,882 字节。仅此交接在提交后更新。

上一提交  `60cbcdc7e92f26edf89541e57aeb158eb803de71` 的 `push 52447186214` 与 `pull_request 52447191001` 各通过 2882 项应用、24 项接收器、138 项浏览器测试。共 11 项检查通过。Vercel Preview `8921651437` 就绪，当时生产域名为 `73cc635`。

授权  用户已授权必要的追加复核和上线后接回本任务的 EGO 生产窗口做只读验收。已授权范围内不按委派次数或复核轮数重复请示。停用 Codex CLI，改用 Hermes 内置独立审查员。不得修改真实工资、下载真实工资表或扩大权限。

复核  `deleg_43190963` 确认 `60cbcdc` 的 409 导出问题已关闭。另发现撤销时若其他教师仍在保存，入口会消失且锁定保留。旧版本已用三位合成教师复现。

修复  单人和批量共用撤销逻辑。仅允许一次撤销等待在途保存，等待和执行期间继续拦截导出。成功后按最新记录逐条核对原锁定再撤销。前一笔保存未确认时停止自动撤销，提示核对并提供重试。其余编辑不排队。

本机验收  相关测试 145 项、完整测试 2,884 项通过，架构、类型和 Fallow 通过。Lint 保留一处已有警告。首次构建收到 Next.js 安全提示，原命令重试成功。EGO 合成验收核对单人和两人批量撤销，均保留第三位教师已提交的修改。另模拟第三位保存冲突，重试前锁定状态未变，点击重试后两人恢复可审核，未写入冲突修改。待原审查员复核本次改动及新 GitHub 检查，再合并并在生产页面只读验收。

---

# Vercel CPU recovery

Goal: reduce repeated server work, release through GitHub, and restore browser access to app.insiderleadsedu.com.

Scope: metadata-only version probes; one-minute visible workspace polling; pause the two task feeds when hidden. Reuse getOpsVersions, signed authorization, shared-state poller and request deadlines. No database migration, business-data changes, new dependencies or permission expansion.

Workspace: /Users/nixon/.codex/worktrees/vercel-cpu-recovery-20261124/feedback-20260812; branch codex/vercel-cpu-recovery-20261124; base d2285b445099b50bfdce897d338147df7908f4dc. Shared main and earlier worktree modifications are protected.

Decided: current user explicitly authorizes optimization and release. Standing application-release authorization applies. User purchased Pro and requested release again; fresh isolated Vercel read confirmed Pro/active and no soft block. No agent billing change is authorized or needed. Source inspection confirms entity-version filtering uses signed role/permissions/scope, not payload-derived record relationships; full data/projection reads must retain their single-snapshot behavior.

Status: complete; production is live. PR161 merged as 70c080e3c9058aab9e2bf7fcc6bc5bc13a473c11. Vercel deployment dpl_GNvNdHBYzVHmc36wcJbExhZuquZJ is READY at that exact SHA, and app.insiderleadsedu.com alias was separately read back pointing to it. Real company Admin acceptance passed for workspace (160 To Do / 22 All Done), student archive (674 displayed total), and today's schedule (92 displayed classes). No sync alert after hydration. Visible version probes return 200 and now run about once per minute. Actual background-tab and foreground-resume acceptance passed. Authenticated p1 remains on the working workspace; blank p2 and diagnostic listener/properties are removed.

Implementation notes: focused regressions reproduced full-payload version reads, hidden-page feed requests and the original 15-second interval, then passed 37/37. Fallow failure from a namespace import was fixed using the exact used symbol; duplicated event wiring was extracted into the existing poller. Unfiltered base/candidate clone groups decreased 361 to 360 with zero new token-count/file-instance sets. Only two obsolete normalized duplicate exemptions (r264:2 and r249:2) were removed; no new exemptions, threshold/config changes or baseline regeneration. All failed receipts remain in profile scratch. Original Hobby CPU pause was resolved by the user's Pro upgrade, not an agent billing change.

Earlier CI milestone: PR161 head deb10b2464d18f926767ea0a3994c70c2f66c056; base was d2285b445099b50bfdce897d338147df7908f4dc. Existing production-code review passed; all 10 reviewed path hashes, sizes and modes verified unchanged before this follow-up. Prior local full gates and remote verify/browser-smoke/wecom-receiver passed. SQL runtime never reached its fixtures because apt could not locate postgresql-client-16, including on Ubuntu 22.04. Official Ubuntu package metadata confirmed the distro postgresql-client package exists; the repair preserved the postgres:16 service and runtime server-version assertion. Prior failure receipts remain available.

Production baseline acceptance: company user completed login in Ego Space5/p1; resumed the same handed-off space. HTTP domain is restored. First authenticated sync exceeded the existing 10-second browser deadline; one refresh succeeded with no alert. Default Today filter had no matching tasks; All displays 160 real To Do rows and the tabs show 22 All Done. Student archive opens with real data. These observations validate the unchanged baseline, not the unmerged optimization. No explicit business edit was made.

Release milestone: CI repair 1f5b286825ed87958aa87a8835d631e03eb3862b passed all 11 exact-head GitHub/Vercel checks. SQL runtime genuinely ran and passed all 66 fixtures with distro psql 14 against the PostgreSQL 16 service. Fresh company identity, clean worktree, unchanged nine reviewed application/test paths and exact remote head verified immediately before merge. PR161 merged through GitHub at 2026-11-25T08:24:30Z; merge SHA and current remote main are 70c080e3c9058aab9e2bf7fcc6bc5bc13a473c11. Production deployment watcher proc_2aa186f8d257 waits only for this exact SHA; earlier CI watcher proc_2b9606293e9f is complete or completing. No subagents are live.

Acceptance milestone: exact-head CI logs confirm 2874 unit tests, 138 browser tests, and 66 SQL fixtures passed. Real post-deploy version samples returned 200 with durations 1016/1769/1745ms; first two start intervals were 61022/69497ms (navigation can pause/resume polling). Baseline median start interval was 18697ms with median duration 3679.5ms over ten samples. These are browser observations, not a claim of measured aggregate Vercel CPU or billing reduction. No production database migration was required. Both external watchers exited successfully; no subagents are live.

Final acceptance: real visibilitychange trace captured p1 hidden from performance time 301572ms to 430872ms (129300ms), with no new version / WeCom task / Jiaowubao task request started while hidden. Returning to p1 immediately refreshed both task feeds; they returned 200 in 4718/7089ms. The next version probe returned 200 in 1819ms on its one-minute schedule. Task count stayed 160 with no sync alerts. Removed the trace listener and properties, closed agent-owned blank p2, and kept the real company Admin p1 active. Visual screenshot inspection confirmed the workspace, sidebar, task rows and status tabs render without an offline/error overlay.

Receipts: /Users/nixon/.hermes/profiles/insiderleads/cache/scratch/vercel-cpu-release-20261124/production-acceptance.json, production-baseline.json, and production-workspace.png. Both external watchers exited successfully. No subagents are live. Only this local task record is updated after the merged release; application code remains the published reviewed candidate.

Next: none for this release. Aggregate daily Vercel CPU use and final bill reduction are not yet measured; the verified claims are lower request frequency, metadata-only probes, actual hidden-tab suspension and working production pages.

## Current follow-up: Jiaowubao continuous read repair

Goal: fix the confirmed monthly-source freshness/backlog and verify the production result, as requested after the read audit. Reuse the current resumable collector, global supplier rate gate, atomic publisher and approved company helpers. Do not change payroll values, HR decisions or supplier records.

Workspace: reuse /Users/nixon/.codex/worktrees/vercel-cpu-recovery-20261124/feedback-20260812; branch codex/jwb-continuous-read-20261125 from origin/main 70c080e3c9058aab9e2bf7fcc6bc5bc13a473c11. Initial changes were this same task record and tasks/jiaowubao-payroll-read-audit-20261125.md; both are preserved. No new worktree or subagent was created for implementation.

Decided: prioritize current-month due work over unfinished historical collection while preserving its durable cursor; keep ready publication ahead of collection and retain historical rotation. Raise the physical request ceiling from 50 to 60 within the unchanged 220-second worker deadline and 3.2-second database rate gate. No new tables, grants, dependencies or provider changes. The scoped database function migration needs explicit production approval under root AGENTS.md lines 138-144; the standing application-release authorization does not cover it. Prepare and verify the exact candidate before requesting that approval.

Status: baseline readback at 2026-11-25T10:29Z confirmed October 1013/1219, fifty physical calls per normal response and November still through November 5. The live pending-month function exactly uses active-first ordering. Recent collection history also has recoverable schedule/catalog drift, so preserve the existing retry and publication checks. Approved Supabase project/org, linked project ref and read-only transaction were verified. Ego Space6/p1 failed twice with ERR_PROXY_CONNECTION_FAILED and was handed off; do not claim browser acceptance or modify the user's proxy/profile.

Milestone: implemented the one-constant worker increase and the 19-line fail-closed queue-order migration, with focused regression coverage. The old worker returned 50 rather than 60 in both budget tests; the old SQL failed with 'previous month starved behind historical work'. The exact new migration passed the existing full authoritative chain on a task-owned PostgreSQL 16.15 instance, which was then stopped. Focused worker/contract/cron tests: 33/33 PASS. Full unit suite: 2874/2874 PASS, no skips. npm run build PASS, including bundle budgets. npm run lint PASS with one pre-existing unused-variable warning; its first foreground run timed out at 55 seconds and the tracked retry succeeded. npm run typecheck:scripts and npm run check:architecture PASS. Fallow finished successfully as proc_940fd90c99bd: dead-code, health, duplication and regression baselines all PASS (exit 0). Source is frozen in scratch/release-candidate.json: b27dcf167f3aa11be10955497cf3aa7c274235039749eaa7de28eaa238068187. The sole independent production reviewer sa-0-15015252 completed PASS with no findings in 5m19s. The parent read independent-review/report.md and recomputed all six source hashes and the frozen candidate digest; they match. Review is local logic/permission/compatibility only and does not claim remote ACL or deployment acceptance. No commit, push, PR, migration or production change has been made for this follow-up yet.

Next: stage only the explicit task files and run company PR CI, then request the exact production migration approval with the reviewed artifact. All four background local checks and the sole independent review are confirmed PASS. After approval, apply only that migration through the approved helper, read it back, release through reviewed GitHub merge, observe natural scheduled progress and verify the real payroll screen in Ego. The browser proxy blocker remains separate from code/test completion.

## Completed follow-up: Jiaowubao monthly payroll source audit

Goal: verify the monthly payroll information read from Jiaowubao, as clarified by the user. Scope is the existing source readers and production read-only observations; no additional production writes, migration, wage/rate edits or supplier changes were performed.

Status: read audit complete with unresolved freshness findings. Checked all four stored months (2026-08 through 2026-11): 6576 learner rows and 6576 schedule rows, with matching declared/stored counts and no non-completed or cross-month rows. November coverage is still only through November 5 rather than the November 24 cutoff available on this audit date. October's collection advanced from 644/1219 to 693/1219 targets between the 09:33 and 09:41 UTC observations; the queue prioritizes an active older collection. Five distinct calendars have out_of_range hour evidence: two in September and three in October, present in both learner and teacher-role evidence. Preserve those issue markers.

Verified: company-helper-wrapped READ ONLY SQL with project/org identity and transaction_read_only=on; 54/54 existing focused tests across five distinct files. No direct supplier API calls were made by this audit. Failed diagnostic attempts are retained: incorrect JSON column names (42703), then full correlated calendar matching exceeded the 10-second limit (57014). Narrower grouped structural and hour-issue checks succeeded; full calendar-by-calendar equality is not claimed.

Not verified: genuine payroll browser acceptance, because the former company Space5 is no longer available in the task-space listing; no unrelated Space was accessed. Current upstream supplier records were not independently re-read for full reconciliation. Source updates and any correction of the five affected items remain unfinished.

Decided: reuse the existing snapshot readers, collection queue, hour-evidence rules and approved account helper. No application code or production synchronization configuration changed. Next: address source freshness/backlog and the five marked calendars within a separately confirmed production-write scope, then repeat the affected source checks and genuine payroll-page acceptance. No new subagents were dispatched.

Report: tasks/jiaowubao-payroll-read-audit-20261125.md. Aggregate-only private receipts: /Users/nixon/.hermes/profiles/insiderleads/cache/scratch/jiaowubao-payroll-read-audit-20261125 (directory 0700, files 0600).

## Previous release notes

### Classroom resource library sample release

Goal: expose Resources in the existing platform, load the user's eight scanned Writing Workbooks, authorize suitable teachers, and verify classroom reuse plus board PNG/timer tools.

## Upstream task record retained during rebase

The following upstream task record belongs to PR151 and does not authorize additional work in this resource release.

## 本次目标与范围
- 用户要求修复 Zarek 叶芯诚（27号14:21补充真名与微信名）和 Alex 王政（周日交接）的真实数据，并补齐交接匹配后自动完成任务、生成二要一发和备课任务的功能并上线。
- 已明确授权本次所需应用发布及两例相关数据恢复；只依据真实归档、身份和课表修复，不猜学生关联或时间，不改HR判断、付款、供应商课表或无关历史。
- Worktree: /Users/nixon/.codex/worktrees/hr-handover-task-chain-20261028/feedback-20260812；branch codex/hr-handover-task-chain-20261028；base origin/main 5951a08b786aeeb4473884652d7b97e914a07ba9。
- 共享main有AGENTS/DESIGN及工资相关受保护修改；本任务只在上述独立worktree修改。
- 使用现有工作流、身份匹配、任务生成、原子写入和fixture；主代理实施。最终生产候选至多一次独立审查，若触及数据库则审查精确迁移和恢复范围。

## 当前状态
- 已读项目规则、设计系统、现有任务链路；凭据验证：公司批准helper check supabase=available。
- 原始归档证实两例均为 identified，未有正式学生、LP或任务。Alex交接10/25、补真名10/25；Zarek交接10/27 14:21、补真名14:23。课表Alex10/29 17:30北京时间、Zarek10/30；分别应10/28和10/29备课。
- 根因：任务生成挂在正式LP确认后，企业微信交接仅生成草稿，不会把身份匹配和后续任务送进To Do。
- 已新增交接任务投影/服务/权限/专属保存RPC、私表迁移和现有ToDo接入。复用现有二要一发、N-3、N-1规则，不生成原始交接标为否的写作/试卷。
- 真实PG16迁移、保存读回、旧版本拒绝、越权/匿名拒绝、LP确认承接及最新回执PASS；补充TS实际生成payload经服务保存/刷新/恢复待办PASS。PGHOST=127.0.0.1 PGPORT=55438，LC_ALL=C。
- 全量unit 2800/2800、12项聚焦、scripts typecheck、architecture、Fallow三个门槛、lint和完整build PASS。lint仅既有1条warning；bundle anonymous24606B/authenticated942695B。
- 真实只读输入79条sources、22条events已生成核对：Zarek身份done/10月29日备课；Alex指定内容、N-3和10月28日备课。此前保存RPC漏了自动排课进度规则已修复并真实PG回归。
- 已提交初版83c4305并创建PR151；当前review修正尚未提交，无本次生产写入或新发布。真实归档只读证据保存profile scratch/hr-handover-task-{discovery,authority}.json，原件不进Git。
- 一次独立审查发现3项：改期后已完成任务历史丢失、未知身份未参与课表竞争、LP确认承接旧身份状态。一次集中修正及对应TS/真实PG红绿回归通过；保留原审查失败报告，不声称二次独立PASS。
- 全量真实输入复验揭示Alex同老师/科目受到两条未知姓名交接竞争。仅当已验证交接全名与唯一课表标题全名一致时，为提醒保留现有全部安全检查并排除仅缺姓名的候选；已知/冲突身份仍参与竞争，正式身份和LP不被自动确认。57项聚焦及两位真实输入任务/日期核对PASS；Fallow全门槛PASS。

## 下一步
- 完成集中修正的发布检查和提交，等待PR151精确head的CI/Vercel，精确迁移后读回、合并发布并验收。生产迁移与应用均未发布；旧preflight仅为旧候选证据，需按修正后迁移生成新preflight。
- 真实公司页面验收使用本任务Space11/p1，已只读确认生产公司Admin登录有效；Space9保持用户控制。

## 历史：上一任务范围
- 用户要求同一 LP 交接修改重发后按最新消息抓取，避免多份未确认草稿。
- 在本独立 worktree 实现并验证。叶级 AGENTS.md 40-56 有应用发布常设授权；生产数据库迁移不在该授权内，须单独批准后再配套发布。
- 不删除微信归档，不改已确认 LP、学生归属、HR 判断、排课或付款。
## Resource release scope and state

Scope: existing Insider Leads app and private Supabase storage (project orvsgisjjrzgtxuwwsms, org fgnmdykxtthalhwspelu). User explicitly authorized these eight uploads and scoped resource access grants. Standing app release authorization in AGENTS.md applies. No unrelated account credentials, HR fields, subscriptions or billing changes.

Workspace: /Users/nixon/.codex/worktrees/classroom-resources-20261028/feedback-20260812; branch codex/classroom-resources-20261028; base 5951a08. Original main has protected changes and is behind; leave it untouched.

Decided:
- Reuse ClassroomMaterialsPanel, classroom-materials APIs/RPC, private bucket and resumable upload helper; no new storage service.
- Add Resources after Workspace in left navigation. Admin teacher-view preview is read-only and uses the target active teacher account through the existing database authorization; writes retain the signed actor.
- Samples: eight PDFs in user-provided Downloads/Writing Workbooks, scanned, total about 523 MiB. Exact inventory/rendered sample evidence in active profile scratch/classroom-resources-20261028/sample-inventory.json. Covers and contents: English writing and spelling Year1–10.
- Tencent Docs MCP identity confirmed Tara / Insider Leads. Read live requirements DTVZyeVpZS0Z0d2VL, DTUpNZ0dFSFZIYm1t, DTVZqZHFZakpWQUtm. Search MCP has schema bug (total string); direct get_content works.
- Provisional demo categories: Primary (Y1–6), Secondary (Y7–10), restricted class-use grants to suitable existing English teachers; no original downloads unless explicitly chosen.

Status:
- Latest main implements library, 6MiB resumable upload, folder/material display/download grants and BBB classroom picker.
- Live company Admin login in Ego Space 10. /api/classroom/materials returns 200, empty library, canManage true, configured FALSE. No samples uploaded.
- Production CLASSROOM_MATERIALS_STORAGE_KEY was added as a sensitive production-only variable and exact metadata read back (UL2EV2fFVYzI7K0v). Existing classroom-materials bucket remains PRIVATE with 256MiB per-file limit. User explicitly authorized config, publishing, the 8 uploads, scoped demo grants and real acceptance. No billing or unrelated credential changes.
- Supabase helper available, Management API project/org ACTIVE_HEALTHY verified. Vercel user talent-2867, project prj_9du7fIkHpmIWXr5xZ1ASVguf1sFv and scope talent-2867s-projects verified via npx vercel.
- Teacher account roster confirms Megan Clark, Sophie Elliot, Leigh Key active; subject evidence in private scratch. No teacher names inferred from book authors.
- Added Resources navigation and server-side read-only preview, including signed admin + material read permission checks and active-teacher resolution. All writes retain signed actor. Regression coverage verifies role/permission rejection, inactive accounts and no mutation of original grant data.
- Verification passed: 2801/2801 unit tests; 41 material-specific tests; production build and its 25 classroom plugin tests/client bundle budget; lint; typecheck:scripts; API write boundary; fallow dead-code/health/dupes; npm audit 0 vulnerabilities; 2 signed-out shell browser tests. Three initial failures were obsolete navigation menu expectations and were updated without dropping assertions.
- Local synthetic UI smoke PASS: admin -> primary teacher -> secondary teacher, correct viewAsTeacher requests, no stale material rows, no management/download actions in preview, no writes, no JS page errors, 375px no overflow. Screenshots output/playwright/resources-local-{desktop,mobile}.png. This is not live sample acceptance.
- Independent permission review sa-0-c60997fa via deleg_b08f1f40 returned PASS: no security concerns or logic errors. Parent recomputed candidate manifest 8cd41f0eb5a806d639d62988673ed301575c32a23a419b4e711846ad3ce5e130 across the 8 scoped app/test files and confirmed an exact match. Optional suggestion: add a route-level regression proving preview uses the target teacher while writes remain bound to the signed actor. No additional code changes needed for the review result.
- Ego space 10 became unavailable on final read; do not invent a replacement logged-in session. Need recover existing company session through listTaskSpaces before production acceptance.
- Read-only capacity check verified organization plan=pro and project storage.objects has no objects. Official Pro quota is 100GB shared across organization projects. Current bill-period average, other-project usage, bandwidth and costs remain unverified. No billing changes.
- Earlier config clarification timed out; latest user reply "授权" now supplies the requested authorization. Details and proposed demo mapping in docs/classroom-resources-handoff.md. No commit/push/release yet.
- Local UI server stopped and Playwright session closed after smoke; no local server intentionally left running.
- No dependencies added. Installed existing deps with npm ci --ignore-scripts.

Next:
1. Permission review complete and exact candidate verified; no fix round required.
2. Production configuration enabled and read back; next deployment will activate it. No secret file was created. Management api-keys with reveal=true returned 403; the documented regular api-keys endpoint succeeded using the same approved helper and verified project/org.
3. Prepare release PR with exact checks. Release via reviewed GitHub merge once review/required checks pass.
4. After explicit environment approval, enable scoped storage configuration, upload 8 samples through real app, verify exact count/size and teacher visibility/classroom/PNG/timer in Ego.

Subagents: none live. sa-0-c60997fa completed the read-only permission review; one delegation used.
