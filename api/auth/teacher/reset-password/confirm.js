const {
  setCors,
  normalizeEmail,
  isValidEmail,
  verifyChallengeToken,
} = require('../../../_lib/mailer');

module.exports = async function handler(req, res) {
  setCors(req, res, 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const email = normalizeEmail(body.email);
  const code = String(body.code || body.token || '').trim();
  const newPassword = String(body.newPassword || '');
  const challengeToken = String(body.challengeToken || '').trim();

  if (!isValidEmail(email) || !code) return res.status(400).json({ ok: false, error: 'Email and recovery code are required.' });
  if (newPassword.length < 8) return res.status(400).json({ ok: false, error: 'New password must be at least 8 characters.' });
  if (!process.env.SESSION_SECRET) return res.status(503).json({ ok: false, error: 'Authentication service is not configured.' });

  const valid = verifyChallengeToken(process.env.SESSION_SECRET, challengeToken, { email, code, purpose: 'password-reset' });
  if (!valid) return res.status(400).json({ ok: false, error: 'Recovery code is invalid or expired.' });

  const supabaseUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    return res.status(503).json({ ok: false, error: 'Server password update is not configured (missing SUPABASE_SERVICE_ROLE_KEY).' });
  }

  const listRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!listRes.ok) return res.status(502).json({ ok: false, error: 'Could not look up instructor account.' });
  const listData = await listRes.json();
  const authUser = (listData?.users || []).find((u) => normalizeEmail(u.email) === email);
  if (!authUser) return res.status(404).json({ ok: false, error: 'No instructor account found for this email.' });

  const updateRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(authUser.id)}`, {
    method: 'PUT',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: newPassword, email_confirm: true }),
  });
  if (!updateRes.ok) {
    const errData = await updateRes.json().catch(() => ({}));
    return res.status(502).json({ ok: false, error: errData.message || 'Could not update password.' });
  }
  return res.status(200).json({ ok: true, message: 'Password updated. You can now sign in.' });
};
