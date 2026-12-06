\set ON_ERROR_STOP on

-- Run in a disposable local schema after the baseline migrations, before the
-- round-two intake migration, with the baseline roles and an unprivileged anon role.
begin;
set local search_path = memorial_test, pg_catalog;

set local session authorization test_web;
insert into submissions (id, event_id, sender_hash, received_at, source)
values ('10000000-0000-4000-8000-000000000001', 'schema-legacy', repeat('a', 64), '2026-01-01T17:00:00Z', 'stage0-grok');
insert into items (id, submission_id, position, kind)
values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 0, 'photo');
insert into item_versions (item_id, version, file_ref)
values ('20000000-0000-4000-8000-000000000001', 1, '{"objectKey":"synthetic-original"}');

reset session authorization;
set local role test_migrator;
\ir ../../../supabase/migrations/20261206110000_intake_original_text_and_tags.sql
reset role;

set local session authorization test_web;
do $$
begin
  assert (select original_text is null and received_at = '2026-01-01T17:00:00Z'
    from submissions where event_id = 'schema-legacy'), 'legacy submission';
  assert (select tags is null and local_date is null and file_ref->>'objectKey' = 'synthetic-original'
    from item_versions where item_id = '20000000-0000-4000-8000-000000000001' and version = 1), 'legacy original';
end $$;

insert into submissions (id, event_id, sender_hash, received_at, source, original_text)
values ('10000000-0000-4000-8000-000000000002', 'schema-original', repeat('a', 64),
  '2026-01-01T17:00:00Z', 'stage0-grok', E'  合成原文\n第二行  '),
  ('10000000-0000-4000-8000-000000000003', 'schema-null', repeat('a', 64),
  '2026-01-01T17:00:00Z', 'stage0-grok', null);
insert into items (id, submission_id, position, kind)
values ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 0, 'diary');
insert into item_versions (item_id, version, diary_text, tags)
values ('20000000-0000-4000-8000-000000000002', 1, '合成日记', '["阳台", "晴天"]'),
  ('20000000-0000-4000-8000-000000000002', 2, '合成日记', null),
  ('20000000-0000-4000-8000-000000000002', 3, '合成日记', '[]');

do $$
declare
  invalid_tags jsonb;
begin
  foreach invalid_tags in array array[
    'null'::jsonb, '"阳台"', '{"tag": "阳台"}', '["阳台", null]', '["阳台", 2]', '[["阳台"]]'
  ] loop
    begin
      update item_versions set tags = invalid_tags
        where item_id = '20000000-0000-4000-8000-000000000002' and version = 1;
      raise exception 'accepted invalid tags: %', invalid_tags;
    exception when check_violation then
      null;
    end;
  end loop;
end $$;

reset session authorization;
set local session authorization test_worker;
do $$
begin
  assert (select original_text = E'  合成原文\n第二行  ' from submissions where event_id = 'schema-original'), 'original text';
  assert (select original_text is null from submissions where event_id = 'schema-null'), 'explicit null original text';
  assert (select diary_text = '合成日记' and tags = '["阳台", "晴天"]'::jsonb
    from item_versions where item_id = '20000000-0000-4000-8000-000000000002' and version = 1), 'ordered tags and diary';
  assert (select tags is null from item_versions
    where item_id = '20000000-0000-4000-8000-000000000002' and version = 2), 'explicit null tags';
  assert (select tags = '[]'::jsonb from item_versions
    where item_id = '20000000-0000-4000-8000-000000000002' and version = 3), 'empty tags';
  begin
    update submissions set original_text = 'unauthorized' where event_id = 'schema-original';
    raise exception 'worker updated submission';
  exception when insufficient_privilege then
    null;
  end;
end $$;

reset session authorization;
set local session authorization anon;
do $$
begin
  begin
    perform original_text from memorial_test.submissions;
    raise exception 'anon read original text';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform tags from memorial_test.item_versions;
    raise exception 'anon read tags';
  exception when insufficient_privilege then
    null;
  end;
end $$;

reset session authorization;
rollback;
