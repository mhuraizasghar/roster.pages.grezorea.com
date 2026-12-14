import { corsHeaders, normalizeEmail } from './mailer.js';

function serviceHeaders(serviceKey, extra = {}) {
  return { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, ...extra };
}

async function readRows(url, serviceKey) {
  const response = await fetch(url, { headers: serviceHeaders(serviceKey, { Accept: 'application/json' }) });
  if (response.status === 404 || response.status === 406) return [];
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    if (response.status === 400 && (/PGRST20[45]|does not exist|schema cache/i.test(`${detail.code || ''} ${detail.message || ''}`))) return [];
    throw new Error('Could not prepare account data for deletion.');
  }
  return response.json();
}

async function deleteRows(url, serviceKey) {
  const response = await fetch(url, { method: 'DELETE', headers: serviceHeaders(serviceKey, { Prefer: 'return=minimal' }) });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    if (response.status === 404 || /PGRST20[45]|does not exist|schema cache/i.test(`${detail.code || ''} ${detail.message || ''}`)) return;
    throw new Error('Could not remove all linked account records. Account deletion was stopped.');
  }
}

async function anonymizeStudentRoomReports(supabaseUrl, serviceKey, email) {
  for (let offset = 0; ; offset += 1000) {
    const response = await fetch(`${supabaseUrl}/rest/v1/roster_live_reports?select=id,payload&order=finished_at.desc`, {
      headers: serviceHeaders(serviceKey, { Accept: 'application/json', Range: `${offset}-${offset + 999}` }),
    });
    if (response.status === 404) return;
    if (!response.ok) throw new Error('Could not clean this student’s saved live results. Account deletion was stopped.');
    const reports = await response.json();
    for (const row of reports || []) {
      const report = row.payload || {};
      const oldRows = report.studentRows || [];
      const studentRows = oldRows.filter((student) => normalizeEmail(student.studentEmail) !== email);
      if (studentRows.length === oldRows.length) continue;
      const questionStats = (report.questionStats || []).map((stat) => {
        const correctCount = studentRows.filter((student) => student.answers?.some((answer) => answer.questionId === stat.questionId && answer.isCorrect)).length;
        return { ...stat, correctCount, accuracyPercent: studentRows.length ? Math.round(correctCount / studentRows.length * 100) : 0 };
      });
      const payload = { ...report, studentRows, questionStats, mostMissed: questionStats.filter((stat) => stat.accuracyPercent < 50).sort((a, b) => a.accuracyPercent - b.accuracyPercent) };
      const update = await fetch(`${supabaseUrl}/rest/v1/roster_live_reports?id=eq.${encodeURIComponent(row.id)}`, {
        method: 'PATCH',
        headers: serviceHeaders(serviceKey, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
        body: JSON.stringify({ payload }),
      });
      if (!update.ok) throw new Error('Could not clean this student’s saved live results. Account deletion was stopped.');
    }
    if (!reports || reports.length < 1000) break;
  }
}

function storagePathFrom(value, bucket) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (!raw.includes('://') && !raw.startsWith('/')) return raw;
  try {
    const url = new URL(raw, 'https://storage.invalid');
    const marker = `/object/`;
    const start = url.pathname.indexOf(marker);
    if (start < 0) return '';
    const parts = url.pathname.slice(start + marker.length).split('/');
    const bucketIndex = parts.indexOf(bucket);
    return bucketIndex >= 0 ? decodeURIComponent(parts.slice(bucketIndex + 1).join('/')) : '';
  } catch {
    return '';
  }
}

async function removeStorageObjects(supabaseUrl, serviceKey, bucket, paths) {
  const unique = [...new Set(paths.map((path) => String(path || '').trim()).filter(Boolean))];
  for (let index = 0; index < unique.length; index += 100) {
    const response = await fetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}`, {
      method: 'DELETE',
      headers: serviceHeaders(serviceKey, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: unique.slice(index, index + 100) }),
    });
    if (!response.ok) throw new Error(`Could not remove stored ${bucket} files. Account deletion was stopped.`);
  }
}

export async function handleAccountDeletion({ request, env }) {
  const headers = corsHeaders(request, 'POST, OPTIONS');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers });

  try {
    const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
    const anonKey = String(env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
    const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return Response.json({ error: 'Account deletion is not configured on the server.' }, { status: 503, headers });
    }

    const bearer = String(request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!bearer) return Response.json({ error: 'Sign in again before deleting your account.' }, { status: 401, headers });
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${bearer}` },
    });
    if (!authResponse.ok) return Response.json({ error: 'Your session is invalid. Sign in again and retry.' }, { status: 401, headers });
    const authUser = await authResponse.json();
    const email = normalizeEmail(authUser?.email);
    if (!authUser?.id || !email) return Response.json({ error: 'Could not verify the signed-in account.' }, { status: 401, headers });

    const body = await request.json().catch(() => ({}));
    if (normalizeEmail(body?.email) !== email || body?.confirmation !== 'DELETE MY ACCOUNT') {
      return Response.json({ error: 'Enter your account email and DELETE MY ACCOUNT to confirm.' }, { status: 400, headers });
    }

    const profiles = await readRows(`${supabaseUrl}/rest/v1/users_profile?auth_uid=eq.${encodeURIComponent(authUser.id)}&select=id,role&limit=1`, serviceKey);
    const profileId = profiles?.[0]?.id || '';
    const role = profiles?.[0]?.role || '';
    const materialPaths = [];
    const taskFilePaths = [];
    const taskAttachmentPaths = [];

    if (profileId && role === 'teacher') {
      const materials = await readRows(`${supabaseUrl}/rest/v1/subject_materials?teacher_id=eq.${encodeURIComponent(profileId)}&select=resource_url`, serviceKey);
      materialPaths.push(...(materials || []).map((row) => storagePathFrom(row.resource_url, 'subject-materials')));
      const tasks = await readRows(`${supabaseUrl}/rest/v1/classroom_tasks?teacher_id=eq.${encodeURIComponent(profileId)}&select=id,attachment_url`, serviceKey);
      const taskIds = (tasks || []).map((row) => row.id).filter(Boolean);
      for (const row of tasks || []) {
        const raw = String(row.attachment_url || '');
        if (raw.startsWith('task-attachments:')) taskAttachmentPaths.push(raw.slice('task-attachments:'.length));
        else if (raw.startsWith('subject-materials:')) materialPaths.push(raw.slice('subject-materials:'.length));
        else materialPaths.push(storagePathFrom(raw, 'subject-materials'));
      }
      for (let index = 0; index < taskIds.length; index += 100) {
        const batch = taskIds.slice(index, index + 100).join(',');
        const submissions = await readRows(`${supabaseUrl}/rest/v1/task_submissions?task_id=in.(${batch})&select=submission_storage_path`, serviceKey);
        taskFilePaths.push(...(submissions || []).map((row) => row.submission_storage_path));
      }
    } else if (profileId && role === 'student') {
      const submissions = await readRows(`${supabaseUrl}/rest/v1/task_submissions?student_email=ilike.${encodeURIComponent(email)}&select=submission_storage_path`, serviceKey);
      taskFilePaths.push(...(submissions || []).map((row) => row.submission_storage_path));
      await anonymizeStudentRoomReports(supabaseUrl, serviceKey, email);
    }

    await removeStorageObjects(supabaseUrl, serviceKey, 'subject-materials', materialPaths);
    await removeStorageObjects(supabaseUrl, serviceKey, 'task-attachments', taskAttachmentPaths);
    await removeStorageObjects(supabaseUrl, serviceKey, 'task-submissions', taskFilePaths);

    if (profileId && role === 'teacher') {
      const owner = encodeURIComponent(profileId);
      // Remove records with RESTRICT foreign keys before deleting the auth/profile row.
      await deleteRows(`${supabaseUrl}/rest/v1/assignments?teacher_id=eq.${owner}`, serviceKey);
      await deleteRows(`${supabaseUrl}/rest/v1/attempts?teacher_id=eq.${owner}`, serviceKey);
      await deleteRows(`${supabaseUrl}/rest/v1/rooms?teacher_id=eq.${owner}`, serviceKey);
      await deleteRows(`${supabaseUrl}/rest/v1/quiz_versions?owner_id=eq.${owner}`, serviceKey);
      await deleteRows(`${supabaseUrl}/rest/v1/roster_live_reports?teacher_id=eq.${owner}`, serviceKey);
      await deleteRows(`${supabaseUrl}/rest/v1/roster_live_rooms?teacher_id=eq.${owner}`, serviceKey);
    }

    if (profileId && role === 'student') {
      const encodedEmail = encodeURIComponent(email);
      await Promise.all([
        deleteRows(`${supabaseUrl}/rest/v1/task_submissions?student_email=ilike.${encodedEmail}`, serviceKey),
        deleteRows(`${supabaseUrl}/rest/v1/subject_enrollments?student_email=ilike.${encodedEmail}`, serviceKey),
        deleteRows(`${supabaseUrl}/rest/v1/roster_entries?student_email=ilike.${encodedEmail}`, serviceKey),
        deleteRows(`${supabaseUrl}/rest/v1/roster_live_participants?student_id=eq.${encodeURIComponent(profileId)}`, serviceKey),
        deleteRows(`${supabaseUrl}/rest/v1/roster_live_participants?student_email=ilike.${encodedEmail}`, serviceKey),
      ]);
    }

    const deleteResponse = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(authUser.id)}`, {
      method: 'DELETE',
      headers: serviceHeaders(serviceKey),
    });
    if (!deleteResponse.ok) {
      return Response.json({ error: 'Stored files were cleaned, but Supabase could not delete the account. Contact support before retrying.' }, { status: 502, headers });
    }
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    return Response.json({ error: error?.message || 'Could not delete this account.' }, { status: 500, headers });
  }
}
