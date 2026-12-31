// netlify/functions/event-booking.js
// Hour-slot booking for the Taylor Upstate shows (used by taylor-upstate.com/events)
// Uses the environment variables already on this site:
//   AIRTABLE_TOKEN (needs data.records:read AND :write), AIRTABLE_BASE_ID, RESEND_API_KEY, SALES_FROM_EMAIL
const crypto = require('crypto');
const { Resend } = require('resend');

// ── SETTINGS: edit these for future shows ─────────────────────────────────────
const CAPACITY  = 10;   // people allowed per hour, per day
const MAX_PARTY = 6;    // largest group in one booking
const TABLE     = 'tblWaeoXYs8nux8j3'; // Airtable > Taylor Upstate Sales Leads > Show Bookings
const PAGE_URL  = 'https://www.taylor-upstate.com/events';
const PHONE     = '800-678-2956';
const HOURS     = [9, 10, 11, 12, 13, 14]; // start hours; the last visit is 2-3 PM
const OFFICES = {
  Troy:      { address: '564 Livingston St, Troy, NY 12182',      notify: 'estewart@taylorupstate.com' },
  Marcellus: { address: '4291 Slate Hill Road, Marcellus, NY 13108', notify: 'mjohnson@taylorupstate.com' }
};
const SHOWS = {
  '2027-02-02': 'Troy',
  '2027-02-03': 'Troy',
  '2027-02-09': 'Marcellus',
  '2027-02-10': 'Marcellus'
};
// Optional purchase timeline, with the dots used in sales lead emails
const TIMELINES = { 'Ready to buy': '🟢', 'Actively evaluating': '🟡', 'Planning ahead': '🔵', 'Early research': '⚪' };
const UTC_OFFSET = 5; // Eastern Standard Time (use 4 for shows held in daylight saving time)

// ── HELPERS ───────────────────────────────────────────────────────────────────
const cors = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type':  'application/json',
  'Cache-Control': 'no-store'
};
const reply = (statusCode, body) => ({ statusCode, headers: cors, body: JSON.stringify(body) });
const esc   = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);
const hourLabel = h => `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`;
const slotKey   = (date, h) => `${date} ${String(h).padStart(2, '0')}`;
const startUTC  = (date, h) => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d, h + UTC_OFFSET); };
const dateLabel = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US',
  { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

async function airtable(path, options = {}) {
  const res = await fetch(`https://api.airtable.com/v0/${process.env.AIRTABLE_BASE_ID}/${TABLE}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${process.env.AIRTABLE_TOKEN}`, 'Content-Type': 'application/json' }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Airtable ${res.status}: ${JSON.stringify(data.error || data)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Every active booking for the current shows, oldest first
async function activeBookings() {
  const rows = [];
  let offset = '';
  do {
    const q = new URLSearchParams({ pageSize: '100', filterByFormula: "AND({Status}!='Cancelled',{Show Date}!='',{Time Slot}!='')" });
    if (offset) q.set('offset', offset);
    const page = await airtable('?' + q);
    rows.push(...page.records);
    offset = page.offset || '';
  } while (offset);
  return rows
    .filter(r => SHOWS[r.fields['Show Date']])
    .sort((a, b) => (a.fields['Booking No'] || 0) - (b.fields['Booking No'] || 0));
}
// The date and time shown in Airtable decide which hour a booking fills, so rows added or moved there by hand count too
const keyOf = r => { const h = HOURS.find(h => hourLabel(h) === r.fields['Time Slot']); return h === undefined ? '' : slotKey(r.fields['Show Date'], h); };
const seats = r => Number(r.fields['Guests']) || 1;

function openSpots(rows) {
  const spots = {};
  for (const date of Object.keys(SHOWS)) for (const h of HOURS)
    spots[slotKey(date, h)] = startUTC(date, h) > Date.now() ? CAPACITY : 0;
  for (const r of rows) {
    const k = keyOf(r);
    if (k in spots) spots[k] = Math.max(0, spots[k] - seats(r));
  }
  return spots;
}

// ── EMAIL ─────────────────────────────────────────────────────────────────────
function calendarFile(b, id) {
  const t   = ms => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const txt = s => s.replace(/([\\;,])/g, '\\$1');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Taylor Upstate//Shows//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${id}@taylor-upstate.com`, `DTSTAMP:${t(Date.now())}`,
    `DTSTART:${t(startUTC(b.date, b.hour))}`, `DTEND:${t(startUTC(b.date, b.hour + 1))}`,
    `SUMMARY:${txt(`Taylor Upstate Equipment Show, ${b.office}`)}`,
    `LOCATION:${txt(`Taylor Upstate, ${OFFICES[b.office].address}`)}`,
    `DESCRIPTION:${txt(`Questions? Call ${PHONE}`)}`,
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

const LOGO = 'https://images.squarespace-cdn.com/content/v1/58aba5366a496335867b2e11/081cef9b-b31b-44a8-bd70-f985cbd4643f/Taylor+Upstate+Logo+Large.png?format=500w';
const emailShell = (title, inner) => `<!DOCTYPE html><html lang="en"><body style="margin:0;background:#F4F6F8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#fff;border-radius:6px;overflow:hidden;">
<tr><td align="center" style="background:#ffffff;padding:20px 28px 16px;"><img src="${LOGO}" width="130" alt="Taylor Upstate" style="display:block;width:130px;height:auto;border:0;"></td></tr>
<tr><td style="background:#0B1829;padding:20px 28px;color:#fff;font-size:18px;font-weight:bold;">${title}</td></tr>
<tr><td style="padding:24px 28px;color:#0B1829;font-size:15px;line-height:1.6;">${inner}</td></tr>
</table></td></tr></table></body></html>`;

async function send(resend, message) {
  // An email problem must never undo a booking that is already saved
  try {
    const out = await resend.emails.send(message);
    if (out && out.error) { console.error('Resend error:', JSON.stringify(out.error)); return false; }
    return true;
  } catch (e) { console.error('Resend error:', e.message); return false; }
}

async function sendEmails(b, id, code) {
  const resend = new Resend(process.env.RESEND_API_KEY);
  const from   = `Taylor Upstate <${process.env.SALES_FROM_EMAIL || 'sales@taylorupstate.com'}>`;
  const office = OFFICES[b.office];
  const when   = `${dateLabel(b.date)}, ${hourLabel(b.hour)} to ${hourLabel(b.hour + 1)}`;
  const people = `${b.guests} ${b.guests === 1 ? 'person' : 'people'}`;
  const map    = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Taylor Upstate ' + office.address);
  const cancel = `${PAGE_URL}?cancel=${id}&code=${code}`;

  const [customer] = await Promise.all([
    send(resend, {
      from, to: [b.email], reply_to: office.notify,
      subject: `You're booked: Taylor Upstate show in ${b.office}, ${dateLabel(b.date).replace(/, \d{4}$/, '')} at ${hourLabel(b.hour)}`,
      html: emailShell("You're booked", `
        <p style="margin:0 0 16px;">Hi ${esc(b.name.split(' ')[0])}, we're looking forward to seeing you at the show.</p>
        <p style="margin:0 0 16px;"><strong>${when}</strong><br>${people}<br>
        Taylor Upstate, ${b.office}<br><a href="${map}" style="color:#0077A8;">${office.address}</a></p>
        ${b.interests ? `<p style="margin:0 0 16px;"><strong>Your Taste Trail stops:</strong> ${esc(b.interests)}</p>` : ''}
        <p style="margin:0 0 16px;">A calendar file is attached. Questions? Reply to this email or call ${PHONE}.</p>
        <p style="margin:0;font-size:13px;color:#56636F;">Can't make it? <a href="${cancel}" style="color:#0077A8;">Cancel your booking</a> so someone else can have the spot.</p>`),
      attachments: [{ filename: 'taylor-upstate-show.ics', content: Buffer.from(calendarFile(b, id)).toString('base64') }]
    }),
    send(resend, {
      from, to: [office.notify], reply_to: b.email,
      subject: `${b.timeline ? TIMELINES[b.timeline] + ' ' : ''}Show booking: ${/^new$/i.test(b.business) ? `${b.name} (new business)` : b.business}, ${b.office} ${b.date.slice(5).replace('-', '/')} at ${hourLabel(b.hour)}`,
      html: emailShell('New show booking', `<p style="margin:0;"><strong>${when}</strong>, ${b.office}<br><br>
        Name: ${esc(b.name)}<br>Company: ${esc(b.business)}<br>Address: ${esc(b.address)}, ${esc(b.city)}, NY ${esc(b.zip)}<br>Email: ${esc(b.email)}<br>Phone: ${esc(b.phone)}<br>
        Party: ${people}<br>Interested in: ${esc(b.interests)}<br>Purchase timeline: ${b.timeline ? `${TIMELINES[b.timeline]} ${b.timeline}` : 'Not given'}</p>
        <p style="margin:20px 0 0;font-size:13px;color:#56636F;"><a href="${cancel}" style="color:#0077A8;">Cancel this booking</a> to open the spots again. The customer won't be emailed, so please let them know.</p>`)
    })
  ]);
  return customer;
}

// ── ACTIONS ───────────────────────────────────────────────────────────────────
async function book(d) {
  // Hidden field only bots fill in: answer as if it worked
  if (clean(d.hp_website, 50)) return reply(200, { ok: true });

  const b = {
    date:      clean(d.date, 10),
    hour:      Number(d.hour),
    name:      clean(d.name, 100),
    business:  clean(d.business, 150),
    address:   clean(d.address, 150),
    city:      clean(d.city, 80),
    zip:       clean(d.zip, 10),
    email:     clean(d.email, 150).toLowerCase(),
    phone:     clean(d.phone, 30),
    guests:    Number(d.guests),
    interests: (Array.isArray(d.interests) ? d.interests : []).slice(0, 10).map(x => clean(x, 60)).filter(Boolean).join(', ')
  };
  const timeline = clean(d.timeline, 40);
  b.timeline = Object.prototype.hasOwnProperty.call(TIMELINES, timeline) ? timeline : '';
  b.office = Object.prototype.hasOwnProperty.call(SHOWS, b.date) ? SHOWS[b.date] : '';

  if (!b.office || !HOURS.includes(b.hour)) return reply(400, { error: 'Please pick a date and time.' });
  if (startUTC(b.date, b.hour) <= Date.now()) return reply(409, { error: 'That time has passed. Please pick another.' });
  if (!b.name) return reply(400, { error: 'Please enter your name.' });
  if (!b.business) return reply(400, { error: 'Please enter your company name, or "New" if you don\'t have one yet.' });
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(b.email)) return reply(400, { error: 'Please check your email address.' });
  if (b.phone.replace(/\D/g, '').length < 10) return reply(400, { error: 'Please enter a 10-digit phone number.' });
  if (b.address.length < 4) return reply(400, { error: 'Please enter your street address.' });
  if (b.city.length < 2) return reply(400, { error: 'Please enter your city.' });
  if (!/^\d{5}(-\d{4})?$/.test(b.zip)) return reply(400, { error: 'Please enter a 5-digit ZIP code.' });
  if (!b.interests) return reply(400, { error: 'Please choose at least one interest.' });
  if (!Number.isInteger(b.guests) || b.guests < 1 || b.guests > MAX_PARTY)
    return reply(400, { error: `Please book between 1 and ${MAX_PARTY} people. For a larger group, call ${PHONE}.` });

  const key    = slotKey(b.date, b.hour);
  const before = await activeBookings();
  if (before.some(r => keyOf(r) === key && String(r.fields['Email'] || '').toLowerCase() === b.email))
    return reply(409, { error: `That email already has this time booked. To change it, call ${PHONE}.` });
  const spots = openSpots(before);
  if (spots[key] < b.guests) return reply(409, { full: true, spots, error: fullMessage(spots[key]) });

  const code  = crypto.randomBytes(12).toString('hex');
  const saved = await airtable('', { method: 'POST', body: JSON.stringify({ fields: {
    'Name': b.name, 'Business Name': b.business, 'Location Address': b.address, 'City': b.city, 'ZIP Code': b.zip, 'Email': b.email, 'Phone': b.phone,
    'Office': b.office, 'Show Date': b.date, 'Time Slot': hourLabel(b.hour), 'Guests': b.guests,
    ...(b.timeline ? { 'Purchase Timeline': b.timeline } : {}),
    'Interested In': b.interests, 'Status': 'Booked', 'Slot Key': key, 'Cancel Code': code
  } }) });

  // Two people can grab the last spot at the same moment. Recount in booking order;
  // whoever came second is released and told the hour is full.
  const after = await activeBookings();
  let used = 0, fits = true;
  for (const r of after.filter(r => keyOf(r) === key)) {
    used += seats(r);
    if (r.id === saved.id) { fits = used <= CAPACITY; break; }
  }
  if (!fits) {
    await airtable('/' + saved.id, { method: 'PATCH', body: JSON.stringify({ fields: { 'Status': 'Cancelled', 'Notes': 'Released automatically: the hour filled up at the same moment.' } }) });
    const left = openSpots(after.filter(r => r.id !== saved.id));
    return reply(409, { full: true, spots: left, error: fullMessage(left[key]) });
  }

  const emailed = await sendEmails(b, saved.id, code);
  return reply(200, { ok: true, emailed, spots: openSpots(after) });
}
const fullMessage = n => n > 0
  ? `Only ${n} ${n === 1 ? 'spot is' : 'spots are'} left at that time. Please pick another hour or a smaller group.`
  : 'That hour just filled up. Please pick another.';

async function cancel(d) {
  const bad = () => reply(404, { error: `We couldn't find that booking. Please call ${PHONE}.` });
  if (!/^rec[A-Za-z0-9]{14}$/.test(d.id || '') || !/^[a-f0-9]{24}$/.test(d.code || '')) return bad();
  let r;
  try { r = await airtable('/' + d.id); } catch (e) { if (e.status === 404 || e.status === 403) return bad(); throw e; }
  if (r.fields['Cancel Code'] !== d.code) return bad();
  if (r.fields['Status'] === 'Cancelled') return reply(200, { ok: true });
  await airtable('/' + d.id, { method: 'PATCH', body: JSON.stringify({ fields: { 'Status': 'Cancelled' } }) });

  const f = r.fields;
  const resend = new Resend(process.env.RESEND_API_KEY);
  await send(resend, {
    from: `Taylor Upstate <${process.env.SALES_FROM_EMAIL || 'sales@taylorupstate.com'}>`,
    to: [(OFFICES[f['Office']] || OFFICES.Troy).notify],
    subject: `Show booking cancelled: ${f['Business Name'] || f['Name']}, ${f['Office']} ${f['Show Date']} at ${f['Time Slot']}`,
    html: emailShell('Show booking cancelled', `<p style="margin:0;">${esc(f['Name'])} cancelled ${esc(f['Time Slot'])} on ${esc(f['Show Date'])} in ${esc(f['Office'])}. The spot is open again.</p>`)
  });
  return reply(200, { ok: true });
}

// ── MAIN HANDLER ──────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
  try {
    if (event.httpMethod === 'GET') return reply(200, { spots: openSpots(await activeBookings()) });
    if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
    let d;
    try { d = JSON.parse(event.body || '{}') || {}; } catch (e) { return reply(400, { error: 'Bad request' }); }
    return d.action === 'cancel' ? await cancel(d) : await book(d);
  } catch (err) {
    console.error('event-booking error:', err.message);
    return reply(500, { error: `Something went wrong on our end. Please try again or call ${PHONE}.` });
  }
};
