# 第二轮 F1 · 单页内容工作台

## C1–C3 · 开工记录

- 需求以本轮交接为准，已纳入 [需求](requirements.md)、[技术计划与选型](plan.md#第二轮--单页工作台)、[界面规则](../DESIGN.md#第二轮界面) 及 [验收](acceptance-script.md#第二轮--同一预览的桌面和手机验收)。
- 以 `origin/integration` 的 `fe0190bb7d36a0902f8712854750df16d917c5a7` 为开工 SHA。它已包含原件重试、按来源去重、日记持久化、单页审核、自动批准开关和逐张限制修复。包含 #24、#25、#36、#48、#49、#51、#52、#53。
- `origin/main` 是 `9ac44d6c35a62cc9c3db15ebdb2c7a685b6703c6`，记录 #53 等可信证明。两分支共同地基提交为 `e3caaea31df931f692df172a3ce51a1efa558ef1`。当前 `main` 的证明提交未进入 `integration`，所以全量提交器还会遇到祖先校验。
- [草稿 #54](https://github.com/0xChrisHui/the-website-for-cat-shaozi/pull/54) 的头为 `192dc9264b2ea99990b1548b387f7ce542887d4a`，整批 47 个文件尚未合入，保留草稿。第二轮重新核对其中的私有预览、审批资格、登录反馈和隐藏后台入口。采用同页工作台和照片浏览，公开时间线优先及三个后台入口的内容退出第二轮。
- 采用服务端状态筛选、画册、现有 Table 和 Dialog。两份视图共享投稿状态和权限。完整取舍见 [C2](plan.md#c2--开源选型)。

## D/E · 定向复核

| 项目 | 证据与结论 |
| --- | --- |
| D1 收件和原件 | 收件已在同一事务写入投稿和工作任务，重投按来源及事件返回现有编号。现有协议持久化提取出的日记及附件引用，缺少独立的原文入口。D1 三类测试原件、签名上传、校验和与短链失效有既有记录。无日期稿的本轮路径仍须在同一测试部署重跑。 [D1 接入清单](intake-checklist.md) |
| 测试预览、媒体与已知卡点 | 基线测试预览通过浏览器和可信 E2E。人工收件审核由 `inboxPlan` 和 `canPublish` 要求日期，另有发送指纹门槛。公开投影 SQL 和 Zod 均要求日期，媒体路由复用投影，缺日期时亦读不到该图片。共享布局当前仍渲染维护链接。 [基线浏览器](https://github.com/0xChrisHui/the-website-for-cat-shaozi/actions/runs/45653139112) · [可信 E2E](https://github.com/0xChrisHui/the-website-for-cat-shaozi/actions/runs/45654133295) |
| E2/E3 数据库与规则 | 同一合并 SHA 的 `integration-schema` 成功，`db-admin` 受分支规则约束。生效的集成规则要求 Actions 的 `verify`、`guard`、`e2e` 与 Vercel 的 `Vercel`，仅 squash。新迁移追加本板块命名 SQL，云端按可信工作流重演，受保护类型由维护者按工件核对。 [可信测试迁移](https://github.com/0xChrisHui/the-website-for-cat-shaozi/actions/runs/45652955293) |
| D3 Cezar 与台账 | 已核实 Contabo 上 Cezar 和测试工作器为 active，纪念站登记为 `project-one`，独立核对该项目的 base、Codex 默认运行器、分支命名和工作流加载。Codex 登录和 Claude OAuth 状态有效。旧批次台账能读取并保有运行、PR 与终态，标准提交服务处于 inactive 且其配置指向另一项目。 |
| 现场门禁 | 按手册用实际维护者账号和已配置收件渠道复核测试投递，实际手机核对驾驶舱和通知。平台账号月度预算或告警由维护者核对。测试阶段保留生产发布闸。 |

## F1 · 派发清单

**批次名**　`round-two-workbench-20261206`。

**派发方式**　按手册的独立 `module-delivery` 任务在 `project-one` 下提交。保留 `docs/modules.json` 的路径与长期板块清单。现有批量服务从 `origin/main` 读取且会派发除地基外的全部板块。第二轮按以下两张卡提交，台账记录批次、计划 SHA、开工 SHA、任务分支、Cezar 运行号、PR 和验收 SHA。首轮并发上线为 2，观察前十五分钟的接单、分支、工作树、实施和草稿状态，连接中断先对账再重试。

| 任务分支 | 交付 | 范围 |
| --- | --- | --- |
| `fix/intake-2601` | 收件入库 | `intake` |
| `fix/memorial-2601` | 单页工作台、人工审批、公开浏览 | `memorial` |

### 任务卡 · `fix/intake-2601`

- 按 `docs/modules.json` 约束修改 `src/app/api/intake/**`、`src/features/intake/**`、`e2e/features/intake/**`、`docs/decisions/intake.md` 和本板块新增迁移。保护已有收件鉴权、原件授权和来源加事件 ID 的原子去重。
- 有效提交事务中持久化可空原文及原件引用。保留收件时间，缺内容日期不补收件日。原文按现有请求体和字段大小限制接收，保存原文与衍生的日记文字，重投复用原稿。坏件保留状态、失败原因和现有原件恢复信息。
- 追加可空 `submissions.original_text` 和 `item_versions.tags text[]` 的 `intake` 迁移。测试旧行、NULL、多值和受限角色。收件执行器及共享契约分别在 `src/features/foundation/intake.ts`、`src/lib/contracts/intake.ts`。按受保护路径流程独立提交精确改动与所需真实收件方的契约调整。业务任务先完成可写范围内的迁移、测试及接口准备。
- 回归无日期照片、原文、重复事件、无效凭据、旧发送器、有效稿与坏件混合，以及持久化若失败不得重复创建。复用现有 worker 和上传授权。

### 任务卡 · `fix/memorial-2601`

- 工作台由 `src/app/maintain/page.tsx` 和 `src/app/maintain/review/**` 提供。沿用 `src/features/review/**` 的服务端查询和事务。三种状态服务端过滤且均能分页，画册与表格链接可维持查询参数，在同页看图、编辑、保存待审及批准。旧维护子页链接兼容转到工作台。保留登录、退出、受保护媒体和既有专用接口。
- 编辑保留原件与原文。复用 `item_versions.local_date`、`item_version_display` 和日记字段。可清空日期，批准保留 NULL。保存不产生审批，过期表单、并发更新、撤下和重复批准有专门断言。现有自动审批开关不出现在工作台，验证既有自动开启值不会处理本轮稿件。身份指纹保留给收件鉴权，人工操作使用维护者会话及投稿范围。
- 处理损坏、私有和限制不明确三个分支。每条待审记录有「审核通过」。有坏件时显示原因与重试方法，私有审核成功时保持私有，允许查看的照片只能通过现有经维护者鉴权的衍生图入口。保留当前版、撤下和审批绑定校验。
- 在 `src/features/public/**`、`src/app/photos/**`、`src/app/timeline/**`、`src/app/api/media/**` 完成公开照片浏览与媒体。移除公开查询和公开解析的日期硬条件。在板块内由既有公开 schema 派生允许空日期的投影，需要更改共享契约时提交维护者复核。以审批时间和稳定 ID 排照片，保留原有日期、老链接、旧日记和撤下失效语义。封面、简介、纪念日和归档链路不属于本次改版。
- 对 `src/app/layout.tsx` 的公开维护链接和随之变化的锁定验收断言，提交受保护路径补丁说明。页面入口、已有板块的保留行为与其独立 API，按守卫实际归属核对。
- `e2e/features/memorial/**` 覆盖桌面和触屏视口、直接批准、保存刷新后批准、越权媒体、旧记录、撤下、坏件、重复操作及无日期图片真实加载。共用的数据库迁移完成可信验证后，重新核对同一合并提交的完整验证。

## 维护者门禁

1. 本准备分支包含受保护的 `DESIGN.md` 及计划文档。按既有精确 SHA 的可信审查流程合入。旧草稿 #54 不进入本轮基线。
2. 收件原文兼容、公开导航隐藏、受锁验收及生成类型按各自补丁的完整 SHA 核对。新迁移只走测试自动链路，审查结果对齐具体 PR 和集成 SHA。真实 Grok 收件方如未提供原文，按现有契约更新可选字段，使用测试配置验证。
3. F2 在最终测试部署 SHA 上完成 [第二轮验收脚本](acceptance-script.md)，附桌面、实际手机、匿名窗口和真实测试收件证据。
