-- Keep content edits on the current draft without changing its original or derivative binding.
alter table item_versions add column review_revision integer not null default 0
  check (review_revision >= 0);
