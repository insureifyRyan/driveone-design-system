/* DriveOne dealer enrollment for RoadVantage.
 * Everything runs in the browser. No field is ever sent to a server.
 * Fills: Dealership Pass-Through Agreement, ACH Authorization, IRS W-9 (Rev. March 2024).
 */
const CONFIG = {
  programName: 'DriveOne',
  partnerName: 'RoadVantage',
  partnerLegal: 'Vantage Administration Services, LP',
  partnerAddress: '8834 N. Capital of Texas Hwy., Suite 250, Austin, TX 78759',
  achReturnEmail: 'accounting@vtg-services.com',
  forms: { w9: 'forms/w9.pdf', ach: 'forms/ach.pdf', pt: 'forms/pass-through.pdf' },
  // Default rep when the link carries none. Leave blank to show the RoadVantage address instead.
  defaultRep: { name: '', email: '', phone: '' },
};

const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
const SENSITIVE = new Set(['ein', 'indSsn', 'routing', 'account', 'accountConfirm', 'consent']);
const DRAFT_KEY = 'rv-enroll-draft-v1';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const form = $('#wizard');
const steps = $$('.step');
const LAST = steps.length - 1;
let current = 0;

/* ---------- Rep from the link ---------- */
const params = new URLSearchParams(location.search);
const rep = {
  name: params.get('rep') || CONFIG.defaultRep.name,
  email: params.get('email') || CONFIG.defaultRep.email,
  phone: params.get('phone') || CONFIG.defaultRep.phone,
};
if (rep.name) { $('#repBadge').hidden = false; $('#repBadgeName').textContent = rep.name; }
if (params.get('dealer')) $('#dealerLegalName').value = params.get('dealer');
if (params.get('code')) $('#dealerCode').value = params.get('code');

/* ---------- Populate ---------- */
for (const id of ['dealerState', 'indState']) {
  const sel = $('#' + id);
  sel.innerHTML = '<option value="">—</option>' + STATES.map(s => `<option>${s}</option>`).join('');
}
$('#effectiveDate').value = todayISO();

/* ---------- Draft (non sensitive fields only) ---------- */
function saveDraft() {
  try {
    const data = {};
    for (const el of form.elements) {
      if (!el.name || SENSITIVE.has(el.name) || el.type === 'file') continue;
      if (el.type === 'radio') { if (el.checked) data[el.name] = el.value; }
      else if (el.type === 'checkbox') data[el.name] = el.checked;
      else data[el.name] = el.value;
    }
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(data));
  } catch {}
}
function loadDraft() {
  try {
    const data = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
    if (!data) return;
    for (const el of form.elements) {
      if (!el.name || !(el.name in data)) continue;
      if (el.type === 'radio') el.checked = el.value === data[el.name];
      else if (el.type === 'checkbox') el.checked = !!data[el.name];
      else if (el.type !== 'file') el.value = data[el.name];
    }
  } catch {}
}
loadDraft();
form.addEventListener('input', saveDraft);
form.addEventListener('change', saveDraft);

/* ---------- Conditional UI ---------- */
function payeeType() { return form.payeeType.value; }
function refreshConditional() {
  const ind = payeeType() === 'individual';
  $('#payeeDealership').hidden = ind;
  $('#payeeIndividual').hidden = !ind;
  $('#sigBeneficiaryWrap').hidden = !ind;
  $('#sigBeneficiaryName').textContent = ($('#indName').value || 'beneficiary').trim();
  $('#bankOwnerNote').textContent = ind
    ? 'This must be the individual beneficiary’s own account.'
    : 'This must be the dealership’s account.';

  const tc = $('#taxClass').value;
  $('#otherClassWrap').hidden = tc !== 'other';
  $('#ptEntityWrap').hidden = !(tc === 'trust' || tc === 'other');
  $('#tinTypeWrap').hidden = tc !== 'individual';
  const useSsn = tc === 'individual' && form.tinType.value === 'ssn';
  $('#einLabel').innerHTML = useSsn
    ? 'Social Security Number <span class="req">*</span>'
    : 'Employer Identification Number (EIN) <span class="req">*</span>';
  $('#ein').placeholder = useSsn ? '123-45-6789' : '12-3456789';

  // Default the account name to the payee.
  const acct = $('#acctName');
  const payee = ind ? $('#indName').value : $('#dealerLegalName').value;
  if (!acct.dataset.touched && payee) acct.value = payee;

  // Signing list
  const who = ind ? ($('#indName').value.trim() || 'the beneficiary') : 'you';
  $('#signingList').innerHTML = [
    `<li><a href="${CONFIG.forms.pt}" target="_blank" rel="noopener">Dealership Pass-Through Agreement</a> with Mandatory No-Chargeback. Dealership officer signs${ind ? `; ${who} signs as beneficiary` : ' as both dealership and beneficiary'}.</li>`,
    `<li><a href="${CONFIG.forms.ach}" target="_blank" rel="noopener">Authorization for Automated Deposits (ACH)</a>. Signed by ${ind ? who : 'you'}.</li>`,
    `<li><a href="${CONFIG.forms.w9}" target="_blank" rel="noopener">IRS Form W-9</a> for ${ind ? who : 'the dealership'}. Signed by ${ind ? who : 'you'}.</li>`,
  ].join('');
}
$('#acctName').addEventListener('input', e => { e.target.dataset.touched = '1'; });
form.addEventListener('change', refreshConditional);
form.addEventListener('input', e => { if (['indName', 'dealerLegalName'].includes(e.target.id)) refreshConditional(); });
refreshConditional();

/* ---------- Formatting helpers ---------- */
const digits = s => (s || '').replace(/\D/g, '');
function fmtEIN(s) { const d = digits(s).slice(0, 9); return d.length > 2 ? d.slice(0, 2) + '-' + d.slice(2) : d; }
function fmtSSN(s) { const d = digits(s).slice(0, 9); return d.length > 5 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : d.length > 3 ? `${d.slice(0, 3)}-${d.slice(3)}` : d; }
$('#ein').addEventListener('input', e => {
  const ssn = $('#taxClass').value === 'individual' && form.tinType.value === 'ssn';
  e.target.value = ssn ? fmtSSN(e.target.value) : fmtEIN(e.target.value);
});
$('#indSsn').addEventListener('input', e => { e.target.value = fmtSSN(e.target.value); });
for (const id of ['routing', 'account', 'accountConfirm', 'dealerZip', 'indZip']) {
  $('#' + id).addEventListener('input', e => { e.target.value = digits(e.target.value).slice(0, id === 'routing' ? 9 : id.includes('Zip') ? 5 : 17); });
}
function abaValid(r) {
  if (!/^\d{9}$/.test(r)) return false;
  const w = [3, 7, 1, 3, 7, 1, 3, 7, 1];
  return r.split('').reduce((s, c, i) => s + c * w[i], 0) % 10 === 0;
}
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function fmtDate(iso, short = false) {
  const [y, m, d] = iso.split('-');
  return short ? `${m}/${d}/${y.slice(2)}` : `${m}/${d}/${y}`;
}
function monthDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
}
const slug = s => (s || 'dealer').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40);

/* ---------- Validation ---------- */
function setError(el, msg) {
  const field = el.closest('.field');
  if (!field) return;
  let err = field.querySelector('.error');
  if (!err) { err = document.createElement('p'); err.className = 'error'; field.appendChild(err); }
  err.textContent = msg || '';
  field.classList.toggle('is-invalid', !!msg);
}
function clearErrors(step) { $$('.field.is-invalid', step).forEach(f => f.classList.remove('is-invalid')); }
const need = (id, msg = 'Required') => { const el = $('#' + id); const ok = el.value.trim() !== ''; setError(el, ok ? '' : msg); return ok; };
const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

function validateStep(n) {
  const step = steps[n];
  clearErrors(step);
  let ok = true;
  const ind = payeeType() === 'individual';
  if (n === 1) {
    for (const id of ['dealerLegalName', 'dealerStreet', 'dealerCity', 'dealerState']) ok = need(id) && ok;
    const zip = $('#dealerZip'); if (!/^\d{5}$/.test(zip.value)) { setError(zip, 'Five digits'); ok = false; }
    const em = $('#dealerEmail'); if (!emailOk(em.value)) { setError(em, 'Enter a valid email'); ok = false; }
  }
  if (n === 2) {
    if (ind) {
      for (const id of ['indName', 'indStreet', 'indCity', 'indState']) ok = need(id) && ok;
      const s = $('#indSsn'); if (digits(s.value).length !== 9) { setError(s, 'Nine digits'); ok = false; }
      const zip = $('#indZip'); if (!/^\d{5}$/.test(zip.value)) { setError(zip, 'Five digits'); ok = false; }
      const em = $('#indEmail'); if (!emailOk(em.value)) { setError(em, 'Enter a valid email'); ok = false; }
    } else {
      ok = need('taxClass', 'Choose one') && ok;
      if ($('#taxClass').value === 'other') ok = need('otherClass') && ok;
      const t = $('#ein'); if (digits(t.value).length !== 9) { setError(t, 'Nine digits'); ok = false; }
    }
  }
  if (n === 3) {
    for (const id of ['acctName', 'bankName']) ok = need(id) && ok;
    const r = $('#routing'); if (!abaValid(r.value)) { setError(r, 'That is not a valid nine-digit routing number'); ok = false; }
    const a = $('#account'); if (a.value.length < 4) { setError(a, 'Enter the full account number'); ok = false; }
    const c = $('#accountConfirm'); if (c.value !== a.value) { setError(c, 'Account numbers do not match'); ok = false; }
  }
  if (n === 4) {
    for (const id of ['officerName', 'officerTitle', 'effectiveDate']) ok = need(id) && ok;
    if (pads.officer.isEmpty()) { setError($('#padOfficer'), 'Please sign'); ok = false; } else setError($('#padOfficer'), '');
    if (ind) { if (pads.beneficiary.isEmpty()) { setError($('#padBeneficiary'), 'Please sign'); ok = false; } else setError($('#padBeneficiary'), ''); }
    const c = $('#consent'); setError(c, c.checked ? '' : 'Please agree to continue'); ok = c.checked && ok;
  }
  if (!ok) { const bad = $('.field.is-invalid', step); bad && bad.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  return ok;
}

/* ---------- Signature pad ---------- */
class Pad {
  constructor(root) {
    this.root = root; this.canvas = $('canvas', root); this.ctx = this.canvas.getContext('2d');
    this.strokes = []; this.cur = null;
    this.resize(); new ResizeObserver(() => this.resize()).observe(root);
    const pos = e => { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    this.canvas.addEventListener('pointerdown', e => { e.preventDefault(); this.canvas.setPointerCapture(e.pointerId); this.cur = [pos(e)]; this.strokes.push(this.cur); this.draw(); });
    this.canvas.addEventListener('pointermove', e => { if (!this.cur) return; e.preventDefault(); this.cur.push(pos(e)); this.draw(); });
    const up = () => { this.cur = null; this.root.classList.toggle('has-ink', !this.isEmpty()); };
    this.canvas.addEventListener('pointerup', up); this.canvas.addEventListener('pointercancel', up);
    $('.pad__clear', root).addEventListener('click', () => this.clear());
  }
  resize() {
    const r = this.root.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    if (!r.width) return;
    this.canvas.width = Math.round(r.width * dpr); this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0); this.w = r.width; this.h = r.height; this.draw();
  }
  draw() {
    const c = this.ctx; c.clearRect(0, 0, this.w, this.h);
    c.lineWidth = 2.4; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = '#0E1B2C';
    for (const s of this.strokes) {
      c.beginPath(); c.moveTo(s[0][0], s[0][1]);
      if (s.length === 1) c.lineTo(s[0][0] + 0.1, s[0][1]);
      for (let i = 1; i < s.length; i++) { const p = s[i - 1], q = s[i]; c.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2); }
      c.stroke();
    }
  }
  clear() { this.strokes = []; this.draw(); this.root.classList.remove('has-ink'); }
  isEmpty() { return this.strokes.reduce((n, s) => n + s.length, 0) < 4; }
  /** PNG cropped to the ink, transparent background, 3x resolution. */
  toPNG() {
    const pts = this.strokes.flat(); const pad = 6;
    const x0 = Math.max(0, Math.min(...pts.map(p => p[0])) - pad), y0 = Math.max(0, Math.min(...pts.map(p => p[1])) - pad);
    const x1 = Math.min(this.w, Math.max(...pts.map(p => p[0])) + pad), y1 = Math.min(this.h, Math.max(...pts.map(p => p[1])) + pad);
    const k = 3, out = document.createElement('canvas'); out.width = Math.ceil((x1 - x0) * k); out.height = Math.ceil((y1 - y0) * k);
    const c = out.getContext('2d'); c.scale(k, k); c.translate(-x0, -y0);
    c.lineWidth = 2.4; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = '#0E1B2C';
    for (const s of this.strokes) {
      c.beginPath(); c.moveTo(s[0][0], s[0][1]);
      if (s.length === 1) c.lineTo(s[0][0] + 0.1, s[0][1]);
      for (let i = 1; i < s.length; i++) { const p = s[i - 1], q = s[i]; c.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2); }
      c.stroke();
    }
    return out.toDataURL('image/png');
  }
}
const pads = { officer: new Pad($('#padOfficer')), beneficiary: new Pad($('#padBeneficiary')) };

/* ---------- Voided check ---------- */
let checkAsset = null; // { kind:'jpeg'|'pdf', bytes:ArrayBuffer, name }
$('#voidedCheck').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    if (f.type === 'application/pdf') {
      checkAsset = { kind: 'pdf', bytes: await f.arrayBuffer(), name: f.name };
      $('#checkPreviewImg').removeAttribute('src'); $('#checkPreviewImg').hidden = true;
    } else {
      const jpeg = await imageToJpeg(f, 1600);
      checkAsset = { kind: 'jpeg', bytes: jpeg, name: f.name };
      $('#checkPreviewImg').src = URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' })); $('#checkPreviewImg').hidden = false;
    }
    $('#checkFileName').textContent = f.name; $('#checkPreview').hidden = false; $('#uploadCta').textContent = 'Replace voided check';
  } catch (err) {
    checkAsset = null; alert('Could not read that file. Try a photo (JPG or PNG) or a PDF.'); console.error(err);
  }
});
$('#checkRemove').addEventListener('click', () => { checkAsset = null; $('#voidedCheck').value = ''; $('#checkPreview').hidden = true; $('#uploadCta').textContent = 'Add voided check'; });
async function imageToJpeg(file, max) {
  const bmp = await createImageBitmap(file).catch(() => null);
  const img = bmp || await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const w = img.width, h = img.height, s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.86));
  return blob.arrayBuffer();
}

/* ---------- Navigation ---------- */
const stepper = $('#stepper'), backBtn = $('#backBtn'), nextBtn = $('#nextBtn');
function show(n) {
  current = n;
  steps.forEach((s, i) => { s.hidden = i !== n; });
  $$('li', stepper).forEach(li => { const k = +li.dataset.step; li.classList.toggle('is-active', k === n); li.classList.toggle('is-done', k < n); });
  backBtn.hidden = n === 0;
  nextBtn.textContent = n === 0 ? 'Get started' : n === 4 ? 'Review' : 'Continue';
  $('#navbar').hidden = n === LAST;
  if (n === 4) { pads.officer.resize(); pads.beneficiary.resize(); }
  if (n === LAST) renderReview();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
nextBtn.addEventListener('click', () => { if (current === 0 || validateStep(current)) show(current + 1); });
backBtn.addEventListener('click', () => show(Math.max(0, current - 1)));
form.addEventListener('submit', e => e.preventDefault());
form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); nextBtn.click(); } });
show(0);

/* ---------- Collect ---------- */
function collect() {
  const v = id => $('#' + id).value.trim();
  const ind = payeeType() === 'individual';
  const tc = v('taxClass');
  const ptEntity = ind ? 'individual'
    : ['ccorp', 'scorp', 'llc-c', 'llc-s'].includes(tc) ? 'corporation'
    : ['partnership', 'llc-p'].includes(tc) ? 'partnership'
    : tc === 'individual' ? 'individual' : v('ptEntity');
  const dealer = {
    legalName: v('dealerLegalName'), dba: v('dealerDba'), street: v('dealerStreet'), city: v('dealerCity'), state: v('dealerState'), zip: v('dealerZip'),
    email: v('dealerEmail'), phone: v('dealerPhone'), code: v('dealerCode'),
  };
  dealer.cityStateZip = `${dealer.city}, ${dealer.state} ${dealer.zip}`;
  dealer.address = `${dealer.street}, ${dealer.cityStateZip}`;
  const individual = ind ? {
    name: v('indName'), ssn: digits(v('indSsn')), street: v('indStreet'), city: v('indCity'), state: v('indState'), zip: v('indZip'), email: v('indEmail'),
  } : null;
  if (individual) { individual.cityStateZip = `${individual.city}, ${individual.state} ${individual.zip}`; individual.address = `${individual.street}, ${individual.cityStateZip}`; }
  const tinIsSsn = !ind && tc === 'individual' && form.tinType.value === 'ssn';
  const payee = ind
    ? { name: individual.name, tin: individual.ssn, tinIsSsn: true, address: individual.address, street: individual.street, cityStateZip: individual.cityStateZip, email: individual.email, dba: '' }
    : { name: dealer.legalName, tin: digits(v('ein')), tinIsSsn, address: dealer.address, street: dealer.street, cityStateZip: dealer.cityStateZip, email: dealer.email, dba: dealer.dba };
  return {
    ind, dealer, individual, payee, taxClass: ind ? 'individual' : tc, otherClass: v('otherClass'), ptEntity,
    bank: { type: form.acctType.value, name: v('acctName'), bankName: v('bankName'), routing: v('routing'), account: v('account'), note: v('depositNote') },
    officer: { name: v('officerName'), title: v('officerTitle') },
    effectiveDate: v('effectiveDate') || todayISO(),
    signedAt: new Date(),
  };
}

/* ---------- Review ---------- */
function renderReview() {
  const d = collect();
  const mask = s => s ? '•••••' + s.slice(-4) : '';
  const tinFmt = d.payee.tinIsSsn ? fmtSSN(d.payee.tin) : fmtEIN(d.payee.tin);
  const section = (title, step, rows) => `<div class="review"><div class="review__head"><h2>${title}</h2><button type="button" class="link" data-goto="${step}">Edit</button></div><dl>${rows.filter(r => r[1]).map(([k, val]) => `<dt>${k}</dt><dd>${esc(val)}</dd>`).join('')}</dl></div>`;
  const classLabel = $('#taxClass').selectedOptions[0]?.textContent || '';
  $('#reviewBody').innerHTML = [
    section('Dealership', 1, [['Legal name', d.dealer.legalName], ['DBA', d.dealer.dba], ['Address', d.dealer.address], ['Email', d.dealer.email], ['Phone', d.dealer.phone], ['Dealership code', d.dealer.code]]),
    d.ind
      ? section('Beneficiary (individual)', 2, [['Name', d.individual.name], ['SSN', mask(d.individual.ssn)], ['Home address', d.individual.address], ['Email', d.individual.email]])
      : section('Tax information', 2, [['Payee', 'The dealership'], ['Classification', classLabel + (d.taxClass === 'other' ? ` (${d.otherClass})` : '')], [d.payee.tinIsSsn ? 'SSN' : 'EIN', mask(d.payee.tin) + (d.payee.tin ? '' : '')], ['Pass-through entity type', cap(d.ptEntity)]]),
    section('Deposit account', 3, [['Type', cap(d.bank.type)], ['Name on account', d.bank.name], ['Bank', d.bank.bankName], ['Routing', d.bank.routing], ['Account', mask(d.bank.account)], ['Voided check', checkAsset ? checkAsset.name : 'Not attached'], ['Details', d.bank.note]]),
    section('Signer', 4, [['Officer', `${d.officer.name}, ${d.officer.title}`], ['Effective date', fmtDate(d.effectiveDate)], ['Signatures', d.ind ? 'Officer and beneficiary' : 'Officer (applied to all documents)']]),
  ].join('');
  void tinFmt;
  $$('[data-goto]').forEach(b => b.addEventListener('click', () => show(+b.dataset.goto)));
  $('#reviewPane').hidden = false; $('#donePane').hidden = true;
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';

/* ---------- PDF building ---------- */
const { PDFDocument, PDFName, PDFRef, StandardFonts, rgb } = window.PDFLib;
const cache = {};
async function blank(key) {
  if (!cache[key]) cache[key] = fetch(CONFIG.forms[key]).then(r => { if (!r.ok) throw new Error('Could not load ' + key); return r.arrayBuffer(); });
  return cache[key];
}
async function sigImage(doc, dataUrl) { return doc.embedPng(dataUrl); }
function drawFit(page, img, box) {
  const s = Math.min(box.w / img.width, box.h / img.height);
  const w = img.width * s, h = img.height * s;
  page.drawImage(img, { x: box.x, y: box.y + (box.h - h) / 2, width: w, height: h });
}
function stamp(page, font, text) {
  page.drawText(text, { x: 36, y: 6, size: 6, font, color: rgb(0.45, 0.5, 0.56) });
}
/** pdf-lib's flatten() removes widget objects but can leave dangling refs in /Annots. */
function cleanAnnots(doc) {
  for (const page of doc.getPages()) {
    const annots = page.node.Annots(); if (!annots) continue;
    const keep = annots.asArray().filter(r => !(r instanceof PDFRef) || doc.context.lookup(r));
    page.node.set(PDFName.of('Annots'), doc.context.obj(keep));
  }
}
function finish(doc) { doc.getForm().flatten(); cleanAnnots(doc); }
function auditLine(d) {
  const t = d.signedAt.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return `Completed and electronically signed ${t} via ${CONFIG.programName} dealer enrollment.`;
}

async function buildW9(d, sigPng) {
  const doc = await PDFDocument.load(await blank('w9'));
  const f = doc.getForm();
  f.acroForm.dict.delete(PDFName.of('XFA')); // show AcroForm values in Acrobat, not the empty XFA layer
  const T = n => f.getTextField(`topmostSubform[0].Page1[0].${n}`);
  T('f1_01[0]').setText(d.payee.name);
  T('f1_02[0]').setText(d.payee.dba || '');
  const boxIdx = { individual: 0, ccorp: 1, scorp: 2, partnership: 3, trust: 4, 'llc-c': 5, 'llc-s': 5, 'llc-p': 5, other: 6 }[d.taxClass];
  if (boxIdx !== undefined) f.getCheckBox(`topmostSubform[0].Page1[0].Boxes3a-b_ReadOrder[0].c1_1[${boxIdx}]`).check();
  if (d.taxClass.startsWith('llc-')) T('Boxes3a-b_ReadOrder[0].f1_03[0]').setText({ 'llc-c': 'C', 'llc-s': 'S', 'llc-p': 'P' }[d.taxClass]);
  if (d.taxClass === 'other') T('Boxes3a-b_ReadOrder[0].f1_04[0]').setText(d.otherClass);
  T('Address_ReadOrder[0].f1_07[0]').setText(d.payee.street);
  T('Address_ReadOrder[0].f1_08[0]').setText(d.payee.cityStateZip);
  const req = T('f1_09[0]'); req.setFontSize(7); req.setText(`${CONFIG.partnerLegal} (${CONFIG.partnerName})\n${CONFIG.partnerAddress.replace(', Suite', '\nSuite')}`);
  const tin = d.payee.tin;
  if (d.payee.tinIsSsn) { T('f1_11[0]').setText(tin.slice(0, 3)); T('f1_12[0]').setText(tin.slice(3, 5)); T('f1_13[0]').setText(tin.slice(5)); }
  else { T('f1_14[0]').setText(tin.slice(0, 2)); T('f1_15[0]').setText(tin.slice(2)); }
  const page = doc.getPages()[0];
  const font = await doc.embedFont(StandardFonts.Helvetica);
  drawFit(page, await sigImage(doc, sigPng), { x: 172, y: 193, w: 205, h: 26 });
  page.drawText(fmtDate(d.effectiveDate), { x: 405, y: 199, size: 9, font });
  stamp(page, font, auditLine(d));
  finish(doc);
  return doc;
}

async function buildACH(d, sigPng) {
  const doc = await PDFDocument.load(await blank('ach'));
  const f = doc.getForm();
  f.getRadioGroup('1Group3').select('Choice1');
  f.getRadioGroup('1Group4').select(d.bank.type === 'savings' ? 'Choice2' : 'Choice1');
  f.getTextField('1Name on Account').setText(d.bank.name);
  f.getTextField('1BankCredit Union Name').setText(d.bank.bankName);
  f.getTextField('1TransitABA').setText(d.bank.routing);
  f.getTextField('1Account').setText(d.bank.account);
  f.getTextField('1Deposit TypeDetails').setText(d.bank.note || `${cap(d.bank.type)} · ${CONFIG.partnerName} pass-through payments`);
  const extra = [d.dealer.code ? `Dealership code ${d.dealer.code}` : '', d.ind ? `Beneficiary: ${d.individual.name} (individual)` : `Payee: ${d.dealer.legalName}`, checkAsset ? 'Voided check attached (next page).' : ''].filter(Boolean).join('   ');
  f.getTextField('1PLEASE USE THIS AREA TO LIST ACCOUNT NUMBERS AND ADDITIONAL DETAILSRow1').setText(extra);
  f.getTextField('1Authorized NameTitle').setText(d.ind ? `${d.individual.name}, Beneficiary` : `${d.officer.name}, ${d.officer.title}`);
  f.getTextField('1Company Name').setText(d.dealer.legalName);
  f.getTextField('1Date').setText(fmtDate(d.effectiveDate));
  f.getTextField('1Email Address').setText(d.payee.email);
  const page = doc.getPages()[0];
  const font = await doc.embedFont(StandardFonts.Helvetica);
  drawFit(page, await sigImage(doc, sigPng), { x: 100, y: 256, w: 200, h: 21 });
  stamp(page, font, auditLine(d));
  finish(doc);
  if (checkAsset) await appendCheck(doc, d, font);
  return doc;
}
async function appendCheck(doc, d, font) {
  if (checkAsset.kind === 'pdf') {
    const src = await PDFDocument.load(checkAsset.bytes);
    const pages = await doc.copyPages(src, src.getPageIndices());
    pages.forEach(p => doc.addPage(p));
    return;
  }
  const page = doc.addPage([612, 792]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText('Voided check', { x: 36, y: 740, size: 16, font: bold });
  page.drawText(`${d.bank.name} · ${d.bank.bankName} · attached to the ACH authorization for ${d.dealer.legalName}`, { x: 36, y: 720, size: 10, font });
  const img = await doc.embedJpg(checkAsset.bytes);
  const box = { x: 36, y: 120, w: 540, h: 580 };
  const s = Math.min(box.w / img.width, box.h / img.height);
  const w = img.width * s, h = img.height * s;
  page.drawImage(img, { x: box.x + (box.w - w) / 2, y: box.y + box.h - h, width: w, height: h });
}

async function buildPT(d, sigOfficerPng, sigBeneficiaryPng) {
  const doc = await PDFDocument.load(await blank('pt'));
  const f = doc.getForm();
  const T = (n, v, size) => { const t = f.getTextField(n); if (size) t.setFontSize(size); t.setText(v); };
  T('Dealership Code', d.dealer.code || '');
  T('THIS AGREEMENT made effective as of', monthDay(d.effectiveDate), 9);
  T('20', d.effectiveDate.slice(2, 4), 9);
  T('offices at 8834 N Capital of Texas Highway Suite 250 Austin TX 78759 hereinafter ADMINISTRATOR and', d.dealer.legalName, 7);
  T('with principal offices at', d.dealer.address, 7);
  T('DATE_2', fmtDate(d.effectiveDate, true), 8);
  T('Printed NameTitle of Dealership Corporate Officer', `${d.officer.name}, ${d.officer.title}`, 9);
  T('Printed Name', d.payee.name, 9);
  T('Social Security Number or Tax Identification Number', d.payee.tinIsSsn ? fmtSSN(d.payee.tin) : fmtEIN(d.payee.tin), 9);
  T('Address for Passthrough amount Payment', d.payee.address, 9);
  f.getCheckBox({ corporation: 'Corporation', partnership: 'Partnership', individual: 'IndividualSole Proprietorship' }[d.ptEntity]).check();
  const page = doc.getPages()[0];
  const font = await doc.embedFont(StandardFonts.Helvetica);
  drawFit(page, await sigImage(doc, sigOfficerPng), { x: 280, y: 316, w: 172, h: 26 });
  drawFit(page, await sigImage(doc, sigBeneficiaryPng), { x: 216, y: 107, w: 360, h: 21 });
  stamp(page, font, auditLine(d));
  finish(doc);
  return doc;
}

async function buildPacket(docs) {
  const out = await PDFDocument.create();
  for (const src of docs) {
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(p => out.addPage(p));
  }
  return out;
}

/* ---------- Generate & send ---------- */
let outputs = [];
$('#generateBtn').addEventListener('click', async () => {
  for (const n of [1, 2, 3, 4]) if (!validateStep(n)) { show(n); return; }
  const d = collect();
  const overlay = $('#overlay'); overlay.hidden = false;
  try {
    const officerSig = pads.officer.toPNG();
    const payeeSig = d.ind ? pads.beneficiary.toPNG() : officerSig;
    const [pt, ach, w9] = await Promise.all([buildPT(d, officerSig, payeeSig), buildACH(d, payeeSig), buildW9(d, payeeSig)]);
    const packet = await buildPacket([pt, ach, w9]);
    const base = slug(d.dealer.legalName);
    const meta = (doc, title) => { doc.setTitle(title); doc.setProducer(`${CONFIG.programName} dealer enrollment`); doc.setCreationDate(d.signedAt); doc.setModificationDate(d.signedAt); };
    const items = [
      [pt, `${base}-Pass-Through-Agreement.pdf`, 'Dealership Pass-Through Agreement', 'PT'],
      [ach, `${base}-ACH-Authorization.pdf`, 'ACH Deposit Authorization', 'ACH'],
      [w9, `${base}-W-9.pdf`, 'IRS Form W-9', 'W-9'],
      [packet, `${base}-RoadVantage-Enrollment-Packet.pdf`, 'All documents in one PDF', 'ALL'],
    ];
    outputs = [];
    for (const [doc, name, title, tag] of items) {
      meta(doc, `${title} – ${d.dealer.legalName}`);
      const bytes = await doc.save();
      const file = new File([bytes], name, { type: 'application/pdf' });
      outputs.push({ file, name, title, tag, pages: doc.getPageCount(), url: URL.createObjectURL(file) });
    }
    renderDone(d);
  } catch (err) {
    console.error(err);
    alert('Something went wrong building the PDFs. Please try again.\n\n' + (err && err.message ? err.message : err));
  } finally { overlay.hidden = true; }
});

function renderDone(d) {
  $('#reviewPane').hidden = true; $('#donePane').hidden = false; window.scrollTo({ top: 0 });
  $('#fileList').innerHTML = outputs.filter(o => o.tag !== 'ALL').map(o => `
    <li class="file"><div class="file__icon">${o.tag}</div>
      <div class="file__body"><div class="file__name">${esc(o.title)}</div><div class="file__meta">${o.pages} page${o.pages > 1 ? 's' : ''} · ${(o.file.size / 1024).toFixed(0)} KB</div></div>
      <div class="file__actions"><a href="${o.url}" target="_blank" rel="noopener">View</a><a href="${o.url}" download="${esc(o.name)}">Save</a></div></li>`).join('');
  const packet = outputs.find(o => o.tag === 'ALL');
  const pd = $('#packetDownload'); pd.href = packet.url; pd.download = packet.name;

  const three = outputs.filter(o => o.tag !== 'ALL').map(o => o.file);
  const canShare = !!(navigator.canShare && navigator.canShare({ files: three }));
  const subject = `${CONFIG.partnerName} enrollment documents – ${d.dealer.legalName}`;
  const text = `Signed ${CONFIG.partnerName} enrollment documents for ${d.dealer.legalName}: Pass-Through Agreement, ACH authorization and W-9.`;
  const shareAll = $('#shareAllBtn'), sharePacket = $('#sharePacketBtn');
  shareAll.hidden = sharePacket.hidden = !canShare;
  if (canShare) {
    shareAll.onclick = () => navigator.share({ files: three, title: subject, text }).catch(() => {});
    sharePacket.onclick = () => navigator.share({ files: [packet.file], title: subject, text }).catch(() => {});
  }
  const em = $('#emailRepBtn');
  if (rep.email) {
    em.hidden = false; $('#emailRepName').textContent = rep.name || 'your rep';
    const body = `${text}\n\nAttached: ${outputs.filter(o => o.tag !== 'ALL').map(o => o.name).join(', ')}\n\n(Attach the files you downloaded before sending.)`;
    em.href = `mailto:${encodeURIComponent(rep.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    $('#sendToRep').hidden = false; $('#sendToAdmin').hidden = true;
    $('#sendToRepName').textContent = rep.name || 'your rep'; const a = $('#sendToRepEmail'); a.textContent = rep.email + (rep.phone ? ` (${rep.phone})` : ''); a.href = 'mailto:' + rep.email;
  } else { em.hidden = true; $('#sendToRep').hidden = true; $('#sendToAdmin').hidden = false; }
}
$('#startOverBtn').addEventListener('click', () => {
  if (!confirm('Clear everything and start over?')) return;
  try { sessionStorage.removeItem(DRAFT_KEY); } catch {}
  outputs.forEach(o => URL.revokeObjectURL(o.url)); outputs = [];
  location.href = location.pathname + location.search;
});
