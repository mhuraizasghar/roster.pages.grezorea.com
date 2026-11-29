import {
  buildTemplateEmail,
  corsHeaders,
  isValidEmail,
  normalizeEmail,
  resolveResendConfig,
  sendResendEmail,
  verifySessionToken,
} from '../../_lib/mailer.js';

export async function onRequest(context) {
  const { request, env } = context;
  const headers = corsHeaders(request, 'POST, OPTIONS');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ ok: false, error: 'Method not allowed' }, { status: 405, headers });

  const authHeader = request.headers.get('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const session = await verifySessionToken(env.SESSION_SECRET, bearer);
  if (!session) {
    return Response.json({ ok: false, error: 'Authentication required.' }, { status: 401, headers });
  }

  try {
    const body = await request.json();
    const to = normalizeEmail(body?.to);
    if (!isValidEmail(to)) {
      return Response.json({ ok: false, error: 'Valid recipient email is required.' }, { status: 400, headers });
    }

    const cfg = resolveResendConfig(env);
    let emailPayload = null;
    if (body?.template) {
      emailPayload = buildTemplateEmail({
        template: String(body.template).trim(),
        data: body.data || {},
        appUrl: cfg.appUrl,
      });
    }
    if (!emailPayload) {
      const subject = String(body?.subject || '').trim();
      const html = String(body?.html || '').trim();
      const text = String(body?.text || '').trim();
      if (!subject || (!html && !text)) {
        return Response.json({ ok: false, error: 'Provide a valid template or subject and mailbody.' }, { status: 400, headers });
      }
      emailPayload = { subject, html: html || `<p>${text}</p>`, text };
    }

    const result = await sendResendEmail(env, { to, ...emailPayload });
    if (!result.sent) {
      return Response.json({ ok: false, error: result.error || result.reason || 'Email delivery failed.' }, {
        status: result.skipped ? 503 : 502,
        headers,
      });
    }
    return Response.json({ ok: true, id: result.id, from: result.from }, { headers });
  } catch (err) {
    return Response.json({ ok: false, error: err?.message || 'Failed to send email.' }, { status: 500, headers });
  }
}
