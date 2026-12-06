# 纪念站 · F3 基础布局决定

PR #32，审查版本 `9f665933a2833a7407020825f1d530ffd5460bf3`，派发基线 `2ea692d83d2ee6948a0e1512337fac909c660bfc`。

| 决定与理由 | 回退方式 |
| --- | --- |
| 当测试 Preview 或本地开发的匿名批准投影为空时，首页显示样片，时间线显示样片与虚构日记，让空站可以验收版式。已有批准条目时，时间线仅显示公开投影。生产在投影为空时显示「暂无公开内容。」 | 移除首页的样片分支和时间线的样本分支，让时间线直接调用 `readPublishedTimeline()`，再删除 `src/features/public/sample-content.ts` 和 `src/features/public/sample-photo.tsx`。 |
| 样片通过 `/timeline/sample-photo/[photo]` 提供。路由按固定名称读取本地文件，在 `diagnosticsEnabled()` 为假或名称未知时返回 404，所有响应均带 `Cache-Control: private, no-store`。这样可以直接验收图片加载，并限制样片字节的公开访问与缓存。 | 移除样片引用后，删除 `src/app/timeline/sample-photo/[photo]/route.ts`。 |
| 选用三张由拍摄者在 Wikimedia Commons 以 CC0 1.0 发布的猫照。缩放并转为 WebP，移除原始元数据，以降低页面传输量并避免携带原始拍摄信息。来源见 `src/features/public/photos/README.md`。 | 移除样片引用和路由后，删除 `src/features/public/photos/` 中的 WebP 和来源说明。 |
| 登录后的 `/maintain` 在测试 Preview 和本地开发显示「投稿待办」，即使 `intake.json` 的交付标志为 `false`，也能从维护首页进入现有样本流程。生产根据既有交付标志显示入口。 | 从 `src/app/maintain/page.tsx` 的导航筛选移除 `diagnostics && path === "/maintain/intake"` 分支，恢复只按 `flag.delivered` 筛选。 |

如完整撤掉样本展示，同步移除本次新增的样本专用断言，并保留既有匿名投影、登录与交付验收。

## 人工审核与时间线

- 审核使用同环境网站角色和已有表。维护者会话读真实投稿；测试版签名样本会话仅读写其独立来源和事件标识下的合成稿。公开样本票据仅选择对应轮次的公开投影。默认公开查询只读正常投稿来源。
- 一次确认在一个事务内锁定投稿、条目、版本、用途授权与展示副本，核对已存发件人哈希及当前版本。按条目和版本的既有唯一键保存人工快照，相同选择安全重试，已确认版本的不同选择、撤下或撤销授权返回冲突。未勾选的条目保持私有。
- 照片使用当前版本的展示记录。真实展示键须为 `memorial/display/<itemId>/<versionId>`，字节须由可信处理器产出为去除元数据的 WebP，存入私有 Blob。浏览器只收到站内媒体地址，媒体路由每次重查当前公开投影。撤下给条目标记时间，当前公开查询立即排除条目，并保留既有批准快照供审计。
- 样本稿使用数据库的相同表和审批流，包含一张合成授权照片、一张明确排除的照片与两版虚构日记。样本照片使用已脱除元数据的本地 WebP。样本会话过期后需重新登录并准备新样本；旧轮次无法用新会话访问。
- 剩余工作按板块交接：
  - **展示副本与真实材料**：现有原件写入器只写首版私有引用。需由 intake/处理器把已核准日期写入当前版本、把明示用途授权写入 `item_usage_rights`，并在净化 WebP 入私有 Blob 后写入该版本的 `item_version_display.processed_media_ref`。原件命名及 Blob 读取接口可沿用。
  - **审核设置与历史**：归档/铸造授权及接收配置、日记恢复、纪念日与三个默认关闭的处理开关独立交付。当前人工审核只执行站内发布，没有启动自动审批或永久动作。
  - **撤下与下游**：永久任务的暂停及离线 ZIP 失效需要其板块明确的任务与快照关联。下游读面需过滤合成稿来源；撤下接口已经移除公开投影和站内媒体。
  - **锁定验收**：交付标志保留关闭，后续完整 memorial 验收仍使用原锁定断言。

### 人工审核交付阻塞 · 2026-11-25

- **保留现场**：`fix/memorial-5` 的 Cezar 自动保存提交为 `af915ca1f4e72bfe6529769519050ab3ff9cf642`，包含人工审核、时间线投影、媒体与撤下草稿。其父提交为已合并 PR #32 的集成基线 `6108e18740de24c0909ed4cbbbd0965282f8425b`。当前 `memorial.json` 仍为 `false`。
- **阻塞原因**：Cezar 事件日志（运行 `2923033b-550f-429e-8d6a-3af5bc94a951`，序号 511–518）记录，`implement` 于 02:26:34 UTC 因 Codex app-server 退出码 124 失败，同时报 `failed to record rollout items: thread … not found`。随后流程进入 `blocked`。最后一次数据库浏览器重跑只留下 Next 启动日志，缺少 Playwright 完成结果。
- **已尝试的恢复**：修正首轮 TypeScript 错误后，事件序号 342 的 `corepack pnpm verify` 退出码为 0，13 个测试文件共 88 项通过。序号 303 的本地浏览器运行通过桌面和移动端共 6 项，包括匿名及无签名访问拦截。这些是自动保存前的证据，数据库样本发布链与锁定交付验收仍待取证。随后使用隔离数据库沙箱跑浏览器，先遇到 3100 端口占用（序号 411），改用 3101 后遇到同工作树已有 Next 开发服务（序号 436）。再次启动服务后，流程在验收结果返回前中断（序号 482、507、511–514）。
- **恢复动作**：从自动保存提交开启新的执行会话，重建仅含合成数据的数据库沙箱，确认专用端口和 Next 开发服务归属，用一个带 `BASE_URL` 的浏览器运行完整审核功能用例。核对已批准当前日记和净化照片在真实时间线可见、原件地址未泄露、撤下后旧媒体返回 404，并重跑冻结安装与 `corepack pnpm verify`。完整 memorial 锁定验收及上文列出的独立剩余项按原范围交接。在最终提交上重新取得独立审查、测试 Preview 与检查的同一 SHA 证据。交付验收完成前保持开关关闭，已有草稿可供恢复。

## 第二轮 · 内容工作台

- `/maintain` 将全部、待审核和已通过分别交给数据库查询和分页，按收件时间与 ID 排序。撤下记录保留在全部。画册、表格和页内对话框使用相同记录与提交动作。旧审核列表和投稿链接转到工作台，专用样本验收及测试操作仍可访问原有审核表单。
- 保存事务锁定投稿及当前条目，核对版本、编辑修订号和内容摘要，然后更新日期、标题、图注和日记。留存原件引用、原文及已有版本。日期可清空。审批重新核对绑定、来源范围及衍生图，留存现有权利限制及审批记录。权限不明的条目继续待审核，明确私有的条目可获私有审核结果。
- 工作器保留自动审批设置和历史，第二轮新稿由维护者手工批准。测试迁移及工作器版本对齐后，再开展真实测试收件验收。
- 照片页按审批时间、ID 排序。公开投影在 memorial 内由既有 schema 派生可空日期，照片、时间线和媒体沿用同一公开校验。受保护的根布局和首页锁定验收另有维护者补丁。新增 `review_revision` 以可信迁移的生成类型工件核对 `src/lib/database.types.ts`。

### 第二轮工作台交付阻塞 · 2026-12-06

- **保留现场。** `fix/memorial-2601` 的 Cezar 自动保存提交为 `d1adcb3daab04f1ae8e7619af8f23cc5279599b4`，父提交为 `integration` 开工基线 `fe0190bb7d36a0902f8712854750df16d917c5a7`。任务范围按 PR #55 的已批准计划 `dc57a667945609493ea3574580e8b3ffed3fa231`。本轮保留已有 `memorial` 交付标志 `true`。
- **阻塞。** Cezar 运行 `5d723b8b-1e41-4c14-b60c-89aa9e3d5380` 的事件 904–918 记录，重建隔离 PostgreSQL 沙箱的命令尚无完成结果，`implement` 于 10:37:14 UTC 因 Codex app-server 退出码 124 中止，并报 `failed to record rollout items: thread … not found`。随后 `prepare_blocked` 将交付模式设为 `blocked`。浏览器测试此前已出现断言失败，完整浏览器验收和可信迁移证据仍缺失。
- **已尝试的恢复。** 冻结安装成功（事件 54）。实现阶段修复了类型与测试夹具问题，最后一次 `corepack pnpm verify` 在自动保存前退出 0，30 个测试文件共 195 项通过（878）。使用本地测试库和 `BASE_URL` 运行 `corepack pnpm e2e e2e/features/memorial`，桌面和移动端的样本发布撤下、直接批准，以及桌面保存后批准用例出现失败，该次运行因超时退出 124（671）。后续通过单独 Next 服务重跑也以 124 退出（865），桌面的样本登录用例另留有找不到「维护后台」标题的断言结果（893）。随后开始重建测试库，验收未返回最终结果。交接命令尝试写入 Cezar handoff 文件时返回 `EROFS`（650、726）。
- **路径核对。** 本次记录前以开工基线和自动保存 SHA 运行本地 `guard.mjs` 文件集检查，退出 0。守卫将 `src/app/page.tsx` 与 `src/app/maintain/page.tsx` 的入口归给 memorial，也允许追加唯一时间戳的板块迁移 `20261206110000_memorial_review_revision.sql`。Cezar Assets 的 `protected-public-navigation.patch` 对自动保存工作树通过 `git apply --check`，包含 `src/app/layout.tsx` 的公开维护链接与 `e2e/acceptance/home.spec.ts` 的联动锁定断言，留维护者审查。生成类型 `src/lib/database.types.ts` 由可信迁移工件核对后交维护者处理。
- **下一步。** 从自动保存 SHA 开启新会话，使用独占端口、现有测试角色及合成夹具重建数据库沙箱并应用迁移，串行运行浏览器用例，保留首个失败的断言与最终摘要。优先复现样本登录、旧稿直接批准、保存后刷新批准与撤下，补齐坏件与重试、已有自动审批开启值、越权媒体和无日期图片实际加载的验收证据。复跑冻结安装、`corepack pnpm verify`、`corepack pnpm e2e e2e/features/memorial` 和既有锁定验收。在最终提交上重新对齐独立审查、预览与检查，可信测试迁移完成后以同一集成 SHA 复核全量验收。验收完成前保留草稿，生产闸保持关闭。

### 修复第 1 轮 · PR #57

- **复现环境。** 起点 `5ec20c85c74a37e79e8695ef3045156bbbc6ac50`。一次性 PostgreSQL 16 沙箱用 `supabase/tests/bootstrap-roles.sql` 和现有测试迁移初始化。网站角色 `test_web` 的当前 schema 为 `memorial_test`。本地测试连接适配器仅将合成连接映射到 `127.0.0.1:26543`，由一个专用 Next 服务监听 `127.0.0.1:3100`。浏览器使用合成样本、`BASE_URL=http://127.0.0.1:3100`、`CI=false` 和单 worker。
- **先单测旧版流程，再定位工作台。** `timeout 65 corepack pnpm e2e e2e/features/memorial/review.spec.ts -g '审核样本发布当前版本并撤下旧媒体' --project=desktop --workers=1 --retries=0 --timeout=42000 --reporter=list` 在本地通过。`timeout 105 corepack pnpm e2e e2e/features/memorial/workbench.spec.ts --project=desktop --workers=1 --retries=0 --timeout=42000 --reporter=list` 失败两项。直接批准用例第 50 行 `toBeEnabled()` 实际看到「打开记录」为 `disabled`，保存用例第 96 行也无法点击。独立运行直接批准用例时，第 46 行等待「表格」超时。页面探针确认记录按钮在 HTML 完成加载后仍没有 React 事件绑定。改为原生模态对话框，支持 HTML 命令的浏览器可立即打开，旧浏览器在 React 接管后调用 `showModal()`。继续使用原有表单动作和焦点断言。打开照片后新增 URL 断言，避免页面跳转完成前将时间线上的日记日期计入照片日期断言。
- **托管证据与兼容修复。** PR #57 [浏览器作业](https://github.com/0xChrisHui/the-website-for-cat-shaozi/actions/runs/47639708987/job/146051084702) 的部署工件 SHA 与起点相同，报告 12 通过、10 失败。锁定 memorial 用例第 11 行等不到「待审核」，工作台用例第 10 行等不到「审核通过」，其失败快照显示「暂时无法打开页面」。共享测试库只读探针确认缺列，本地基线用 `test_web` 查询 `review_revision` 复现 SQLSTATE `42703`。改名迁移只能修复时间戳冲突，预览仍会查询缺少的列。改用现有 `item_versions.xmin::text`，在既有事务锁内核对当前版 ID、行令牌及内容摘要。每次保存都更新当前版本行，单改图注也会更新令牌，撤下与重复批准继续走原有校验。保存值 `NULL` 直接参与审批，收件日期提示单独展示。移除本板块尚未合入的迁移，共享 schema 无需变更。
