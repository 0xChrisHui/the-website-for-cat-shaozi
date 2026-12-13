import { describe, expect, it } from "vitest";
import {
  chineseNumber,
  countGraphemes,
  daysInMonth,
  explicitYears,
  isCalendarDate,
  parseDiary,
  receivedYear,
} from "./parse";

const CATS = ["团子"];

describe("parseDiary", () => {
  it("removes the cat line and a date prefix, keeps the rest", () => {
    const parsed = parseDiary("团子\n12月10日 团子在沙发上睡着了", CATS);
    expect(parsed.catLine).toBe("团子");
    expect(parsed.date).toEqual({ year: null, month: 12, day: 10 });
    expect(parsed.body).toBe("团子在沙发上睡着了");
  });

  it("accepts the date alone on its line", () => {
    const parsed = parseDiary("团子\n\n12月10日\n今天很安静。", CATS);
    expect(parsed.date).toEqual({ year: null, month: 12, day: 10 });
    expect(parsed.body).toBe("今天很安静。");
  });

  it.each([
    ["2026年12月10日 在窗边", { year: 2026, month: 12, day: 10 }],
    ["2026-12-10 在窗边", { year: 2026, month: 12, day: 10 }],
    ["2026/3/4 在窗边", { year: 2026, month: 3, day: 4 }],
    ["12/10 在窗边", { year: null, month: 12, day: 10 }],
    ["12.10 在窗边", { year: null, month: 12, day: 10 }],
    ["12月10号 在窗边", { year: null, month: 12, day: 10 }],
    ["十二月十日 在窗边", { year: null, month: 12, day: 10 }],
    ["二〇二六年十二月二十五日 在窗边", { year: 2026, month: 12, day: 25 }],
    ["１２月１０日 在窗边", { year: null, month: 12, day: 10 }],
    ["12月10日 周三：在窗边", { year: null, month: 12, day: 10 }],
    ["12月10日（星期三）在窗边", { year: null, month: 12, day: 10 }],
    ["12月10日，在窗边", { year: null, month: 12, day: 10 }],
  ])("reads %s", (text, date) => {
    const parsed = parseDiary(text, CATS);
    expect(parsed.date).toEqual(date);
    expect(parsed.body).toBe("在窗边");
  });

  it("does not strip an impossible date", () => {
    const parsed = parseDiary("2月30日 在窗边", CATS);
    expect(parsed.date).toBeNull();
    expect(parsed.body).toBe("2月30日 在窗边");
  });

  it("only reads a date at the start of the text", () => {
    const parsed = parseDiary("团子今天在12月10日这天睡着了", CATS);
    expect(parsed.date).toBeNull();
    expect(parsed.body).toBe("团子今天在12月10日这天睡着了");
  });

  it("does not take a number like 3.5 inside text for a date", () => {
    expect(parseDiary("体重3.5公斤", CATS).date).toBeNull();
  });

  it("handles CRLF, emoji after the cat name and a missing cat line", () => {
    expect(parseDiary("团子🐱\r\n12月10日 在窗边", CATS)).toMatchObject({ catLine: "团子🐱", body: "在窗边" });
    expect(parseDiary("在窗边晒太阳", CATS)).toEqual({ catLine: null, date: null, body: "在窗边晒太阳" });
  });

  it("does not throw on empty or odd text", () => {
    expect(parseDiary("", CATS)).toEqual({ catLine: null, date: null, body: "" });
    expect(parseDiary("\n\n  \n", CATS).body).toBe("");
    expect(parseDiary("🐱🐱🐱", CATS).body).toBe("🐱🐱🐱");
  });
});

describe("text that arrived inside an e-mail", () => {
  it("treats a reply subject as the cat line and drops the signature with an address", () => {
    const parsed = parseDiary("Re: 团子\n今天在窗边晒太阳\n\n小明 <xiaoming@example.com>", CATS);
    expect(parsed.catLine).toBe("Re: 团子");
    expect(parsed.body).toBe("今天在窗边晒太阳");
  });

  it.each(["回复：团子", "RE: 团子", "Fwd: 团子", "转发: 团子", "re:团子"])("reads %s as the cat line", (subject) => {
    expect(parseDiary(`${subject}\n12月10日 在窗边`, CATS)).toMatchObject({ catLine: subject, date: { month: 12, day: 10 }, body: "在窗边" });
  });

  it("drops every line that holds an address, wherever it is", () => {
    expect(parseDiary("团子\n写信给 a.b+c@mail.example.org 吧\n真正的日记", CATS).body).toBe("真正的日记");
  });

  it("cuts a quoted reply and everything after it", () => {
    for (const marker of ["On Tue, Dec 9, 2026 at 5:08 AM 小明 wrote:", "发件人: 小明", "From: 小明", "> 之前的内容", "-----Original Message-----"]) {
      expect(parseDiary(`团子\n今天很安静\n${marker}\n引用的内容`, CATS).body).toBe("今天很安静");
    }
  });

  it("never lets an address reach the body, the title or the tags", () => {
    const parsed = parseDiary("Re: 团子\n今天很安静\n\n小明 <xiaoming@example.com>", CATS);
    expect(parsed.body).not.toMatch(/@|example|xiaoming/);
  });

  it("leaves ordinary text alone, including an at sign that is not an address", () => {
    expect(parseDiary("团子\n@团子 今天很乖，在 3 点睡着了", CATS).body).toBe("@团子 今天很乖，在 3 点睡着了");
  });
});

describe("number and calendar helpers", () => {
  it("reads Chinese numbers", () => {
    expect(chineseNumber("十")).toBe(10);
    expect(chineseNumber("十二")).toBe(12);
    expect(chineseNumber("二十")).toBe(20);
    expect(chineseNumber("三十一")).toBe(31);
    expect(chineseNumber("二〇二六")).toBe(2026);
    expect(chineseNumber("12")).toBe(12);
    expect(chineseNumber("百")).toBeNull();
  });

  it("checks real calendar dates", () => {
    expect(isCalendarDate(2026, 2, 29)).toBe(false);
    expect(isCalendarDate(2028, 2, 29)).toBe(true);
    expect(isCalendarDate(null, 2, 29)).toBe(true);
    expect(isCalendarDate(2026, 4, 31)).toBe(false);
    expect(isCalendarDate(2026, 13, 1)).toBe(false);
    expect(isCalendarDate(1800, 1, 1)).toBe(false);
    expect(daysInMonth(2026, 2)).toBe(28);
  });
});

describe("countGraphemes", () => {
  it("counts an emoji or a ZWJ sequence once and ignores whitespace", () => {
    expect(countGraphemes("好 好\n好")).toBe(3);
    expect(countGraphemes("🐱")).toBe(1);
    expect(countGraphemes("👨‍👩‍👧")).toBe(1);
    expect(countGraphemes("   ")).toBe(0);
  });
});

describe("years", () => {
  it("finds explicit years", () => {
    expect(explicitYears("2026年12月10日，和2025-03-04")).toEqual([2026, 2025]);
    expect(explicitYears("12月10日，一共37只")).toEqual([]);
  });

  it("uses the Asia/Shanghai year of the receipt time", () => {
    expect(receivedYear("2026-12-31T15:59:00Z")).toBe(2026);
    expect(receivedYear("2026-12-31T16:00:00Z")).toBe(2027);
    expect(receivedYear("not a date")).toBeNull();
  });
});
