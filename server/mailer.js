/**
 * Roster Transactional Mailer (Resend REST API)
 * Sends branded HTML & plain-text emails with the Roster logo and Night Bordeaux theme.
 */

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveMailerConfig(overrides = {}) {
  const apiKey =
    overrides.apiKey ??
    process.env.RESEND_API_KEY ??
    process.env.VITE_RESEND_API_KEY ??
    '';
  const fromEmail =
    overrides.fromEmail ??
    process.env.RESEND_EMAIL ??
    process.env.VITE_RESEND_EMAIL ??
    'noreply@grezorea.com';
  const appUrl = (
    overrides.appUrl ??
    process.env.PUBLIC_APP_URL ??
    'https://roster.pages.grezorea.com'
  ).replace(/\/+$/, '');

  const cleanKey = String(apiKey).trim();
  const isConfigured = Boolean(cleanKey) && !cleanKey.includes('[YOUR-');

  return {
    apiKey: cleanKey,
    from: `Roster <${String(fromEmail).trim()}>`,
    fromEmail: String(fromEmail).trim(),
    appUrl,
    isConfigured,
  };
}

function renderEmailLayout({ appUrl, eyebrow, heading, bodyHtml }) {
  const logoUrl = `${appUrl}/roster-logo.png`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f1ec;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0a0908;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f1ec;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#ffffff;border:1px solid #e6e1d8;border-radius:6px;overflow:hidden;">
          <tr>
            <td style="padding:20px 28px;background-color:#ffffff;border-bottom:1px solid #ece8e1;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <img src="${escapeHtml(logoUrl)}" alt="Roster" height="24" style="height:24px;width:auto;vertical-align:middle;display:inline-block;margin-right:8px;" />
                    <span style="font-size:17px;font-weight:700;letter-spacing:-0.02em;color:#0a0908;vertical-align:middle;">Roster</span>
                  </td>
                  <td align="right" style="vertical-align:middle;font-size:11px;color:#5e503f;letter-spacing:0.05em;text-transform:uppercase;">
                    ${escapeHtml(eyebrow)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;background-color:#ffffff;">
              <h1 style="margin:0 0 16px 0;font-size:18px;line-height:1.35;font-weight:600;color:#0a0908;">
                ${escapeHtml(heading)}
              </h1>
              <div style="font-size:14px;line-height:1.65;color:#2c2623;">
                ${bodyHtml}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background-color:#ffffff;border-top:1px solid #ece8e1;font-size:11px;line-height:1.5;color:#5e503f;">
              <p style="margin:0;white-space:nowrap;">
                Roster &middot;
                <a href="${escapeHtml(appUrl)}/student/login" style="color:#49111c;text-decoration:none;">Student Portal</a> &middot;
                <a href="${escapeHtml(appUrl)}/teacher/login" style="color:#49111c;text-decoration:none;">Instructor Portal</a> &middot;
                <a href="${escapeHtml(appUrl)}/support" style="color:#49111c;text-decoration:none;">Support</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function createMailer(options = {}) {
  const cfg = resolveMailerConfig(options);
  const enabled = options.enabled !== undefined ? Boolean(options.enabled) : cfg.isConfigured;

  async function send({ to, subject, html, text }) {
    if (!enabled || !cfg.isConfigured) {
      return { sent: false, skipped: true, reason: 'RESEND_API_KEY not configured' };
    }
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: cfg.from,
          to: Array.isArray(to) ? to : [to],
          subject,
          html,
          text,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        console.error('[Roster Mailer] Resend error:', response.status, data);
        return { sent: false, status: response.status, error: data.message || 'Resend rejected request' };
      }
      return { sent: true, id: data.id || null };
    } catch (err) {
      console.error('[Roster Mailer] Network failure:', err.message);
      return { sent: false, error: err.message };
    }
  }

  return {
    isConfigured: () => enabled && cfg.isConfigured,
    getStatus: () => ({
      configured: enabled && cfg.isConfigured,
      fromEmail: cfg.fromEmail,
      appUrl: cfg.appUrl,
    }),

    sendTeacherVerification({ to, displayName, token }) {
      const verifyUrl = `${cfg.appUrl}/teacher/login?verify=${encodeURIComponent(token)}`;
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: 'Email Verification',
        heading: 'Confirm your instructor account',
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(displayName)},</p>
          <p style="margin:0 0 18px 0;">Please confirm your email address to activate your Roster instructor workspace and begin managing student rosters and live classrooms. Click the button below to verify your account.</p>
          <a href="${escapeHtml(verifyUrl)}" style="display:inline-block;background-color:#49111c;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:6px;">Verify Email &amp; Sign In</a>
        `,
      });
      return send({
        to,
        subject: 'Verify your Roster instructor account',
        html,
        text: `Hello ${displayName},\n\nVerify your Roster instructor account: ${verifyUrl}\nToken: ${token}\n`,
      });
    },

    send,

    sendStudentInvitation({ to, studentName, teacherName, designation, subjects, institution, bio, groupName }) {
      const loginUrl = `${cfg.appUrl}/student/login?invite=1${to ? `&email=${encodeURIComponent(to)}` : ''}`;
      const metaParts = [designation, institution].filter(Boolean).join(', ');
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: 'Workspace Invitation',
        heading: `You were added to ${teacherName || 'your instructor'}'s workspace`,
        bodyHtml: `
          <p style="margin:0 0 14px 0;">Hello ${escapeHtml(studentName || 'Student')},</p>
          <p style="margin:0 0 14px 0;"><strong>${escapeHtml(teacherName || 'Your Instructor')}</strong>${metaParts ? ` (${escapeHtml(metaParts)})` : ''} has added your email to their <a href="${escapeHtml(cfg.appUrl)}" style="color:#49111c;text-decoration:none;font-weight:500;">Roster</a> classroom workspace${groupName ? ` under the <strong>${escapeHtml(groupName)}</strong> group` : ''}${subjects ? ` for <strong>${escapeHtml(subjects)}</strong>` : ''}.</p>
          <p style="margin:0 0 18px 0;">Sign in to the <a href="${escapeHtml(loginUrl)}" style="color:#49111c;text-decoration:none;font-weight:500;">Student Portal</a> using your email address or Google account to view your assignments and live classroom sessions.</p>
          <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background-color:#49111c;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:6px;">Sign In to Student Portal</a>
        `,
      });
      return send({
        to,
        subject: `${teacherName || 'Your Instructor'} added you to Roster`,
        html,
        text: `Hello ${studentName || 'Student'},\n\n${teacherName || 'Your Instructor'} added you to their Roster workspace.\nSign in at: ${loginUrl}\n`,
      });
    },

    sendStudentOtp({ to, code }) {
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: 'One-Time Verification Code',
        heading: 'Your Roster login code',
        bodyHtml: `
          <p style="margin:0 0 14px 0;">Enter this 6-digit verification code in Roster to complete your sign-in:</p>
          <div style="margin:18px 0;padding:18px 16px;text-align:center;background-color:#f2f4f3;font-family:monospace;font-size:30px;font-weight:700;letter-spacing:0.28em;color:#49111c;border-radius:6px;">
            ${escapeHtml(code)}
          </div>
          <p style="margin:0;font-size:12px;color:#5e503f;">This code expires in 10 minutes. If you did not request a sign-in code, you can ignore this email.</p>
        `,
      });
      return send({
        to,
        subject: `${code} is your Roster login verification code`,
        html,
        text: `Your Roster login verification code is: ${code}\nIt expires in 10 minutes.\n\nNever share this code with anyone.\n`,
      });
    },

    sendPasswordReset({ to, displayName, token }) {
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: 'Password Reset',
        heading: 'Reset your Roster password',
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(displayName || 'Instructor')},</p>
          <p style="margin:0 0 14px 0;">We received a request to reset the password for your Roster account. Enter the recovery code below on the Reset Password screen:</p>
          <div style="margin:18px 0;padding:18px 16px;text-align:center;background-color:#f2f4f3;font-family:monospace;font-size:26px;font-weight:700;letter-spacing:0.22em;color:#49111c;border-radius:6px;">
            ${escapeHtml(token)}
          </div>
          <p style="margin:0;font-size:12px;color:#5e503f;">This recovery code expires in 15 minutes. If you did not request a password reset, your current password remains unchanged.</p>
        `,
      });
      return send({
        to,
        subject: `${token} — Reset your Roster password`,
        html,
        text: `Hello ${displayName || 'Instructor'},\n\nYour Roster password recovery code is: ${token}\nIt expires in 15 minutes.\n\nIf you did not request a password reset, you can ignore this email.\n`,
      });
    },

    sendAttemptResult({ to, studentName, title, sourceLabel, score, maxScore, percent, attemptId, showAnswers }) {
      const reviewUrl = `${cfg.appUrl}/review/${encodeURIComponent(attemptId)}`;
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: `${sourceLabel} Result`,
        heading: `Assessment completed: ${title}`,
        bodyHtml: `
          <p style="margin:0 0 14px 0;">Hello ${escapeHtml(studentName || 'Student')},</p>
          <p style="margin:0 0 18px 0;">Your submission for <strong>${escapeHtml(title)}</strong> has been recorded with a score of <strong>${escapeHtml(score)} / ${escapeHtml(maxScore)} (${escapeHtml(percent)}%)</strong>. ${showAnswers ? 'Question breakdown and explanations are available in your student dashboard.' : 'Answer keys are hidden per instructor settings.'}</p>
          <a href="${escapeHtml(reviewUrl)}" style="display:inline-block;background-color:#49111c;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:6px;">View Submission Breakdown</a>
        `,
      });
      return send({
        to,
        subject: `Roster Result: ${title} (${percent}%)`,
        html,
        text: `Assessment completed: ${title}\nScore: ${score}/${maxScore} (${percent}%)\nView breakdown: ${reviewUrl}\n`,
      });
    },

    sendAssignmentPublished({ to, studentName, teacherName, title, subject, dueAt, assignmentId }) {
      const attemptUrl = `${cfg.appUrl}/attempt/${encodeURIComponent(assignmentId)}`;
      const dueLabel = dueAt ? new Date(dueAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'No due date';
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: 'New Assignment',
        heading: title,
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(studentName || 'Student')},</p>
          <p style="margin:0 0 18px 0;"><strong>${escapeHtml(teacherName)}</strong> assigned a new assessment${subject ? ` in <strong>${escapeHtml(subject)}</strong>` : ''} (due <strong>${escapeHtml(dueLabel)}</strong>). Open your <a href="${escapeHtml(attemptUrl)}" style="color:#49111c;text-decoration:none;font-weight:500;">assignment</a> using the button below to begin.</p>
          <a href="${escapeHtml(attemptUrl)}" style="display:inline-block;background-color:#49111c;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:6px;">Open Assignment</a>
        `,
      });
      return send({
        to,
        subject: `New Roster Assignment: ${title}`,
        html,
        text: `${teacherName} assigned "${title}" (${subject}).\nDue: ${dueLabel}\nStart here: ${attemptUrl}\n`,
      });
    },

    sendSubjectEnrollment({ to, studentName, teacherName, subject }) {
      const loginUrl = `${cfg.appUrl}/student/login`;
      const subjectName = subject || 'your subject';
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: 'Subject Enrollment',
        heading: `Welcome to ${subjectName}`,
        bodyHtml: `<p style="margin:0 0 12px 0;">Hello ${escapeHtml(studentName || 'Student')},</p><p style="margin:0 0 18px 0;"><strong>${escapeHtml(teacherName || 'Instructor')}</strong> enrolled you in <strong>${escapeHtml(subjectName)}</strong>. Sign in to your Student Portal to view course materials and assignments for this subject.</p><a href="${escapeHtml(loginUrl)}" style="display:inline-block;background-color:#49111c;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:6px;">Open Student Portal</a>`,
      });
      return send({ to, subject: `You are enrolled in ${subjectName} on Roster`, html, text: `${teacherName || 'Instructor'} enrolled you in ${subjectName}. Sign in at ${loginUrl} to view course materials and assignments.\n` });
    },

    sendClassroomTaskPublished({ to, studentName, teacherName, title, kind, dueAt }) {
      const loginUrl = `${cfg.appUrl}/student/login`;
      const taskKind = kind || 'assignment';
      const dueLabel = dueAt ? new Date(dueAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '';
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: 'New Coursework',
        heading: title || 'New coursework',
        bodyHtml: `<p style="margin:0 0 12px 0;">Hello ${escapeHtml(studentName || 'Student')},</p><p style="margin:0 0 18px 0;"><strong>${escapeHtml(teacherName || 'Instructor')}</strong> posted a new ${escapeHtml(taskKind)}: <strong>${escapeHtml(title || 'New coursework')}</strong>${dueLabel ? `, due ${escapeHtml(dueLabel)}` : ''}. Sign in to your Student Portal to read instructions and submit your work.</p><a href="${escapeHtml(loginUrl)}" style="display:inline-block;background-color:#49111c;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:6px;">Open Student Portal</a>`,
      });
      return send({ to, subject: `${title || 'New coursework'} - New ${taskKind} in Roster`, html, text: `${teacherName || 'Instructor'} posted ${taskKind}: ${title || 'New coursework'}.${dueLabel ? ` Due: ${dueLabel}.` : ''}\nSign in at ${loginUrl} to read instructions and submit your work.\n` });
    },

    sendGradeUpdated({ to, studentName, title, score, maxScore, percent, attemptId }) {
      const reviewUrl = `${cfg.appUrl}/review/${encodeURIComponent(attemptId)}`;
      const html = renderEmailLayout({
        appUrl: cfg.appUrl,
        eyebrow: 'Grade Updated',
        heading: `Updated grade for ${title}`,
        bodyHtml: `
          <p style="margin:0 0 12px 0;">Hello ${escapeHtml(studentName || 'Student')},</p>
          <p style="margin:0 0 18px 0;">Your instructor updated the grading on your submission for <strong>${escapeHtml(title)}</strong> to <strong>${escapeHtml(score)} / ${escapeHtml(maxScore)} (${escapeHtml(percent)}%)</strong>. Use the button below to review your updated grade.</p>
          <a href="${escapeHtml(reviewUrl)}" style="display:inline-block;background-color:#49111c;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:6px;">Review Updated Grade</a>
        `,
      });
      return send({
        to,
        subject: `Updated Roster Grade: ${title} (${percent}%)`,
        html,
        text: `Your grade for "${title}" was updated to ${score}/${maxScore} (${percent}%).\nReview: ${reviewUrl}\n`,
      });
    },
  };
}
