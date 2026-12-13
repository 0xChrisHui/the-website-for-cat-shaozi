import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { ReviewItem } from "../review-rows";
import { applyDiaryMetadata, planDiaryMetadata, writeDiaryMetadata } from "./apply";

const RECEIVED = "2026-12-12T05:00:00Z";
const CATS = ["团子"];
const SHORT = "团子\n12月10日 团子在床上找到王座";
const LONG = "团子\n12月10日 团子把我的枕头占满了。我只好睡在床边，它还一直踩我的头发，一晚上都没有睡好，真是拿它一点办法也没有。";

let counter = 0;
function item(over: Partial<ReviewItem> & Pick<ReviewItem, "kind" | "position">): ReviewItem {
  counter += 1;
  return {
    id: `item-${counter}`,
    withdrawn_at: null,
    exclusion: "none",
    version_id: `version-${counter}`,
    local_date: null,
    diary_text: null,
    title: null,
    tags: null,
    caption: null,
    draft_version: "1",
    processed_media_ref: null,
    rights: null,
    historical_approval: false,
    version_number: 1,
    approval: null,
    pending_revision: null,
    approved_revision_id: null,
    ...over,
  };
}
const diary = (position: number, text: string, over: Partial<ReviewItem> = {}) =>
  item({ kind: "diary", position, diary_text: text, ...over });
const photo = (position: number, over: Partial<ReviewItem> = {}) => item({ kind: "photo", position, ...over });
const fillOf = (fills: ReturnType<typeof planDiaryMetadata>, target: ReviewItem) =>
  fills.find((fill) => fill.versionId === target.version_id);

describe("planDiaryMetadata pairing", () => {
  it("lets one diary cover every photo of the submission", () => {
    const d = diary(0, SHORT);
    const [p1, p2] = [photo(1), photo(2)] as [ReviewItem, ReviewItem];
    const fills = planDiaryMetadata([d, p1, p2], RECEIVED, CATS);
    for (const target of [p1, p2]) {
      expect(fillOf(fills, target)).toMatchObject({ localDate: "2026-12-10", title: "床上的王座" });
    }
    expect(fillOf(fills, d)).toMatchObject({ localDate: "2026-12-10", title: null });
  });

  it("gives photo and long diary the same title", () => {
    const d = diary(0, LONG);
    const p = photo(1);
    const fills = planDiaryMetadata([d, p], RECEIVED, CATS);
    expect(fillOf(fills, d)?.title).toBe("团子把我的枕头占满了");
    expect(fillOf(fills, p)?.title).toBe("团子把我的枕头占满了");
  });

  it("pairs equal counts by position", () => {
    const d1 = diary(0, "团子\n12月10日 团子在床上找到王座");
    const d2 = diary(2, "团子\n12月11日 团子在窗台上看雨");
    const p2 = photo(3);
    const p1 = photo(1);
    const fills = planDiaryMetadata([p2, d2, p1, d1], RECEIVED, CATS);
    expect(fillOf(fills, p1)?.localDate).toBe("2026-12-10");
    expect(fillOf(fills, p2)?.localDate).toBe("2026-12-11");
  });

  it("shares only a date every diary agrees on when the counts differ, and gives no titles", () => {
    const [p, q, r] = [photo(2), photo(3), photo(4)] as [ReviewItem, ReviewItem, ReviewItem];
    const same = [diary(0, SHORT), diary(1, "团子\n12月10日 团子又去了纸箱里")];
    const agreed = planDiaryMetadata([...same, p, q, r], RECEIVED, CATS);
    for (const target of [p, q, r]) expect(fillOf(agreed, target)?.localDate).toBe("2026-12-10");
    expect(fillOf(agreed, p)?.title).toBe("床上的王座");

    const apart = [diary(0, SHORT), diary(1, "团子\n12月11日 团子又去了纸箱里")];
    const differing = planDiaryMetadata([...apart, p, q, r], RECEIVED, CATS);
    for (const target of [p, q, r]) expect(fillOf(differing, target)?.localDate ?? null).toBeNull();
    expect(fillOf(differing, p)?.title).toBe("床上的王座");
  });

  it("takes the one explicit year of the submission for a diary that has none", () => {
    const a = diary(0, "团子\n2025年3月4日 团子在窗边晒太阳");
    const b = diary(1, "团子\n5月6日 团子在沙发上睡着了");
    expect(fillOf(planDiaryMetadata([a, b], RECEIVED, CATS), b)).toMatchObject({ localDate: "2025-05-06", dateSource: "submission" });
  });

  it("fills a diary on its own when there are no photos", () => {
    const d = diary(0, SHORT);
    expect(planDiaryMetadata([d], RECEIVED, CATS)).toHaveLength(1);
  });

  it("does nothing for photos without a diary", () => {
    expect(planDiaryMetadata([photo(0), photo(1)], RECEIVED, CATS)).toEqual([]);
    expect(planDiaryMetadata([diary(0, "   "), photo(1)], RECEIVED, CATS)).toEqual([]);
  });
});

describe("planDiaryMetadata keeps what is already there", () => {
  it("never overwrites a date, tags or title that is already filled", () => {
    const d = diary(0, SHORT, { local_date: "2026-01-01", tags: ["人工"], title: "人工标题" });
    const p = photo(1, { local_date: "2026-01-01", tags: ["人工"], title: "人工照片名" });
    expect(planDiaryMetadata([d, p], RECEIVED, CATS)).toEqual([]);
  });

  it("fills only the empty field", () => {
    const d = diary(0, SHORT);
    const p = photo(1, { title: "人工照片名" });
    const fill = fillOf(planDiaryMetadata([d, p], RECEIVED, CATS), p);
    expect(fill?.title).toBeNull();
    expect(fill?.localDate).toBe("2026-12-10");
  });

  it("skips withdrawn, ambiguous and approved items", () => {
    const approved = diary(0, SHORT, { approval: {} as ReviewItem["approval"] });
    const earlier = photo(1, { historical_approval: true });
    const withdrawn = photo(2, { withdrawn_at: "2026-12-01T00:00:00Z" });
    const ambiguous = photo(3, { exclusion: "ambiguous" });
    expect(planDiaryMetadata([approved, earlier, withdrawn, ambiguous], RECEIVED, CATS)).toEqual([]);

    const live = diary(0, SHORT);
    const fills = planDiaryMetadata([live, withdrawn, ambiguous], RECEIVED, CATS);
    expect(fills.map((fill) => fill.versionId)).toEqual([live.version_id]);
  });
});

function fakeDb(failOn?: RegExp) {
  const query = vi.fn(async (sql: string) => {
    if (failOn?.test(sql)) throw new Error("boom");
    return { rows: [], rowCount: 0 };
  });
  return { db: { query } as unknown as PoolClient, sql: () => query.mock.calls.map(([text]) => String(text).trim().replace(/\s+/g, " ")) };
}

describe("writeDiaryMetadata", () => {
  it("fills with coalesce, writes a title only when there is one, and records the source", async () => {
    const { db, sql } = fakeDb();
    await writeDiaryMetadata(db, [
      { versionId: "v1", localDate: "2026-12-10", tags: ["床上"], title: "床上的王座", dateSource: "received", isLong: false },
      { versionId: "v2", localDate: null, tags: null, title: "只有标题", dateSource: null, isLong: true },
    ]);
    const statements = sql();
    expect(statements.filter((text) => text.startsWith("update item_versions"))).toHaveLength(1);
    expect(statements[0]).toContain("coalesce(local_date,$2::date)");
    expect(statements.filter((text) => text.includes("insert into item_version_display"))).toHaveLength(2);
    expect(statements.filter((text) => text.includes("insert into item_version_extractions"))).toHaveLength(2);
    expect(statements.join(" ")).toContain("item_version_display.title is null");
  });

  it("never stores diary text in the record", async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    await writeDiaryMetadata({ query } as unknown as PoolClient, [
      { versionId: "v1", localDate: "2026-12-10", tags: ["床上"], title: null, dateSource: "prefix", isLong: false },
    ]);
    const record = (query.mock.calls as unknown[][]).find(([text]) => String(text).includes("item_version_extractions"));
    expect(String(record?.[1])).not.toContain("床上");
  });
});

describe("applyDiaryMetadata", () => {
  it("runs under a savepoint and releases it", async () => {
    const { db, sql } = fakeDb();
    expect(await applyDiaryMetadata(db, [diary(0, SHORT)], RECEIVED, CATS)).toBe(true);
    expect(sql()[0]).toBe("savepoint diary_metadata");
    expect(sql().at(-1)).toBe("release savepoint diary_metadata");
  });

  it("rolls back only its own work and reports false when a write fails", async () => {
    const { db, sql } = fakeDb(/insert into item_version_extractions/);
    expect(await applyDiaryMetadata(db, [diary(0, SHORT)], RECEIVED, CATS)).toBe(false);
    expect(sql().at(-1)).toBe("rollback to savepoint diary_metadata");
  });

  it("does not touch the database when there is nothing to fill", async () => {
    const { db, sql } = fakeDb();
    expect(await applyDiaryMetadata(db, [photo(0)], RECEIVED)).toBe(false);
    expect(sql()).toEqual([]);
  });

  it("survives text that cannot be planned", async () => {
    const { db } = fakeDb();
    const broken = diary(0, SHORT);
    Object.defineProperty(broken, "diary_text", { get() { throw new Error("bad row"); } });
    expect(await applyDiaryMetadata(db, [broken], RECEIVED, CATS)).toBe(false);
  });
});
