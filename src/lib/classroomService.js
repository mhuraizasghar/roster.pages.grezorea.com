import { isSupabaseConfigured, supabase } from './supabase';
import { decompressGzipBlob } from './fileCompression';

const SUBJECT_MATERIAL_BUCKET = 'subject-materials';
const TASK_ATTACHMENT_BUCKET = 'task-attachments';

function taskAttachmentLocation(value) {
  const raw = String(value || '').trim();
  if (!raw || /^https?:\/\//i.test(raw) || raw.startsWith('data:')) return null;
  if (raw.startsWith('task-attachments:')) return { bucket: TASK_ATTACHMENT_BUCKET, path: raw.slice('task-attachments:'.length) };
  if (raw.startsWith('subject-materials:')) return { bucket: SUBJECT_MATERIAL_BUCKET, path: raw.slice('subject-materials:'.length) };
  return { bucket: SUBJECT_MATERIAL_BUCKET, path: raw };
}

async function addSignedMaterialLinks(rows = []) {
  return Promise.all(rows.map(async (row) => {
    const resourcePath = String(row.resource_url || '');
    if (!resourcePath || /^https?:\/\//i.test(resourcePath) || resourcePath.startsWith('data:')) return row;
    const { data, error } = await supabase.storage.from(SUBJECT_MATERIAL_BUCKET).createSignedUrl(resourcePath, 3600);
    if (error) throw error;
    return { ...row, resource_path: resourcePath, resource_url: data?.signedUrl || '' };
  }));
}

async function addSignedTaskLinks(rows = []) {
  return Promise.all(rows.map(async (row) => {
    const location = taskAttachmentLocation(row.attachment_url);
    if (!location) return row;
    const { data, error } = await supabase.storage.from(location.bucket).createSignedUrl(location.path, 3600);
    if (error) throw error;
    return { ...row, attachment_path: location.path, attachment_bucket: location.bucket, attachment_url: data?.signedUrl || '' };
  }));
}

export async function downloadTaskAttachment(task) {
  const path = String(task?.attachment_path || '');
  if (!path) {
    if (task?.attachment_url) window.open(task.attachment_url, '_blank', 'noopener,noreferrer');
    return;
  }
  const { data, error } = await supabase.storage.from(task.attachment_bucket || TASK_ATTACHMENT_BUCKET).createSignedUrl(path, 120);
  if (error) throw error;
  const response = await fetch(data.signedUrl);
  if (!response.ok) throw new Error('Could not download the assignment attachment.');
  let blob = await response.blob();
  if (task.attachment_is_compressed) blob = await decompressGzipBlob(blob, task.attachment_content_type || 'application/octet-stream');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = task.attachment_file_name || task.title || 'assignment-attachment';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function downloadSubjectMaterial(material) {
  const path = String(material?.resource_path || '');
  if (!path) {
    if (material?.resource_url) window.open(material.resource_url, '_blank', 'noopener,noreferrer');
    return;
  }
  const { data, error } = await supabase.storage.from(SUBJECT_MATERIAL_BUCKET).createSignedUrl(path, 120);
  if (error) throw error;
  const response = await fetch(data.signedUrl);
  if (!response.ok) throw new Error('Could not download this course file. Please try again.');
  let blob = await response.blob();
  if (material.is_compressed) blob = await decompressGzipBlob(blob, material.content_type || 'application/octet-stream');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = material.file_name || material.title || 'course-material';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function downloadTaskSubmission(submission) {
  const path = String(submission?.submission_storage_path || submission?.submissionStoragePath || '');
  if (!path) {
    if (submission?.submission_url) window.open(submission.submission_url, '_blank', 'noopener,noreferrer');
    return;
  }
  const { data, error } = await supabase.storage.from('task-submissions').createSignedUrl(path, 120);
  if (error) throw error;
  const response = await fetch(data.signedUrl);
  if (!response.ok) throw new Error('Could not download the submitted file.');
  let blob = await response.blob();
  if (submission.submission_compressed || submission.submissionCompressed) blob = await decompressGzipBlob(blob, submission.submission_content_type || submission.submissionContentType || 'application/octet-stream');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = submission.file_name || submission.fileName || 'student-submission';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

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
  const linkRes = await supabase
    .from('subject_group_links')
    .select('folder_id, group_id')
    .eq('teacher_id', prof.id);

  const err = enrRes.error || matRes.error || taskRes.error || linkRes.error;
  if (err) {
    return { ready: false, error: err.message, enrollments: [], materials: [], tasks: [], submissions: [] };
  }
  const materials = await addSignedMaterialLinks(matRes.data || []);

  let tasks = taskRes.data || [];
  if (tasks.length) {
    const overrideRes = await supabase.from('classroom_task_deadline_overrides').select('task_id,student_email,extended_due_at').in('task_id', tasks.map((task) => task.id));
    if (overrideRes.error) return { ready: false, error: overrideRes.error.message, enrollments: [], materials: [], tasks: [], submissions: [] };
    const overridesByTask = new Map();
    for (const row of overrideRes.data || []) {
      overridesByTask.set(row.task_id, { ...(overridesByTask.get(row.task_id) || {}), [String(row.student_email).toLowerCase()]: row.extended_due_at });
    }
    tasks = await addSignedTaskLinks(tasks.map((task) => ({ ...task, deadline_overrides: overridesByTask.get(task.id) || {} })));
  }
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
    materials,
    tasks,
    submissions,
    subjectGroupLinks: (linkRes.data || []).reduce((map, row) => {
      map[row.folder_id] ||= [];
      map[row.folder_id].push(row.group_id);
      return map;
    }, {}),
  };
}

export async function enrollStudentsInSubject({ folderId, studentEmails = [], notifyExisting = false }) {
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
  const emails = rows.map((row) => row.student_email);
  const { data: existingRows, error: existingError } = await supabase
    .from('subject_enrollments')
    .select('student_email')
    .eq('folder_id', folderId)
    .in('student_email', emails);
  if (existingError) throw existingError;
  const existing = new Set((existingRows || []).map((row) => String(row.student_email || '').toLowerCase()));
  const newEmails = emails.filter((email) => !existing.has(email));
  const { data, error } = await supabase
    .from('subject_enrollments')
    .upsert(rows, { onConflict: 'folder_id,student_email' })
    .select('*');
  if (error) throw error;
  const notifyEmails = notifyExisting ? emails : newEmails;
  let emailStatus = { sent: 0, failed: 0 };
  if (notifyEmails.length) {
    try {
      emailStatus = await notifyNewSubjectMembers({ folderId, emails: notifyEmails, profile: prof });
    } catch (notifyError) {
      console.warn('Subject enrollment email failed:', notifyError?.message || 'Unknown error');
      emailStatus = { sent: 0, failed: notifyEmails.length };
    }
  }
  const result = [...(data || [])];
  result.emailStatus = emailStatus;
  return result;
}

async function notifyNewSubjectMembers({ folderId, emails, profile }) {
  const sessionResult = await supabase.auth.getSession();
  const accessToken = sessionResult.data?.session?.access_token;
  let token = '';
  try { token = localStorage.getItem('eval.session.token') || ''; } catch {}
  if (!token) token = accessToken || '';
  if (!token) return;
  const [{ data: folder }, { data: rosterRows }] = await Promise.all([
    supabase.from('folders').select('name').eq('id', folderId).maybeSingle(),
    supabase.from('roster_entries').select('student_email,display_name').in('student_email', emails),
  ]);
  const recipientMap = new Map((rosterRows || []).map((row) => [String(row.student_email || '').toLowerCase(), row]));
  const recipients = emails.map((email) => recipientMap.get(email) || { student_email: email, display_name: 'Student' });
  let sent = 0;
  let failed = 0;
  for (let index = 0; index < recipients.length; index += 10) {
    const outcomes = await Promise.all(recipients.slice(index, index + 10).map(async (recipient) => {
      const response = await fetch('/api/mailer/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          to: recipient.student_email,
          template: 'subject-enrollment',
          data: {
            studentName: recipient.display_name || 'Student',
            teacherName: profile.display_name || profile.email || 'Instructor',
            subject: folder?.name || 'your subject',
          },
        }),
      });
      return response.ok;
    }).map((request) => request.catch(() => false)));
    sent += outcomes.filter(Boolean).length;
    failed += outcomes.length - outcomes.filter(Boolean).length;
  }
  return { sent, failed };
}

export async function unenrollStudentFromSubject(enrollmentId) {
  if (!supabase) return;
  const { error } = await supabase.from('subject_enrollments').delete().eq('id', enrollmentId);
  if (error) throw error;
}

export async function addSubjectMaterial({ folderId, title, description = '', resourceUrl = '', fileName = '', isCompressed = false, contentType = '' }) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in with Supabase to add course materials.');
  let storedResource = String(resourceUrl || '').trim();
  let uploadedPath = '';
  if (storedResource.startsWith('data:')) {
    const fileBlob = await fetch(storedResource).then((response) => response.blob());
    const cleanName = String(fileName || 'course-file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 140);
    uploadedPath = `${folderId}/${crypto.randomUUID()}-${cleanName}`;
    const { error: uploadError } = await supabase.storage.from(SUBJECT_MATERIAL_BUCKET).upload(uploadedPath, fileBlob, {
      contentType: isCompressed ? 'application/gzip' : (contentType || fileBlob.type || 'application/octet-stream'),
      cacheControl: '3600',
      upsert: false,
    });
    if (uploadError) throw uploadError;
    storedResource = uploadedPath;
  }
  const { data, error } = await supabase
    .from('subject_materials')
    .insert({
      teacher_id: prof.id,
      folder_id: folderId,
      title: String(title || '').trim(),
      description: String(description || '').trim(),
      resource_url: storedResource,
      file_name: String(fileName || '').trim(),
      is_compressed: Boolean(isCompressed && uploadedPath),
      content_type: String(contentType || '').trim(),
    })
    .select('*')
    .single();
  if (error) {
    if (uploadedPath) await supabase.storage.from(SUBJECT_MATERIAL_BUCKET).remove([uploadedPath]).catch(() => {});
    throw error;
  }
  if (uploadedPath) {
    const { data: signed, error: signedError } = await supabase.storage.from(SUBJECT_MATERIAL_BUCKET).createSignedUrl(uploadedPath, 3600);
    if (signedError) throw signedError;
    return { ...data, resource_path: uploadedPath, resource_url: signed?.signedUrl || '' };
  }
  return data;
}

export async function deleteSubjectMaterial(materialId) {
  if (!supabase) return;
  const { data: material, error: readError } = await supabase.from('subject_materials').select('resource_url').eq('id', materialId).maybeSingle();
  if (readError) throw readError;
  const { error } = await supabase.from('subject_materials').delete().eq('id', materialId);
  if (error) throw error;
  const path = String(material?.resource_url || '');
  if (path && !/^https?:\/\//i.test(path) && !path.startsWith('data:')) {
    const { error: storageError } = await supabase.storage.from(SUBJECT_MATERIAL_BUCKET).remove([path]);
    if (storageError) throw storageError;
  }
}

export async function createClassroomTask({
  folderId = null,
  libraryFolderId = undefined,
  title,
  instructions = '',
  attachmentUrl = '',
  attachmentFileDataUrl = '',
  attachmentFileName = '',
  attachmentIsCompressed = false,
  attachmentContentType = '',
  dueAt = null,
  maxPoints = 100,
  targetType = 'subject',
  targetEmails = [],
  targetGroupIds = [],
  submissionType = 'any',
  taskKind = 'assignment',
}) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in with Supabase to create tasks.');
  let storedAttachment = String(attachmentUrl || '').trim();
  const { data, error } = await supabase
    .from('classroom_tasks')
    .insert({
      teacher_id: prof.id,
      folder_id: folderId || null,
      library_folder_id: libraryFolderId === undefined ? (folderId || null) : (libraryFolderId || null),
      title: String(title || '').trim(),
      instructions: String(instructions || '').trim(),
      attachment_url: storedAttachment,
      attachment_file_name: '',
      attachment_is_compressed: false,
      attachment_content_type: '',
      due_at: dueAt || null,
      max_points: Number(maxPoints || 100),
      target_type: targetType,
      target_emails: targetEmails,
      target_group_ids: targetGroupIds,
      submission_type: ['text', 'file', 'link', 'any'].includes(submissionType) ? submissionType : 'any',
      task_kind: taskKind === 'lab_task' ? 'lab_task' : 'assignment',
    })
    .select('*')
    .single();
  if (error) throw error;
  let task = data;
  let uploadedPath = '';
  try {
    if (attachmentFileDataUrl) {
      const fileBlob = await fetch(attachmentFileDataUrl).then((response) => response.blob());
      const cleanName = String(attachmentFileName || 'assignment-file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 140);
      uploadedPath = `${task.id}/${crypto.randomUUID()}-${cleanName}`;
      const { error: uploadError } = await supabase.storage.from(TASK_ATTACHMENT_BUCKET).upload(uploadedPath, fileBlob, {
        contentType: attachmentIsCompressed ? 'application/gzip' : (attachmentContentType || fileBlob.type || 'application/octet-stream'),
        cacheControl: '3600',
        upsert: false,
      });
      if (uploadError) throw uploadError;
      const { data: updated, error: updateError } = await supabase.from('classroom_tasks').update({
        attachment_url: `task-attachments:${uploadedPath}`,
        attachment_file_name: String(attachmentFileName || '').trim(),
        attachment_is_compressed: Boolean(attachmentIsCompressed),
        attachment_content_type: String(attachmentContentType || '').trim(),
      }).eq('id', task.id).select('*').single();
      if (updateError) throw updateError;
      task = updated;
    }
  } catch (attachmentError) {
    if (uploadedPath) await supabase.storage.from(TASK_ATTACHMENT_BUCKET).remove([uploadedPath]).catch(() => {});
    await supabase.from('classroom_tasks').delete().eq('id', task.id).catch(() => {});
    throw attachmentError;
  }
  const emailStatus = await notifyClassroomTaskRecipients({ task, profile: prof }).catch(() => ({ sent: 0, failed: 0 }));
  return { ...task, emailStatus };
}

async function notifyClassroomTaskRecipients({ task, profile }) {
  const { data: sessionData } = await supabase.auth.getSession();
  let token = '';
  try { token = localStorage.getItem('eval.session.token') || ''; } catch {}
  if (!token) token = sessionData?.session?.access_token || '';
  if (!token) return { sent: 0, failed: 0 };

  let roster = [];
  if (task.target_type === 'subject' && task.folder_id) {
    const { data: enrollments, error } = await supabase.from('subject_enrollments').select('student_email').eq('teacher_id', profile.id).eq('folder_id', task.folder_id);
    if (error) throw error;
    const emails = (enrollments || []).map((row) => String(row.student_email || '').toLowerCase());
    if (emails.length) {
      const { data, error: rosterError } = await supabase.from('roster_entries').select('student_email,display_name').eq('teacher_id', profile.id).in('student_email', emails);
      if (rosterError) throw rosterError;
      roster = emails.map((email) => (data || []).find((row) => String(row.student_email || '').toLowerCase() === email) || { student_email: email, display_name: 'Student' });
    }
  } else {
    const { data, error } = await supabase.from('roster_entries').select('student_email,display_name,group_id').eq('teacher_id', profile.id);
    if (error) throw error;
    roster = (data || []).filter((row) => task.target_type === 'all_roster'
      || (task.target_type === 'students' && (task.target_emails || []).some((email) => String(email).toLowerCase() === String(row.student_email).toLowerCase()))
      || (task.target_type === 'groups' && (task.target_group_ids || []).includes(row.group_id)));
  }

  let sent = 0;
  let failed = 0;
  for (let index = 0; index < roster.length; index += 10) {
    const outcomes = await Promise.all(roster.slice(index, index + 10).map(async (student) => {
      const response = await fetch('/api/mailer/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          to: student.student_email,
          template: 'classroom-task-published',
          data: {
            studentName: student.display_name || 'Student',
            teacherName: profile.display_name || profile.email || 'Instructor',
            title: task.title,
            kind: task.task_kind === 'lab_task' ? 'lab task' : 'assignment',
            dueAt: task.due_at || '',
          },
        }),
      });
      return response.ok;
    }).map((request) => request.catch(() => false)));
    sent += outcomes.filter(Boolean).length;
    failed += outcomes.length - outcomes.filter(Boolean).length;
  }
  return { sent, failed };
}

export async function deleteClassroomTask(taskId) {
  if (!supabase) return;
  const { data: task, error: readError } = await supabase.from('classroom_tasks').select('attachment_url').eq('id', taskId).maybeSingle();
  if (readError) throw readError;
  const location = taskAttachmentLocation(task?.attachment_url);
  if (location) {
    const { error: storageError } = await supabase.storage.from(location.bucket).remove([location.path]);
    if (storageError) throw storageError;
  }
  const { error } = await supabase.from('classroom_tasks').delete().eq('id', taskId);
  if (error) throw error;
}

export async function moveClassroomTaskInLibrary({ taskId, libraryFolderId = null, subjectFolderId = null }) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in to move assignments.');
  const { data: task, error: readError } = await supabase.from('classroom_tasks').select('*').eq('id', taskId).eq('teacher_id', prof.id).maybeSingle();
  if (readError) throw readError;
  if (!task) throw new Error('Assignment not found.');
  const patch = { library_folder_id: libraryFolderId || null };
  const isNewSubjectAssignment = Boolean(subjectFolderId && (task.target_type !== 'subject' || task.folder_id !== subjectFolderId));
  if (subjectFolderId) {
    patch.folder_id = subjectFolderId;
    patch.target_type = 'subject';
    patch.target_emails = [];
    patch.target_group_ids = [];
  }
  const { data, error } = await supabase.from('classroom_tasks').update(patch).eq('id', taskId).eq('teacher_id', prof.id).select('*').single();
  if (error) throw error;
  const emailStatus = isNewSubjectAssignment
    ? await notifyClassroomTaskRecipients({ task: data, profile: prof }).catch(() => ({ sent: 0, failed: 0 }))
    : { sent: 0, failed: 0 };
  return { ...data, emailStatus, assignedToSubject: Boolean(subjectFolderId) };
}

export async function assignClassroomTask({ taskId, targetType, subjectFolderId = null, targetEmails = [], targetGroupIds = [] }) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in to assign this task.');
  const { data: task, error: readError } = await supabase.from('classroom_tasks').select('id,teacher_id').eq('id', taskId).eq('teacher_id', prof.id).maybeSingle();
  if (readError) throw readError;
  if (!task) throw new Error('Assignment not found.');
  if (targetType === 'subject' && !subjectFolderId) throw new Error('Choose a subject.');
  if (targetType === 'groups' && !targetGroupIds.length) throw new Error('Choose at least one group.');
  if (targetType === 'students' && !targetEmails.length) throw new Error('Choose at least one student.');

  const { data, error } = await supabase.from('classroom_tasks').update({
    target_type: targetType,
    folder_id: targetType === 'subject' ? subjectFolderId : null,
    target_emails: targetType === 'students' ? targetEmails.map((email) => String(email).trim().toLowerCase()) : [],
    target_group_ids: targetType === 'groups' ? targetGroupIds : [],
  }).eq('id', taskId).eq('teacher_id', prof.id).select('*').single();
  if (error) throw error;
  const emailStatus = await notifyClassroomTaskRecipients({ task: data, profile: prof }).catch(() => ({ sent: 0, failed: 0 }));
  return { ...data, emailStatus };
}

export async function extendClassroomTaskDeadline({ taskId, studentEmail, extendedDueAt }) {
  if (!supabase) throw new Error('Supabase is required.');
  const { data, error } = await supabase.rpc('roster_teacher_extend_classroom_task_deadline', {
    p_task_id: taskId,
    p_student_email: String(studentEmail || '').trim().toLowerCase(),
    p_extended_due_at: extendedDueAt || null,
  });
  if (error) throw error;
  return data;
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
  const [enrRes, matRes, taskRes, subRes, overrideRes] = await Promise.all([
    supabase.from('subject_enrollments').select('id, folder_id, created_at, folders(id, name)').ilike('student_email', email),
    supabase.from('subject_materials').select('*').order('created_at', { ascending: false }),
    supabase.from('classroom_tasks').select('*').order('created_at', { ascending: false }),
    supabase.from('task_submissions').select('*').ilike('student_email', email),
    supabase.from('classroom_task_deadline_overrides').select('task_id,extended_due_at').ilike('student_email', email),
  ]);

  if (enrRes.error || matRes.error || taskRes.error || subRes.error || overrideRes.error) {
    return { ready: false, subjects: [], materials: [], tasks: [], submissions: [] };
  }
  const materials = await addSignedMaterialLinks(matRes.data || []);
  const deadlineOverrides = new Map((overrideRes.data || []).map((row) => [row.task_id, row.extended_due_at]));
  const tasks = await addSignedTaskLinks((taskRes.data || []).map((task) => ({ ...task, effective_due_at: deadlineOverrides.get(task.id) || task.due_at })));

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
    materials,
    tasks,
    submissions: subRes.data || [],
  };
}

export async function submitStudentTask({
  taskId,
  submissionText = '',
  submissionUrl = '',
  fileName = '',
  fileDataUrl = '',
  fileCompressed = false,
  contentType = '',
}) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in with Supabase to submit tasks.');
  const { data: task, error: taskError } = await supabase
    .from('classroom_tasks')
    .select('id,submission_type,due_at')
    .eq('id', taskId)
    .maybeSingle();
  if (taskError) throw taskError;
  if (!task) throw new Error('This task is no longer available.');
  const { data: deadlineOverride, error: deadlineError } = await supabase.from('classroom_task_deadline_overrides')
    .select('extended_due_at').eq('task_id', taskId).ilike('student_email', String(prof.email || '').trim().toLowerCase()).maybeSingle();
  if (deadlineError) throw deadlineError;
  const effectiveDueAt = deadlineOverride?.extended_due_at || task.due_at;
  if (effectiveDueAt && Date.now() > new Date(effectiveDueAt).getTime()) throw new Error('The submission deadline has passed. Ask your teacher to extend it.');
  const submissionType = task.submission_type || 'any';
  if (submissionType === 'text' && !String(submissionText).trim()) throw new Error('Write your response before submitting.');
  if (submissionType === 'link' && !String(submissionUrl).trim()) throw new Error('Add your submission link first.');
  if (submissionType === 'file' && !fileDataUrl && !fileName && !submissionUrl) throw new Error('Attach a file before submitting.');
  const { data: oldSubmission, error: oldError } = await supabase
    .from('task_submissions')
    .select('submission_storage_path,submission_compressed,submission_content_type,file_name')
    .eq('task_id', taskId)
    .eq('student_email', String(prof.email || '').trim().toLowerCase())
    .maybeSingle();
  if (oldError) throw oldError;
  let storagePath = '';
  if (fileDataUrl) {
    const fileBlob = await fetch(fileDataUrl).then((response) => response.blob());
    const cleanName = String(fileName || 'student-submission').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 140);
    storagePath = `${taskId}/${prof.id}/${crypto.randomUUID()}-${cleanName}`;
    const { error: uploadError } = await supabase.storage.from('task-submissions').upload(storagePath, fileBlob, {
      contentType: fileCompressed ? 'application/gzip' : (contentType || fileBlob.type || 'application/octet-stream'),
      cacheControl: '3600',
      upsert: false,
    });
    if (uploadError) throw uploadError;
  }
  if (!fileDataUrl) storagePath = String(oldSubmission?.submission_storage_path || '');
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
        submission_storage_path: storagePath,
        submission_compressed: storagePath ? (fileDataUrl ? Boolean(fileCompressed) : Boolean(oldSubmission?.submission_compressed)) : false,
        submission_content_type: storagePath ? (contentType || oldSubmission?.submission_content_type || '') : '',
        status: 'submitted',
        submitted_at: new Date().toISOString(),
      },
      { onConflict: 'task_id,student_email' },
    )
    .select('*')
    .single();
  if (error) {
    if (fileDataUrl && storagePath) await supabase.storage.from('task-submissions').remove([storagePath]).catch(() => {});
    throw error;
  }
  const oldPath = String(oldSubmission?.submission_storage_path || '');
  if (oldPath && oldPath !== storagePath) await supabase.storage.from('task-submissions').remove([oldPath]);
  return data;
}

export function getGroupDescendantIds(groups = [], rootGroupId) {
  if (!rootGroupId) return [];
  const result = new Set([rootGroupId]);
  let added = true;
  while (added) {
    added = false;
    for (const g of groups) {
      if (g.parentId && result.has(g.parentId) && !result.has(g.id)) {
        result.add(g.id);
        added = true;
      }
    }
  }
  return [...result];
}

export async function fetchSubjectGroupLinks() {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) return {};
  const { data, error } = await supabase
    .from('subject_group_links')
    .select('folder_id, group_id')
    .eq('teacher_id', prof.id);
  if (error) throw error;
  return (data || []).reduce((map, row) => {
    map[row.folder_id] ||= [];
    map[row.folder_id].push(row.group_id);
    return map;
  }, {});
}

export async function linkGroupToSubject(folderId, groupId) {
  const prof = await getCurrentProfileRow();
  if (!prof || !supabase) throw new Error('Sign in with Supabase to link a group to a subject.');
  const { error } = await supabase
    .from('subject_group_links')
    .upsert({ teacher_id: prof.id, folder_id: folderId, group_id: groupId }, { onConflict: 'folder_id,group_id' });
  if (error) throw error;
}

export async function unlinkGroupFromSubject(folderId, groupId) {
  if (!supabase) throw new Error('Supabase is required to unlink a group.');
  const { error } = await supabase
    .from('subject_group_links')
    .delete()
    .eq('folder_id', folderId)
    .eq('group_id', groupId);
  if (error) throw error;
}

export async function enrollGroupInSubject({ folderId, groupId, groups = [], rosterEntries = [] }) {
  if (!folderId || !groupId) throw new Error('Select both a subject and a group.');
  await linkGroupToSubject(folderId, groupId);
  const groupIds = new Set(getGroupDescendantIds(groups, groupId));
  const emails = rosterEntries
    .filter((entry) => entry.groupId && groupIds.has(entry.groupId))
    .map((entry) => String(entry.studentEmail || entry.email || '').trim().toLowerCase())
    .filter(Boolean);
  if (!emails.length) return { enrolledCount: 0, linked: true };
  const rows = await enrollStudentsInSubject({ folderId, studentEmails: emails });
  return { enrolledCount: rows.length || emails.length, linked: true, emailStatus: rows.emailStatus || { sent: 0, failed: 0 } };
}

export async function syncGroupMembersToLinkedSubjects({ groupId, studentEmails = [], groups = [] }) {
  if (!groupId || !studentEmails.length || !isSupabaseConfigured || !supabase) return;
  const links = await fetchSubjectGroupLinks();
  const folderIds = Object.entries(links)
    .filter(([, linkedGroupIds]) => linkedGroupIds.some((gid) => getGroupDescendantIds(groups, gid).includes(groupId)))
    .map(([folderId]) => folderId);
  for (const folderId of folderIds) {
    try {
      await enrollStudentsInSubject({ folderId, studentEmails, notifyExisting: true });
    } catch {
      // Non-fatal auto-sync
    }
  }
}
