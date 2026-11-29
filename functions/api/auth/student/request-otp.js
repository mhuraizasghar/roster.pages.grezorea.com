import {
  buildTemplateEmail,
  corsHeaders,
  createChallengeToken,
  generateOtpCode,
  isValidEmail,
  normalizeEmail,
  resolveResendConfig,
  sendResendEmail,
} from '../../../_lib/mailer.js';

async function checkExistingRole(env, email) {
  const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const apiKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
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

    const existing = await checkExistingRole(env, email);
    if (existing?.role === 'teacher') {
      return Response.json({
        ok: false,
        errorCode: 'WRONG_PORTAL',
        actualRole: 'teacher',
        expectedRole: 'student',
        redirectPath: '/teacher/login',
        error: 'This email is registered as a Teacher account. Please sign in on the Teacher Portal instead.',
      }, { status: 403, headers });
    }

    const code = generateOtpCode();
    const cfg = resolveResendConfig(env);
    const mailContent = buildTemplateEmail({
      template: 'student-otp',
      data: { code },
      appUrl: cfg.appUrl,
    });
    const mailRes = await sendResendEmail(env, { to: email, ...mailContent });
    if (!mailRes.sent) {
      return Response.json({
        ok: false,
        error: mailRes.error || mailRes.reason || 'Could not send verification code.',
      }, { status: mailRes.skipped ? 503 : 502, headers });
    }

    const challengeToken = await createChallengeToken(env.SESSION_SECRET, {
      email,
      code,
      purpose: 'student-otp',
      ttlMs: 10 * 60 * 1000,
    });

    return Response.json({
      ok: true,
      emailSent: true,
      challengeToken,
      message: `Verification code sent to ${email}.`,
    }, { headers });
  } catch (err) {
    return Response.json({ ok: false, error: err?.message || 'Could not send OTP.' }, { status: 500, headers });
  }
}
