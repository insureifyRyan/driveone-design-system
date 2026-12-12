#!/usr/bin/env node
/**
 * Generates importable n8n workflow JSON from the same copy deck the emails are
 * built from, so the send cadence can never drift out of sync with the creative.
 *
 * Design note, and the reason this is not one long Wait-node chain:
 * a 60 day drip built on Wait nodes dies on every n8n restart, upgrade or
 * redeploy, and cannot be re-targeted once a contact is mid-flight. This uses a
 * durable state machine instead. Enrollment rows hold `next_send_at`, an hourly
 * scheduler picks up whatever is due, and exits are event driven. Restart n8n
 * mid-campaign and nothing is lost.
 *
 *   01-intake.json      DMS repair order feed  ->  eligibility  ->  enrollment row
 *   02-scheduler.json   hourly  ->  whatever is due  ->  send  ->  advance state
 *   03-events.json      purchase / unsubscribe / bounce  ->  exit + suppress
 *   04-error-handler.json  any failure  ->  alert, never silent
 *
 * Config is read through `$vars`, not `$env`. n8n Cloud blocks environment
 * variables outright: an expression reading `$env` there returns "access to env
 * vars denied" rather than a value, so a campaign wired to `$env` fails on every
 * send and every price. `$vars` is the supported mechanism on Cloud, and it
 * keeps the sending address and the API key out of this repo, which is the other
 * reason to prefer it over inlining the values here.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Dealer comes from argv, like email/build.mjs. This was hardcoded to
// bob-johnson while the skill told people to run it when adding a dealership,
// so a second rooftop would have silently regenerated the first one's
// workflows and written them over the shared output path.
const DEALER_ID = process.argv[2] || 'bob-johnson';
const DEALER = JSON.parse(readFileSync(join(ROOT, `brand/dealers/${DEALER_ID}.json`), 'utf8'));
// The deck is per campaign file (campaign.copyDeck), defaulting to the
// post-service deck. The cadence, the SMS copy and the step count all come from
// it, so a campaign file that mails a different population carries its own.
const DECK_PATH = (DEALER.campaign && DEALER.campaign.copyDeck) || 'email/copy/campaign.json';
const DECK = JSON.parse(readFileSync(join(ROOT, DECK_PATH), 'utf8'));

/**
 * Every rooftop, not just the one being built.
 *
 * Workflows 04 and 08 are shared: one deployment serves all rooftops, so they
 * have to know about dealerships this build is not targeting. 08 needs it twice
 * over - for the roster of partner ids whose sales belong in the Slack channel,
 * and to print "Ferrario Ford" where it used to print "ferrario-ford".
 *
 * campaign.live is the roster flag and it is deliberately NOT inferred from the
 * database. Nine partners carry a service-drive partner_type and only two are
 * ours; partner_type describes a kind of business, not whether we run their
 * follow-up. Scoping 08 on the type put other people's stores in the channel.
 */
const ALL_DEALERS = readdirSync(join(ROOT, 'brand/dealers'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(ROOT, 'brand/dealers', f), 'utf8')));

const DEALER_NAME_BY_ID = Object.fromEntries(ALL_DEALERS.map((d) =>
  [d.id, (d.dealer && (d.dealer.displayName || d.dealer.name)) || d.id]));

const LIVE_ROOFTOPS = ALL_DEALERS
  .filter((d) => d.campaign && d.campaign.live === true)
  .map((d) => ({ id: d.id, name: DEALER_NAME_BY_ID[d.id], partnerId: d.supabase && d.supabase.partner_id }));

// A live rooftop with no partner_id would silently drop out of the roster and
// take its sales with it, which is the kind of quiet that took a day to find
// the last time. Fail the build instead.
for (const r of LIVE_ROOFTOPS) {
  if (!r.partnerId) {
    throw new Error(`${r.id} is campaign.live but has no supabase.partner_id, `
      + 'so its sales could never be announced. Add the partner id or set live false.');
  }
}

/**
 * The UTC hours that are inside the dealer's local send window ALL YEAR.
 *
 * Everything downstream schedules in UTC, and the window is configured in the
 * dealer's local hours, so the mapping between them moves twice a year. Picking
 * one safe UTC hour and using it for everybody was the original answer, and it
 * is why a whole cohort landed on a single timestamp: 29 rows all sat at
 * Tue 13 Oct 10:00 because every advance wrote the same hour. The days were
 * spread properly; the clock was not.
 *
 * So: keep the DST safety, lose the single point. An hour qualifies only if it
 * falls inside the configured window under BOTH the standard and the daylight
 * offset, which leaves a handful of slots to spread across instead of one.
 * For America/New_York with a 9-11 and 13-16 window that is 14, 15, 18, 19, 20
 * UTC. Derived here rather than written down, so changing the window or the
 * timezone in the dealer file cannot leave this disagreeing with the gate.
 */
function safeUtcHours(timezone, localHours) {
  const offsetAt = (date) => {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'shortOffset' })
      .formatToParts(date).find((p) => p.type === 'timeZoneName').value;
    const m = /GMT([+-]\d{1,2})(?::(\d{2}))?/.exec(name);
    return m ? Number(m[1]) + (m[2] ? Math.sign(Number(m[1])) * Number(m[2]) / 60 : 0) : 0;
  };
  // Mid-winter and mid-summer cover both offsets for any zone that observes DST,
  // and collapse to one entry for any zone that does not.
  const offsets = [...new Set([
    offsetAt(new Date(Date.UTC(2026, 0, 15, 12))),
    offsetAt(new Date(Date.UTC(2026, 6, 15, 12))),
  ])];
  const hours = [];
  for (let h = 0; h < 24; h++) {
    if (offsets.every((o) => localHours.includes((((h + o) % 24) + 24) % 24))) hours.push(h);
  }
  return hours;
}

const SAFE_UTC_HOURS = safeUtcHours(DEALER.sending.timezone, DEALER.sending.hours);
if (!SAFE_UTC_HOURS.length) {
  throw new Error(
    `No UTC hour sits inside ${DEALER.id}'s send window under both DST offsets. `
    + `sending.hours = ${JSON.stringify(DEALER.sending.hours)} in ${DEALER.sending.timezone}. `
    + 'Widen the window by at least one hour, or scheduling has nowhere safe to put a send.');
}

// How many newly enrolled rows to let land on one day. Intake used to insert
// next_send_at = now(), so every row of a cohort raise was due the instant it
// landed and the next window drained the lot: raising 30 to 90 queued 60 sends
// into one morning on a warming subdomain. New rows are dealt onto the upcoming
// send slots instead, so a raise ramps by construction and nobody has to
// remember to spread it by hand.
const NEW_PER_DAY = DEALER.sending.newEnrolmentsPerDay || 20;
const ROWS_PER_SLOT = Math.max(1, Math.ceil(NEW_PER_DAY / SAFE_UTC_HOURS.length));

// Per-dealership sending identity, baked in at build time rather than read
// from an n8n Variable at run time.
//
// SEND_FROM and SEND_REPLY_TO used to be $vars, and an n8n Variable is
// instance-wide while a From address is the single most dealership-specific
// value in the whole engine. Two rooftops in one n8n cannot both be right:
// Bob Johnson sends as bobjohnsonauto.com and Ferrario as
// ferrario.driveoneprogram.com, so whichever was set last would win and the
// other dealership would send from a domain its own DKIM key does not cover.
// That is a spoofed From to every receiver that checks alignment, which is all
// of them, on a domain that is still earning its reputation.
//
// The dealer file already holds all of it and `npm run check:launch` already
// gates on it, so the value belongs in the workflow the build produces.
// UNSUBSCRIBE_URL_BASE and PREFERENCES_URL_BASE come along for the ride: they
// happen to be the same deployed Edge Function for every dealership, which is
// precisely why leaving them as variables to be set by hand bought nothing.
//
// DRY_RUN stays a variable on purpose. It is an operator switch rather than a
// property of a dealership, it is meant to be flipped without a rebuild, and
// instance-wide is the right blast radius for "send nothing to customers".
const SEND_FROM = `${DEALER.sending.fromName} <${DEALER.sending.fromAddress}>`;

// HEAVY DUTY IS NOT RATED, BY DESIGN. The program covers nothing above an
// F-150 class truck: F-250 and up, RAM/Dodge 2500 and up, GM 2500/3500,
// E-350/E-450 and the big vans. The rating API returns zero options for them
// and 05 used to record that as a pricing error and retry five times; Ryan
// (12 Nov 2026): not an error, just never rate or email them. So intake keeps
// them out before a quote or an enrolment exists, and the audience branch
// parks them at load. The SQL form is applied to a (make, model) pair.
const HEAVY_DUTY_SQL = (make, model) => [
  `not (${model} ~* '(^|[^0-9])F-?(2|3|4|5|6)50([^0-9]|$)' or ${model} ~* 'super ?duty'`,
  `  or (upper(${make}) in ('RAM','DODGE') and ${model} ~* '(^|[^0-9])(2|3|4|5)500([^0-9]|$)')`,
  `  or (upper(${make}) in ('CHEVROLET','GMC') and ${model} ~* '(2|3)500')`,
  `  or ${model} ~* '(^|[^0-9])E-?(3|4)50([^0-9]|$)' or ${model} ~* '(express|savana) ?(3|4)500')`,
].join('\n');
const SEND_REPLY_TO = DEALER.contact.replyTo;
const UNSUB_BASE = DEALER.campaign.unsubscribeUrl;

// n8n Variable names allow letters, digits and underscores only, so the
// dealer id becomes upper snake case.
const SECRET_VAR = 'RESEND_WEBHOOK_SECRET_' + DEALER.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
const OFFER = JSON.parse(readFileSync(join(ROOT, 'brand/offer.json'), 'utf8'));

// The deck describes the CREATIVE, which every dealership shares. The campaign
// id identifies one dealership's run of it and must not be shared, because
// enrolment and template rows are keyed on (dealer_id, campaign_id, ...).
const CAMPAIGN_ID = (DEALER.campaign && DEALER.campaign.id) || DECK.campaign.id;
// What the n8n workflow names carry in brackets. The dealer's display name by
// default; a campaign file that shares a display name with a sibling (the
// Ferrario buckets all read "Ferrario Ford" to the customer) sets
// workflowLabel so the three 01 Intakes are not three identical names.
const WF_LABEL = DEALER.workflowLabel || DEALER.dealer.displayName;

// Workflows land per dealer for the same reason the emails do: one shared
// output path plus a dealer argument is a silent overwrite waiting to happen.
const WF_DIR = `n8n/workflows/${DEALER_ID}`;
mkdirSync(join(ROOT, WF_DIR), { recursive: true });

const SCHEDULE = DECK.emails.map((e) => ({ step: e.step, day: e.sendDay, slug: e.slug, subject: e.subject, subjectAlt: e.subjectAlt }));
const LAST_STEP = SCHEDULE.length;

/* --------------------------------------------------------------- builders */

let seq = 0;
const nid = (name) => 'n' + String(++seq).padStart(3, '0') + '-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function node(name, type, typeVersion, position, parameters, extra = {}) {
  return { parameters, id: nid(name), name, type: 'n8n-nodes-base.' + type, typeVersion, position, ...extra };
}

/** Linear connection helper. Pass arrays for branching nodes: chain(a, [bTrue, bFalse]). */
function connect(pairs) {
  const connections = {};
  for (const [from, to] of pairs) {
    const outputs = Array.isArray(to) ? to : [to];
    connections[from] = {
      main: outputs.map((target) =>
        target === null ? [] : (Array.isArray(target) ? target : [target]).map((t) => ({ node: t, type: 'main', index: 0 }))
      ),
    };
  }
  return connections;
}

function workflow(name, nodes, connections, extra = {}) {
  return {
    name,
    nodes,
    connections,
    active: false,
    settings: { executionOrder: 'v1', saveManualExecutions: true, callerPolicy: 'workflowsFromSameOwner', ...(extra.settings || {}) },
    pinData: {},
    tags: [{ name: 'driveone-vsc' }, { name: 'dealer:' + DEALER.id }],
  };
}

/**
 * Turn `'={{ a }}, {{ b }}'` into `'={{ [a, b] }}'`.
 *
 * THE POSTGRES NODE SPLITS QUERY PARAMETERS ON COMMAS, INCLUDING COMMAS INSIDE
 * A VALUE. It is a known n8n bug (issue #40022, node versions 2.5 to 2.7) and
 * it is SILENT: pg-promise drops the surplus values because nothing binds to
 * them, so the query succeeds and writes the wrong columns.
 *
 * It cost us 35 of 114 live rows. A subject of "Allyn, one thing was missing
 * from your file" became subject="Allyn", variant="one thing was missing from
 * your file", provider_message_id="a", and the real Resend message id fell off
 * the end entirely, which broke click and delivery attribution for every one of
 * those sends. It only showed up when variant A started going out, because
 * variant A is the one whose subject greets somebody by name and therefore
 * carries a comma.
 *
 * An array expression is passed through as raw values with no splitting.
 * Verified empirically against the live instance on 16 Oct 2026, not assumed:
 * ["Allyn, one thing was missing from your file", "a", "msg_real_id_123"] came
 * back as exactly three parameters with the comma intact.
 *
 * Every parameter goes through here, not just the ones that look like free
 * text, because "this field can never contain a comma" is exactly the kind of
 * assumption that was wrong about an email subject.
 */
function arrayReplacement(replacement) {
  if (!replacement) return replacement;
  const exprs = [...String(replacement).matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1].trim());
  if (!exprs.length) {
    // A bare literal supplies ZERO parameters, which dies at runtime on "there
    // is no parameter $1". Fail the build instead of shipping it.
    throw new Error(`queryReplacement has no {{ }} expressions, so it supplies no parameters: ${replacement}`);
  }
  return `={{ [${exprs.join(', ')}] }}`;
}

function pgNode(name, position, query, replacement, options = {}) {
  return node(name, 'postgres', 2.5, position, {
    operation: 'executeQuery',
    query,
    options: {
      queryReplacement: arrayReplacement(replacement),
      // n8n defaults queryBatching to "single": one execution for ALL incoming
      // items, using only the first item's replacements. Every other item is
      // silently discarded. On a node fed one item that is invisible; on a node
      // fed forty-five it is a disaster, and this campaign has five of the
      // latter. Left at the default, Advance State would have advanced one
      // enrolment and left the rest to be re-claimed and re-sent the same
      // email, Log Send would have logged one send so the daily cap
      // undercounted, and the bounce handler would have suppressed one address
      // out of a batch. Found when a pricing run rated 100 vehicles and wrote
      // exactly one price.
      //
      // "independently" rather than "transaction" on purpose: these writes
      // record things that already happened out in the world. An email that
      // was sent cannot be unsent by a rollback, so one bad row must not
      // discard the record of ninety-nine good ones.
      queryBatching: 'independently',
      ...options,
    },
  }, { credentials: { postgres: { id: 'REPLACE_PG_CRED_ID', name: 'DriveOne Postgres' } } });
}

const codeNode = (name, position, jsCode) =>
  node(name, 'code', 2, position, { jsCode });

const setNode = (name, position, assignments) =>
  node(name, 'set', 3.4, position, {
    assignments: {
      assignments: assignments.map((a, i) => ({ id: 'a' + i, name: a[0], value: a[1], type: a[2] || 'string' })),
    },
    options: {},
  });

const ifNode = (name, position, conditions) =>
  node(name, 'if', 2.2, position, {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions,
      combinator: 'and',
    },
    looseTypeValidation: true,
    options: {},
  });

// n8n keys each filter condition by id. The value is arbitrary, but it must be
// stable: a random one per build makes every rebuild a diff, and makes it look
// like the workflow changed when only the id did.
const condId = (left, operator, right) =>
  'c' + createHash('sha1').update(String(left) + '|' + operator + '|' + String(right))
    .digest('hex').slice(0, 6);

const cond = (left, operator, right, type = 'string') => ({
  id: condId(left, operator, right),
  leftValue: left,
  rightValue: right,
  operator: { type, operation: operator, ...(operator === 'true' || operator === 'false' ? { singleValue: true } : {}) },
});

/* ============================================================ 1. INTAKE == */

// The repair order data, the customers, the vehicles and the magic links all live
// in the same Supabase Postgres as the enrollment state. So intake is not a DMS
// webhook plus a normalizer plus a rules engine: it is one atomic statement that
// selects the eligible service customers and inserts enrollments, deduped by the
// unique constraint. Nothing to parse, nothing to drift.
// Who is not a customer. This used to be one hardcoded regex naming Bob
// Johnson, his group's other rooftops and the dealers who took trades near
// Rochester, and the fork carried it verbatim into every dealership built
// afterwards. At Ferrario that was backwards in both directions: it filtered
// Rochester names that never appear in Elmira data, and it did not filter
// Ferrario, so the store's own staff and its own local rivals stayed eligible.
// The comment below already described the exact phone call that produces.
//
// GENERIC holds the terms that are about the shape of a service-drive record
// rather than about any one dealership, so every rooftop gets them. Anything
// local belongs in the dealer file, which is also where somebody at the store
// can add a competitor without touching the engine.
const GENERIC_INTERNAL_NAMES = ['fleet', 'test', 'pdi', 'auto sales', 'motors'];
const MARKER_RE = /NEEDS CONFIRMATION|PLACEHOLDER|REPLACE-ME/i;
const intake = DEALER.intake || {};
const localNames = (intake.internalNames || []).filter((n) => !MARKER_RE.test(n));
const INTAKE_NAME_PATTERN = [...localNames, ...GENERIC_INTERNAL_NAMES].join('|');

// Emitted only when the dealership's own mail domains are actually known. A
// guessed domain is worse than none: it reads as a working filter, excludes
// nobody, and nothing ever errors to say so. An unconfirmed value warns in
// `npm run check` instead.
const staffDomains = (intake.staffEmailDomains || []).filter((d) => d && !MARKER_RE.test(d));
const INTAKE_STAFF_DOMAIN_SQL = staffDomains.length
  ? [
      '  -- the dealership\'s own staff do not need the pitch',
      ...staffDomains.map((d) =>
        `  and lower(trim(c.email)) !~ '@${String(d).trim().toLowerCase().replace(/\./g, '\\.')}$'`),
    ]
  : ['  -- No staff email domain is recorded for this dealership, so no staff',
     '  -- filter is emitted. See intake.staffEmailDomains in the dealer file.'];

// A corporate owned vehicle is rated differently: the contract carries a
// commercial surcharge. Nothing in this engine can apply one - 05 reads a quote
// that was priced upstream and never rates anything itself - so the honest
// response to spotting a business is to NOT quote it a consumer price and to put
// a human on it, rather than to email a number we expect to be wrong. An email
// that shows less than checkout charges is a price claim, which is the same
// reason prices are never computed locally.
//
// So a suspected business enrols at status 'held_commercial'. Workflow 02 claims
// `where status = 'active'` and nothing else, so a held row is simply never sent;
// no change to the scheduler was needed and none should be made. Review releases
// it to 'active' once the surcharge is settled, or straight away when the match
// was wrong.
//
// DELIBERATELY NARROW. Matching is on name shape, which is a decent suspicion
// and a terrible pricing input: an early draft of this pattern flagged a real
// customer, SHARON STEMPLE, as an institution because the surname contains
// "temple". Every term is anchored with \m...\M word boundaries for that reason.
// A detector that holds fifty people on a hunch is worse than none, because
// nobody reviews a list that long and real prospects rot in it. Widen only after
// watching what a new rooftop actually sends.
//
// This is a stopgap. The durable fix is the capture side recording what it
// already knows - whether the RO was written to a person or to a company - in a
// real column, so eligibility stops being inferred from spelling.
const COMMERCIAL_TERMS = [
  // legal form: the only genuinely unambiguous signal
  'inc', 'llc', 'l\\.l\\.c', 'ltd', 'corp', 'corporation', 'incorporated', 'pllc', 'llp',
  // trades that own vehicles as plant
  'construction', 'contracting', 'contractors', 'excavating', 'excavation', 'paving',
  'roofing', 'plumbing', 'hvac', 'electrical', 'landscaping', 'towing', 'trucking',
  'transport', 'trucking', 'logistics', 'hauling', 'freight', 'fabrication', 'welding',
  'machine works', 'industrial', 'manufacturing',
  // institutions and public fleets
  'church', 'ministry', 'parish', 'diocese', 'school district', 'academy',
  'city of', 'town of', 'village of', 'county of', 'municipal', 'fire district',
  'highway patrol', 'state police', 'sheriff',
  // agricultural plant
  'farms', 'ranch', 'orchards', 'dairy', 'creamery',
];
// \m and \M are Postgres's start/end of word. Single backslash in the emitted
// SQL: standard_conforming_strings is on, so '\m' in a literal IS backslash-m,
// and doubling it would match a literal backslash instead of a word boundary.
const COMMERCIAL_PATTERN = COMMERCIAL_TERMS.map((t) => `\\m${t}\\M`).join('|');

// ---------------------------------------------------------------- audience intake
// A campaign file can mail a NAMED population instead of the service drive:
// intake.audienceBucket selects rows of public.vsc_audience (loaded from the
// dealership's own list, deduped against the live cohort at load time) and
// joins them to the Ferrario quotes Elevate creates for them, by VIN or by
// email. Everything after the eligible CTE is the shared machinery: one row per
// person, cohort ceiling, dealing onto send slots, the commercial hold.
//
// Three things differ from the service drive and are the reason this exists:
//   - the odometer is an ESTIMATE (vsc_audience.est_mileage, 15,000 mi/yr of
//     age) when the quote has none, and the customer confirms it to bind;
//   - ro_closed_date is the first day the vehicle was seen on the lot for the
//     visited bucket and null for the list bucket, so a deck that never says
//     "serviced on" can still be rendered without a date;
//   - nobody already enrolled in ANY campaign on this partner, by email or VIN,
//     is admitted, so the same person cannot be quoted twice under two names.
// Every campaign file on the same partner is "us": one person is marketed by one
// campaign only, whichever file enrolled them first.
const FAMILY = ALL_DEALERS
  .filter((d) => d.supabase && DEALER.supabase && d.supabase.partner_id === DEALER.supabase.partner_id)
  .map((d) => d.id);
const SIBLINGS = FAMILY.filter((id) => id !== DEALER.id);
// The root rooftop's id, under which vsc_audience rows are loaded for the family.
const AUDIENCE_ROOT_ID = (ALL_DEALERS.find((d) => FAMILY.includes(d.id) && d.intake && d.intake.audienceBucket) || {}).intake?.audienceDealerId
  || FAMILY.find((id) => !ALL_DEALERS.find((d) => d.id === id).intake?.audienceBucket) || DEALER.id;

const AUDIENCE = DEALER.intake && DEALER.intake.audienceBucket
  ? {
      bucket: DEALER.intake.audienceBucket,
      // the audience table is loaded under the ROOT rooftop's id
      dealerId: DEALER.intake.audienceDealerId || DEALER.id,
      // every campaign file on the same partner is "us" for the dedupe
      family: ALL_DEALERS
        .filter((d) => d.supabase && d.supabase.partner_id === DEALER.supabase.partner_id)
        .map((d) => d.id),
    }
  : null;
if (AUDIENCE && !/^[a-z_]+$/.test(AUDIENCE.bucket)) {
  throw new Error(`intake.audienceBucket must be a plain identifier, got ${JSON.stringify(AUDIENCE.bucket)}`);
}

const AUDIENCE_ELIGIBLE_SQL = AUDIENCE ? [
  'with eligible as (',
  '  select',
  "    encode(sha256(($1 || ':' || lower(trim(c.email)))::bytea), 'hex') as customer_key,",
  '    lower(trim(c.email)) as email,',
  '    c.first_name,',
  '    c.last_name as last_name_src,',
  '    cv.vin,',
  '    q.id::text        as ro_number,',
  AUDIENCE.bucket === 'visited'
    ? "    nullif(a.first_camera_time, '')::timestamp::date as ro_closed_date,"
    : '    null::date        as ro_closed_date,',
  '    q.created_at      as visited_at,',
  '    cv.year::text     as vehicle_year,',
  '    cv.make           as vehicle_make,',
  '    cv.model          as vehicle_model,',
  '    -- the quote odometer when Elevate recorded one, else the estimate',
  '    coalesce(cv.mileage, a.est_mileage) as vehicle_mileage,',
  '    q.service_advisor_id as advisor_name,',
  '    c.state           as garaging_state,',
  '    q.id              as quote_id',
  '  from vsc_audience a',
  '  join quotes q            on q.partner_id = $3::uuid',
  '  join customers c         on c.id  = q.customer_id',
  '  join customer_vehicles cv on cv.id = q.customer_vehicle_id',
  `  where a.dealer_id = '${AUDIENCE.dealerId}'`,
  `    and a.bucket = '${AUDIENCE.bucket}'`,
  '    -- the audience row and the quote are the same person: VIN or email',
  '    and (upper(cv.vin) = upper(a.vin) or lower(trim(c.email)) = lower(trim(a.email)))',
  '    and c.has_existing_warranty = false',
  "    and q.payment_status = 'pending'",
  "    and q.created_at > now() - ($4 || ' days')::interval",
  "    and c.email is not null and c.email <> ''",
  '    and c.opted_out = false',
  '    and coalesce(c.email_bounced, false)    = false',
  '    and coalesce(c.email_complained, false) = false',
  "    and c.first_name !~* '(ferrario|fleet|test|pdi|auto sales|motors)'",
  "    and lower(trim(c.email)) !~ '^(noemail|no|ask|test|tomtest|none|na)@'",
  "    and lower(trim(c.email)) !~ '@(no|a|abc|noemail|none|test)\\\\.(com|net|org)$'",
  "    and upper(coalesce(c.state, '')) <> 'CA'",
  '    and coalesce(cv.mileage, a.est_mileage) is not null',
  '    and coalesce(cv.mileage, a.est_mileage) <= $5',
  '    and cv.year >= extract(year from now())::int - 12',
  '    -- heavy duty trucks are not rated, by design (see HEAVY_DUTY_SQL)',
  '    and ' + HEAVY_DUTY_SQL('cv.make', 'cv.model').replace(/\n/g, '\n    '),
  '    and not exists (',
  '      select 1 from vsc_suppression s',
  '      where s.dealer_id = $1',
  "        and s.customer_key = encode(sha256(($1 || ':' || lower(trim(c.email)))::bytea), 'hex')",
  '    )',
  '    -- never someone already quoted by another campaign on this partner',
  '    and not exists (',
  '      select 1 from vsc_enrollment e',
  `      where e.dealer_id = any(array[${AUDIENCE.family.map((d) => `'${d}'`).join(', ')}])`,
  '        and (lower(e.email) = lower(trim(c.email)) or upper(e.vin) = upper(cv.vin))',
  '    )',
  '),',
  '',
] : null;

const INTAKE_SQL_SERVICE = [
  '-- Candidates, one row per QUOTE. A customer with two visits appears twice,',
  '-- which matters once the rows are counted against the cohort below.',
  'with eligible as (',
  '  select',
  "    encode(sha256(($1 || ':' || lower(trim(c.email)))::bytea), 'hex') as customer_key,",
  '    lower(trim(c.email)) as email,',
  '    c.first_name,',
  '    -- Carried only to classify the record, never stored on the enrolment. A',
  '    -- business name lands in WHICHEVER name column it was not typed into, so',
  '    -- reading first_name alone finds about half of them.',
  '    c.last_name as last_name_src,',
  '    cv.vin,',
  '    -- the service drive creates one quote per visit, so the quote IS the visit record',
  '    q.id::text        as ro_number,',
  '    q.created_at::date as ro_closed_date,',
  '    q.created_at      as visited_at,',
  '    cv.year::text     as vehicle_year,',
  '    cv.make           as vehicle_make,',
  '    cv.model          as vehicle_model,',
  '    cv.mileage        as vehicle_mileage,',
  '    q.service_advisor_id as advisor_name,',
  '    c.state           as garaging_state,',
  '    q.id              as quote_id',
  '  from quotes q',
  '  join customers c           on c.id  = q.customer_id',
  '  join customer_vehicles cv  on cv.id = q.customer_vehicle_id',

  '  where q.partner_id = $3::uuid',
  '    -- The whole premise of the campaign: no coverage on file. This is the',
  '    -- filter that matters, and payment_status is not a substitute for it.',
  '    -- Every service drive quote is pending, so that predicate excludes nobody;',
  '    -- it only ever meant "has not bought from us", which is a different thing.',
  '    -- Written as = false rather than coalesce(..., false): a null is unknown,',
  '    -- not "no coverage", and an unknown is not worth a complaint.',
  '    and c.has_existing_warranty = false',
  '    -- anyone who already bought is not a prospect',
  "    and q.payment_status = 'pending'",
  "    and q.created_at > now() - ($4 || ' days')::interval",
  '    -- contactable',
  "    and c.email is not null and c.email <> ''",
  '    and c.opted_out = false',
  '    and coalesce(c.email_bounced, false)    = false',
  '    and coalesce(c.email_complained, false) = false',

  '    -- Not a customer. The service drive carries internal records alongside',
  '    -- real ones: fleet rows, PDI entries, test rows, the group\'s other',
  '    -- rooftops, and rival dealers who took a trade. Thirteen of the first',
  '    -- 132 enrolled were one of these, two of them competing dealerships,',
  '    -- which is a phone call nobody at the store wants to take.',
  `    and c.first_name !~* '(${INTAKE_NAME_PATTERN})'`,
  '    -- Placeholder addresses. These are worse than bounces: noemail@gmail.com',
  '    -- and ask@gmail.com are real accounts belonging to strangers, so a send',
  '    -- costs a complaint on a domain that is still earning its reputation.',
  "    and lower(trim(c.email)) !~ '^(noemail|no|ask|test|tomtest|none|na)@'",
  "    and lower(trim(c.email)) !~ '@(no|a|abc|noemail|none|test)\\.(com|net|org)$'",
  ...INTAKE_STAFF_DOMAIN_SQL.map((l) => '  ' + l),

  '    -- VSCs are not sold in California',
  "    and upper(coalesce(c.state, '')) <> 'CA'",

  '    -- eligibility ceilings',
  '    -- ceiling tracks the rate card: above it we cannot quote, so we do not email',
  '    and cv.mileage is not null and cv.mileage <= $5',
  '    and cv.year >= extract(year from now())::int - 12',
  '    -- heavy duty trucks are not rated, by design (see HEAVY_DUTY_SQL)',
  '    and ' + HEAVY_DUTY_SQL('cv.make', 'cv.model').replace(/\n/g, '\n    '),
  '    -- campaign level do-not-contact, which outlives any single enrollment',
  '    and not exists (',
  '      select 1 from vsc_suppression s',
  '      where s.dealer_id = $1',
  "        and s.customer_key = encode(sha256(($1 || ':' || lower(trim(c.email)))::bytea), 'hex')",
  '    )',
  // SIBLING CAMPAIGNS AND CAMERA-SOURCED QUOTES ARE NOT SERVICE VISITS.
  //
  // The audience engine creates a quote in Elevate for every camera-sourced
  // person it prices, in the same shape as a dealership visit. On 18 Nov 2026
  // the service drive cohort cap was raised and this query, which had only
  // ever excluded its own earlier enrolments, swept 645 recall and drive-by
  // people into the service drive campaign and sent 78 of them a "you were in
  // with us on 12 November" email about a visit that never happened. Both
  // guards below are unconditional for a file with siblings on its partner.
  ...(SIBLINGS.length ? [
    '    -- never someone another campaign on this partner already holds',
    '    and not exists (',
    '      select 1 from vsc_enrollment e',
    `      where e.dealer_id = any(array[${SIBLINGS.map((d) => `'${d}'`).join(', ')}])`,
    '        and (lower(e.email) = lower(trim(c.email)) or upper(e.vin) = upper(cv.vin))',
    '    )',
    '    -- never a camera-sourced person: their quote was created by the audience',
    '    -- engine, not by a service visit, and the buckets own them',
    '    and not exists (',
    '      select 1 from vsc_audience a',
    `      where a.dealer_id = '${AUDIENCE_ROOT_ID}'`,
    '        and (upper(a.vin) = upper(cv.vin) or lower(trim(a.email)) = lower(trim(c.email)))',
    '    )',
  ] : []),
  '),',
  '',
  '-- One row per PERSON, carrying their freshest visit.',
  '--',
  '-- A customer with two service visits inside the window produced two candidate',
  '-- rows. Both are legitimately eligible, both counted against the cohort budget',
  '-- below, and then the second was thrown away by the conflict clause: a slot',
  '-- spent on nobody. Collapsing here makes the budget count people, which is what',
  '-- initial_cohort is denominated in.',
  'per_person as (',
  '  select distinct on (customer_key) *',
  '  from eligible',
  '  order by customer_key, visited_at desc',
  '),',
  '',
  '-- Freshest visits first, capped at the cohort size. Two reasons.',
  '-- Relevance: someone who was in last week remembers the visit, and the email',
  '-- refers to it by date. Volume: the backlog is a one time wall, and the daily',
  '-- send cap only chops that wall into consecutive days at the ceiling rather',
  '-- than making it a drip. Capping the cohort is what actually lowers volume,',
  '-- because total sends are cohort size times ten however slowly you feed it.',
  '--',
  '-- The limit is the cohort MINUS WHOEVER IS ALREADY ENROLLED, and that',
  '-- subtraction is the whole control. A bare `limit $6` caps one RUN, not the',
  '-- campaign, and this sweep runs hourly, so it takes a full cohort in the',
  '-- first hour, another in the second, and has the whole eligible population',
  '-- enrolled before lunch. That is the exact outcome the cohort is described',
  '-- as preventing, and it overruns the daily send cap for weeks afterwards.',
  '-- Nothing errors: intake is idempotent, every row is legitimately eligible,',
  '-- and the damage only becomes visible as a send volume pinned at the ceiling.',
  '-- One rooftop was already sitting over its own cohort from exactly this.',
  '--',
  '-- Subtracting makes initial_cohort mean what the dealer file says it means, a',
  '-- ceiling on TOTAL enrolment, and makes the hourly sweep safe: once the cohort',
  '-- is full every run enrols nobody until a human raises the number. Raising it',
  '-- is then the deliberate act it should be, and it is also the ramp lever, since',
  '-- a cohort raised in steps feeds people in at whatever rate the sending domain',
  '-- can actually carry.',
  '--',
  '-- THE ALREADY-ENROLLED MUST BE EXCLUDED BEFORE THE LIMIT, NOT AFTER.',
  '-- Relying on `on conflict do nothing` to drop them spends the budget on rows',
  '-- that are then discarded, and because the ordering is freshest first and the',
  '-- previous cohort was taken freshest first, the people already enrolled are',
  '-- exactly the rows at the top. Raising the cohort from 30 to 90 therefore',
  '-- enrolled 31 new people rather than 60, and the sweep after that enrolled',
  '-- nobody at all: the budget had shrunk to 30 and the 30 freshest candidates',
  '-- were all already in. The ramp stalls at roughly double its first step and',
  '-- stays there, silently, with every run reporting success and inserting zero.',
  'to_enrol as (',
  '  select p.* from per_person p',
  '  where not exists (',
  '    select 1 from vsc_enrollment e',
  '    where e.dealer_id = $1 and e.campaign_id = $2',
  '      and e.customer_key = p.customer_key',
  '  )',
  '  order by p.visited_at desc',
  '  limit greatest(0, $6::int - (',
  '    select count(*) from vsc_enrollment',
  '    where dealer_id = $1 and campaign_id = $2',
  '  ))',
  '),',
  '',
  '-- Deal the new rows onto upcoming send slots instead of making them all due',
  '-- immediately.',
  '--',
  '-- next_send_at used to be now(). One row a day that is harmless; a cohort',
  '-- raise it is not. Going from 30 to 90 inserted 60 rows all due at once, and',
  '-- at maxPerRun that is two hours of solid sending on a warming subdomain -',
  '-- precisely what the ramp exists to prevent. It had to be undone by hand.',
  '--',
  '-- Numbering the batch and dealing it across the window means the ramp is a',
  '-- property of the system rather than something an operator has to remember.',
  'numbered as (',
  '  select t.*, (row_number() over (order by t.visited_at desc) - 1)::int as rn',
  '  from to_enrol t',
  '),',
  'slots as (',
  '  -- Every send slot from now to 90 days out, in order. Only hours that are',
  '  -- inside the local window under both DST offsets, and only days the window',
  '  -- is open, so nothing is ever dealt onto a weekend to sit and stack.',
  '  select ts, (row_number() over (order by ts) - 1)::int as si',
  '  from (',
  '    select ((d::date + make_interval(hours => h)) at time zone \'UTC\') as ts',
  '    from generate_series(current_date::timestamp,',
  '                         current_date::timestamp + interval \'90 days\',',
  '                         interval \'1 day\') d',
  `    cross join unnest(array[${SAFE_UTC_HOURS.join(', ')}]) as h`,
  `    where extract(dow from d) = any(array[${DEALER.sending.days.join(', ')}])`,
  '  ) x',
  '  -- A slot that has already passed today would be due on arrival, which is',
  '  -- the behaviour being removed. The margin keeps a slot from going stale',
  '  -- between this select and the insert.',
  '  where ts > now() + interval \'15 minutes\'',
  ')',
  '',
  'insert into vsc_enrollment (',
  '  dealer_id, campaign_id, customer_key, email, first_name,',
  '  vin, ro_number, ro_closed_date, vehicle_year, vehicle_make, vehicle_model,',
  '  vehicle_mileage, advisor_name, garaging_state,',
  '  status, current_step, next_send_at, quote_url, quote_id',
  ')',
  'select',
  '  $1, $2, customer_key, email, first_name,',
  '  vin, ro_number, ro_closed_date, vehicle_year, vehicle_make, vehicle_model,',
  '  vehicle_mileage, advisor_name, garaging_state,',
  '  -- A corporate owned vehicle needs the commercial surcharge on the contract,',
  '  -- and nothing downstream of here can add one: 05 reads a price that was set',
  '  -- upstream. Quoting a business the consumer monthly would be a price claim we',
  '  -- cannot stand behind at checkout. Hold instead, and let a human settle it.',
  '  -- 02 claims `where status = \'active\'`, so this row is never sent until it is',
  '  -- released. See COMMERCIAL_PATTERN for why the match is deliberately narrow.',
  '  case when lower(coalesce(first_name,\'\') || \' \' || coalesce(last_name_src,\'\'))',
  `         ~ '(${COMMERCIAL_PATTERN})'`,
  "       then 'held_commercial' else 'active' end, 0,",
  `  -- ${ROWS_PER_SLOT} rows per slot across ${SAFE_UTC_HOURS.length} slots a day is ${ROWS_PER_SLOT * SAFE_UTC_HOURS.length} a day, with`,
  '  -- minutes fanned out inside the slot so no two share a timestamp. The',
  '  -- coalesce is the safety net: a batch larger than 90 days of slots would',
  '  -- otherwise write null and the row would never send at all. Better late',
  '  -- than silently stranded.',
  '  coalesce(',
  `    (select s.ts from slots s where s.si = n.rn / ${ROWS_PER_SLOT})`,
  `      + make_interval(mins => (n.rn % ${ROWS_PER_SLOT}) * 7),`,
  '    (select max(s.ts) from slots s)',
  '  ),',
  '  -- No link is built here. The quote API returns the real customer facing',
  '  -- links, so pricing fills quote_url and a locally guessed URL never exists.',
  '  null,',
  '  quote_id',
  'from numbered n',
  '-- Kept as a race guard. The not-exists above is what makes the cohort fill;',
  '-- this is what makes two concurrent sweeps safe.',
  'on conflict (dealer_id, campaign_id, customer_key) do nothing',
  'returning id, email, ro_closed_date, next_send_at;',
].join('\n');

// With an audience bucket, swap the eligible CTE and keep everything after it.
const INTAKE_SQL = AUDIENCE
  ? (() => {
      const lines = INTAKE_SQL_SERVICE.split('\n');
      const from = lines.indexOf('with eligible as (');
      const to = lines.findIndex((l) => l.startsWith('-- One row per PERSON'));
      if (from < 0 || to < 0) throw new Error('intake SQL lost its eligible CTE markers');
      return [...lines.slice(0, from), ...AUDIENCE_ELIGIBLE_SQL, ...lines.slice(to)].join('\n');
    })()
  : INTAKE_SQL_SERVICE;

const intakeNodes = [
  node('Hourly Intake Sweep', 'scheduleTrigger', 1.2, [-620, 0], {
    rule: { interval: [{ field: 'cronExpression', expression: '23 * * * *' }] },
  }),

  setNode('Campaign Config', [-380, 0], [
    ['dealer_id', DEALER.id],
    ['campaign_id', CAMPAIGN_ID],
    ['partner_id', DEALER.supabase.partner_id],
    ['window_days', String(DEALER.supabase.intake_window_days)],
    ['max_mileage', String(DEALER.supabase.max_mileage)],
    ['cohort_limit', String(DEALER.supabase.initial_cohort)],
  ]),

  pgNode('Enroll Eligible Service Customers', [-120, 0], INTAKE_SQL,
    '={{ $json.dealer_id }}, {{ $json.campaign_id }}, {{ $json.partner_id }}, {{ $json.window_days }}, {{ $json.max_mileage }}, {{ $json.cohort_limit }}'),

  node('Enrolled', 'noOp', 1, [140, 0], {}),
];

const intakePairs = [
  ['Hourly Intake Sweep', 'Campaign Config'],
  ['Campaign Config', 'Enroll Eligible Service Customers'],
  ['Enroll Eligible Service Customers', 'Enrolled'],
];

// ---------------------------------------------------------------------------
// AUDIENCE MODE ONLY: create the quote records ourselves.
//
// The service drive campaign enrols people who already have a quote, because
// Elevate's service drive integration creates one per visit. An audience
// bucket has no such feed: it is a list of VINs and emails, and nothing in
// Elevate knows them. Rather than wait on a manual import, this branch does
// what that import would do, directly in the app's own database (this
// Supabase project IS getelevatewarranty.com's database): a customers row, a
// customer_vehicles row and a quotes row per audience member. Verified 11 Nov
// 2026 on one real row: the app's AFTER INSERT webhook on customers minted
// the Clerk user within seconds, GET /api/partners/quotes/{id} then returned
// the rating and the guided_purchase_link for the new quote, and workflow 05
// needs nothing it did not already do. The one thing the quote endpoint
// insists on is make and model on the vehicle row: with them blank it
// returns links but no rating. NHTSA's free VIN decoder supplies them, fifty
// VINs a call, so a sweep creates at most fifty quotes an hour.
//
// Order matters inside the branch and is deliberate:
//   1. link audience rows to quotes that already exist for their VIN (a
//      QUOTED row, or one this branch made last hour), and copy the Clerk id
//      from customer to quote for rows created before the webhook landed.
//      The guided link works without it (tested); the sign-in link does not.
//   2. pick up to fifty audience rows that still have no quote, fewer than
//      three failed attempts, and no enrolment anywhere on this partner;
//   3. decode, then create the three rows per person in one statement, or
//      record why not, so an undecodable VIN is tried three times and parked.
// The branch hangs off Campaign Config beside the enrolment query, not in
// front of it, so a sweep with nothing to quote still enrols.
const AUDIENCE_LINK_SQL = AUDIENCE ? [
  'with linked as (',
  '  update vsc_audience a',
  '     set quote_id = q.id, quoted_at = now(), quote_error = null',
  '    from quotes q',
  '    join customer_vehicles cv on cv.id = q.customer_vehicle_id',
  `   where a.dealer_id = '${AUDIENCE.dealerId}'`,
  `     and a.bucket = '${AUDIENCE.bucket}'`,
  '     and a.quote_id is null',
  '     and q.partner_id = $1::uuid',
  '     and upper(cv.vin) = upper(trim(a.vin))',
  '  returning a.id',
  '),',
  'clerk as (',
  '  update quotes q',
  '     set clerk_user_id = c.clerk_user_id',
  '    from customers c',
  '   where q.customer_id = c.id',
  '     and q.clerk_user_id is null',
  '     and c.clerk_user_id is not null',
  '     and q.partner_id = $1::uuid',
  '  returning q.id',
  ')',
  'select (select count(*) from linked) as linked,',
  '       (select count(*) from clerk)  as clerk_backfilled;',
].join('\n') : null;

const AUDIENCE_CANDIDATES_SQL = AUDIENCE ? [
  'select a.id                 as audience_id,',
  '       upper(trim(a.vin))   as vin,',
  '       lower(trim(a.email)) as email,',
  '       a.customer_names,',
  '       a.model_year,',
  '       a.est_mileage',
  '  from vsc_audience a',
  ` where a.dealer_id = '${AUDIENCE.dealerId}'`,
  `   and a.bucket = '${AUDIENCE.bucket}'`,
  '   and a.quote_id is null',
  '   and a.quote_attempts < 3',
  "   and a.status_at_load = 'NEW'",
  '   and length(trim(a.vin)) = 17',
  "   and a.email like '%@%'",
  '   -- a quote for this VIN on this partner already exists: the link step',
  '   -- above attaches it next sweep, so do not make a second one',
  '   and not exists (',
  '     select 1 from quotes q join customer_vehicles cv on cv.id = q.customer_vehicle_id',
  '      where q.partner_id = $1::uuid and upper(cv.vin) = upper(trim(a.vin)))',
  '   -- already in a campaign on this partner, under any file: no new quote',
  '   and not exists (',
  '     select 1 from vsc_enrollment e',
  `      where e.dealer_id = any(array[${AUDIENCE.family.map((d) => `'${d}'`).join(', ')}])`,
  '        and (lower(e.email) = lower(trim(a.email)) or upper(e.vin) = upper(trim(a.vin))))',
  '   -- suppressed anywhere on this partner: no quote either',
  '   and not exists (',
  '     select 1 from vsc_suppression s',
  `      where s.dealer_id = any(array[${AUDIENCE.family.map((d) => `'${d}'`).join(', ')}])`,
  "        and s.customer_key = encode(sha256((s.dealer_id || ':' || lower(trim(a.email)))::bytea), 'hex'))",
  ' order by a.quote_attempts, a.id',
  ' limit 50;',
].join('\n') : null;

const AUDIENCE_BATCH_VINS_CODE = [
  '// One decoder call for the whole sweep. NHTSA takes up to fifty VINs joined',
  '// with semicolons and returns one result per VIN in the same order, keyed by',
  '// VIN, so the pairing back onto audience rows is by value, not position.',
  'const rows = $input.all().map((i) => i.json);',
  'if (!rows.length) return [];',
  'return [{ json: { DATA: rows.map((r) => r.vin).join(";"), count: rows.length } }];',
].join('\n');

const AUDIENCE_MATCH_CODE = [
  "const title = (s) => String(s || '').toLowerCase().replace(/(^|[\\s'-])([a-z])/g, (m, a, b) => a + b.toUpperCase());",
  '// vPIC spells makes in capitals (CHEVROLET) and most models as the maker',
  '// does (Cruze, F-150). Title case the make; leave a mixed case model alone',
  '// and only recase one that arrives shouting.',
  "const niceModel = (m) => (m && m === m.toUpperCase() && m.length > 3 && !/\\d/.test(m)) ? title(m) : (m || '');",
  '',
  "const results = ($input.first().json.Results || []);",
  'const byVin = {};',
  "for (const r of results) byVin[String(r.VIN || '').toUpperCase()] = r;",
  '',
  'const out = [];',
  "for (const item of $('Audience Needing Quotes').all()) {",
  '  const a = item.json;',
  '  const d = byVin[a.vin] || {};',
  '  // Three letter makes are initialisms (GMC, BMW, RAM) and read wrong in',
  '  // title case, so they stay upper. Kia is the one three letter make that',
  '  // is a word, and the dealer file never carries it, so the rule stays simple.',
  "  const rawMake = String(d.Make || '').trim();",
  "  const make = rawMake.length <= 3 ? rawMake.toUpperCase() : title(rawMake);",
  "  const model = niceModel(d.Model || '');",
  "  const year = parseInt(d.ModelYear, 10) || a.model_year || null;",
  "  const decodedOk = !!(make && model && year);",
  '  // Heavy duty is not rated, by design: do not create a quote, park the row.',
  "  const hd = /(^|[^0-9])F-?(2|3|4|5|6)50([^0-9]|$)/i.test(model) || /super ?duty/i.test(model)",
  "    || (/^(RAM|DODGE)$/i.test(make) && /(^|[^0-9])(2|3|4|5)500([^0-9]|$)/.test(model))",
  "    || (/^(CHEVROLET|GMC)$/i.test(make) && /(2|3)500/.test(model))",
  "    || /(^|[^0-9])E-?(3|4)50([^0-9]|$)/i.test(model) || /(express|savana) ?(3|4)500/i.test(model);",
  "  const decoded = decodedOk && !hd;",
  "  const words = String(a.customer_names || '').trim().split(/\\s+/).filter(Boolean);",
  "  const first = title(words[0] || '') || 'Customer';",
  "  const last = title(words.slice(1).join(' '));",
  '  out.push({ json: {',
  '    audience_id: a.audience_id,',
  '    email: a.email,',
  '    first_name: first,',
  '    last_name: last,',
  '    vin: a.vin,',
  "    make: decoded ? make : null,",
  "    model: decoded ? model : null,",
  '    year: decoded ? year : null,',
  // The estimate is 15,000 miles a year of age, and the rating stops at',
  '  // 150,000: every 2014 to 2016 vehicle estimated that way comes back with',
  '  // no rate at all, which threw away a third of the eligible people on the',
  '  // first night. Capping at 145,000 keeps the quote inside the top bracket',
  '  // (same price as the ceiling), reads as a plausible estimate in the email,',
  '  // and checkout re-prices on the real odometer anyway. A real reading from',
  '  // the dealership never goes through this code.',
  '    mileage: a.est_mileage == null ? null : Math.min(Number(a.est_mileage), 145000),',
  '    decoded,',
  "    err: decoded ? null : (hd ? ('heavy duty, not rated by design: ' + make + ' ' + model) : ('vin_undecodable: ' + String(d.ErrorText || 'no decoder result').slice(0, 160))),",
  '  } });',
  '}',
  'return out;',
].join('\n');

const AUDIENCE_CREATE_SQL = AUDIENCE ? [
  '-- One person, one statement. Either every row is created or the attempt',
  '-- is recorded; nothing half made. $10 says whether the VIN decoded.',
  'with p as (',
  '  select $1::int as audience_id, $2::text as email, $3::text as first_name, $4::text as last_name,',
  '         $5::text as vin, $6::text as make, $7::text as model, $8::int as year, $9::int as mileage,',
  '         $10::boolean as decoded, $11::text as err, $12::uuid as partner_id',
  '),',
  'fail as (',
  '  -- a heavy duty vehicle is parked at once (three attempts), not retried',
  "  update vsc_audience a set quote_attempts = case when p.err like 'heavy duty%' then 3 else a.quote_attempts + 1 end, quote_error = p.err",
  '    from p where a.id = p.audience_id and not p.decoded',
  '  returning a.id',
  '),',
  '-- the customer: reuse one with this email (the service drive may already',
  '-- know them), else create one. The app webhook mints the Clerk user.',
  'cust as (',
  '  insert into customers (first_name, last_name, email, has_existing_warranty)',
  '  select p.first_name, p.last_name, p.email, false from p',
  '   where p.decoded',
  '     and not exists (select 1 from customers c where lower(trim(c.email)) = p.email)',
  '  returning id',
  '),',
  'cid as (',
  '  select id from cust',
  '  union all',
  '  select c.id from customers c, p where p.decoded and lower(trim(c.email)) = p.email',
  '  order by id limit 1',
  '),',
  "-- the vehicle: reuse this customer's row for the VIN, else create it with the",
  '-- decoded make and model (the quote endpoint rates nothing without them)',
  '-- and the estimated odometer, which the customer corrects at checkout.',
  'veh as (',
  '  insert into customer_vehicles (customer_id, vin, make, model, year, mileage,',
  '                                 raw_vehicle_make, raw_vehicle_model, raw_vehicle_year, clerk_user_id)',
  '  select cid.id, p.vin, p.make, p.model, p.year, p.mileage, p.make, p.model, p.year,',
  '         (select clerk_user_id from customers where id = cid.id)',
  '    from cid, p',
  '   where not exists (select 1 from customer_vehicles cv where cv.customer_id = cid.id and upper(cv.vin) = p.vin)',
  '  returning id, customer_id, clerk_user_id',
  '),',
  'vid as (',
  '  select id, customer_id, clerk_user_id from veh',
  '  union all',
  '  select cv.id, cv.customer_id, cv.clerk_user_id from customer_vehicles cv, cid, p',
  '   where cv.customer_id = cid.id and upper(cv.vin) = p.vin',
  '  limit 1',
  '),',
  "-- the quote, in the same shape Elevate's own import leaves one: vehicle_added,",
  '-- 48 month default, unpriced. 05 prices it through the partner API.',
  'q as (',
  '  insert into quotes (customer_id, customer_vehicle_id, partner_id, status, contract_months, clerk_user_id)',
  "  select vid.customer_id, vid.id, p.partner_id, 'vehicle_added', 48, vid.clerk_user_id from vid, p",
  '  returning id',
  '),',
  'done as (',
  '  update vsc_audience a set quote_id = q.id, quoted_at = now(), quote_error = null',
  '    from q, p where a.id = p.audience_id',
  '  returning a.id',
  ')',
  'select (select id from q) as quote_id, (select count(*) from fail) as failed;',
].join('\n') : null;

if (AUDIENCE) {
  intakeNodes.push(
    pgNode('Link Existing Quotes', [-120, 220], AUDIENCE_LINK_SQL,
      "={{ $('Campaign Config').item.json.partner_id }}"),

    pgNode('Audience Needing Quotes', [140, 220], AUDIENCE_CANDIDATES_SQL,
      "={{ $('Campaign Config').item.json.partner_id }}"),

    codeNode('Batch VINs', [400, 220], AUDIENCE_BATCH_VINS_CODE),

    node('Decode VINs (NHTSA)', 'httpRequest', 4.2, [640, 220], {
      method: 'POST',
      url: 'https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVINValuesBatch/',
      sendBody: true,
      contentType: 'form-urlencoded',
      bodyParameters: {
        parameters: [
          { name: 'format', value: 'json' },
          { name: 'DATA', value: '={{ $json.DATA }}' },
        ],
      },
      options: {},
    }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 }),

    codeNode('Match Decodes', [880, 220], AUDIENCE_MATCH_CODE),

    pgNode('Create Quote Records', [1120, 220], AUDIENCE_CREATE_SQL,
      '={{ $json.audience_id }}, {{ $json.email }}, {{ $json.first_name }}, {{ $json.last_name }}, {{ $json.vin }}, {{ $json.make }}, {{ $json.model }}, {{ $json.year }}, {{ $json.mileage }}, {{ $json.decoded }}, {{ $json.err }}, {{ $(\'Campaign Config\').item.json.partner_id }}'),

    node('Quotes Created', 'noOp', 1, [1360, 220], {}),
  );
  // Campaign Config fans out: enrolment and quote creation side by side.
  intakePairs[1] = ['Campaign Config', [['Enroll Eligible Service Customers', 'Link Existing Quotes']]];
  intakePairs.push(
    ['Link Existing Quotes', 'Audience Needing Quotes'],
    ['Audience Needing Quotes', 'Batch VINs'],
    ['Batch VINs', 'Decode VINs (NHTSA)'],
    ['Decode VINs (NHTSA)', 'Match Decodes'],
    ['Match Decodes', 'Create Quote Records'],
    ['Create Quote Records', 'Quotes Created'],
  );
}

const intakeConnections = connect(intakePairs);

writeFileSync(join(ROOT, `${WF_DIR}/01-intake.json`),
  JSON.stringify(workflow('DriveOne VSC 01 Intake (' + WF_LABEL + ')', intakeNodes, intakeConnections), null, 2));

console.log('built 01-intake.json');


/* ========================================================= 2. SCHEDULER == */

const SEND_GATE_CODE = [
  '// Decides whether this hour is a send moment and how many may go out in it.',
  '// Runs before the claim so an out of window hour costs one cheap check rather',
  '// than a wasted database lease.',
  '',
  'const CFG = ' + JSON.stringify({
    timezone: DEALER.sending.timezone,
    dailyCap: DEALER.sending.dailyCap,
    days: DEALER.sending.days,
    hours: DEALER.sending.hours,
    maxPerRun: DEALER.sending.maxPerRun,
  }, null, 2) + ';',
  '',
  'const now = new Date();',
  'const parts = new Intl.DateTimeFormat("en-US", {',
  '  timeZone: CFG.timezone, weekday: "short", hour: "numeric", hour12: false,',
  '  year: "numeric", month: "2-digit", day: "2-digit",',
  '}).formatToParts(now).reduce((a, p) => (a[p.type] = p.value, a), {});',
  '',
  'const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };',
  'const weekday = DOW[parts.weekday];',
  'const hour = parseInt(parts.hour, 10) % 24;',
  '',
  'if (!CFG.days.includes(weekday)) return [];',
  'if (!CFG.hours.includes(hour)) return [];',
  '',
  '// Start of the dealer local day, as an instant the database can compare against.',
  '// Offset is derived rather than hardcoded so daylight saving is handled.',
  'const localNoon = new Date(parts.year + "-" + parts.month + "-" + parts.day + "T12:00:00Z");',
  'const shown = new Date(localNoon.toLocaleString("en-US", { timeZone: CFG.timezone }));',
  'const offsetMs = localNoon.getTime() - shown.getTime();',
  'const dayStart = new Date(localNoon.getTime() - (12 * 3600 * 1000) + offsetMs);',
  '',
  '// Spread whatever is left for today across the hours still to come, so a',
  '// backlog drains smoothly instead of arriving as one spike on a warmed domain.',
  'const hoursLeft = CFG.hours.filter((h) => h >= hour).length || 1;',
  'const perRun = Math.min(CFG.maxPerRun, Math.max(1, Math.ceil(CFG.dailyCap / hoursLeft)));',
  '',
  'return [{ json: {',
  '  dealer_id: ' + JSON.stringify(DEALER.id) + ',',
  '  campaign_id: ' + JSON.stringify(CAMPAIGN_ID) + ',',
  '  day_start: dayStart.toISOString(),',
  '  daily_cap: CFG.dailyCap,',
  '  per_run: perRun,',
  '} }];',
].join('\n');

const CLAIM_SQL = [
  '-- Atomic lease. Claims up to 200 due rows and pushes next_send_at two hours',
  '-- out in the same statement, so two scheduler runs can never double send and a',
  '-- crashed run retries instead of stranding the contact.',
  'update vsc_enrollment e',
  "set next_send_at = now() + interval '2 hours', updated_at = now()",
  'where e.id in (',
  '  select id from vsc_enrollment',
  "  where status = 'active'",
  '    and next_send_at <= now()',
  '    and dealer_id = $1',
  '    and campaign_id = $2',
  '    -- suppression is re-checked here, not just at intake, because someone can',
  '    -- unsubscribe on day 11 of a 60 day campaign',
  '    and not exists (',
  '      select 1 from vsc_suppression s',
  '      where s.dealer_id = vsc_enrollment.dealer_id',
  '        and s.customer_key = vsc_enrollment.customer_key',
  '    )',
  '    -- never claim a row that cannot produce a complete email',
  '    and monthly_payment is not null',
  '    and quote_url is not null',
  '    -- and never a link that has already expired. Better a missed send than',
  '    -- a Buy now button that goes nowhere; pricing refreshes these and the',
  '    -- row comes back on the next sweep.',
  "    and (quote_expires_at is null or quote_expires_at > now() + interval '30 minutes')",
  '    -- give up eventually. Without a ceiling one undeliverable address is',
  '    -- claimed, fails and is re-claimed every run for sixty days, taking a',
  '    -- slot from someone reachable each time.',
  '    and send_attempts < 5',
  '  order by next_send_at',
  '  -- The daily cap is applied here, inside the same statement that leases the',
  '  -- rows, so two scheduler runs racing cannot jointly exceed it.',
  '  limit least(',
  '    $3::int,',
  '    greatest(0, $4::int - (',
  '      select count(*) from vsc_send_log',
  '      where dealer_id = $1 and campaign_id = $2 and sent_at >= $5::timestamptz',
  '    ))',
  '  )',
  '  for update skip locked',
  ')',
  'returning e.*;',
].join('\n');

const PREPARE_SEND_CODE = [
  'const SCHEDULE = ' + JSON.stringify(SCHEDULE, null, 2) + ';',
  'const LAST_STEP = ' + LAST_STEP + ';',
  '',
  '// Timing and throughput are decided by Send Window Gate before the claim, so',
  '// this step is only about turning a claimed row into a renderable email.',
  '',
  "const crypto = require('crypto');",
  '',
  "const fmtMoney = (v) => (v === null || v === undefined || v === '') ? null",
  '  : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(v));',
  '',
  '// Whole dollar amounts lose the cents. The monthly figure keeps them because',
  '// that is the number the customer is agreeing to and it has to be exact.',
  '// The contract total is a reference figure sitting in small type under it,',
  '// and "$3,364 total" is easier to hold in your head than "$3,364.00 total".',
  '// A total that genuinely has cents still shows them.',
  "const fmtWhole = (v) => (v === null || v === undefined || v === '') ? null",
  '  : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD",',
  '      maximumFractionDigits: Number(v) % 1 === 0 ? 0 : 2 }).format(Number(v));',
  '',
  '// Names arrive from the DMS in block capitals: 129 of the first 132 enrolled',
  '// were like this. "ERIC, one thing was missing from your file" reads as a',
  '// broken mail merge, which is the exact impression a note written as if from',
  '// the service drive cannot afford. Only recased when the source is entirely',
  '// upper case, so a name someone typed properly is never mangled, and McBride',
  "// and O'Brien survive the round trip.",
  'const properName = (s) => {',
  '  const t = String(s == null ? "" : s).trim();',
  '  if (!t || t !== t.toUpperCase()) return t;',
  '  return t.toLowerCase()',
  '    .replace(/(^|[\\s\'\\-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase())',
  "    .replace(/\\bMc([a-z])/g, (m, ch) => 'Mc' + ch.toUpperCase());",
  '};',
  '',
  '// The DMS stores a RAM 1500 with a model of "1500" and nothing else, so a',
  '// subject reading "{{vehicle_model}} math, briefly" arrives as "1500 math,',
  '// briefly" and a body line becomes "your 1500". 24 of the first 150 enrolled',
  '// are RAM 1500s, so that is one in six people getting a subject line that',
  '// reads like a typo. Prefixing the make only when the model is bare digits',
  '// fixes every usage at once, and the copy never prints the make on its own,',
  '// so "RAM RAM 1500" cannot happen. Makes of three characters or fewer keep',
  '// their capitals, because GMC and BMW are not Gmc and Bmw.',
  'const vehicleLabel = (make, model) => {',
  '  const mo = String(model == null ? "" : model).trim();',
  '  const mk = String(make == null ? "" : make).trim();',
  '  if (!mo) return "your vehicle";',
  '  if (!/^[0-9]+$/.test(mo) || !mk) return mo;',
  '  return (mk.length <= 3 ? mk.toUpperCase() : properName(mk)) + " " + mo;',
  '};',
  '',
  '// Coverage is ADDITIVE from the day the policy is bought: the term and the',
  '// mileage are added on top of where the car is today, not measured back to',
  '// its in-service date. So this reads as "more", never as a ceiling.',
  '// A null is unknown, not unlimited, so it falls back to a neutral line rather',
  '// than claiming a benefit we cannot prove.',
  'const coverageLabel = (miles, months) => {',
  '  const n = Number(miles);',
  '  const m = Number(months);',
  '  const milePart = (miles === null || miles === undefined || !isFinite(n) || n <= 0) ? null',
  '    : (n >= 999999 ? "unlimited miles" : n.toLocaleString("en-US") + " more miles");',
  '  const monthPart = (!isFinite(m) || m <= 0) ? null : m + " more months";',
  '  if (monthPart && milePart) return monthPart + ", " + milePart;',
  '  if (milePart)  return milePart;',
  '  if (monthPart) return monthPart;',
  '  return "Coverage shown on your quote";',
  '};',
  '',
  'const out = [];',
  '',
  'for (const item of $input.all()) {',
  '  const r = item.json;',
  '',
  '  // An email that shows a blank or wrong price is worse than an email not sent.',
  '  // The enrollment row is priced by the same engine that prices quotes; if that',
  '  // has not happened yet, skip and pick it up on a later sweep.',
  '  if (r.monthly_payment === null || r.monthly_payment === undefined) continue;',
  '  if (!r.quote_url) continue;  // a Buy now button must have somewhere to go',
  '',
  '  const nextStep = (r.current_step || 0) + 1;',
  '  if (nextStep > LAST_STEP) continue;',
  '',
  '  const plan = SCHEDULE.find((s) => s.step === nextStep);',
  '  if (!plan) continue;',
  '',
  '  // Deterministic subject line split. Same contact always gets the same arm,',
  '  // so results stay readable across the whole 60 days.',
  "  const bucket = parseInt(crypto.createHash('md5').update(r.customer_key + ':' + nextStep).digest('hex').slice(0, 2), 16);",
  "  let variant = bucket % 2 === 0 ? 'a' : 'b';",
  '',
  '  // A subject line cannot greet someone by a name we do not have.',
  '  //',
  '  // Ferrario\'s feed carries 50 records whose first_name is the literal string',
  '  // "First" and last_name "Last" - real people, with real emails and real',
  '  // vehicles, whose names simply were not captured. They cluster in the most',
  '  // recent quotes, so the freshest-first intake took 28 of them into the first',
  '  // cohort of 29. Step 1 variant A is "{{first_name}}, one thing was missing',
  '  // from your file", which rendered as "First, one thing was missing from your',
  '  // file" to half of them. Nothing errored: "First" is a non-empty string, so',
  '  // the || "there" fallback never fired and the merge-tag guard saw a resolved',
  '  // tag. Caught only because a dry run put the subject lines in front of a human.',
  '  //',
  '  // Rather than drop those customers or invent a greeting, fall through to the',
  '  // other arm when the chosen one needs a name. Step 1 variant B is "Your',
  '  // {{vehicle_model}} is covered. You are not.", which reads correctly for',
  '  // everybody. Only step 1 carries a name tag, so this changes nothing else,',
  '  // and a contact with a real name keeps the deterministic 50/50 split.',
  '  const UNUSABLE_NAME = /^(first|last|first *name|last *name|customer|unknown|none|n\\/?a|null|test)$/i;',
  '  const cleanName = properName(r.first_name);',
  '  const knownName = !!cleanName && !UNUSABLE_NAME.test(cleanName.trim());',
  '  const needsName = (v) => /\\{\\{first_name\\}\\}/.test(v === "a" ? plan.subject : plan.subjectAlt);',
  '  if (!knownName && needsName(variant) && !needsName(variant === "a" ? "b" : "a")) {',
  '    variant = variant === "a" ? "b" : "a";',
  '  }',
  '  const subject = variant === "a" ? plan.subject : plan.subjectAlt;',
  '',
  '  // Compute the real next_send_at from enrolment date, not from "now", so a',
  '  // delayed run never compresses or stretches the rest of the cadence.',
  '  const created = new Date(r.created_at);',
  '  const following = SCHEDULE.find((s) => s.step === nextStep + 1);',
  '  const nextSendAt = following',
  '    ? new Date(created.getTime() + following.day * 86400000)',
  '    : null;',
  '  if (nextSendAt) {',
  '    // Never sooner than three days from now, whatever the enrolment date says.',
  '    //',
  '    // Every step is dated from created_at so that a delayed run cannot',
  '    // compress the cadence. That is right while the campaign is running and',
  '    // catastrophic on the day it starts, because a contact enrolled weeks',
  '    // before launch has steps 1, 2 and 3 all dated in the past. Nothing in',
  '    // the claim stops a row being re-claimed the moment it is advanced, so',
  '    // they arrive in three consecutive hourly runs. Three marketing emails',
  '    // in three hours is the fastest way to turn someone who would have',
  '    // bought into a spam complaint, and the daily cap does not catch it:',
  '    // the cap counts sends across the campaign, not per person.',
  '    //',
  '    // Three days is the tightest real gap in the cadence (d0 to d3), so the',
  '    // floor can never make the sequence faster than it was designed to be.',
  '    // It only ever slows a backlog down.',
  '    const MIN_GAP_DAYS = 3;',
  '',
  '    // Normalise the hour BEFORE comparing against the floor, and build the',
  '    // floor at the same hour. Clamping raw timestamps and then setting the',
  '    // hour lets the hour change move a date back under the floor by up to a',
  '    // day: a send computed for Friday 23:00 became Friday 14:00, which was',
  '    // below a floor of Friday 23:00, so it was rejected and pushed a full',
  '    // week to the next window day. That alone turned a 3 day gap into 7.',
  '    //',
  '    // The hour used to be a single constant, 14:00 UTC, chosen because it is',
  '    // inside the window either side of a daylight saving shift. It was right',
  '    // about DST and wrong about everything else: every row advanced by every',
  '    // run got the SAME timestamp, so a cohort arrived as one block. 29 rows',
  '    // sat at exactly Tue 13 Oct 10:00, and that was the whole of a weekend',
  '    // backlog pointed at one hour of one morning. The day snapping below was',
  '    // working; there was simply no spread inside the day.',
  '    //',
  '    // So the hour is now a deterministic slot per contact and step, drawn',
  '    // from the hours that are inside the window under BOTH offsets, with a',
  '    // minute to match. Same contact, same step, same answer however often',
  '    // the sweep runs, and a cohort fans out across the day instead of',
  '    // stacking. The floor is built at that same hour and minute, which is',
  '    // what keeps the comparison above honest.',
  '    const SAFE_UTC_HOURS = ' + JSON.stringify(SAFE_UTC_HOURS) + ';',
  '    // Seeded on the CONTACT ALONE, never on the step. Seeding it per step',
  '    // spreads the cohort just as well and quietly breaks the cadence: a',
  '    // contact whose step 2 lands at 20:00 and step 3 at 14:00 three days',
  '    // later is 2.75 days apart, under the three day minimum that exists so',
  '    // nobody gets two marketing emails in quick succession. Constant per',
  '    // contact means every gap stays whole days, exactly as the deck wrote',
  '    // them, while different contacts still fan out across the window.',
  '    const slotSeed = parseInt(crypto.createHash("md5")',
  '      .update(r.customer_key + ":slot").digest("hex").slice(0, 8), 16);',
  '    const slotHour = SAFE_UTC_HOURS[slotSeed % SAFE_UTC_HOURS.length];',
  '    const slotMinute = (Math.floor(slotSeed / SAFE_UTC_HOURS.length) % 12) * 5;',
  '    nextSendAt.setUTCHours(slotHour, slotMinute, 0, 0);',
  '    const floor = new Date(Date.now());',
  '    floor.setUTCHours(slotHour, slotMinute, 0, 0);',
  '    floor.setUTCDate(floor.getUTCDate() + MIN_GAP_DAYS);',
  '    if (nextSendAt.getTime() < floor.getTime()) nextSendAt.setTime(floor.getTime());',
  '',
  '    // Move the send onto the nearest day in the window, not the next one.',
  '    //',
  '    // Weekends are excluded, so many target dates have to move. How they',
  '    // move decides whether the deck ships intact.',
  '    //',
  '    // Searching forward only, which is the obvious implementation, destroys',
  '    // the cadence. Pin a contact to one weekday and every gap becomes',
  '    // exactly seven days, because a 3 day gap and an 8 day gap both land on',
  '    // the same next occurrence of that weekday. The deck says 3,4,5,6,7,7,',
  '    // 8,8,12 and what shipped was 7,7,7,7,7,7,7,7,7: email 2 was written to',
  '    // arrive three days after the visit and arrived eight days after, and a',
  '    // 60 day campaign quietly became 64. Nothing errored, which is why it',
  '    // survived a volume simulation that only ever measured peak daily load.',
  '    //',
  '    // Searching outward keeps the shape. A Friday target falls back to',
  '    // Thursday rather than waiting until Tuesday, so the gap stays close to',
  '    // what was written. It still spreads the load, which was the original',
  '    // point: Fri and Sat fall back to Thu, Sun and Mon push forward to Tue,',
  '    // so the four days outside the window divide between two days inside it',
  '    // instead of all draining into Tuesday.',
  '    //',
  '    // The hash only breaks ties now, so the choice stays deterministic: the',
  '    // same contact and step always resolve to the same date however often',
  '    // the sweep runs.',
  // Compiled from the dealer file, never written twice. It was hardcoded here
  // as [2,3,4] while the config said something else, so widening the window in
  // config changed the Send Window Gate and left the scheduling arithmetic
  // untouched - the same silent disagreement between config and behaviour that
  // this whole section exists to fix.
  '    const WINDOW_DAYS = ' + JSON.stringify(DEALER.sending.days) + ';',
  '    const tieBreak = parseInt(crypto.createHash("md5").update(r.customer_key + ":dow").digest("hex").slice(0, 4), 16) % 2 === 0 ? -1 : 1;',
  '    let snapped = null;',
  '    for (let delta = 0; delta <= 6 && snapped === null; delta++) {',
  '      const dirs = delta === 0 ? [0] : [tieBreak, -tieBreak];',
  '      for (const dir of dirs) {',
  '        const cand = new Date(nextSendAt.getTime() + dir * delta * 86400000);',
  '        if (!WINDOW_DAYS.includes(cand.getUTCDay())) continue;',
  '        // Falling back must never breach the floor, or a backlog would',
  '        // land earlier than the three day minimum it was just given.',
  '        if (cand.getTime() < floor.getTime()) continue;',
  '        snapped = cand;',
  '        break;',
  '      }',
  '    }',
  '    if (snapped) nextSendAt.setTime(snapped.getTime());',
  '  }',
  '',
  '  out.push({',
  '    json: {',
  '      enrollment_id: r.id,',
  '      dealer_id: r.dealer_id,',
  '      campaign_id: r.campaign_id,',
  '      customer_key: r.customer_key,',
  '      step: nextStep,',
  '      slug: plan.slug,',
  '      variant,',
  '      subject,',
  '      is_last_step: nextStep >= LAST_STEP,',
  '      next_send_at: nextSendAt ? nextSendAt.toISOString() : null,',
  '      merge: {',
  '        first_name: knownName ? cleanName : "there",',
  '        vehicle_year: r.vehicle_year || "",',
  '        vehicle_make: r.vehicle_make || "",',
  '        vehicle_model: vehicleLabel(r.vehicle_make, r.vehicle_model),',
  '        vehicle_mileage: r.vehicle_mileage ? Number(r.vehicle_mileage).toLocaleString("en-US") : "",',
  '        monthly_payment: fmtMoney(r.monthly_payment),',
  '        down_payment: fmtMoney(r.down_payment),',
  '        coverage_label: coverageLabel(r.coverage_miles, r.contract_months),',
  '        payment_term: r.payment_term === null || r.payment_term === undefined ? "" : String(r.payment_term),',
  '        contract_price: fmtWhole(r.contract_price),',
  '        last_ro_date: r.ro_closed_date',
  '          ? new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(r.ro_closed_date))',
  '          : "your last visit",',
  '        advisor_name: r.advisor_name || "",',
  '        // The API owns this URL. Append tracking only, never rebuild it.',
  '        quote_url: r.quote_url + (r.quote_url.indexOf("?") === -1 ? "?" : "&") + "step=" + nextStep + "&" + ' + JSON.stringify(DEALER.campaign.utm) + ',',
  '        unsubscribe_url: ' + JSON.stringify(UNSUB_BASE) + ' + "?k=" + r.customer_key + "&d=" + r.dealer_id,',
  '        preferences_url: ' + JSON.stringify(UNSUB_BASE) + ' + "?k=" + r.customer_key + "&d=" + r.dealer_id,',
  '      },',
  '    },',
  '  });',
  '}',
  '',
  'return out;',
].join('\n');

const RENDER_CODE = [
  '// Merge tag substitution. The templates ship with offer facts already baked in',
  '// by email/build.mjs, so only recipient level tags remain here.',
  '',
  '// Paired by position, NOT by $itemIndex. A Code node runs once for all items,',
  '// so $itemIndex does not advance with the loop: it is fixed, and',
  '// itemMatching($itemIndex) hands back item zero on every pass. Here that',
  '// would have rendered all forty five emails in a batch from the first',
  '// recipient\'s data and sent one person\'s name, price and quote link to',
  '// forty four strangers. Caught in the pricing sweep, where the same mistake',
  '// pointed 100 rating results at a single enrolment row.',
  '// Load Template returns one row per input item in order, so index i lines up.',
  'const prep = $(\'Prepare Send\').all();',
  'const rows = $input.all();',
  'if (prep.length !== rows.length) {',
  '  throw new Error("Prepare Send produced " + prep.length + " items but Load Template returned " + rows.length + ". Positional pairing is no longer safe, so nothing is sent.");',
  '}',
  '',
  'const out = [];',
  'for (let i = 0; i < rows.length; i++) {',
  '  const item = rows[i];',
  '  const prepared = prep[i].json;',
  '  let html = item.json.html || "";',
  '  // The subject is merged too. It used to be passed through untouched, which',
  '  // meant step 1 variant A went out reading literally',
  '  // "{{first_name}}, one thing was missing from your file" to half the cohort:',
  '  // a perfect email behind the one line that proves nobody checked. Four',
  '  // subject variants across steps 1, 2 and 9 carry tags.',
  '  let subject = String(prepared.subject == null ? "" : prepared.subject);',
  '',
  '  if (typeof html !== "string" || html.length < 500) {',
  '    throw new Error("No template row for step " + prepared.step + " (" + prepared.slug + "). Run npm run publish:templates.");',
  '  }',
  '',
  '  for (const [k, v] of Object.entries(prepared.merge)) {',
  '    const tag = "{{" + k + "}}";',
  '    const val = String(v == null ? "" : v);',
  '    html    = html.split(tag).join(val);',
  '    subject = subject.split(tag).join(val);',
  '  }',
  '',
  '  const leftover = (html + "\\n" + subject).match(/\\{\\{[a-z_]+\\}\\}/g);',
  '  if (leftover) {',
  '    // Fail loudly. A merge tag reaching a customer inbox is worse than a missed send.',
  '    throw new Error("Unresolved merge tags in step " + prepared.step + ": " + [...new Set(leftover)].join(", "));',
  '  }',
  '  if (!subject.trim()) {',
  '    throw new Error("Empty subject for step " + prepared.step + " (" + prepared.slug + ").");',
  '  }',
  '',
  '  out.push({ json: { ...prepared, subject, html } });',
  '}',
  'return out;',
].join('\n');

const schedulerNodes = [
  node('Every Hour', 'scheduleTrigger', 1.2, [-620, 0], {
    rule: { interval: [{ field: 'cronExpression', expression: '7 * * * *' }] },
  }),

  codeNode('Send Window Gate', [-400, 0], SEND_GATE_CODE),

  pgNode('Claim Due Enrollments', [-180, 0], CLAIM_SQL,
    '={{ $json.dealer_id }}, {{ $json.campaign_id }}, {{ $json.per_run }}, {{ $json.daily_cap }}, {{ $json.day_start }}'),

  ifNode('Anything Due?', [40, 0], [cond('={{ $json.id }}', 'exists', '', 'string')]),

  codeNode('Prepare Send', [260, -100], PREPARE_SEND_CODE),

  pgNode('Load Template', [480, -100],
    [
      '-- Templates live in the same database as the enrolment state, published by',
      '-- npm run publish:templates. Reading them here rather than fetching them over',
      '-- HTTPS removes the need for public hosting, a deployment protection carve',
      '-- out, and a base URL in config, and removes a failure mode: a template that',
      '-- could not be loaded used to mean a failed send.',
      'select html from vsc_email_template',
      'where dealer_id = $1 and campaign_id = $2 and slug = $3;',
    ].join('\n'),
    '={{ $json.dealer_id }}, {{ $json.campaign_id }}, {{ $json.slug }}'),

  codeNode('Render Merge Tags', [700, -100], RENDER_CODE),

  // Sends through Resend rather than the dealership's own mailbox over SMTP.
  //
  // The dealership does not permit SMTP access and authenticates its own
  // systems with OAuth against Microsoft, so the original design of sending
  // from their warmed mailbox is not available. Resend signs as the domain
  // with DKIM instead, so mail still comes from bobjohnsonauto.com, the
  // reputation still accrues to the dealership, and Reply-To still lands in
  // their inbox. What is lost is the copy in their Sent Items.
  //
  // What is gained is worth naming. Bounces and complaints arrive as webhooks
  // rather than as mail to be parsed out of an inbox, which deletes the IMAP
  // watcher and the most fragile part of this system. And an HTTP call can set
  // headers, which the SMTP node could not, so List-Unsubscribe finally works.
  node('Send via Resend', 'httpRequest', 4.2, [920, -100], {
    method: 'POST',
    url: 'https://api.resend.com/emails',
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendBody: true,
    specifyBody: 'json',
    // itemMatching($itemIndex) is correct HERE and wrong inside a Code node:
    // node parameters are evaluated once per item, so $itemIndex is this item.
    // $vars.DRY_RUN is an email address. Set it and every message in the run
    // goes there instead of to the customer, with the intended recipient
    // printed in the subject line, so a full forty five row run can be read in
    // one inbox before anybody outside sees anything. Unset, this is a normal
    // send: absent means live, which is the safe default for a variable
    // someone might forget exists.
    //
    // The lookup is repeated rather than hoisted into a local. n8n expressions
    // are evaluated in a sandbox and an IIFE is not worth the risk on the node
    // that talks to customers.
    jsonBody: '={{ JSON.stringify({'
      + ' from: ' + JSON.stringify(SEND_FROM) + ','
      + ' to: [ $vars.DRY_RUN || $("Claim Due Enrollments").itemMatching($itemIndex).json.email ],'
      + ' reply_to: ' + JSON.stringify(SEND_REPLY_TO) + ','
      + ' subject: ($vars.DRY_RUN ? "[DRY RUN -> " + $("Claim Due Enrollments").itemMatching($itemIndex).json.email + "] " : "") + $json.subject,'
      + ' html: $json.html,'
      // Which campaign this send belongs to, carried on the message itself.
      // Resend's webhook is account wide and its payload names neither the
      // sending domain nor anything of ours, so a bounce arriving at 03 has
      // no other way of knowing which dealer_id's enrolment to exit. 03 reads
      // this tag first and falls back to its own baked-in id only for a
      // payload that lacks it (hand posted events, mail sent before this tag
      // existed). Tag values may only be ASCII letters, digits, underscores
      // and dashes, which every dealer id already satisfies.
      + ' tags: [ { name: "dealer_id", value: ' + JSON.stringify(DEALER.id) + ' }, { name: "campaign_id", value: ' + JSON.stringify(CAMPAIGN_ID) + ' } ],'
      // One click unsubscribe, which Google and Yahoo expect from bulk senders
      // and which the SMTP node could never provide. The Edge Function already
      // only acts on POST, so it satisfies List-Unsubscribe-Post as written.
      + ' headers: {'
      + ' "List-Unsubscribe": "<" + $json.merge.unsubscribe_url + ">",'
      + ' "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"'
      + ' } }) }}',
    options: {
      // Resend allows two requests a second. A run of 45 fired at once would be
      // rate limited, and a 429 here reads as a failed send rather than as
      // back pressure, so the pace is set deliberately instead.
      batching: { batch: { batchSize: 2, batchInterval: 1100 } },
    },
  }, {
    credentials: { httpHeaderAuth: { id: 'REPLACE_RESEND_CRED_ID', name: 'Resend API' } },
    onError: 'continueErrorOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
  }),

  // A dry run must not advance anybody. Redirecting the mail and then writing
  // the send log and bumping current_step would mark forty five real customers
  // as having received email 1 that they never got, and they would silently
  // start at email 2. So the state writes sit behind this gate, and a dry run
  // stops here.
  //
  // What a dry run does still do is claim, which pushes next_send_at two hours
  // out. That is self healing: the rows come back on a later sweep.
  ifNode('Dry Run?', [1140, -300], [cond('={{ !!$vars.DRY_RUN }}', 'true', '', 'boolean')]),

  node('Dry Run Stop (nothing advanced)', 'noOp', 1, [1360, -380], {}),

  pgNode('Log Send', [1140, -200],
    [
      'insert into vsc_send_log (enrollment_id, dealer_id, campaign_id, step, subject, variant, provider_message_id)',
      'values ($1, $2, $3, $4, $5, $6, $7)',
      '-- vsc_send_log_once makes a retry after a partial failure safe.',
      'on conflict (enrollment_id, step) do nothing;',
    ].join('\n'),
    "={{ $('Render Merge Tags').itemMatching($itemIndex).json.enrollment_id }}, {{ $('Render Merge Tags').itemMatching($itemIndex).json.dealer_id }}, {{ $('Render Merge Tags').itemMatching($itemIndex).json.campaign_id }}, {{ $('Render Merge Tags').itemMatching($itemIndex).json.step }}, {{ $('Render Merge Tags').itemMatching($itemIndex).json.subject }}, {{ $('Render Merge Tags').itemMatching($itemIndex).json.variant }}, {{ $json.id }}"),

  pgNode('Advance State', [1360, -200],
    [
      'update vsc_enrollment',
      'set current_step = $2,',
      '    last_sent_at = now(),',
      '    updated_at  = now(),',
      "    -- A bounce or complaint can arrive while this run is still finishing",
      "    -- (03 exited a row at 16:07:18 on 12 Nov 2026 and this statement set it",
      "    -- back to active at 16:07:20). Never resurrect a row that has left.",
      "    status      = case when status <> 'active' then status",
      "                       when $3::boolean then 'completed' else 'active' end,",
      '    -- a completed row parks far in the future rather than being deleted,',
      '    -- so reporting and re-entry logic still have something to read',
      "    next_send_at = coalesce($4::timestamptz, now() + interval '100 years')",
      'where id = $1;',
    ].join('\n'),
    "={{ $('Render Merge Tags').itemMatching($itemIndex).json.enrollment_id }}, {{ $('Render Merge Tags').itemMatching($itemIndex).json.step }}, {{ $('Render Merge Tags').itemMatching($itemIndex).json.is_last_step }}, {{ $('Render Merge Tags').itemMatching($itemIndex).json.next_send_at }}"),

  // A send that failed used to land on a no-op, which meant the run finished
  // GREEN with zero emails out. A dead campaign looked exactly like a quiet
  // one: the cron ticking hourly, every execution a green tick, and nobody
  // finding out until someone asked why there were no replies. Every failed
  // send now leaves a trace in the row and then takes the run down, so it
  // reaches the error workflow and the Slack alert.
  pgNode('Record Send Failure', [1140, 0],
    [
      '-- The claim already pushed next_send_at two hours out, so a transient',
      '-- failure retries on its own. This is about leaving evidence, and about',
      '-- giving up eventually: five failures and the row stops being claimed,',
      '-- the same ceiling pricing uses, so one poisoned address cannot occupy',
      '-- a slot in every run forever.',
      'update vsc_enrollment',
      'set send_attempts       = send_attempts + 1,',
      '    send_error          = left($2, 500),',
      '    last_send_error_at  = now(),',
      '    updated_at          = now()',
      'where id = $1;',
    ].join('\n'),
    "={{ $('Render Merge Tags').itemMatching($itemIndex).json.enrollment_id }}, {{ $json.error || 'unknown Resend failure' }}"),

  codeNode('Fail Loudly', [1360, 0], [
    '// Turns a swallowed send failure into a red execution. n8n routes send',
    '// errors to this branch instead of stopping the run, which is right for',
    '// the other items in the batch but wrong for the run as a whole: without',
    '// this throw the workflow reports success having sent nothing.',
    'const failures = $input.all();',
    'const reasons = [...new Set(failures.map((f) => String((f.json && f.json.error) || "unknown")))];',
    'throw new Error(',
    '  failures.length + " of this run\'s sends failed and were not delivered. " +',
    '  "Reasons: " + reasons.join(" | ") + ". " +',
    '  "The rows carry send_error and will retry in two hours, up to five attempts."',
    ');',
  ].join('\n')),

  node('Nothing Due', 'noOp', 1, [260, 140], {}),
];

const schedulerConnections = connect([
  ['Every Hour', 'Send Window Gate'],
  ['Send Window Gate', 'Claim Due Enrollments'],
  ['Claim Due Enrollments', 'Anything Due?'],
  ['Anything Due?', ['Prepare Send', 'Nothing Due']],
  ['Prepare Send', 'Load Template'],
  ['Load Template', 'Render Merge Tags'],
  ['Render Merge Tags', 'Send via Resend'],
  ['Send via Resend', ['Dry Run?', 'Record Send Failure']],
  ['Dry Run?', ['Dry Run Stop (nothing advanced)', 'Log Send']],
  ['Log Send', 'Advance State'],
  ['Record Send Failure', 'Fail Loudly'],
]);

writeFileSync(join(ROOT, `${WF_DIR}/02-scheduler.json`),
  JSON.stringify(workflow('DriveOne VSC 02 Scheduler (' + WF_LABEL + ')', schedulerNodes, schedulerConnections), null, 2));

console.log('built 02-scheduler.json');

/* ============================================================ 3. EVENTS == */

const CLASSIFY_CODE = [
  '// ===================================================================',
  '// One map for every way a contact can leave the campaign. Adding a new',
  '// provider or a new exit signal means adding a line here, not rewiring.',
  '// Accepts DriveOne checkout events, Resend delivery events, and raw strings.',
  '// ===================================================================',
  '',
  'const EVENTS = {',
  "  // DriveOne checkout and CRM",
  "  'vsc.purchased':      { exit: 'purchased',    suppress: false },",
  "  'vsc.quote_started':  { exit: null,           suppress: false },",
  "  'vehicle.sold':       { exit: 'vehicle_sold', suppress: false },",
  "  'customer.has_vsc':   { exit: 'has_vsc',      suppress: false },",
  "  'manual.exit':        { exit: 'manual',       suppress: false },",
  '',
  '  // Preference and consent',
  "  'email.unsubscribed': { exit: 'unsubscribed', suppress: true },",
  "  'unsubscribe':        { exit: 'unsubscribed', suppress: true },",
  '',
  '  // Resend webhook event names',
  "  'email.bounced':      { exit: 'bounced',      suppress: true },",
  "  'email.complained':   { exit: 'complained',   suppress: true },",
  "  'email.delivery_delayed': { exit: null,       suppress: false },",
  '};',
  '',
  'const out = [];',
  'for (const item of $input.all()) {',
  '  const p = item.json.body || item.json;',
  '',
  '  const type = String(p.type || p.event || p.event_type || "").trim().toLowerCase();',
  '  const rule = EVENTS[type];',
  '',
  '  // A bounce is not automatically permanent. Resend passes the underlying',
  '  // classification through as data.bounce.type: Permanent, Transient or',
  '  // Undetermined. Transient is a full mailbox or a greylisting server, and',
  '  // suppressing on one would burn a good address over a condition that clears',
  '  // by itself. Only Permanent ends the relationship. A bounce that arrives',
  '  // without a classification is treated as permanent, which is what the old',
  '  // IMAP watcher produced and what a hand posted event will look like.',
  '  const bounceType = String(p.data?.bounce?.type || p.bounce?.type || "").trim().toLowerCase();',
  '  const soft = type === "email.bounced" && bounceType !== "" && bounceType !== "permanent";',
  '',
  '  // customer_key is preferred. Fall back to hashing whatever email we were given.',
  "  const crypto = require('crypto');",
  // item.json.params, not $json.params. This Code node runs once for all items,
  // and $json is only bound in run-once-per-item mode: reading it here is a
  // ReferenceError that takes down every event, valid ones included.
  // Resend webhooks carry the send's tags as an object ({ dealer_id: "x" });
  // the send API and some older payloads use the array form. Either names
  // the bucket the message came from, which matters because every bucket's
  // 03 receives every event on the account.
  '  const tagsRaw = p.data?.tags || p.tags || null;',
  '  const tags = Array.isArray(tagsRaw)',
  '    ? Object.fromEntries(tagsRaw.filter(t => t && t.name).map(t => [t.name, t.value]))',
  '    : (tagsRaw && typeof tagsRaw === "object" ? tagsRaw : {});',
  '  // Tags win. The Resend door stamps params.dealer with the dealer that owns the',
  '  // webhook, but the account-wide webhook carries every campaign\'s events, so the',
  '  // send\'s own tags are the only thing that names the right dealer. First sends',
  '  // on 12 Nov 2026 filed bucket bounces under ferrario-ford because the path',
  '  // parameter was consulted before the tags.',
  '  const dealer_id = tags.dealer_id || p.dealer_id || p.dealer || item.json.params?.dealer || "' + DEALER.id + '";',
  '  const email = (p.email || p.data?.to?.[0] || p.to || "").toString().trim().toLowerCase();',
  '  const customer_key = p.customer_key',
  '    || (email ? crypto.createHash("sha256").update(dealer_id + ":" + email).digest("hex") : null);',
  '',
  '  out.push({',
  '    json: {',
  '      received_type: type,',
  '      known: !!rule,',
  '      actionable: !!(rule && rule.exit && customer_key && !soft),',
  '      exit_reason: rule ? rule.exit : null,',
  '      suppress: rule ? !!rule.suppress && !soft : false,',
  '      soft_bounce: soft,',
  '      bounce_type: bounceType || null,',
  '      dealer_id,',
  '      customer_key,',
  '      email,',
  '      campaign_id: tags.campaign_id || p.campaign_id || "' + CAMPAIGN_ID + '",',
  '      // Engagement fields. Everything that is not an exit lands on the',
  '      // non-actionable branch and is recorded in vsc_email_event, so',
  '      // "delivered" and "clicked" become reportable instead of being',
  '      // dropped. email_id is what joins the row back to vsc_send_log.',
  '      provider_message_id: p.data?.email_id || p.email_id || null,',
  '      link_url: p.data?.click?.link || p.data?.link || null,',
  '      occurred_at: p.created_at || p.data?.created_at || null,',
  '    },',
  '  });',
  '}',
  'return out;',
].join('\n');

// Resend signs its webhooks with Svix. Svix signs with an HMAC over the exact
// bytes it sent and puts the result in svix-signature; it cannot be told to
// send an Authorization header instead. So the header auth credential that
// guards the internal endpoint is unsatisfiable here, and the choice is to
// either drop authentication for Resend or verify the signature.
//
// This verifies. That is not a grudging compromise: a shared header proves only
// that the caller knows a string that sits in two configs and travels in every
// request, while a signature proves the body arrived unmodified from someone
// holding a key that never leaves either end. It is the stronger control.
//
// It fails closed, in every direction. A missing secret, a missing header, a
// signature that does not verify, or a timestamp outside the replay window all
// throw before a single statement reaches the database. An open endpoint that
// writes to a suppression list is an invitation to have your campaign quietly
// emptied by anyone who guesses the URL.
const VERIFY_RESEND_CODE = [
  "const crypto = require('crypto');",
  '',
  // Each Resend webhook endpoint has its OWN Svix signing secret, and every
  // dealership needs its own endpoint because the paths are per-dealer. One
  // instance-wide $vars.RESEND_WEBHOOK_SECRET therefore cannot verify both:
  // whichever dealership it belongs to works, and the other rejects every
  // delivery as a bad signature. Rejecting a bounce is not a quiet failure
  // either, it is an address that keeps being mailed after the mailbox is
  // gone, which is what burns a sending domain.
  //
  // So the dealer-specific name is tried first and the shared one is the
  // fallback. Bob Johnson keeps working untouched on the shared variable;
  // Ferrario takes RESEND_WEBHOOK_SECRET_FERRARIO_FORD. The secret itself
  // stays in n8n Variables and never in this repo.
  `const secret = $vars.${SECRET_VAR} || $vars.RESEND_WEBHOOK_SECRET;`,
  'if (!secret) {',
  '  throw new Error(',
  `    "Neither ${SECRET_VAR} nor RESEND_WEBHOOK_SECRET is set in n8n " +`,
  '    "Variables, so this webhook cannot be " +',
  '    "verified. Refusing the request rather than trusting it."',
  '  );',
  '}',
  '// Svix signing secrets are base64 behind a whsec_ prefix. The prefix is not',
  '// part of the key, and leaving it on produces a signature that never matches.',
  "const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');",
  '',
  '// Five minutes, which is what Svix itself uses. Long enough to survive clock',
  '// skew, short enough that a captured request is not replayable tomorrow.',
  'const TOLERANCE_SECONDS = 300;',
  '',
  'const items = $input.all();',
  'const out = [];',
  '',
  'for (let i = 0; i < items.length; i++) {',
  '  const item = items[i];',
  '  const headers = item.json.headers || {};',
  '',
  "  const id = headers['svix-id'] || headers['webhook-id'];",
  "  const timestamp = headers['svix-timestamp'] || headers['webhook-timestamp'];",
  "  const signature = headers['svix-signature'] || headers['webhook-signature'];",
  '  if (!id || !timestamp || !signature) {',
  '    throw new Error(',
  '      "Missing Svix signature headers. This endpoint accepts signed Resend " +',
  '      "webhooks only; internal events go to the /vsc/events endpoint instead."',
  '    );',
  '  }',
  '',
  '  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));',
  '  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) {',
  '    throw new Error(',
  '      "Webhook timestamp is " + age + "s from now, outside the " +',
  '      TOLERANCE_SECONDS + "s replay window. Rejected."',
  '    );',
  '  }',
  '',
  '  // The signature covers the bytes as sent. Parsing the body and serialising',
  '  // it again would produce a different byte string over whitespace alone and',
  '  // fail in a way that looks exactly like an attack, which is the whole',
  '  // reason the webhook node above is set to rawBody.',
  '  let raw;',
  '  const inline = item.binary && item.binary.data && item.binary.data.data;',
  '  if (inline) {',
  "    raw = Buffer.from(inline, 'base64').toString('utf8');",
  "  } else if (typeof item.json.body === 'string') {",
  '    raw = item.json.body;',
  '  } else if (this.helpers && this.helpers.getBinaryDataBuffer) {',
  '    // Binary stored outside the item, which is what happens when n8n is',
  '    // configured to keep binary data on disk or in S3 rather than in memory.',
  "    raw = (await this.helpers.getBinaryDataBuffer(i, 'data')).toString('utf8');",
  '  } else {',
  '    throw new Error(',
  '      "Raw request body is missing. The webhook node needs options.rawBody " +',
  '      "set to true, or the signature cannot be checked."',
  '    );',
  '  }',
  '',
  "  const expected = crypto.createHmac('sha256', key)",
  "    .update(id + '.' + timestamp + '.' + raw).digest('base64');",
  '',
  '  // The header carries a space separated list of versioned signatures so that',
  '  // a key can be rotated without dropping deliveries. Any one matching is a',
  '  // pass; only v1 exists today.',
  "  const offered = String(signature).split(' ')",
  "    .map((part) => part.split(',')[1])",
  '    .filter(Boolean);',
  '',
  '  const expectedBuf = Buffer.from(expected);',
  '  const ok = offered.some((candidate) => {',
  '    const buf = Buffer.from(candidate);',
  '    // Length checked first because timingSafeEqual throws on a mismatch',
  '    // rather than returning false.',
  '    return buf.length === expectedBuf.length && crypto.timingSafeEqual(buf, expectedBuf);',
  '  });',
  '  if (!ok) {',
  '    throw new Error("Svix signature did not verify. Body rejected untouched.");',
  '  }',
  '',
  '  // Shaped like the other webhook node\'s output, so Classify Event does not',
  '  // need to know which door the event came in by.',
  '  out.push({',
  '    json: {',
  '      body: JSON.parse(raw),',
  '      headers,',
  "      params: { dealer: '" + DEALER.id + "' },",
  '      verified: true,',
  '    },',
  '  });',
  '}',
  '',
  'return out;',
].join('\n');

// n8n enforces a unique webhook path across ACTIVE workflows, and this path
// used to be the literal 'vsc/events/:dealer' for every dealership the engine
// built. That was fine while one dealership existed and became unresolvable
// the moment a second one needed to go live: Bob Johnson's 03 holds the path,
// so Ferrario's 03 could be created but never activated, and activating 03 is
// what makes bounces and unsubscribes reach vsc_suppression.
//
// The ':dealer' parameter was the original multi-dealer design, one 03 reading
// the rooftop out of the URL. The fork replaced it with a workflow per
// dealership whose dealer_id and campaign_id fallbacks are already baked in,
// so a dealer-scoped literal path is the shape that actually matches, and
// Classify Event needs no path parameter to know where an event came from.
//
// Bob Johnson keeps ':dealer' because his 03 is live on it and whatever posts
// checkout events already has that URL. Changing a live endpoint to tidy it up
// is not worth a dropped purchase event, so his dealer file pins it.
const EVENTS_PATH = (DEALER.campaign && DEALER.campaign.eventsWebhookPath)
  || ('vsc/events/' + DEALER.id);

const eventsNodes = [
  node('Campaign Event Webhook', 'webhook', 2, [-620, 0], {
    httpMethod: 'POST',
    path: EVENTS_PATH,
    authentication: 'headerAuth',
    responseMode: 'responseNode',
    options: {},
  }, { webhookId: 'vsc-events-' + DEALER.id, credentials: { httpHeaderAuth: { id: 'REPLACE_EVENT_AUTH_CRED_ID', name: 'Campaign Event Shared Secret' } } }),

  // A static path, not the ':dealer' form the internal endpoint uses. n8n
  // prepends the node's webhookId to any path containing a dynamic segment,
  // which produces a URL with a uuid buried in the middle of it. That is fine
  // for something we configure ourselves and awkward for something a third
  // party has to be given, so this one reads plainly.
  node('Resend Event Webhook', 'webhook', 2, [-620, 240], {
    httpMethod: 'POST',
    path: 'vsc/resend/' + DEALER.id,
    // Not an oversight. The next node verifies the Svix signature, which is a
    // stronger check than the header credential could be. See VERIFY_RESEND_CODE.
    authentication: 'none',
    responseMode: 'responseNode',
    options: { rawBody: true },
  }, { webhookId: 'vsc-resend-' + DEALER.id }),

  codeNode('Verify Resend Signature', [-400, 240], VERIFY_RESEND_CODE),

  codeNode('Classify Event', [-400, 0], CLASSIFY_CODE),

  ifNode('Actionable?', [-180, 0], [cond('={{ $json.actionable }}', 'true', '', 'boolean')]),

  pgNode('Exit Enrollment', [40, -100],
    [
      'update vsc_enrollment',
      "set status = 'exited',",
      '    exit_reason = $3,',
      '    updated_at = now(),',
      '    -- park it rather than delete it so attribution survives',
      "    next_send_at = now() + interval '100 years'",
      'where dealer_id = $1',
      '  and customer_key = $2',
      "  and status = 'active'",
      'returning id, email, current_step, exit_reason;',
    ].join('\n'),
    '={{ $json.dealer_id }}, {{ $json.customer_key }}, {{ $json.exit_reason }}'),

  ifNode('Needs Suppression?', [260, -100], [cond("={{ $('Classify Event').itemMatching($itemIndex).json.suppress }}", 'true', '', 'boolean')]),

  pgNode('Add To Suppression List', [480, -200],
    [
      'insert into vsc_suppression (dealer_id, customer_key, reason)',
      'values ($1, $2, $3)',
      '-- Suppression is permanent and idempotent. First reason wins.',
      'on conflict (dealer_id, customer_key) do nothing;',
    ].join('\n'),
    "={{ $('Classify Event').itemMatching($itemIndex).json.dealer_id }}, {{ $('Classify Event').itemMatching($itemIndex).json.customer_key }}, {{ $('Classify Event').itemMatching($itemIndex).json.exit_reason }}"),

  node('Acknowledge', 'respondToWebhook', 1.1, [700, 0], {
    respondWith: 'json',
    responseBody: '={{ JSON.stringify({ ok: true, type: $(\'Classify Event\').first().json.received_type, known: $(\'Classify Event\').first().json.known }) }}',
    options: { responseCode: 200 },
  }),

  // Was a no-op. Everything that is not an exit - delivered, clicked, opened,
  // delivery_delayed, anything new Resend adds - arrived here and was thrown
  // away, which is why the campaign could report sends and purchases but
  // nothing in between. Now it is recorded.
  //
  // Append-only, with no unique constraint, because Resend retries a webhook
  // delivery until it is acknowledged: the same click can legitimately arrive
  // several times, and so can a genuine second click on a second link. Anything
  // reading this table counts DISTINCT provider_message_id, never count(*).
  //
  // The guard matters: an event with no email_id cannot be joined to a send, so
  // storing it would inflate a denominator with rows that can never be matched.
  pgNode('Record Engagement Event', [40, 140], [
    'insert into vsc_email_event',
    '  (dealer_id, campaign_id, provider_message_id, event, link_url, occurred_at)',
    'select $1, $2, $3, $4, nullif($5, \'\'),',
    '  coalesce(nullif($6, \'\')::timestamptz, now())',
    'where nullif($3, \'\') is not null',
    '  and nullif($4, \'\') is not null',
    'returning id;',
  ].join('\n'),
    '={{ $json.dealer_id }}, {{ $json.campaign_id }}, {{ $json.provider_message_id }},'
    + ' {{ $json.received_type }}, {{ $json.link_url }}, {{ $json.occurred_at }}'),
];

const eventsConnections = connect([
  ['Campaign Event Webhook', 'Classify Event'],
  ['Resend Event Webhook', 'Verify Resend Signature'],
  ['Verify Resend Signature', 'Classify Event'],
  ['Classify Event', 'Actionable?'],
  ['Actionable?', ['Exit Enrollment', 'Record Engagement Event']],
  ['Exit Enrollment', 'Needs Suppression?'],
  ['Needs Suppression?', ['Add To Suppression List', 'Acknowledge']],
  ['Add To Suppression List', 'Acknowledge'],
  ['Record Engagement Event', 'Acknowledge'],
]);

writeFileSync(join(ROOT, `${WF_DIR}/03-events.json`),
  JSON.stringify(workflow('DriveOne VSC 03 Events (' + WF_LABEL + ')', eventsNodes, eventsConnections), null, 2));

console.log('built 03-events.json');

/* ===================================================== 4. ERROR HANDLER == */

const ERROR_CODE = [
  'const e = $input.first().json;',
  'const wf = e.workflow || {};',
  'const err = e.execution || {};',
  '',
  'const lines = [',
  '  "DriveOne VSC campaign failure",',
  '  "Workflow: " + (wf.name || "unknown"),',
  '  "Node: " + (err.lastNodeExecuted || "unknown"),',
  '  "Message: " + ((err.error && err.error.message) || "no message"),',
  '  "Execution: " + (err.url || err.id || "n/a"),',
  '  "Time: " + new Date().toISOString(),',
  '].join("\\n");',
  '',
  'return [{ json: { text: lines } }];',
].join('\n');

const errorNodes = [
  node('On Any Workflow Error', 'errorTrigger', 1, [-400, 0], {}),
  codeNode('Format Alert', [-180, 0], ERROR_CODE),
  node('Alert Slack', 'httpRequest', 4.2, [40, 0], {
    method: 'POST',
    url: '={{ $vars.SLACK_ALERT_WEBHOOK }}',
    sendBody: true,
    specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ text: $json.text }) }}',
    options: {},
  }),
];

writeFileSync(join(ROOT, `${WF_DIR}/04-error-handler.json`),
  JSON.stringify(workflow('DriveOne VSC 04 Error Handler', errorNodes, connect([
    ['On Any Workflow Error', 'Format Alert'],
    ['Format Alert', 'Alert Slack'],
  ])), null, 2));

console.log('built 04-error-handler.json');
console.log('\nCadence compiled from campaign.json: ' + SCHEDULE.map((s) => 'd' + s.day).join(', '));


/* =========================================================== 5. PRICING == */

// The rating API is the only authoritative price. The local vsc_rate_* tables
// reproduce their own export exactly (Chevrolet low/60/30 => 61.31, down 96.80,
// markup 0) but do NOT reproduce live quotes: a real Chevrolet priced at 2442
// against a card price of 2099, and the deltas are not constant across quotes.
// Something in the API (vehicle class, VIN attributes, a newer rate version)
// moves the number, so the campaign asks rather than computes.
const CLAIM_UNPRICED_SQL = [
  '-- Lease unpriced rows the same way the scheduler leases due rows, so two',
  '-- pricing runs cannot call the rating API for the same enrollment at once.',
  'update vsc_enrollment e',
  "set priced_at = now()",
  'where e.id in (',
  '  select id from vsc_enrollment',
  "  where status = 'active'",
  '    -- Unpriced, OR priced but carrying a link that is about to die. The',
  '    -- quote API mints seven day tokens and this campaign runs sixty days,',
  '    -- so a link written once is dead by email 3. Refreshing two days out',
  '    -- keeps every Buy now button live without hammering the API.',
  '    and (monthly_payment is null',
  "     or (quote_expires_at is not null and quote_expires_at < now() + interval '2 days'))",
  '    -- Five strikes. pricing_attempts counts consecutive failures (Store Price',
  '    -- resets it on success). A vehicle the API cannot rate used to be asked',
  '    -- again every hour forever: two Ferrario rows reached 58 attempts by',
  '    -- 12 Dec 2026. Unpriced rows are never emailed, so stopping costs nothing;',
  '    -- a priced row that stops refreshing lets its link lapse, and the',
  '    -- scheduler already refuses to send a dead link.',
  '    and pricing_attempts < 5',
  '    -- A quote deleted in Elevate answers 404 forever. Leave those rows alone',
  '    -- rather than lease them every hour (one did, 12 Dec 2026, see below).',
  '    and exists (select 1 from quotes q where q.id = vsc_enrollment.quote_id)',
  '    and dealer_id = $1 and campaign_id = $2',
  "    and (priced_at is null or priced_at < now() - interval '1 hour')",
  '  order by created_at',
  '  limit 100',
  '  for update skip locked',
  ')',
  'returning e.id, e.quote_id, e.vin, e.vehicle_mileage;',
].join('\n');

const MAP_RATING_CODE = [
  '// GET /api/partners/quotes/{quote_id} returns the whole quote: customer,',
  '// vehicle, the embedded rating, and the customer facing links. We take the',
  '// cheapest genuinely financed option and the best available link.',
  '',
  '// Every item must carry every key Store Price references, including the ones',
  '// that do not apply to it. n8n resolves queryReplacement into a positional',
  '// array, and a key that is undefined on the item is dropped rather than sent',
  '// as null, which silently shortens the array and shifts every parameter after',
  '// it. The first live pricing run died on "there is no parameter $17" because a',
  '// successful rating has no failure reason to report. Spreading this blank',
  '// first means a branch can only ever get the shape right.',
  'const BLANK = {',
  '  enrollment_id: null, failed: false, monthly: null, down: null, price: null,',
  '  term: null, months: null, coverage_miles: null, plan_name: null,',
  '  policy_name: null, vehicle_class: null, rate_id: null, reason: null,',
  '  quote_url: null, short_link: null, quote_link: null, guided_purchase_link: null,',
  '  quote_expires_at: null,',
  '};',
  '',
  '// Paired by quote_id, NOT by $itemIndex and NOT by position. A Code node runs',
  '// once for all items, so $itemIndex is fixed rather than the loop counter, and',
  '// itemMatching($itemIndex) returns item zero every pass. That is exactly how',
  '// a sweep rated 100 different vehicles correctly and then wrote all 100',
  '// results onto one enrolment: a Camry at 113,000 miles and a Durango at',
  '// 73,000 ended up with identical prices to the cent.',
  '// Position was the next fix, and it held until one GET failed. Get Quote sends',
  '// a failed call down its error output, so this node then receives fewer items',
  '// than were claimed and index i no longer lines up. The guard that refused to',
  '// write in that case was correct, but it meant ONE deleted quote stopped',
  '// pricing and link refreshes for every row in the run (12 Dec 2026: a quote',
  '// deleted in Elevate answered 404 and blocked the whole Ferrario sweep). The',
  '// quote API echoes quote_id on every answer, so pair on that: each answer is',
  '// written to the enrolment that asked for it, and an answer that cannot be',
  '// attributed to exactly one enrolment is never written at all.',
  '// The links the quote API hands back are not permanent. guided_purchase_link',
  '// is a JWT and quote_link carries a Clerk sign-in token, and both are minted',
  '// with a seven day life while this campaign runs for sixty. A link stored',
  '// once at pricing time is dead by email 3, so eight of the ten would have',
  '// carried a Buy now button that goes nowhere. Reading the expiry out of the',
  '// token lets pricing refresh a row before it dies and lets the scheduler',
  '// refuse to send a dead one.',
  'const tokenExpiry = (link) => {',
  '  try {',
  '    const m = String(link || "").match(/eyJ[A-Za-z0-9_-]+\\.([A-Za-z0-9_-]+)/);',
  '    if (!m) return null;',
  '    const claims = JSON.parse(Buffer.from(m[1], "base64url").toString());',
  '    return claims && claims.exp ? new Date(claims.exp * 1000).toISOString() : null;',
  '  } catch (e) {',
  '    // An unreadable token is treated as unknown rather than as expired, so a',
  '    // change in link format degrades to current behaviour instead of halting',
  '    // every send.',
  '    return null;',
  '  }',
  '};',
  '',
  'const claimed = $("Claim Unpriced Enrolments").all();',
  'const byQuote = new Map();',
  'const shared = new Set();',
  'for (const c of claimed) {',
  '  const k = String(c.json.quote_id || "");',
  '  if (!k) continue;',
  '  if (byQuote.has(k)) shared.add(k);',
  '  byQuote.set(k, c.json);',
  '}',
  'const quotes = $input.all();',
  '',
  'const out = [];',
  'for (const item of quotes) {',
  '  const q = item.json || {};',
  '  const k = String(q.quote_id || "");',
  '  // No quote_id, an id nobody claimed, or one id claimed twice: skip. The row',
  '  // keeps its lease and is simply asked again next hour.',
  '  if (!k || shared.has(k) || !byQuote.has(k)) continue;',
  '  const enrolment = byQuote.get(k);',
  '  const options = (q.rating && Array.isArray(q.rating.quote_options)) ? q.rating.quote_options : [];',
  '',
  '  // guided_purchase_link is the buy flow, so it is what a Buy now button wants.',
  '  // Fall back to the short link, then the plain quote link.',
  '  const link = q.guided_purchase_link || q.short_link || q.quote_link || null;',
  '',
  '  const financed = options.filter((o) =>',
  '    Number(o.financing_term) > 0 &&',
  '    Number(o.monthly_payment) > 0 &&',
  '    Number(o.quote_price) > 0',
  '  );',
  '',
  '  if (financed.length === 0 || !link) {',
  '    // No real financed option, or nowhere to send them. Either way this row',
  '    // stays unpriced and the scheduler will not touch it, so nobody receives',
  '    // a blank price or a button that goes nowhere.',
  '    out.push({ json: {',
  '      ...BLANK,',
  '      enrollment_id: enrolment.id,',
  '      failed: true,',
  '      reason: (financed.length === 0',
  '        ? "no financed quote_options (" + options.length + " returned)"',
  '        : "no customer facing link on the quote payload"),',
  '    } });',
  '    continue;',
  '  }',
  '',
  '  financed.sort((a, b) => Number(a.monthly_payment) - Number(b.monthly_payment));',
  '  const best = financed[0];',
  '',
  '  out.push({ json: {',
  '    ...BLANK,',
  '    enrollment_id:  enrolment.id,',
  '    failed:         false,',
  '    reason:         null,',
  '    monthly:        Number(best.monthly_payment),',
  '    down:           Number(best.down_payment),',
  '    price:          Number(best.quote_price),',
  '    term:           Number(best.financing_term),',
  '    months:         Number(best.contract_term),',
  '    coverage_miles: best.coverage_miles === undefined ? null : Number(best.coverage_miles),',
  '    plan_name:      best.plan_name || null,',
  '    policy_name:    best.policy_name || null,',
  '    vehicle_class:  (q.rating && q.rating.vehicle_class) || q.vehicle_class || null,',
  '    rate_id:        best.rate_id === undefined ? null : Number(best.rate_id),',
  '    quote_url:            link,',
  '    short_link:           q.short_link || null,',
  '    quote_link:           q.quote_link || null,',
  '    guided_purchase_link: q.guided_purchase_link || null,',
  '    quote_expires_at:     tokenExpiry(link),',
  '  } });',
  '}',
  'return out;',
].join('\n');

// Get Quote's error output: the call itself failed (404 for a quote deleted in
// Elevate, a timeout after three tries). Each item still carries the claimed
// row, so the failure is recorded against exactly that enrolment and counts
// toward its five strikes, instead of vanishing into a no-op and being leased
// again every hour.
const RECORD_RATING_ERROR_CODE = [
  'const BLANK = {',
  '  enrollment_id: null, failed: false, monthly: null, down: null, price: null,',
  '  term: null, months: null, coverage_miles: null, plan_name: null,',
  '  policy_name: null, vehicle_class: null, rate_id: null, reason: null,',
  '  quote_url: null, short_link: null, quote_link: null, guided_purchase_link: null,',
  '  quote_expires_at: null,',
  '};',
  'return $input.all()',
  '  .filter((it) => it.json && it.json.id)',
  '  .map((it) => {',
  '    const e = it.json.error || {};',
  '    const msg = String(e.message || "unknown error").replace(/\\s+/g, " ").slice(0, 160);',
  '    return { json: { ...BLANK, enrollment_id: it.json.id, failed: true,',
  '      reason: "quote API error" + (e.status ? " " + e.status : "") + ": " + msg } };',
  '  });',
].join('\n');

const pricingNodes = [
  node('Price Sweep', 'scheduleTrigger', 1.2, [-680, 0], {
    rule: { interval: [{ field: 'cronExpression', expression: '41 * * * *' }] },
  }),

  setNode('Campaign Config', [-450, 0], [
    ['dealer_id', DEALER.id],
    ['campaign_id', CAMPAIGN_ID],
  ]),

  pgNode('Claim Unpriced Enrolments', [-220, 0], CLAIM_UNPRICED_SQL,
    '={{ $json.dealer_id }}, {{ $json.campaign_id }}'),

  node('Get Quote', 'httpRequest', 4.2, [10, 0], {
    method: 'GET',
    // One call returns the rating and the customer facing links together, which
    // is why no short link base URL is configured anywhere: a locally built URL
    // could disagree with what checkout actually serves.
    url: '={{ $vars.QUOTE_API_BASE || "https://www.getelevatewarranty.com/api/partners" }}/quotes/{{ $json.quote_id }}',
    sendHeaders: true,
    headerParameters: {
      parameters: [
        { name: 'x-captured-api-key', value: '={{ $vars.RATING_API_KEY }}' },
        { name: 'Accept', value: 'application/json' },
      ],
    },
    options: {
      response: { response: { neverError: false } },
      // Paced, not burst. A run claims up to 100 rows and used to fire all
      // 100 GETs at once; under that load the quote endpoint sometimes
      // answered 200 with the links but NO rating block (its own rating call
      // had timed out), which 05 recorded as "no financed quote_options" and
      // retried an hour later. Probed 12 Nov 2026: every one of those quotes
      // rated fine when asked one at a time. Two a second is what Resend gets
      // too, and 100 rows still clears in under a minute.
      batching: { batch: { batchSize: 2, batchInterval: 1100 } },
    },
  }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 4000, onError: 'continueErrorOutput' }),

  codeNode('Map Rating To Enrolment', [240, -110], MAP_RATING_CODE),

  pgNode('Store Price', [470, -110],
    [
      '-- $2 is the failure flag. A failed rating records the reason and bumps the',
      '-- attempt counter; it never writes a price, so an unpriced row simply stays',
      '-- invisible to the scheduler.',
      'update vsc_enrollment',
      "set monthly_payment   = case when $2::boolean then monthly_payment else $3::numeric end,",
      "    down_payment      = case when $2::boolean then down_payment    else $4::numeric end,",
      "    contract_price    = case when $2::boolean then contract_price  else $5::numeric end,",
      "    payment_term      = case when $2::boolean then payment_term    else $6::integer end,",
      "    contract_months   = case when $2::boolean then contract_months else $7::integer end,",
      "    coverage_miles    = case when $2::boolean then coverage_miles  else $8::integer end,",
      "    plan_name         = case when $2::boolean then plan_name       else $9 end,",
      "    policy_name       = case when $2::boolean then policy_name     else $10 end,",
      "    vehicle_class     = case when $2::boolean then vehicle_class   else $11 end,",
      "    rate_id           = case when $2::boolean then rate_id         else $12::integer end,",
      '    pricing_attempts  = case when $2::boolean then pricing_attempts + 1 else 0 end,',
      '    quote_url            = case when $2::boolean then quote_url            else $14 end,',
      '    short_link           = case when $2::boolean then short_link           else $15 end,',
      '    quote_link           = case when $2::boolean then quote_link           else $16 end,',
      '    guided_purchase_link = case when $2::boolean then guided_purchase_link else $17 end,',
  '    quote_expires_at     = case when $2::boolean then quote_expires_at     else $18::timestamptz end,',
      '    pricing_error     = case when $2::boolean then $13 else null end,',
      '    priced_at         = now(),',
      '    updated_at        = now()',
      'where id = $1;',
    ].join('\n'),
    '={{ $json.enrollment_id }}, {{ $json.failed }}, {{ $json.monthly }}, {{ $json.down }}, {{ $json.price }}, {{ $json.term }}, {{ $json.months }}, {{ $json.coverage_miles }}, {{ $json.plan_name }}, {{ $json.policy_name }}, {{ $json.vehicle_class }}, {{ $json.rate_id }}, {{ $json.reason }}, {{ $json.quote_url }}, {{ $json.short_link }}, {{ $json.quote_link }}, {{ $json.guided_purchase_link }}, {{ $json.quote_expires_at }}'),

  codeNode('Record Rating Error', [240, 110], RECORD_RATING_ERROR_CODE),
];

writeFileSync(join(ROOT, `${WF_DIR}/05-pricing.json`),
  JSON.stringify(workflow('DriveOne VSC 05 Pricing (' + WF_LABEL + ')', pricingNodes, connect([
    ['Price Sweep', 'Campaign Config'],
    ['Campaign Config', 'Claim Unpriced Enrolments'],
    ['Claim Unpriced Enrolments', 'Get Quote'],
    ['Get Quote', ['Map Rating To Enrolment', 'Record Rating Error']],
    ['Map Rating To Enrolment', 'Store Price'],
    ['Record Rating Error', 'Store Price'],
  ])), null, 2));

console.log('built 05-pricing.json');


/* ========================================= 6. COMMERCIAL REVIEW ALERT ==== */

// Intake holds a suspected business at status 'held_commercial' instead of
// 'active', so the scheduler never claims it. That stops the bad send. It does
// not, on its own, tell anybody - and a hold nobody hears about is just a
// customer who silently never gets the campaign, which is the failure mode this
// repo keeps running into: nothing errors, so nothing gets looked at.
//
// This sweep is the other half. One digest an hour, naming every newly held row,
// to the people who can settle the surcharge and push the contract by hand.
// review_notified_at is stamped in the same statement that selects the rows, so
// a row is reported exactly once rather than every hour until somebody acts.
//
// It sends from an internal domain rather than the dealership's. The rooftop
// subdomain is mid-warmup carrying consumer mail, and ops alerts bouncing or
// being foldered there would cost reputation on the thing being protected.
const REVIEW_TO = (DEALER.campaign && DEALER.campaign.commercialReviewTo) || [];
const REVIEW_FROM = (DEALER.campaign && DEALER.campaign.commercialReviewFrom)
  || 'DriveOne Campaign <alerts@kovara.ai>';

const reviewNodes = [
  node('Hourly Review Sweep', 'scheduleTrigger', 1.2, [-620, 0], {
    rule: { interval: [{ field: 'cronExpression', expression: '41 * * * *' }] },
  }),

  setNode('Campaign Config', [-380, 0], [
    ['dealer_id', DEALER.id],
    ['campaign_id', CAMPAIGN_ID],
  ]),

  pgNode('Claim Unreported Holds', [-120, 0], [
    '-- Selects and stamps in one statement, so two sweeps racing cannot both',
    '-- report the same row, and a crash mid-send costs one missed digest rather',
    '-- than a loop that mails the same list every hour forever.',
    'with due as (',
    '  select id from vsc_enrollment',
    "  where dealer_id = $1 and campaign_id = $2",
    "    and status = 'held_commercial'",
    '    and review_notified_at is null',
    '  order by created_at',
    '  limit 200',
    '  for update skip locked',
    ')',
    'update vsc_enrollment e',
    'set review_notified_at = now(), updated_at = now()',
    'from due',
    'where e.id = due.id',
    'returning e.id, e.first_name, e.email, e.vehicle_year, e.vehicle_make,',
    '  e.vehicle_model, e.vehicle_mileage, e.ro_closed_date, e.monthly_payment,',
    '  e.contract_price, e.quote_url;',
  ].join('\n'), '={{ $json.dealer_id }}, {{ $json.campaign_id }}'),

  ifNode('Anything Held?', [140, 0], [
    { id: 'c1', leftValue: '={{ $json.id }}', rightValue: '', operator: { type: 'string', operation: 'exists' } },
  ]),

  codeNode('Compose Review Digest', [400, -100], [
    '// One message for the whole batch rather than one per row: a reviewer acts on',
    '// a list, and ten separate mails about ten vehicles is how a queue gets muted.',
    '',
    'const rows = $input.all().map((i) => i.json);',
    '// The suffix belongs INSIDE the formatter. Appended outside it, an unpriced',
    '// row renders as "not yet priced/mo", which reads as a broken template in the',
    '// one place a reviewer is being asked to trust the numbers.',
    'const money = (v) => (v === null || v === undefined || v === "")',
    '  ? "not yet priced"',
    '  : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(v)) + "/mo";',
    'const esc = (s) => String(s == null ? "" : s)',
    '  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");',
    '',
    'const cells = rows.map((r) => {',
    '  const name = [r.first_name].filter(Boolean).join(" ").trim() || "(no name on the record)";',
    '  const veh = [r.vehicle_year, r.vehicle_make, r.vehicle_model].filter(Boolean).join(" ") || "vehicle not recorded";',
    '  return "<tr>"',
    '    + "<td style=\\"padding:8px 12px;border-bottom:1px solid #e3e8ef;font:14px Arial\\">" + esc(name)',
    '      + "<br><span style=\\"color:#6b7c90;font-size:12px\\">" + esc(r.email) + "</span></td>"',
    '    + "<td style=\\"padding:8px 12px;border-bottom:1px solid #e3e8ef;font:14px Arial\\">" + esc(veh) + "</td>"',
    '    + "<td style=\\"padding:8px 12px;border-bottom:1px solid #e3e8ef;font:14px Arial\\">" + esc(money(r.monthly_payment)) + "</td>"',
    '    + "<td style=\\"padding:8px 12px;border-bottom:1px solid #e3e8ef;font:14px Arial\\">"',
    '      + (r.quote_url ? "<a href=\\"" + esc(r.quote_url) + "\\">quote</a>" : "no link yet") + "</td>"',
    '    + "</tr>";',
    '}).join("");',
    '',
    'const html = "<div style=\\"font:14px Arial;color:#1c1d1f;max-width:720px\\">"',
    '  + "<p><strong>" + rows.length + " vehicle" + (rows.length === 1 ? "" : "s") + " held for commercial review</strong> at " + ' + JSON.stringify(DEALER.dealer.displayName) + ' + ".</p>"',
    '  + "<p>These records look like businesses rather than retail customers, so the contract needs the commercial surcharge. "',
    '  + "The campaign has <strong>not</strong> emailed them and will not until somebody releases them, because the price it would have quoted is the consumer price.</p>"',
    '  + "<table style=\\"border-collapse:collapse;width:100%\\">"',
    '  + "<tr><th align=\\"left\\" style=\\"padding:8px 12px;border-bottom:2px solid #1c1d1f;font:12px Arial;letter-spacing:1px\\">CUSTOMER</th>"',
    '  + "<th align=\\"left\\" style=\\"padding:8px 12px;border-bottom:2px solid #1c1d1f;font:12px Arial;letter-spacing:1px\\">VEHICLE</th>"',
    '  + "<th align=\\"left\\" style=\\"padding:8px 12px;border-bottom:2px solid #1c1d1f;font:12px Arial;letter-spacing:1px\\">CONSUMER QUOTE</th>"',
    '  + "<th align=\\"left\\" style=\\"padding:8px 12px;border-bottom:2px solid #1c1d1f;font:12px Arial;letter-spacing:1px\\">LINK</th></tr>"',
    '  + cells + "</table>"',
    '  + "<p style=\\"color:#6b7c90;font-size:12px;margin-top:18px\\">Detected on the name only, so a retail customer can land here by accident. "',
    '  + "To release one, set its vsc_enrollment row back to status = &#39;active&#39;; it then re-enters the cadence from wherever it had got to. "',
    '  + "Each vehicle is reported once and will not appear in a later digest.</p></div>";',
    '',
    'return [{ json: { subject: "[" + ' + JSON.stringify(WF_LABEL) + ' + "] " + rows.length + " held for commercial surcharge review", html } }];',
  ].join('\n')),

  node('Send Review Alert', 'httpRequest', 4.2, [660, -100], {
    method: 'POST',
    url: 'https://api.resend.com/emails',
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendBody: true,
    specifyBody: 'json',
    jsonBody: `={{ JSON.stringify({ from: ${JSON.stringify(REVIEW_FROM)}, to: ${JSON.stringify(REVIEW_TO)}, subject: $json.subject, html: $json.html }) }}`,
  }, {
    retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
    credentials: { httpHeaderAuth: { id: 'REPLACE_RESEND_CRED_ID', name: 'Resend API' } },
  }),

  node('Nothing Held', 'noOp', 1, [400, 110], {}),
];

writeFileSync(join(ROOT, `${WF_DIR}/06-commercial-review.json`),
  JSON.stringify(workflow('DriveOne VSC 06 Commercial Review (' + WF_LABEL + ')', reviewNodes, connect([
    ['Hourly Review Sweep', 'Campaign Config'],
    ['Campaign Config', 'Claim Unreported Holds'],
    ['Claim Unreported Holds', 'Anything Held?'],
    ['Anything Held?', ['Compose Review Digest', 'Nothing Held']],
    ['Compose Review Digest', 'Send Review Alert'],
  ])), null, 2));

console.log('built 06-commercial-review.json'
  + (REVIEW_TO.length ? '' : '  (NO RECIPIENTS: set campaign.commercialReviewTo in the dealer file)'));


/* ================================================= 7. WEEKLY SCORECARD == */
// Nothing in this campaign reported a number to a human until this workflow
// existed. Failures were silent (04 posts to Slack through a webhook variable
// that is truncated) and performance was invisible unless somebody opened
// Supabase and wrote SQL. A campaign nobody can see is a campaign nobody
// trusts, and the client-facing overview promises reporting in writing.
//
// It reports ONLY what this system measures. There is no opens or clicks line,
// because open and click tracking are both disabled on the sending domain and
// the Resend webhook subscribes to bounced and complained alone: no pixel, no
// link rewriting, no delivery event. A row reading "Opened: 0" every week would
// be read as a dead campaign rather than an unmeasured one, which is worse than
// not reporting it. Turning either on changes what the customer receives, so it
// is a decision for a person, not a default in a build script.
//
// It sends even in a quiet week. A scorecard that only arrives when something
// happened cannot be distinguished from a scorecard that stopped working.
const SCORECARD_TO = (DEALER.campaign && DEALER.campaign.scorecardTo) || [];
const SCORECARD_FROM = (DEALER.campaign && DEALER.campaign.scorecardFrom)
  || 'DriveOne Campaign <alerts@kovara.ai>';
const COHORT_TARGET = (DEALER.supabase && DEALER.supabase.cohort_target) || 0;

// ONE SCORECARD PER DEALERSHIP, NOT PER AUDIENCE (23 Nov 2026). Ryan received
// three Monday scorecards for Ferrario, one per campaign file, and asked for one
// report in one email. When several campaign files share a partner (a FAMILY),
// the root rooftop's 07 reports every member side by side, one column each plus
// a total, and each sibling's 07 is generated with its trigger disabled so a
// redeploy cannot bring the duplicate emails back. A dealer with one campaign
// file is unchanged.
const SC_COMBINED = FAMILY.length > 1;
const SC_ROOT = SC_COMBINED && DEALER.id === AUDIENCE_ROOT_ID;
const SC_SUPERSEDED = SC_COMBINED && !SC_ROOT;
const SC_DEALER_NAME = (DEALER.dealer && (DEALER.dealer.displayName || DEALER.dealer.name)) || WF_LABEL;
const sqlText = (v) => v == null ? 'null::text' : "'" + String(v).replace(/'/g, "''") + "'::text";
const SC_MEMBERS = SC_ROOT
  ? FAMILY.map((id) => ALL_DEALERS.find((d) => d.id === id))
      .map((d) => ({
        id: d.id,
        campaignId: (d.campaign && d.campaign.id) || CAMPAIGN_ID,
        label: (d.campaign && d.campaign.scorecardColumn) || d.workflowLabel || d.id,
        order: (d.campaign && d.campaign.scorecardOrder) || 99,
        audDealer: d.intake && d.intake.audienceBucket ? (d.intake.audienceDealerId || d.id) : null,
        audBucket: d.intake && d.intake.audienceBucket ? d.intake.audienceBucket : null,
        paused: !!(d.supabase && d.supabase.initial_cohort === 0),
        cohortTarget: (d.supabase && d.supabase.cohort_target) || 0,
      }))
      .sort((x, y) => x.order - y.order)
  : [];


const scorecardCode = `
// One row in, one email out. Every figure below comes from a column this
// campaign actually writes, so a zero here means zero happened, not zero
// measured.
const r = $input.first().json;
const num = (v) => Number(v || 0);
const n = (v) => num(v).toLocaleString("en-US");
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TZ = ${JSON.stringify(DEALER.sending.timezone)};
// The label, not the bare dealer name: three Ferrario campaign files each
// send a scorecard to the same inbox, and "[Ferrario Ford]" three times on a
// Monday morning is three identical subjects.
const DEALER_NAME = ${JSON.stringify(WF_LABEL)};
const COHORT_TARGET = ${COHORT_TARGET};
const AUDIENCE_MODE = ${AUDIENCE ? 'true' : 'false'};

// The window the SQL used is the last 7 days ending now, so label it from the
// same clock rather than from "last Monday", which would be a different week
// whenever a run is late or retried.
const fmt = (d) => new Intl.DateTimeFormat("en-US",
  { timeZone: TZ, month: "short", day: "numeric" }).format(d);
const now = new Date();
const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
const period = fmt(weekAgo) + " to " + fmt(now);

const row = (label, value, note) =>
  "<tr><td style='padding:7px 12px;border-bottom:1px solid #e3e8ef;font:14px Arial;color:#1c1d1f'>" + esc(label) + "</td>"
  + "<td style='padding:7px 12px;border-bottom:1px solid #e3e8ef;font:14px Arial;color:#0B1B3F;font-weight:bold;text-align:right'>" + esc(value) + "</td>"
  + "<td style='padding:7px 12px;border-bottom:1px solid #e3e8ef;font:12px Arial;color:#6b7c90'>" + esc(note || "") + "</td></tr>";

const head = (title) =>
  "<tr><td colspan='3' style='padding:16px 12px 5px;font:11px Arial;letter-spacing:1.4px;color:#9E1318;font-weight:bold'>"
  + esc(title.toUpperCase()) + "</td></tr>";

// Rates, not bare counts. "3 clicked" tells a broker nothing; "3 of 70, 4%"
// tells them whether to be pleased. Defined above the flags because the
// deliverability thresholds below are themselves rates.
const pct = (part, whole) => num(whole) === 0 ? null
  : Math.round(1000 * num(part) / num(whole)) / 10;
const withPct = (part, whole, unit) => {
  const p = pct(part, whole);
  return p === null ? n(part) : n(part) + "  (" + p + "% of " + n(whole) + " " + unit + ")";
};
// Movement, stated plainly rather than as an arrow nobody can read.
const move = (now_, before) => {
  if (num(before) === 0 && num(now_) === 0) return "";
  if (num(before) === 0) return "first week with any";
  const d = num(now_) - num(before);
  if (d === 0) return "same as last week";
  return (d > 0 ? "up " : "down ") + n(Math.abs(d)) + " on last week";
};
const money = (v) => "$" + num(v).toLocaleString("en-US", { maximumFractionDigits: 0 });

// Anything that wants a human. Each line names the thing and what it means, so
// the scorecard is actionable on its own rather than a prompt to go and look.
const flags = [];
if (num(r.sent_7d) === 0) flags.push("No emails went out this week. If that is not the ramp pausing on purpose, workflow 02 is the place to look.");
if (num(r.send_errors) > 0) flags.push(n(r.send_errors) + " enrolment(s) carry a send error and will keep retrying.");
if (num(r.pricing_errors) > 0) flags.push(n(r.pricing_errors) + " enrolment(s) failed to price and cannot be emailed until they do.");
if (num(r.unpriced) > 0) flags.push(n(r.unpriced) + " enrolment(s) have no price yet, so the scheduler will skip them.");
if (num(r.held_commercial) > 0) flags.push(n(r.held_commercial) + " vehicle(s) held for commercial surcharge review, waiting on a person.");
// Sent but nothing delivered is the shape of a broken webhook rather than a
// bad week, and without this line it would read as a quiet week forever.
if (num(r.sent_7d) > 0 && num(r.delivered_7d) === 0) flags.push("Mail was sent but nothing was recorded as delivered. Check that the Resend webhook is still reaching workflow 03.");

// DELIVERABILITY, THE ONLY THING HERE THAT CAN DO LASTING DAMAGE. A late sale
// costs patience; a burned sending domain costs months. These two thresholds
// are the ones mailbox providers act on, so they are stated as a number to
// beat rather than left for somebody to notice.
const bounceRate = pct(r.bounced_total, r.sent_total);
if (bounceRate !== null && bounceRate > 3) {
  flags.push("Bounce rate is " + bounceRate + "% of all mail sent. Above about 3% starts to cost sender reputation, so the address list wants cleaning before volume goes up.");
}
if (num(r.complained_total) > 0) {
  const cRate = pct(r.complained_total, r.sent_total);
  flags.push(n(r.complained_total) + " spam complaint(s) to date"
    + (cRate !== null ? ", " + cRate + "% of mail sent" : "")
    + ". Mailbox providers start throttling around 0.3%.");
}

// Measurement honesty. If part of the week cannot be measured, the report says
// so rather than quietly reporting a worse number.
if (num(r.untrackable_7d) > 0) {
  flags.push(n(r.untrackable_7d) + " send(s) this week carry no provider record, so they are left out of the delivery rate rather than counted as failures.");
}

// The ramp, phrased as a plan rather than as a shortfall. "1,008 not enrolled"
// reads to a dealer like 1,008 customers being ignored; it is a deliberate
// warm-up on a new sending domain.
const remaining = COHORT_TARGET - num(r.enrolled_total);
if (COHORT_TARGET > 0 && remaining > 0) {
  flags.push("Another " + n(remaining) + " eligible customers are waiting to be added. Volume increases in planned steps so the sending domain keeps a clean reputation.");
}

const flagHtml = flags.length
  ? "<div style='margin-top:20px;border-left:3px solid #D81E24;background:#FDECEE;padding:11px 14px'>"
    + "<p style='margin:0 0 7px;font:bold 13px Arial;color:#0B1B3F'>Worth a look</p>"
    + "<ul style='margin:0;padding-left:18px;font:13px Arial;color:#1c1d1f'>"
    + flags.map((f) => "<li style='margin-bottom:4px'>" + esc(f) + "</li>").join("")
    + "</ul></div>"
  : "<p style='margin-top:20px;font:13px Arial;color:#6b7c90'>Nothing needs attention this week.</p>";

// DELIVERY IS A SHARE OF WHAT COULD BE TRACKED. A send with no provider id can
// never match a delivery event, so including it reports working mail as lost.
const trackable = num(r.trackable_7d);
const deliveredPct = pct(r.delivered_7d, trackable);

// WHERE THE SEQUENCE IS, in a sentence. This is the context that turns
// "0 purchases" from a verdict into a timestamp. The run of ten emails argues
// hardest at 4 and 5; before those land, the creative is untested.
const sequenceLine =
  num(r.reached_email_5) > 0
    ? n(r.reached_email_5) + " of " + n(r.active_now) + " active customers have now seen the 0% financing email, the strongest offer in the run."
    : num(r.reached_email_4) > 0
      ? n(r.reached_email_4) + " of " + n(r.active_now) + " active customers have reached the $0 deductible email. The 0% financing email is still ahead of them."
      : "Most customers are still in the first two emails of ten. The two strongest arguments, the $0 deductible and 0% financing, land on days 12 and 18 and have not reached anyone yet.";

const soldHtml = num(r.purchased_total) > 0
  ? "<div style='margin:0 0 18px;border-left:3px solid #0B1B3F;background:#F4F7FB;padding:12px 15px'>"
    + "<p style='margin:0;font:bold 15px Arial;color:#0B1B3F'>"
    + n(r.purchased_total) + " contract" + (num(r.purchased_total) === 1 ? "" : "s") + " sold, "
    + money(r.revenue_total) + " written</p></div>"
  : "";

const html = "<div style='font:14px Arial;color:#1c1d1f;max-width:680px'>"
  + "<p style='font:11px Arial;letter-spacing:1.4px;color:#9E1318;font-weight:bold;margin:0 0 4px'>WEEKLY SCORECARD</p>"
  + "<p style='margin:0 0 2px;font:bold 19px Arial;color:#0B1B3F'>" + esc(DEALER_NAME) + "</p>"
  + "<p style='margin:0 0 16px;font:13px Arial;color:#6b7c90'>" + esc(period) + "</p>"
  + soldHtml
  + "<p style='margin:0 0 16px;font:14px Arial;color:#1c1d1f;line-height:1.5'>" + esc(sequenceLine) + "</p>"
  + "<table style='border-collapse:collapse;width:100%'>"
  + head("Reaching customers")
  + row("Emails sent", n(r.sent_7d), move(r.sent_7d, r.sent_prev_7d))
  + row("Delivered", deliveredPct === null ? n(r.delivered_7d) : deliveredPct + "%",
        trackable > 0 ? n(r.delivered_7d) + " of " + n(trackable) + " tracked" : "")
  + row("Clicked the quote", withPct(r.clicked_7d, r.delivered_7d, "delivered"),
        move(r.clicked_7d, r.clicked_prev_7d))
  + head("Customer response")
  + row("Contracts sold", n(r.purchased_7d), num(r.purchased_7d) > 0 ? money(r.revenue_total) + " to date" : "none yet")
  + row("Asked to stop", n(r.unsubscribed_7d), "unsubscribed, a normal outcome")
  + row("Marked as spam", n(r.complained_7d), num(r.complained_total) > 0 ? n(r.complained_total) + " to date" : "")
  + row("Bad addresses", n(r.bounced_7d), num(r.bounced_total) > 0 ? n(r.bounced_total) + " to date, removed automatically" : "")
  + (AUDIENCE_MODE
      ? head("Quoting the list")
        + row("Quoted so far", n(r.audience_quoted), "a quote exists in Elevate for each")
        + row("Still to quote", n(r.audience_unquoted), num(r.audience_unquoted) > 0 ? "fifty an hour, automatically" : "done")
        + row("Could not be quoted", n(r.audience_parked), num(r.audience_parked) > 0 ? "VIN would not decode after three tries" : "")
      : "")
  + head("The programme so far")
  + row("Customers in the sequence", n(r.active_now),
        COHORT_TARGET > 0 ? "of " + n(COHORT_TARGET) + (AUDIENCE_MODE ? " on the list" : " eligible at this store") : "")
  + row("Average emails received", num(r.avg_step).toFixed(1), "of 10 over 60 days")
  + row("Priced with a live quote", n(r.priced), num(r.unpriced) > 0 ? n(r.unpriced) + " awaiting a price" : "every one")
  + row("Emails sent in total", n(r.sent_total), "")
  + row("Clicked the quote", n(r.clicked_total), "")
  + row("Contracts sold", n(r.purchased_total), num(r.purchased_total) > 0 ? money(r.revenue_total) : "")
  + "</table>"
  + flagHtml
  + "<p style='margin-top:22px;font:11px Arial;color:#9aa6b5;line-height:1.5'>"
  + "Delivery is measured against emails we can trace to a provider record"
  + (num(r.untrackable_7d) > 0
      ? ", and " + n(r.untrackable_7d) + " send(s) this week cannot be traced, so they are excluded rather than counted as undelivered"
      : "")
  + ". Opens are deliberately not reported: open tracking stays off, because Apple Mail pre-fetches images and an open figure "
  + "measures that as much as it measures a reader. Clicks count distinct emails clicked, not total clicks, and only for mail "
  + "sent after click tracking was enabled on 8 October 2026."
  + "</p></div>";

// NEVER LEAD WITH THE ABSENCE OF A SALE. "109 sent, 0 purchased" is accurate
// and is the worst possible thing to put in front of a dealer or a broker: it
// frames a programme that is twelve days old and two emails deep as a failure.
// Lead with the sale when there is one, and with reach when there is not.
const subject = num(r.purchased_7d) > 0
  ? "[" + DEALER_NAME + "] " + n(r.purchased_7d) + " contract"
    + (num(r.purchased_7d) === 1 ? "" : "s") + " sold this week"
  : "[" + DEALER_NAME + "] Weekly scorecard: " + n(r.sent_7d) + " emails to "
    + n(r.active_now) + " customers";

return [{ json: { subject, html } }];
`.trim();

// Per campaign the query reads $1/$2. For the family root it runs the same
// columns once per member: a VALUES list of members, every $1/$2 rewritten
// to that member's dealer and campaign, and the audience columns read from the
// member's own list. One row per audience comes out, in column order.
function scorecardSql(sql) {
  if (!SC_ROOT) return sql;
  const values = SC_MEMBERS.map((m, i) => '(' + [
    i + 1, sqlText(m.label), sqlText(m.id), sqlText(m.campaignId), sqlText(m.audDealer), sqlText(m.audBucket),
    m.paused ? 'true' : 'false', m.cohortTarget,
  ].join(', ') + ')').join(',\n  ');
  const dyn = [
    '  (select count(*) from vsc_audience where dealer_id = m.aud_dealer and bucket = m.aud_bucket',
    '     and quote_id is not null) as audience_quoted,',
    '  (select count(*) from vsc_audience where dealer_id = m.aud_dealer and bucket = m.aud_bucket',
    "     and quote_id is null and status_at_load = 'NEW' and quote_attempts < 3) as audience_unquoted,",
    '  (select count(*) from vsc_audience where dealer_id = m.aud_dealer and bucket = m.aud_bucket',
    '     and quote_id is null and quote_attempts >= 3) as audience_parked,',
  ].join('\n');
  const zero = '  0 as audience_quoted,\n  0 as audience_unquoted,\n  0 as audience_parked,';
  if (!sql.includes(zero)) throw new Error('scorecardSql: audience placeholder not found');
  const body = sql.replace(zero, dyn)
    .replace(/\$1/g, 'm.dealer_id').replace(/\$2/g, 'm.campaign_id')
    .replace(/as clicked_total;\s*$/, [
      'as clicked_total,',
      '  m.label as label,',
      '  (m.aud_bucket is not null) as has_list,',
      '  m.paused as paused,',
      '  m.cohort_target as cohort_target,',
      '  m.ord as ord',
      'from m',
      'order by m.ord;',
    ].join('\n'));
  if (/\$[12]\b/.test(body) || !/from m\norder by m\.ord;$/.test(body)) throw new Error('scorecardSql: rewrite incomplete');
  return 'with m(ord, label, dealer_id, campaign_id, aud_dealer, aud_bucket, paused, cohort_target) as (values\n  '
    + values + '\n)\n' + body;
}

const combinedScorecardCode = `
// One email for the whole dealership: one column per audience, plus a total.
// Every figure comes from a column the query names (verify checks this), so a
// zero means zero happened, not zero measured.
const rows = $input.all().map((i) => i.json);
const num = (v) => Number(v || 0);
const n = (v) => num(v).toLocaleString("en-US");
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pct = (part, whole) => num(whole) === 0 ? null
  : Math.round(1000 * num(part) / num(whole)) / 10;
const money = (v) => "$" + num(v).toLocaleString("en-US", { maximumFractionDigits: 0 });

const TZ = ${JSON.stringify(DEALER.sending.timezone)};
const DEALER_NAME = ${JSON.stringify(SC_DEALER_NAME)};
const fmt = (d) => new Intl.DateTimeFormat("en-US",
  { timeZone: TZ, month: "short", day: "numeric" }).format(d);
const now = new Date();
const period = fmt(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)) + " to " + fmt(now);

// The total column: every numeric field summed, then the two that are not sums
// put right. Average emails received is weighted by who is still active.
const t = { label: "All", has_list: true, paused: false };
for (const r of rows) {
  for (const [k, v] of Object.entries(r)) {
    if (k === "label" || k === "has_list" || k === "paused") continue;
    t[k] = num(t[k]) + num(v);
  }
}
const activeAll = rows.reduce((a, r) => a + num(r.active_now), 0);
t.avg_step = activeAll === 0 ? 0
  : rows.reduce((a, r) => a + num(r.avg_step) * num(r.active_now), 0) / activeAll;
const cols = rows.concat([t]);

const cell = "padding:7px 10px;border-bottom:1px solid #e3e8ef;font:13px Arial;text-align:right;white-space:nowrap";
const headCell = (c) => "<th style='padding:7px 10px;border-bottom:2px solid #0B1B3F;font:bold 12px Arial;color:#0B1B3F;text-align:right;vertical-align:bottom'>"
  + esc(c.label)
  + (c.paused === true || c.paused === "true" ? "<br><span style='font:11px Arial;color:#B4600F;font-weight:normal'>new sends paused</span>" : "")
  + "</th>";
const line = (label, fn) => "<tr><td style='padding:7px 10px 7px 0;border-bottom:1px solid #e3e8ef;font:13px Arial;color:#1c1d1f'>" + esc(label) + "</td>"
  + cols.map((c, i) => "<td style='" + cell + ";color:" + (i === cols.length - 1 ? "#0B1B3F;font-weight:bold" : "#1c1d1f") + "'>" + esc(fn(c)) + "</td>").join("")
  + "</tr>";
const section = (title) => "<tr><td colspan='" + (cols.length + 1) + "' style='padding:16px 0 5px;font:11px Arial;letter-spacing:1.4px;color:#9E1318;font-weight:bold'>"
  + esc(title.toUpperCase()) + "</td></tr>";
const listOnly = (r, v) => (r.has_list === true || r.has_list === "true" || num(r.has_list) > 0) ? n(v) : "\\u2013";

// DEALER-FACING NOTES ONLY (23 Nov 2026). This email goes to the dealership,
// so it carries context a dealer can use, never our operations alerts. Pricing
// errors, bounce and complaint rates, missing sends and webhook health are
// internal: they were removed from this box at Ryan's instruction and belong
// in an internal channel, not in front of the client.
const notes = [];
for (const r of rows) {
  const paused = r.paused === true || r.paused === "true";
  const isList = r.has_list === true || r.has_list === "true";
  if (paused) {
    notes.push(r.label + ": new sends are paused while the remaining addresses are checked. Customers already emailed finish their series.");
  } else if (!isList) {
    const remaining = num(r.cohort_target) - num(r.enrolled_total);
    if (num(r.cohort_target) > 0 && remaining > 0) notes.push(r.label + ": another " + n(remaining) + " customers are still to receive their first email, added in planned steps.");
  }
}
const flagHtml = notes.length
  ? "<div style='margin-top:20px;border-left:3px solid #0B1B3F;background:#F4F7FB;padding:11px 14px'>"
    + "<p style='margin:0 0 7px;font:bold 13px Arial;color:#0B1B3F'>Notes</p>"
    + "<ul style='margin:0;padding-left:18px;font:13px Arial;color:#1c1d1f'>"
    + notes.map((f) => "<li style='margin-bottom:4px'>" + esc(f) + "</li>").join("")
    + "</ul></div>"
  : "";

const sequenceLine =
  num(t.reached_email_5) > 0
    ? n(t.reached_email_5) + " of " + n(t.active_now) + " active customers have now seen the 0% financing email, the strongest offer in the run."
    : num(t.reached_email_4) > 0
      ? n(t.reached_email_4) + " of " + n(t.active_now) + " active customers have reached the $0 deductible email. The 0% financing email is still ahead of them."
      : "Most customers are still in the first two emails of ten. The $0 deductible and 0% financing emails land on days 12 and 18.";

const soldHtml = num(t.purchased_total) > 0
  ? "<div style='margin:0 0 18px;border-left:3px solid #0B1B3F;background:#F4F7FB;padding:12px 15px'>"
    + "<p style='margin:0;font:bold 15px Arial;color:#0B1B3F'>" + n(t.purchased_total) + " contract"
    + (num(t.purchased_total) === 1 ? "" : "s") + " sold, " + money(t.revenue_total) + " written</p></div>"
  : "";

const html = "<div style='font:14px Arial;color:#1c1d1f;max-width:720px'>"
  + "<p style='font:11px Arial;letter-spacing:1.4px;color:#9E1318;font-weight:bold;margin:0 0 4px'>WEEKLY SCORECARD, ALL AUDIENCES</p>"
  + "<p style='margin:0 0 2px;font:bold 19px Arial;color:#0B1B3F'>" + esc(DEALER_NAME) + "</p>"
  + "<p style='margin:0 0 16px;font:13px Arial;color:#6b7c90'>" + esc(period) + "</p>"
  + soldHtml
  + "<p style='margin:0 0 16px;font:14px Arial;line-height:1.5'>" + esc(sequenceLine) + "</p>"
  + "<table style='border-collapse:collapse;width:100%'>"
  + "<tr><th style='border-bottom:2px solid #0B1B3F'></th>" + cols.map(headCell).join("") + "</tr>"
  + section("This week")
  + line("Emails sent", (r) => n(r.sent_7d))
  + line("Delivered", (r) => { const p = pct(r.delivered_7d, r.trackable_7d); return p === null ? "\\u2013" : p + "%"; })
  + line("Clicked the quote", (r) => n(r.clicked_7d))
  + line("Contracts sold", (r) => n(r.purchased_7d))
  + line("Asked to stop", (r) => n(r.unsubscribed_7d))
  + line("Marked as spam", (r) => n(r.complained_7d))
  + line("Bad addresses", (r) => n(r.bounced_7d))
  + section("Program to date")
  + line("Still in the series", (r) => n(r.active_now))
  + line("Average emails received (of 10)", (r) => num(r.avg_step).toFixed(1))
  + line("Emails sent", (r) => n(r.sent_total))
  + line("Clicked the quote", (r) => n(r.clicked_total))
  + line("Contracts sold", (r) => n(r.purchased_total))
  + line("Written premium", (r) => money(r.revenue_total))
  + line("Bad addresses removed", (r) => n(r.bounced_total))
  + line("Spam reports", (r) => n(r.complained_total))
  + line("Opt-outs", (r) => n(r.unsubscribed_total))
  + section("Quoting the camera lists")
  + line("Quoted", (r) => listOnly(r, r.audience_quoted))
  + line("Still to quote", (r) => listOnly(r, r.audience_unquoted))
  + line("Could not be quoted", (r) => listOnly(r, r.audience_parked))
  + "</table>"
  + flagHtml
  + "<p style='margin-top:22px;font:11px Arial;color:#9aa6b5;line-height:1.5'>"
  + "Delivery is a share of emails traceable to a provider record. Opens are deliberately not reported: Apple Mail pre-fetches images, "
  + "so an open figure measures the mail client as much as the reader. Clicks count distinct emails clicked, and some arrive from "
  + "workplace link scanners within a minute of delivery. Each person is emailed by one audience only."
  + "</p></div>";

const subject = num(t.purchased_7d) > 0
  ? "[" + DEALER_NAME + "] " + n(t.purchased_7d) + " contract" + (num(t.purchased_7d) === 1 ? "" : "s") + " sold this week"
  : "[" + DEALER_NAME + "] Weekly scorecard: " + n(t.sent_7d) + " emails to " + n(t.active_now) + " customers, all audiences";

return [{ json: { subject, html } }];
`.trim();


const scorecardNodes = [
  node('Weekly Scorecard Trigger', 'scheduleTrigger', 1.2, [-620, 0], {
    // Monday 08:10 dealer local. Ten past rather than on the hour because every
    // other scheduled job in the world fires on the hour.
    rule: { interval: [{ field: 'cronExpression', expression: '10 8 * * 1' }] },
  }, SC_SUPERSEDED ? { disabled: true } : {}),

  setNode('Campaign Config', [-380, 0], [
    ['dealer_id', DEALER.id],
    ['campaign_id', CAMPAIGN_ID],
  ]),

  pgNode('Gather Numbers', [-120, 0], scorecardSql([
    '-- One row, every figure. Scalar subqueries rather than joins so that a',
    '-- metric with no rows yet returns 0 instead of dropping the whole row,',
    '-- which is how a scorecard silently loses a line it used to have.',
    'select',
    "  (select count(*) from vsc_send_log where dealer_id = $1 and campaign_id = $2",
    "     and sent_at >= now() - interval '7 days') as sent_7d,",
    '  (select count(*) from vsc_send_log where dealer_id = $1 and campaign_id = $2) as sent_total,',
    "  (select coalesce(string_agg(s || ': ' || c, ',  ' order by s), '')",
    '     from (select step::text s, count(*)::text c from vsc_send_log',
    "            where dealer_id = $1 and campaign_id = $2 and sent_at >= now() - interval '7 days'",
    '            group by step) a) as sent_by_step_7d,',
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2) as enrolled_total,',
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2',
    "     and created_at >= now() - interval '7 days') as enrolled_7d,",
    "  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2 and status = 'active') as active_now,",
    "  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2 and status = 'held_commercial') as held_commercial,",
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2 and monthly_payment is not null) as priced,',
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2 and monthly_payment is null) as unpriced,',
    '-- PURCHASES COME FROM quotes.payment_status, NEVER FROM exit_reason.',
    '--',
    "-- exit_reason = 'purchased' is only ever written by workflow 03, on a",
    '-- vsc.purchased event that has NEVER ARRIVED: zero such rows exist across',
    '-- the whole platform against 284 completed quotes. Reading purchases from',
    '-- it meant the scorecard could not report a sale even after one happened,',
    '-- and would have told the dealer and the broker "0 purchased" forever.',
    '-- A quote flipping to completed is where money is actually recorded, which',
    '-- is the same source the Slack sales alert uses.',
    '  (select count(*) from vsc_enrollment e join quotes q on q.id = e.quote_id',
    "    where e.dealer_id = $1 and e.campaign_id = $2 and q.payment_status = 'completed') as purchased_total,",
    '  (select count(*) from vsc_enrollment e join quotes q on q.id = e.quote_id',
    "    where e.dealer_id = $1 and e.campaign_id = $2 and q.payment_status = 'completed'",
    "      and q.payment_completed_at >= now() - interval '7 days') as purchased_7d,",
    '  (select coalesce(sum(q.contract_price), 0) from vsc_enrollment e join quotes q on q.id = e.quote_id',
    "    where e.dealer_id = $1 and e.campaign_id = $2 and q.payment_status = 'completed') as revenue_total,",
    '',
    '-- TRACKABILITY. Delivery has to be a share of what COULD be tracked, not',
    '-- of everything sent. A send whose provider_message_id is missing can',
    '-- never match a delivery event, so counting it in the denominator reports',
    '-- mail as undelivered when it arrived perfectly. 35 rows lost their id to',
    '-- the comma bug and dragged the measured rate from 89% down to 64%, which',
    '-- read as a third of the email vanishing.',
    '  (select count(*) from vsc_send_log where dealer_id = $1 and campaign_id = $2',
    "     and sent_at >= now() - interval '7 days'",
    '     and provider_message_id is not null) as trackable_7d,',
    '  (select count(*) from vsc_send_log where dealer_id = $1 and campaign_id = $2',
    "     and sent_at >= now() - interval '7 days'",
    '     and provider_message_id is null) as untrackable_7d,',
    '',
    '-- Last week, for movement. A single week in isolation cannot say whether',
    '-- anything is getting better.',
    '  (select count(*) from vsc_send_log where dealer_id = $1 and campaign_id = $2',
    "     and sent_at >= now() - interval '14 days'",
    "     and sent_at <  now() - interval '7 days') as sent_prev_7d,",
    '',
    // AUDIENCE MODE: the list is quoted by 01 itself, fifty an hour, so the
    // scorecard says how far that has got. Zero columns otherwise, so the
    // composer can read them unconditionally and verify can check them.
    ...(AUDIENCE ? [
      '-- HOW MUCH OF THE LIST HAS A QUOTE YET. Audience buckets are quoted by',
      '-- intake itself; until a row is quoted it cannot be enrolled, so this is',
      '-- the pipeline in front of the cohort.',
      `  (select count(*) from vsc_audience where dealer_id = '${AUDIENCE.dealerId}' and bucket = '${AUDIENCE.bucket}'`,
      '     and quote_id is not null) as audience_quoted,',
      `  (select count(*) from vsc_audience where dealer_id = '${AUDIENCE.dealerId}' and bucket = '${AUDIENCE.bucket}'`,
      "     and quote_id is null and status_at_load = 'NEW' and quote_attempts < 3) as audience_unquoted,",
      `  (select count(*) from vsc_audience where dealer_id = '${AUDIENCE.dealerId}' and bucket = '${AUDIENCE.bucket}'`,
      '     and quote_id is null and quote_attempts >= 3) as audience_parked,',
    ] : [
      '  0 as audience_quoted,',
      '  0 as audience_unquoted,',
      '  0 as audience_parked,',
    ]),
    '',
    '-- WHERE THE COHORT ACTUALLY IS. Without this, "0 purchases" reads as',
    '-- failure rather than as early. The sequence argues hardest at email 4',
    '-- (the deductible) and email 5 (0% financing); until a meaningful number',
    '-- of people have seen those, the creative has not been tested.',
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2',
    '     and current_step >= 2) as reached_email_2,',
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2',
    '     and current_step >= 4) as reached_email_4,',
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2',
    '     and current_step >= 5) as reached_email_5,',
    '  (select coalesce(round(avg(current_step)::numeric, 1), 0) from vsc_enrollment',
    "    where dealer_id = $1 and campaign_id = $2 and status = 'active') as avg_step,",
    '',
    '-- THE THREE EXITS, SEPARATED. A bounce is stale data, a complaint is a',
    '-- reputation event, an unsubscribe is a healthy outcome. Reporting them',
    '-- as one number hides the only one that can hurt the sending domain.',
    "  (select count(*) from vsc_suppression where dealer_id = $1 and reason = 'bounced'",
    "     and created_at >= now() - interval '7 days') as bounced_7d,",
    "  (select count(*) from vsc_suppression where dealer_id = $1 and reason = 'complained'",
    "     and created_at >= now() - interval '7 days') as complained_7d,",
    "  (select count(*) from vsc_suppression where dealer_id = $1 and reason = 'unsubscribed'",
    "     and created_at >= now() - interval '7 days') as unsubscribed_7d,",
    "  (select count(*) from vsc_suppression where dealer_id = $1 and reason = 'bounced') as bounced_total,",
    "  (select count(*) from vsc_suppression where dealer_id = $1 and reason = 'complained') as complained_total,",
    "  (select count(*) from vsc_suppression where dealer_id = $1 and reason = 'unsubscribed') as unsubscribed_total,",
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2 and exit_reason is not null) as exited_total,',
    "  (select coalesce(string_agg(r || ': ' || c, ',  ' order by r), '')",
    '     from (select exit_reason r, count(*)::text c from vsc_enrollment',
    '            where dealer_id = $1 and campaign_id = $2 and exit_reason is not null',
    '            group by exit_reason) b) as exit_by_reason,',
    "  (select count(*) from vsc_suppression where dealer_id = $1",
    "     and created_at >= now() - interval '7 days') as suppressed_7d,",
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2 and send_error is not null) as send_errors,',
    '  (select count(*) from vsc_enrollment where dealer_id = $1 and campaign_id = $2 and pricing_error is not null) as pricing_errors,',
    '-- DISTINCT message id, never count(*): vsc_email_event is append-only and',
    '-- Resend retries a webhook until it is acknowledged, so the same delivery',
    '-- or click can be recorded several times.',
    '--',
    '-- The join to vsc_send_log is NOT decoration, it is the only thing that',
    '-- makes these numbers this campaign\'s. A Resend webhook is scoped to the',
    '-- ACCOUNT, not to a domain: every message the whole account sends posts to',
    '-- this endpoint, the ops alerts and the scorecard emails included, and the',
    '-- classifier defaults an unlabelled event to this dealer. Counting',
    "-- vsc_email_event on its own read 23 delivered against 14 real sends on the",
    '-- first day it ran. The send log is the authority on what this campaign',
    '-- actually sent, so e.dealer_id is deliberately not trusted here.',
    '  (select count(distinct e.provider_message_id)',
    '     from vsc_email_event e',
    '     join vsc_send_log l on l.provider_message_id = e.provider_message_id',
    '       and l.dealer_id = $1 and l.campaign_id = $2',
    "    where e.event = 'email.delivered'",
    "      and e.occurred_at >= now() - interval '7 days') as delivered_7d,",
    '  (select count(distinct e.provider_message_id)',
    '     from vsc_email_event e',
    '     join vsc_send_log l on l.provider_message_id = e.provider_message_id',
    '       and l.dealer_id = $1 and l.campaign_id = $2',
    "    where e.event = 'email.clicked'",
    "      and e.occurred_at >= now() - interval '7 days') as clicked_7d,",
    '  (select count(distinct e.provider_message_id)',
    '     from vsc_email_event e',
    '     join vsc_send_log l on l.provider_message_id = e.provider_message_id',
    '       and l.dealer_id = $1 and l.campaign_id = $2',
    "    where e.event = 'email.clicked'",
    "      and e.occurred_at >= now() - interval '14 days'",
    "      and e.occurred_at <  now() - interval '7 days') as clicked_prev_7d,",
    '  (select count(distinct e.provider_message_id)',
    '     from vsc_email_event e',
    '     join vsc_send_log l on l.provider_message_id = e.provider_message_id',
    '       and l.dealer_id = $1 and l.campaign_id = $2',
    "    where e.event = 'email.clicked') as clicked_total;",
  ].join('\n')), SC_ROOT ? undefined : '={{ $json.dealer_id }}, {{ $json.campaign_id }}'),

  codeNode('Compose Scorecard', [140, 0], SC_ROOT ? combinedScorecardCode : scorecardCode),

  node('Send Scorecard', 'httpRequest', 4.2, [400, 0], {
    method: 'POST',
    url: 'https://api.resend.com/emails',
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendBody: true,
    specifyBody: 'json',
    jsonBody: `={{ JSON.stringify({ from: ${JSON.stringify(SCORECARD_FROM)}, to: ${JSON.stringify(SCORECARD_TO)}, subject: $json.subject, html: $json.html }) }}`,
  }, {
    retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
    credentials: { httpHeaderAuth: { id: 'REPLACE_RESEND_CRED_ID', name: 'Resend API' } },
  }),
];

writeFileSync(join(ROOT, `${WF_DIR}/07-scorecard.json`),
  JSON.stringify(workflow('DriveOne VSC 07 Weekly Scorecard (' + (SC_ROOT ? SC_DEALER_NAME + ', all audiences' : WF_LABEL) + ')' + (SC_SUPERSEDED ? ' [retired: in the ' + AUDIENCE_ROOT_ID + ' scorecard]' : ''), scorecardNodes, connect([
    ['Weekly Scorecard Trigger', 'Campaign Config'],
    ['Campaign Config', 'Gather Numbers'],
    ['Gather Numbers', 'Compose Scorecard'],
    ['Compose Scorecard', 'Send Scorecard'],
  ]), { settings: { timezone: DEALER.sending.timezone } }), null, 2));

console.log('built 07-scorecard.json'
  + (SCORECARD_TO.length ? '' : '  (NO RECIPIENTS: set campaign.scorecardTo in the dealer file)'));


/* ==================================================== 8. SALES ALERT ===== */
// Posts every completed sale to Slack, as it happens.
//
// The source of truth is `quotes.payment_status = 'completed'`, NOT the
// campaign's own exit_reason and NOT the transactions table. Both alternatives
// were checked and both would have produced a channel that never speaks:
// `transactions` is empty (0 rows), and exit_reason only becomes 'purchased'
// if a vsc.purchased event reaches workflow 03, which has never fired. A quote
// flipping to completed is the one place money is actually recorded.
//
// It is deliberately NOT scoped to one rooftop. Ferrario has sold nothing yet,
// so a Ferrario-only alert would be silent for weeks and nobody would know
// whether it worked. Every sale across every partner is reported, and the ones
// the campaign drove are labelled, which is also the only honest way to show
// attribution: a sale is campaign-driven when its quote is the quote an
// enrolment was priced from.
//
// Shared across rooftops like 04, so it is generated into each dealer's
// directory but deployed once.
const salesNodes = [
  node('Sales Sweep', 'scheduleTrigger', 1.2, [-620, 0], {
    // Every ten minutes, off the hour. A sale is the one event worth hearing
    // about quickly, and the query is cheap.
    rule: { interval: [{ field: 'cronExpression', expression: '6,16,26,36,46,56 * * * *' }] },
  }),

  pgNode('Claim New Sales', [-380, 0], [
    '-- Announce-once, by construction.',
    '--',
    '-- The insert IS the claim: only rows this run actually inserted come back,',
    '-- so two sweeps racing cannot both post the same sale, and a crash after',
    '-- the insert costs one missed message rather than a channel that repeats',
    '-- every ten minutes forever. The primary key on quote_id is what makes',
    '-- that true; do not replace it with a timestamp comparison.',
    '--',
    '-- vsc_sale_announced was seeded with every already-completed quote when it',
    '-- was created, so this never announces history. Re-seed it the same way if',
    '-- it is ever rebuilt, or the channel gets 280 messages at once.',
    '--',
    '-- THIS CAMPAIGN\'S ROOFTOPS ONLY, by partner id, listed below.',
    '--',
    '-- Two scopes were tried and both were wrong. Announcing every completed',
    '-- sale put a "New VSC sale" for 321 Drive, a buy-here-pay-here account, in',
    '-- front of the service drive team: 278 of 280 completed sales are BHPH.',
    "-- Narrowing to partner_type like 'service-drive%' was still wrong, just",
    '-- less visibly so - NINE partners carry that type, among them LYNX',
    '-- Automotive, Empire Toyota and Mark Allen Tulsa, and none of them are on',
    '-- this campaign. partner_type describes a kind of business; it says',
    '-- nothing about whether we run their follow-up.',
    '--',
    '-- So the roster is explicit and comes from the dealer files: every',
    '-- brand/dealers/*.json with campaign.live true contributes its',
    '-- supabase.partner_id here. Bringing a rooftop live therefore means',
    '-- flipping that flag AND rebuilding this workflow, because 08 is shared',
    '-- and deployed once. verify.mjs fails if a live rooftop is missing.',
    '--',
    '-- The filter lives in this CTE, not in the select, so an out-of-scope sale',
    '-- is never CLAIMED. Claiming and then declining to post would burn the',
    '-- limit below on rows nobody wants and bury them in the ledger if the',
    '-- scope is ever widened again.',
    'with fresh as (',
    '  select q.id',
    '  from quotes q',
    "  where q.payment_status = 'completed'",
    '    and (',
    `      q.partner_id = any(array[${LIVE_ROOFTOPS.map((d) => `'${d.partnerId}'`).join(', ') || ''}]::uuid[])  -- ${LIVE_ROOFTOPS.map((d) => d.name).join(', ') || 'NO ROOFTOP IS LIVE'}`,
    '      -- Or a sale this campaign drove, wherever its quote happens to sit.',
    '      -- Belt and braces: an enrolled customer who bought is this channel\'s',
    '      -- business by definition, whatever store the quote is attached to.',
    '      or exists (select 1 from vsc_enrollment e where e.quote_id = q.id)',
    '    )',
    '    and not exists (',
    '      select 1 from vsc_sale_announced a where a.quote_id = q.id',
    '    )',
    '  order by coalesce(q.payment_completed_at, q.created_at)',
    '  limit 25',
    '),',
    'claimed as (',
    '  insert into vsc_sale_announced (quote_id)',
    '  select id from fresh',
    '  on conflict (quote_id) do nothing',
    '  returning quote_id',
    ')',
    'select',
    '  q.contract_number,',
    '  coalesce(q.payment_completed_at, q.created_at) as sold_at,',
    '  q.contract_price, q.payment_total_amount, q.payment_term,',
    '  q.down_payment, q.contract_months, q.coverage_miles,',
    '  -- THE DEALER NAME IS THE FIRST THING ON THE MESSAGE, so it gets a',
    '  -- fallback chain and an honest diagnosis rather than one vague string.',
    '  -- business_name is the selling dealer ("321 Drive", "112 AUTO SALES");',
    '  -- slug is the same name machine-cased, worth having when the display',
    '  -- name is blank. The ELKOV prefix on contract_number is the',
    '  -- administrator\'s numbering series, NOT the store, so never read a',
    '  -- dealer out of it: that is how this sale got reported as Elko',
    '  -- Volkswagen when the dealer was 321 Drive.',
    "  coalesce(nullif(btrim(p.business_name), ''), p.slug) as dealer,",
    '  -- has_partner separates "no dealer on this quote" from "the dealer row',
    '  -- did not come back". They look identical in the output and have',
    '  -- completely different causes: the second one is an RLS or grant',
    '  -- problem on partners, which is exactly what silenced the first live',
    '  -- message, and a fallback that blamed the quote sent me looking in the',
    '  -- wrong place.',
    '  q.partner_id is not null as has_partner,',
    '  c.first_name, c.last_name, c.state,',
    '  cv.year as vehicle_year, cv.make as vehicle_make,',
    '  cv.model as vehicle_model, cv.mileage as vehicle_mileage,',
    '  -- Present only when the sale came from a campaign enrolment, which is',
    '  -- what turns this from a sales feed into an attribution signal.',
    '  e.dealer_id as campaign_dealer, e.current_step as campaign_step',
    'from claimed cl',
    'join quotes q on q.id = cl.quote_id',
    'left join partners p on p.id = q.partner_id',
    'left join customers c on c.id = q.customer_id',
    'left join customer_vehicles cv on cv.id = q.customer_vehicle_id',
    'left join vsc_enrollment e on e.quote_id = q.id',
    'order by sold_at;',
  ].join('\n'), ''),

  ifNode('Any Sales?', [-140, 0], [
    { id: 'c1', leftValue: '={{ $json.sold_at }}', rightValue: '', operator: { type: 'string', operation: 'exists' } },
  ]),

  codeNode('Compose Sale Message', [100, -100], `
// One message per run rather than one per sale. At one or two sales a day they
// are the same thing, and on the day a backlog clears it is the difference
// between a channel people read and a channel people mute.
const rows = $input.all().map((i) => i.json);

const money = (v) => (v === null || v === undefined || v === '')
  ? null
  : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD',
      maximumFractionDigits: Number(v) % 1 === 0 ? 0 : 2 }).format(Number(v));

// The DMS stores names and makes in block capitals and pads them with stray
// spaces: the first live message read "Tonya M  Pyle" and "2019 FORD Fusion".
// Same recasing rule as the email renderer, so a name someone typed properly is
// never mangled, and GMC and BMW do not become Gmc and Bmw.
const properName = (s) => {
  const t = String(s == null ? '' : s).trim();
  if (!t || t !== t.toUpperCase()) return t;
  return t.toLowerCase()
    .replace(/(^|[\\s'\\-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase())
    .replace(/\\bMc([a-z])/g, (m, ch) => 'Mc' + ch.toUpperCase());
};
const tidy = (s) => String(s == null ? '' : s).replace(/\\s+/g, ' ').trim();
const makeLabel = (mk) => {
  const t = tidy(mk);
  if (!t) return '';
  return t.length <= 3 ? t.toUpperCase() : properName(t);
};

// Dealer names come out of the DMS shouting too: "112 AUTO SALES". Recase them
// word by word rather than with properName, because a company suffix must stay
// upper: properName turns "ALPHA AUTO GROUP LLC" into "Alpha Auto Group Llc",
// which looks like a typo on the one line of the message people actually read.
const KEEP_UPPER = new Set(['LLC','INC','LTD','LLP','LP','PC','CO','DBA','USA','US',
  'BHPH','RV','GMC','BMW','KIA','VW','CDJR','AG','SA','NV']);
const bizName = (s) => {
  const t = tidy(s);
  if (!t || t !== t.toUpperCase()) return t;   // already mixed case: leave it alone
  return t.split(' ').map((w) => {
    const bare = w.replace(/[^A-Z]/g, '');
    if (!bare) return w;                        // "321", "&", "-"
    if (KEEP_UPPER.has(bare) || bare.length <= 2) return w;
    return properName(w);
  }).join(' ');
};

// Campaign slug -> the dealer's display name, generated from the brand files so
// the attribution line reads "Ferrario Ford" instead of "ferrario-ford". Every
// rooftop is in here, not just the one this build targets, because 08 is shared.
const CAMPAIGN_DEALER_NAMES = ${JSON.stringify(DEALER_NAME_BY_ID)};

const lines = [];
for (const r of rows) {
  const who = tidy([properName(r.first_name), properName(r.last_name)].filter(Boolean).join(' '))
    || 'name not on the record';
  const veh = [r.vehicle_year, makeLabel(r.vehicle_make), properName(tidy(r.vehicle_model))]
    .filter(Boolean).join(' ') || 'vehicle not recorded';
  const miles = r.vehicle_mileage ? Number(r.vehicle_mileage).toLocaleString('en-US') + ' mi' : null;

  // The monthly figure is what the customer agreed to, so it is the headline.
  // payment_total_amount is the financed total and contract_price the sticker;
  // show whichever exist rather than inventing one from the other.
  const monthly = r.payment_term && r.payment_total_amount
    ? money(Number(r.payment_total_amount) / Number(r.payment_term)) + '/mo'
    : null;
  const terms = [monthly, r.payment_term ? r.payment_term + ' months' : null].filter(Boolean).join(' · ');

  // Who sold it leads the message. When the name is missing, say which kind of
  // missing it is, so nobody repeats the day I spent reading the quote when the
  // fault was a read permission on partners.
  const dealer = bizName(r.dealer)
    || (r.has_partner ? ':warning: dealer name unreadable (partners read permission)'
                      : ':warning: no dealer on this quote');

  lines.push('*' + dealer + '* · ' + who);
  lines.push('> ' + [veh, miles].filter(Boolean).join(' · '));
  lines.push('> ' + [money(r.contract_price), terms].filter(Boolean).join(' · '));
  if (r.contract_number) lines.push('> Contract ' + r.contract_number);
  if (r.campaign_dealer) {
    lines.push('> :envelope: *From the service drive campaign* ('
      + (CAMPAIGN_DEALER_NAMES[r.campaign_dealer] || r.campaign_dealer)
      + ', after email ' + (r.campaign_step || '?') + ')');
  }
  lines.push('');
}

const n = rows.length;
const header = n === 1 ? ':tada: *New VSC sale*' : ':tada: *' + n + ' new VSC sales*';
const attributed = rows.filter((r) => r.campaign_dealer).length;
const footer = attributed
  ? '_' + attributed + ' of ' + n + ' from the service drive campaign._'
  : '';

return [{ json: { text: [header, '', ...lines, footer].filter((l) => l !== undefined).join('\\n') } }];
`.trim()),

  node('Post Sale To Slack', 'httpRequest', 4.2, [340, -100], {
    method: 'POST',
    // $vars, never $env. n8n Cloud blocks env access inside nodes, which is
    // exactly how workflow 04 sat mute for days.
    url: '={{ $vars.SLACK_ALERT_WEBHOOK }}',
    sendBody: true,
    specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ text: $json.text }) }}',
  }, {
    retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
  }),

  node('No Sales', 'noOp', 1, [100, 110], {}),
];

writeFileSync(join(ROOT, `${WF_DIR}/08-sales-alert.json`),
  JSON.stringify(workflow('DriveOne VSC 08 Sales Alert', salesNodes, connect([
    ['Sales Sweep', 'Claim New Sales'],
    ['Claim New Sales', 'Any Sales?'],
    ['Any Sales?', ['Compose Sale Message', 'No Sales']],
    ['Compose Sale Message', 'Post Sale To Slack'],
  ]), { settings: { timezone: DEALER.sending.timezone } }), null, 2));

console.log('built 08-sales-alert.json');


/* ================================================= 9. SMS / MMS SEND ===== */
//
// The shared SMS layer. Called as a SUB-WORKFLOW by any campaign that wants to
// text somebody: this one, and the sold-customer nurture, which has three
// Budco texts waiting on exactly this.
//
// It deliberately contains no cadence and no copy. It is the thing that decides
// whether a given message is allowed to leave, and sends it if so. What to say
// and when to say it belongs to the campaign that calls it.
//
// WHY THE GATE IS SQL AND NOT A CHAIN OF IF NODES:
// the insert IS the gate. A send happens only off a row that the insert
// returned, and the insert only produces a row when every condition passed.
// There is no ordering of nodes that sends first and checks second, and no way
// to add a branch later that skips a check, because the HTTP node is fed by the
// insert and nothing else. Same shape as the sale-announce claim, for the same
// reason: the expensive mistakes here are the ones where a check is present but
// not in the path.
const SMS_SEND_SQL = [
  '-- Gate and log in one statement. Order of the conditions is the order they',
  '-- matter in, and the first one outranks everything below it.',
  'with candidate as (',
  '  select $1::text  as campaign,',
  '         $2::text  as dealer_id,',
  '         $3::int   as customer_id,',
  '         $4::text  as phone_e164,',
  '         $5::int   as step,',
  '         $6::text  as body,',
  "         nullif($7::text, '') as media_url,",
  '         $8::text  as tz',
  '),',
  'allowed as (',
  '  select c.* from candidate c',
  '  -- 1. SUPPRESSION OUTRANKS CONSENT, ALWAYS. Someone who replied STOP is',
  '  --    done, whatever any form says, and revoking consent needs no reason',
  '  --    and no paperwork. Keyed on the phone rather than the customer, so a',
  '  --    person who exists under two customer rows is still silenced once.',
  '  where not exists (',
  '    select 1 from sms_suppression s where s.phone_e164 = c.phone_e164',
  '  )',
  '  -- 2. A live consent row has to exist for THIS number. Ferrario obtains it',
  '  --    on the forms the customer signs and we send as their agent, but the',
  '  --    basis is only worth anything if a row can be produced for the one',
  '  --    person who complains.',
  '    and exists (',
  '      select 1 from sms_consent k',
  '       where k.phone_e164 = c.phone_e164 and k.revoked_at is null',
  '    )',
  '  -- 3. Texting a landline does not fail loudly, it just never arrives, and',
  '  --    on some carriers it bills anyway. Unknown counts as not mobile: the',
  '  --    lookup is cheap and a guess is not.',
  '    and exists (',
  '      select 1 from phone_line_type p',
  "       where p.phone_e164 = c.phone_e164 and p.line_type = 'mobile'",
  '    )',
  '  -- 4. Quiet hours, 8am to 9pm in the RECIPIENT\'s local time. We hold a',
  '  --    state for 1 of 90 Ferrario customers, so the dealer timezone is the',
  '  --    proxy: these are a local store\'s own service customers, which makes',
  '  --    it a sound one. Passed in rather than hardcoded so a rooftop in',
  '  --    another zone cannot inherit New York by accident.',
  '    and extract(hour from (now() at time zone c.tz)) between 8 and 20',
  '  -- 5. One message per person per campaign per day, whatever the caller',
  '  --    thinks it is doing. The cap belongs here rather than in the calling',
  '  --    campaign, because two campaigns each obeying their own cap is how a',
  '  --    customer gets two texts in a morning.',
  '    and not exists (',
  '      select 1 from sms_send_log l',
  '       where l.phone_e164 = c.phone_e164',
  '         and l.campaign   = c.campaign',
  "         and l.sent_at   >= (now() at time zone c.tz)::date::timestamptz",
  '    )',
  ')',
  'insert into sms_send_log',
  '  (campaign, dealer_id, customer_id, phone_e164, step, body, media_url, status)',
  "select campaign, dealer_id, customer_id, phone_e164, step, body, media_url, 'gated_ok'",
  '  from allowed',
  'returning id, campaign, dealer_id, phone_e164, body, media_url;',
].join('\n');

const smsNodes = [
  node('When Called', 'executeWorkflowTrigger', 1.1, [-700, 0], {}),

  pgNode('Gate And Log', [-460, 0], SMS_SEND_SQL,
    '={{ $json.campaign }}, {{ $json.dealer_id }}, {{ $json.customer_id }}, '
    + '{{ $json.phone_e164 }}, {{ $json.step }}, {{ $json.body }}, '
    + '{{ $json.media_url }}, {{ $json.tz }}'),

  // Nothing came back from the gate means the message was refused. That is a
  // normal outcome, not an error: most refusals are "already texted today" or
  // "not a mobile", and an error workflow firing on those would train everyone
  // to ignore it.
  ifNode('Allowed?', [-220, 0], [
    { id: 'c1', leftValue: '={{ $json.id }}', rightValue: '', operator: { type: 'string', operation: 'exists' } },
  ]),

  node('Send Via Sendblue', 'httpRequest', 4.2, [40, -100], {
    method: 'POST',
    // api.sendblue.CO, not .com. Confirmed from Sendblue's own curl example on
    // 13 Oct 2026. This was built against .com from a web search that had it
    // wrong, which would have failed every send against either a dead host or
    // somebody else's domain. Do not "correct" it back.
    url: 'https://api.sendblue.co/api/send-message',
    sendHeaders: true,
    headerParameters: {
      parameters: [
        // $vars, never $env: n8n Cloud blocks env access inside nodes, which is
        // how workflow 04 sat mute for days.
        { name: 'sb-api-key-id', value: '={{ $vars.SENDBLUE_API_KEY_ID }}' },
        { name: 'sb-api-secret-key', value: '={{ $vars.SENDBLUE_API_SECRET }}' },
      ],
    },
    sendBody: true,
    specifyBody: 'json',
    // Keys are OMITTED rather than sent as null when empty, which is why this
    // is assembled in code rather than declared as fixed fields.
    //
    // from_number is the dealer branding lever. Sendblue accepts a per-message
    // sending number, so each rooftop can text from its own number instead of
    // every store sharing one, which is the real fix for "a text from an
    // unknown number". Omitted when the rooftop has none configured, in which
    // case the account default is used and the store name in the opening words
    // is all the branding there is.
    //
    // media_url present makes it an MMS; absent leaves it a plain SMS.
    jsonBody: '={{ JSON.stringify(Object.assign({ number: $json.phone_e164, content: $json.body },'
      + ' $json.from_number ? { from_number: $json.from_number } : {},'
      + ' $json.media_url ? { media_url: $json.media_url } : {})) }}',
  }, {
    retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
    // A failed send must still land in the log with its error, so the row is
    // never left claiming a message went out that did not.
    onError: 'continueErrorOutput',
  }),

  // message_handle is Sendblue's id for the message and the key the status
  // callback arrives on, so the log row is useless without it.
  pgNode('Record Handle', [300, -200], [
    'update sms_send_log',
    '   set provider_message_id = $2,',
    "       status = coalesce(nullif($3, ''), 'sent')",
    ' where id = $1;',
  ].join('\n'),
    '={{ $(\'Allowed?\').itemMatching($itemIndex).json.id }}, '
    + '{{ $json.message_handle }}, {{ $json.status }}'),

  pgNode('Record Send Failure', [300, 0], [
    '-- The gate already wrote the row, so a provider failure updates it rather',
    '-- than inserting. Leaving it at gated_ok would claim a send that never',
    '-- happened and let the daily cap block the retry.',
    'update sms_send_log',
    "   set status = 'provider_error',",
    "       body = body || E'\\n[send failed: ' || left(coalesce($2, 'unknown'), 200) || ']'",
    ' where id = $1;',
  ].join('\n'),
    '={{ $(\'Allowed?\').itemMatching($itemIndex).json.id }}, '
    + '{{ JSON.stringify($json.error || $json.message || $json) }}'),

  node('Refused', 'noOp', 1, [40, 110], {}),
];

writeFileSync(join(ROOT, `${WF_DIR}/09-sms-send.json`),
  JSON.stringify(workflow('DriveOne SMS Send (shared)', smsNodes, connect([
    ['When Called', 'Gate And Log'],
    ['Gate And Log', 'Allowed?'],
    ['Allowed?', ['Send Via Sendblue', 'Refused']],
    ['Send Via Sendblue', 'Record Handle'],
  ]), { settings: { timezone: DEALER.sending.timezone } }), null, 2));

// The error output of the HTTP node is index 1 and connect() only wires index
// 0, so it is attached here rather than silently dropped.
{
  const f = join(ROOT, `${WF_DIR}/09-sms-send.json`);
  const wf = JSON.parse(readFileSync(f, 'utf8'));
  wf.connections['Send Via Sendblue'].main[1] = [{ node: 'Record Send Failure', type: 'main', index: 0 }];
  writeFileSync(f, JSON.stringify(wf, null, 2));
}

console.log('built 09-sms-send.json');


/* =============================================== 10. SMS NURTURE ========= */
//
// The UNSOLD nurture. Same people the emails go to: enrolled service customers
// who have not bought. Sent AS THE DEALERSHIP, matching the email channel,
// because these are Ferrario's customers and a text from "DriveOne" about a car
// they serviced at Ferrario reads as a leak, not a campaign.
//
// This workflow decides WHO and WHAT. Workflow 09 decides whether the message
// is allowed to leave. The gates are not repeated here beyond a first pass that
// avoids pointless sub-workflow calls: 09 re-checks every one of them, and 09's
// answer is the one that counts.
const SMS_SCHEDULE = (DECK.sms || []).map((s) => ({
  step: s.step, sendDay: s.sendDay, body: s.body, media: s.media || null,
}));

const SMS_DUE_SQL = [
  '-- Candidates for a text: enrolled, still active, STILL UNSOLD, priced, and',
  '-- reachable. The step that is actually due is worked out in code, because',
  '-- the schedule is a list of day offsets rather than a fixed interval.',
  'with people as (',
  '  select',
  '    e.id as enrollment_id, e.customer_key, e.first_name, e.created_at,',
  '    e.quote_url, e.monthly_payment, e.payment_term,',
  '    e.vehicle_year, e.vehicle_model,',
  '    c.id as customer_id,',
  '    case',
  "      when length(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g')) = 10",
  "        then '+1' || regexp_replace(c.phone,'[^0-9]','','g')",
  "      when length(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g')) = 11",
  "       and left(regexp_replace(c.phone,'[^0-9]','','g'),1) = '1'",
  "        then '+'  || regexp_replace(c.phone,'[^0-9]','','g')",
  '    end as phone_e164',
  '  from vsc_enrollment e',
  '  join quotes q    on q.id = e.quote_id',
  '  join customers c on c.id = q.customer_id',
  '  where e.dealer_id = $1',
  '    and e.campaign_id = $2',
  "    and e.status = 'active'",
  '    -- UNSOLD, said twice on purpose. status going non-active is the usual',
  '    -- exit, but a purchase that has not yet been processed into an exit',
  '    -- would otherwise get a text congratulating them on not buying.',
  "    and q.payment_status <> 'completed'",
  '    -- A text with no price or no link is worth less than no text.',
  '    and e.quote_url is not null',
  '    and e.monthly_payment is not null',
  ')',
  'select p.*,',
  '  coalesce((',
  '    select max(l.step) from sms_send_log l',
  '     where l.phone_e164 = p.phone_e164 and l.campaign = $3',
  '  ), 0) as sms_step_sent',
  '  from people p',
  ' where p.phone_e164 is not null',
  '   -- First pass only. 09 re-checks all of these and its answer is the one',
  '   -- that counts; this just avoids calling it for people it would refuse.',
  '   and not exists (select 1 from sms_suppression s where s.phone_e164 = p.phone_e164)',
  '   and exists (select 1 from sms_consent k',
  '                where k.phone_e164 = p.phone_e164 and k.revoked_at is null)',
  "   and exists (select 1 from phone_line_type t",
  "                where t.phone_e164 = p.phone_e164 and t.line_type = 'mobile')",
  ' order by p.created_at',
  ' limit 200;',
].join('\n');

const SMS_RENDER_CODE = `
// Decide which text is due, and render it. Nothing here sends: every row that
// comes out of this node is a REQUEST to workflow 09, which is free to refuse.
const SCHEDULE = ${JSON.stringify(SMS_SCHEDULE, null, 2)};
// The rooftop's own Sendblue number, so the text comes FROM the dealership
// rather than from a shared number. Null until the account exists, in which
// case 09 omits the field and the account default sends.
const FROM_NUMBER = ${JSON.stringify((DEALER.sending && DEALER.sending.smsFromNumber) || null)};
const DEALER_NAME = ${JSON.stringify((DEALER.dealer && (DEALER.dealer.displayName || DEALER.dealer.name)) || DEALER.id)};
const DEALER_LOGO = ${JSON.stringify((DEALER.logo && (DEALER.logo.light || DEALER.logo.dark)) || null)};
const TZ = ${JSON.stringify(DEALER.sending.timezone)};
const CAMPAIGN = ${JSON.stringify(DEALER.campaign.id)};
const DEALER_ID = ${JSON.stringify(DEALER.id)};

const money = (v) => (v === null || v === undefined || v === '')
  ? null
  : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD',
      maximumFractionDigits: Number(v) % 1 === 0 ? 0 : 2 }).format(Number(v));

// Same recasing rule as the email renderer and the sales alert: the DMS shouts.
const properName = (s) => {
  const t = String(s == null ? '' : s).trim();
  if (!t || t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[\\s'\\-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());
};

const out = [];
for (const item of $input.all()) {
  const r = item.json;

  // Days since enrolment, in whole days. The schedule is written in days since
  // the service visit and enrolment follows it closely enough to use here.
  const ageDays = Math.floor((Date.now() - new Date(r.created_at).getTime()) / 86400000);

  // The due step is the HIGHEST one whose day has passed and which has not been
  // sent. Taking the highest rather than the next means somebody enrolled late,
  // or paused and resumed, does not receive a backlog of stale texts one after
  // another: they join the sequence where it actually is.
  const due = SCHEDULE
    .filter((s) => s.step > (r.sms_step_sent || 0) && ageDays >= s.sendDay)
    .sort((a, b) => b.step - a.step)[0];
  if (!due) continue;

  // Every body names the vehicle, quotes a price and ends in a link. A row
  // missing any of them renders a sentence with a hole in it, so drop it
  // instead. The SQL filters nulls, but an empty string passes "is not null",
  // and this node is what actually composes the words.
  const model = properName(String(r.vehicle_model || '').trim());
  if (!model) continue;
  if (!String(r.quote_url || '').trim()) continue;
  if (r.monthly_payment === null || r.monthly_payment === undefined || r.monthly_payment === '') continue;

  const body = due.body
    .replace(/\\{\\{dealer_name\\}\\}/g, DEALER_NAME)
    .replace(/\\{\\{vehicle_year\\}\\}/g, r.vehicle_year || '')
    .replace(/\\{\\{vehicle_model\\}\\}/g, model)
    .replace(/\\{\\{monthly_payment\\}\\}/g, money(r.monthly_payment) || '')
    .replace(/\\{\\{payment_term\\}\\}/g, r.payment_term || '')
    .replace(/\\{\\{quote_url\\}\\}/g, r.quote_url || '')
    .replace(/\\s+/g, ' ')
    .trim();

  // An unresolved tag would go out as literal braces in front of a customer.
  // Drop the row rather than send that; verify.mjs covers the deck, this covers
  // the data.
  if (/\\{\\{[a-z_]+\\}\\}/.test(body)) continue;

  out.push({ json: {
    campaign: CAMPAIGN,
    dealer_id: DEALER_ID,
    customer_id: r.customer_id,
    phone_e164: r.phone_e164,
    from_number: FROM_NUMBER || '',
    step: due.step,
    body,
    // MMS only where the deck asks for it. The dealer's own logo is what makes
    // a first text from an unknown number read as the dealership.
    media_url: due.media === 'dealerLogo' ? (DEALER_LOGO || '') : '',
    tz: TZ,
  } });
}

return out;
`.trim();

const smsNurtureNodes = [
  node('SMS Sweep', 'scheduleTrigger', 1.2, [-700, 0], {
    // Once a day, inside the send window, on send days. Texts do not need the
    // hourly cadence the email scheduler runs: three messages over sixty days
    // means a daily pass is ample, and a single daily pass keeps the whole
    // cohort's texts in one predictable slot rather than trickling all day.
    rule: { interval: [{ field: 'cronExpression', expression: `25 ${SAFE_UTC_HOURS[0]} * * 2-5` }] },
  }),

  // The constants arrive as a Set node rather than being inlined in the
  // replacement string, matching the scorecard. queryReplacement is parsed as
  // a list of {{ }} expressions, so a bare literal supplies ZERO parameters and
  // the query dies on "there is no parameter $1" at runtime, not at build.
  setNode('Campaign', [-580, 0], [
    ['dealer_id', DEALER.id],
    ['campaign_id', DEALER.campaign.id],
  ]),

  pgNode('Find Due Texts', [-460, 0], SMS_DUE_SQL,
    '={{ $json.dealer_id }}, {{ $json.campaign_id }}, {{ $json.campaign_id }}'),

  codeNode('Render Text', [-220, 0], SMS_RENDER_CODE),

  // One call per person. 09 gates each one independently, so a refusal for one
  // customer never blocks the rest.
  node('Send Each', 'executeWorkflow', 1.2, [40, 0], {
    workflowId: { __rl: true, value: 'REPLACE_SMS_SEND_WF_ID', mode: 'id' },
    mode: 'each',
    options: { waitForSubWorkflow: true },
  }),
];

writeFileSync(join(ROOT, `${WF_DIR}/10-sms-nurture.json`),
  JSON.stringify(workflow('DriveOne VSC 10 SMS Nurture', smsNurtureNodes, connect([
    ['SMS Sweep', 'Campaign'],
    ['Campaign', 'Find Due Texts'],
    ['Find Due Texts', 'Render Text'],
    ['Render Text', 'Send Each'],
  ]), { settings: { timezone: DEALER.sending.timezone } }), null, 2));

console.log('built 10-sms-nurture.json');


/* ====================================== 11. SMS INBOUND / STOP SWEEP ===== */
//
// Shared, like 09. POLLS rather than waits for a webhook, and that is a
// deliberate upgrade rather than a workaround.
//
// A missed webhook is a missed STOP, and a missed STOP is the one failure in
// this whole system with a statutory price on it. Deliveries get dropped,
// retried badly, or silently pointed at a stale URL, and nothing tells you.
// A sweep is self-healing: if a run fails, the next one sees the same messages
// again and writes the same suppression row. sms_suppression is keyed on the
// phone, so re-processing is a no-op by construction.
//
// Volume makes it free: three texts over sixty days to at most ninety people.
const SMS_INBOUND_CODE = `
// Sendblue's message object, confirmed from their schema 13 Oct 2026:
//   is_outbound   boolean   the ONLY reliable direction flag
//   content       string    the message text
//   from_number   string    our sending number on an outbound
//   number        string    the contact on an outbound
//   message_handle string   matches sms_send_log.provider_message_id
//   status        string    QUEUED, etc
//   error_code / error_message
//   date_created / date_updated
// $input.all(), never $json: a Code node runs once for ALL items here, and
// $json is only defined in run-once-per-item mode.
//
// The HTTP node yields either a single item holding the whole response body, or
// one item per message when the API returns a bare array. Both shapes are
// flattened rather than assuming one, because which you get depends on the
// response and finding out in production means a sweep that silently reads
// nothing.
const rows = [];
for (const it of $input.all().map((i) => i.json)) {
  if (Array.isArray(it)) rows.push(...it);
  else if (Array.isArray(it.data)) rows.push(...it.data);
  else if (Array.isArray(it.messages)) rows.push(...it.messages);
  else if (it && typeof it === 'object') rows.push(it);
}

// WHICH FIELD HOLDS THE CUSTOMER ON AN INBOUND IS NOT DOCUMENTED.
// On an outbound, from_number is ours and number is theirs. On an inbound it is
// either swapped, or number stays "the contact" throughout. Guessing wrong
// means suppressing OUR OWN sending number, which would mute the entire
// campaign for everybody, or writing a suppression row that matches nobody.
//
// So do not guess: take whichever number is NOT one of ours. If both or neither
// look like ours, emit it for review instead of acting on it. Being noisy about
// an ambiguous opt-out is cheap; silently mishandling one is not.
const OURS = new Set(${JSON.stringify(
  [...new Set(ALL_DEALERS.map((d) => (d.sending && d.sending.smsFromNumber) || null).filter(Boolean))],
)});

const digits = (s) => String(s == null ? '' : s).replace(/[^0-9]/g, '');
const e164 = (s) => {
  const d = digits(s);
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d[0] === '1') return '+' + d;
  return d ? '+' + d : null;
};
const isOurs = (n) => {
  const t = e164(n);
  if (!t) return false;
  for (const o of OURS) if (e164(o) === t) return true;
  return false;
};

// CTIA standard opt-out keywords plus the ones people actually type. Matched on
// the WHOLE trimmed message, not as a substring: "please do not stop sending
// these, they are useful" must not opt somebody out.
const STOP_WORDS = /^(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout|opt-out|opt out|remove me|take me off)[.!]*$/i;

const out = [];
for (const m of rows) {
  if (m.is_outbound === true) {
    // Outbound: a status update for a message we sent.
    if (m.message_handle) {
      out.push({ json: {
        kind: 'status',
        message_handle: m.message_handle,
        status: m.status || null,
        error_message: m.error_code ? (m.error_message || ('error ' + m.error_code)) : null,
      } });
    }
    continue;
  }
  if (m.is_outbound !== false) continue;   // unknown direction: leave it alone

  const body = String(m.content || '').trim();

  // On an INBOUND, the sender is the customer, so from_number is the answer
  // under the ordinary reading of the schema. The fallback covers the other
  // reading, where number always means "the contact" regardless of direction.
  //
  // Deriving it this way rather than from the OURS set matters: OURS is empty
  // until a rooftop has its own Sendblue number configured, and an earlier
  // version of this picked "whichever number is not ours", which with an empty
  // set made EVERY opt-out ambiguous and suppressed nobody. A STOP handler that
  // silently honours nothing is worse than no STOP handler, because it looks
  // like it is working.
  let phone = null;
  if (m.from_number && !isOurs(m.from_number))      phone = e164(m.from_number);
  else if (m.number && !isOurs(m.number))           phone = e164(m.number);
  // Both numbers ours, or neither present: do not guess which human to silence.

  out.push({ json: {
    kind: STOP_WORDS.test(body) ? (phone ? 'stop' : 'stop_ambiguous') : 'reply',
    phone_e164: phone,
    body,
    raw_from: m.from_number || null,
    raw_number: m.number || null,
    message_handle: m.message_handle || null,
    occurred_at: m.date_created || null,
  } });
}

return out;
`.trim();

const smsInboundNodes = [
  node('Inbound Sweep', 'scheduleTrigger', 1.2, [-760, 0], {
    // Every ten minutes, around the clock. Opt-outs do not respect the send
    // window, and the cost of honouring one late is the only cost here.
    rule: { interval: [{ field: 'cronExpression', expression: '3,13,23,33,43,53 * * * *' }] },
  }),

  node('Fetch Messages', 'httpRequest', 4.2, [-520, 0], {
    method: 'GET',
    // GET /api/v2/messages, per Ryan 13 Oct 2026. Auth headers are assumed to
    // match the send endpoint; the first live run confirms. Query parameters
    // for a cursor or date filter are NOT yet known, so this reads the recent
    // page and filters in code. Add the cursor once documented: at three texts
    // per person over sixty days this is cheap, but it does not stay cheap at
    // several rooftops.
    url: 'https://api.sendblue.co/api/v2/messages',
    sendHeaders: true,
    headerParameters: {
      parameters: [
        { name: 'sb-api-key-id', value: '={{ $vars.SENDBLUE_API_KEY_ID }}' },
        { name: 'sb-api-secret-key', value: '={{ $vars.SENDBLUE_API_SECRET }}' },
      ],
    },
  }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 }),

  codeNode('Classify Inbound', [-280, 0], SMS_INBOUND_CODE),

  // Suppression first and unconditionally. This runs for every classified row
  // and no-ops on the ones that are not opt-outs, so there is no branch that
  // can route a STOP past it.
  pgNode('Suppress And Record', [-40, 0], [
    '-- Idempotent on purpose: the sweep re-reads the same messages after a',
    '-- failed run, and re-suppressing an already-suppressed phone must be a',
    '-- no-op rather than an error. That is what makes polling safe.',
    'with inbound as (',
    '  select $1::text as kind, nullif($2::text, \'\') as phone, $3::text as body,',
    '         nullif($4::text, \'\') as handle, $5::text as status, $6::text as err',
    '),',
    '-- 1. An opt-out stops every campaign on that number, immediately.',
    'suppressed as (',
    '  insert into sms_suppression (phone_e164, reason, source)',
    "  select phone, 'stop', 'sendblue inbound: ' || left(body, 100)",
    '    from inbound',
    "   where kind = 'stop' and phone is not null",
    '  on conflict (phone_e164) do nothing',
    '  returning phone_e164',
    '),',
    '-- 2. And revoke the consent row, so the record says WHY they are suppressed',
    '--    rather than leaving a live consent beside a suppression.',
    'revoked as (',
    '  update sms_consent k',
    "     set revoked_at = now(), revoked_reason = 'replied STOP'",
    '   where k.phone_e164 = (select phone from inbound)',
    "     and (select kind from inbound) = 'stop'",
    '     and k.revoked_at is null',
    '  returning k.id',
    '),',
    '-- 3. A delivery status for something we sent.',
    'statused as (',
    '  update sms_send_log l',
    "     set status = coalesce((select status from inbound), l.status),",
    "         body = case when (select err from inbound) is not null",
    "                     then l.body || E'\\n[' || (select err from inbound) || ']'",
    '                     else l.body end',
    '   where l.provider_message_id = (select handle from inbound)',
    "     and (select kind from inbound) = 'status'",
    '  returning l.id',
    ')',
    'select',
    '  (select count(*) from suppressed) as suppressed,',
    '  (select count(*) from revoked)    as revoked,',
    '  (select count(*) from statused)   as statused;',
  ].join('\n'),
    '={{ $json.kind }}, {{ $json.phone_e164 }}, {{ $json.body }}, '
    + '{{ $json.message_handle }}, {{ $json.status }}, {{ $json.error_message }}'),
];

writeFileSync(join(ROOT, `${WF_DIR}/11-sms-inbound.json`),
  JSON.stringify(workflow('DriveOne SMS Inbound (shared)', smsInboundNodes, connect([
    ['Inbound Sweep', 'Fetch Messages'],
    ['Fetch Messages', 'Classify Inbound'],
    ['Classify Inbound', 'Suppress And Record'],
  ]), { settings: { timezone: DEALER.sending.timezone } }), null, 2));

console.log('built 11-sms-inbound.json');


/* =========================================== 6. BOUNCE WATCHER (RETIRED) == */

// There was a sixth workflow here. It logged into the sending mailbox over
// IMAP, read the delivery status notifications back out with a pile of regular
// expressions, and posted them to the exit endpoint. It existed for one reason:
// SMTP gives you no webhooks, so a bounce arrives as ordinary mail and there is
// nowhere else to learn about it.
//
// Sending moved to Resend, which reports bounces and complaints as signed
// events, so the guesswork is gone. 03-events.json now has a second webhook
// that takes them directly. Parsing English out of a mail server's apology was
// always the most fragile thing in this system and it is a relief to delete it.
//
// `git log -- n8n/workflows/06-bounce-watcher.json` has it, if SMTP ever
// returns.

