import { expect, test } from "vitest";
import { schemaTypes } from "./schema-types.mjs";

const tags = {
  table_name: "item_versions",
  column_name: "tags",
  data_type: "ARRAY",
  is_nullable: "YES",
  column_default: null,
  is_identity: "NO",
  udt_schema: "pg_catalog",
  udt_name: "_text",
};

test("generates text arrays with nullable elements and column values", async () => {
  const client = {
    async query(sql, values) {
      expect(values).toEqual(["memorial_test"]);
      expect(sql).toMatch(/c\.udt_schema/);
      expect(sql).toMatch(/c\.udt_name/);
      return { rows: [tags] };
    },
  };

  const result = await schemaTypes(client, "memorial_test");
  expect(result).toMatch(/Row: \{\s+"tags": \(string \| null\)\[\] \| null;/);
  expect(result).toMatch(/Insert: \{\s+"tags"\?: \(string \| null\)\[\] \| null;/);
  expect(result).toMatch(/Update: \{\s+"tags"\?: \(string \| null\)\[\] \| null;/);
});

test.each([
  { ...tags, udt_name: "_int4" },
  { ...tags, udt_schema: "memorial_test" },
])("rejects unsupported array types", async (column) => {
  const client = { async query() { return { rows: [column] }; } };
  await expect(schemaTypes(client, "memorial_test")).rejects.toThrow("Add the column type to the trusted type generator");
});
