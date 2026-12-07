grant select (version_id, state) on review_photo_replacements to :"worker_role";

create policy review_photo_worker_has_unreviewed on review_photo_replacements for select to :"worker_role"
  using (state in ('staged','pending') and exists (
    select 1 from items where id=item_id and withdrawn_at is null and exclusion='none'
      and exists (
        select 1 from submissions where id=submission_id and source='stage0-grok'
          and sender_hash=(select value->>'sender' from site_settings where key='review.auto-approval'
            and value->>'confirmedAt' is not null)
      )
  ));
