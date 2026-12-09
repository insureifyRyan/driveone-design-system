---
name: service-drive-vsc-follow-up
description: Operations manual for the DriveOne Service Drive VSC follow up campaign, the co-branded email drip sent on a dealership's behalf to its own service drive customers after a visit. Use this whenever the user mentions the service drive follow up, the dealer VSC campaign, the post-service or post-RO emails, the Ferrario or Ferrario Ford campaign, enrolling service customers, the vsc_enrollment tables, the rating or quote API at getelevatewarranty.com, auto-quoting a monthly payment into an email, adding a new dealership or rooftop to the campaign, the No Warranty Bucket or any other audience bucket for this campaign, the Bob Johnson campaign, or the driveone-design-system repo. Also use it when asked to change campaign copy, the checkout card, the send cadence, eligibility rules, or the co-branded email design, even if the campaign is not named. This is the DEALER channel, sent as the dealership; for DTC use driveone-direct-retargeting, for pre-sale abandoned quotes use driveone-workflow, and for customers who already bought use driveone-sold-nurture.
---

# Service Drive VSC follow up

> **Start here if you are new.** `docs/HANDOFF.md` is the end-to-end engineering handoff
> written 12 Nov 2026 (system map, data model, the seven workflows, the three Ferrario
> campaigns, the rules that must not change, the prioritised improvement list, and the
> access a new owner needs). Read it before this file. This file is the operations log and
> manual: the STATUS section below is newest first, and everything after it is reference.

> **One repo, one engine, one brand file per rooftop.** This began as two projects: the
> Bob Johnson build and a Ferrario fork of it, each carrying its own copy of
> `n8n/build-workflows.mjs`, `email/build.mjs`, `n8n/verify.mjs` and this file. They were
> merged on 30 Sep 2026, before the fork had a chance to drift.
>
> That merge was the point. The fork's own bootstrap notes that the shared engine took
> thirteen commits in the thirty hours before it was cut, including a cadence bug that
> flattened a ten email sequence into a weekly drip, a `$json` reference that would have
> killed every inbound event, and a positional parameter bug that silently discarded rows.
> Every one of those would have needed applying twice, and every one was invisible at
> runtime rather than loud.
>
> The merge itself found a fourth of exactly that kind. `scripts/publish-templates.mjs`
> read `campaign.id` from the shared copy deck, where it is Bob Johnson's, while
> `n8n/build-workflows.mjs` read it from the dealer file. Ferrario's templates would have
> been inserted as `(ferrario-ford, bj_postro_vsc_2026)` and queried as
> `(ferrario-ford, ff_postro_vsc_2026)`, so every send would have found no template.
> Nothing errored at build or at publish, and the md5 checksum step would still have
> passed, because it compares html bytes and never looks at `campaign_id`. Both files now
> resolve it the same way and the publisher refuses a manifest that disagrees.
>
> **Adding a rooftop is a new file in `brand/dealers/`, never a copy of the repo.**
> See `docs/ADDING-A-DEALERSHIP.md`.


A co-branded follow up sent **as the dealership**, to its own service drive customers after
their visit, offering the
DriveOne VSC they do not yet have. Ten emails over 60 days, each carrying that customer's
real vehicle, real visit, and a real monthly price with a Buy now button.

**Audience today: the No Warranty Bucket** — customers with no coverage on file,
`customers.has_existing_warranty = false`. More buckets follow once this one has run. See
Buckets.

**Scope.** Dealer channel only. Not DriveOne Direct (DTC), not the abandoned-quote engine,
not sold-customer nurture. The dealership is the sender; DriveOne is the provider.

## STATUS: FERRARIO RESTARTED 9 Nov 2026

**9 Dec 2026, 13:50 UTC, DMS ONLY. Ryan's instruction: "I don't want anything to do
with camera data. I want simple DMS. The customer was here and we quoted."** Ferrario
markets only to customers confirmed by a dealership repair-order (DMS) export. Done that
morning, before the 14:07 UTC send:
- 1,026 active service drive enrolments whose quotes predate the 8 Dec DMS load were set
  to `status = 'held_not_dms'`. Most came from a 28 Jul to 6 Aug bulk load into Elevate
  whose source is unconfirmed: 8% had a 607/570 phone and 15% a Ford or Lincoln, against
  86% and 82% in the genuine 8 Dec repair-order file. None of the 1,123 pre-8-Dec quotes
  carries a service_advisor_id. Ask Stephen where that load came from before releasing any.
- The camera campaigns were held the same way: recall (`ferrario-ford-visited`, 30) and
  drive-by (`ferrario-ford-list`, 213, plus its 373 already `held_list_pause`). Their
  intakes, recall 01 `UC9l4GQBJXIRKkJI` and drive-by 01 `JDB3DiprdnKBN8Op`, were unpublished.
- Still sending: the 197 from the 8 Dec DMS file. The scheduler and pricing claim only
  `status = 'active'`, so a hold stops everything for that person with their step kept.
  Releasing is `update ... set status = 'active'`, and only on Ryan's word.
- The weekday Captured sweep (trigger `trig_017iz3aAxnQGoLCAdLSXtzt3`) was rewritten:
  camera reports are ledgered and left; DMS repair-order files are reported, not loaded.

**20 Nov 2026, 13:00 UTC, INCIDENT: THE SERVICE DRIVE INTAKE SWEPT UP THE CAMERA
BUCKETS.** Raising the service drive cohort cap to 5000 on 18 Nov let the hourly 01
(`AJYWBfCCu66B6x4n`) enrol 664 more people at 21:23 UTC: 19 genuine older visits (May
to July, dealt from 2 Dec) and 645 recall/drive-by people whose quotes the audience
engine had created in Elevate (same shape as a visit, `created_at` 11–13 Nov). The
service intake only ever excluded its own earlier enrolments, never siblings or
`vsc_audience`. On 19 Nov 02 sent 78 of them the service drive Email 1 ("you were in
with us on 12/13 November"), 13 of whom had already had the drive-by Email 1.
Contained 20 Nov 12:50 UTC: the 645 rows set to `status = 'held_cross_bucket'` (never
claimed by 02; left in place for attribution; delete or leave). Fixed in the
generator: every file now has `FAMILY`/`SIBLINGS`, and the service intake excludes
anyone enrolled under a sibling id and any VIN/email present in `vsc_audience` for the
root id. Deployed to the live service drive 01. Lesson for the handoff: a cap is not
an eligibility rule; the 1,098 cap had been hiding this hole since the buckets went
live. Also in Tim Morford's 19 Nov reply (thread "Fresh data please for Ferrario"):
Captured will send the service data "around today"; a Ferrario customer complained
she was marketed to while already holding a warranty, and Captured says the
warranty flag depends on the dealership recording it.


**18 Nov 2026, 21:10 UTC, SERVICE VISITS COME FROM CAPTURED WEEKLY.** Ryan: Captured
pulls the dealership's service visits and loads them into Elevate weekly, and has not
done so since the August import, so the service drive intake has enrolled nobody
since 11 Nov (1,098 of 1,098, cohort full). Two changes so the next load is acted on
without a human: 01 `AJYWBfCCu66B6x4n` cohort_limit raised 1098 → 5000 (dealer file
`supabase.initial_cohort` to match; pace still comes from 90 a day and the daily cap),
and the weekday "Captured inbox ingest (Ferrario)" task now also checks `quotes` for
new non-camera visits and confirms 01 enrolled them (recipe part two in
`references/captured-inbox-ingest.md`). Ryan is chasing Captured for the load.


**18 Nov 2026, 20:45 UTC, DRIVE-BY PAUSED.** First-week numbers (12–18 Nov): service
drive 322 people / 478 sends, 96% delivered, 6 unique clicks, 21 hard bounces, 2
complaints (0.3%); recall 32 people / 63 sends, 1 bounce; drive-by 240 people / 240
sends, 91% delivered, 0 clicks, 21 hard bounces (8.8%), 2 complaints (0.8%), 1
unsubscribe. No purchases yet (day 7 of 60). The drive-by domain
`ferrario.driveoneservice.com` is over Resend's 4% bounce / 0.08% complaint limits, so
on Ryan's go the drive-by list was paused: 01 `JDB3DiprdnKBN8Op` Campaign Config
cohort_limit set to 0 (quoting continues, enrolment stops), and the 373 enrolled rows
still at step 0 were parked at `status = 'held_list_pause'` so 02 never claims them.
The 216 people already emailed keep receiving their series. **To resume:** run the
queued addresses (373 held + the unquoted audience) through an email verification
service and exit the undeliverable ones; set `supabase.initial_cohort` back to a ramp
step (start 5 a day: sending.newEnrolmentsPerDay 5) and redeploy 01's cohort_limit;
release the held rows with `update vsc_enrollment set status='active' where
dealer_id='ferrario-ford-list' and status='held_list_pause'`. The service drive domain
is also over the complaint line at 0.3%; watch the Monday scorecard before raising
its pace.


**12 Nov 2026, 16:40 UTC, FIRST SENDS CHECKED, TWO BUGS FIXED.** First three
hourly slots sent 28 service drive, 28 recall, 31 drive-by; every send tracked, no
send errors, all 02 runs green, 92 delivered, 1 click, 4 permanent bounces (1 per
campaign plus one more drive-by). Two bugs surfaced in how those bounces were
handled, both fixed in the generator and deployed:
- **Tags did not decide the dealer.** Classify Event consulted `params.dealer`
  (stamped `ferrario-ford` by the Resend door) before the send's tags, so bucket
  bounces were suppressed under `ferrario-ford` with a `ferrario-ford:` key and the
  recall/drive-by enrolments were never exited. Tags now win (03
  `ZobQxDEJeJiUc0FJ` redeployed). Data repaired: 3 suppressions re-keyed under the
  right dealer ids, 3 bucket rows + 1 service drive row exited `bounced`, 7
  mis-keyed suppression rows removed.
- **Advance State resurrected an exit.** A bounce processed by 03 while 02 was
  still finishing (16:07:18 vs 16:07:20) was set back to `active`. Advance State
  now keeps any non-active status (all three 02s redeployed).
- **Bob Johnson's Resend webhook is still enabled** (`e74a03ea-…`, bounces and
  complaints, account-wide) and writes Ferrario bounces into `vsc_suppression` as
  `bob-johnson`. Disabling it from here was refused by the permission layer; Ryan
  to disable it in the Resend dashboard, or re-enable only when Bob Johnson
  relaunches with tagged sends. Its 4 wrong rows from today were deleted.
- `npm run build` currently stops at bob-johnson (verify: "scorecard has no
  recipient") before reaching the Ferrario files; build the Ferrario ids
  individually until that file gets a `scorecardTo` again.


**12 Nov 2026, 03:00 UTC, three fixes before the first sends.** (1) HEAVY DUTY IS NOT AN ERROR: nothing above the F-150 class is rated, by design (Ryan). `HEAVY_DUTY_SQL` in the generator excludes F-250+/Super Duty, RAM/Dodge 2500+, GM 2500/3500, E-350/E-450 and the big vans at intake for every dealer, the audience branch parks them at load (quote_attempts 3, error "heavy duty, not rated by design"), and the 29 already enrolled were exited with exit_reason ineligible_heavy_duty. Deployed to all three 01s. (2) THE OTHER PRICING FAILURES WERE THE BURST, not the vehicles: 05 fired 100 GETs at once and the quote endpoint sometimes answered 200 with links but no rating block; every one of those quotes rated fine one at a time. Get Quote now batches 2 per 1.1s (deployed to all three 05s) and the 28 affected rows were reset to re-price. The one genuine gap seen: a 2018 RAM 1500 whose quote carries no rating at all; raise with Stephen. (3) $0 DEDUCTIBLE IN EVERY EMAIL: the trust line under every Buy button now ends "$0 deductible at <shortName>" (build.mjs, all dealers) and each deck's Email 1 subhead ends on it; all 30 Ferrario templates republished. Dealer report for Ferrario: https://claude.ai/artifact/WCXBksKfHQsAa7cxuXqeeN (emailed to Ryan 03:05 UTC; includes a planning-range section, 1-2% warm / 0.5-1% cold).

**MILEAGE CAP, 12 Nov 2026 01:05 UTC.** The rating returns no options above 150,000 miles, and the 15,000-a-year estimate put every 2014 to 2016 vehicle over it: 23 of the first 35 bucket pricing failures were the estimate, not the vehicle. The estimate is now capped at 145,000 (same bracket as the ceiling; checkout re-prices on the real odometer): generator Match Decodes caps on creation (deployed to both 01s), and the existing data was capped in place (1,600 vsc_audience rows, 266 customer_vehicles rows we created, 26 bucket enrolments reset for re-pricing). The dozen failures that remain are real: Super Duty / F-550 / RAM 3500 (no rates for heavy duty) and a scattering of ordinary vehicles at round mileages (2018 Cruze at 100k, 2017 RAV4 at 60k) that look like rating-table gaps worth raising with Stephen; 05 retries them five times then leaves them unpriced and unsent.

**RECALL DECK SOFTENED, 3 Dec 2026.** Capture's case study confirmed the "recall" bucket's lot visits came from its Service Marketing emails, not Recall Director, so no recall work can be claimed. `email/copy/ferrario-visited.json` and the footer `relationshipLine` in `brand/dealers/ferrario-ford-visited.json` now say only that the vehicle has been to the store. All 10 templates were updated in `vsc_email_template` by targeted replace() guarded on the old md5, then verified md5-identical to the local build. The bucket keeps its internal name ("visited"/recall) and email 1's slug. Never reintroduce recall, repair or "on a lift" claims in this deck. Same day: the dealer-identified employee in this bucket was suppressed in all three campaigns (reason `dealer_employee`).

**ONE SCORECARD PER DEALERSHIP, 23 Nov 2026.** Ryan: combine the three Monday scorecards into one report and one email. When several campaign files share a partner, the generator builds the root rooftop's 07 as a family scorecard (Gather Numbers runs the per-campaign columns once per member from a VALUES list; Compose renders one column per audience plus a total, using `campaign.scorecardColumn` / `scorecardOrder` from each dealer file) and builds each sibling's 07 with its trigger disabled. Deployed to `gn51lnOLKTqSTnJo` (renamed "Ferrario Ford, all audiences"); recall `6VTNxuYb2zJhzY9f` and drive-by `hSnGMsvgFwEwEv3D` unpublished and trigger-disabled. A paused audience (initial_cohort 0) shows "new sends paused" in its column. Never republish the sibling 07s. The scorecard is DEALER-FACING: its box carries only dealer notes (paused audiences, service customers still to get a first email). Internal alerts (pricing errors, bounce and complaint rates, missing sends, webhook health) were removed from it on Ryan's instruction and must not be added back; they need an internal channel.

**BUCKETS LIVE, 11 Nov 2026 23:17 UTC.** Ryan: "publish both schedulers". Done: cohort_limit raised on both 01s (recall 141, drive-by 1893) and republished; 02 Schedulers published (recall `RzVjZKkRBlRwAJP8`, drive-by `UbvZup3o9jKdfouN`, hourly :07). Enrolment deals rows onto Tue-Fri 14-20 UTC slots, so first sends are Thu 12 Nov 14:00 UTC; the quoting pace (50 an hour per bucket) is the real throttle at first, and sending.newEnrolmentsPerDay (45 recall, 10 drive-by) after that. Pause a bucket: set its 01 cohort_limit to 0 and republish; stop sends: unpublish its 02. Watch the drive-by bucket's bounces and complaints on the fresh subdomain in the Monday scorecard before raising its pace.

**INBOX INGEST, 11 Nov 2026.** A scheduled task "Captured inbox ingest (Ferrario)" (`trig_017iz3aAxnQGoLCAdLSXtzt3`, weekdays 07:41 America/New_York, bound to the session that created it because fresh sessions cannot carry the Microsoft 365 and Supabase connectors from this tool; if that session is ever gone, recreate it from the claude.ai routines UI with both connectors attached) reads new reports from eric.nordlund@captureds.io / tim.morford@captureds.io, extracts VIN+email rows, dedupes against vsc_audience, vsc_enrollment and the partner's quotes, and loads survivors into `vsc_audience` (bucket from the sheet wording), where the bucket 01s quote them. Ledger table `vsc_inbox_ingest` (one row per message) stops double loads. Recipe: `references/captured-inbox-ingest.md`. The historical reports (the 2 Nov reconciliation workbook) were loaded by hand before this existed and are NOT in the ledger; if the task ever re-reads them the dedupe step makes that a no-op.

**AUTO-QUOTE FOR THE BUCKETS, LIVE 11 Nov 2026 22:30 UTC.** There is no import file: audience intake creates the quotes itself. This Supabase project is getelevatewarranty.com's own database, so 01 Intake in audience mode inserts `customers` → `customer_vehicles` → `quotes` (status vehicle_added, 48 months, partner_id set) after decoding each VIN through NHTSA vPIC (batch of 50, free, no key). Proven on one real row, then on a 50 row sweep: the app's customers webhook mints the Clerk user in seconds; `GET /api/partners/quotes/{id}` returns rating + guided_purchase_link, but ONLY once make and model are on the vehicle row (blank → links, no rating). `vsc_audience` gained quote_id / quoted_at / quote_attempts / quote_error. Grants added to `vsc_campaign` with Ryan's yes: insert on customers + customer_vehicles, insert+update on quotes (policies scoped to partner_id is not null), usage on customers_id_seq, customer_vehicles_id_seq and moto_contract_seq (the quotes insert trigger numbers contracts from it). PUBLISHED: recall 01 `UC9l4GQBJXIRKkJI`, drive-by 01 `JDB3DiprdnKBN8Op` (hourly :23); recall 05 `bMnYyzz1jenXbx5s`, drive-by 05 `Inb7aK3fnFjEwsry` (hourly :41, claim nothing until enrolment); recall 03 `va0yXs7py01zDqP4`, drive-by 03 `sG5m7QsBx2Wmt620` (internal event endpoints /webhook/vsc/events/<id>; their Resend endpoints are NOT wired, see below). Also created 11 Nov ~22:50 UTC: recall 02 `RzVjZKkRBlRwAJP8` and drive-by 02 `UbvZup3o9jKdfouN` (hourly :07, BOTH UNPUBLISHED, publishing one is the send switch); recall 06 `DDPUoVa4fKfMIWV3`, drive-by 06 `C8cxptc5ccF18tXr` (hourly :41, published); recall 07 `6VTNxuYb2zJhzY9f`, drive-by 07 `hSnGMsvgFwEwEv3D` (Mon 08:10 local, published; subject/header carry the bucket label and a "Quoting the list" section). All with timezone America/New_York and error workflow 04. The live ferrario-ford 03 `ZobQxDEJeJiUc0FJ` was redeployed 11 Nov ~22:45 UTC with the tag-aware Classify Event, so the ONE account-wide Resend webhook (still pointed at /vsc/resend/ferrario-ford) now exits and suppresses the right dealer_id for every Ferrario campaign; the bucket 03s only need to receive internal checkout events. Deploy note for the bucket 02s: their Send via Resend node carries the dealer_id/campaign_id tags from the generator; the live ferrario-ford 02 does not, which is fine because untagged events fall back to ferrario-ford. After the first run the recall bucket stood at 72 quoted (22 linked to pre-existing dealership quotes, 50 created), 111 to go (about 3 sweeps); the drive-by bucket's 1,893 take about 38 sweeps, roughly two days. Enrolment is still OFF in both (initial_cohort 0). Still to do before sending: confirm templates landed in vsc_email_template (10 per bucket), then on Ryan's go raise initial_cohort (redeploy Campaign Config cohort_limit on the bucket 01) and publish that bucket's 02. 08 needs no rebuild: its roster is per partner and Ferrario is already on it. Deploy note: workflow JSON cannot be imported through the MCP; convert with `node scripts/to-n8n-sdk.mjs n8n/workflows/<id>/NN-x.json`, swap `newCredential("DriveOne Postgres")` for `{ id: "lb0H0xZWFnSnRsBz", name: "Postgres account" }`, validate, create, then setWorkflowSettings (timezone, errorWorkflow) and tags (24 char max per tag).

**TWO NEW BUCKETS BUILT, 11 Nov 2026 (not live).** Ferrario's reconciliation workbook gave two more audiences, and each is now its own campaign file with its own copy deck, From and schedule:
- `brand/dealers/ferrario-ford-visited.json` → deck `email/copy/ferrario-visited.json`, campaign `ff_visited_vsc_2026`, dealer_id `ferrario-ford-visited`. Vehicle seen on the lot (plate cameras), no service ticket. Sends from the existing `service@ferrario.driveoneprogram.com`. Copy says "you have been in to see us", never the camera or its date. Cohort target 141.
- `brand/dealers/ferrario-ford-list.json` → deck `email/copy/ferrario-list.json`, campaign `ff_list_vsc_2026`, dealer_id `ferrario-ford-list`. Never been in. Sends as "Ferrario Ford with DriveOne Service" from `service@ferrario.driveoneservice.com` (new subdomain, pending Resend verification). Copy owns who is writing in Email 1, no visit references at all. Cohort target 1,893.
- Both: `intake.audienceBucket` drives 01 Intake off `vsc_audience` joined to quotes by VIN/email, refusing anyone enrolled under any Ferrario dealer id. Mileage card reads "Est. N miles · confirm at checkout" (`campaign.vehicleLine`), the CAN-SPAM line and mileage disclosure are per file (`relationshipLine`, `mileageLine`). `initial_cohort` is 0 (enrolment off) until Stephen's quotes exist in Elevate.
- Routing fix shipped with it: every send now carries Resend tags `dealer_id` and `campaign_id`, and 03 Classify Event reads them before falling back to its baked-in id, so the one account-wide Resend webhook can serve all three buckets. The live ferrario-ford 02 and 03 must be redeployed to pick this up (not yet done).
- `n8n/verify.mjs` roster check now treats a partner as covered when any of its files is live (three files share Ferrario's partner_id).
- TO GO LIVE: domain verified → Stephen's quotes imported → Ryan approves Email 1s → `node scripts/publish-templates.mjs <id>` → create the n8n workflow set for each id (new workflows, new RESEND_WEBHOOK_SECRET_<ID> not needed: 03 verifies with the shared secret var per dealer, check) → rebuild + redeploy 08 → raise `initial_cohort` → publish 02 last.

**THROUGHPUT RAISED 11 Nov 2026, 20:20 UTC: 20 -> 90 new people a day.** Three
things had to move, not one. `sending.newEnrolmentsPerDay` 90 (18 per slot) sets the
dealing rate, but the live cohort ceiling `supabase.initial_cohort` was 90 and already
full, and `supabase.intake_window_days` 90 had shrunk to 59 of the 1,260 quotes because
the dealership's quotes were imported on 28 Jul to 5 Aug. Now 1,098 and 200. 01 was
redeployed (Campaign Config values, 18-per-slot query, array-form queryReplacement) and
run once by hand: 1,008 enrolled in one sweep, 1,098 total, dealt at 90 a send day from
Thu 12 Nov to Tue 2 Dec plus the 81 restart rows on 12, 13, 17 and 18 Nov (those days
run about 115). Rows dealt onto Thanksgiving Thursday 26 Nov and Friday 27 Nov were
pushed a week by hand; `sending.days` has no holiday list, so do this for any dealer
whose dealing crosses a holiday. 05 prices 100 an hour, so the 1,012 unpriced rows take
about eleven hourly runs; the first sends are Thursday 14:00 UTC, well after. Watch the
daily cap: at 90 new a day the follow-ups push total sends past 200 inside two weeks and
the cap then defers, stretching the cadence; raise `sending.dailyCap` to about 300 if
bounces and complaints stay clean. The subdomain was at 4.8% bounce and one complaint
on 189 sends when this was turned up.

**LIVE 11 Nov 2026, 20:15 UTC.** Ryan: "Ready to send now go ahead." 02 Scheduler
published. The 81 are spread Thu 12, Fri 13, Tue 17, Wed 18 Nov at about 20 a day,
first slot Thu 12 Nov 14:00 UTC (9am ET), all at the new prices. A check-in is set
for 12 Nov 16:16 UTC to confirm the first sends landed.

**REPRICED 11 Nov 2026, 18:41 UTC: the API pricing is live and it worked.** Ryan said
the API repricing was live; a forced reprice (monthly_payment and priced_at nulled,
05 run by hand) brought 77 of 81 back at an average of $81.15 a month against
$127.27 in October, about 36% lower. The sampled F-150 went from $3,907 / $123.72 to
$2,510.58 / $79.50. Four vehicles came back "no financed quote_options (0 returned)"
and stay unpriced; 02 never claims them and 05 retries them hourly up to five
attempts. The first run (execution 9496) ABORTED at item 24 with "invalid input
syntax for type numeric: null": the live 05 still carried the comma-form
queryReplacement, so a failed rating's null monthly reached Postgres as the string
"null" and killed Store Price for the whole batch, 57 rows unstored. Fixed by
deploying the generator's array-form queryReplacement on Store Price and the claim
node (05 now matches 02), republished, rerun clean. Lesson: every pgNode in a live
workflow must be on the array form before anything with nullable parameters runs.
next_send_at for the 81 was re-spread over Thu 12, Fri 13, Tue 17 and Wed 18 Nov so
the backlog does not land as one spike. 02 stays unpublished until Ryan says go.

**HOLD LIFTED 10 Nov 2026, 13:35 UTC.** Ryan: "The pricing is in the api, nothing for
you to do." 02 was published ahead of the first 14:00 UTC slot. A forced reprice that
morning (monthly_payment and priced_at nulled, 05 run by hand) still returned the
October figures for all 81, so the emails carry whatever the quote endpoint serves.

**HOLD, 9 Nov evening (lifted): 02 was unpublished until the price question was settled.**
Ryan said Ferrario had repriced their VSCs about 25% lower. The re-quote did not
show it. 05 repriced all 81 rows at 17:25 UTC with zero errors and fresh links to
16 Nov, and every monthly figure came back identical to October (the average was
$127.27 before and after; a sampled F-150 read $3,907 / $123.72 a month / $195.35
down in its 20 Oct email and again on 9 Nov). A throwaway n8n probe (archived) then
called `POST /api/partners/rating` directly with the VIN, mileage and
`partner_slug: ferrario-ford` for two vehicles and got the same figures as the stored
quotes, so the partner rating API has not changed for this rooftop. The cut lives
somewhere this campaign does not read. What unblocks it: the new rates land in the
rating the partner API serves for ferrario-ford, then run 05 once by hand
(`execute_workflow` on UEaYKvcHnQCL2rEZ), check the monthly figures moved, and publish
02 (wcFRhWQ6LnJEVVhP). Or Ryan says go at the old prices, and publishing 02 is the
whole restart: everything else is already active and the 81 rows are due from Tue 10
Nov 14:00 UTC. Do not touch the templates for this; the price is a merge tag.

Two of the 81 carry Resend bounce events from October without having been exited.
03 only exits on a Permanent bounce, so these were transient; they are a thing to
watch on the first scorecard, not a bug.

The dealer asked to restart the programme and re-quote their customers with
the same structure as before. Ferrario had also repriced their VSCs about 25%
lower in the meantime, so the fresh quote is the cheaper one. Actioned the
same afternoon (a Monday, so the first send was Tuesday 10 Nov, 9am ET):

- The **81 enrolments exited as `program_cancelled` were reset** to
  `status = 'active'`, `exit_reason = null`, `current_step = 0`, with
  `send_attempts`, `pricing_attempts`, `send_error` and `pricing_error`
  zeroed and `priced_at = null`. Step 0 rather than resume: every October
  quote link had expired on 27-28 Oct so re-quoting was mandatory, and a
  fresh Email 1 is the honest way to introduce a new, lower number.
  `next_send_at` was spread across Tue 10 to Fri 13 Nov at the safe UTC
  hours (14, 15, 18, 19, 20), about 20 a day, 17 slots in all.
- The **7 bounced, 1 complained and 1 unsubscribed stay exited**. The reset
  selected on `exit_reason = 'program_cancelled'` only, excluded anyone in
  `vsc_suppression`, and excluded any quote with `payment_status = 'completed'`.
- **05 Pricing published first**, so the expired rows reprice before 02 can
  claim them (02 refuses a link expiring inside 30 minutes, so nothing could
  send with an October price). Then **02, 01, 06 and 07**. 03 had stayed
  active throughout.
- `campaign.live` set back to **true**; 08 rebuilt, the claim query redeployed
  by `setNodeParameter` on `Claim New Sales`, and published. Only the roster
  line changed.
- Intake (01) resumes enrolling the rest of the 1,098 cohort at 20 a day,
  exactly as before. Nothing in copy, cadence or templates was changed.
- The SMS layer (09, 10, 11) is still not deployed.

How to check it took: `select count(*) from vsc_enrollment where dealer_id =
'ferrario-ford' and status = 'active' and priced_at is not null and
quote_expires_at > now()` should climb to 81 within the first two runs of 05
(cron `41 * * * *`), and `vsc_send_log` should show rows from 14:00 UTC on
Tuesday 10 Nov.

### Previously: CANCELLED 23 Oct 2026

The dealer cancelled the programme and requested cancellation. Actioned the
same morning:

- Workflows **01, 02, 05, 06 and 07 unpublished** in n8n. 02 is the one that
  sends; it is `active: false` with no active version.
- **Every active enrolment exited** with `exit_reason = 'program_cancelled'`:
  81 rows, leaving 0 active and 0 held. The scheduler claims only
  `status = 'active'`, so nothing can send even if a workflow is re-activated
  by mistake. `next_send_at` is NOT NULL and was left as is.
- **03 Events left active on purpose.** A customer who received the last email
  (21 Oct) can still unsubscribe or bounce, and that must be honoured.
- `campaign.live` set to **false** in the dealer file; 08 rebuilt and
  redeployed with an empty roster, so Ferrario showroom sales no longer post.
  The enrolment clause remains, so a late sale from someone who received the
  emails is still announced with attribution.
- The SMS layer (09, 10, 11) was never deployed; nothing to stop there.

Final numbers, 7 to 22 Oct: 90 enrolled, 220 emails, 98.4% delivered on
tracked sends, 6 clicks, 7 bounces, 1 complaint, 1 unsubscribe, **0 sales**.

The "do not re-enable without a new agreement" rule from this period was
satisfied by the dealer's restart request of 9 Nov 2026, above.

## Where everything lives

| Thing | Value |
|---|---|
| Supabase, campaign state AND service drive source | `bbvkqwcapqsytrdrubci`, project **elevate-production** |
| Dealer | Ferrario Ford |
| Partner id | `bd2de835-a881-467c-b78b-c5963ff9fbd5` (Supabase `partners.id`) |
| Partner slug | `ferrario-ford` |
| MetricBridge dealer id | `f97b1597-e7ef-46e0-981a-ac83cdda34d7`, `elevate_service_drive` |
| Program contact | Geoff Crossley, Gcrossley@ferrario.com, 607-526-7748 |
| Campaign id | `ff_postro_vsc_2026` |
| n8n | same instance, workflows tagged `dealer:ferrario-ford` |
| Sending domain | `ferrario.driveoneprogram.com`, verified, DKIM/SPF/DMARC all aligned |

**There is one database, not two.** Campaign state and the service drive source live in the
same project, `bbvkqwcapqsytrdrubci` = **elevate-production**. An earlier version of this
file said a separate project was still to be created, which sent two sessions hunting for a
second Supabase that does not exist. Everything else in the Kovara org is a different
product or empty. If someone says the service data is "in a different Supabase", ask for the
URL and check the ref before searching: it has come back as this one both times.

`partners.id` in Supabase **is** `dealers.source_id` in MetricBridge. That is the join key
between the two systems, and it is confirmed for Ferrario.

**Ferrario is LIVE.** It launched on 7 October 2026: `$vars.DRY_RUN` was deleted and real
mail began going to real customers. Workflows 01, 02, 03, 05, 06 and 07 are published and
running. As of 8 October: 30 enrolled, all 30 priced and linked, 10 sends of Email 1 on the
7th, 0 errors, 0 suppressions, 0 exits, the remaining 20 spread on future send dates out to
13 October. The ramp climbs from here toward the 1,098 person bucket.

Two things about the launch moment, both learned the hard way and both still true for the
next rooftop:

- **Re-spread immediately before, not days before.** Every row whose send date passes while
  the scheduler is held becomes due-now, so the backlog grows and then arrives as one burst.
  Worse, a dry run *consumes* a re-spread: the claim pushes `next_send_at` two hours out
  whether or not anything was really sent. A spread laid down on Tuesday is gone by
  Wednesday lunchtime if DRY_RUN is still on and the window has opened.
- **A cohort of 30 is 30 emails in the first hour** unless they are spread, because they all
  come due the moment the window opens. The launch spread put ten a day across Wednesday,
  Thursday and Friday, one or two an hour. That is the shape the ramp asks for on a brand
  new subdomain; the daily cap does not produce it, because the cap is 200.

`docs/FERRARIO-LAUNCH.md` tracks what is still open.

### Blockers before a first send

- Brand colours in `brand/dealers/ferrario-ford.json` are a **guessed Ford blue**. Replace
  all seven from the real brand sheet.
- Street address is missing. CAN-SPAM requires a physical postal address in the footer.
- `intake.staffEmailDomains` is unconfirmed, so no staff filter is emitted at all. The
  dealership's own mail domain does not appear in the data; the vendor's does
  (`@captureds.io`), and that one is worth filtering on its own.
- The copy deck is shared. `email/copy/campaign.json` is one deck rendered per rooftop; there is no per dealer copy. If Ferrario's arguments should differ from Bob Johnson's, that is a real change to make and it needs somewhere to live, because today editing the deck edits both campaigns.

## Build and check

```bash
npm run build       # emails + n8n workflows, then verify. Fails the build on a bad cadence.
npm run check       # pre-send guard on the EMAILS, exits non-zero on a real problem
npm run verify      # pre-send guard on the WORKFLOWS, run alone when iterating
npm run n8n:sdk n8n/workflows/02-scheduler.json   # JSON -> n8n Workflow SDK code
node scripts/publish-templates.mjs bob-johnson 1 2  # emit template SQL, in slices
```

`npm run check` is not decoration. It fails on unknown merge tags, a missing unsubscribe
link, a template over Gmail's clip threshold, a missing price, and on register violations.

`npm run verify` (`n8n/verify.mjs`) asserts **behaviour, not shape**, and that distinction is
the point. Every bug in this project's history was findable by reading output and invisible
by reading config: the weekday spreading was measured against the metric it improved (peak
daily volume, 178 down to 103) and never against the thing it broke (the gap between two
emails to one person). So the cadence check runs the generated Prepare Send code once per
send, advancing a fake clock to each send time, and compares where emails actually land
against `campaign.json`. Every other check in the file is a bug that shipped: `$json` in a
run-once-for-all-items node, the `queryBatching` default that discards items, the
replacement count that shifted every positional parameter.

Both are wired into `npm run build`, so they gate rather than wait to be remembered. When
you add a check, prove it fails: revert the fix and watch it go red. A check that has only
ever agreed with the current state is not evidence of anything.

**Simulate at the right granularity.** Evaluating all ten steps at a single instant reports
every email on the same date, which reads as a catastrophic bug and is only the harness.
Advance the clock to each send.

**Build test fixtures by reading the row, never by typing it.** A hand-typed Kevin omitted
`contract_price`, so a preview went out with a hole in the card reading "18 payments ·
total", and the design feedback that came back was partly aimed at a defect that did not
exist in the real send. `select * from vsc_enrollment where id = ...` costs one query.

## Architecture, and why it is shaped this way

Seven n8n workflows, all generated from `email/copy/campaign.json` so the cadence in the
automation can never drift from the cadence in the creative.

```
01-intake     hourly  ->  one atomic insert-select enrolls eligible service customers
05-pricing    hourly  ->  calls the quote API, writes the price and the checkout link
02-scheduler  hourly  ->  gate, claim what is due, render, send, advance state
03-events     webhook ->  purchase / unsubscribe / bounce  ->  exit and suppress
04-error      any failure anywhere  ->  Slack alert   (BROKEN, see below)
06-review     hourly  ->  reports business-owned vehicles held for the surcharge
07-scorecard  Mon 08:10 local  ->  weekly performance digest to a human
```

The old `06-bounce` IMAP watcher is **retired**. Bounces arrive through the Resend webhook
into 03 instead; the generator still carries the retired block, clearly marked.

**04 cannot currently alert anyone.** `$vars.SLACK_ALERT_WEBHOOK` is 36 characters where a
Slack webhook URL is about 75 to 80, so it was truncated on paste. Every other workflow
names 04 as its error workflow, so a failure anywhere is caught and then posted nowhere.
Until that variable is replaced, **07 is the only thing that will tell a human the campaign
is unwell**, which is one of the reasons it sends in a quiet week.

**State lives in Postgres, not in n8n.** A 60 day drip built on Wait nodes dies on every
restart, upgrade or redeploy, silently losing everyone mid-flight, and you cannot query who
is on step 6 or change cadence for people already enrolled. The enrollment row is the truth
and n8n is disposable.

That choice buys: restart safety; no double sends (atomic claim with `for update skip
locked` plus a unique send-log constraint); late sends that do not compress the cadence
(next send is computed from enrollment date, not "now"); immediate exits (suppression is
re-checked inside the claim, not only at intake); and free quiet hours (outside the window
the prepare step emits nothing, the lease expires, the row is retried).

Details of every table and query: `references/data-contracts.md`.

## The rules that matter most

### Never compute a price locally

The local `vsc_rate_*` tables reproduce their own export exactly, and still do **not**
reproduce live quotes. Chevrolet's card rates top out at 2234 while a real Chevrolet quote
priced at 2442; deltas across samples were 343 and 210, so it is neither a flat fee nor a
fixed markup. Rating is keyed on **VIN**, so the API decodes engine, drivetrain and class
that the card never had.

A locally computed "best price" came out **10 to 20 percent under** what was actually
charged. Emailing someone $61 when checkout says $77 is a bait and a price claim. Always
ask the API.

### Never build a customer link locally

The quote API returns `guided_purchase_link`, `short_link` and `quote_link`. Buy now points
at `guided_purchase_link`, the actual buy flow. There is no `SHORT_LINK_BASE_URL` and intake
writes `quote_url` as null. A hand-built URL can disagree with what checkout serves, and a
Buy now that 404s is worse than no email.

### Nothing sends without a price and a destination

Enforced in four places, deliberately redundant because a wrong price in an inbox cannot be
recalled: a check constraint on `vsc_enrollment`; the pricing mapper records a reason rather
than inventing a number; the scheduler skips rows missing either; `npm run check` fails any
template that does not display the price.

An unpriced row is invisible, retried, and abandoned after 5 attempts so a permanently
unratable vehicle does not call the API forever.

### Let the API decide eligibility it owns

Do not impose a local mileage ceiling. Rating decides what it can price. An early 99,999
ceiling, copied from the local bracket table, was holding back 163 of 432 people for no
reason: the API uses a finer bracket scheme entirely (`15001-50000`).

### The checkout form pre-fills from `customers`, live

Buy now lands on the guided purchase form, which asks for name, email, phone and a full
postal address. It is pre-filled from the quote API's `customer` block, and that block is
**joined live from `customers` every time the link is opened**. `quotes` carries no name
and no address of its own, only `customer_id`, so there is no frozen snapshot: fix the
source row and every existing quote link renders the fix, including ones already emailed.

That cuts both ways, and the direction that bites is this one: **whatever junk is in
`customers` is what the customer sees in the form.** A record whose name was never captured
holds the literal strings `First` and `Last`, and those arrive pre-filled in the name
fields, which is worse than leaving them empty. An empty field invites typing; a field
reading `First` looks filled and gets submitted as somebody's legal name onto a contract.

**The missing names are not recoverable, and the search is closed.** Asked and
answered on 11 Oct 2026, after checking every route, because "surely it is in there
somewhere" is an expensive instinct. For Ferrario's 46 nameless enrolments of 90:

| Route | Result |
|---|---|
| VIN match against any other owner record | **0 of 46** (all 46 have a VIN) |
| Phone match against any other customer | **0 of 46** (all 46 have a phone) |
| A second `customers` row on the same email | **0 of 46** |
| MetricBridge MCP | a straight copy of `customers`, same values, same casing |
| `vsc_name_scrub_backup` | holds `First` / `Last`; nothing real was scrubbed |
| `quote_static_data` / `moto_file_import_data` / `lead_email_leads` | 2 rows / 0 rows / no overlap |

Besides the email, the only thing held on these people is a phone number. The name
exists solely in Ferrario's DMS, on the ticket written when the car came in. **Decision
by Ryan, 11 Oct: do not chase it; run with what we have.** The name guard already routes
these contacts to the subject line that greets nobody, so they receive correct email.

**The name arrives when they buy, and that already works.** Checkout pre-fills from
`customers`, and a blanked name is an empty **required** field, so the buyer types it.
All 280 completed purchases on the platform have a name on record. This is the payoff for
blanking the placeholders rather than leaving them: a field reading `First` looks filled
and gets submitted onto a contract.

> **The write-back goes to Supabase, never "through the MCP".** Every MetricBridge tool is
> a `get_`; there is no write. It is also *downstream* — it syncs **from** Supabase
> (`synced_at` moves hourly), so anything written there would be overwritten by the next
> sync. Supabase is the source of truth for customer identity. Fix it there and
> MetricBridge follows.
>
> And note what this does and does not buy: the name lands **after** the sale, so it never
> improves the email that earned it. It helps the contract, the Slack alert and post-sale
> nurture. It does not help the campaign.

`first_name` and `last_name` are **NOT NULL**, so the repair is the empty string, not null.
That is lucky rather than clever: `'' !~* '(…)'` is true so a blanked name still passes the
intake name filter, while `null !~* '(…)'` is **null**, which is not true, so nulling a name
would silently drop that person from eligibility with nothing erroring. Check the eligible
count before and after any name repair.

**The address cannot be pre-filled on this channel and that is not a bug to hunt.** For
Ferrario, 1 of 1,098 eligible customers has a complete address. Five independent sources
agree: `customers` (3 with a street), `quote_static_data` and `quote_static_table` (2 and 6
rows total, snapshots of completed purchases), reporting-hub, MetricBridge, and the live
quote API, which returns `address: {street:"", city:"", state:"", zip:""}`. Other partners
in the same `customers` table populate street at ~100%, so the schema and the pipeline both
work — the service drive channel specifically is not capturing it. The only fix is upstream
in what the DMS writes at quote creation. Do not keep re-deriving this.

**MetricBridge is not a second source.** Its `source_customer_id` **is** `customers.id`, so
it is a downstream sync of the same table, and it carries no street column at all. It can
never hold something the source lacks.

To inspect what a customer will actually see, call the quote API directly:
`GET https://www.getelevatewarranty.com/api/partners/quotes/<quote_id>` with the header
`x-captured-api-key: $vars.RATING_API_KEY`. Without that header it returns 401, which reads
like the endpoint is wrong. The sandbox this repo is usually edited in cannot reach that
host at all, so run it from a throwaway n8n workflow and archive it afterwards. Report
field **shapes** (empty / absent / length) rather than values, so the output is safe to
paste into a ticket.

## Buckets

### Candidate buckets from the reconciliation workbook (10 Nov 2026, not yet built)

Ryan supplied `Ferrario_Campaign_Reconciliation.xlsx`: two earlier dealership email
campaigns (Ford 10,256 and Jeep 9,956 recipients, sent Jun to Aug 2026, overlapping;
10,256 unique emails) reconciled against the dealership's licence plate cameras
(627/628/630/631 at location 304). 164 distinct emails had a linked VIN seen on camera
after their send date; 0 had a repair order. He wants two new quoting populations with
their own copy, "drove by" and "actually came in", deduped against the people we are
already quoting. Which workbook population is which was not settled; the file only
distinguishes camera-seen from not-seen.

Deduped against every Ferrario quote in Elevate on 10 Nov (match on lower-cased email
OR upper-cased VIN), the workbook splits into:

| Population | People | Note |
|---|---|---|
| Camera matched, new | 141 | has a VIN, no quote anywhere in Elevate |
| Camera matched, already quoting | 23 | 2 enrolled and active, 21 quoted awaiting intake |
| Not on camera, has a VIN, new | 1,893 | |
| Not on camera, already quoting | 545 | the existing cohort overlaps this list heavily |
| No VIN anywhere | 7,654 | cannot be rated: the rating API is keyed on VIN |

Hard constraint: nothing here can be emailed until each person has a `quotes` row for
the Ferrario partner. Intake (01) only ever reads `quotes`, and the original 1,260 were
created upstream in bulk on 28 Jul to 5 Aug 2026 with VIN, mileage and email. The
workbook carries VINs for 2,090 people and a mileage for none, and the rating endpoint
needs both. So the "new" rows need quotes created on the Elevate side, with a mileage
from the DMS, before this campaign can touch them. The deduped workbook was handed to
Ryan on 10 Nov; a copy of the logic is in the session scratchpad, not in this repo,
because it carries customer PII.

**The populations now live in `public.vsc_audience`** (created 11 Nov 2026, RLS on,
`vsc_campaign_rw` policy, grants to service_role and vsc_campaign). One row per
(dealer_id, bucket, email, vin): `bucket` is `visited` (165 rows, 164 emails) or `list`
(1,926 rows, 1,893 + 33 emails), with `customer_names`, `source_campaigns`,
`camera_visit_days` and `status_at_load` (NEW / QUOTED / ACTIVE / EXITED, as of the
load). The 7,654 no-VIN people were NOT loaded: nothing can rate them. When Elevate
creates the quotes, a bucket's intake is `vsc_audience join quotes on
lower(email) or upper(vin)` filtered to that bucket, then the ordinary eligibility
rules. Indexes exist on (dealer_id, lower(email)) and (dealer_id, upper(vin)).

**Sending domains, decided 11 Nov 2026.** Ryan's instinct was right and was checked:
the `visited` bucket sends as the dealership from `ferrario.driveoneprogram.com`
(what the live programme uses), and the `list` bucket must NOT touch that subdomain,
because a 9,000-person list the dealership mailed in June would take the live
programme's reputation down with it (the subdomain already runs 4.8% bounce and one
complaint on 189 sends). Of the DriveOne domains in Resend, `driveoneservice.com` is
the one: on Vercel DNS under the Kovara team, already verified as
`mail.driveoneservice.com`, 10 sends in 30 days, DriveOne Service brand. Not
driveonedirect.com (DTC money site), not driveonenow.com (carries the sold-customer
nurture, 448 sends a month), not driveoneprogram.com (keep the two lists apart).

Recommended shape: a dealer subdomain `ferrario.driveoneservice.com`, so Bob Johnson
gets its own later. Two things could not be done from this session because the
auto-mode permission classifier refused DNS, domain and shared-resource changes:
creating that Resend domain (plus its four Vercel records: `resend._domainkey.ferrario`
TXT, `send.ferrario` MX and TXT, `rsend.ferrario` CNAME), and even flipping click
tracking on for `mail.driveoneservice.com`. Either is a two minute job with the
permission. Also found: `driveoneservice.com` has NO `_dmarc` record and no root
MX or SPF, so a subdomain inherits no DMARC at all; add
`_dmarc.driveoneservice.com TXT "v=DMARC1; p=none; rua=mailto:dmarc@driveoneservice.com"`
(or the same rua the other roots use) before the first real send. Gmail and Yahoo
bulk-sender rules want it, and it costs nothing at p=none. The cold list ramps from
about 25 a day, not 200.

**DONE 11 Nov 2026, 20:15 UTC.** Ryan confirmed by name that `bobjohnsonauto.com`
(failed, never verified) could go; it was removed from Resend, which freed the slot,
and `ferrario.driveoneservice.com` was created (Resend id
0bf3a300-d0c5-4c45-9acf-db25ee4cda35, click tracking on, open tracking off) with
its four records on Vercel DNS: `resend._domainkey.ferrario` TXT, `send.ferrario`
MX 10 and TXT, `rsend.ferrario` CNAME. Verification was triggered the same minute;
confirm it reads `verified` before wiring a dealer file to it, and add
`links.ferrario` CNAME `links2.resend-dns.com` if a branded tracking host is wanted
like the Ferrario Ford subdomain has. `bobjohnson.driveoneprogram.com` (also failed)
was left in place: it is the intended Bob Johnson subdomain and needs its DNS
records, not deletion. Earlier notes follow.

**Progress 11 Nov 2026, after Ryan said yes to the subdomain.** DMARC is now in place:
`_dmarc.driveoneservice.com TXT "v=DMARC1; p=none; rua=mailto:dmarc@driveoneprogram.com; pct=100; adkim=r; aspf=r"`
plus the cross-domain authorisation `driveoneservice.com._report._dmarc.driveoneprogram.com TXT "v=DMARC1"`,
both on Vercel DNS under the Kovara team. The Resend domain itself is NOT created:
Resend refused with "domain limit of your plan" (ten domains in the account). Two
of the ten are dead, `bobjohnsonauto.com` and `bobjohnson.driveoneprogram.com`, both
`failed` and never verified; removing one frees the slot, but the Resend tool insists
on the owner confirming a removal by name, so it waits on Ryan. The alternative is a
plan upgrade. Once a slot exists: create `ferrario.driveoneservice.com` with click
tracking on and open tracking off, add its four records on Vercel (`resend._domainkey.ferrario`
TXT, `send.ferrario` MX 10 and TXT, `rsend.ferrario` CNAME, all values from Resend),
optionally `links.ferrario` CNAME `links2.resend-dns.com` for a branded tracking
host like the Ferrario subdomain has, then verify.

**Mileage for the new populations, decided 11 Nov 2026 (Stephen).** The dealership
list has no odometer, so estimate 15,000 miles per year of vehicle age, age from the
VIN model year, and have the customer confirm the real mileage to bind. Implemented
on `vsc_audience` as `model_year`, `est_mileage` (floor 7,500) and `mileage_basis`;
the VIN year code is position 10, disambiguated by position 7 (a letter there means
the 2010+ cycle). The quote import request for Elevate,
`Ferrario_quote_import_for_Elevate.xlsx`, was handed to Ryan the same day: 142
visited rows, 1,893 list rows, 56 already quoted. Expect a large share to be
unratable at that estimate: 1,422 of the 1,926 list vehicles and 122 of the 165
visited ones estimate above 150,000 miles, because the list skews old (886 are
2010 to 2015, 536 are 2009 or older). The campaign only mails rows that come back
with a price, so this costs reach rather than correctness; a lower annual figure
would rate more cars but would also mis-state more of them.


The audience is cut into buckets, launched one at a time. Each bucket is a distinct
population with its own reason to hear from the dealer, so each gets its own eligibility
predicate and eventually its own copy. Do not blur two buckets into one send.

### Bucket 1, the No Warranty Bucket — live

**Definition: `customers.has_existing_warranty = false`.** Service drive customers with no
coverage on file. They are the whole premise of the ten email sequence in this repo: the
copy says "your profile shows no vehicle service contract", and that sentence has to be
true of every person receiving it.

This is the only bucket currently wired. Everything else in this file — the cadence, the
copy deck, the checkout card — was written for it.

Write the predicate as `= false`, never `coalesce(has_existing_warranty, false)`. A null is
unknown, not "no coverage", and an unknown is not worth a complaint. For Bob Johnson the
column reads 436 false, 38 true, no nulls.

**Do not use `payment_status` as a stand-in for this.** Every service drive quote is
pending, so that predicate excludes nobody; it means "has not bought from us", which is a
different question. Leaning on it as a proxy left 37 covered customers in a 432 person
audience, 29 of them inside the freshest 150 — nearly one in five of the first send would
have pitched a VSC to someone who already owned one.

### What the service drive sends that is not a customer

The feed is a record of repair orders, not a mailing list, and a meaningful slice of it is
the store's own business. Eyeball every new rooftop's first cohort by hand; the shapes
below are the ones that have actually turned up.

**Organisations arrive with a placeholder in the other name field.** The DMS has two name
columns and a business has one name, so it goes in whichever column and the other gets a
literal `First` or `Last`. Both halves occur, and a scan of one column alone finds half
the problem:

| `first_name` | `last_name` | |
|---|---|---|
| `First` | `KEYSTONE SERVICES INC` | business in the surname |
| `BOB JOHNSON SUBARU WATERTOWN` | `Last` | business in the forename |

The intake name filter reads `first_name` only, which is right for the second row and
blind to the first. When cleaning these up, **evaluate each field independently and blank
only the half that is literally a placeholder.** `COMPLIANT AUTOMOTIVE` and
`OKLAHOMA HIGHWAY PATROL` are real data and the only record of who the customer is;
a blanket "junk name" sweep deletes them.

Commercial and fleet accounts (`CW RESOURCES INC`, `DIVISION OF STATE POLICE`,
`MCEVOY INSURANCE`) are **not** internal and not automatically ineligible. They are
businesses that had a vehicle serviced. Decide per rooftop whether the consumer copy is
honest for them rather than filtering them on the shape of the name.

**Internal records that must never be mailed**, in rough order of how often they appear:
the group's other rooftops (`BOB JOHNSON WEST`, `BOB JOHNSON CDJ`, `BOB JOHNSON VOLKSWAGEN`),
PDI entries (`BOBJOHNSONAUTOGROUP - 859 PDI CUSTOMER`), fleet rows (`FLEET GSA`), vendor and
staff test records, and **competing dealerships that took a trade** (`WIDRICK AUTO SALES` —
emailing a rival a pitch signed by the dealer is a phone call nobody wants).

Two traps worth knowing:

- **The vendor's own address is in the data.** `@captureds.io` is Captured, the DMS vendor,
  not a customer. Their staff also appear under consumer addresses with names like
  `tomTest`, which no domain filter catches.
- **Suppressing is not the same as filtering.** A past clean-up suppressed thirteen of
  these at Bob Johnson, which is why they look handled; two more enrolled afterwards and
  sat `active` because the intake filter matches names and theirs read as ordinary people.
  Check `vsc_enrollment` for `status = 'active'` against the junk-address and internal-name
  patterns before any launch, not just the source table.

### Later buckets

Not yet defined. When one arrives, settle three things before writing any SQL: the
predicate that defines it, whether the existing copy is still honest for that population,
and whether it can share the sending cap with a bucket already running. A bucket whose
members already own coverage cannot reuse email 1 at all — it opens on the absence of it.

Buckets share `vsc_enrollment`, keyed by `dealer_id` and `campaign_id`, so a second bucket
should get its own `campaign_id` rather than being mixed into this one. That keeps
reporting, suppression scope and cadence independent.

## Sending

Mail goes out through **Resend**, signing as the dealership's domain. It is an HTTP POST to
`api.resend.com/emails` from workflow 02, not an SMTP node and not the Resend n8n node, which
does not exist.

**This was not the original design, and the reason for the change is worth carrying
forward.** The plan was to send over SMTP from the dealership's own warmed mailbox, which
keeps the From address, the domain reputation and a copy in Sent Items all with the dealer.

That is closed, and it is worth being precise about why, because "the dealership would not
allow SMTP" makes it sound like a decision someone could be talked out of. It is not. The
mailbox has MFA enforced, and SMTP has nowhere to carry a second factor. Tested directly:
the password authenticates fine at office.com and is immediately met with an Authenticator
number prompt, while the same password over SMTP returns `535 5.7.3`. No password, app
password or endpoint change gets around that. Assume this is the posture at every dealer
from now on; it is the Microsoft default, not a quirk of this one.

That leaves three routes, and only one of them asks the dealership for nothing beyond DNS:

| Route | Needs from them | Gets you |
|---|---|---|
| Resend + 4 DNS records | DNS only, no access granted | Bounce webhooks, List-Unsubscribe |
| Microsoft Graph via OAuth | App registration + admin consent | Sent Items copy, custom headers, no DNS |
| SMTP | Impossible while MFA is on | — |

The Outlook node is genuinely the best of the three on capability — it supports
`internetMessageHeaders`, `saveToSentItems` and `replyTo`, so it beats even Resend — and it
is what the dealership's other vendor already does. It costs an app registration. Put both
live options in front of their IT and let them choose; a choice is a far easier
conversation than a single take-it-or-leave-it request.

Authenticating the domain is the smaller ask and it is worth knowing why when you have to
make the case. It needs **four DNS records and nothing else**: no mailbox access, no app
registration, no Microsoft admin consent, no change to existing mail flow. The DKIM key goes
on the root, and SPF and MX go on a `send.` **subdomain**, so the existing root SPF record is
never touched — which matters, because a domain may have only one SPF record and a second one
on the root silently spams the dealership's own business mail. `docs/bobjohnson-dns-request.md`
is the request written out; reuse its shape for the next dealer.

What is lost is the Sent Items copy. What is gained is real:

**Provider webhooks.** Bounces and complaints arrive as signed events rather than as English
prose to be regex-parsed out of an inbox. That deleted workflow 06 entirely, which was the
most fragile thing in this system. `email.bounced` carries `data.bounce.type`: only
`Permanent` suppresses. `Transient` is a full mailbox or a greylisting server, and burning a
real customer's address over a condition that clears by itself is the exact mistake the old
regex was careful to avoid — keep avoiding it.

**One-click `List-Unsubscribe`.** An HTTP call can set headers, which n8n's SMTP node could
not, so the `List-Unsubscribe` and `List-Unsubscribe-Post` headers Google and Yahoo expect
from bulk senders are finally there. Keep the visible footer link large and bold anyway: a
reader who cannot find it presses Report spam instead, which costs the domain far more.

Resend allows **two requests a second**. The send node paces itself with
`batching: { batchSize: 2, batchInterval: 1100 }` rather than firing a run of 45 at once,
because a 429 surfaces as a failed send rather than as back pressure.

### Throughput and timing

Configured under `sending` in the dealer file and compiled into workflow 02.

| Setting | Bob Johnson | Why |
|---|---|---|
| `dailyCap` | 200 | Ceiling per dealer-local calendar day. |
| `days` | Tue, Wed, Thu, **Fri** | Monday inboxes get cleared in bulk. Friday is in for an arithmetic reason, below. |
| `hours` | 9, 10, 11, 13, 14, 15, 16 | Mid morning and early afternoon, skipping lunch. |
| `maxPerRun` | 45 | Stops a backlog arriving as one spike. |

**The send window has to be able to express the deck's gaps, and that is arithmetic rather
than taste.** Two days drawn from Tue/Wed/Thu can only ever be 1, 2, 5, 6 or 7 days apart:
3 and 4 are impossible. The deck opens with gaps of 3 and 4. On the old three day window
every gap silently became 7, email 2 was written to land three days after the service visit
and landed eight days after, and a 60 day campaign became a flat 64 day weekly drip with
nothing erroring anywhere. Before narrowing `days` on any dealer, check the set can still
produce every gap in `campaign.json`; `npm run verify` does exactly this and fails the build
when it cannot.

Two more traps in the same code, both of which produced the flat 7 day result:

- **Snap to the nearest day in the window, never the next one.** Searching forward only
  pins each contact to one weekday, and once pinned a 3 day gap and an 8 day gap land on
  the same next occurrence. Searching outward keeps the shape and still spreads the load,
  because the days outside the window divide between the two nearest inside it rather than
  all draining into Tuesday.
- **Normalise the send hour before applying the minimum gap floor, not after.** Clamping raw
  timestamps and then setting the hour lets the hour move a date back under the floor by up
  to a day, which pushes it a full week forward.

`next_send_at` is floored at **three days from now**, the tightest real gap in the deck.
Without it a contact enrolled weeks before launch has several steps dated in the past and
receives them in consecutive hourly runs. The daily cap does not catch that: it counts sends
across the campaign, not per person, so 150 people getting three emails each still sits
inside 200 a day and looks healthy from outside.

Perfect fidelity is not achievable and the target is not zero drift. A 3 day gap from a
Wednesday lands on a Saturday, and the nearest sending days are 2 days out (under the floor)
or 6. Any window excluding weekends has holes like that. Worst drift is 3 days, which is the
calendar's floor rather than a tolerance picked to make a check pass.

`Send Window Gate` runs **before** the claim, so an out-of-window hour costs one cheap check
rather than a wasted lease. It spreads what is left for the day across the hours still to
come. The cap is enforced inside the claim as `least(per_run, cap - sent_today)`, so two runs
racing cannot jointly exceed it.

Anything unsent when the window closes simply waits. Because each next send is computed from
the enrolment date rather than from the last send, slipping a day never compresses the rest
of the sequence.

Derive the day boundary from the timezone, never a fixed offset, or the cap drifts by an hour
twice a year. Test across the DST change.

These days and hours are starting heuristics, not measured truth. Supabase already records
`last_email_opened_at` and `email_open_count`, so tune them against real opens once a few
thousand sends have landed.

**The daily cap is not what makes this a drip.** Intake enrols every eligible customer in
one sweep, so without a limit the whole backlog becomes due for email 1 at the same
moment, and the cap just chops that wall into consecutive days at the ceiling. Then the
same thing happens on day 3 for email 2, and on every cadence day after. Nothing is lost
and nobody's spacing is wrong, but the domain sits pinned at its ceiling for weeks, which
is the opposite of what a warmed server wants.

**Slowing enrolment does not reduce volume either.** Total sends are `cohort x 10`
however slowly you feed people in; pacing enrolment only smooths the peaks. The one lever
that genuinely lowers daily volume is **cohort size**, set by `supabase.initial_cohort`
as a `limit` on the intake insert-select, ordered `q.created_at desc` so the freshest
visits go first. Fresh is also the slice most likely to convert, since the email refers to
the visit by date.

Do this arithmetic before any first send on a new dealer, and note it is **send days, not
calendar days** — getting that wrong understates the number by more than half:

```
total      = cohort x 10
send days  = campaign weeks x send days per week
per send day = total / send days
```

Bob Johnson, for the record: the full 432 backlog would have been 4,320 sends over about
29 send days, roughly 150 a day against a 200 ceiling. The 150 cohort is about 52 a send
day. Raise the cohort once bounce and complaint rates on the first one are clean.

**Raising the cohort is the ramp, so the raise has to actually enrol people.** It did not,
twice, in two different ways, and both failures look identical from outside: a sweep that
reports success and inserts nothing.

- A bare `limit $6` caps one RUN, not the campaign. The sweep is hourly and idempotent, so
  it tops up to the cohort every hour and keeps going: Bob Johnson sat at 163 enrolled
  against a cohort of 150.
- `limit cohort - already_enrolled` fixes that and is still not enough on its own. Applied
  to the raw candidate rows it is spent on people already enrolled, who are then discarded
  by `on conflict do nothing` — far too late, the slot is gone. The ordering makes it
  systematic rather than unlucky: candidates come freshest-visit-first and the previous
  cohort was taken freshest-first, so the already-enrolled are exactly the rows at the top
  of the queue. Measured at Ferrario, 30 → 90 enrolled 31 people rather than 60, and the
  next sweep enrolled nobody at all, for good. **The ramp stalls at roughly double its
  first step and stays there.**

So the candidate set must exclude the already-enrolled **before** the limit, and must be
deduplicated to one row per person first, because a customer with two visits in the window
is two candidate rows that spend two slots and fill one. `initial_cohort` is denominated in
people. `on conflict do nothing` stays, as the guard between two concurrent sweeps, which
is the job it can actually do. `n8n/verify.mjs` checks both halves.

After every raise, read the enrolment count back and compare it to the number you set.
Never assume the sweep did what it was told.

**Separate the audience decision from the pacing decision**, and keep them in different
fields. `cohort_target` is who the campaign is eventually for; `initial_cohort` is where
the ramp has got to. Only the second one enrols anybody. Ferrario's target is the whole
bucket at 1,098 **measured** people — not the 1,244 raw `has_existing_warranty = false`
count, which is before the window, contactability, internal-record and one-row-per-person
filters. Re-measure rather than quoting either number from memory.

Note what the cap can and cannot absorb before promising a target. 1,098 people is 10,980
sends; at 200 a day over four send days a week that is about fourteen weeks pinned at the
ceiling, and the overflow does not queue tidily — it defers each contact's next step, so
the sixty day cadence quietly stretches. Raise `dailyCap` first, or accept the stretch
deliberately.

## Reporting, and what is actually measured

**Workflow 07 is the only thing that reports a number to a human.** Monday 08:10 dealer
local, one roll-up query, one HTML digest, sent through Resend to
`campaign.scorecardTo` in the dealer file. Ferrario: `ryan@kovara.ai`, internal only,
by instruction on 8 Oct 2026. The sales rep and the dealership get added once the numbers
have been watched long enough to be trusted; that is a one line change plus a rebuild.

It reports enrolment, pricing, sends by step, purchases, exits by reason, suppressions and
errors, and it flags anything wanting a person: send errors, pricing errors, unpriced rows,
vehicles held for the surcharge, and how much of the cohort is still unenrolled.

**It sends in a quiet week on purpose.** A report that only arrives when something happened
cannot be told apart from a report that has stopped working. This matters more than usual
here because 04 is mute (above).

### What is NOT measured, and why there is no line for it

Decided on 8 Oct 2026: capture delivered and clicked, never opens.

| Metric | Captured? | Where it comes from |
|---|---|---|
| Sent | yes | `vsc_send_log`, one row per send |
| Purchased, unsubscribed, bounced, complained | yes | Resend webhook -> 03 -> `exit_reason`, `vsc_suppression` |
| Delivered | yes, from 8 Oct 2026 | `email.delivered` -> 03 -> `vsc_email_event` |
| Clicked | **wired, not yet flowing** | `email.clicked` -> 03 -> `vsc_email_event`, but see the blocker below |
| **Opened** | **no, on purpose** | open tracking stays off |

`vsc_email_event` is the engagement log: append-only, because Resend retries a webhook
delivery until it is acknowledged, so the same click can arrive several times and so can a
genuine second click on a second link. **Count `distinct provider_message_id`, never
`count(*)`.** Exits are *not* written here; they already live on `vsc_enrollment.exit_reason`
and `vsc_suppression`.

The non-exit branch of 03 used to be a no-op, which is exactly why none of this was
measured: the events were received and thrown away. It now writes them.

**Opens stay off deliberately.** Apple Mail Privacy Protection pre-fetches images, so an
open figure measures the mail client as much as the reader. `npm run verify` asserts the
scorecard has no "Opened" row, so it cannot quietly grow one.

**Click tracking went live on 10 Oct 2026** on a CUSTOM tracking subdomain,
`links.ferrario.driveoneprogram.com` (CNAME to `links2.resend-dns.com`, plus a CAA record,
both verified). Custom rather than Resend's shared tracking domain on purpose: the rewritten
link is what a cautious customer sees when they hover the checkout button, so it stays on
the dealership's own domain and off reputation shared with every other Resend sender. The
subdomain is `links` because it reads as plumbing; `click` or `track` read as surveillance
on an email written to sound like a note from the service drive.

**Clicks only exist for mail sent after that date.** The first three days of sends, 30
emails, can never have click data. A click rate computed across the whole campaign will be
wrong until those age out.

**The client document still over-promises.** The Ferrario overview says we report
"delivered, opened, clicked and purchased". Opens will never be reported. Once click
tracking is on, edit the document to **"delivered, clicked and purchased"**; the PDF is
rendered from `scratchpad/overview/overview.html` and has to be re-rendered to match.

## Product facts

Everything here is quoted from the signed contract form, AAS VSC 1 11-2022. If a claim is
not in `brand/offer.json` with a basis, it does not go in an email.

**The form itself is in `references/contract/`**, as the supplied PDF and as extracted text,
so a claim is checked with `grep` rather than from memory. Read it before writing any
product sentence a customer or a dealer will see; `offer.json` summarises it and the
summary is the thing that drifts.

- **DriveOne VSC** is the product name, what prints on the customer form. **Platinum** is
  the coverage level, the top tier and the only one sold in this program.
- Platinum is the **exclusionary** tier, which is what makes that claim safe here. Silver
  and Gold are listed-component and are never named.
- Deductible **$0** at the selling dealer, **$100** elsewhere.
- Coverage is **additive**: term and mileage are added from the day of purchase, on top of
  where the car is now. Render as "60 more months, 75,000 more miles", never "covered to
  75,000 miles", which reads as already spent to someone at 61,400.
- 0% **payment plan**, 5% down, no credit check. Never "loan", "financing" or "APR".
- 30 day full refund when no claim has been made. Transferable to a valid transferee.
- Roadside included anywhere in the US, 3 events a year, towing to $100 per occurrence.
- Repairs at any licensed repair facility **authorized by the administrator**. Not "any ASE
  certified shop nationwide", which the form does not support.
- **Administrator AND obligor** vary by state, and they move together everywhere except
  Florida. The form's default is Ascent Administration Services, LLC in both roles, then:
  **New York, ORIAS Warranty Services in both roles**; California, Old Republic Insured
  Automotive Services in both; Florida alone splits them, Minnehoma administering and Old
  Republic Insurance Company obligating. The footer resolves one value from `dealer.state`
  and prints it for both, which is right for NY and CA and will be wrong for a Florida
  rooftop.

  Half-remembering this is the easy mistake: a client document in this project said
  "administered by Ascent, with ORIAS as the New York obligor", which is wrong for every
  Ferrario contract — in New York ORIAS replaces Ascent in **both** roles. Ferrario is in
  NY, so ORIAS is the answer for everything this campaign sells today. Check
  `references/contract/README.md` rather than reciting it.
- Not sold in California.

**Never in this program:** diminished value, Protection Plus (tire, key, dent, windshield),
Openbay, a fixed contract term ceiling, or any repair-cost figure that is not current and
dated on the creative.

## Two arguments that are locked in

These are requirements, not suggestions. They are already written into
`email/copy/campaign.json` at steps 2 and 7. If the copy is ever rewritten, they come with
it, and if a new bucket gets its own campaign file, they go in that one too.

### The zero-dollar covered repair, off the back of the visit they just paid for

**Email 2 owns this.** The customer paid a real bill on a date the email names. The argument
is that the next one could have a zero on it, and that they can prepare for it now.

The guardrail is the whole reason this needs to be written down. **No vehicle service
contract covers routine maintenance**, ours included, so an oil change or a brake job would
not have been free under a VSC either. Implying the ticket they just paid would have been
zero is a claim the contract does not support, and it is the kind of thing a customer
notices when they read the form. Email 2 therefore says so out loud:

> Routine maintenance is not covered by any vehicle service contract, ours included, so we
> are not going to pretend that particular ticket would have been free.

and then pivots to the claim that **is** true and is stronger anyway: a covered repair
brought back to the selling dealer costs **$0**, because the deductible disappears at our
store. Not reduced, zero. At another authorized shop it is $100. That is `brand/offer.json`,
not a flourish.

Keep the split clean whenever you touch this: **maintenance stays theirs, covered breakdowns
become ours,** and that line is in the contract rather than only in the email.

### Not the TV people, not a subscription, the store that already fixes your car

**Email 7 owns this.** Two things to contrast against, not one:

1. **The robocall and late-night TV sellers.** A call center that bought their number,
   selling a product they will never service. This is the one deliberate place the word
   *warranty* appears for our own category, because we are quoting the robocall
   (`"your vehicle's extended warranty"`), and `scripts/check.mjs` allows exactly that form.
2. **Monthly subscription coverage plans.** A subscription covers you for as long as you
   keep paying, at whatever the price becomes. What we sell is a **contract**: term, mileage
   allowance and price all fixed on the day of purchase, transferable if the car is sold,
   refundable in full for 30 days. That distinction is the argument, so the feature row
   carries it as "Fixed at purchase, not month to month".

The resolution in both cases is the same and is the only one available to a dealership:
**the trusted partner is the store that already has the car's service history and will do
the repair in its own bays.** Never name a competitor, and never characterise the
subscription sellers as dishonest. The fixed-versus-open-ended difference does all the work
on its own, which is the register this campaign is written in.

## Voice

Deadpan and confident, addressing someone who just paid a service bill. Sell what the
product unlocks. The buyer is competent and is treated that way.

Enforced by `npm run check`:

- No exclamation points.
- No em dashes or en dashes.
- The product is **never** called a warranty. Only the customer's factory warranty is, and
  the one deliberate exception is quoting the robocall in email 7.

Also: no competitor names, no testimonials or star ratings, no invented urgency. Email 9 is
the only one arguing "now", and it argues honestly from the additive mechanic.

## Design

Full spec in `references/design-system.md`. The essentials:

The **dealership's colour leads**. On a send made on their behalf, DriveOne reads as the
provider, not the sender. `brandLead.mode: "dealer"` resolves every structural accent to
their colour; set it to `driveone` to flip the whole system back.

The card is a **checkout summary**, not a fact box: plan and vehicle in a tinted header,
then Coverage added / Due today / a rule / the monthly figure large, then Buy now and a
reassurance row. Two purchase points per email, card and foot, sharing one button
implementation.

**The monthly payment is the loudest thing in the email, and the contract total is fine
print.** 34px weight 800 in ink against 12px weight 400 in muted grey, roughly three times
the size. Two rules follow, and they pull in opposite directions on purpose:

- Nothing else may tie the payment for prominence. The hero headline and the payment were
  both 32/800 for a while, so the two loudest things on the page were the same size and
  neither won. The headline sits at 30 now.
- The total is never removed. An email showing a monthly payment with no total anywhere is
  the shape that draws complaints, and the number is disclosed on the Budco form at the
  point of sale regardless. Small is the answer; absent is not.

Whole dollar amounts drop their cents: "$3,364 total" is easier to hold in your head than
"$3,364.00". A total that genuinely has cents still shows them, and the monthly keeps its
cents always, because that is the figure the customer is agreeing to.

Watch the register in microcopy. "149,999 miles on the clock" is British and shipped for a
while to a Watertown truck owner; it reads "149,999 miles".

**Updating a published template without the publish script.** The container this is usually
built in cannot reach Supabase, so `npm run publish:templates` may not run. A chained
`replace()` inside one `update vsc_email_template` handles small edits across all ten rows
at once, because the card markup is shared. Then prove it landed: `md5(html)` from the
database must equal `md5sum email/dist/*.html` for all ten. Ten matching hashes is proof;
"the query returned ten rows" is not.

Email-safe, not web: 600px tables, inline styles, MSO conditionals, VML buttons, hidden
preheader, forced light scheme, ~19KB against Gmail's 102KB clip.

**Logos are type, not hosted images.** A hosted file cannot be verified from a sandboxed
environment and does not render with images blocked, which is a large share of opens. If you
must switch to a file, set `logo.useImage` and verify it actually loads first.

## The list is not yours, and it is too small anyway

This comes up as "can we upload these to Meta and Google and retarget them", and the answer
has two independent halves. Both need settling before anyone exports a CSV.

**Whose data it is.** These are the dealership's service customers. Processing them to send
a co-branded campaign on the dealer's behalf is a narrow purpose; loading the same list into
a Kovara ad account to advertise DriveOne Direct is a different one, and both platforms make
you warrant you hold the rights and gave notice. The clean resolution is to run the ads from
**the dealership's ad account, as the dealership**, exactly as the email does. Anything
feeding the DTC funnel is a specific conversation to have with the dealer, not an assumption.

**Whether it would even work.** Bob Johnson is 447 customers, 446 with a usable email, 37 of
whom already own a VSC. There are **zero** usable cell numbers and 10 zip codes, so email is
the only match key and match rates sit at the low end. Google Customer Match needs roughly
1,000 matched members before it will serve: 446 uploaded becomes maybe 250-300 matched and
the audience will build and never deliver. Meta will accept it and optimise badly.

**The unlock is multi-dealer, not this dealer.** Five to ten rooftops is 2,000-4,000 and
Customer Match becomes real. Build it then.

**Meanwhile the better audience is people who clicked.** Every link already carries
`utm_source=email&utm_medium=crm&utm_campaign=<campaign_id>` and `step=N`, so traffic is
attributable per email. Someone who opened a note about their 149,999 mile RAM, clicked, and
landed on a priced quote has told you far more than a cold address. Confirm before launch
that the quote pages actually carry a Google Ads tag and a Meta pixel, not only GA4 — GA4
lets you *see* the traffic and not *retarget* it, and there is no backfilling a pixel that
was not firing.

Two rules whenever a list does go up: hash to SHA-256 first, never plaintext; and wire
`vsc_suppression` into audience exclusion as well as email, or you will chase someone across
Instagram who told you to stop. Purchasers and the `has_existing_warranty` group come out too.

## Adding a dealership

**Everything is keyed by dealer, and every build command takes the dealer id. Passing it to
one command and not the next is how a dealership gets another one's branding.**

1. Copy `brand/dealers/<id>.json`. Set colours, wordmark, address, `state`,
   `supabase.partner_id`, `supabase.slug`, and **`campaign.id`**. The campaign id must be
   unique per dealership: enrolment and template rows are keyed on
   `(dealer_id, campaign_id, ...)`, so a shared one puts two stores in one namespace.
   Never change an id that is already live; rows already carry it.
2. `node email/build.mjs <id>` then `node n8n/build-workflows.mjs <id>` then
   `node n8n/verify.mjs <id>`, or just `npm run build:<id>` once you add the script.
3. `node scripts/publish-templates.mjs <id>` and apply the SQL.
4. Import the per-rooftop workflows from `n8n/workflows/<id>/` under a `dealer:<id>` tag.
5. **On the day the rooftop actually goes live, set `campaign.live: true` in its
   dealer file, rebuild, and REDEPLOY WORKFLOW 08.** That flag is what puts the
   store's sales in `#driveone_service`. 08 is shared across rooftops and
   deployed once, so it carries the live partner ids in its SQL and a flag flip
   alone does nothing. `verify.mjs` fails if a live rooftop is missing from the
   built query, so run it before you call the launch done. Leave the flag
   `false` until the rooftop is genuinely sending: until then its showroom sales
   are not this campaign's and do not belong in the channel.

Output is namespaced: `email/dist/<id>/`, `preview/filled/<id>/`, `n8n/workflows/<id>/`.
That is a correctness requirement, not tidiness. All three used to be shared paths written
by commands that each took their own dealer argument, so building one dealership and
publishing another wrote the wrong branding into live template rows with nothing erroring.
`publish-templates.mjs` now refuses when the manifest's dealer does not match its argument.

Enrollment rows are keyed by `dealer_id`, so dealerships share the database without
touching each other. `dealer.state` drives the footer obligor automatically, so it must be
the DEALERSHIP's state, not the customer's.

**Size the cohort before enrolling anyone.** `cohort x 10 / send days` is the daily rate,
and the daily cap cannot rescue a cohort that is too big: it just pins the domain at its
ceiling for weeks. Ferrario is 1,244 eligible against Bob Johnson's 447, which is 366 a day
against a 200 cap if you enrol everyone. `supabase.initial_cohort` is the only lever that
lowers total volume.

## Before any first send

Check `docs/OPEN-ITEMS.md` in the repo. The recurring blockers are the sending domain
(must be the **dealership's**, with SPF, DKIM and DMARC), a monitored reply-to, and consent
basis for the service customer records.

Then, in order:

0. **Re-import the workflows from the repo, then run `npm run verify`.** The live drafts
   drift: this campaign has been debugged by editing nodes in the n8n UI and through the
   API, and a draft that disagrees with the generator is the single most productive source
   of bugs in this project. The repo is the source of truth. Never publish a workflow whose
   draft was not generated from the current `build-workflows.mjs`.
1. Confirm the Code node runner is alive. Run any workflow with a Code node and watch it
   finish. If it times out at 60 seconds, nothing else on this list matters yet.
2. Set the `$vars` (see `docs/N8N-SETUP.md`). `$env` does not work on Cloud.
3. Get the four DNS records in with the dealer's IT, then verify the domain in Resend.
   Nothing authenticates until that lands, and mail sent before it will be treated as
   spoofed by the receivers who matter most.
4. Checksum the published templates against `email/dist/*.html`.
5. Activate 01, then 05. Confirm `vsc_enrollment` rows carry both a `monthly_payment` and
   a `quote_url` before anything can send: the scheduler skips rows missing either, which
   is the last of the four guards against mailing a blank price.
6. **Dry run the whole thing.** Set `$vars.DRY_RUN` to your own address and publish 02
   for one send window. Every message in the run goes to you instead of the customer, with
   the intended recipient printed in the subject as `[DRY RUN -> name@example.com]`, so a
   full forty five row run arrives in one inbox and can be read end to end. This is the
   only way to exercise claim, prepare, load, render and send as a chain against real
   claimed rows before real people are on the other end.

   The state writes sit behind a gate, so a dry run logs nothing and advances nobody.
   Without that gate the redirect would be worse than useless: forty five customers marked
   as having received email 1 they never got, silently resuming at email 2, and nobody
   finding out until someone asked why the first email had no replies.

   A dry run does still claim, which pushes `next_send_at` two hours out. That is self
   healing; the rows come back on a later sweep.

   **Then unset `DRY_RUN` before the real launch.** Absent means live, which is the right
   default, but it also means a forgotten value silently sends the whole campaign to one
   inbox and nothing looks wrong.
7. Send one to yourself and read it in a real client. **Do not publish 02 to do this**
   outside a dry run.
   Rows go due while the scheduler is off, so publishing during a send window mails real
   customers within the hour. Use a throwaway workflow that reads one real row, renders it
   through the real template, and sends only to you; archive it afterwards. Same pattern
   works for probing SMTP, a webhook signature, or anything else you would otherwise test
   by switching on production.
8. **Re-spread anything overdue, immediately before publishing 02.** Every send date that
   passes while the scheduler is off becomes due-now, so the backlog grows the longer
   go-live slips and then arrives on day one as a single burst under the daily cap. The
   three day floor protects steps 2 to 10 but not step 1. One `update` spreading
   `next_send_at` across the window fixes it, and a domain that has never sent should not
   open with its largest day.
9. Delete any internal test rows from `vsc_enrollment`, then publish 02. That is go-live.

Do the volume arithmetic at step 5, before enrolling anyone: if `backlog × 10` is close to
`dailyCap × send days per week × campaign weeks`, throttle enrolment rather than letting
the cap do the pacing. See Throughput and timing.

Everything is created inactive. Nothing sends until someone activates it.

Worth saying once when a dealer proposes a sending address: a mailbox whose name implies
safety recalls, service reminders, or anything else a customer reads as non-commercial is a
poor carrier for sales mail. It draws complaints rather than clicks and it burns the address
for the thing it was named after. Raise it once, then respect the answer. The dealer owns
their customer relationship.

## Gotchas worth knowing before you rediscover them

- **ENABLING RLS ON A TABLE WITH NO POLICY SILENTLY BLOCKS EVERY WORKFLOW
  WRITE, AND THE FAILURE MODE IS A SLACK FLOOD.** On 6 Nov 2026 `vsc_email_event`
  was found with RLS on and zero policies. Last successful write was 4 Nov, so
  somebody or something (most likely a Supabase security recommendation) turned
  RLS on in between. Workflow 03 then failed on EVERY Resend webhook with
  "new row violates row-level security policy", and because Resend webhooks are
  account-wide, that was one failure, and one Slack post from 04, per email the
  whole account sent: every 5 to 20 seconds. Fixed from the database side with
  no n8n access by creating the policy:
  `create policy vsc_campaign_rw on <table> for all to vsc_campaign using (true) with check (true);`
  Posts stopped within seconds and inserts resumed. `vsc_sale_announced` was in
  the same state and would have turned the first real sale into an error post;
  fixed at the same time. **Before accepting any "enable RLS" recommendation on
  a table the workflows write to, add the policy first.** The sweep that finds
  this condition across every campaign table:
  ```sql
  select c.relname, c.relrowsecurity,
         (select count(*) from pg_policies p where p.tablename = c.relname and 'vsc_campaign' = any(p.roles)) as policies
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and (c.relname like 'vsc\_%' or c.relname like 'sms\_%');
  ```
  Any row with `relrowsecurity = true` and `policies = 0` that a workflow writes
  to is the next flood.
- **When the n8n connector is down, the database is still a kill switch.** Every
  workflow that posts to Slack does so because something it tried failed, or
  because a query returned rows. Both are controllable from Supabase: fix the
  policy and the failures stop; make the query return nothing and the posts
  stop. Do not wait on a connector re-auth to stop a flood.
- **A rebuilt container clones `main` and branches from it, not from the
  remote branch.** After a container rebuild, `git log` showed the repo 54
  commits behind its own branch and `.claude/skills` missing entirely. Nothing
  was lost, but it looked lost. `git fetch origin <branch>` then
  `git reset --hard origin/<branch>` restores it. Check `git log` against
  `origin/<branch>` before concluding work is gone.


- **MFA on the sending mailbox means SMTP can never work, and no password will fix it.**
  An SMTP session has nowhere to carry a second factor: no prompt, no callback, nothing.
  A correct password gets you `535 5.7.3 Authentication unsuccessful`, which reads exactly
  like a wrong password and is not one. Settle it in two minutes before touching any SMTP
  credential: sign in to office.com as the sending address. An Authenticator prompt means
  SMTP is closed, whatever anyone says about the password. Note the sub-code, because they
  mean different things — `5.7.139` with `SmtpClientAuthentication is disabled for the
  tenant` is a policy switch an admin can flip; plain `5.7.3` is credentials, account
  state, or MFA.
  Do not go looking for an app password as the way around it. It needs the admin to permit
  app passwords *and* enable SMTP AUTH on the mailbox, Security Defaults blocks app
  passwords outright, and the whole point of the request is to weaken MFA on a mailbox that
  sends to customers. Any IT person worth having says no, correctly.
- **n8n Cloud cannot greet Office 365 without a client hostname set.** Before the auth
  failure above there is an earlier one that looks unrelated: `501 5.5.4 Invalid domain
  name` / `Invalid HELO`. n8n Cloud runs in a container whose hostname has no dots in it,
  which is not a valid domain, and `smtp.office365.com` rejects it at the greeting. Set the
  client hostname field on the SMTP credential to any valid FQDN. Worth knowing only so it
  is not mistaken for a credential problem: it fails *before* authentication, so it tells
  you nothing about whether the password works.
- **Assume dealer mailboxes are MFA-protected and OAuth-only.** That is the default posture
  at Microsoft tenants now, not an unusual restriction. Plan the sending path around it
  from the start rather than discovering it three days in. See Sending for the three
  routes and what each one costs.
- **`$json` does not exist in a Code node that runs once for all items.** It is bound only
  in run-once-per-item mode, so reading `$json.params?.dealer` inside a `for` loop over
  `$input.all()` is a `ReferenceError` that takes the whole node down — valid events
  included. Use `item.json`. Found by running the generated `jsCode` through plain `node`
  locally before deploying it, which is cheap and catches this class of thing immediately:
  extract the string from the built JSON, wrap it in `new Function`, feed it fixtures.
- **Resend's webhooks are signed by Svix and cannot send a custom header.** An n8n webhook
  node set to `headerAuth` will reject every delivery, and `create-webhook` takes only an
  endpoint and an event list — there is nowhere to put an `Authorization` value. Verify the
  signature in a Code node instead: it is the stronger control anyway, since a shared header
  only proves the caller knows a string that sits in two configs and rides every request.
- **Svix signs the bytes it sent, so the webhook node needs `options.rawBody: true`.**
  Parsing the body and re-serialising it produces a different byte string over whitespace
  alone, and the mismatch looks exactly like an attack. Under `rawBody` the body arrives as
  binary, so read `item.binary.data.data` (base64) and fall back to
  `this.helpers.getBinaryDataBuffer(i, 'data')` for when n8n keeps binary off-item.
  Signed content is `${svix-id}.${svix-timestamp}.${raw}`, HMAC-SHA256, key is the
  `whsec_` secret base64-decoded **with the prefix stripped**, compared base64 against the
  `v1,`-prefixed entries in `svix-signature`. Svix publishes a test vector; check against it
  rather than against your own implementation.
- **An endpoint that writes to a suppression list must fail closed.** Missing secret,
  missing headers, bad signature and stale timestamp all throw before any statement reaches
  the database. Otherwise anyone who guesses the URL can empty the campaign quietly.
- **`require('crypto')`, `Buffer`, `timingSafeEqual`, `this.helpers` and `$vars` all work**
  in Code nodes on this n8n Cloud instance — verified by running a throwaway two-node
  workflow rather than assuming. Worth re-checking on a different instance before relying
  on them.
- **There is no repair order table.** The service drive writes one quote per visit, so
  `quotes.created_at` is the visit date. `customers.last_seen_date` is empty.
- **Op codes do not exist.** There is no services line; do not add the merge tag back.
- **`customers.has_existing_warranty` is the ownership flag, and it is populated.** An
  earlier version of this file claimed no such flag existed with data. That was wrong, and
  believing it nearly sent 29 pitches to people who already owned the product. See
  Buckets. The general lesson: when this file says a column is empty, re-check the column
  before building on it. Schemas get backfilled and notes go stale.
- **`customers.state` is mostly null**, so a state-based exclusion silently passes almost
  everyone. Do not rely on it alone.
- **Backlog is old.** Quotes ran Feb to Sep 2026 with only 107 inside 30 days. A 30 day
  window strands most of the list; `intake_window_days` is 90.
- **Two golds once shipped together** because the wordmark carried its own colour override.
  Keep one accent value; never let a component define its own.
- **MetricBridge cannot trigger this campaign** and holds no vehicle attributes. It is good
  for `customers.opted_out` suppression and `quotes.payment_status` purchase exits.
- **Regenerating SQL shifts parameter indices.** Verify with `EXPLAIN` against the live
  schema before pushing; that caught a trailing comma before `FROM` that would have failed
  on the first sweep.
- **n8n Cloud blocks `$env`.** An expression reading it returns the literal string
  `access to env vars denied`, not an empty value, so a workflow wired to `$env` does not
  fail loudly: it puts that text into the From address and into the API key header. Use
  `$vars` and set the values under Settings, Variables. Confirmed by probe, not assumed.
- **`$vars` is plaintext** in n8n settings. Credentials are encrypted; variables are not.
  An API key belongs in a Header Auth credential, and only sits in a variable because that
  was the faster path to a first send.
- **Check variables by shape, never by value.** A pasted value can carry trailing
  whitespace or wrapping quotes that are invisible in the settings list and fatal in a From
  address. Run a throwaway workflow that reports length, `s === s.trim()`, and a format
  test per key, and prints no values — then the output is safe to paste anywhere. That
  caught a truncated Slack webhook twice.
- **A Slack webhook has three path segments after `/services/`** and runs about 75 to 80
  characters. A short one still passes a `startsWith('https://hooks.slack.com/')` test,
  still returns HTTP 200, and returns Slack's developer *documentation page* instead of
  `ok`. Count the segments; do not trust the status code.
- **`publish_workflow` ACTIVATES an inactive workflow.** It is not just "save a
  version". Publishing the sender to pick up a bug fix turned it on, and the
  hourly cron fired twenty minutes later and claimed 45 real customers. Nothing
  was sent, only because the SMTP credential was broken, which is luck and not
  design. Before publishing anything, know whether it is meant to be running, and
  check the active flags again afterwards. `unpublish_workflow` turns it back off.
- **`update_workflow` writes the DRAFT. An active workflow keeps running its
  published version.** Nothing warns you. Edits are applied, the API returns
  success, and the schedule goes on running the old code. Half an afternoon went
  into debugging a fix that was never live. After every `update_workflow`, call
  `publish_workflow`, then confirm from an execution rather than from the editor:
  the execution record carries the node parameters it actually ran with, so grep
  those for something only the new version contains.
- **n8n runs ONE query for all items unless you tell it otherwise.** The Postgres
  node defaults `queryBatching` to `single`: one execution for the whole batch,
  using only the first item's replacements, silently discarding every other item.
  Found when a pricing sweep claimed 100 rows, made 100 rating calls, mapped 100
  results and wrote exactly one price. Five nodes here take multi-item input, and
  left alone this would have meant repeat sends (Advance State advancing one
  enrolment a run), an unenforced daily cap (Log Send logging one send in
  forty-five), and ignored bounces (one address suppressed per batch). Set
  `queryBatching: 'independently'` on every Postgres node. Prefer it over
  `transaction`: these writes record things that already happened outside the
  database, and an email that was sent cannot be unsent by a rollback.
- **`$itemIndex` does not advance inside a Code node.** A Code node runs once for
  all items, so `$itemIndex` is fixed and `itemMatching($itemIndex)` returns item
  zero on every pass of your loop. It is the documented idiom for *node parameter*
  expressions, which are evaluated per item, and it is wrong everywhere else. In
  pricing it wrote 100 rating results onto one enrolment, so a Camry at 113,000
  miles and a Durango at 73,000 came out with identical prices to the cent. In the
  sender it would have rendered every email in a batch from the first recipient's
  data. Pair by position instead, and throw if the two sides differ in length.
- **A key that is `undefined` is dropped from `queryReplacement`, not sent as
  null.** It shortens the positional array and shifts every parameter after it,
  and Postgres reports `there is no parameter $N`. Build a blank object carrying
  every key the query names and spread it first, so no branch can get the shape
  wrong.
- **Subject lines need merging too, and are easy to forget.** Render Merge Tags
  rewrote the HTML and passed the subject through untouched, so step 1 variant A
  was going to arrive as a literal `{{first_name}}, one thing was missing from
  your file` on the first email of the campaign. Merge the subject with the same
  loop and the same loud failure on leftovers.
- **The service drive is not a customer list.** 13 of the first 132 enrolled were
  fleet rows, PDI entries, a test record, the group's other rooftops, the
  dealership's own staff address, and two rival dealerships. Emailing a competitor
  a pitch signed by the dealer is a phone call nobody wants. Placeholder addresses
  are worse than bounces: `noemail@gmail.com` and `ask@gmail.com` are real
  accounts belonging to strangers, so they cost a complaint rather than a bounce.
  Intake filters the pattern and the 13 are suppressed, but eyeball the first
  cohort of any new rooftop by hand.
- **Names arrive in block capitals**, 129 of the first 132. `properName` in
  Prepare Send recases only when the source is entirely upper case, so a properly
  typed name is left alone and McBride and O'Brien survive.
- **The quote links expire in seven days. The campaign runs sixty.**
  `guided_purchase_link` is a JWT and `quote_link` carries a Clerk sign-in
  token; both are minted with a seven day life every time the quote API is
  called. A link written once at pricing time is dead from email 3 onward, and
  because the cohort is staggered it was already dead for 61 of 150 on email 1.
  Decode the token, store `quote_expires_at`, let pricing re-fetch two days
  before it dies, and let the scheduler refuse to claim a row past it. Only
  `short_link` carries no token, and nobody has yet confirmed where it lands or
  whether it outlives the others. Check this on any new provider: an expiring
  link looks identical to a working one in every preview.
- **Check the copy against the real spread of data, not against one example.**
  Email 5 promised everyone 36 months when only 69 of 148 had that term. The
  same sweep found a RAM 1500 whose model in the DMS is the string "1500" and
  nothing else, so a subject rendered as "1500 math, briefly" for 24 of the
  first 150 people. Pull the distribution of every field the copy leans on
  (`payment_term`, `contract_months`, `coverage_miles`, `vehicle_model`) before
  a first send, and read one rendered email for the ugliest row rather than the
  prettiest.
- **Never state an offer term the quote does not carry.** Email 5 promised
  everyone 36 months; of 148 priced, only 69 are on 36, with 53 on 30, 25 on 18
  and one on 24. The body was already right because it says "up to 36 months",
  which is true. The subject was not. Use `{{payment_term}}` for anything a
  particular customer's quote decides.
- **An active workflow is not a working workflow.** 01 and 05 sat active and green in the
  list for a day while every hourly run failed at its first Postgres node with
  `Connection refused`, description `127.0.0.1:5432`: the credential had never been
  pointed at Supabase, so it was dialling n8n's own container. Nothing in the workflow
  list says this. Before believing a scheduled workflow works, read an execution, and read
  the error's `description` field, which carries the host and port actually dialled.
- **The Code node runner can be down while everything else looks healthy.** Executions sit
  at `running` and fail after exactly 60 seconds with `Task request timed out`. A Set-node
  workflow on the same instance finishes in milliseconds, which is how you tell the two
  apart. Four of the five workflows use Code nodes, so this stops the campaign dead.
- **Never trust a published template you have not checksummed.** Relaying 200 KB of SQL
  drops characters. It has now happened twice, both times taking exactly one
  `&#847;&zwnj;&nbsp;` (18 characters) out of the preheader padding run, on step 3 and
  later on step 7, invisible to review and harmless only by luck. Compare `md5(html)` in
  `vsc_email_template` against `md5sum email/dist/*.html` after **every** publish; they
  must match exactly, and a row 18 bytes short is this bug rather than a copy change.
  Repair by rebuilding the whole run rather than inserting the missing entity, because an
  insert at a character offset lands mid-entity and produces a row of the right length
  that is still wrong:

  ```sql
  update vsc_email_template
  set html = substring(html from 1 for <bytes before the run>)
          || repeat('&#847;&zwnj;&nbsp;', 60)
          || substring(html from strpos(html, E'\n</div>'))
  where dealer_id = 'bob-johnson' and step = <n>;
  ```

  Get the prefix length from the local file, not by counting: find the first occurrence of
  the entity in `email/dist/<n>-*.html` and use its index. Then checksum again.
- **Manual executions started through the API never run.** They stay queued until the
  editor is open in a browser. Publish the workflow and execute in production mode when
  you need a real run from a tool. (A `manualTrigger` throwaway did execute from the API
  and returned real data, so treat this as "expect it to hang", not "it cannot work" —
  check the execution rather than assuming either way.)
- **The marker scan matches the English word, not just the marker.** `scripts/check.mjs`
  flags a dealer file field containing `NEEDS CONFIRMATION|PLACEHOLDER|REPLACE-ME`, case
  insensitively, so a note that merely uses the word *placeholder* in prose reports itself
  as an unconfirmed field. Reword the prose; do not weaken the guard. The same regex over
  the generated workflows is deliberately case **sensitive** for exactly this reason.
- **One rooftop's prose leaks into another's generated SQL.** The engine is shared, so a
  comment naming a dealership and quoting its cohort is emitted verbatim into every other
  dealership's query. It changes no behaviour and it is still wrong: reading one rooftop's
  workflow should tell you about that rooftop. Describe the failure mode, not the store it
  was measured at, and check with a grep for each dealership's name in the other's build.
- **`UPDATE` and `DELETE` through the Supabase MCP time out at 60 seconds; `INSERT` does
  not.** Wrap the write in a data-modifying CTE whose outer statement is an insert:
  `with upd as (update … returning …) insert into <audit table> select … from upd
  returning …`. That also leaves a record of exactly which rows changed. Create the audit
  table in its own call first — a failed batch rolls back the `create table` with it.
- **Back up before mutating a shared production table, in the database.** Name every
  original into a side table (`vsc_name_scrub_backup`) before the write and the change
  stays reversible without a restore. These tables are read by systems outside this repo,
  so "I can re-derive it" is not true of data the DMS no longer sends.
- **The credential names in this repo do not exist in n8n.** `build-workflows.mjs` emits
  `REPLACE_PG_CRED_ID` / `REPLACE_RESEND_CRED_ID` with the friendly names "DriveOne
  Postgres" and "Resend API". No credential by either name exists on the instance. The real
  ones are `postgres` = **Postgres account** `lb0H0xZWFnSnRsBz`, and Resend =
  **Header Auth account 3** `jqlfstqMPbvCL0lK` — one of *three* `httpHeaderAuth`
  credentials, so the name alone will not tell you which. Deploying with the SDK's
  `newCredential("Resend API")` does not resolve to the existing credential, it **creates a
  new empty one**, and the workflow then fails on its first scheduled run with no database
  and no API key. Pass the credential object literally instead —
  `credentials: { postgres: { id: "lb0H0xZWFnSnRsBz", name: "Postgres account" } }` — and
  read the ids off a workflow that is already live and working rather than guessing.
- **A new workflow created through the MCP inherits neither timezone nor error workflow.**
  It comes back with `settings` of just `executionOrder` and `availableInMCP`. A cron of
  `10 8 * * 1` then fires at 08:10 **UTC**, which is 04:10 in New York. Set both explicitly
  with `setWorkflowSettings` (`timezone`, `errorWorkflow`) and read the settings back before
  publishing; the other six workflows carry `America/New_York` and `7e7gFQtQMHZJduxL`.
- **Generating workflow code through `python3 -c "..."` in bash eats `$json`.** The shell
  expands it inside double quotes, so `{{ $json.dealer_id }}` was written out as
  `{{ \.dealer_id }}` and every positional SQL parameter would have come through empty.
  Use a quoted heredoc, or read the generated file back and grep for `$json` before
  deploying.
- **A reporting query fails silently in a way a sending query does not.** If the roll-up
  stops returning a column the composer reads, nothing errors: the email still renders and
  the figure reads 0, and nobody chases a number that looks plausible. `npm run verify`
  therefore asserts that every `r.<field>` the scorecard composer touches is a column the
  query actually names, and that no row claims a metric nothing measures. It was confirmed
  to go red by renaming a column on one side only.
- **A new table is invisible to n8n until it is granted to `vsc_campaign`.** The workflows
  do not connect as `postgres`; they connect as a least-privilege role called
  `vsc_campaign`. A table created through the Supabase MCP is owned by `postgres` and
  carries no grant to it, so the first scheduled run dies on `permission denied for table
  <name>` — and on a weekly job that is a week of silence. After creating one:
  `grant select, insert on table <name> to vsc_campaign;` plus
  `grant usage, select on sequence <name>_id_seq to vsc_campaign;` for a `bigserial`. Grant
  only what the workflow needs: `vsc_email_event` is append-only, so it has insert and
  select and deliberately no update or delete. Check an existing table's grants with
  `select relacl from pg_class where relname = 'vsc_enrollment'` and mirror them.
- **`update-domain` silently no-ops `clickTracking` until a tracking subdomain exists.**
  Two API calls to enable it returned "Domain updated successfully" and the value read back
  `false` both times. The cause was not a broken API: Resend rewrites links through a
  tracking domain, and with none configured there is nowhere for the flag to point, so it
  is accepted and dropped. Create the tracking subdomain first (dashboard: Domains -> the
  domain -> Enable Tracking), which sets the flag as a side effect. Either way the lesson
  holds: **read a Resend domain setting back after writing it**, because the success
  message is not evidence. `update-webhook` does persist correctly.
- **Scheduling spreads across PEOPLE, inside the day, and the hour is the part that
  matters.** The day snapping was always right; the clock was not. Every advance wrote the
  same constant 14:00 UTC, so a cohort arrived as one block: 29 live rows sat at exactly
  Tue 13 Oct 10:00, the whole weekend backlog pointed at one hour of one morning. Fixed on
  10 Oct 2026. `02` now picks an hour and minute per CONTACT from `SAFE_UTC_HOURS`, the
  hours inside the local window under BOTH daylight saving offsets, derived in the
  generator from `sending.hours` and `sending.timezone` so it cannot drift from the gate.
  For Ferrario that is 14, 15, 18, 19, 20 UTC. **Seed it on the contact alone, never on the
  step**: per step spreads the cohort equally well and breaks the cadence, because a
  contact whose step 2 lands at 20:00 and step 3 at 14:00 three days later is 2.75 days
  apart, under the three day minimum. `01` deals new rows onto precomputed future slots on
  window days instead of `next_send_at = now()`, so a cohort raise ramps by construction
  rather than queueing the whole increment into the next window. `sending.newEnrolmentsPerDay`
  sets the rate, default 20.
- **Check the hour histogram, not the daily total.** Every existing check passed while 29
  rows shared one timestamp: the per-person gap was right, the cadence was right, the daily
  total was right. Only the hour showed it. After any cohort change, or any week something
  looks lumpy:
  `select date_trunc('hour', next_send_at), count(*) from vsc_enrollment where dealer_id =
  '<id>' and status = 'active' group by 1 order by 1;`
  `npm run verify` now owns this too: it runs a 90 person cohort through the real Prepare
  Send code and fails if they land on fewer than three distinct hours, or if any one hour
  takes more than a third of them.
- **04 was mute because the DEPLOYED copy read `$env`, not because the variable was wrong.**
  Diagnosed 10 Oct 2026 by firing a real failure rather than reading config. The live
  `Alert Slack` node had `url: {{ $env.SLACK_ALERT_WEBHOOK }}`; n8n Cloud sets
  `N8N_BLOCK_ENV_ACCESS_IN_NODE`, so the expression died with "access to env vars denied"
  before any request left the box. **No value in that variable could ever have worked**, so
  the long-held "the webhook got truncated on paste" theory was wrong, and a whole round of
  re-pasting the URL fixed nothing. The generator has warned about `$env` at the top of the
  file since before this was deployed and has always emitted `$vars`: the repo was right and
  the deployment had simply never been redeployed. Fixed by setting the node back to
  `$vars` and publishing.
- **Config read from the dealer file is `$vars`, never `$env`.** `$env` is blocked on n8n
  Cloud, and it fails as a *silent* expression error on the node, not as a visible
  misconfiguration.
- **Prove an alert path by causing a real failure, never by reading the config.** Error
  workflows fire on PRODUCTION executions only, so a manual run proves nothing. The recipe:
  a throwaway workflow with a Webhook trigger and a Code node that throws, its
  `errorWorkflow` set to 04, published, then executed with `executionMode: "production"`.
  Check 04's own execution: `status: success` and the Alert Slack node returning `"ok"` is
  Slack confirming receipt. Unpublish and archive the throwaway afterwards. The egress proxy
  in this environment blocks `*.app.n8n.cloud`, so the webhook cannot be curled from here;
  drive it through `execute_workflow` instead.

## Workflow 08, the sales alert

Posts every completed VSC sale to the Slack channel within ten minutes, across
ALL partners, flagging the ones this campaign drove. Added 11 Oct 2026.

**The source of truth is `quotes.payment_status = 'completed'`.** Two obvious
alternatives were checked first and both would have produced a channel that
never speaks: `transactions` is **empty** (0 rows, despite 280 sales), and
`vsc_enrollment.exit_reason` only becomes `'purchased'` if a `vsc.purchased`
event reaches workflow 03, which has never fired. A quote flipping to completed
is the only place money is actually recorded.

**Scoped to THIS CAMPAIGN'S rooftops, by partner id.** The claim takes
`q.partner_id = any(array[...])`, built from every `brand/dealers/*.json` whose
`campaign.live` is `true`, plus any quote tied to an enrolment. Today that is
**Ferrario Ford alone**; Bob Johnson is next and is `live: false` until he is.
Attribution is shown on top of that: a sale is campaign-driven when its quote is
the quote an enrolment was priced from (`vsc_enrollment.quote_id = quotes.id`),
and those lines carry an envelope.

> **The scope was wrong twice. Read this before changing it a third time.**
>
> **Attempt 1, every completed sale on the platform.** The reasoning written
> down at the time was that Ferrario had sold nothing yet, so a scoped alert
> would be silent with no way to tell working from broken — which trades the
> channel's meaning for convenience in testing it, and that was not a trade to
> make. **278 of the 280 completed sales are BHPH across 26 stores.** The first
> live message put a 321 Drive sale, a buy-here-pay-here account, in front of
> the service drive team.
>
> **Attempt 2, `partner_type like 'service-drive%'`.** Wrong too, just less
> visibly: **nine** partners carry a service-drive type — LYNX Automotive (the
> only one with sales), Empire Toyota, Mark Allen Tulsa, Arizona Suspension
> Specialist, NextGen Car Care, Sensible Sales and Leasing, DriveOne Direct,
> Bob Johnson and Ferrario. `partner_type` describes a kind of business. It says
> nothing about whether we run that store's follow-up, and the channel is for
> the rooftops this campaign actually sends for.
>
> **Attempt 3 that was proposed and checked, MetricBridge's own
> classification.** The reasonable objection is that the MCP already identifies
> partners as BHPH or service drive, so why keep a roster by hand. Checked on
> 11 Oct 2026: `get_dealers(source: 'elevate_service_drive')` returns **11
> dealers, all `status: approved`** — Arizona Suspension Specialist, NextGen Car
> Care, Select Eurocars, Empire Toyota, DriveOne Direct, Mark Allen Tulsa, LYNX
> Automotive, Ferrario Ford, Towns Auto Sales, Bob Johnson Auto, Sensible Sales
> and Leasing. We run the follow-up for one of them. It is the same answer as
> `partner_type` because it is the same fact, synced: a business classification,
> not a statement about whose email we send.
>
> It is also a **copy, and it lags**. Select Eurocars and Towns Auto Sales both
> read `bhph` in Supabase today but still sit under `elevate_service_drive` in
> MetricBridge, `synced_at` 29 Sep and 17 Apr against 11 Oct for the rest. So
> that list would put two buy-here-pay-here stores in the service drive channel
> until the sync catches up. Check `synced_at` before trusting any MetricBridge
> row as current, and prefer Supabase when the two disagree about a fact
> Supabase owns.
>
> **So the roster is explicit, and `campaign.live` in the dealer file is the one
> switch.** A rooftop is in the channel when its file says live and its
> `supabase.partner_id` is in the built query. Do not re-derive it from the
> database or from MetricBridge; neither has a column that means "we run this
> one", because that fact lives here, not there.
>
> **08 is shared and deployed once, so the ids are baked into its SQL at build
> time.** Flipping `campaign.live` and not rebuilding makes the flag a lie.
> `node n8n/verify.mjs <dealer>` fails with *"X is campaign.live but its partner
> id is not in the built query"* for exactly that, and fails the other way too
> if a non-live rooftop's id is in there. The build also refuses outright if a
> live rooftop has no `supabase.partner_id`, because that rooftop would
> otherwise drop out of the roster silently.
>
> **The filter belongs in the `fresh` CTE, where rows are claimed**, not in the
> final select. Claiming an out-of-scope sale and then declining to post it
> would spend the `limit 25` on rows nobody wants and bury them in the
> announce-once ledger, so widening the scope later would silently skip them.
>
> **A quiet channel is the correct output when there is nothing to say.** To
> prove the path works, run the workflow and read the execution, or un-claim one
> real in-scope sale. Do not widen what the channel means in order to see it
> speak.

**`vsc_sale_announced` is the announce-once ledger.** The insert IS the claim:
08 inserts, then announces only the rows its own insert won, so two sweeps
racing cannot double-post and a crash costs one missed message rather than a
channel that repeats forever. **Seed it with every already-completed quote if it
is ever rebuilt**, or the channel gets 280 messages at once.
- **A GRANT is only half the access. RLS is the other half, and it fails
  silently.** 08's first live message read "Dealer not recorded" even though
  every completed quote has a matching partner. `grant select on partners` had
  cleared the `permission denied` error, and then row level security returned
  zero rows: `partners` carried one policy, scoped to a Clerk JWT, and the
  workflow role has no JWT. The permission error is loud; the RLS filter is a
  plausible-looking empty join. Every source table the workflows read needs BOTH
  `grant select ... to vsc_campaign` AND a policy
  `create policy vsc_campaign_read on <table> for select to vsc_campaign using (true);`
  — `quotes`, `customers` and `customer_vehicles` already had one, which is why
  intake worked and this did not. Check with
  `select tablename, policyname, roles from pg_policies where tablename = '<t>'`.
- **Recase anything that comes from the DMS before a human reads it.** 08's
  first message said "Tonya M  Pyle" and "2019 FORD Fusion": block capitals and
  padded spaces, the same defect the email renderer already handles. Reuse the
  `properName` rule, collapse whitespace, and keep makes of three characters or
  fewer in capitals so GMC and BMW survive. **Dealer names need their own rule,
  not `properName`:** they shout too ("112 AUTO SALES") but they carry company
  suffixes, and `properName` turns "ALPHA AUTO GROUP LLC" into "Alpha Auto Group
  Llc", which reads as a typo on the one line everybody actually looks at. Use
  `bizName`, which recases word by word and leaves `KEEP_UPPER` tokens and any
  one or two letter token alone.
- **`partners.business_name` is the dealer. The contract number is not.**
  `quotes.dealership_id` is null on every row, `partners.group_id` is unset, and
  `partner_type` on the current sellers is `bhph`, so `business_name` is the
  only name there is. Do not read a store out of `contract_number`: the `ELKOV`
  prefix is the **administrator's numbering series**, and I reported a 321 Drive
  sale as an Elko Volkswagen sale by assuming otherwise. `verify.mjs` now fails
  any query that aliases something off `contract_number` as the dealer.
- **Carry `has_partner` so a missing name accuses the right thing.** A quote
  with no partner and a partner row that would not read look identical in the
  output — both are null after the left join — and have nothing in common as
  causes. The old single fallback said "Dealer not recorded", which pointed at
  the quote when the fault was a read permission, and that cost a day. 08 now
  selects `q.partner_id is not null as has_partner` and prints either
  "dealer name unreadable (partners read permission)" or "no dealer on this
  quote", both with a warning sign.
- **Attribution names the store, never the slug.** The campaign line used to
  print `vsc_enrollment.dealer_id` raw, so it read `ferrario-ford` in front of
  the client. The generator now inlines a slug to display-name map built from
  **every** `brand/dealers/*.json`, not just the rooftop being built, because 08
  is shared across rooftops and deployed once. Add a dealer file and the map
  picks it up on the next build; forget to rebuild 08 and that rooftop's sales
  show a slug.
- **To re-announce a sale** (to test, or because a message went out wrong),
  delete its row from `vsc_sale_announced` and run 08 in `production` mode.
  A bare `DELETE` through the Supabase MCP stalls at 60s, so wrap it and make
  the outer statement an INSERT that inserts nothing:
  `with gone as (delete from vsc_sale_announced where quote_id = (...) returning quote_id) insert into vsc_sale_announced (quote_id) select quote_id from gone where false returning quote_id;`
  Do not push a filler row into `vsc_respread_audit` to satisfy the
  insert-outer rule; that table means something. Check
  `count(*)` of unannounced completed quotes before running, or the sweep posts
  more than you intended.

## SMS and MMS (workflows 09, 10 and 11)

Two pieces, and keeping them apart is the point. **09 is the shared send layer**
and decides whether a message is allowed to leave. **10 is this campaign's
nurture** and decides who gets what. 10 asks; 09 answers; 09's answer is the one
that counts.

### Workflow 10, the unsold nurture

**The audience is the UNSOLD** — the same enrolled service customers the emails
go to, who have not bought. The claim says so twice: `status = 'active'` is the
normal exit, and `q.payment_status <> 'completed'` catches a purchase that has
not yet been processed into an exit, which would otherwise text somebody to
congratulate them on not buying.

**It is sent as the DEALERSHIP, never as DriveOne.** These are Ferrario's
customers; a text from "DriveOne" about a car they serviced at Ferrario reads as
a leak, not a campaign. Sendblue sends from a plain number with no branded
sender ID, so **naming the store in the opening words IS the branding** — and it
is also what stops an unknown number from reading as spam. `verify.mjs` fails
any body that does not name the dealer in its first 40 characters, or that says
"DriveOne" at all. Until each rooftop has its own Sendblue number, that opening
is all the branding there is; a number per rooftop is the real fix.

**Three texts against ten emails, on purpose.** Mirroring the email cadence
would mean ten texts in sixty days, which earns opt-outs, carrier filtering, and
a dealer asking what we are doing to their customers. Copy lives in
`email/copy/campaign.json` under `sms`, beside the emails:

| Step | Day | Reinforces | Channel |
|---|---|---|---|
| 1 | 5 | the day-3 repair-math email | **MMS**, dealer logo |
| 2 | 21 | the day-18 payment-plan email, the strongest lever | SMS |
| 3 | 50 | the day-48 eligibility-window email, then stop | SMS |

Each sits two or three days AFTER the email whose argument it reinforces, so it
lands as a nudge on something already said rather than a new pitch.

**Step 1 is the only MMS, and it earns the cost.** A first text from an unknown
number is the one most likely to be read as spam, and the store's own logo
rendering above the message is what makes it visibly the dealership. Later
messages are plain SMS: the number is recognised by then, and a logo on every
text is just a bigger bill.

- **The due step is the HIGHEST one owed, never the next one.** The obvious
  implementation picks "the next unsent step whose day has passed", which for
  anyone enrolled late, or paused and resumed, means step 1 today, step 2
  tomorrow, step 3 the day after: **three texts in three days to someone who has
  had none.** On email that is clumsy; on SMS it is an opt-out and a carrier
  complaint. Taking the highest makes a late joiner land where the sequence
  actually is. `verify.mjs` runs the real node code over a 55-day-old enrolment
  and fails if it produces more than one text or picks step 1.
- **Bodies must fit one segment.** A plain SMS over 160 characters is silently
  split and billed as two, and nothing downstream complains, so the first sign
  is the bill. The check measures against **`Grand Cherokee`**, the longest model
  in the live cohort, not a convenient short one: that eight-character
  difference is exactly what pushed message 3 over. MMS is exempt.
- **Opt-out rides on the first and last message.** CTIA wants it on the first
  plus periodic reminders; with three messages that is the first and the last.
- **Incomplete rows are dropped, not sent with a hole.** Every body names the
  vehicle, quotes a price and ends in a link. The SQL filters nulls, but an
  empty string passes `is not null`, and the renderer is what composes the
  words, so it re-checks all three. This was a real gap caught by the check
  rather than by reading the code.
- **One daily pass**, not the hourly cadence the email scheduler runs. Three
  messages over sixty days means a daily sweep is ample, and it keeps the
  cohort's texts in one predictable slot instead of trickling all day.

### Workflow 11, the inbound and STOP sweep

Shared like 09. **POLLS `GET /api/v2/messages` every ten minutes rather than
waiting on a webhook, and that is an upgrade, not a workaround.**

A missed webhook is a missed STOP, and a missed STOP is the one failure here
with a statutory price on it. Deliveries get dropped, retried badly, or quietly
pointed at a stale URL, and nothing tells you. A sweep is self-healing: a failed
run is re-read by the next one, and because `sms_suppression` is keyed on the
phone with `on conflict do nothing`, re-processing is a no-op by construction.
At three texts per person over sixty days the cost is nothing.

It runs **around the clock**, unlike every other workflow here. Opt-outs do not
respect the send window.

- **`is_outbound` is the only direction flag.** `true` becomes a delivery-status
  update matched on `message_handle`; `false` is a customer message. Anything
  else — absent, null — is left alone rather than guessed at.
- **Resolving WHOSE number sent an inbound is the subtle part, and the first
  version was wrong.** It took "whichever number is not one of ours", built from
  `smsFromNumber` across the dealer files. That set is EMPTY until a rooftop has
  its own number, which made every opt-out ambiguous and would have suppressed
  **nobody** — a STOP handler that silently honours nothing, which looks exactly
  like a quiet week. It now reads `from_number` as the sender, which is the
  ordinary reading of the schema, falling back to `number` when `from_number` is
  one of ours. Where it genuinely cannot tell, the row is emitted as
  `stop_ambiguous` for a human rather than acted on: being noisy about an
  unclear opt-out is cheap, mishandling one is not.
- **Opt-out keywords match the WHOLE trimmed message, never as a substring.**
  "please do not stop sending these, they are useful" must not opt that person
  out, and "can you stop by the shop tomorrow" is a service enquiry. `verify.mjs`
  removes the regex anchors and fails if either slips through.
- **A STOP revokes the consent row as well as suppressing**, so the record says
  why rather than leaving a live consent sitting beside a suppression.
- **Real replies are kept, not dropped.** Somebody has to read "how much for two
  years?".

### Workflow 09, the shared send layer

Added 13 Oct 2026. **Shared across campaigns on purpose**, which is why its
tables are NOT prefixed `vsc_`: the service drive follow-up and the
sold-customer nurture both send through it, and the one property that matters
most is that **a STOP from any message stops every campaign.** Two per-campaign
suppression lists is a compliance accident waiting to happen.

**It contains no cadence and no copy.** It decides whether a given message is
allowed to leave, and sends it if so. What to say and when belongs to the
campaign that calls it, as a sub-workflow.

**Tables.** `sms_consent` (one live row per customer per phone; `revoked_at`
keeps history), `sms_suppression` (keyed on the PHONE, not the customer, not
the campaign), `phone_line_type`, `sms_send_log` (mirrors `vsc_send_log`;
`media_url` present means MMS).

> **`customers.id` is an INTEGER.** Only `partners.id` and `quotes.id` are uuid.
> `quotes.customer_id` is the integer that joins to it. `customers` also carries
> `customer_uuid` and `uuid`, and neither is what anything joins on. Assuming
> uuid here cost a schema correction.

**The gate is the INSERT, not a chain of If nodes.** A send happens only off a
row the insert returned, the HTTP node is fed by the insert and nothing else, so
there is no node ordering that sends first and checks second and no later branch
that can skip a check. The conditions, in the order they outrank each other:

1. **Suppression beats consent, always.** Someone who replied STOP is done
   whatever any form says. Revoking consent needs no reason and no paperwork.
2. **A live `sms_consent` row for that number.**
3. **`phone_line_type = 'mobile'`.** Unknown counts as not mobile. A text to a
   landline does not fail loudly, it just never arrives.
4. **Quiet hours 8am–9pm** in the recipient's local time, passed in per rooftop.
   We hold a state for 1 of 90 Ferrario customers, so the dealer timezone is the
   proxy — sound, because these are a local store's own service customers.
5. **One message per person per campaign per day**, enforced here rather than in
   the calling campaign, because two campaigns each obeying their own cap is how
   somebody gets two texts in a morning.

**Consent basis on file (Ryan, 13 Oct 2026):** Ferrario obtains written consent
on the forms the customer signs in sales and service; DriveOne sends as their
agent under a written agreement with the dealer. 90 rows recorded with
`basis = 'dealer_form'`. **`obtained_at` is deliberately NULL** — the dated
signed form is held at the store, and inventing a date here would be worse than
admitting we do not hold it. If a specific consent is ever challenged, the form
comes from Ferrario.

- **`verify.mjs` asserts the shape, not the vocabulary.** It fails if any gate
  is removed, if the Sendblue node is fed by anything other than the gate, if
  credentials are not read from `$vars`, or if a secret looks hardcoded.
  **Anchor every table name with `\b`:** renaming the table to
  `sms_suppression_DISABLED` originally left the check GREEN, because the
  pattern matched the prefix. A check that passes on a disabled gate is worse
  than no check, because it is what people trust instead of looking. All three
  mutations were re-tested after the fix.
- **A failed send updates the row the gate wrote.** Leaving it at `gated_ok`
  would claim a send that never happened AND let the daily cap block the retry.
  The HTTP error output is index 1; `connect()` only wires index 0, so it is
  attached explicitly after the file is written.
- **Sendblue API, confirmed from the vendor's own examples 13 Oct 2026.**
  `POST https://api.sendblue.co/api/send-message`, headers `sb-api-key-id` and
  `sb-api-secret-key`.
  > **The host is `api.sendblue.CO`, not `.com`.** This was built against `.com`
  > from a web search that had it wrong, which would have failed every send
  > against a host we do not control. Do not "correct" it back.

  Send body: `number` (the recipient), `from_number`, `content`, `media_url`,
  `status_callback`, plus `send_style` / `seat_id` / `pre_reply_override` which
  this campaign does not use. Empty keys are OMITTED rather than sent as null.

  **`from_number` is the dealer-branding lever**, and it is why
  `sending.smsFromNumber` exists per rooftop. Sendblue has no branded sender ID,
  so on one shared number every store texts from the same unknown digits. A
  number per rooftop makes the text genuinely come from the dealership, and it
  is what a customer saves to their contacts and replies to. Null today.

  The message object carries `is_outbound`, `content`, `from_number`, `number`,
  `message_handle`, `status`, `error_code` / `error_message`, `date_created`,
  `media_url`. `message_handle` is what `sms_send_log.provider_message_id`
  stores.
- **There is no Sendblue MCP** in the connector directory, and it would be the
  wrong mechanism anyway: an MCP is a tool *Claude* calls in a conversation, and
  the campaign has to send unattended from n8n. An MCP would only be useful for
  testing sends and reading replies by hand.
- **There is no Sendblue NODE in n8n either, and the near-miss is dangerous.**
  Searching n8n for "sendblue" returns **`n8n-nodes-base.sendInBlue`, which is
  Brevo** — formerly SendinBlue, a French email platform, an entirely different
  company. Wiring it up would authenticate against the wrong vendor and send
  nothing. The other hits are Twilio and `seven`. HTTP Request is correct here:
  n8n's own guidance is to use it when no dedicated node exists, which is the
  case. **The hardening is not in a node** — it is the gate living inside the
  INSERT, the checks in `verify.mjs`, and the HTTP node's error output wired to
  a status correction. A dedicated node would add nothing to any of that.
- **`docs.sendblue.com` is BLOCKED by this environment's network policy** (the
  proxy answers 403 to CONNECT), so the API shape here came from the published
  spec rather than the vendor's own docs, and **it is v1**. If you need the docs
  read from inside a session, add that host under Allowed domains in the
  environment's Network access settings.
- **v2 is unconfirmed.** Ryan pointed at `docs.sendblue.com/api-v2` on 13 Oct
  2026, which implies the v1 shape built here may be superseded. What actually
  needs checking against v2, in order of how much it matters:
  1. **The inbound webhook contract** — the payload for an inbound reply and for
     a delivery-status callback. This is the compliance-critical one and the
     reason the STOP handler is not built yet.
  2. Whether Sendblue **auto-suppresses on STOP** at its end. Even if it does,
     the event still has to write `sms_suppression` here, or workflow 10 keeps
     selecting that person forever and the sold-customer nurture, which is a
     different campaign on the same number, never learns they opted out.
  3. The send endpoint path, auth header names, and whether `media_url` is still
     how MMS is attached.

**Still required before anything can send:**
1. A Sendblue account, and `SENDBLUE_API_KEY_ID` / `SENDBLUE_API_SECRET` set as
   n8n **`$vars`** (never `$env` — blocked inside nodes on Cloud).
2. **Line-type lookup for all 90 numbers.** 0 are classified, and the gate
   treats unknown as not mobile, so today the layer correctly sends nothing.
3. Workflow 10's `Send Each` node carries `REPLACE_SMS_SEND_WF_ID`, which has to
   become 09's real workflow id at deploy time, the same way `REPLACE_PG_CRED_ID`
   does. 10 will run, find due texts, and then fail at the handoff without it.
4. Import and activate **09, 10 and 11**. None is deployed; all three exist only
   in `n8n/workflows/<dealer>/`.
5. Confirm the two **unverified** assumptions in 11 on its first live run: that
   `GET /api/v2/messages` takes the same auth headers as the send endpoint, and
   what its query parameters are. It currently reads the recent page and filters
   in code, with no cursor, because the pagination parameters are not documented
   anywhere we can reach. Fine at one rooftop; add the cursor before several.

**Order matters.** 09 before 10, because 10 calls it. **11 live and confirmed
working before either is enabled**, because a campaign that can text but cannot
be told to stop is the one failure mode with a statutory price on it.

### The first live test, in four steps

The text goes **to your own mobile**, from the Sendblue number. You then reply
**from your mobile**. The reply is the part under test; the send is just how you
get something to reply to. Needs the account, a provisioned number, and the keys
in `$vars` first.

**1. Prove the gate refuses you.** Run 09 manually with your own mobile in the
input. It must do nothing: you have no consent row and your number is not
classified. A text arriving at this step means the gate is not in the path, and
nothing else should be enabled until that is understood.

**2. Add yourself, deliberately.** `customer_id` has no foreign key, so `0` is
the sentinel for an internal test row — it is not a real customer and should not
look like one.

```sql
insert into sms_consent (customer_id, phone_e164, basis, basis_detail, recorded_by)
values (0, '+1YOURMOBILE', 'web_optin',
        'INTERNAL TEST ROW, not a customer. Delete after the STOP test.',
        'ryan@insureify.ai')
on conflict do nothing;

insert into phone_line_type (phone_e164, line_type, source)
values ('+1YOURMOBILE', 'mobile', 'manual, internal test')
on conflict (phone_e164) do update set line_type = 'mobile';
```

Run 09 again. The text should arrive, and `sms_send_log` should hold a row with
a `provider_message_id`.

**3. Reply STOP from your mobile.** Within ten minutes the 11 sweep should
produce a row in `sms_suppression` with `reason = 'stop'`, and the `sms_consent`
row should read `revoked_at` set with `revoked_reason = 'replied STOP'`. If
`sms_send_log` also shows an updated `status`, the delivery-status path works
too.

**4. Prove the STOP is honoured — this is the step that actually matters.**
Run 09 a third time with the same number. It must refuse. Steps 1 to 3 only show
the parts work; step 4 shows the loop is closed, which is the whole point.

Then clean up. A bare `DELETE` through the Supabase MCP stalls, so wrap it with
an INSERT that inserts nothing:

```sql
with gone as (
  delete from sms_suppression where phone_e164 = '+1YOURMOBILE' returning phone_e164
)
insert into sms_suppression (phone_e164, reason)
select phone_e164, 'x' from gone where false returning phone_e164;
```

Leave the consent row revoked rather than deleting it: it is an accurate record
of what happened, and re-running the test later should start from a revoked
state anyway.

**12 Nov 2026, MONTHLY DEALER REPORT.** A dealer-facing program report lives
at `reports/ferrario-ford/program-report-2026-11.html` (published artifact
https://claude.ai/artifact/WCXBksKfHQsAa7cxuXqeeN; aggregates only, no
customer data). It opens with the camera provenance section (Captured's
10,256 emailed, 832 plate reads, 165 vehicles on the lot, then the recall and
drive-by buckets) and runs large to small, trimmed to what the dealer acts on.
The scheduled task "Ferrario monthly dealer report" refreshes it on the 1st of
each month; recipe in `references/monthly-dealer-report.md`.
