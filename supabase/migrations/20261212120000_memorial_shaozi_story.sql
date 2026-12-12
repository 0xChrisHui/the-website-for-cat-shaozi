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
  using (exists (
    select 1 from item_versions v join items i on i.id=v.item_id
    join approvals a on a.item_id=i.id and a.version_id=v.id
    where v.id=shaozi_story_photos.version_id and i.withdrawn_at is null
      and i.exclusion='none' and a.published and a.public_view
  ));
create policy shaozi_story_worker on shaozi_story_photos to :"worker_role"
  using (exists (
    select 1 from item_versions v join items i on i.id=v.item_id
    join submissions s on s.id=i.submission_id
    join approvals a on a.item_id=i.id and a.version_id=v.id
    where v.id=shaozi_story_photos.version_id and s.source='stage0-grok'
      and i.kind='photo' and i.withdrawn_at is null and i.exclusion='none'
      and a.published and a.public_view
  ));
