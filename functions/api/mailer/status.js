import { corsHeaders, resolveResendConfig } from '../../_lib/mailer.js';

export async function onRequest(context) {
  const { request, env } = context;
  const headers = corsHeaders(request, 'GET, OPTIONS');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'GET') return Response.json({ ok: false, error: 'Method not allowed' }, { status: 405, headers });

  const cfg = resolveResendConfig(env);
  return Response.json({
    ok: true,
    mailer: {
      configured: cfg.isConfigured,
      from: cfg.from,
      fromEmail: cfg.fromEmail,
      appUrl: cfg.appUrl,
    },
  }, { headers });
}
