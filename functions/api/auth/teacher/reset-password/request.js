import {
  buildTemplateEmail,
  corsHeaders,
  createChallengeToken,
  generateOtpCode,
  isValidEmail,
  normalizeEmail,
  resolveResendConfig,
  sendResendEmail,
} from '../../../../_lib/mailer.js';

async function fetchTeacherProfile(env, email) {
  const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const apiKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !apiKey) return null;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/users_profile?email=eq.${encodeURIComponent(email)}&role=eq.teacher&select=id,display_name&limit=1`,
      { headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  const headers = corsHeaders(request, 'POST, OPTIONS');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ ok: false, error: 'Method not allowed' }, { status: 405, headers });

  try {
    const body = await request.json();
    const email = normalizeEmail(body?.email);
    if (!isValidEmail(email)) {
      return Response.json({ ok: false, error: 'Please enter a valid email address.' }, { status: 400, headers });
    }
    if (!env.SESSION_SECRET) {
      return Response.json({ ok: false, error: 'Authentication service is not configured.' }, { status: 503, headers });
    }

    const profile = await fetchTeacherProfile(env, email);
    const code = generateOtpCode();
    const cfg = resolveResendConfig(env);
    const mailContent = buildTemplateEmail({
      template: 'password-reset',
      data: { code, displayName: profile?.display_name || 'Instructor' },
      appUrl: cfg.appUrl,
    });

    const mailRes = await sendResendEmail(env, { to: email, ...mailContent });
    if (!mailRes.sent) {
      return Response.json({
        ok: false,
        error: mailRes.error || mailRes.reason || 'Could not send password recovery email.',
      }, { status: mailRes.skipped ? 503 : 502, headers });
    }

    const challengeToken = await createChallengeToken(env.SESSION_SECRET, {
      email,
      code,
      purpose: 'password-reset',
      ttlMs: 15 * 60 * 1000,
    });

    return Response.json({
      ok: true,
      emailSent: true,
      challengeToken,
      message: `Password recovery code sent to ${email}.`,
    }, { headers });
  } catch (err) {
    return Response.json({ ok: false, error: err?.message || 'Password recovery request failed.' }, { status: 500, headers });
  }
}
