alter table submissions add column original_text text;
alter table item_versions add column tags jsonb
  constraint item_versions_tags_string_array check (
    tags is null or (
      jsonb_typeof(tags) = 'array'
      and not (tags @? 'strict $[*] ? (@.type() != "string")')
    )
  );
