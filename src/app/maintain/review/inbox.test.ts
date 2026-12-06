import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ReviewInbox } from "./inbox";

const scenario = vi.hoisted(() => ({ approved: false, auto: false, broken: false }));
const scope = { sample: null, ready: true, source: "stage0-grok", event: null, sender: "synthetic" };
const query = { state: "all", view: "album", page: 1 } as const;

async function render() {
  return renderToStaticMarkup(await ReviewInbox({ scope, query }));
}
const diaryText = "今天的日记第一段。\n\n今天的日记第二段。";

const ids = vi.hoisted(() => ({
  submission: "00000000-0000-4000-8000-000000000001",
  first: "00000000-0000-4000-8000-000000000002",
  second: "00000000-0000-4000-8000-000000000003",
  firstVersion: "00000000-0000-4000-8000-000000000004",
  secondVersion: "00000000-0000-4000-8000-000000000005",
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  confirmInbox: vi.fn(), retryInbox: vi.fn(), saveInbox: vi.fn(), prepareSample: vi.fn(), withdrawInbox: vi.fn(),
}));
vi.mock("./inbox-controls", async (importOriginal) => ({
  ...await importOriginal<typeof import("./inbox-controls")>(),
  InboxDialog: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/features/review/store", () => ({
  inboxStates: ["all", "pending", "approved"],
  inboxPageSize: 25,
  readInboxSubmissions: async () => [{
    id: ids.submission, received_at: new Date("2026-11-25T00:00:00Z"), state: scenario.approved ? "approved" : "pending",
    original_text: "原始合成投稿",
  }],
  canPublish: () => true,
  readReviewItems: async () => [
    ...[[ids.first, ids.firstVersion], [ids.second, ids.secondVersion]].map(([id, version_id], position) => ({
      id, version_id, position, version_number: 1, draft_version: "100", kind: "photo", exclusion: "none", withdrawn_at: null, rights: null,
      approval: scenario.approved ? { published: true } : null,
    })),
    { id: "synthetic-diary", version_id: "synthetic-diary-version", position: 2, version_number: 1, draft_version: "100",
      kind: "diary", exclusion: "none", withdrawn_at: null, rights: null, diary_text: diaryText,
      approval: scenario.approved ? { published: true } : null },
  ],
}));
vi.mock("@/lib/supabase/database", () => ({
  withWebsiteDb: (run: (db: object) => unknown) => run({
    query: async (sql: string) => ({ rows: sql.includes("from site_settings") && scenario.auto ? [{ version: 1,
      value: { sender: "a".repeat(64), confirmedAt: "2026-11-25T00:00:00Z" },
    }] : sql.includes("as hints") ? [{
      id: ids.submission, positions: [{ position: 0 }, { position: 1 }], automatic_display: true,
      status: scenario.broken ? "needs_attention" : "done", reason: scenario.broken ? "一项或多项原件校验失败" : null,
      hints: { items: [{ position: 1, exclusionQuote: "第 2 张不要上链" }] },
    }] : [] }),
  }),
}));

it("renders version-bound preview URLs and a direct approval action", async () => {
  const html = await render();
  expect(html).toContain('dateTime="2026-11-25T00:00:00.000Z"');
  expect(html).toContain("2 张照片");
  expect(html).toContain("邮件限制：不上链");
  expect(html).toContain('<p class="whitespace-pre-wrap wrap-anywhere">' + diaryText + '</p>');
  expect(html).toContain("原始合成投稿");
  expect(html).toContain("审核通过</button>");
  expect(html).toContain("/maintain/review/" + ids.submission + "/display?item=" + ids.second + "&amp;version=" + ids.secondVersion);
  expect(html).not.toContain("/maintain/intake");
  expect(html).not.toContain("memorial/display");
});

it("keeps the full diary and attachment restrictions visible after approval", async () => {
  scenario.approved = true;
  try {
    const html = await render();
    expect(html).toContain("已发布");
    expect(html).toContain(diaryText);
    expect(html).toContain("邮件限制：不上链");
    expect(html).toContain("&amp;version=" + ids.secondVersion);
    expect(html).not.toContain(">审核通过</button>");
  } finally { scenario.approved = false; }
});

it("allows the maintainer to review by submission scope even after sender configuration changes", async () => {
  const html = renderToStaticMarkup(await ReviewInbox({ scope: { ...scope, sender: "unmatched" }, query }));
  expect(html).toContain(diaryText);
  expect(html).toContain("邮件限制：不上链");
});

it("keeps automatic approval controls out of the workbench with either saved value", async () => {
  const before = await render();
  expect(before).not.toContain("自动批准");
  scenario.auto = true;
  try {
    expect(await render()).toEqual(before);
  } finally { scenario.auto = false; }
});

it("shows the broken attachment reason and a retry next to the approval action", async () => {
  scenario.broken = true;
  try {
    const html = await render();
    expect(html).toContain("一项或多项原件校验失败");
    expect(html).toContain("重试接收并准备预览");
    expect(html).toContain("审核通过");
  } finally { scenario.broken = false; }
});
