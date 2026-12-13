-- Where fields filled automatically from a diary came from. One row per item version.
create table item_version_extractions (
  version_id uuid primary key references item_versions(id),
  extractor_version integer not null check (extractor_version > 0),
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  created_at timestamptz not null default now()
);

alter table item_version_extractions enable row level security;

-- The worker records what it extracted. The maintenance page may read it.
grant select, insert on item_version_extractions to :"worker_role";
grant select on item_version_extractions to :"web_role";

-- The worker fills a title only through the existing automatic-approval policies on item_version_display.
grant insert (title), update (title) on item_version_display to :"worker_role";

create policy item_version_extractions_worker_read on item_version_extractions for select to :"worker_role"
  using (exists (select 1 from item_versions where id=version_id));

create policy item_version_extractions_worker_insert on item_version_extractions for insert to :"worker_role"
  with check (exists (
    select 1 from item_versions where id=version_id and exists (
      select 1 from items where id=item_id and withdrawn_at is null
        and exists (
          select 1 from submissions where id=submission_id and source='stage0-grok'
            and sender_hash=(select value->>'sender' from site_settings where key='review.auto-approval'
              and value->>'confirmedAt' is not null)
        )
    )
  ));

create policy item_version_extractions_web_read on item_version_extractions for select to :"web_role"
  using (exists (select 1 from item_versions where id=version_id));
