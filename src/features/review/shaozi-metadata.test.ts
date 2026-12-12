import { describe, expect, it } from "vitest";
import { diaryMetadata } from "./shaozi-metadata";

describe("Shaozi diary metadata", () => {
  it("gives the photo a title even when the date has no year", () => {
    expect(diaryMetadata("勺子\n12月10日 勺子在床上找到王座👑")).toEqual({
      date: null, photoTitle: "床上的王座", diaryTitle: null,
    });
  });

  it("uses an explicit calendar date, with one title for longer text", () => {
    const value = diaryMetadata("勺子\n2026年12月10日 勺子在床上找到王座。它走过去的时候先伸出了一只前爪，然后踩着新洗好的被子转了一圈，最后在枕头旁安心睡着。");
    expect(value).toEqual({ date: "2026-12-10", photoTitle: "床上的王座", diaryTitle: "床上的王座" });
  });

  it("leaves invalid, conflicting and missing metadata nullable", () => {
    expect(diaryMetadata("勺子\n2026年2月30日")).toEqual({ date: null, photoTitle: null, diaryTitle: null });
    expect(diaryMetadata("2026-12-10 勺子躺下\n2026-12-11 勺子醒来").date).toBeNull();
  });
});
