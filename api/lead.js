/* Receives the map's lead form and delivers it from the server, so ad blockers can't stop it.
   Routes (all tried at once; the lead counts if any one accepts it):
   1. HubSpot form (same form as southernhl.com)
   2. FormSubmit email to LEAD_EMAIL
   3. Resend email to RESEND_TO (or LEAD_EMAIL) – only when RESEND_API_KEY is set in Vercel
      While LEAD_FROM is onboarding@resend.dev, Resend only delivers to the Resend account's own email,
      so RESEND_TO must be that address until builderratespecial.com is verified in Resend. */
const LEAD_EMAIL = 'bc@southernhl.co';
/* Other sites allowed to send leads here. They use the Resend route only, with their own sender name and CCs
   (set here on the server, never taken from the browser). */
const PARTNERS = {
  'https://wcr-listings.vercel.app': { name: 'WorldCorp Listings Map', cc: ['Krystal@wwaflorida.com'], page: 'https://wcr-listings.vercel.app/' }
};
const SITE = 'https://builderratespecial.com';
const HUBSPOT = 'https://api.hsforms.com/submissions/v3/integration/submit/242109586/f7c9da26-9530-4f31-92b1-4db11e576281';
const TIMEOUT = 7000;
const DETAILS = ['Property', 'List price', 'Status', 'Beds / Baths', 'Property map link', 'Google Maps', 'Homes viewed', 'Buying timeline', 'Pre-approved', 'Message', 'Source', 'Submitted'];

const clean = (v, max = 300) => String(v == null ? '' : v).trim().slice(0, max);
const oneLine = (v, max) => clean(v, max).replace(/[\r\n]+/g, ' ');
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function post(url, body, headers) {
  const r = await fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT),
    headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json' }, headers),
    body: JSON.stringify(body)
  });
  const text = await r.text();
  let json = {};
  try { json = JSON.parse(text); } catch (_) {}
  return { ok: r.ok, status: r.status, json };
}

async function toHubSpot(lead, ctx) {
  const fields = [['firstname', lead.first], ['lastname', lead.last], ['email', lead.email], ['phone', lead.phone]]
    .map(([name, value]) => ({ name, value }));
  const context = { pageUri: ctx.pageUri, pageName: 'Builder Rate Special map – ' + (lead.details.Property || 'General inquiry') };
  const extra = {};
  if (ctx.hutk) extra.hutk = ctx.hutk;
  if (ctx.ip) extra.ipAddress = ctx.ip;
  // the home they want goes in HubSpot's message field so it shows on the contact
  const d = lead.details;
  const note = ['Home: ' + (d.Property || 'General inquiry'), d['List price'] && 'Price: ' + d['List price'], d['Homes viewed'] && 'Viewed: ' + d['Homes viewed'],
    d['Buying timeline'] && 'Timeline: ' + d['Buying timeline'], d['Pre-approved'] && 'Pre-approved: ' + d['Pre-approved'],
    d.Message && d.Message !== '(none)' && 'Message: ' + d.Message, d['Property map link'] && 'Map: ' + d['Property map link']].filter(Boolean).join('\n');
  let r = await post(HUBSPOT, { fields: fields.concat([{ name: 'message', value: note }]), context: Object.assign({}, context, extra) });
  // a form that refuses the message field, a stale tracking cookie or an odd IP must never cost us the lead
  if (r.status === 400) { console.warn('HubSpot 400 with message/context; retrying with name, email and phone only'); r = await post(HUBSPOT, { fields, context }); }
  if (!r.ok) {
    // say which form field HubSpot rejected; strip anything that could be the buyer's own info
    const why = (r.json.errors || []).map(e => String(e.errorType || '') + ' ' + ((String(e.message || '').match(/fields?\.[\w./-]+|'[\w./-]+'/) || [''])[0])).join('; ');
    throw new Error('HubSpot ' + r.status + ' ' + why);
  }
}

async function toFormSubmit(lead) {
  const r = await post('https://formsubmit.co/ajax/' + LEAD_EMAIL,
    Object.assign({ _subject: lead.subject, _template: 'table', _captcha: 'false', _replyto: lead.email, Name: lead.first + ' ' + lead.last, Email: lead.email, Phone: lead.phone }, lead.details),
    { Origin: SITE, Referer: SITE + '/' });
  if (!r.ok || String(r.json.success) !== 'true') throw new Error('FormSubmit ' + r.status);
}

async function toResend(lead, site) {
  const from = process.env.LEAD_FROM || 'Builder Rate Special <leads@builderratespecial.com>';
  const rows = Object.entries(Object.assign({ Name: lead.first + ' ' + lead.last, Email: lead.email, Phone: lead.phone }, lead.details)).filter(([, v]) => v);
  const r = await post('https://api.resend.com/emails', {
    from: site ? site.name + ' <' + ((from.match(/<([^>]+)>/) || [])[1] || from) + '>' : from,
    to: [process.env.RESEND_TO || LEAD_EMAIL], reply_to: lead.email, subject: lead.subject,
    ...(site && site.cc.length ? { cc: site.cc } : {}),
    text: rows.map(([k, v]) => k + ': ' + v).join('\n'),
    html: '<table cellpadding="8" style="border-collapse:collapse;font:15px Arial,sans-serif">' + rows.map(([k, v]) => `<tr><td style="border:1px solid #ddd"><b>${esc(k)}</b></td><td style="border:1px solid #ddd">${esc(v)}</td></tr>`).join('') + '</table>'
  }, { Authorization: 'Bearer ' + process.env.RESEND_API_KEY });
  if (!r.ok) throw new Error('Resend ' + r.status);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const site = PARTNERS[req.headers.origin] || null;
  if (site) {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') return res.status(204).end();
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'POST only' }); }
  let b;
  try { b = req.body; } catch (_) { b = null; }
  if (!b || typeof b !== 'object') return res.status(400).json({ ok: false, error: 'bad request' });
  if (b._honey) return res.status(200).json({ ok: true });

  const p = b.payload && typeof b.payload === 'object' ? b.payload : {};
  const lead = { first: oneLine(b.first_name, 80), last: oneLine(b.last_name, 80), email: oneLine(b.email, 200), phone: oneLine(b.phone, 40), details: {} };
  if (!lead.first || !lead.last || !lead.phone || !/^\S+@\S+\.\S+$/.test(lead.email)) return res.status(400).json({ ok: false, error: 'missing name, email or phone' });
  DETAILS.forEach(k => { lead.details[k] = k === 'Message' ? clean(p[k], 3000) : oneLine(p[k]); });
  lead.subject = oneLine(p._subject, 200) || 'New buyer lead: Builder Rate Special map';

  const ctx = {
    pageUri: oneLine(b.pageUri, 1000) || SITE + '/',
    hutk: /^[a-f0-9]{32}$/i.test(b.hutk || '') ? b.hutk : '',
    ip: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  };
  const routes = site ? {} : { hubspot: toHubSpot(lead, ctx), formsubmit: toFormSubmit(lead) };
  if (process.env.RESEND_API_KEY) routes.resend = toResend(lead, site);
  if (!Object.keys(routes).length) return res.status(503).json({ ok: false, error: 'no delivery route' });
  const names = Object.keys(routes);
  const done = await Promise.allSettled(Object.values(routes));
  const sent = {};
  done.forEach((d, i) => {
    sent[names[i]] = d.status === 'fulfilled';
    if (d.status === 'rejected') console.error('Lead route failed:', names[i], d.reason && d.reason.message);   // no personal info in logs
  });
  const ok = Object.values(sent).some(Boolean);
  console.log('Lead delivery' + (site ? ' (' + site.name + ')' : '') + ':', JSON.stringify(sent));
  return res.status(ok ? 200 : 502).json({ ok, sent });
};
