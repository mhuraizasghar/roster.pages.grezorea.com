const {
  setCors,
  normalizeEmail,
  isValidEmail,
  resolveResendConfig,
  buildTemplateEmail,
  sendResendEmail,
  generateOtpCode,
  createChallengeToken,
} = require('../../_lib/mailer');

async function checkExistingRole(email) {
  const supabaseUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const apiKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !apiKey) return null;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/users_profile?email=eq.${encodeURIComponent(email)}&select=id,role,display_name&limit=1`,
      { headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

module.exports = async function handler(req, res) {
  setCors(req, res, 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
  if (!process.env.SESSION_SECRET) return res.status(503).json({ ok: false, error: 'Authentication service is not configured.' });

  const existing = await checkExistingRole(email);
  if (existing?.role === 'teacher') {
    return res.status(403).json({
      ok: false,
      errorCode: 'WRONG_PORTAL',
      actualRole: 'teacher',
      expectedRole: 'student',
      redirectPath: '/teacher/login',
      error: 'This email is registered as a Teacher account. Please sign in on the Teacher Portal instead.',
    });
  }

  const code = generateOtpCode();
  const cfg = resolveResendConfig();
  const mailContent = buildTemplateEmail({ template: 'student-otp', data: { code }, appUrl: cfg.appUrl });
  const mailRes = await sendResendEmail({ to: email, ...mailContent });
  if (!mailRes.sent) {
    return res.status(mailRes.skipped ? 503 : 502).json({ ok: false, error: mailRes.error || mailRes.reason || 'Could not send verification code.' });
  }

  const challengeToken = createChallengeToken(process.env.SESSION_SECRET, {
    email,
    code,
    purpose: 'student-otp',
    ttlMs: 10 * 60 * 1000,
  });

  return res.status(200).json({ ok: true, emailSent: true, challengeToken, message: `Verification code sent to ${email}.` });
};
