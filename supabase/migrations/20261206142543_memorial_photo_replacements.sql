create table review_photo_replacements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null,
  version_id uuid not null,
  state text not null default 'staged' check (state in ('staged','pending','approved','superseded')),
  approved_at timestamptz,
  check ((state = 'approved') = (approved_at is not null)),
  foreign key (item_id,version_id) references item_versions (item_id,id)
);
create unique index review_photo_one_pending on review_photo_replacements (item_id,version_id)
  where state = 'pending';
create index review_photo_live on review_photo_replacements (item_id,version_id,approved_at desc,id desc)
  where state = 'approved';

alter table review_photo_replacements enable row level security;
grant select, insert (item_id,version_id), update (state,approved_at)
  on review_photo_replacements to :"web_role";
create policy review_photo_read on review_photo_replacements for select to :"web_role"
  using (exists (select 1 from items where id=item_id and kind='photo' and withdrawn_at is null and exclusion='none'));
create policy review_photo_stage on review_photo_replacements for insert to :"web_role"
  with check (state='staged' and exists (select 1 from items where id=item_id and kind='photo' and withdrawn_at is null and exclusion='none'));
create policy review_photo_change on review_photo_replacements for update to :"web_role"
  using (state in ('staged','pending') and exists (select 1 from items where id=item_id and kind='photo' and withdrawn_at is null and exclusion='none'))
  with check (state in ('pending','superseded','approved') and exists (select 1 from items where id=item_id and kind='photo' and withdrawn_at is null and exclusion='none'));
