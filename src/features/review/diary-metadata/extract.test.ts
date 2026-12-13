import { describe, expect, it } from "vitest";
import { extractDiaryMetadata } from "./extract";
import { LONG_DIARY_MIN_GRAPHEMES } from "./rules";

const CATS = ["团子"];
const RECEIVED = "2026-12-12T05:00:00Z";

function run(text: string, extra: Partial<Parameters<typeof extractDiaryMetadata>[0]> = {}) {
  return extractDiaryMetadata({ text, receivedAt: RECEIVED, catNames: CATS, ...extra });
}

describe("date and year", () => {
  it("uses the year written in the prefix first", () => {
    expect(run("团子\n2025年3月4日 在窗边晒太阳", { submissionYears: [2024] })).toMatchObject({
      localDate: "2025-03-04",
      dateSource: "prefix",
    });
  });

  it("uses the one explicit year of the submission when the prefix has none", () => {
    expect(run("3月4日 在窗边晒太阳", { submissionYears: [2025] })).toMatchObject({
      localDate: "2025-03-04",
      dateSource: "submission",
    });
    expect(run("3月4日 在窗边晒太阳，去年是2024年的事", {})).toMatchObject({ localDate: "2024-03-04" });
  });

  it("ignores ambiguous years and falls back to the year of receipt", () => {
    expect(run("3月4日 在窗边晒太阳", { submissionYears: [2024, 2025] })).toMatchObject({
      localDate: "2026-03-04",
      dateSource: "received",
    });
  });

  it("takes the year from Asia/Shanghai time at the year boundary", () => {
    expect(run("1月2日 在窗边", { receivedAt: "2026-12-31T16:30:00Z" })).toMatchObject({ localDate: "2027-01-02" });
    expect(run("12月30日 在窗边", { receivedAt: "2026-12-31T15:30:00Z" })).toMatchObject({ localDate: "2026-12-30" });
  });

  it("leaves the date empty when it is not a real date in the resolved year", () => {
    expect(run("2月29日 在窗边", { receivedAt: "2027-06-01T00:00:00Z" })).toMatchObject({
      localDate: null,
      dateSource: null,
    });
    expect(run("2月29日 在窗边", { receivedAt: "2028-06-01T00:00:00Z" }).localDate).toBe("2028-02-29");
  });

  it("leaves the date empty when there is none or the receipt time is unreadable", () => {
    expect(run("今天在窗边晒太阳").localDate).toBeNull();
    expect(run("3月4日 在窗边", { receivedAt: "bad" }).localDate).toBeNull();
  });
});

describe("long and short diaries", () => {
  it("switches at exactly the configured length", () => {
    const at = (count: number) => run(`12月10日 ${"天".repeat(count)}`);
    expect(at(LONG_DIARY_MIN_GRAPHEMES - 1).isLong).toBe(false);
    expect(at(LONG_DIARY_MIN_GRAPHEMES).isLong).toBe(true);
    expect(at(LONG_DIARY_MIN_GRAPHEMES + 1).isLong).toBe(true);
  });

  it("measures the body only, not the cat line or the date", () => {
    const body = "天".repeat(LONG_DIARY_MIN_GRAPHEMES - 1);
    expect(run(`团子\n12月10日 ${body}`).isLong).toBe(false);
  });

  it("counts an emoji as one character", () => {
    expect(run("🐱".repeat(LONG_DIARY_MIN_GRAPHEMES - 1)).isLong).toBe(false);
    expect(run("🐱".repeat(LONG_DIARY_MIN_GRAPHEMES)).isLong).toBe(true);
  });
});

describe("photo name and title", () => {
  it("names the photo after the scene and gives a short diary no title", () => {
    const result = run("团子\n12月10日 团子在床上找到王座👑");
    expect(result.body).toBe("团子在床上找到王座👑");
    expect(result.isLong).toBe(false);
    expect(result.title).toBeNull();
    expect(result.photoName).toBe("床上的王座");
    expect(result.tags).toEqual(expect.arrayContaining(["床上", "王座"]));
    expect(result.tags).not.toContain("团子");
  });

  it("gives a long diary a title taken from its first clause, and a photo name as well", () => {
    const result = run(
      "团子\n12月10日 团子把我的枕头占满了。我只好睡在床边，它还一直踩我的头发，一晚上都没有睡好，真是拿它一点办法也没有。",
    );
    expect(result.isLong).toBe(true);
    expect(result.title).toBe("团子把我的枕头占满了");
    expect(result.photoName).not.toBeNull();
  });

  it("cuts a long first clause at a word boundary within the title limit", () => {
    const result = run(`团子${"今天在沙发上晒着太阳打着呼噜".repeat(3)}。后面还有很多。`);
    expect(result.title).not.toBeNull();
    expect([...(result.title ?? "")].length).toBeLessThanOrEqual(16);
  });

  it("ends the title at a space when the writer used no full stop, instead of cutting mid-phrase", () => {
    const result = run("团子\n12月9日 晚上团子在吃小罐头 这是一个日本的牌子，医生说对肾脏很好，所以每天都给它吃一点点，它很喜欢。");
    expect(result.isLong).toBe(true);
    expect(result.title).toBe("晚上团子在吃小罐头");
  });

  it("keeps the photo name within its limit", () => {
    const result = run("团子在特别特别特别特别特别特别特别特别特别特别特别特别长的纸箱里睡觉");
    expect([...(result.photoName ?? "")].length).toBeLessThanOrEqual(12);
  });

  it("keeps fields empty when nothing can be read, and never throws", () => {
    for (const text of ["", "   ", "，，，", "🐱", "12月10日", "团子\n12月10日"]) {
      const result = run(text);
      expect(result.title).toBeNull();
      expect(result.tags).toEqual([]);
      expect(result.photoName).toBeNull();
    }
    expect(run("12月10日").localDate).toBe("2026-12-10");
  });

  it("is deterministic", () => {
    const text = "团子\n12月10日 团子在床上找到王座👑";
    expect(run(text)).toEqual(run(text));
  });
});
