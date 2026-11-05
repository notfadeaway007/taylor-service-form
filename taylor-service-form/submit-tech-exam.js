// netlify/functions/submit-tech-exam.js
// Grades the technician exam on the server and emails the result.
// The answer key lives in the TECH_EXAM_KEY environment variable, never in this
// public repo or in the page: 32 digits, one per question, each the position
// of the correct choice counting from 0.
const { Resend } = require('resend');

const QUESTIONS = [
  {"q": "Using the illustration (Fig. B), what is the acronym used to describe the expansion valve used?", "o": ["TXV", "AXV", "EPR", "None of the above"]},
  {"q": "When a contactor is called upon to operate a motor, what is the internal component of the contactor that closes the switch points?", "o": ["Coil", "Relay", "Reset mechanism", "None of the above"]},
  {"q": "The following method(s) can be used to remove heat from the condenser:", "o": ["Water", "Glycol", "Air", "All of the above"]},
  {"q": "Using the illustration (Fig. B), what letter is used to indicate the liquid line?", "o": ["K", "D", "A", "None of the above"]},
  {"q": "Using the illustration (Fig. A), what phase operation would this motor be designated as?", "o": ["1", "3", "Both 1 & 3", "None of the above"]},
  {"q": "What is the color designated for R-449 refrigerant?", "o": ["Grayish Blue", "Green", "Purple", "None of the above"]},
  {"q": "Using the illustration (Fig. B), what letter is used to indicate the evaporator?", "o": ["B", "C", "I", "None of the above"]},
  {"q": "If a motor operates beyond its full load rating, what may happen to the motor?", "o": ["Overheat", "Burn up", "Be destroyed", "All of the above"]},
  {"q": "Using the illustration (Fig. B), what letter is used to indicate the condenser?", "o": ["B", "C", "E", "None of the above"]},
  {"q": "Using the illustration (Fig. B), what letter is used to indicate the compressor?", "o": ["B", "F", "C", "None of the above"]},
  {"q": "Using the illustration (Fig. A), what letters designate the load side of the contactor?", "o": ["ABC", "DEF", "AD BE CF", "None of the above"]},
  {"q": "To reverse the polarity of a motor means to reverse what operation of the motor?", "o": ["The rotation", "The alternating current", "The direct current", "None of the above"]},
  {"q": "If you are unable to reach the store on an agreed upon time, it is best to:", "o": ["Arrive when you can", "Call to notify them you will be late", "Not show up", "None of the above"]},
  {"q": "Using the illustration (Fig. B), which refrigerant line connected to the compressor is larger in diameter?", "o": ["A", "D", "E", "None of the above"]},
  {"q": "Using the illustration (Fig. A), what color wire would you place an amp probe to monitor the “line two” supply line to the motor?", "o": ["Black", "White", "Red", "None of the above"]},
  {"q": "Using the illustration (Fig. A), what letters designate the line side of the contactor?", "o": ["ABC", "DEF", "AD BE CF", "None of the above"]},
  {"q": "Using the illustration (Fig. A), what letters designate the coil of the contactor?", "o": ["R&S", "K&M", "G&H", "None of the above"]},
  {"q": "Using the illustration (Fig. B), what letter is used to indicate the suction line?", "o": ["A", "E", "D", "None of the above"]},
  {"q": "Using the illustration (Fig. A), what terminology would be used to describe the switch identified with letters KJM?", "o": ["DPDT, Double Pole Double Throw", "SPDT, Single Pole Double Throw", "SPST, Single Pole Single Throw", "None of the above"]},
  {"q": "Using the illustration (Fig. B), during operation, which letter indicates the hottest area?", "o": ["A", "D", "E", "None of the above"]},
  {"q": "Upon making your repair, you discover the faulty component and notice other worn parts. What should you do?", "o": ["Replace the additional worn parts", "Speak to the person in charge", "Ignore the additional worn parts", "None of the above"]},
  {"q": "Using the illustration (Fig. A), what terminal doesn’t have a wire attached?", "o": ["M", "K", "J", "None of the above"]},
  {"q": "Using the illustration (Fig. B), what letter is used to indicate the high side line?", "o": ["D", "E", "A", "None of the above"]},
  {"q": "Using the illustration (Fig. A), what letters identify there is continuity established?", "o": ["R&S", "A&D", "C&F", "None of the above"]},
  {"q": "Using the illustration (Fig. B), what letter describes a component that will be operated by an electrical power supply?", "o": ["F", "C", "B", "None of the above"]},
  {"q": "Using the illustration (Fig. B), what letter describes where heat will be dissipated?", "o": ["C", "B", "E", "None of the above"]},
  {"q": "Using the illustration (Fig. B), what letter describes where cooling takes place?", "o": ["C", "I", "B", "None of the above"]},
  {"q": "A single phase motor requires how many power lines to make it operate?", "o": ["One", "Two", "Three", "None of the above"]},
  {"q": "Using the illustration (Fig. B), what letter is used to indicate the expansion valve?", "o": ["C", "F", "G", "None of the above"]},
  {"q": "There are markings on switches that designate the terminal connections. What do the markings “COM”, “NC”, and “NO” stand for?", "o": ["Common, Not closed, Not Open", "Communication, Normally Connected, Normally Open", "Common, Normally Closed, Normally Open", "None of the above"]},
  {"q": "The typical motor specifications for those used in the United States would have what number of “cycle” rating?", "o": ["40", "50", "60", "None of the above"]},
  {"q": "Several motors have the acronym “FLA” recorded on the data plate. What does “FLA” stand for?", "o": ["Front Load Adapter", "Front Load Amps", "Full Load Amps", "None of the above"]}
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function reply(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}

function emailHtml(r, name, when, answers, key) {
  const rows = QUESTIONS.map((q, i) => {
    const ok = answers[i] === key[i];
    return `<tr style="background:${ok ? '#FFFFFF' : '#FAE5E3'}">
      <td style="padding:7px 9px;border-bottom:1px solid #CBD6E0;vertical-align:top">${i + 1}</td>
      <td style="padding:7px 9px;border-bottom:1px solid #CBD6E0;vertical-align:top">${esc(q.q)}</td>
      <td style="padding:7px 9px;border-bottom:1px solid #CBD6E0;vertical-align:top">${esc(q.o[answers[i]])}</td>
      <td style="padding:7px 9px;border-bottom:1px solid #CBD6E0;vertical-align:top">${ok ? 'Correct' : 'Missed. Answer: ' + esc(q.o[key[i]])}</td></tr>`;
  }).join('');
  return `<div style="font-family:Arial,sans-serif;color:#0B1829;max-width:760px">
    <h2 style="margin:0 0 4px">Technician Prerequisite Exam</h2>
    <p style="margin:0 0 14px;color:#4C5D70">${esc(when)}</p>
    <p style="margin:0;font-size:17px"><strong>${esc(name)}</strong></p>
    <p style="margin:4px 0 14px;font-size:17px">${r.score} of ${r.total} (${r.pct}%): <strong style="color:${r.passed ? '#17754B' : '#AE342C'}">${r.passed ? 'PASSED' : 'DID NOT PASS'}</strong></p>
    <p style="margin:0 0 14px">Questions missed: ${r.missed.length ? r.missed.join(', ') : 'none'}</p>
    <table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr style="background:#0B1829;color:#FFFFFF;text-align:left">
      <th style="padding:7px 9px">#</th><th style="padding:7px 9px">Question</th><th style="padding:7px 9px">Technician's answer</th><th style="padding:7px 9px">Result</th>
    </tr></thead><tbody>${rows}</tbody></table></div>`;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, { ok: false, error: 'Method not allowed' });

  const keyStr = process.env.TECH_EXAM_KEY || '';
  if (!new RegExp(`^[0-3]{${QUESTIONS.length}}$`).test(keyStr)) {
    console.error('TECH_EXAM_KEY is missing or malformed');
    return reply(500, { ok: false, error: 'Exam is not configured' });
  }
  const key = [...keyStr].map(Number);

  let d;
  try { d = JSON.parse(event.body || '{}'); } catch (e) { return reply(400, { ok: false, error: 'Bad request' }); }

  // Bot checks: hidden field filled, or submitted within 30 seconds of loading
  if ((d.hp_website && String(d.hp_website).trim()) || (d.load_time && Date.now() - Number(d.load_time) < 30000)) {
    return reply(400, { ok: false, error: 'Submission rejected' });
  }

  const name = String(d.name || '').trim().slice(0, 80);
  const answers = d.answers;
  const valid = name && Array.isArray(answers) && answers.length === QUESTIONS.length &&
    answers.every((a, i) => Number.isInteger(a) && a >= 0 && a < QUESTIONS[i].o.length);
  if (!valid) return reply(400, { ok: false, error: 'Name and all 32 answers are required' });

  const missed = [];
  answers.forEach((a, i) => { if (a !== key[i]) missed.push(i + 1); });
  const total = QUESTIONS.length;
  const score = total - missed.length;
  const pct = Math.round((score / total) * 100);
  const passMark = Number(process.env.TECH_EXAM_PASS_PCT) || 80;
  const passed = pct >= passMark;
  const at = new Date().toISOString();
  const result = { ok: true, at, score, total, pct, passMark, passed, missed, emailed: false };

  try {
    const when = new Date(at).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' });
    const fromEmail = process.env.TECH_EXAM_FROM || 'service@taylor-upstate.com'; // must be on the Resend-verified hyphenated domain
    const resend = new Resend(process.env.RESEND_API_KEY);
    const sent = await resend.emails.send({
      from: `Taylor Upstate Technician Exam <${fromEmail}>`,
      to: (process.env.TECH_EXAM_TO || 'estewart@taylorupstate.com').split(',').map((s) => s.trim()),
      subject: `Tech exam: ${name.replace(/[\r\n]+/g, ' ')}, ${score}/${total} (${pct}%) ${passed ? 'PASSED' : 'DID NOT PASS'}`,
      html: emailHtml(result, name, when, answers, key),
    });
    if (sent && sent.error) throw new Error(sent.error.message || 'Resend error');
    result.emailed = true;
  } catch (e) {
    console.error('Tech exam email failed', e.message);
  }
  return reply(200, result);
};
