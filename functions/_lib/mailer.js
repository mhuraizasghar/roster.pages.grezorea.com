export function corsHeaders(request, methods = 'POST, OPTIONS') {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };
}

export function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveResendConfig(env = {}) {
  const apiKey = String(env.RESEND_API_KEY || env.VITE_RESEND_API_KEY || '').trim();
  const fromEmail = String(env.RESEND_EMAIL || env.VITE_RESEND_EMAIL || 'noreply@grezorea.com').trim();
  const appUrl = String(env.PUBLIC_APP_URL || 'https://roster.pages.grezorea.com').replace(/\/+$/, '');
  const isConfigured = Boolean(apiKey) && !apiKey.includes('[YOUR-');
  return {
    apiKey,
    fromEmail,
    from: `Roster <${fromEmail}>`,
    appUrl,
    isConfigured,
  };
}

export function renderEmailLayout({ appUrl, eyebrow, heading, bodyHtml, footerNote }) {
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
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#ffffff;border-radius:0;">
          <tr>
            <td style="padding:24px 28px 16px 28px;background-color:#49111c;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <img src="${escapeHtml(logoUrl)}" alt="Roster" height="28" style="height:28px;width:auto;vertical-align:middle;display:inline-block;margin-right:10px;border-radius:0;" />
                    <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#f2f4f3;vertical-align:middle;">Roster</span>
                  </td>
                  <td align="right" style="vertical-align:middle;font-size:11px;color:#d9d0c7;letter-spacing:0.06em;text-transform:uppercase;">
                    ${escapeHtml(eyebrow)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;background-color:#ffffff;">
              <h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;font-weight:600;color:#0a0908;">
                ${escapeHtml(heading)}
              </h1>
              <div style="font-size:14px;line-height:1.65;color:#2c2623;">
                ${bodyHtml}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 28px;background-color:#f8f7f6;font-size:12px;line-height:1.6;color:#5e503f;">
              <p style="margin:0 0 10px 0;">
                ${escapeHtml(footerNote || 'You received this email from Roster Classroom Assessment Platform because your email is registered with an instructor workspace.')}
              </p>
              <div style="font-size:11px;">
                <a href="${escapeHtml(appUrl)}/student/login" style="color:#49111c;text-decoration:underline;margin-right:14px;">Student Portal</a>
                <a href="${escapeHtml(appUrl)}/teacher/login" style="color:#49111c;text-decoration:underline;margin-right:14px;">Instructor Portal</a>
                <a href="${escapeHtml(appUrl)}" style="color:#49111c;text-decoration:underline;">Roster Home</a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildTemplateEmail({ template, data = {}, appUrl = 'https://roster.pages.grezorea.com' }) {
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
          <div style="margin:18px 0;padding:18px 16px;text-align:center;background-color:#f2f4f3;font-family:monospace;font-size:30px;font-weight:700;letter-spacing:0.28em;color:#49111c;border-radius:0;">
            ${escapeHtml(code)}
          </div>
          <p style="margin:0;font-size:12px;color:#5e503f;">This code expires in 10 minutes. If you did not request a sign-in code, you can ignore this email.</p>
        `,
        footerNote: 'Never share your verification code with anyone. You received this email because a Roster sign-in was requested for your address.',
      }),
      text: `Your Roster login verification code is: ${code}\nIt expires in 10 minutes.\n\nNever share this code with anyone.\n`,
    };
  }

  if (template === 'student-invitation') {
    const studentName = String(data.studentName || 'Student').trim();
    const teacherName = String(data.teacherName || 'Your Instructor').trim();
    const designation = String(data.designation || '').trim();
    const subjects = String(data.subjects || '').trim();
    const institution = String(data.institution || '').trim();
    const bio = String(data.bio || '').trim();
    const groupName = String(data.groupName || '').trim();
    const loginUrl = `${appUrl}/student/login`;
    return {
      subject: `${teacherName} added you to Roster`,
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'Workspace Invitation',
        heading: `You were added to ${teacherName}'s workspace`,
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(studentName)},</p>
          <p style="margin:0 0 14px 0;"><strong>${escapeHtml(teacherName)}</strong> has added you to their Roster classroom workspace${groupName ? ` (Group: <strong>${escapeHtml(groupName)}</strong>)` : ''}.</p>
          <div style="margin:16px 0;padding:16px;background-color:#f2f4f3;border-radius:0;">
            <div style="font-size:13px;font-weight:700;color:#0a0908;">${escapeHtml(teacherName)}</div>
            ${designation ? `<div style="font-size:12px;color:#5e503f;margin-top:2px;">${escapeHtml(designation)}${institution ? ` &middot; ${escapeHtml(institution)}` : ''}</div>` : (institution ? `<div style="font-size:12px;color:#5e503f;margin-top:2px;">${escapeHtml(institution)}</div>` : '')}
            ${subjects ? `<div style="font-size:12px;color:#2c2623;margin-top:8px;"><strong>Subjects:</strong> ${escapeHtml(subjects)}</div>` : ''}
            ${bio ? `<div style="font-size:12px;color:#5e503f;margin-top:6px;">${escapeHtml(bio)}</div>` : ''}
          </div>
          <p style="margin:0 0 16px 0;">Sign in to the Student Portal using your email address or Google account to view your assignments and live classrooms.</p>
          <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background-color:#49111c;color:#f2f4f3;text-decoration:none;font-size:13px;font-weight:600;padding:11px 20px;border-radius:0;">Sign In to Student Portal</a>
        `,
        footerNote: `You received this invitation because ${teacherName} added your email to their Roster student list.`,
      }),
      text: `Hello ${studentName},\n\n${teacherName}${designation ? ` (${designation})` : ''} added you to their Roster workspace.${subjects ? `\nSubjects: ${subjects}` : ''}${bio ? `\nInfo: ${bio}` : ''}\n\nSign in at: ${loginUrl}\n`,
    };
  }

  if (template === 'assignment-published') {
    const studentName = String(data.studentName || 'Student').trim();
    const teacherName = String(data.teacherName || 'Instructor').trim();
    const title = String(data.title || 'New Assignment').trim();
    const subject = String(data.subject || '').trim();
    const dueAt = data.dueAt ? String(data.dueAt) : '';
    const loginUrl = `${appUrl}/student/login`;
    return {
      subject: `${title} — New assignment in Roster`,
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'New Assignment',
        heading: title,
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(studentName)},</p>
          <p style="margin:0 0 14px 0;"><strong>${escapeHtml(teacherName)}</strong> published a new assessment${subject ? ` in <strong>${escapeHtml(subject)}</strong>` : ''}: <strong>${escapeHtml(title)}</strong>.</p>
          ${dueAt ? `<p style="margin:0 0 14px 0;font-size:13px;color:#5e503f;">Due: <strong style="color:#0a0908;">${escapeHtml(dueAt)}</strong></p>` : ''}
          <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background-color:#49111c;color:#f2f4f3;text-decoration:none;font-size:13px;font-weight:600;padding:11px 20px;border-radius:0;">Open Student Portal</a>
        `,
        footerNote: 'You received this notification because an assignment was published to your Roster group or email.',
      }),
      text: `Hello ${studentName},\n\n${teacherName} published "${title}".${dueAt ? `\nDue: ${dueAt}` : ''}\n\nSign in at: ${loginUrl}\n`,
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
          <div style="margin:18px 0;padding:18px 16px;text-align:center;background-color:#f2f4f3;font-family:monospace;font-size:26px;font-weight:700;letter-spacing:0.22em;color:#49111c;border-radius:0;">
            ${escapeHtml(code)}
          </div>
          <p style="margin:0;font-size:12px;color:#5e503f;">This recovery code expires in 15 minutes.</p>
        `,
        footerNote: 'If you did not request a password reset, your current password remains unchanged.',
      }),
      text: `Hello ${displayName},\n\nYour Roster password recovery code is: ${code}\nIt expires in 15 minutes.\n\nIf you did not request a password reset, you can ignore this email.\n`,
    };
  }

  if (template === 'login-success') {
    const displayName = String(data.displayName || 'User').trim();
    return {
      subject: 'Roster sign-in confirmed',
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'Sign-In Confirmed',
        heading: 'You signed in to Roster',
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(displayName)},</p>
          <p style="margin:0 0 12px 0;">Your email verification succeeded and your Roster session is now active.</p>
        `,
        footerNote: 'If this was not you, please contact your instructor or reset your credentials.',
      }),
      text: `Hello ${displayName},\n\nYour email verification succeeded and your Roster session is now active.\n`,
    };
  }

  if (template === 'workspace-transfer-sender-otp') {
    const code = String(data.code || '').trim();
    const toEmail = String(data.toEmail || '').trim();
    const fromName = String(data.fromName || 'Instructor').trim();
    return {
      subject: `${code} — Authorize Roster workspace transfer`,
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'Workspace Transfer Authorization',
        heading: 'Authorize your workspace transfer',
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(fromName)},</p>
          <p style="margin:0 0 12px 0;">You requested to transfer full ownership of your Roster workspace (library, quizzes, students, groups, assignments, and live rooms) to <strong>${escapeHtml(toEmail)}</strong>.</p>
          <p style="margin:0 0 8px 0;">Enter this 6-digit authorization OTP in <strong>Settings → Team &amp; Transfer</strong>:</p>
          <div style="margin:16px 0;padding:18px 16px;text-align:center;background-color:#f2f4f3;font-family:monospace;font-size:30px;font-weight:700;letter-spacing:0.28em;color:#49111c;border-radius:0;">
            ${escapeHtml(code)}
          </div>
          <p style="margin:0;font-size:12px;color:#5e503f;">Both you and ${escapeHtml(toEmail)} must verify your respective codes before ownership moves. Expires in 24 hours.</p>
        `,
        footerNote: 'If you did not initiate this transfer, cancel it immediately from your Roster Settings.',
      }),
      text: `Authorize your Roster workspace transfer to ${toEmail}.\nYour authorization OTP: ${code}\n`,
    };
  }

  if (template === 'workspace-transfer-recipient-invite') {
    const code = String(data.code || '').trim();
    const fromName = String(data.fromName || 'An Instructor').trim();
    const fromEmail = String(data.fromEmail || '').trim();
    const transferId = String(data.transferId || '').trim();
    const acceptUrl = `${appUrl}/teacher?tab=settings${transferId ? `&transfer=${encodeURIComponent(transferId)}` : ''}`;
    return {
      subject: `${fromName} wants to transfer a Roster workspace to you`,
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'Workspace Transfer Request',
        heading: 'Accept Roster workspace ownership',
        bodyHtml: `
          <p style="margin:0 0 12px 0;"><strong>${escapeHtml(fromName)}</strong> (${escapeHtml(fromEmail)}) has initiated a full Roster workspace transfer to your teacher account.</p>
          <p style="margin:0 0 8px 0;">Sign in to your Roster Teacher Workspace, open <strong>Settings → Team &amp; Transfer</strong>, and enter this acceptance OTP:</p>
          <div style="margin:16px 0;padding:18px 16px;text-align:center;background-color:#f2f4f3;font-family:monospace;font-size:30px;font-weight:700;letter-spacing:0.28em;color:#49111c;border-radius:0;">
            ${escapeHtml(code)}
          </div>
          <div style="margin:22px 0;">
            <a href="${escapeHtml(acceptUrl)}" style="display:inline-block;background-color:#49111c;color:#f2f4f3;text-decoration:none;font-size:13px;font-weight:600;padding:12px 22px;border-radius:0;">
              Review &amp; Accept Transfer
            </a>
          </div>
        `,
        footerNote: 'Transfer completes only after both the sender and you verify your cross-OTPs.',
      }),
      text: `${fromName} (${fromEmail}) wants to transfer a Roster workspace to you.\nAcceptance OTP: ${code}\nReview at: ${acceptUrl}\n`,
    };
  }

  if (template === 'workspace-transfer-complete') {
    const statusLabel = String(data.status || 'completed').trim();
    const fromEmail = String(data.fromEmail || '').trim();
    const toEmail = String(data.toEmail || '').trim();
    const workspaceUrl = `${appUrl}/teacher`;
    return {
      subject: `Roster workspace transfer ${statusLabel}`,
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'Workspace Transfer Update',
        heading: `Workspace transfer ${statusLabel}`,
        bodyHtml: `
          <p style="margin:0 0 12px 0;">The Roster workspace transfer from <strong>${escapeHtml(fromEmail)}</strong> to <strong>${escapeHtml(toEmail)}</strong> is now <strong>${escapeHtml(statusLabel)}</strong>.</p>
          <div style="margin:22px 0;">
            <a href="${escapeHtml(workspaceUrl)}" style="display:inline-block;background-color:#49111c;color:#f2f4f3;text-decoration:none;font-size:13px;font-weight:600;padding:12px 22px;border-radius:0;">
              Open Teacher Workspace
            </a>
          </div>
        `,
        footerNote: 'You received this notification because your account is part of this Roster workspace transfer.',
      }),
      text: `Roster workspace transfer from ${fromEmail} to ${toEmail} is now ${statusLabel}.\nOpen: ${workspaceUrl}\n`,
    };
  }

  if (template === 'workspace-collaborator-added') {
    const ownerName = String(data.ownerName || 'An Instructor').trim();
    const ownerEmail = String(data.ownerEmail || '').trim();
    const role = String(data.role || 'editor').trim();
    const workspaceUrl = `${appUrl}/teacher?tab=settings`;
    return {
      subject: `${ownerName} added you as a collaborator on Roster`,
      html: renderEmailLayout({
        appUrl,
        eyebrow: 'Team Collaboration',
        heading: 'You were added to a Roster workspace team',
        bodyHtml: `
          <p style="margin:0 0 12px 0;"><strong>${escapeHtml(ownerName)}</strong> (${escapeHtml(ownerEmail)}) added you as a <strong>${escapeHtml(role)}</strong> collaborator on their Roster workspace.</p>
          <div style="margin:22px 0;">
            <a href="${escapeHtml(workspaceUrl)}" style="display:inline-block;background-color:#49111c;color:#f2f4f3;text-decoration:none;font-size:13px;font-weight:600;padding:12px 22px;border-radius:0;">
              Open Workspace Settings
            </a>
          </div>
        `,
        footerNote: 'You received this invitation from Roster Classroom Assessment Platform.',
      }),
      text: `${ownerName} (${ownerEmail}) added you as a ${role} collaborator on Roster.\nOpen: ${workspaceUrl}\n`,
    };
  }

  return null;
}

export async function sendResendEmail(env, { to, subject, html, text }) {
  const cfg = resolveResendConfig(env);
  if (!cfg.isConfigured) {
    return { sent: false, skipped: true, reason: 'RESEND_API_KEY not configured' };
  }
  const postEmail = async (fromAddress) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: Array.isArray(to) ? to : [to],
        subject,
        html,
        text,
      }),
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  };

  let { response, data } = await postEmail(cfg.from);
  // Auto-fallback to verified root domain if a subdomain (e.g. pages.grezorea.com) is not verified in Resend
  if (!response.ok && response.status === 403 && /domain is not verified/i.test(data.message || '')) {
    const [localPart = 'noreply', domainPart = ''] = cfg.fromEmail.split('@');
    const domainParts = domainPart.split('.');
    if (domainParts.length > 2) {
      const rootDomain = domainParts.slice(-2).join('.');
      const fallbackFrom = `Roster <${localPart}@${rootDomain}>`;
      ({ response, data } = await postEmail(fallbackFrom));
      if (response.ok) return { sent: true, id: data.id || null, from: fallbackFrom };
    }
  }
  if (!response.ok) {
    return { sent: false, status: response.status, error: data.message || 'Resend rejected request' };
  }
  return { sent: true, id: data.id || null, from: cfg.from };
}

export function generateOtpCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

function base64UrlEncode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - base64.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function signHmac(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return base64UrlEncode(new Uint8Array(signature));
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createChallengeToken(secret, { email, code, purpose, ttlMs }) {
  const otpHash = await sha256Hex(`${purpose}:${email}:${code}`);
  const payload = {
    email,
    purpose,
    otpHash,
    exp: Date.now() + ttlMs,
    nonce: crypto.randomUUID(),
  };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await signHmac(secret, encoded);
  return `${encoded}.${signature}`;
}

export async function verifyChallengeToken(secret, token, { email, code, purpose }) {
  if (!secret || !token || !token.includes('.')) return false;
  const [encoded, suppliedSig] = token.split('.');
  const expectedSig = await signHmac(secret, encoded);
  if (suppliedSig !== expectedSig) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded)));
    if (payload.purpose !== purpose || payload.email !== email) return false;
    if (!payload.exp || Date.now() > payload.exp) return false;
    const expectedHash = await sha256Hex(`${purpose}:${email}:${code}`);
    return payload.otpHash === expectedHash;
  } catch {
    return false;
  }
}

export async function createSessionToken(secret, user) {
  const data = {
    sid: crypto.randomUUID(),
    sub: user.id,
    role: user.role,
    email: user.email,
    displayName: user.displayName || user.email.split('@')[0],
    institutionName: user.institutionName || '',
    avatarUrl: user.avatarUrl || '',
    authProvider: user.authProvider || 'otp',
    emailVerified: true,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(data)));
  const signature = await signHmac(secret, encoded);
  return `${encoded}.${signature}`;
}

export async function verifySessionToken(secret, token) {
  if (!secret || !token || !token.includes('.')) return null;
  const [encoded, suppliedSig] = token.split('.');
  const expectedSig = await signHmac(secret, encoded);
  if (suppliedSig !== expectedSig) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded)));
    if (!data.sid || !data.sub || !data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}
