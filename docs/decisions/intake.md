# Intake acceptance boundary

The integration rehearsal verifies branch protection and the isolated intake runtime before feature development.

## F2 Preview recovery · 2026-11-25

Baseline `8d02e08080b09f4a8cfe82b2e20f713e340da137`, branch `fix/intake-4`.

- The fixed `/api/intake/prepare` and `/api/intake/submit` callbacks delegate to the same test gate and transaction as the E3 debug callbacks. Existing Preview origin and sender configuration determine availability. Dot can continue the existing manual E3 flow.
- The authenticated queue lists a completed submission as 「待审核」 when it has a first-version original that matches the latest real intake job by position, reference metadata and durable-key convention, with no later version, approval, withdrawal or exclusion. Pending and failed jobs retain their existing status. The page shows a photo count, aggregate byte size and Beijing receipt date without exposing private file references, source evidence or identity.
- With a signed sample login, open `/maintain/intake` directly. The shared navigation link is controlled by the delivery flag. The sample exercises one synthetic draft represented by the current URL, replay, per-item and common date hints, an ambiguous hint and explicit date correction. It has no attachment bytes and makes no real intake or database calls. Date corrections survive refresh of the corrected sample URL.

### Needs foundation changes

The authorized intake adapter and worker exchange photo positions and attachment references. The adapter rejects per-photo date hints, diaries and exclusion quotes, and the worker stores first-version file references. The shared boundary needs a durable, versioned draft write/read contract for submission evidence, item date hints and resolutions, diary text, exclusion candidates, per-item failure and original linkage. It also needs transactional supplement and content deduplication rules, including persistent exclusion inheritance and rechecking pending authorization after allowlist removal. The test sample session needs an isolated durable draft contract to model persisted writes, replay across independent navigation, and private attachments. Protected shared paths are required for these changes.

Still open for full acceptance are signed grant reuse and concurrent limit enforcement, repeat-content and supplement cases, item-level repair after a bad original, HEIC-to-JPEG derivation and authorized private media, ambiguous exclusion with public suppression, allowlist removal, and cleanup and retention rules. The test sender and original files remain under the existing manual procedure. The deployed fixed callbacks and the current Dot rows require manual confirmation on the tested Preview SHA. The intake delivery flag stays false.

### Local evidence

Frozen install, `pnpm verify` (71 tests), and the focused Vitest suite (32 tests) passed. A disposable PostgreSQL probe exercised the actual queue SQL with a completed large HEIC reference, a failed job, and approved, withdrawn, excluded, revised, mismatched, missing and sample rows. Browser feature checks passed on desktop and mobile, including refresh and login enforcement for the sample draft URL. The unchanged locked intake spec passed on desktop and mobile with the flag enabled only in a disposable local copy. In the branch configuration the locked spec discovers zero tests.

## F3 Diary-only intake queue and mixed end-to-end · 2026-11-25

Branch `fix/intake-6`, integration ancestor `1f9e71de9c70767e716e75960444d4c47a570ad4`, draft PR #39.

- **Decision:** Extend the existing queue SQL's `reviewable_count` with one diary branch (first-version `diary_text` is non-blank, no `file_ref`) beside the existing verified-original photo branch. Both branches share the same exclusions: not withdrawn, not excluded, no approval and no later version. A diary-only submission therefore shows as 「待审核」 with a photo count of 0, a mixed one keeps its verified originals, and photo-only behavior is unchanged. A diary item cannot revive a withdrawn, approved or ineligible submission. Fixed-callback, same-event replay and pre-approval public-timeline checks run as test-only evidence against a disposable local PostgreSQL carrying the current migrations and synthetic fixtures.
- **Reason:** `plan.md` and `questionnaire.md` (Q05, Q08) state that photo-only, diary-only and mixed submissions are all valid private drafts. They also state that nothing is public before approval. One SQL path with the same approved and version rules avoids a second eligibility definition. A disposable database needs no schema change, shared test schema, protected path or real data.
- **Alternative:** Run the same checks against the shared Preview or test schema. This was not chosen: it needs the maintainer's Preview rows, and synthetic rows would be mixed into shared state. A separate diary-only SQL query was also rejected because it would let the two eligibility rules drift apart.
- **Reversal:** Remove the diary `or` branch from `reviewable_count` in `src/features/intake/maintainer-queue.ts` and the matching cases in `src/app/maintain/intake/page.test.ts`. The queue then returns to the F2 photo-only rule. No migration, data or flag has to be undone, and the intake delivery flag stays false.

### Local evidence

The PostgreSQL probe passed on `83641c169908bd2f1d3e02d39b5b87caf051b9a2`. It applied all checked-in migrations to a disposable PostgreSQL 16 instance and executed the fixed `/api/intake/prepare` and `/api/intake/submit` handlers, original persistence, the maintainer list and detail readers, and the public timeline reader. SQL ran against PostgreSQL with the test web and worker roles. Auth and staging used synthetic adapters, with generated PNG bytes for original verification.

| Synthetic case | Observed result |
| --- | --- |
| Diary only | One 「待审核」 row with `photo_count=0` and no original byte total. The authenticated detail rendered the diary. |
| Mixed | One 「待审核」 row with `photo_count=1` and the original byte total. The authenticated detail rendered the diary and original byte count. The persisted PNG matched the fixture byte for byte. |
| Photo only | One 「待审核」 row with `photo_count=1` and the original byte total. The detail showed the photo and the persisted PNG matched the fixture byte for byte. |
| Withdrawn, approved-only, revised, explicitly excluded, blank diary, foreign source, corrupt original | Each was absent from the queue. The corrupt original failed verification. |
| Same-event replay | The first callback returned HTTP 202. Replay returned HTTP 200 with the original submission and job IDs. Each event still had one submission row and one intake job. |
| Publication and isolation | The public timeline returned zero rows with synthetic public-use rights but no published approval. Signed-out detail redirected to login and the foreign-source detail returned 404. Intake detail omitted staging keys, sender and source proof. |

The details display the first saved version for maintainer inspection. A later version makes the first version ineligible for the queue. The PostgreSQL probe runs separately from default Vitest because it requires a local server, migration bootstrap and test roles.

### CI evidence

PR #39 checks passed for the tested SHA `83641c169908bd2f1d3e02d39b5b87caf051b9a2`. [Verify](https://github.com/0xChrisHui/the-website-for-cat-shaozi/actions/runs/45535489293), [trusted guard](https://github.com/0xChrisHui/the-website-for-cat-shaozi/actions/runs/45535486685), [Preview E2E](https://github.com/0xChrisHui/the-website-for-cat-shaozi/actions/runs/45535519602). Refresh check and review evidence after the head changes.

### Open items for the maintainer

- The deployed fixed callbacks and the real Dot rows on the Preview SHA still need the manual F2/F3 confirmation described in `plan.md`.

## F2 mail restriction handoff

On the existing submit request, keep each photo's `position` in the original photo order. For a clearly identified attachment, send the shortest verbatim restriction clause in that item's existing `exclusionQuote`. For a submission-wide restriction, a numbered reference, or an unclear attachment target, send the shortest verbatim clause in the optional top-level `restrictionQuotes` array. Send separate entries for independent clauses. The array accepts up to 20 entries of up to 512 characters each. Never infer an attachment position from unclear wording or send the whole mail body.

For example, `["第 2 张不要上链"]` refers to the second photo in ascending `position` order, counting only photos. This keeps the photo eligible for site display and the private ZIP while excluding archive and NFT. `["Do not publish", "Do not include these in the ZIP"]` sets the separate site and ZIP restrictions for the submission. Unclear clauses stay pending for the affected scope. The site stores extracted flags from top-level quotes. Existing clients can omit the new array. This contract is ready for a later Dot integration.

## Round two · Original text and undated intake

The additive intake migration gives old submissions and item versions nullable `original_text` and `tags` columns through the existing table grants and RLS. The PostgreSQL fixture at `e2e/features/intake/round-two-schema.sql` exercises pre-migration rows, explicit NULL, multiple tags, receipt timestamps, original references and restricted roles in a disposable schema.

The maintainer proposal adds optional, nullable `originalText` to the shared submit contract. The proposed field preserves whitespace and line breaks and uses the existing 64,000 UTF-16 code-unit diary limit and 256 KiB JSON body limit. PostgreSQL text rejects NUL, so the contract rejects that input with HTTP 400. The sender can omit the field or send `null` for a photo-only event. Derived diary text continues to use each diary item's `diaryText`.

The proposed intake executor writes original text alongside `receivedAt` in the transaction that consumes upload grants and queues the original references. A source-scoped replay returns the first submission and job IDs and keeps the first stored text. The existing worker binds verified file references and leaves an undated photo's content date NULL. If a staged file fails verification, the job retains its failure state, reason and staged reference for recovery. The legacy sample and intake queue still use their receipt-time display.

The protected contract and executor proposal and the separate trusted schema-generator proposal are available in the Cezar artifacts. The current generator rejects the PostgreSQL `ARRAY` type when it sees `tags`. A maintainer needs to approve support for `pg_catalog._text` before trusted rehearsal can emit and verify the generated database types. Apply the schema before enabling the executor, then update the real test sender through its existing procedure to send the optional text field with the derived diary items. Verify against one reviewed test deployment SHA.

### Round two decision record · 2026-12-06

- **Decision:** Prove the additive `original_text` and `tags text[]` migration, undated photos, replay and bad-original recovery only against a disposable local PostgreSQL schema with synthetic rows and the existing `test_web`, `test_worker` and `test_migrator` roles, plus mocked route tests. Nothing is applied to a shared Preview or production database, and the intake delivery flag stays false.
- **Reason:** `plan.md` allows ordinary reversible choices to be recorded here and requires test-only synthetic material, and `questionnaire.md` keeps nothing public before approval. Under `.ai/prompts/must-human.md`, a shared database change, a missing shared contract and a change to trusted checks are the maintainer's call. A disposable schema needs no real data, account, key or protected path, so the evidence can be produced without any of them.
- **Alternative:** Apply the migration to the shared test schema, or edit `src/lib/contracts/intake.ts`, `src/features/foundation/intake.ts` and the trusted type generator in this branch. Not chosen: each needs maintainer approval, and the last would alter trusted controls.
- **Reversal:** Delete `e2e/features/intake/round-two-schema.sql`, the added cases in `src/app/api/intake/routes.test.ts` and this section. Remove `supabase/migrations/20261206110000_intake_original_text_and_tags.sql` as well if it has not been applied anywhere. If it has been applied, the nullable columns can stay unused, because removing them is a destructive migration and needs the maintainer.

### Needs the maintainer (`must_human`)

The branch is in `needs-human`. The Cezar run `914f584f-c0e9-4816-b156-d597a9880632` recorded that mode at event 493 after the decision step. Cezar autosaved the module work at `8baef1c66dc5c77722f28f810f420190269c3025` on integration baseline `fe0190bb7d36a0902f8712854750df16d917c5a7`. The autosave contains the migration, SQL fixture, route tests and decision notes. The approved card at `dc57a667945609493ea3574580e8b3ffed3fa231` assigns the shared submit contract and executor to the protected-path process.

The checked-in `.github/scripts/schema-types.mjs` looks up scalar types. PostgreSQL reports `tags text[]` as `ARRAY`, with UDT `pg_catalog._text`, so schema type generation stopped with `Add the column type to the trusted type generator` (event 431). The additive SQL itself passed on disposable PostgreSQL 16, including old rows, explicit NULL, multiple tags, receipt time, original references and restricted roles (event 358). The frozen install, 193 verification tests and four desktop and mobile intake checks passed locally (events 63, 301 and 404). In an isolated copy, the generator proposal emitted both nullable columns and the executor proposal passed nine PostgreSQL route tests covering legacy senders, undated originals, corrupt attachment recovery, transaction rollback and replay (events 397 and 431). The PR, trusted schema rehearsal and deployed sender still need evidence for their exact SHAs.

#### Decisions and recommendation

1. Approve independent review of `intake-schema-generator-proposal.patch` from Cezar Assets. Scope the change to `pg_catalog._text` and keep the error for unsupported types. Use the existing trusted workflow for the test migration and regenerate the protected database types from its artifact. Review `intake-rehearsed-database.types.ts` as local comparison evidence.
2. Approve a separate protected change from `intake-foundation-proposal.patch` for `src/lib/contracts/intake.ts` and `src/features/foundation/intake.ts`. Preserve the optional nullable field, existing size limits, upload authorization and source-plus-event deduplication. Coordinate the optional field with the existing real test sender.
3. Authorize the additive migration on the shared test schema through the trusted workflow after generator approval. Verify the migration before deploying the executor, then update the test sender and rerun the intake acceptance on the reviewed test deployment. Tie independent review, required checks and Preview to the applicable full PR head and record the trusted schema result and sender acceptance against the deployed integration SHA. Refresh evidence on each new head.

#### If approval is declined or deferred

Keep the intake branch as a draft and retain the local patches and synthetic evidence. If generator support or shared test migration is declined, leave the migration and dependent executor out of integration. If the contract or sender change is declined, keep the current sender and intake behavior and mark original-text acceptance pending. Continue the separate memorial task on the current integration schema for work that passes its own checks with existing fields and synthetic fixtures. Defer cases that require the new columns and leave combined F2 acceptance open until the approved intake changes are verified together on a test deployment.
