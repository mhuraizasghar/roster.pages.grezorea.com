const { setCors, resolveResendConfig } = require('../_lib/mailer');

module.exports = async function handler(req, res) {
  setCors(req, res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed.' });

  const cfg = resolveResendConfig();
  return res.status(200).json({
    ok: true,
    mailer: {
      configured: cfg.isConfigured,
      from: cfg.from,
      fromEmail: cfg.fromEmail,
      appUrl: cfg.appUrl,
    },
  });
};
