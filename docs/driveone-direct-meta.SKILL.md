---
name: driveone-direct-meta
description: Build, review, and optimize Facebook/Instagram ads for DriveOne Direct, the DTC vehicle service contract brand at driveonedirect.com. Use for anything on Meta ads for DriveOne Direct — creating campaigns, writing ad copy, refreshing creative, checking performance, or answering what is live. Carries the live account and pixel IDs, the approved design system, the confirmed offer facts, the compliance rules, and the Red Bull copy register. Do NOT use for the DriveOne dealership/B2B track (driveonenow.com) or DriveOne Service — see driveone-workflow for those.
---

# DriveOne Direct on Meta

The DTC side of the business. Car owners buy a vehicle service contract directly at
**driveonedirect.com**, with no dealership and no finance office in the middle.

## Scope rule (get this wrong and everything is wrong)

**DriveOne Direct only.** Not DriveOne dealer/B2B (driveonenow.com), not DriveOne Service.
Never mix the two tracks' ad accounts, audiences, pixels, conversions, or copy. Ryan corrects
this distinction quickly, so name the brand "DriveOne Direct" in full in campaign names.

## Live IDs

| Thing | Value |
|---|---|
| Meta ad account | `833315373680570` |
| Meta pixel | `925372106600745` "Drive One Direct Pixel" |
| Landing page | https://driveonedirect.com |
| Google Ads (separate track) | DTC `4398312613`, dealer `1151526992` |
| Instagram account | `17841444879230899` `@drive_one_dx`, linked to the Drive One Direct Page |

**Live campaigns (27 Aug 2026):**

| Campaign | ID | Placements | Budget |
|---|---|---|---|
| TOF Prospecting (OLD) | `120248438101950575` | automatic, in practice Facebook junk | $50/day CBO, LINK_CLICKS. **Retire once the FB rebuild launches.** |
| TOF Prospecting **IG** | `120248577865220575` | Instagram `stream` only | $50/day, LANDING_PAGE_VIEWS, **ACTIVE 27 Aug** |
| TOF Prospecting **FB** | `120248591880460575` | Facebook `feed` + `marketplace` | $50/day, LANDING_PAGE_VIEWS, **PAUSED, built 28 Aug** |

Ad sets: IG `120248577865530575` (IGC12, IGC11, IGC13, IGC16), FB `120248591880670575`
(FBC3, FBC12, FBC4B, FBC13).

**Instagram day one (27 to 28 Aug): $28.49 of $50 spent, 2,815 impressions, 1.39% CTR, $0.73 CPC,
no disapprovals, 0 Leads on 39 clicks.** Against the old Facebook campaign's $6.40/day, that is the
placement lock plus LANDING_PAGE_VIEWS doing their job. Tracking verified in the destination URL.
Watch: Meta put 68% of spend on IGC11 within a day while IGC13 posted a better CTR on a fifth of
the impressions.

**Never add an Instagram ad set to the Facebook CBO campaign.** CBO always funds the cheapest ad
set, Instagram inventory is many times the price of Facebook Reels Overlay, and the IG ad set will
be starved exactly the way C16 was. Instagram gets its own campaign or it gets nothing.

**Before assuming anything about state, check it.** Pixel fire status, custom conversions,
Page linkage, and what is running all change. `get_meta_campaign_performance`,
`list_meta_campaigns`, `list_meta_pixels`, `get_meta_pixel_stats`.

Current-state notes live in the Notion page **"Meta Build State — DriveOne Direct (live)"**
under DriveOne → Facebook Ads. Read it first; it is the source of truth.

**Account gotcha, confirmed 7 Sep 2026: pass `ad_account_id` explicitly on every Adspirer call.**
The Adspirer default account is `564668939074102` ("MyFamilyInsurance"), which is not DriveOne.
Every DriveOne Direct campaign, ad set, pixel and custom audience lives on `833315373680570`.
Calling `list_meta_custom_audiences` without the account id returns "0 audiences", which reads
like the audience was deleted. It was not. It is on the other account.

**State as of 14 Dec 2026: THE SPEND IS NOT PRODUCING QUOTES. Evidence, not argument.**

**November splits into a clean natural experiment**: ads ran 1 to 11 Nov, then stopped for 19 days.
Same month, same site:

| Period | Spend | Quotes | Per day |
|---|---|---|---|
| 1 to 11 Nov | **$1,000** | 19 | **1.73** |
| 12 to 30 Nov | **$0** | 46 | **2.42** |

**40% more quotes per day with the ads off.** This matches Meta's own zero-conversion attribution
from a completely independent direction. Caveats stated to Ryan: click-to-quote lag could put some
of the 46 in the dark window (19 days is too long for lag to explain most of it); the counts are
19 and 46, not thousands; and they sum three short of the monthly total on date-filter boundaries.
What makes it credible is the DIRECTION: the overall trend is downward, so the later period should
have been weaker and was stronger.

**RECOMMENDATION CHANGED 14 Dec.** Three months were spent arguing placements, Reels versus
Instagram. The prior question is **whether this $1,000/month should go to Meta at all.** Advice
given: stop resetting the cap in January, watch quotes for a month with no Meta spend, and put the
money against the 13,000-person retargeting list that has never been used. The rebuilt Facebook
campaign answer is now **no**, not "launch it instead".

**Quote trend:** Oct 96 (3.10/day), Nov 68 (2.27), Dec to date 12 (0.92), last 7 days 5 (0.71).
Down 70% on October. **Confound now live:** mid-December is a genuine holiday lull, flagged on
23 Nov as the thing to watch, so the December fall is partly seasonal and cannot be separated
until mid January. Treat Oct-to-Nov as established, December as partly seasonal.

**The cap, third consecutive run exact to the cent.** 1 to 9 Dec: $141.98, $159.07, $138.75,
$131.12, $129.07, $101.75, $97.81, $100.41, **$0.04** = exactly $1,000.00. A 7 Dec prediction of
"dark on 8 Dec" held within a day (full day on the 8th, died on the 9th).
**Overspend refined: it front-loads, it does not persist.** First five days ~$140/day, last three
~$100, whole run $125/day. October behaved the same, November did not; two of three is not a rule,
so do not theorise. **The daily budget barely matters: every run ends at $1,000 and lasts 9 to 11
days.**

**The Adspirer allowance rebilled automatically around 9 Dec** (calls work again after being
refused on 7 Dec), so a second paid block of up to 7,200 is running. Metricbridge quote counts cost
nothing, so the weekly check survives regardless.

**7 Dec 2026, IMPORTANT: real quote counts are reachable. Use them, not the pixel.**

**DTC quotes live in Metricbridge under source `kovara`.** Identify it by contract numbers like
`DTCV0101003`, real `contract_price` values, `organization_id` set and `partner_id` null; records
sync within minutes of creation. `mcp__Metricbridge_MCP__get_quotes` with `source="kovara"` plus a
date range and `limit=1` returns a `total`, which is a whole-period count for one cheap call. **It
costs no Adspirer quota**, which matters permanently now that the annual allowance is exhausted.

| Period | Quotes | Per day |
|---|---|---|
| October | 96 | 3.10 |
| November | 68 | 2.27 |
| 1 to 6 Dec | 7 | **1.17** |

**Quotes are down about 62% since October.** The Meta pixel independently put quote starts down
about two thirds. **Two unrelated systems agreeing closes the demand question**: the decline is
real, not a measurement artefact.

**Method lesson, the most expensive one on this engagement.** For three weeks the open-items list
led with "check your own analytics, only you can settle this", while a quote system of record was
reachable from here the whole time and answered it better than the pixel ever could. The
conclusion was right and the route was slow, and it pushed work onto Ryan that did not need to be
his. **Before asking the user to go and look something up, check whether a connected system
already holds the answer.**

**Do NOT confuse the sources.** `elevate_service_drive` is the DEALER track, not DriveOne Direct;
it carries thousands of `vehicle_added` records and is a different business. Flagged separately on
7 Dec: it holds **no records dated after 19 Nov** despite syncing daily, so either that channel
stopped or its ingest is stuck while reporting success.

**State as of 7 Dec 2026: demand problem confirmed. Overspend back. Reporting quota exhausted.**

**Adspirer's annual allowance is exhausted** (100%, 8 calls left on 7 Dec, down from 120 the week
before while this check used 5). Something else on the account consumes ~110/week. **Overage
billing is ON**, so the ceiling lifts to 7,200 paid calls 48 hours after exhaustion. Flagged to
Ryan as the one open item with a direct cost. **Budget 3 or 4 calls per check from now on**, in
priority order: live campaign details, daily spend series, pixel Sunday sample, compliance.

**Cap reset again: delivery resumed 1 Dec**, as it did on 1 Oct and 1 Nov. Someone resets $1,000
roughly monthly.

**The overspend is back.** Oct averaged $152/day, Nov $99.43 (declared resolved 9 Nov), **1 to 6
Dec averaged $133.45** against the $100 budget. $800.71 over six days. Prediction made 7 Dec: dark
on 8 Dec with a part-day stub.

**THE HEADLINE FINDING, and a correction to how it was framed.** For weeks the standing line was
that quote starts are "flat at 0 to 7 a Sunday in every condition". That quoted a RANGE while the
TOTALS were falling:

| Period | Quote starts | Per Sunday |
|---|---|---|
| Four Sundays in Oct | 5, 3, 7, 6 = **21** | 5.25 |
| Six Sundays since | 0, 6, 0, 4, 0, 0 = **10** | 1.67 |

Quote starts have fallen about two thirds, **roughly in proportion to traffic**. **Cleanest
statement: the conversion rate is broadly unchanged and the volume has fallen by about two thirds.
It is a demand problem, not a measurement puzzle.** Watch totals, never ranges.

**Like-for-like with ads running both times, 434 (4 Oct) has become 161 (6 Dec).** Ads roughly
double traffic (161 on against 74 to 92 off) but the underlying level has more than halved.
**Seasonality looks unlikely:** Thanksgiving weekend read mid-band (80, not lowest) and early
December read 161, the highest in a month.

**Since 1 Nov: $1,800 spent, zero quotes, zero sales.** The only recorded conversion remains one
Messenger thread opening.

**State as of 30 Nov 2026: 19 days dark. Traffic settled at the lower level.**

Nothing delivered since 11 Nov. Cap not reset, campaign state unchanged for three weeks.

**The step-down is settled: 74, 92, 80 across three consecutive Sundays.** Traffic fell from
roughly 270 to 330 on a dark Sunday in late Oct to roughly 74 to 92 in mid Nov and has held there.
Not collapsing. Do not re-derive this each week.

**Seasonality looks like a smaller factor than feared.** A 23 Nov prediction that Thanksgiving
weekend (29 Nov) would read low came in at **80, mid-band, not the lowest of the three**. That is a
small point against seasonality explaining the step-down. Watch December for a genuine holiday
lull; do not overclaim from one weekend either way.

**The DOD audience proxy is now visibly dead as evidence:** +1,200, +1,000, +700, +200, **+100**
(13,300). Exactly the roll-off predicted on 23 Nov. Report the number, draw nothing from it.

**Reporting cadence.** With the account static the weekly report had become near-identical each
Monday, so Ryan was offered a switch to change-only emails plus a monthly summary, with the
weekly check still running underneath. Until he answers, keep emailing weekly: **silence from this
routine must never be how he learns nothing is happening.** Keep the report proportional to the
news.

**State as of 23 Nov 2026: traffic fall flattened. The audience proxy is no longer valid.**

**Still dark, 12 days** (last delivery 11 Nov). Cap not reset, nothing in the account changed.

**The traffic decline STEPPED DOWN and then held; it is not collapsing.** 74 (15 Nov) went to 92
(22 Nov). Accurate statement: dark-Sunday PageViews fell from roughly 270 to 330 in late Oct to
roughly 75 to 95 in mid Nov and have stayed there. On 16 Nov this was called "collapsing", which
was too strong; softened on 23 Nov. **Do not re-escalate the language without new evidence.**

| Sunday | Ads | PageViews | Quote starts | Leads |
|---|---|---|---|---|
| 4 Oct | running | 434 | 5 | 0 |
| 18 Oct | off 9 days | 326 | 7 | 1 |
| 25 Oct | off 16 days | 268 | 6 | 1 |
| 8 Nov | running | 150 | 6 | 1 |
| 15 Nov | off 3 days | 74 | 0 | 0 |
| 22 Nov | off 10 days | 92 | 4 | 2 |

**THE DOD AUDIENCE IS NO LONGER A USABLE PROXY for new-visitor volume.** Growth went +1,200,
+1,000, +700, +200 (13,200 on 23 Nov), which looks like confirmation of fewer visitors, but the
audience was created in late Aug and its retention window should now be rolling off, so the net
figure is arrivals minus expiries and understates arrivals. Report the number; **do not treat its
deceleration as evidence.** Saying a proxy has stopped being valid beats quoting it anyway.

**Late Nov seasonality is an unseparable confound.** 22 Nov was the Sunday before Thanksgiving.
Name it rather than reading a holiday dip as further decline.

**The sampling limit has been reached.** A ten-hour window, one day a week, one tool, cannot settle
this. Only server-side analytics can, and Ryan has been asked twice.

**Delivery status is not evidence of delivery.** Meta reported this campaign's Delivery as ACTIVE
through all three blackouts, including after 12 days of zero spend. Only summed daily spend is
evidence. This is why the outages went unnoticed for weeks.

**State as of 16 Nov 2026: $1,000 cap CONFIRMED. Site traffic may be collapsing.**

**THE CAP IS SETTLED, not an inference.** The Nov run (1 to 11 Nov) totalled **exactly $1,000.00**
with a $5.68 part-day stub on 11 Nov, then dark. The Oct run (1 to 9 Oct) totalled **exactly
$1,000.00** with a $2.36 stub. The Sep blackout has the same shape. Three occurrences, two exact to
the cent. **A prediction made 9 Nov (dark around 10 or 11 Nov) held.** The ceiling is $1,000 and
buys about ten days at $100/day. Stop re-deriving it.

The $152/day overspend is **resolved**: the Nov run averaged $99.43 against the $100 budget.

**THE LEAD CONCERN NOW: site traffic is falling steeply, and the ads are not the cause.**

| Sunday | Ads | PageViews | Quote starts |
|---|---|---|---|
| 4 Oct | running | 434 | 5 |
| 11 Oct | off 2 days | 382 | 3 |
| 18 Oct | off 9 days | 326 | 7 |
| 25 Oct | off 16 days | 268 | 6 |
| 1 Nov | running | 332 | 0 |
| 8 Nov | running | 150 | 6 |
| 15 Nov | off 3 days | **74** | 0 |

**434 to 74 in six weeks.** Ad state does not explain it: 15 Nov was three days after the ads
stopped and read 74, against 326 at nine days dark and 268 at sixteen. **That also rules out the
swipe-click explanation** floated on 9 Nov, because bad paid clicks cannot reduce organic traffic.

**Corroboration against an independent measure, which is how this was narrowed:** the DOD audience
is still growing (+700 to 13,000), so **the pixel is not dead** and the numbers are not simply
broken; but its growth is decelerating (+1,200, +1,000, +700), which fits genuinely fewer visitors.
Two measures pointing the same way makes a real traffic decline the simplest reading. Hedge kept
honest with Ryan: one ten-hour window, one day a week, one tool. **He was asked to check his own
analytics or server logs for the last eight weeks, and told it outranks everything else.**

**Two runs, $2,000, no quotes and no sales.** Quote starts have sat between 0 and 7 a Sunday in
every condition, so $100/day does not move them. The only recorded conversion across both runs is
one Messenger thread.

**Placement split: stop reporting it in detail.** Seven identical measurements since August. One
line if anything delivered; never a discovery.

**State as of 9 Nov 2026: dilution finding WITHDRAWN. Read raw counts, not rates.**

**Eight days of continuous delivery, 1 to 8 Nov: $798.69, averaging $99.84 against the $100
budget.** The **$152/day overspend is resolved**; do not re-raise it unless it returns.

**THE DILUTION FINDING IS DEAD.** The prediction was that with ads back on the quote-start rate
would fall from ~2.2% toward 1%. Sunday 8 Nov, eight days into full spend, came in at **4.00%**,
the highest in the series. Opposite of the prediction, so the finding does not hold.

**Why it was wrong, which is the lesson.** The Sunday series, raw counts first:

| Sunday | Ads | PageViews | Quote starts | Rate |
|---|---|---|---|---|
| 4 Oct | running | 434 | 5 | 1.15% |
| 11 Oct | off 2 days | 382 | 3 | 0.79% |
| 18 Oct | off 9 days | 326 | 7 | 2.15% |
| 25 Oct | off 16 days | 268 | 6 | 2.24% |
| 1 Nov | running, day 1 | 332 | 0 | 0% |
| 8 Nov | running, day 8 | 150 | 6 | 4.00% |

**Quote starts barely move: 5, 3, 7, 6, 0, 6, across every condition.** All the rate movement came
from the PageView denominator swinging 434 to 150. A moving denominator invented the pattern.
**Read the raw counts before the rate, every time.**

**The honest finding that replaces it:** eight days and $798.69 of continuous spend did not move
quote starts at all. About six a Sunday whether spend is $100/day or zero.

**OPEN QUESTION, possibly the important one: are the clicks reaching the site?** PageViews
collapsed while billed clicks held roughly steady:

| Day | Clicks billed | PageViews in window | Ratio |
|---|---|---|---|
| 4 Oct | 387 | 434 | 1.12 |
| 1 Nov | 377 | 332 | 0.88 |
| 8 Nov | 336 | 150 | **0.45** |

Either (a) the clicks are not arriving (accidental Reels swipe-clicks billed but never landing,
which fits Facebook Reels CTR rising to 2.23% at $0.24), or (b) the pixel is missing landings,
which would make every rate in these reports unreliable. **Not chosen on this evidence.** The test
that separates them: landing page views against clicks, or server/analytics sessions against Meta's
clicks. Caveat to keep repeating: clicks are whole-day, PageViews a ten-hour window, so only the
ratio's direction is meaningful.

**ALWAYS CHECK WHAT A "CONVERSION" ACTUALLY IS.** Meta logged one conversion across 1 to 8 Nov:
`onsite_conversion.messaging_conversation_started_7d`, someone opening a Messenger thread. Not a
quote, not a sale. Because it landed in the Reels bucket, `optimize_meta_placements` then
recommended **scaling Facebook Reels 30%** and excluding eight other placements with a $254.60
reallocation plan. Confident-looking advice built on one Messenger message. Never relay it.

**State as of 2 Nov 2026: delivery resumed for one day, on budget, straight back into Reels.**

**Dark 10 to 31 Oct (22 days), resumed 1 Nov** for exactly one day: $100.05, 31,907 impressions,
372 clicks, 1.17% CTR, zero conversions. **Dead on the $100/day budget**, against $152/day average
through the Oct run, so the overspend may have resolved itself; one day proves nothing. The new
cap ceiling cannot be read from one day either: **sum the spend from 1 Nov onward and see whether
it stops on a round number.**

**Placement split, fifth confirmation.** Of $98.63 on that one day: Facebook Reels $61.72 (**63%**),
Facebook Feed $9.96, Reels Overlay $7.79 (0.79% CTR), Right Hand Column $7.61 (0.19% CTR),
Instagram Reels $6.15, Instream Video $3.76. **82% to the same four placements, Instagram Feed $0
and absent from the list again.** Five windows across three months, identical every time.

**The dilution test ran, and was deliberately NOT called.** The Sunday series:

| Sunday | Ads | PageViews | IC | IC rate | Leads |
|---|---|---|---|---|---|
| 4 Oct | running | 434 | 5 | 1.15% | 0 |
| 11 Oct | off 2 days | 382 | 3 | 0.79% | 0 |
| 18 Oct | off 9 days | 326 | 7 | 2.15% | 1 |
| 25 Oct | off 16 days | 268 | 6 | 2.24% | 1 |
| 1 Nov | running, day 1 | 332 | **0** | **0%** | 0 |

Traffic rebounded 268 to 332, so **the ads do add volume: that part is settled.** The rate went not
to the predicted ~1% but to zero. At the paid-era 1.15% you would expect ~4 on 332 PageViews, so
zero is about a 1-in-50 outcome: directionally a strong confirmation, but **one sample with nothing
in it.** Having over-read thin data three times already on this account, the call was held for
another Sunday rather than declared. **Next Sunday decides it: near or below 1% with ads running
confirms the finding; ~2% with ads running means the earlier pattern was confounded.** Give the
verdict rather than deferring a third time.

**Note on the window:** clocks went back 1 Nov. Hold pixel samples to the same LOCAL hours (07:00
to 17:00 now) and say which window was used, or the series stops being comparable.

**State as of 26 Oct 2026: 17 days dark, traffic eroding, pixel reading settled.**

**Still no delivery since 9 Oct.** Zero spend and zero impressions across the whole 14-day window.
Campaign state unchanged for three weeks. The cap has not been raised.

**PIXEL READING, SETTLED. Do not re-open it.** Final account after two corrections:
`InitiateCheckout` was genuinely **added** around 20 Sep (never fired before, fires every week
since, a real improvement). **`Lead` was never broken.** It runs at roughly 0.31% to 0.37%, the
bottom of its historical 0.38% to 3.8% band, so three consecutive zero samples on 200 to 400
PageViews was bad luck, not breakage. Treat a zero-Lead sample as normal variance at this rate,
never as a finding.

**The Sunday series is the most valuable thing in the weekly check.** Same weekday, same 08:00 to
18:00 window, or the numbers are not comparable:

| Sunday | Ads | PageViews | IC | IC rate | Leads |
|---|---|---|---|---|---|
| 4 Oct | running | 434 | 5 | 1.15% | 0 |
| 11 Oct | off 2 days | 382 | 3 | 0.79% | 0 |
| 18 Oct | off 9 days | 326 | 7 | 2.15% | 1 |
| 25 Oct | off 16 days | 268 | 6 | **2.24%** | 1 |

**Dilution confirmed on two stable readings:** ~2.2% quote-start rate with ads off against 1.15%
with them on. The paid Reels traffic roughly halved the rate at which visitors started a quote, so
the objection to it was never only that it was cheap. **Falsifiable test: if delivery resumes and
the IC rate falls back toward 1%, that confirms it outright.**

**Traffic erosion, and a revision.** PageViews fell 434, 382, 326, 268 across the four Sundays,
down 38% in three weeks on a steady slope. On 5 Oct I had told Ryan that spending nothing was not
the worst outcome given what the money bought; on 26 Oct I revised that: the ads were adding real
volume even while converting badly, and the blackout has stopped being free.

**State as of 19 Oct 2026: still dark at 10 days. Lead-relabel claim withdrawn.**

**Dark since 9 Oct**, the day spend hit exactly $1,000.00. The cap has not been raised and nothing
in the account has changed. Fourteen-day spend $494.63, all of it 4 to 9 Oct.

**CORRECTION, and a lesson worth keeping.** On 5 and 12 Oct I concluded the `Lead` event had been
relabelled to `InitiateCheckout`, on the strength of three consecutive zero-Lead samples and IC
firing at the rate Leads used to. **A single Lead on 18 Oct disproved it.** Lead is not dead, it is
rare. Better reading: both events exist and IC fires at a looser or earlier step than Lead. The
recommendation to keep the Leads campaign paused is unchanged but **reverts to the original volume
argument** (roughly 7 Leads/day needed to leave learning, actual is about one per ten hours), not
"it has no signal at all." Do not re-escalate. A claim of "never" is falsified by one observation,
so state inferences as inferences and name what would falsify them.

**Organic traffic converts far better than the paid Reels traffic did.** Three consecutive Sundays,
same 08:00 to 18:00 window, so directly comparable:

| Sunday | Ads | PageViews | InitiateCheckout | Rate |
|---|---|---|---|---|
| 4 Oct | running | 434 | 5 | 1.15% |
| 11 Oct | off 2 days | 382 | 3 | 0.79% |
| 18 Oct | off 9 days | 326 | **7** | **2.15%** |

PageViews fell about a quarter as the paid tail faded, so the ads did add volume, but the remaining
visitors convert at nearly three times the rate. This is the most direct evidence that the Reels
traffic diluted the funnel rather than merely being cheap. **If delivery resumes, watch whether the
IC rate falls back toward 1%**: that would confirm the dilution outright. Prefer same-weekday
comparisons for pixel samples; the windows are otherwise not comparable.

**State as of 12 Oct 2026: the blackouts are a $1,000 account spending cap.**

**This explains the repeated blackouts.** After delivery resumed on 1 Oct the daily spend ran
$161.93, $172.22, $171.22, $103.79, $117.09, $72.16, $103.57, $95.66, then **$2.36 on 9 Oct**.
Those nine figures sum to **exactly $1,000.00**, the last is a part-day stub, and delivery stopped
dead; nothing on 10 to 12 Oct. Nine independent daily values do not land on $1,000.00 by chance.
The Sep blackout has the same signature: a full day at $86.38, a part day at $30.18, then 14 days
of nothing. Sequence: cap filled mid Sep, 14 days dark, someone raised or reset it around 30 Sep,
resumed 1 Oct, filled again in nine days.

**The Account Spending Limit field is not visible through Adspirer**, so this is inference from
the arithmetic, not a reading. Ryan was asked to check it under billing. **Diagnostic to reuse:
sum the daily spend across a delivery run and see whether it lands on a round number.**

The $100/day budget versus the $152/day actual is not a separate problem: it is why a $1,000 cap
lasted nine days instead of ten.

**Lead event: third consecutive zero.** 11 Oct (08:00 to 18:00): 382 PageViews, **0 Leads**, 3
InitiateCheckout (0.79%), 0 Purchase. Across 27 Sep, 4 Oct and 11 Oct that is **1,021 PageViews
and not one Lead**, while InitiateCheckout fires at 1.15% and 0.79%, both inside the 0.38% to 3.8%
band Leads used to occupy. The relabel conclusion stands and strengthens weekly.

**Placement split, fourth confirmation.** Of $998.46 across 1 to 9 Oct: Facebook Reels $516.43
(52%), Instream Video $194.79 (20%), Reels Overlay $91.21 (0.81% CTR), Right Hand Column $7.44
(0.44% CTR), **81% to those four**. Facebook Feed $49.01. **Instagram Feed $0, absent from the
list, fourth measurement running.** Stop re-testing this.

**State as of 5 Oct 2026: delivery resumed, overspending, Lead event confirmed dead.**

**Dark 17 to 30 Sep (14 days), resumed 1 Oct** on the old campaign. The cause of the stop was
never explained; a billing hold is the likely answer. Nothing about the campaign setup changed.

**The campaign overspends its stated budget.** It reads $100/day and spent $161.91, $171.48,
$171.21 and $103.46 across 1 to 4 Oct, averaging $152.02/day, about $208 over four days. None of
the three ad sets carries its own budget. Meta's normal flexibility is ~25% over on a day; this is
~70% on three of four. Unexplained from API access; flagged to Ryan.

**The `Lead` event is dead, and the likely cause is a relabel.** Two straight weekly samples with
exactly zero Leads: 27 Sep (205 PageViews) and 4 Oct (434 PageViews), 639 between them. Leads had
fired in every sample for a month at 0.38% to 3.8%. Meanwhile InitiateCheckout, which never fired
before 20 Sep, now does: 5 on 434 PageViews is **1.15%, squarely in the band Leads used to
occupy**. Working conclusion: the quote-start event was **relabelled from `Lead` to
`InitiateCheckout`** when tracking was touched around 20 Sep.

**This is a hard blocker on the Leads campaign** `120248711195770575`, which optimizes for
conversions on `Lead`. With no Lead signal it would not underperform, it would never work at all.
This supersedes the earlier "not enough Lead volume" argument. Keep it paused until the event is
confirmed firing.

**The placement failure is settled behaviour, confirmed three times.** On 1 to 4 Oct, **80%** of
$606.41 went to Facebook Reels ($321.63, 53%), Instream Video ($128.52, 21%), Reels Overlay
($29.38) and Right Hand Column ($5.67). **Instagram Feed got $0 and did not appear in the
placement list at all**, the third measurement running. Same shape on 14 to 17 Sep (73%) and in
August. Report this as what lowest-cost CBO on automatic placements does, not as a new finding.

**CTR trap:** that window posted 2.11% CTR, the highest ever recorded on this account, against
zero conversions on $608. It is a Reels swipe number. Never present a high CTR from this setup as
the campaign working.

**State as of 28 Sep 2026: 11 days dark, and the pixel may be broken.**

**Still no delivery.** Last impression was 16 Sep. Zero on 17 Sep and every day since, confirmed
live as well as cached. Every status unchanged and still ACTIVE. Two weeks of identical campaign
state means nobody has fixed the billing or spend-limit cause. Fourteen-day spend $327.60, all of
it from 13 to 16 Sep.

**The 20 Sep checkout events did not hold, and Leads went to zero.** On 27 Sep, sampled 08:00 to
midnight (a longer window than the 20 Sep sample): **205 PageViews, 0 Leads, 0 InitiateCheckout,
0 Purchase.** Leads had fired in every prior sample at 0.38% to 3.8%; this is the first zero.
Softer organic traffic explains fewer Leads, not none across 205 PageViews. The hour shape is also
wrong for shoppers: seven daytime hours (14, 15, 17, 18, 20, 21, 22) logged no events at all and
23:00 was the busiest hour of the day at 70 PageViews. **Working hypothesis: tracking changed
around 20 Sep and the Lead event may no longer fire.** Confirm by walking a quote on a real VIN
before trusting any pixel number.

**Lesson recorded: do not revise a standing recommendation on one good day.** After the single
2.71% Lead sample on 20 Sep I told Ryan my position on conversion-optimizing for `Lead` was
softening. The next sample was 0%. The recommendation stands unchanged: do not switch to
OFFSITE_CONVERSIONS on `Lead`. Require a sustained rate across several samples, not one.

**State as of 21 Sep 2026: the account went dark, and InitiateCheckout finally fired.**

**Delivery stopped after 16 Sep.** Daily spend ran $114.01 (14 Sep), $86.38 (15 Sep), $30.18
(16 Sep), then $0.00 on 17 Sep and nothing after. Campaign, all three ad sets and all three ads
read ACTIVE, no end dates, $100/day budget. Healthy statuses plus a mid-day stop that never
resumes points at a billing failure or an account spending limit; both leave every status ACTIVE,
so nothing looks wrong from the API. Billing is not visible through Adspirer. **Cross-check the
cached feed against the live "Last 7 Days" block in `get_meta_campaign_details`** before calling a
stop real: the cache ran 4 days behind here, and only the live figure ($230.57, exactly the 14 to
16 Sep sum) proved the stop was genuine rather than stale data.

**The placement prediction was confirmed.** Across 14 to 17 Sep the reversed campaign spent
$230.23, and $168.38 of it (**73%**) went to Facebook Reels ($100.30), Reels Overlay ($51.39) and
Right Hand Column ($16.69, at a 0.20% CTR). **Instagram Feed got $0 and did not appear in the
placement list at all.** Lowest-cost CBO on automatic placements reproduces the August failure
every time it is switched on. This is now observed twice.

**InitiateCheckout fired for the first time on 20 Sep.** Over 08:00 to 18:00: 221 PageViews,
6 Leads (**2.71%**), **24 InitiateCheckout**, 1 Purchase. It had been zero in every prior sample.
Treat with care: 20 of the 24 landed in the single 15:00 hour against 43 PageViews alongside the
Purchase, which reads more like instrumentation or a QA pass than 20 shoppers, and all of it was
organic because the ads were dark. **The question for the next check is whether InitiateCheckout
fires steadily across hours or was a one-off burst.** Sample a full day and read the hour shape.

If the 2.71% Lead rate holds, the standing advice below not to optimize for `Lead` weakens
materially and should be revisited rather than repeated.

**State as of 14 Sep 2026: the setup was reversed by someone else.** The old `120248438101950575`
went ACTIVE at **$100/day** (double its prior budget) around 13 Sep and the Instagram campaign was
paused. Read the delivery numbers carefully before calling that an improvement: 12 Sep bought
4,807 impressions for $54.36 (CPM $11.31, CPC $0.78), 13 Sep bought 15,863 for $96.41 (CPM $6.08,
CPC $0.30). The cheaper click is the trap. Seven-day placement CPC was Facebook Reels $0.24,
Instream Video $0.34, Instagram Feed $0.65, so lowest-cost CBO drains into Reels exactly as it did
in August, when that traffic produced zero Leads.

Fourteen days to 13 Sep: $1,017.85, 152,906 impressions, 2,105 clicks, 1.38% CTR, $0.48 CPC, zero
conversions recorded by Meta. Instagram $713.73 at 1.68% CTR, old campaign $304.12 at 1.14%.

**Compliance held.** C12 (the ASE certified shop claim) and C1A (the 0% payment plan claim) are
still paused. Active ads C12v3, C4B and C4A carry corrected copy and their UTM tags. Re-verify
this on every weekly check: a reactivated campaign can bring retired ads back with it.

**Pixel Lead rate by sample:** 3.8%, 2.71%, 1.90%, 1.06%, 0.6%, 0.44%, 0.38%. Windows are
different times of day and are not comparable to each other. InitiateCheckout was zero in every
sample from the pixel's verification until **20 Sep 2026**, when 24 fired in one day along with a
Purchase. See the 21 Sep state block above for the caveats before treating the funnel as fixed.

**State as of 7 Sep 2026:**

| Campaign | ID | Status |
|---|---|---|
| Leads, IG Feed (created 5 Sep by someone else) | `120248711195770575` | PAUSED, OUTCOME_LEADS |
| TOF Prospecting FB (rebuild) | `120248591880460575` | PAUSED, awaiting Ryan's go |
| TOF Prospecting IG | `120248577865220575` | **ACTIVE** |
| TOF Prospecting (old) | `120248438101950575` | PAUSED by Ryan |
| Promoting Drive One Direct | `120248437199330575` | PAUSED, PAGE_LIKES |

Fourteen-day totals to 5 Sep: $925.84, 170,548 impressions, 2,092 clicks, 1.23% CTR, $0.44 CPC.
Instagram $467.98, old Facebook $457.86. After Ryan paused Facebook the daily fell $103.00 (2 Sep)
to $63.40, $41.98, $41.07 (5 Sep), so the Instagram budget is now running about $9/day short.
Meta's reporting feed runs roughly two days behind.

**Custom audiences on `833315373680570`:**

| Audience | ID | Size |
|---|---|---|
| DOD (website) | `120248478043290575` | 1,000 (27 Aug), 1,300 (31 Aug), 1,600 (2 Sep), 2,100 (7 Sep), 3,200 (14 Sep), 4,400 (21 Sep), 5,000 (28 Sep), 6,500 (5 Oct), 8,400 (12 Oct), 9,000 (19 Oct), 10,200 (26 Oct), 11,300 (2 Nov), 12,300 (9 Nov), 13,000 (16 Nov), 13,200 (23 Nov), **13,300 (30 Nov)** |
| Instagram page engagement 365 days | `120248684422660575` | 1,000 (display floor) |
| Facebook Page Engagement 365 Days | `120248684420180575` | 1,000 (display floor) |

DOD grew about 100/day on Instagram-only spend, down from ~150/day when Facebook was also
running, then jumped to ~157/day once the cheap-reach campaign came back on. **It cleared the
~3,000 retargeting threshold on 14 Sep.** Retargeting 3,200 people who already priced a quote is
worth more than another 15,000 cheap Reels impressions.

**Do not switch an ad set to conversion optimization on `Lead` yet.** An ad set needs roughly
7 Leads a day on its own for a week to leave learning. Site-wide Lead volume across all sources
sits about there, so Meta's share alone cannot sustain it and the ad set would never exit
learning. Run LANDING_PAGE_VIEWS until the pixel is producing real volume.

## Known traps

- **Page Likes is not a growth objective.** A boost-style PAGE_LIKES campaign buys the cheapest
  available likes: no quotes, no retargeting pool, nothing taught to the pixel. If one is
  running, say so plainly and offer to move the budget to prospecting.
- **Pixel status, verified 27 Aug 2026: the Drive One Direct Pixel IS firing** (last event
  26 Aug 2026). The trap below applied to the pre-launch state; the unblock now is creating the
  Quote Started custom conversion in Events Manager, which still does not exist.
- **No pixel data means no conversion optimization.** If the pixel has never fired, an
  OUTCOME_SALES campaign against a custom conversion will not exit learning. Use
  OUTCOME_TRAFFIC with the pixel attached to seed data and build the retargeting pool, then
  flip to Quote Started once events are flowing. There is no Quote Started custom conversion
  until someone creates it in Events Manager after the pixel fires.
- **Adspirer budgets here are decimals in account currency, not cents.** `budget_daily: 50`
  books $50/day. (This contradicts the generic Adspirer cents guidance — these tools differ.)
- **Every ad needs a Facebook Page identity.** If creation fails with "No Facebook Pages found
  linked to this ad account," the account is likely outside the Business Portfolio and cannot
  see the business-owned Page. That is a Business Settings fix, not something to work around.
- **`url_tags` writes do not reliably persist on this account, and the tools report success anyway.**
  Confirmed again 27 Aug 2026 on the IG campaign: `create_meta_image_campaign` dropped them,
  `update_meta_ad_set` applied nothing (empty "Changes Applied"), and four `update_meta_ad` calls
  each echoed the tag back as applied while `list_meta_ads` still read `None`. `list_meta_ads` does
  render the field when it is genuinely set (it shows for the FB campaign's ads), so `None` is real,
  not a display gap. **Treat UTMs as unset until a read-back proves otherwise.**

  **The workaround that does hold: bake the parameters into `landing_page_url` at ad creation.**
  Meta substitutes `{{ad.name}}` and `{{adset.name}}` in the destination URL just as it does in the
  URL parameters field, and the destination URL is a required creative field rather than the
  optional `url_tags` bolt-on, so it is written with the creative instead of patched afterwards.
  Pass the whole thing to `add_meta_ad`:

  ```
  https://driveonedirect.com/?utm_source=instagram&utm_medium=paid_social&utm_campaign=<campaign>&utm_content={{ad.name}}&utm_term={{adset.name}}
  ```

  `list_meta_ads` will still show `URL Tags: None` for these, which is correct and expected: the
  tracking lives in the URL, not that field. Note the URL Parameters field in Ads Manager is
  **ad-level**, not ad set level, which is why `update_meta_ad_set(url_tags=...)` reports success
  and changes nothing.

  Also: name ads with no spaces or punctuation (`IGC12`, not `C12 | A Handshake...`). `{{ad.name}}`
  is URL-encoded, so a space becomes `%20` in every report.
- **Meta region keys** for the launch states: PA `3881`, TX `3886`, FL `3852`, OH `3878`,
  NC `3876`, SC `3883`, WI `3892`. Always include `"type": "region"` or Meta reads the key as a
  country code and rejects it.
- **You cannot change `optimization_goal` on one ad set in a lowest-cost CBO campaign.** Meta
  rejects it with code 100/1885760: "The same optimization for ad delivery selection is required if
  the campaign bid strategy is lowest cost." All ad sets must share the goal, and Meta offers no
  atomic multi-ad-set update, so the only routes are duplicating the campaign or building a fresh
  one. Verified 27 Aug 2026 trying to move the FB prospecting campaign off LINK_CLICKS. A
  single-ad-set campaign (like the IG one) changes fine.
- **`LINK_CLICKS` is the wrong default on this account.** It makes Meta buy the cheapest clicks in
  existence, which is how the FB campaign ended up spending 45% of budget on Facebook Reels Overlay
  ($1.64 CPM) and Right Hand Column while Instagram Feed got zero. **`LANDING_PAGE_VIEWS` is the
  right prospecting goal here:** it needs only PageView (firing at 100+/day) and it makes Meta bid
  on intent rather than on the price floor.
- **`Lead` = quote started** (Ryan, 27 Aug 2026). It is the standard pixel event on
  driveonedirect.com and it fires when someone begins a quote, not when they buy. Verified firing
  27 Aug 2026 at roughly 8 to 10 a day across all traffic sources.

  So **conversion optimization does not need a new custom conversion.** There is no Quote Started
  custom conversion to build; `Lead` already is it. What it needs is volume: Meta wants ~50
  conversions per ad set per week (~7/day) to exit learning, and that has to come from Meta's own
  traffic, not the site total. **The trigger to switch an ad set to `OFFSITE_CONVERSIONS` on `Lead`
  is that ad set producing ~7 Leads/day on its own for a week.** Until then stay on
  `LANDING_PAGE_VIEWS`; a conversion ad set below the threshold sits in learning forever.

  Because `Lead` is quote start and not purchase, **optimizing to it buys quote starts, not sales.**
  That is the right prospecting objective for a 3-click checkout, but read it alongside actual sales
  or you will scale a creative that is good at starting quotes nobody finishes.

  The funnel is impression → click → landing page view → `Lead` (quote start) → purchase, and
  `utm_content` survives to the quote flow, so quote starts are attributable per creative. The gap
  between PageView and `Lead`, and between `Lead` and purchase, is also the raw material for the
  retargeting audiences in `driveone-direct-retargeting`.
- **Everything is created paused.** Never activate a campaign or move budget without Ryan
  explicitly saying to launch.

## Targeting default

PA, TX, FL, OH, NC, SC, WI. California is excluded by construction (VSCs are not sold there).
Age 25 to 65, broad, no interest layers. Facebook + Instagram, Audience Network excluded.
$50/day per ad set unless told otherwise.

## The offer

**"Elevate" is the Ascent product brand that DriveOne Direct private labels** (Ryan,
27 Aug 2026). It is a program name, never a contract citation: the word appears nowhere in
the executed contract, which is form `AAS VSC 1 11-2022` and names its tiers Silver, Gold and
Platinum. Do not print "Elevate Platinum" as though the contract used it.

Facts below marked **[contract]** are transcribed from `AAS VSC 1 11-2022`. Facts marked
**[program]** are true of the DriveOne Direct offer but are not contract terms, so they need a
non-contract source before they go on a creative.

- **[program] 0% payment plan up to 36 months**, no credit check. Say "payment plan," never loan
  or financing. **Do not print it on Meta creative** (Ryan, 27 Aug 2026): Meta would classify it
  under the Credit special ad category and restrict targeting, and the claim is not worth that on
  prospecting. Site and email are fine.
- **$100 deductible.** The contract says $0 if the vehicle returns to the selling dealer and $100
  otherwise; Direct buyers have no selling dealer, so $100 is the honest number for this audience.
- **[contract] Any licensed repair facility of your choosing in the United States**, and the claim
  must be authorized before repairs begin (shop calls 866-660-7003). **Not "ASE-certified"**:
  that string appears nowhere in the contract, it narrows a broader right, and it drops the prior
  authorization condition, which is what actually gets claims denied. Corrected 27 Aug 2026.
- **Comprehensive coverage**, 24/7 roadside assistance included (up to 3 events/year, Quest Towing).
- **One year of Diminished Value protection, up to $5,000.** Always "up to $5,000," never a flat
  guaranteed payout, it is formula-based. **Source unverified:** "diminish" appears nowhere in
  `AAS VSC 1 11-2022`. Keep it off creative until a document supporting it is produced.
- **100% online checkout.** Per the logo spec this claim stays out of the lockup; use it as a
  tagline, pill, or benefit line.
- **Openbay service scheduling** plus discounts on future service through Openbay.com.
  **Source unverified:** no occurrence in `AAS VSC 1 11-2022`, and the third-party-brand
  sign-off is still an open item. Keep it off creative until both are settled.
- Rental reimbursement $35 per 6 hours of labor time, max $250 per claim visit.
- **[contract]** Coverage tiers Silver / Gold / Platinum. **The "up to 60 months" figure is the
  payment plan term, not the coverage term** (Ryan, 27 Aug 2026), so it travels with the payment
  plan facts and stays off Meta creative.
- **[contract] 30 day full refund** if no claim has been made, pro rata after, contract IX(a).
  Sixty days is Florida only. Texas runs to the 31st day, Wisconsin 30, North Carolina caps the
  fee at $25 or 10%. **"Thirty days" is honest in all seven launch states; "sixty" is wrong in
  six of them.**
- **[contract]** Labor at the repair facility's posted retail rate, capped at $150.00 per hour.
- Protection Plus 4-in-1 bundle (tire and wheel, key/remote replacement, paintless dent repair,
  windshield repair and replacement) is **a paid upgrade in the website checkout flow, not part of
  the base VSC** (Ryan, 27 Aug 2026). Never present it as included coverage: the contract
  **excludes those exact items by name** ("Glass; Windows; Mirrors; Windshields" and "Body Parts;
  Tires, Valve Stems and Wheels/Rims"). Sell it as an upgrade or leave it off.
- Administrator/Obligor: Ascent Administration Services LLC (Old Republic in CA, Minnehoma/Old
  Republic in FL, ORIAS in NY).

## Compliance

- **Meta Personal Attributes is the live policy risk on this account**, not Employment. C1B was
  disapproved 19 Aug 2026 for copy that narrated the viewer's own situation, while C12 passed with
  the identical photograph and a general framing. Rule: **state the category truth, never narrate
  the viewer's life.**
- **Never call DriveOne's product a warranty.** It is a vehicle service contract, or "coverage."
  "Warranty" is only ever used for the customer's factory warranty, which they no longer have.
- Never name a competitor or third-party brand in copy. **Openbay is a live exception** (it is an
  included partner benefit, not a competitor) and should carry explicit sign-off.
- No testimonials, star ratings, or fabricated reviews.
- No price claims in copy beyond contract terms. The $100 deductible is a term, not a quote.
- Repair-cost figures must be current and dated on the creative. Verify against RepairPal before
  reuse; they drift. Verified 27 Aug 2026: alternator **$806 to $1,087** (unchanged), transmission
  **$6,165 to $6,685** (drifted up from $6,003 to $6,525, RepairPal updated 7 Aug 2026).
- Geo-restrict to the launch states. California stays out.
- **Never use em dashes or en dashes** in anything drafted for Ryan. Commas, colons, parentheses,
  or separate sentences instead.
- Re-check Meta's Credit special ad category before running any creative that leads with the 0%
  payment plan.

## Logo lockup

Tile-less D-arrow mark + "DriveOne" (Inter Tight ExtraBold) + "Direct" (Medium, Brand Cyan) +
descriptor `EXTENDED SERVICE CONTRACT` in letterspaced small caps. Bottom left, same position and
size on every ad.

The rounded white tile is reserved for **app icons** and must not appear on an ad.

**Known conflict:** the ads say EXTENDED SERVICE CONTRACT (Ryan's explicit call, and what the
compliance rules support), but the digital flyer, the Notion Logo Set & Usage page, and the signed
VSC application form all print EXTENDED WARRANTY. Flag it; do not silently pick a side.

## Design system

Three colors only: Brand Cyan `#1FBFEC`, Ink `#0E1B2C`, Cyan-Soft `#E8F8FE`.
Inter Tight for display, Inter for body. Canvas 1080x1350 (4:5) for feed, 1080x1080 for carousel
cards.

The approved look (Ryan signed off on the C3 and C11 treatments) has four parts:

1. **Depth.** Ink or Cyan-Soft ground with a soft cyan bloom behind the hero. Never a flat field
   with type floating in it — that reads unfinished.
2. **A real hero object.** A device screen, a rendered part, or licensed photography. Never
   salvaged crops from previous ads; patched fragments always look patched.
3. **Structured content column.** Eyebrow, big tight headline with one cyan accent phrase, one
   supporting line, then feature rows (circular cyan-outline icon + title + subtitle) separated by
   hairline dividers, then a thin benefit strip.
4. **An identical footer on every ad.** Logo lockup left, cyan CTA pill right.

Rotate the offer facts through the feature rows and benefit strip so no two ads repeat the same
three.

## Copy: Red Bull theory

Sell the world the product unlocks, not the can. The territory is **the buyer who went around the
system and should not be punished for it**. Ryan wants it contrarian, cheeky, and fun.

- Identity before product. Affirm the buyer's competence before mentioning coverage.
- The product is a supporting character, not the hero.
- Deadpan. No exclamation points, no urgency, no pleading. The flattest line is the funniest.
- One idea per ad.
- Give before you ask (the free coverage checker asks for nothing).
- Own the grievance (F&I markup, call centers, hold music) without naming anyone.

Lines that landed:

- "You outsmarted the finance office. Your alternator is unimpressed."
- "He waved goodbye. So did the warranty."
- "A handshake is not a warranty. Shocking, we know."
- "Your negotiating skills do not apply to transmissions."
- "Nobody is going to call you. That is not an oversight. That is the product."
- "You negotiated well. The transmission has not been informed."

Meta character targets: primary text under 125 characters, headline under 40, description under 30.

## Placement coverage

**Build every concept at 4:5 (1080x1350), 1:1 (1080x1080), 9:16 Stories and 9:16 Reels.** A
4:5-only set does not stay in feed: over the live prospecting campaign's first seven active days
Meta pushed the 4:5 into Facebook Reels Overlay and Right Hand Column, **Instagram Feed received
zero impressions**, and Instagram Reels charged $1.57 a click against $0.12 to $0.36 everywhere
else. Reels frames carry no in-image CTA (Reels supplies its own) and their captions must carry
the full boilerplate. Stories clear the bottom 250px reserve.

The built set and its export pipeline live in the `driveone-design-system` repo:
`npm run ads:all` regenerates all 23 creatives at 1x and 2x, `npm test` pins the compliance copy,
and `docs/claims-audit.md` records what the contract does and does not support.

## Cadence

Ryan does not want a weekly or biweekly creative chore. Load the whole top-of-funnel creative
supply up front, let Meta rotate it, and review monthly. Refresh when frequency crosses 2.5 to 3.0
or CTR decays materially. With ~11 creatives across the 7 states that is roughly 5 to 7 weeks.

## Working style

- Verify claims against the live account before reporting them. Do not restate what a doc says
  without checking.
- Surface conflicts (stale figures, contradictory brand assets, wrong-objective campaigns) rather
  than quietly picking a side.
- Deliver creative as files, and keep an approval sheet with copy plus an open-items list.
