import {
  corsHeaders,
  createSessionToken,
  isValidEmail,
  normalizeEmail,
  sha256Hex,
  verifyChallengeToken,
} from '../../../_lib/mailer.js';

async function fetchStudentProfile(env, email) {
  const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const apiKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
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

async function activateStudentRosterEntries(env, email, studentUserId) {
  const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return;
  try {
    const patchBody = { status: 'active', updated_at: new Date().toISOString() };
    if (studentUserId) patchBody.student_user_id = studentUserId;
    await fetch(
      `${supabaseUrl}/rest/v1/roster_entries?student_email=ilike.${encodeURIComponent(email)}&status=neq.active`,
      {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(patchBody),
      },
    );
  } catch {
    // Non-fatal: dashboard load also runs roster_activate_student_links RPC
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
    const code = String(body?.code || '').trim();
    const displayNameInput = String(body?.displayName || '').trim().slice(0, 80);
    const challengeToken = String(body?.challengeToken || '').trim();

    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) {
      return Response.json({ ok: false, error: 'Enter a valid email and 6-digit verification code.' }, { status: 400, headers });
    }
    if (!env.SESSION_SECRET) {
      return Response.json({ ok: false, error: 'Authentication service is not configured.' }, { status: 503, headers });
    }

    const valid = await verifyChallengeToken(env.SESSION_SECRET, challengeToken, {
      email,
      code,
      purpose: 'student-otp',
    });
    if (!valid) {
      return Response.json({ ok: false, error: 'Incorrect or expired verification code.' }, { status: 400, headers });
    }

    const profile = await fetchStudentProfile(env, email);
    if (profile && profile.role !== 'student') {
      return Response.json({
        ok: false,
        errorCode: 'WRONG_PORTAL',
        actualRole: profile.role,
        expectedRole: 'student',
        redirectPath: '/teacher/login',
        error: 'This email belongs to a Teacher account. Please use the Teacher Portal.',
      }, { status: 403, headers });
    }

    await activateStudentRosterEntries(env, email, profile?.id || null);

    const fallbackId = `s_${(await sha256Hex(email)).slice(0, 12)}`;
    const user = {
      id: profile?.id || fallbackId,
      email,
      role: 'student',
      displayName: displayNameInput || profile?.display_name || email.split('@')[0],
      institutionName: profile?.institution_name || '',
      authProvider: 'otp',
      emailVerified: true,
    };

    const token = await createSessionToken(env.SESSION_SECRET, user);
    return Response.json({ ok: true, token, user }, { headers });
  } catch (err) {
    return Response.json({ ok: false, error: err?.message || 'OTP verification failed.' }, { status: 500, headers });
  }
}
