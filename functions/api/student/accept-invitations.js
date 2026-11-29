import { corsHeaders, normalizeEmail, verifySessionToken } from '../../_lib/mailer.js';

export async function onRequest(context) {
  const { request, env } = context;
  const headers = corsHeaders(request, 'POST, OPTIONS');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers });

  const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return Response.json({ error: 'Invitation service is not configured on the server.' }, { status: 503, headers });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const authHeader = request.headers.get('Authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const accessToken = String(body?.accessToken || bearer || '').trim();

    let verifiedEmail = '';
    let studentUserId = null;

    // 1. Try Roster HMAC session token first
    if (bearer && env.SESSION_SECRET) {
      const session = await verifySessionToken(env.SESSION_SECRET, bearer);
      if (session?.role === 'student' && session.email) {
        verifiedEmail = normalizeEmail(session.email);
      }
    }

    // 2. Otherwise verify Supabase Auth access token
    if (!verifiedEmail && accessToken && anonKey) {
      const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
      });
      if (authResponse.ok) {
        const authUser = await authResponse.json();
        verifiedEmail = normalizeEmail(authUser?.email);
        if (authUser?.id) {
          const profRes = await fetch(
            `${supabaseUrl}/rest/v1/users_profile?auth_uid=eq.${encodeURIComponent(authUser.id)}&select=id,role&limit=1`,
            { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: 'application/json' } },
          );
          if (profRes.ok) {
            const [prof] = await profRes.json();
            if (prof?.role && prof.role !== 'student') {
              return Response.json({ error: 'Only student accounts can accept roster invitations.' }, { status: 403, headers });
            }
            studentUserId = prof?.id || null;
          }
        }
      }
    }

    if (!verifiedEmail) {
      return Response.json({ error: 'Sign in with your student account to accept invitations.' }, { status: 401, headers });
    }

    const patchBody = { status: 'active', updated_at: new Date().toISOString() };
    if (studentUserId) patchBody.student_user_id = studentUserId;

    const patchRes = await fetch(
      `${supabaseUrl}/rest/v1/roster_entries?student_email=ilike.${encodeURIComponent(verifiedEmail)}&status=neq.active`,
      {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify(patchBody),
      },
    );

    if (!patchRes.ok) {
      const errBody = await patchRes.json().catch(() => ({}));
      return Response.json({ error: errBody.message || 'Could not accept invitation.' }, { status: 500, headers });
    }

    const updated = await patchRes.json().catch(() => []);
    return Response.json({ ok: true, accepted: Array.isArray(updated) ? updated.length : 0 }, { headers });
  } catch (err) {
    return Response.json({ error: err?.message || 'Could not accept invitation.' }, { status: 500, headers });
  }
}
