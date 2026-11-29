const {
  setCors,
  normalizeEmail,
  isValidEmail,
  sha256Hex,
  verifyChallengeToken,
  createSessionToken,
} = require('../../_lib/mailer');

async function fetchStudentProfile(email) {
  const supabaseUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const apiKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !apiKey) return null;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/users_profile?email=eq.${encodeURIComponent(email)}&select=id,role,display_name,institution_name&limit=1`,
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
  const code = String(body.code || '').trim();
  const displayNameInput = String(body.displayName || '').trim().slice(0, 80);
  const challengeToken = String(body.challengeToken || '').trim();

  if (!isValidEmail(email) || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ ok: false, error: 'Enter a valid email and 6-digit verification code.' });
  }
  if (!process.env.SESSION_SECRET) {
    return res.status(503).json({ ok: false, error: 'Authentication service is not configured.' });
  }

  const valid = verifyChallengeToken(process.env.SESSION_SECRET, challengeToken, { email, code, purpose: 'student-otp' });
  if (!valid) return res.status(400).json({ ok: false, error: 'Incorrect or expired verification code.' });

  const profile = await fetchStudentProfile(email);
  if (profile && profile.role !== 'student') {
    return res.status(403).json({
      ok: false,
      errorCode: 'WRONG_PORTAL',
      actualRole: profile.role,
      expectedRole: 'student',
      redirectPath: '/teacher/login',
      error: 'This email belongs to a Teacher account. Please use the Teacher Portal.',
    });
  }

  const user = {
    id: profile?.id || `s_${sha256Hex(email).slice(0, 12)}`,
    email,
    role: 'student',
    displayName: displayNameInput || profile?.display_name || email.split('@')[0],
    institutionName: profile?.institution_name || '',
    authProvider: 'otp',
    emailVerified: true,
  };
  const token = createSessionToken(process.env.SESSION_SECRET, user);
  return res.status(200).json({ ok: true, token, user });
};
