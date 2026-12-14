# the-website-for-cat-shaozi

猫咪相册网站。本地改好代码后直接 `git push origin main`，Vercel 会自动构建并上线正式站。

> 本仓库是公开的：**猫的照片和任何私密信息、密钥不要提交进仓库**，照片只放对象存储。`corepack pnpm secrets` 可在推送前本地扫描。

- 本地开发：`corepack pnpm dev`
- 本地检查（可选）：`corepack pnpm verify`
- 数据库迁移不会自动执行，改了 `supabase/migrations/` 要手动应用。
- 产品决定见 `docs/requirements.md`、`docs/decisions/`。
