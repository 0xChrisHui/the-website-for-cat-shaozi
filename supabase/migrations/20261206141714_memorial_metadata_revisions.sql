create table review_metadata_revisions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null,
  version_id uuid not null,
  previous_metadata jsonb not null,
  metadata jsonb not null,
  approved_at timestamptz,
  foreign key (item_id,version_id) references approvals (item_id,version_id)
);

create unique index review_metadata_pending on review_metadata_revisions (item_id,version_id)
  where approved_at is null;
create index review_metadata_latest on review_metadata_revisions (item_id,version_id,approved_at desc nulls first,id desc);

alter table review_metadata_revisions enable row level security;
grant select, insert (item_id,version_id,previous_metadata,metadata), update (id,metadata,approved_at)
  on review_metadata_revisions to :"web_role";
create policy review_metadata_read on review_metadata_revisions for select to :"web_role"
  using (exists (select 1 from items where id=item_id and withdrawn_at is null));
create policy review_metadata_insert on review_metadata_revisions for insert to :"web_role"
  with check (approved_at is null and exists (select 1 from items where id=item_id and withdrawn_at is null));
create policy review_metadata_update on review_metadata_revisions for update to :"web_role"
  using (approved_at is null and exists (select 1 from items where id=item_id and withdrawn_at is null))
  with check (exists (select 1 from items where id=item_id and withdrawn_at is null));
