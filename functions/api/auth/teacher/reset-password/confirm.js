import {
  corsHeaders,
  isValidEmail,
  normalizeEmail,
  verifyChallengeToken,
} from '../../../../_lib/mailer.js';

export async function onRequest(context) {
  const { request, env } = context;
  const headers = corsHeaders(request, 'POST, OPTIONS');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ ok: false, error: 'Method not allowed' }, { status: 405, headers });

  try {
    const body = await request.json();
    const email = normalizeEmail(body?.email);
    const code = String(body?.code || body?.token || '').trim();
    const newPassword = String(body?.newPassword || '');
    const challengeToken = String(body?.challengeToken || '').trim();

    if (!isValidEmail(email) || !code) {
      return Response.json({ ok: false, error: 'Email and recovery code are required.' }, { status: 400, headers });
    }
    if (newPassword.length < 8) {
      return Response.json({ ok: false, error: 'New password must be at least 8 characters.' }, { status: 400, headers });
    }
    if (!env.SESSION_SECRET) {
      return Response.json({ ok: false, error: 'Authentication service is not configured.' }, { status: 503, headers });
    }

    const valid = await verifyChallengeToken(env.SESSION_SECRET, challengeToken, {
      email,
      code,
      purpose: 'password-reset',
    });
    if (!valid) {
      return Response.json({ ok: false, error: 'Recovery code is invalid or expired.' }, { status: 400, headers });
    }

    const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
    const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!supabaseUrl || !serviceKey) {
      return Response.json({
        ok: false,
        error: 'Server password update is not configured (missing SUPABASE_SERVICE_ROLE_KEY).',
      }, { status: 503, headers });
    }

    const listRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=1&per_page=1000`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    });
    if (!listRes.ok) {
      return Response.json({ ok: false, error: 'Could not look up instructor account.' }, { status: 502, headers });
    }
    const listData = await listRes.json();
    const authUser = (listData?.users || []).find((u) => normalizeEmail(u.email) === email);
    if (!authUser) {
      return Response.json({ ok: false, error: 'No instructor account found for this email.' }, { status: 404, headers });
    }

    const updateRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(authUser.id)}`, {
      method: 'PUT',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password: newPassword, email_confirm: true }),
    });
    if (!updateRes.ok) {
      const errData = await updateRes.json().catch(() => ({}));
      return Response.json({ ok: false, error: errData.message || 'Could not update password.' }, { status: 502, headers });
    }

    return Response.json({ ok: true, message: 'Password updated. You can now sign in.' }, { headers });
  } catch (err) {
    return Response.json({ ok: false, error: err?.message || 'Password reset failed.' }, { status: 500, headers });
  }
}
