grant insert (title), update (title) on item_version_display to :"worker_role";

create table shaozi_story_photos (
  version_id uuid primary key references item_versions(id),
  attempts integer not null default 0 check (attempts between 0 and 3),
  ready boolean not null default false,
  next_attempt_at timestamptz not null default now(),
  reason text,
  motion jsonb check (motion is null or jsonb_typeof(motion) = 'object')
);
alter table shaozi_story_photos enable row level security;
grant select on shaozi_story_photos to :"web_role";
grant select, insert, update (attempts, ready, next_attempt_at, reason, motion)
  on shaozi_story_photos to :"worker_role";

create policy shaozi_story_web_read on shaozi_story_photos for select to :"web_role"
  using (version_id in (
    select id from item_versions
    where item_id in (select id from items where kind='photo' and withdrawn_at is null and exclusion='none')
      and id in (select version_id from approvals where published and public_view)
  ));
create policy shaozi_story_worker on shaozi_story_photos to :"worker_role"
  using (version_id in (
    select id from item_versions
    where id in (select version_id from approvals where published and public_view)
      and item_id in (
        select id from items where kind='photo' and withdrawn_at is null and exclusion='none'
          and submission_id in (select id from submissions where source='stage0-grok')
      )
  ));
