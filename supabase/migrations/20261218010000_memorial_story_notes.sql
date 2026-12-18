-- Words visitors leave on a Story page, kept for good. A page is the lead photo of a chapter (or the cover photo),
-- so a note stays with its photo when the Story gains chapters. The owner hash is the SHA-256 of a random token
-- the visitor's browser keeps; it lets that browser delete its own words and is never sent back out.
create table story_notes (
  id text primary key check (id ~ '^[0-9a-f]{32}$'),
  page text not null check (page ~ '^[sc]:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  body text not null check (char_length(body) between 1 and 160),
  x real not null check (x between 0 and 1),
  y real not null check (y between 0 and 1),
  owner_hash text not null check (owner_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index story_notes_page on story_notes (page);
create index story_notes_owner on story_notes (owner_hash);

alter table story_notes enable row level security;

-- The site reads, adds and removes notes. The worker has no use for them.
grant select, insert, delete on story_notes to :"web_role";
create policy story_notes_web on story_notes to :"web_role" using (true) with check (true);
