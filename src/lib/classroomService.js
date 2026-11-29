import { isSupabaseConfigured, supabase } from './supabase';

async function getCurrentProfileRow() {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data: authData } = await supabase.auth.getUser().catch(() => ({ data: null }));
  if (!authData?.user) return null;
  const { data: prof } = await supabase
    .from('users_profile')
    .select('id, email, role, display_name')
    .eq('auth_uid', authData.user.id)
    .maybeSingle();
  return prof || null;
}

export async function fetchTeacherClassroomData() {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) {
    return { ready: false, enrollments: [], materials: [], tasks: [], submissions: [] };
  }
  const [enrRes, matRes, taskRes] = await Promise.all([
    supabase.from('subject_enrollments').select('*').eq('teacher_id', prof.id).order('created_at', { ascending: false }),
    supabase.from('subject_materials').select('*').eq('teacher_id', prof.id).order('created_at', { ascending: false }),
    supabase.from('classroom_tasks').select('*').eq('teacher_id', prof.id).order('created_at', { ascending: false }),
  ]);

  const err = enrRes.error || matRes.error || taskRes.error;
  if (err) {
    return { ready: false, error: err.message, enrollments: [], materials: [], tasks: [], submissions: [] };
  }

  const tasks = taskRes.data || [];
  let submissions = [];
  if (tasks.length > 0) {
    const subRes = await supabase
      .from('task_submissions')
      .select('*')
      .in('task_id', tasks.map((t) => t.id))
      .order('submitted_at', { ascending: false });
    if (!subRes.error) submissions = subRes.data || [];
  }

  return {
    ready: true,
    profile: prof,
    enrollments: enrRes.data || [],
    materials: matRes.data || [],
    tasks,
    submissions,
  };
}

export async function enrollStudentsInSubject({ folderId, studentEmails = [] }) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in with Supabase to enroll students.');
  const rows = [...new Set(studentEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))].map(
    (student_email) => ({
      teacher_id: prof.id,
      folder_id: folderId,
      student_email,
    }),
  );
  if (!rows.length) return [];
  const { data, error } = await supabase
    .from('subject_enrollments')
    .upsert(rows, { onConflict: 'folder_id,student_email' })
    .select('*');
  if (error) throw error;
  return data || [];
}

export async function unenrollStudentFromSubject(enrollmentId) {
  if (!supabase) return;
  const { error } = await supabase.from('subject_enrollments').delete().eq('id', enrollmentId);
  if (error) throw error;
}

export async function addSubjectMaterial({ folderId, title, description = '', resourceUrl = '', fileName = '' }) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in with Supabase to add course materials.');
  const { data, error } = await supabase
    .from('subject_materials')
    .insert({
      teacher_id: prof.id,
      folder_id: folderId,
      title: String(title || '').trim(),
      description: String(description || '').trim(),
      resource_url: String(resourceUrl || '').trim(),
      file_name: String(fileName || '').trim(),
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteSubjectMaterial(materialId) {
  if (!supabase) return;
  const { error } = await supabase.from('subject_materials').delete().eq('id', materialId);
  if (error) throw error;
}

export async function createClassroomTask({
  folderId = null,
  title,
  instructions = '',
  attachmentUrl = '',
  dueAt = null,
  maxPoints = 100,
  targetType = 'subject',
  targetEmails = [],
  targetGroupIds = [],
}) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in with Supabase to create tasks.');
  const { data, error } = await supabase
    .from('classroom_tasks')
    .insert({
      teacher_id: prof.id,
      folder_id: folderId || null,
      title: String(title || '').trim(),
      instructions: String(instructions || '').trim(),
      attachment_url: String(attachmentUrl || '').trim(),
      due_at: dueAt || null,
      max_points: Number(maxPoints || 100),
      target_type: targetType,
      target_emails: targetEmails,
      target_group_ids: targetGroupIds,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteClassroomTask(taskId) {
  if (!supabase) return;
  const { error } = await supabase.from('classroom_tasks').delete().eq('id', taskId);
  if (error) throw error;
}

export async function gradeTaskSubmission({ submissionId, grade, feedback = '' }) {
  if (!supabase) throw new Error('Supabase is required.');
  const { data, error } = await supabase
    .from('task_submissions')
    .update({
      grade: grade === '' || grade === null ? null : Number(grade),
      feedback: String(feedback || '').trim(),
      status: 'graded',
      graded_at: new Date().toISOString(),
    })
    .eq('id', submissionId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function fetchStudentClassroomData() {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) {
    return { ready: false, subjects: [], materials: [], tasks: [], submissions: [] };
  }
  const email = String(prof.email || '').trim().toLowerCase();
  const [enrRes, matRes, taskRes, subRes] = await Promise.all([
    supabase.from('subject_enrollments').select('id, folder_id, created_at, folders(id, name)').ilike('student_email', email),
    supabase.from('subject_materials').select('*').order('created_at', { ascending: false }),
    supabase.from('classroom_tasks').select('*').order('created_at', { ascending: false }),
    supabase.from('task_submissions').select('*').ilike('student_email', email),
  ]);

  if (enrRes.error || matRes.error || taskRes.error || subRes.error) {
    return { ready: false, subjects: [], materials: [], tasks: [], submissions: [] };
  }

  const subjects = (enrRes.data || []).map((row) => ({
    enrollmentId: row.id,
    folderId: row.folder_id,
    name: row.folders?.name || 'Subject',
    enrolledAt: row.created_at,
  }));

  return {
    ready: true,
    profile: prof,
    subjects,
    materials: matRes.data || [],
    tasks: taskRes.data || [],
    submissions: subRes.data || [],
  };
}

export async function submitStudentTask({ taskId, submissionText = '', submissionUrl = '', fileName = '' }) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in with Supabase to submit tasks.');
  const { data, error } = await supabase
    .from('task_submissions')
    .upsert(
      {
        task_id: taskId,
        student_email: String(prof.email || '').trim().toLowerCase(),
        student_name: prof.display_name || prof.email || 'Student',
        submission_text: String(submissionText || '').trim(),
        submission_url: String(submissionUrl || '').trim(),
        file_name: String(fileName || '').trim(),
        status: 'submitted',
        submitted_at: new Date().toISOString(),
      },
      { onConflict: 'task_id,student_email' },
    )
    .select('*')
    .single();
  if (error) throw error;
  return data;
}
