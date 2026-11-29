const {
  setCors,
  normalizeEmail,
  isValidEmail,
  resolveResendConfig,
  buildTemplateEmail,
  sendResendEmail,
  verifySessionToken,
} = require('../_lib/mailer');

module.exports = async function handler(req, res) {
  setCors(req, res, 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' });

  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const session = verifySessionToken(process.env.SESSION_SECRET, bearer);
  if (!session) return res.status(401).json({ ok: false, error: 'Authentication required.' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const to = normalizeEmail(body.to);
  if (!isValidEmail(to)) return res.status(400).json({ ok: false, error: 'Valid recipient email is required.' });

  const cfg = resolveResendConfig();
  let emailPayload = body.template
    ? buildTemplateEmail({ template: String(body.template).trim(), data: body.data || {}, appUrl: cfg.appUrl })
    : null;
  if (!emailPayload) {
    const subject = String(body.subject || '').trim();
    const html = String(body.html || '').trim();
    const text = String(body.text || '').trim();
    if (!subject || (!html && !text)) {
      return res.status(400).json({ ok: false, error: 'Provide a valid template or subject and mailbody.' });
    }
    emailPayload = { subject, html: html || `<p>${text}</p>`, text };
  }

  const result = await sendResendEmail({ to, ...emailPayload });
  if (!result.sent) {
    return res.status(result.skipped ? 503 : 502).json({ ok: false, error: result.error || result.reason || 'Email delivery failed.' });
  }
  return res.status(200).json({ ok: true, id: result.id, from: result.from });
};
