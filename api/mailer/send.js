const {
  setCors,
  normalizeEmail,
  isValidEmail,
  resolveResendConfig,
  buildTemplateEmail,
  sendResendEmail,
  verifySessionToken,
} = require('../_lib/mailer');

async function isAuthenticatedRequest(bearer) {
  if (!bearer) return false;
  if (process.env.SESSION_SECRET && verifySessionToken(process.env.SESSION_SECRET, bearer)) return true;
  const supabaseUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (supabaseUrl && anonKey) {
    try {
      const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${bearer}` },
      });
      if (res.ok) return true;
    } catch {
      return false;
    }
  }
  return false;
}

module.exports = async function handler(req, res) {
  setCors(req, res, 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' });

  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!(await isAuthenticatedRequest(bearer))) {
    return res.status(401).json({ ok: false, error: 'Authentication required.' });
  }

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
