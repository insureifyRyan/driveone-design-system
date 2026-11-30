# RoadVantage dealer enrollment

One link, one form, three signed PDFs. Replaces sending the dealer the W-9, the ACH
authorization and the Dealership Pass-Through Agreement as separate attachments.

```
onboard/roadvantage/
  index.html      the dealer-facing flow (officer and beneficiary modes)
  link.html       rep tool: builds a personalised link to text or email, with Schedule A
  app.js          form logic, signature pads, hand-off and resume links, PDF filling (pdf-lib)
  app.css         Premier X palette, mobile first
  brand/          premier-x.svg wordmark. Drop the real premier-x.png here and it is used instead.
  forms/          the blank source PDFs, served as-is so dealers can read them first
  vendor/         pdf-lib 1.17.1, vendored so the page has no CDN dependency
```

Branded **Premier X**, header reads "Premier X · Road Vantage Enrollment". The SVG in `brand/` is a drawn approximation of the logo; add the
official PNG as `brand/premier-x.png` and both pages pick it up with no other change.

`npm run publish:static` copies `onboard/` into `public/onboard/`, so on Vercel the flow is
served at `/onboard/roadvantage/` and the rep tool at `/onboard/roadvantage/link.html`.

## How it works for the dealer

Nothing is mandatory. Every field can be skipped and the form never blocks; a skipped answer
is simply left blank on the PDF for the rep or RoadVantage to complete. The review step marks
skipped answers *left blank*. The only nudge is a note when the two account-number entries
differ, and it does not block either.

1. **Dealership.** Legal name, DBA, address, email, phone, optional RoadVantage dealership code.
2. **Payee.** Who receives pass-through payments.
   *The dealership* (default): tax classification and EIN.
   *An individual* (an F&I manager paid an incentive): name and email, then either
   *Here with me* (they add SSN and home address now and sign on the same device) or
   *Somewhere else* (the officer signs the dealership portion only, then sends them a
   signing link; see Hand-off below). The W-9 and the deposit account are that person's.
3. **Bank.** Checking or savings, name on account, bank, routing, account number entered
   twice. RoadVantage's request for a voided check is handled outside this flow.
4. **Sign.** Officer name and title, effective date, a list of what is being signed with links
   to the blank forms and the Schedule A table if the rep set one, a signature pad with
   *Draw* (finger or mouse) and *Type* (name rendered in a handwriting face) tabs, and an
   e-sign consent checkbox. In individual mode there is a second pad for the beneficiary.
5. **Review and send.** A summary with Edit links, then *Build my documents*. The result
   screen lists the three PDFs with View and Save, a combined packet PDF, and on phones a
   *Send all documents* button that opens the native share sheet with the three PDFs
   attached. The dealer picks Mail, Messages or any other app and chooses the recipient.
   If the link carried a rep, an *Email your rep* button and the rep's address are shown.

Everything runs in the browser. No field, signature or file is sent to a server. Non
sensitive fields are kept in `sessionStorage` so a reload does not lose the form; the EIN,
SSN, routing and account numbers, signatures and uploads are never stored.

## Save for later

*Save for later* in the header (steps 1 to 4) produces a link ending in `#r=…` that holds
the answers so far, the current step, the rep and Schedule A, compressed into the URL
fragment. Fragments are never sent to the server. For security the link leaves out the EIN,
SSN, routing and account numbers and signatures; the resumed page says so
and shows them blank on resume. Works in both officer and beneficiary modes.

## Hand-off to a remote beneficiary

When the payee is an individual who is not present, the officer picks *Somewhere else*. The
bank step is skipped, the officer signs the dealership line only, and the review step ends
with *Create link for <name>*. That link (`#h=…`) carries the dealership details, officer
name and title, effective date, rep, Schedule A, the beneficiary's name and email, and the
officer's signature (stroke points or typed name, re-rendered on the other device), again
compressed into the fragment. Typical length is under 1 KB, fine for email, AirDrop and
iMessage.

Opening it puts the page in beneficiary mode: welcome names the officer and dealership,
then Your details (SSN, home address), Bank, Sign (beneficiary pad only), Review and Send.
All three documents are built there with both signatures in the right places, and the audit
line on each page records who signed which portion and when. The send screen also reminds
the beneficiary to copy the officer.

Nothing is stored on a server, so if the link is lost the officer runs their part again.

## Where each answer lands

| Answer | Pass-Through Agreement | ACH Authorization | W-9 |
| --- | --- | --- | --- |
| Dealership legal name | DEALERSHIP party; beneficiary Printed Name (dealership mode) | Company Name; Name on Account (default) | Line 1 (dealership mode) |
| DBA | | | Line 2 |
| Dealership address | principal offices; payment address (dealership mode) | | Lines 5–6 (dealership mode) |
| Dealership code | Dealership Code # | additional details | |
| Tax classification | Choose One: Corporation / Partnership / Individual (derived) | | Box 3a, LLC letter, Other text |
| EIN or SSN | beneficiary TIN | | Part I |
| Individual name, SSN, address | beneficiary section | Authorized Name, Name on Account, email | Lines 1, 5, 6, Part I SSN |
| Bank details | | account type, name, bank, routing, account, details | |
| Officer name and title | Printed Name/Title | Authorized Name/Title | |
| Effective date | made effective as of, DATE | Date | Date |
| Officer signature | DEALERSHIP signature; beneficiary signature (dealership mode) | Signature | Sign Here |
| Beneficiary signature (individual mode) | beneficiary signature | Signature | Sign Here |
| Requester | | | Vantage Administration Services, LP (optional field) |

The tax classification maps to the agreement's *Choose One* box automatically. C corp, S corp
and LLCs taxed as C or S become *Corporation*; partnerships and LLCs taxed as partnerships
become *Partnership*; sole proprietors and single member LLCs become *Individual*. Trusts
and *Other* ask the dealer which box to tick.

Each signed page carries a small grey line at the bottom: completed and electronically
signed, date, time and time zone. Fields are flattened, so the output is not editable.

The W-9 is the IRS March 2024 revision. It is an XFA hybrid form; the XFA layer is dropped
on fill so Acrobat shows the filled AcroForm values rather than a blank XFA rendering.

## Rep link

Open `/onboard/roadvantage/link.html`, enter your name and email (remembered on the device),
optionally the dealership name and code, then Copy, Share, Email or Text. The link looks like

```
https://<host>/onboard/roadvantage/?rep=Ryan&email=ryan%40example.com&dealer=Bob%20Johnson%20Auto%20Group&code=D-4471
```

`rep`, `email`, `phone`, `dealer` and `code` are all optional. Without `email`, the result
screen tells the dealer to send the documents to RoadVantage accounting directly.

**Schedule A.** The rep tool has four rows (product, pass-through, no-chargeback fee,
adjusted dealer price). Filled rows travel in the link as `sa=` (base64url JSON), appear on
the Sign step and in Review as "set by your rep", and print into the Schedule A table on
page 2 of the agreement. Dealers cannot edit them. Leave the rows blank and page 2 stays
blank for RoadVantage.

## Hosting

The flow is static and already wired into `npm run vercel-build`. Two things gate a dealer
actually opening it:

1. It ships on the production deployment, so the branch has to be merged to `main`.
2. The project has Vercel Authentication on with `all_except_custom_domains`. Any
   `*.vercel.app` URL redirects dealers to a Vercel login. Attach a custom domain, for example
   `onboard.driveonedealers.com` (the domain is already on the Kovara team, so adding it under
   Project Settings, Domains creates the DNS record), and send dealers that URL. This is the
   same approach `docs/N8N-SETUP.md` chose for the email templates.

## Changing things

- Program name, logo, partner name, legal name, address, ACH return email and form paths:
  `CONFIG` at the top of `app.js`. Colors: the `:root` block at the top of `app.css`.
- Signature positions and font sizes: `buildW9`, `buildACH`, `buildPT` in `app.js`. Field
  names come from the PDFs' own AcroForm definitions.
- Replacing a blank form: drop the new PDF in `forms/` and check the field names still match
  (`python3 -c "from pypdf import PdfReader; print(PdfReader('forms/x.pdf').get_fields().keys())"`).

## Not done, by design

- Nothing is emailed automatically. That would need a server and a mail provider holding the
  dealer's SSN and bank details in transit. If wanted later, a Vercel function plus Resend can
  post the finished PDFs to the rep; the page already has the bytes in memory.
- No CRM or logging. Completion is known when the rep receives the email.
- The hand-off is one direction, officer first. The beneficiary cannot start before the
  officer has signed, because the officer's signature travels inside the link.
