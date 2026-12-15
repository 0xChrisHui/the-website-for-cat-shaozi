import { describe, expect, it } from "vitest";
import { renderStoryDocument } from "./document";
import { buildStoryData, type StoryItem } from "./model";

const OPTIONS = { altFallback: "猫的照片", catNames: ["团子"] };
let n = 0;
const photo = (over: Partial<StoryItem> = {}): StoryItem => {
  n += 1;
  return { itemId: `p${n}`, currentVersionId: `v${n}`, kind: "photo", localDate: null, sortOrder: 0, publicMediaRef: `/api/media/p${n}`, ...over };
};
const diary = (text: string, over: Partial<StoryItem> = {}): StoryItem => {
  n += 1;
  return { itemId: `d${n}`, currentVersionId: `v${n}`, kind: "diary", localDate: null, sortOrder: 0, diaryText: text, ...over };
};
const render = (items: StoryItem[]) => renderStoryDocument(buildStoryData(items, OPTIONS));

describe("empty site", () => {
  const html = render([]);

  it("still has its title, the album heading and calm empty texts", () => {
    expect(html).toContain("<h1 id=\"story-title\" tabindex=\"-1\">勺子的故事</h1>");
    expect(html).toContain("勺子的相册");
    expect(html).toContain("故事整理中");
    expect(html).toContain("暂无公开照片。");
  });

  it("shows no start button and no cover image", () => {
    expect(html).not.toContain("开始翻阅");
    expect(html).not.toContain('<img class="cover-photo"');
  });
});

describe("navigation contract", () => {
  const html = render([photo({ submissionId: "a" })]);

  it("names the home link and keeps the album route", () => {
    expect(html).toContain('<a class="logo" href="/" aria-label="首页">勺子</a>');
    expect(html).toContain('<a href="#/album">相册</a>');
  });

  it("never links to the maintenance pages or the old timeline", () => {
    expect(html).not.toMatch(/href="\/(maintain|timeline)/);
  });
});

describe("no Buding in any output", () => {
  it.each([
    ["empty", []],
    ["one chapter", [photo({ submissionId: "a" }), diary("团子在床上", { submissionId: "a" })]],
    ["many", Array.from({ length: 12 }, (_, index) => photo({ submissionId: `s${index}` }))],
  ] as const)("%s", (_name, items) => {
    expect(render([...items])).not.toMatch(/布丁|buding|story-texture/i);
  });
});

describe("content", () => {
  it("renders a dated chapter with its diary and photo", () => {
    const html = render([
      diary("团子\n12月10日 团子在床上\n\n后来睡着了", { submissionId: "a", localDate: "2026-12-10", title: "床上的王座" }),
      photo({ submissionId: "a", localDate: "2026-12-10", title: "王座", publicMediaRef: "/api/media/x" }),
    ]);
    expect(html).toContain('<time datetime="2026-12-10">2026年12月10日</time>');
    expect(html).toContain('<h2 id="h-1">床上的王座</h2>');
    expect(html).toContain("<p>团子在床上</p><p>后来睡着了</p>");
    expect(html).toContain('<img src="/api/media/x" alt="王座"');
    expect(html).toContain("<figcaption>王座</figcaption>");
    expect(html).toContain("1 篇日记 · 1 张照片");
    expect(html).toContain("开始翻阅");
  });

  it("keeps the chapter heading for screen readers when there is no visible title", () => {
    const html = render([diary("今天很安静", { submissionId: "a", localDate: "2026-12-10" }), photo({ submissionId: "a", localDate: "2026-12-10" })]);
    expect(html).toContain('<h2 id="h-1" class="sr-only">2026年12月10日</h2>');
  });

  it("loads the cover first and everything else lazily", () => {
    const html = render([photo({ submissionId: "a", publicMediaRef: "/api/media/a" }), photo({ submissionId: "b", publicMediaRef: "/api/media/b" })]);
    expect(html).toContain('<link rel="preload" as="image" href="/api/media/b" fetchpriority="high">');
    expect(html).toContain('loading="lazy"');
  });

  it.each([0, 1, 3, 25])("renders %i chapters", (count) => {
    const items = Array.from({ length: count }, (_, index) => [
      diary(`第${index}天`, { submissionId: `s${index}`, localDate: "2026-12-10" }),
      photo({ submissionId: `s${index}`, localDate: "2026-12-10" }),
    ]).flat();
    expect(render(items).match(/<article class="chapter"/g)?.length ?? 0).toBe(count);
  });
});

describe("safety", () => {
  const hostile = '</script><img src=x onerror=alert(1)> & "quote" \'single\'';

  it("escapes text, titles and attributes", () => {
    const html = render([
      diary(hostile, { submissionId: "a", title: hostile }),
      photo({ submissionId: "a", title: hostile, publicMediaRef: '/api/media/"><x' }),
    ]);
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain('"><x');
    expect(html).toContain("&lt;/script&gt;");
  });

  it("cannot break out of the data islands", () => {
    const html = render([photo({ submissionId: "a", title: "</script><!--" })]);
    const islands = html.split('<script type="application/json"').slice(1).map((part) => part.split("</script>")[0] ?? "");
    for (const island of islands) expect(island).not.toContain("<");
    // head switch, two data islands, page script, motion engine.
    expect(html.match(/<\/script>/g)).toHaveLength(5);
  });
});
