const crypto = require('node:crypto');

function setCors(req, res, methods = 'POST, OPTIONS') {
  const origin = req.headers.origin;
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveResendConfig() {
  const apiKey = String(process.env.RESEND_API_KEY || process.env.VITE_RESEND_API_KEY || '').trim();
  const fromEmail = String(process.env.RESEND_EMAIL || process.env.VITE_RESEND_EMAIL || 'noreply@pages.grezorea.com').trim();
  const appUrl = String(process.env.PUBLIC_APP_URL || 'https://roster.pages.grezorea.com').replace(/\/+$/, '');
  const isConfigured = Boolean(apiKey) && !apiKey.includes('[YOUR-');
  return { apiKey, fromEmail, from: `Roster <${fromEmail}>`, appUrl, isConfigured };
}

function renderEmailLayout({ appUrl, eyebrow, heading, bodyHtml, footerNote }) {
  const logoUrl = `${appUrl}/roster-logo.png`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f2f4f3;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0a0908;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f2f4f3;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#ffffff;border:1px solid #d9d0c7;border-radius:10px;overflow:hidden;">
          <tr>
            <td style="padding:24px 28px;border-bottom:1px solid #eae6e1;background-color:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <img src="${escapeHtml(logoUrl)}" alt="Roster" height="28" style="height:28px;width:auto;vertical-align:middle;display:inline-block;margin-right:10px;" />
                    <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#0a0908;vertical-align:middle;">Roster</span>
                  </td>
                  <td align="right" style="vertical-align:middle;font-size:11px;color:#5e503f;letter-spacing:0.06em;text-transform:uppercase;">
                    ${escapeHtml(eyebrow)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr><td style="height:3px;background-color:#49111c;font-size:0;line-height:0;">&nbsp;</td></tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;font-weight:600;color:#0a0908;">${escapeHtml(heading)}</h1>
              <div style="font-size:14px;line-height:1.65;color:#2c2623;">${bodyHtml}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background-color:#f8f7f6;border-top:1px solid #eae6e1;font-size:12px;line-height:1.5;color:#5e503f;">
              <div>${escapeHtml(footerNote || 'Sent by Roster Classroom Assessment Platform.')}</div>
              <div style="margin-top:4px;font-size:11px;color:#a9927d;">Roster &middot; ${escapeHtml(appUrl.replace(/^https?:\/\//, ''))}</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildTemplateEmail({ template, data = {}, appUrl = 'https://roster.pages.grezorea.com' }) {
  if (template === 'student-otp') {
    const code = String(data.code || '').trim();
    return {
      subject: `${code} is your Roster login verification code`,
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'One-Time Verification Code',
        heading: 'Your Roster login code',
        bodyHtml: `
          <p style="margin:0 0 14px 0;">Enter this 6-digit verification code in Roster to complete your sign-in:</p>
          <div style="margin:18px 0;padding:18px 16px;text-align:center;background-color:#f2f4f3;border:1px solid #d9d0c7;border-radius:8px;font-family:monospace;font-size:30px;font-weight:700;letter-spacing:0.28em;color:#49111c;">
            ${escapeHtml(code)}
          </div>
          <p style="margin:0;font-size:12px;color:#5e503f;">This code expires in 10 minutes. If you did not request a sign-in code, you can ignore this email.</p>
        `,
        footerNote: 'Never share your verification code with anyone.',
      }),
      text: `Your Roster login verification code is: ${code}\nIt expires in 10 minutes.\n\nNever share this code with anyone.\n`,
    };
  }
  if (template === 'password-reset') {
    const code = String(data.code || data.token || '').trim();
    const displayName = String(data.displayName || 'Instructor').trim();
    return {
      subject: `${code} — Reset your Roster password`,
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'Password Reset',
        heading: 'Reset your Roster password',
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(displayName)},</p>
          <p style="margin:0 0 14px 0;">We received a request to reset the password for your Roster account. Enter the recovery code below on the Reset Password screen:</p>
          <div style="margin:18px 0;padding:18px 16px;text-align:center;background-color:#f2f4f3;border:1px solid #d9d0c7;border-radius:8px;font-family:monospace;font-size:26px;font-weight:700;letter-spacing:0.22em;color:#49111c;">
            ${escapeHtml(code)}
          </div>
          <p style="margin:0;font-size:12px;color:#5e503f;">This recovery code expires in 15 minutes.</p>
        `,
        footerNote: 'If you did not request a password reset, your current password remains unchanged.',
      }),
      text: `Hello ${displayName},\n\nYour Roster password recovery code is: ${code}\nIt expires in 15 minutes.\n`,
    };
  }
  return null;
}

async function sendResendEmail({ to, subject, html, text }) {
  const cfg = resolveResendConfig();
  if (!cfg.isConfigured) {
    return { sent: false, skipped: true, reason: 'RESEND_API_KEY not configured' };
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: cfg.from, to: Array.isArray(to) ? to : [to], subject, html, text }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { sent: false, status: response.status, error: data.message || 'Resend rejected request' };
  }
  return { sent: true, id: data.id || null, from: cfg.from };
}

function generateOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createChallengeToken(secret, { email, code, purpose, ttlMs }) {
  const otpHash = sha256Hex(`${purpose}:${email}:${code}`);
  const encoded = Buffer.from(JSON.stringify({
    email,
    purpose,
    otpHash,
    exp: Date.now() + ttlMs,
    nonce: crypto.randomUUID(),
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyChallengeToken(secret, token, { email, code, purpose }) {
  if (!secret || !token || !token.includes('.')) return false;
  const [encoded, suppliedSig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (suppliedSig !== expectedSig) return false;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.purpose !== purpose || payload.email !== email) return false;
    if (!payload.exp || Date.now() > payload.exp) return false;
    return payload.otpHash === sha256Hex(`${purpose}:${email}:${code}`);
  } catch {
    return false;
  }
}

function createSessionToken(secret, user) {
  const payload = Buffer.from(JSON.stringify({
    sid: crypto.randomUUID(),
    sub: user.id,
    role: user.role,
    email: user.email,
    displayName: user.displayName || user.email.split('@')[0],
    institutionName: user.institutionName || '',
    authProvider: user.authProvider || 'otp',
    avatarUrl: user.avatarUrl || '',
    emailVerified: true,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(secret, token) {
  if (!secret || !token || !token.includes('.')) return null;
  const [encoded, suppliedSig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (suppliedSig !== expectedSig) return null;
  try {
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!data.sid || !data.sub || !data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

module.exports = {
  setCors,
  normalizeEmail,
  isValidEmail,
  resolveResendConfig,
  buildTemplateEmail,
  sendResendEmail,
  generateOtpCode,
  sha256Hex,
  createChallengeToken,
  verifyChallengeToken,
  createSessionToken,
  verifySessionToken,
};
