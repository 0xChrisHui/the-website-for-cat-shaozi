-- One row per public photo version: where its Story interaction stands, and the result.
-- The Story shows the original photo until its row is published.
create table story_motion (
  version_id uuid primary key references item_versions(id),
  item_id uuid not null references items(id),
  stage text not null default 'queued' check (stage in
    ('queued','planning','rehearsing','reviewing','published','superseded')),
  outcome text check (outcome in ('motion','static')),
  outcome_reason text check (outcome_reason ~ '^[a-z_]{1,40}$'),
  candidate smallint not null default 0 check (candidate between 0 and 5),
  evidence_rounds smallint not null default 0 check (evidence_rounds between 0 and 5),
  attempts smallint not null default 0 check (attempts between 0 and 20),
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  plan jsonb check (plan is null or jsonb_typeof(plan) = 'object'),
  history jsonb not null default '[]'::jsonb check (jsonb_typeof(history) = 'array'),
  config jsonb check (config is null or jsonb_typeof(config) = 'object'),
  evidence jsonb check (evidence is null or jsonb_typeof(evidence) in ('object','array')),
  prompt_version text not null check (prompt_version ~ '^[0-9a-f]{16,64}$'),
  error_code text check (error_code is null or error_code ~ '^[a-z_]{1,40}$'),
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((stage = 'published') = (outcome is not null and published_at is not null)),
  check (outcome is distinct from 'motion' or config is not null)
);
create index story_motion_due on story_motion (next_attempt_at);

alter table story_motion enable row level security;

-- The site reads only what it needs to show a finished effect. The plan holds the model description of the photo
-- and stays with the worker.
grant select (version_id, item_id, stage, outcome, config, published_at) on story_motion to :"web_role";
grant select, insert on story_motion to :"worker_role";
grant update (stage, outcome, outcome_reason, candidate, evidence_rounds, attempts, next_attempt_at, lease_until,
  plan, history, config, evidence, prompt_version, error_code, published_at, updated_at) on story_motion to :"worker_role";

create policy story_motion_web_read on story_motion for select to :"web_role"
  using (stage = 'published' and exists (
    select 1 from items where id=item_id and kind='photo' and withdrawn_at is null and exclusion='none'
  ));

create policy story_motion_worker on story_motion to :"worker_role"
  using (exists (
    select 1 from items where id=item_id and kind='photo' and withdrawn_at is null and exclusion='none'
      and exists (select 1 from submissions where id=submission_id and source='stage0-grok')
  ))
  with check (exists (
    select 1 from items where id=item_id and kind='photo' and withdrawn_at is null and exclusion='none'
      and exists (select 1 from submissions where id=submission_id and source='stage0-grok')
  ));
