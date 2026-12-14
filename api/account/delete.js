import { handleAccountDeletion } from '../../functions/_lib/accountDeletion.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(204).end();
  }
  const request = new Request(`https://${req.headers.host || 'roster.pages.grezorea.com'}/api/account/delete`, {
    method: req.method,
    headers: {
      Authorization: req.headers.authorization || '',
      'Content-Type': 'application/json',
    },
    body: req.method === 'POST' ? JSON.stringify(req.body || {}) : undefined,
  });
  const response = await handleAccountDeletion({ request, env: process.env });
  const payload = await response.json().catch(() => ({}));
  return res.status(response.status).json(payload);
}
