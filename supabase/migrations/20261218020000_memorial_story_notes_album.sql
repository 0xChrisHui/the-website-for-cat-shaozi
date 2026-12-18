-- Words can also be left on a photo's own page in the album. `a:` pages are kept apart from the Story's `s:` and `c:`.
alter table story_notes drop constraint story_notes_page_check;
alter table story_notes add constraint story_notes_page_check check (
  page ~ '^[sca]:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
);
