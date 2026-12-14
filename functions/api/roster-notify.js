import {
  buildTemplateEmail,
  corsHeaders,
  isValidEmail,
  normalizeEmail,
  resolveResendConfig,
  sendResendEmail,
} from '../_lib/mailer.js';

export async function onRequest(context) {
  const { request, env } = context;
  const headers = corsHeaders(request, 'POST, OPTIONS');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers });

  const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  const cfg = resolveResendConfig(env);
  if (!supabaseUrl || !anonKey || !cfg.isConfigured) {
    return Response.json({ error: 'Assignment email service is not configured.' }, { status: 503, headers });
  }

  try {
    const body = await request.json();
    const accessToken = String(body?.accessToken || '');
    const assignmentId = String(body?.assignmentId || '');
    if (!accessToken || accessToken.length > 8192 || !/^[0-9a-f-]{36}$/i.test(assignmentId)) {
      return Response.json({ error: 'Sign in again to notify students.' }, { status: 401, headers });
    }

    const supabaseFetch = (resource) =>
      fetch(`${supabaseUrl}/rest/v1/${resource}`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      });

    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
    });
    if (!authResponse.ok) return Response.json({ error: 'Your session expired. Sign in again.' }, { status: 401, headers });
    const authUser = await authResponse.json();

    const profileResponse = await supabaseFetch(`users_profile?auth_uid=eq.${encodeURIComponent(authUser.id)}&select=id,role,display_name&limit=1`);
    if (!profileResponse.ok) return Response.json({ error: 'Instructor profile could not be verified.' }, { status: 403, headers });
    const [profile] = await profileResponse.json();
    if (!profile || profile.role !== 'teacher') {
      return Response.json({ error: 'Only the assignment instructor can send notifications.' }, { status: 403, headers });
    }

    const assignmentResponse = await supabaseFetch(`assignments?id=eq.${assignmentId}&teacher_id=eq.${profile.id}&select=id,title,target_type,target_emails,target_group_ids,subject_folder_id,due_at&limit=1`);
    if (!assignmentResponse.ok) return Response.json({ error: 'Assignment access could not be verified.' }, { status: 403, headers });
    const [assignment] = await assignmentResponse.json();
    if (!assignment) return Response.json({ error: 'Assignment not found.' }, { status: 404, headers });

    const rosterResponse = await supabaseFetch(`roster_entries?teacher_id=eq.${profile.id}&select=student_email,display_name,group_id&limit=500`);
    if (!rosterResponse.ok) return Response.json({ error: 'Roster access could not be verified.' }, { status: 403, headers });
    const roster = await rosterResponse.json();

    const targets = new Set((assignment.target_emails || []).map((e) => normalizeEmail(e)));
    const groupIds = new Set((assignment.target_group_ids || []).map(String));
    let matchingRecipients = roster.filter((entry) => {
      if (assignment.target_type === 'all_roster') return true;
      if (assignment.target_type === 'groups') return groupIds.has(String(entry.group_id));
      return targets.has(normalizeEmail(entry.student_email));
    });
    if (assignment.subject_folder_id) {
      const enrollmentResponse = await supabaseFetch(`subject_enrollments?teacher_id=eq.${encodeURIComponent(profile.id)}&folder_id=eq.${encodeURIComponent(assignment.subject_folder_id)}&select=student_email`);
      if (!enrollmentResponse.ok) return Response.json({ error: 'Subject enrollment could not be verified.' }, { status: 403, headers });
      const enrollments = await enrollmentResponse.json();
      const rosterByEmail = new Map(roster.map((entry) => [normalizeEmail(entry.student_email), entry]));
      matchingRecipients = (enrollments || [])
        .map((entry) => rosterByEmail.get(normalizeEmail(entry.student_email)) || { student_email: entry.student_email, display_name: 'Student', group_id: null })
        .filter((entry) => targets.has(normalizeEmail(entry.student_email)));
    }
    const recipients = matchingRecipients.slice(0, 500);
    if (!recipients.length) return Response.json({ sent: 0, failed: 0 }, { headers });

    let sent = 0;
    let failed = matchingRecipients.length - recipients.length;
    const dueLabel = assignment.due_at
      ? new Date(assignment.due_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
      : '';

    for (let i = 0; i < recipients.length; i += 10) {
      const outcomes = await Promise.all(
        recipients.slice(i, i + 10).map(async (recipient) => {
          const to = normalizeEmail(recipient.student_email);
          if (!isValidEmail(to)) return false;
          const emailPayload = buildTemplateEmail({
            template: 'assignment-published',
            data: {
              studentName: recipient.display_name || 'Student',
              teacherName: profile.display_name || 'Instructor',
              title: assignment.title,
              dueAt: dueLabel,
            },
            appUrl: cfg.appUrl,
          });
          const res = await sendResendEmail(env, { to, ...emailPayload }).catch(() => ({ sent: false }));
          return Boolean(res?.sent);
        }),
      );
      sent += outcomes.filter(Boolean).length;
      failed += outcomes.length - outcomes.filter(Boolean).length;
    }

    return Response.json({ sent, failed }, { headers });
  } catch (err) {
    return Response.json({ error: err?.message || 'Email delivery failed.' }, { status: 500, headers });
  }
}
