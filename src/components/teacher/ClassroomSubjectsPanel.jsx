import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FilePlus2,
  Paperclip,
  Plus,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  addSubjectMaterial,
  createClassroomTask,
  downloadTaskSubmission,
  downloadSubjectMaterial,
  deleteClassroomTask,
  deleteSubjectMaterial,
  downloadTaskAttachment,
  enrollGroupInSubject,
  enrollStudentsInSubject,
  fetchSubjectGroupLinks,
  fetchTeacherClassroomData,
  gradeTaskSubmission,
  extendClassroomTaskDeadline,
  unenrollStudentFromSubject,
  unlinkGroupFromSubject,
} from '../../lib/classroomService';
import { compressFileLossless, formatBytes } from '../../lib/fileCompression';
import { useToast } from '../Toast';

function toDateTimeLocal(value) {
  if (!value) return '';
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export default function ClassroomSubjectsPanel({ folders = [], rosterEntries = [], groups = [], initialFolderId = '', section = 'tasks' }) {
  const { showToast } = useToast();
  const [classroom, setClassroom] = useState({ ready: true, enrollments: [], materials: [], tasks: [], submissions: [], subjectGroupLinks: {} });
  const [loading, setLoading] = useState(true);
  const [selectedFolderId, setSelectedFolderId] = useState(initialFolderId || '');

  // Material form
  const [matTitle, setMatTitle] = useState('');
  const [matDesc, setMatDesc] = useState('');
  const [matUrl, setMatUrl] = useState('');
  const [matFileName, setMatFileName] = useState('');
  const [matIsCompressed, setMatIsCompressed] = useState(false);
  const [matContentType, setMatContentType] = useState('');
  const [matCompressionNote, setMatCompressionNote] = useState('');
  const [savingMat, setSavingMat] = useState(false);

  const handleMaterialFilePick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      showToast('Course files must be 50 MB or smaller.', 'warning');
      return;
    }
    try {
      const res = await compressFileLossless(file);
      setMatUrl(res.dataUrl);
      setMatFileName(res.fileName);
      setMatIsCompressed(res.compressed);
      setMatContentType(file.type || 'application/octet-stream');
      if (!matTitle.trim()) setMatTitle(res.fileName);
      setMatCompressionNote(
        res.compressed
          ? `${res.fileName}: compressed ${formatBytes(res.originalSize)} → ${formatBytes(res.compressedSize)} (${res.savedPercent}% saved, lossless)`
          : `${res.fileName}: ${formatBytes(res.originalSize)} ready`,
      );
    } catch (err) {
      showToast(err.message || 'Could not process file.', 'error');
    }
  };

  const handleTaskAttachmentPick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      showToast('Assignment attachments must be 50 MB or smaller.', 'warning');
      return;
    }
    try {
      const res = await compressFileLossless(file);
      setTaskAttachment({ ...res, contentType: file.type || 'application/octet-stream' });
    } catch (err) {
      showToast(err.message || 'Could not process the attachment.', 'error');
    }
  };

  // Task form
  const [taskTitle, setTaskTitle] = useState('');
  const [taskInstructions, setTaskInstructions] = useState('');
  const [taskDueAt, setTaskDueAt] = useState('');
  const [taskPoints, setTaskPoints] = useState(100);
  const [taskAttachmentUrl, setTaskAttachmentUrl] = useState('');
  const [taskAttachment, setTaskAttachment] = useState(null);
  const [taskSubmissionType, setTaskSubmissionType] = useState('any');
  const [taskKind, setTaskKind] = useState('assignment');
  const [savingTask, setSavingTask] = useState(false);

  // Enrollment
  const [enrollEmail, setEnrollEmail] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [selectedStudentEmails, setSelectedStudentEmails] = useState([]);
  const [studentPickerOpen, setStudentPickerOpen] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [groupLinksMap, setGroupLinksMap] = useState({});
  const [enrolling, setEnrolling] = useState(false);

  // Grading state keyed by submission id
  const [gradeInputs, setGradeInputs] = useState({});
  const [feedbackInputs, setFeedbackInputs] = useState({});
  const [gradingId, setGradingId] = useState(null);
  const [deadlineInputs, setDeadlineInputs] = useState({});
  const [savingDeadlineId, setSavingDeadlineId] = useState('');

  const subjectFolders = useMemo(() => {
    const subjects = folders.filter((f) => f.isSubject || !f.parentId);
    return subjects.length ? subjects : folders;
  }, [folders]);

  useEffect(() => {
    if (initialFolderId) {
      setSelectedFolderId(initialFolderId);
    } else if (!selectedFolderId && subjectFolders.length > 0) {
      setSelectedFolderId(subjectFolders[0].id);
    }
  }, [subjectFolders, selectedFolderId, initialFolderId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchTeacherClassroomData();
      setClassroom(res);
      setGroupLinksMap(res.subjectGroupLinks || {});
    } catch (err) {
      showToast(err.message || 'Could not load classroom data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const folderEnrollments = useMemo(
    () => classroom.enrollments.filter((e) => e.folder_id === selectedFolderId),
    [classroom.enrollments, selectedFolderId],
  );
  const folderMaterials = useMemo(
    () => classroom.materials.filter((m) => m.folder_id === selectedFolderId),
    [classroom.materials, selectedFolderId],
  );
  const folderTasks = useMemo(
    () => classroom.tasks.filter((t) => !selectedFolderId || t.folder_id === selectedFolderId || !t.folder_id),
    [classroom.tasks, selectedFolderId],
  );

  const handleEnrollOne = async (e) => {
    e.preventDefault();
    if (!selectedFolderId || !enrollEmail.trim()) return;
    setEnrolling(true);
    try {
      const rows = await enrollStudentsInSubject({ folderId: selectedFolderId, studentEmails: [enrollEmail] });
      setEnrollEmail('');
      showToast(rows.emailStatus?.failed ? 'Student enrolled, but the notification email could not be sent.' : 'Student enrolled in subject.');
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not enroll student.', 'error');
    } finally {
      setEnrolling(false);
    }
  };

  const handleEnrollAllRoster = async () => {
    if (!selectedFolderId || !rosterEntries.length) return;
    setEnrolling(true);
    try {
      await enrollStudentsInSubject({
        folderId: selectedFolderId,
        studentEmails: rosterEntries.map((r) => r.studentEmail || r.email),
      });
      showToast(`Enrolled ${rosterEntries.length} roster student(s) in this subject.`);
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not enroll roster.', 'error');
    } finally {
      setEnrolling(false);
    }
  };

  const handleEnrollGroup = async () => {
    if (!selectedFolderId || !selectedGroupId) return;
    setEnrolling(true);
    try {
      const res = await enrollGroupInSubject({
        folderId: selectedFolderId,
        groupId: selectedGroupId,
        groups,
        rosterEntries,
      });
      setGroupLinksMap((await fetchTeacherClassroomData()).subjectGroupLinks || {});
      const grpName = groups.find((g) => g.id === selectedGroupId)?.name || 'Group';
      showToast(`Assigned ${grpName} to subject (${res.enrolledCount} student(s) enrolled; future group members auto-enroll).${res.emailStatus?.failed ? ` ${res.emailStatus.failed} enrollment email(s) failed.` : ''}`, res.emailStatus?.failed ? 'warning' : 'success');
      setSelectedGroupId('');
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not enroll group.', 'error');
    } finally {
      setEnrolling(false);
    }
  };

  const handleEnrollSelectedStudents = async () => {
    if (!selectedFolderId || !selectedStudentEmails.length) return;
    setEnrolling(true);
    try {
      const rows = await enrollStudentsInSubject({ folderId: selectedFolderId, studentEmails: selectedStudentEmails });
      showToast(`Enrolled ${selectedStudentEmails.length} student(s) in this subject.${rows.emailStatus?.failed ? ` ${rows.emailStatus.failed} enrollment email(s) failed.` : ''}`, rows.emailStatus?.failed ? 'warning' : 'success');
      setSelectedStudentEmails([]);
      setStudentPickerOpen(false);
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not enroll selected students.', 'error');
    } finally {
      setEnrolling(false);
    }
  };

  const linkedGroupIds = useMemo(
    () => (Array.isArray(groupLinksMap[selectedFolderId]) ? groupLinksMap[selectedFolderId] : []),
    [groupLinksMap, selectedFolderId],
  );

  const filteredRosterForPicker = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return q
      ? rosterEntries.filter((r) => `${r.displayName || ''} ${r.studentEmail || r.email || ''}`.toLowerCase().includes(q))
      : rosterEntries;
  }, [rosterEntries, studentSearch]);

  const handleAddMaterial = async (e) => {
    e.preventDefault();
    if (!selectedFolderId || !matTitle.trim()) return;
    setSavingMat(true);
    try {
      await addSubjectMaterial({
        folderId: selectedFolderId,
        title: matTitle,
        description: matDesc,
        resourceUrl: matUrl,
        fileName: matFileName,
        isCompressed: matIsCompressed,
        contentType: matContentType,
      });
      setMatTitle('');
      setMatDesc('');
      setMatUrl('');
      setMatFileName('');
      setMatIsCompressed(false);
      setMatContentType('');
      showToast('Course material added.');
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not add material.', 'error');
    } finally {
      setSavingMat(false);
    }
  };

  const handleCreateTask = async (e) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setSavingTask(true);
    try {
      const task = await createClassroomTask({
        folderId: selectedFolderId || null,
        title: taskTitle,
        instructions: taskInstructions,
        attachmentUrl: taskAttachmentUrl,
        attachmentFileDataUrl: taskAttachment?.dataUrl || '',
        attachmentFileName: taskAttachment?.fileName || '',
        attachmentIsCompressed: Boolean(taskAttachment?.compressed),
        attachmentContentType: taskAttachment?.contentType || '',
        dueAt: taskDueAt ? new Date(taskDueAt).toISOString() : null,
        maxPoints: taskPoints,
        targetType: selectedFolderId ? 'subject' : 'all_roster',
        submissionType: taskSubmissionType,
        taskKind,
      });
      setTaskTitle('');
      setTaskInstructions('');
      setTaskDueAt('');
      setTaskAttachmentUrl('');
      setTaskAttachment(null);
      setTaskSubmissionType('any');
      setTaskKind('assignment');
      showToast(`Task published. ${task.emailStatus?.sent || 0} notification email(s) sent${task.emailStatus?.failed ? `; ${task.emailStatus.failed} failed` : ''}.`, task.emailStatus?.failed ? 'warning' : 'success');
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not create task.', 'error');
    } finally {
      setSavingTask(false);
    }
  };

  const handleGrade = async (sub) => {
    setGradingId(sub.id);
    try {
      const gradeVal = gradeInputs[sub.id] !== undefined ? gradeInputs[sub.id] : sub.grade;
      const fbVal = feedbackInputs[sub.id] !== undefined ? feedbackInputs[sub.id] : sub.feedback;
      await gradeTaskSubmission({ submissionId: sub.id, grade: gradeVal, feedback: fbVal });
      showToast(`Graded ${sub.student_name || sub.student_email}.`);
      loadData();
    } catch (err) {
      showToast(err.message || 'Could not save grade.', 'error');
    } finally {
      setGradingId(null);
    }
  };

  const handleExtendDeadline = async (task, studentEmail) => {
    const key = `${task.id}:${studentEmail.toLowerCase()}`;
    const value = deadlineInputs[key] || '';
    if (!value) {
      showToast('Choose the new deadline first.', 'warning');
      return;
    }
    setSavingDeadlineId(key);
    try {
      await extendClassroomTaskDeadline({ taskId: task.id, studentEmail, extendedDueAt: new Date(value).toISOString() });
      showToast(`Deadline extended for ${studentEmail}.`);
      await loadData();
    } catch (err) {
      showToast(err.message || 'Could not extend this deadline.', 'error');
    } finally {
      setSavingDeadlineId('');
    }
  };

  if (!loading && !classroom.ready) {
    return (
      <div className="eval-card p-5 text-xs space-y-2">
        <div className="font-semibold" style={{ color: 'var(--status-warn)' }}>
          Subject Classroom tables not initialized yet
        </div>
        <p style={{ color: 'var(--eval-muted)' }}>
          Run migrations <code>012_classroom_subjects_and_tasks.sql</code> and <code>014</code> through <code>017</code> in your Supabase SQL Editor to enable subject assignments, private files, and task submission formats.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Subject Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b" style={{ borderColor: 'var(--eval-border)' }}>
        <div className="flex items-center gap-2 text-xs">
          <BookOpen className="h-4 w-4" style={{ color: 'var(--eval-accent)' }} />
          <span className="font-semibold">Subject Classroom:</span>
          <select
            value={selectedFolderId}
            onChange={(e) => setSelectedFolderId(e.target.value)}
            className="eval-input h-10 w-full min-w-[12rem] max-w-sm px-3 text-sm rounded"
            aria-label="Choose a subject classroom"
          >
            {subjectFolders.length === 0 ? (
              <option value="">No subject folders yet</option>
            ) : (
              subjectFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))
            )}
          </select>
        </div>
        <div className="flex items-center gap-3 text-[11px]" style={{ color: 'var(--eval-muted)' }}>
          <span>{folderEnrollments.length} enrolled</span>
          <span>·</span>
          <span>{folderMaterials.length} materials</span>
          <span>·</span>
          <span>{folderTasks.length} tasks</span>
        </div>
      </div>

      {/* 1. Subject Enrollment */}
      <section className="eval-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold flex items-center gap-1.5">
            <Users className="h-4 w-4" style={{ color: 'var(--eval-accent)' }} />
            Enrolled Students &amp; Groups
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {rosterEntries.length > 0 && selectedFolderId && (
              <>
                <button
                  type="button"
                  onClick={() => setStudentPickerOpen((v) => !v)}
                  className="eval-btn-secondary h-7 px-2.5 text-[11px] rounded"
                >
                  {studentPickerOpen ? 'Hide Student Picker' : 'Select Students'}
                </button>
                <button
                  type="button"
                  disabled={enrolling}
                  onClick={handleEnrollAllRoster}
                  className="eval-btn-secondary h-7 px-2.5 text-[11px] rounded"
                >
                  Enroll All Roster ({rosterEntries.length})
                </button>
              </>
            )}
          </div>
        </div>

        {/* Assign Group to Subject */}
        {groups.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="eval-input h-11 w-full min-w-0 flex-1 text-sm rounded"
              aria-label="Assign group to subject"
            >
              <option value="">Assign a group to auto-enroll its students…</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={enrolling || !selectedFolderId || !selectedGroupId}
              onClick={handleEnrollGroup}
              className="eval-btn-secondary h-8 px-3 text-xs rounded shrink-0"
            >
              <Users className="h-3.5 w-3.5" /> Enroll Group
            </button>
          </div>
        )}

        {linkedGroupIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span style={{ color: 'var(--eval-muted)' }}>Linked groups (auto-enroll):</span>
            {linkedGroupIds.map((gid) => {
              const g = groups.find((item) => item.id === gid);
              if (!g) return null;
              return (
                <span
                  key={gid}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border"
                  style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}
                >
                  <span className="font-medium">{g.name}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await enrollGroupInSubject({ folderId: selectedFolderId, groupId: gid, groups, rosterEntries });
                      showToast(`Synced ${g.name} members.`);
                      loadData();
                    }}
                    className="text-[10px] underline hover:opacity-80"
                    style={{ color: 'var(--eval-accent)' }}
                  >
                    Sync
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await unlinkGroupFromSubject(selectedFolderId, gid);
                        setGroupLinksMap(await fetchSubjectGroupLinks());
                      } catch (err) {
                        showToast(err.message || 'Could not unlink group.', 'error');
                      }
                    }}
                    aria-label={`Unlink ${g.name}`}
                    className="hover:opacity-70"
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
        )}

        {/* Multi-select Student Picker */}
        {studentPickerOpen && rosterEntries.length > 0 && (
          <div className="p-3 rounded border space-y-2" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="search"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Search students by name or email…"
                className="eval-input h-7 flex-1 min-w-[180px] text-xs"
              />
              <button
                type="button"
                disabled={enrolling || !selectedStudentEmails.length}
                onClick={handleEnrollSelectedStudents}
                className="eval-btn-primary h-7 px-3 text-[11px] rounded"
              >
                Enroll Selected ({selectedStudentEmails.length})
              </button>
            </div>
            <div className="max-h-36 overflow-y-auto space-y-1">
              {filteredRosterForPicker.map((r) => {
                const em = String(r.studentEmail || r.email || '').trim().toLowerCase();
                if (!em) return null;
                const checked = selectedStudentEmails.includes(em);
                return (
                  <label key={r.id || em} className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedStudentEmails((prev) =>
                          prev.includes(em) ? prev.filter((x) => x !== em) : [...prev, em],
                        )
                      }
                    />
                    <span className="font-medium">{r.displayName || em}</span>
                    <span className="font-mono text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                      ({em})
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <form onSubmit={handleEnrollOne} className="flex flex-col sm:flex-row gap-2">
          <input
            type="email"
            list="roster-student-emails"
            value={enrollEmail}
            onChange={(e) => setEnrollEmail(e.target.value)}
            placeholder="Student email from roster…"
            className="eval-input h-8 flex-1 text-xs rounded"
            required
          />
          <datalist id="roster-student-emails">
            {rosterEntries.map((r) => (
              <option key={r.id} value={r.studentEmail || r.email}>
                {r.displayName || r.studentEmail || r.email}
              </option>
            ))}
          </datalist>
          <button type="submit" disabled={enrolling || !selectedFolderId} className="eval-btn-primary h-8 px-3 text-xs rounded shrink-0">
            <UserPlus className="h-3.5 w-3.5" /> Enroll Student
          </button>
        </form>

        {folderEnrollments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {folderEnrollments.map((enr) => (
              <span
                key={enr.id}
                className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] border rounded"
                style={{ borderColor: 'var(--eval-border)' }}
              >
                {enr.student_email}
                <button
                  type="button"
                  onClick={async () => {
                    await unenrollStudentFromSubject(enr.id);
                    loadData();
                  }}
                  aria-label={`Remove ${enr.student_email}`}
                  className="hover:opacity-70"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {section === 'materials' && <section className="eval-card p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-1.5">
            <FilePlus2 className="h-4 w-4" style={{ color: 'var(--eval-accent)' }} />
            Course Materials &amp; Files
          </h3>
          <p className="mt-1 text-xs" style={{ color: 'var(--eval-muted)' }}>Upload and manage notes, slides, documents, and other files for this subject. Enrolled students can access these materials.</p>
        </div>

        <form onSubmit={handleAddMaterial} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="text"
            value={matTitle}
            onChange={(e) => setMatTitle(e.target.value)}
            placeholder="Material title (e.g. Week 1 Slides / Notes)"
            className="eval-input h-8 text-xs rounded"
            required
          />
          <input
            type="text"
            value={matUrl}
            onChange={(e) => setMatUrl(e.target.value)}
            placeholder="Resource / Drive / PDF link (optional)"
            className="eval-input h-8 text-xs rounded"
          />
          <input
            type="text"
            value={matDesc}
            onChange={(e) => setMatDesc(e.target.value)}
            placeholder="Short description or topic notes (optional)"
            className="eval-input h-8 text-xs rounded sm:col-span-2"
          />
          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="eval-btn-secondary h-8 px-3 text-xs rounded cursor-pointer">
                <Paperclip className="h-3.5 w-3.5" /> Attach File (Auto-Compress)
                <input type="file" className="sr-only" onChange={handleMaterialFilePick} />
              </label>
              {matCompressionNote && (
                <span className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                  {matCompressionNote}
                </span>
              )}
            </div>
            <button type="submit" disabled={savingMat || !selectedFolderId} className="eval-btn-primary h-8 px-3 text-xs rounded">
              <Plus className="h-3.5 w-3.5" /> {savingMat ? 'Adding…' : 'Post Material'}
            </button>
          </div>
        </form>

        {folderMaterials.length > 0 && (
          <div className="divide-y border rounded" style={{ borderColor: 'var(--eval-border)' }}>
            {folderMaterials.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium truncate">{m.title}</div>
                  {m.description && (
                    <div className="text-[11px] truncate" style={{ color: 'var(--eval-muted)' }}>
                      {m.description}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {m.resource_url && (
                    <button
                      type="button"
                      onClick={async () => { try { await downloadSubjectMaterial(m); } catch (err) { showToast(err.message || 'Could not open course file.', 'error'); } }}
                      className="inline-flex items-center gap-1 text-[11px] underline"
                      style={{ color: 'var(--eval-accent)' }}
                    >
                      Open <ExternalLink className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteSubjectMaterial(m.id);
                      loadData();
                    }}
                    className="eval-btn-ghost h-7 px-1.5"
                    aria-label="Delete material"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>}

      {/* 3. Task Assignments & Student Submissions */}
      {section === 'tasks' && <section className="eval-card p-4 space-y-4">
        <h3 className="text-sm font-semibold flex items-center gap-1.5">
          <ClipboardList className="h-4 w-4" style={{ color: 'var(--eval-accent)' }} />
          Assignments &amp; Lab Tasks <span className="font-normal" style={{ color: 'var(--eval-muted)' }}>(separate from quizzes)</span>
        </h3>
        <p className="-mt-2 text-xs" style={{ color: 'var(--eval-muted)' }}>Create work for this subject. Enrolled students are notified by email and can submit text, a link, or a file. Upload shared reference files under Course Materials.</p>

        <form onSubmit={handleCreateTask} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <select value={taskKind} onChange={(e) => setTaskKind(e.target.value)} className="eval-input h-10 text-sm rounded sm:col-span-3" aria-label="Work type">
            <option value="assignment">Assignment</option>
            <option value="lab_task">Lab task</option>
          </select>
          <input
            type="text"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
            placeholder="Task title (e.g. Lab 2 Report Submission)"
            className="eval-input h-8 text-xs rounded sm:col-span-2"
            required
          />
          <input
            type="number"
            min={1}
            value={taskPoints}
            onChange={(e) => setTaskPoints(e.target.value)}
            placeholder="Max points"
            className="eval-input h-8 text-xs rounded"
          />
          <textarea
            rows={2}
            value={taskInstructions}
            onChange={(e) => setTaskInstructions(e.target.value)}
            placeholder="Instructions for students…"
            className="eval-input text-xs rounded sm:col-span-3"
          />
          <select
            value={taskSubmissionType}
            onChange={(e) => setTaskSubmissionType(e.target.value)}
            className="eval-input h-10 text-sm rounded sm:col-span-3"
            aria-label="Student submission format"
          >
            <option value="any">Student may submit text, a link, or a file</option>
            <option value="text">Text response only</option>
            <option value="link">Link only</option>
            <option value="file">File upload only</option>
          </select>
          <input
            type="url"
            value={taskAttachmentUrl}
            onChange={(e) => setTaskAttachmentUrl(e.target.value)}
            placeholder="Reference link (optional; upload files in Course Materials)"
            className="eval-input h-8 text-xs rounded sm:col-span-2"
          />
          <label className="eval-btn-secondary h-8 justify-center px-2 text-xs rounded cursor-pointer">
            <Paperclip className="h-3.5 w-3.5" /> {taskAttachment?.fileName || 'Attach PDF / Word file'}
            <input type="file" accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.ppt,.pptx,.xls,.xlsx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="sr-only" onChange={handleTaskAttachmentPick} />
          </label>
          <input
            type="datetime-local"
            value={taskDueAt}
            onChange={(e) => setTaskDueAt(e.target.value)}
            className="eval-input h-8 text-xs rounded"
          />
          <div className="sm:col-span-3 flex justify-end">
            <button type="submit" disabled={savingTask} className="eval-btn-primary h-8 px-3 text-xs rounded">
              <Plus className="h-3.5 w-3.5" /> {savingTask ? 'Publishing…' : 'Publish Task'}
            </button>
          </div>
        </form>

        {folderTasks.length > 0 && (
          <div className="space-y-3">
            {folderTasks.map((task) => {
              const subs = classroom.submissions.filter((s) => s.task_id === task.id);
              return (
                <div key={task.id} className="border rounded p-3 space-y-2.5 text-xs" style={{ borderColor: 'var(--eval-border)' }}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{task.title}</span>
                        <span className="eval-badge eval-badge-neutral text-[10px]">{task.task_kind === 'lab_task' ? 'Lab task' : 'Assignment'}</span>
                      </div>
                      {task.instructions && (
                        <p className="text-[11px] mt-0.5" style={{ color: 'var(--eval-muted)' }}>
                          {task.instructions}
                        </p>
                      )}
                      {task.attachment_url && (
                        task.attachment_path ? (
                          <button type="button" onClick={async () => { try { await downloadTaskAttachment(task); } catch (err) { showToast(err.message || 'Could not open assignment attachment.', 'error'); } }} className="mt-1 inline-flex items-center gap-1 text-[11px] underline" style={{ color: 'var(--eval-accent)' }}>
                            <Paperclip className="h-3 w-3" /> {task.attachment_file_name || 'Download attachment'}
                          </button>
                        ) : (
                          <a href={task.attachment_url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[11px] underline" style={{ color: 'var(--eval-accent)' }}><Paperclip className="h-3 w-3" />Reference file</a>
                        )
                      )}
                      <div className="text-[11px] mt-1" style={{ color: 'var(--eval-muted)' }}>
                        Max {task.max_points} pts
                        {task.due_at ? ` · Due ${new Date(task.due_at).toLocaleString()}` : ''}
                        {` · ${subs.length} submission${subs.length === 1 ? '' : 's'}`}
                        {` · ${task.submission_type || 'any'} response`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteClassroomTask(task.id);
                        loadData();
                      }}
                      className="eval-btn-ghost h-7 px-2 text-xs"
                      aria-label="Delete task"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <details className="border-t pt-2" style={{ borderColor: 'var(--eval-border)' }}>
                    <summary className="cursor-pointer text-[11px] font-medium">Extend deadlines for students</summary>
                    <div className="mt-2 divide-y" style={{ borderColor: 'var(--eval-border)' }}>
                      {folderEnrollments.map((enrollment) => {
                        const email = String(enrollment.student_email || '').toLowerCase();
                        const key = `${task.id}:${email}`;
                        const rosterStudent = rosterEntries.find((entry) => String(entry.studentEmail || entry.email || '').toLowerCase() === email);
                        const currentDue = task.deadline_overrides?.[email] || task.due_at;
                        return <div key={key} className="flex flex-wrap items-center gap-2 py-2">
                          <span className="min-w-[150px] flex-1">{rosterStudent?.displayName || email}<span className="ml-1" style={{ color: 'var(--eval-muted)' }}>{currentDue ? `Due ${new Date(currentDue).toLocaleString()}` : 'No deadline'}</span></span>
                          <input type="datetime-local" min={toDateTimeLocal(new Date())} value={deadlineInputs[key] ?? toDateTimeLocal(currentDue)} onChange={(event) => setDeadlineInputs((previous) => ({ ...previous, [key]: event.target.value }))} className="eval-input h-8 w-52 px-2 py-0 text-[11px]" aria-label={`New deadline for ${email}`} />
                          <button type="button" disabled={savingDeadlineId === key} onClick={() => handleExtendDeadline(task, email)} className="eval-btn-secondary h-8 px-2.5 text-[11px]">{savingDeadlineId === key ? 'Saving…' : 'Save deadline'}</button>
                        </div>;
                      })}
                      {folderEnrollments.length === 0 && <p className="py-2 text-[11px]" style={{ color: 'var(--eval-muted)' }}>Enroll students in this subject to manage individual deadlines.</p>}
                    </div>
                  </details>

                  {subs.length > 0 && (
                    <div className="divide-y border-t pt-2 space-y-2" style={{ borderColor: 'var(--eval-border)' }}>
                      {subs.map((sub) => (
                        <div key={sub.id} className="pt-2 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">
                              {sub.student_name || sub.student_email}{' '}
                              <span style={{ color: 'var(--eval-muted)' }}>({sub.student_email})</span>
                            </span>
                            <span className="eval-badge eval-badge-neutral text-[10px] capitalize">
                              {sub.status}{sub.grade !== null && sub.grade !== undefined ? ` · ${sub.grade}/${task.max_points}` : ''}
                            </span>
                          </div>
                          {sub.submission_text && <p className="text-[11px]">{sub.submission_text}</p>}
                          {sub.submission_storage_path ? (
                            <button type="button" onClick={async () => { try { await downloadTaskSubmission(sub); } catch (err) { showToast(err.message || 'Could not open student file.', 'error'); } }} className="inline-flex items-center gap-1 text-[11px] underline" style={{ color: 'var(--eval-accent)' }}>
                              <Paperclip className="h-3 w-3" /> Download {sub.file_name || 'submitted file'}
                            </button>
                          ) : sub.submission_url ? (
                            <a href={sub.submission_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] underline" style={{ color: 'var(--eval-accent)' }}>
                              <Paperclip className="h-3 w-3" /> {sub.file_name || 'Open submitted link'}
                            </a>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              type="number"
                              min={0}
                              max={task.max_points}
                              placeholder="Score"
                              value={gradeInputs[sub.id] !== undefined ? gradeInputs[sub.id] : (sub.grade ?? '')}
                              onChange={(e) => setGradeInputs((prev) => ({ ...prev, [sub.id]: e.target.value }))}
                              className="eval-input h-7 w-20 text-xs rounded"
                            />
                            <input
                              type="text"
                              placeholder="Feedback (optional)"
                              value={feedbackInputs[sub.id] !== undefined ? feedbackInputs[sub.id] : (sub.feedback ?? '')}
                              onChange={(e) => setFeedbackInputs((prev) => ({ ...prev, [sub.id]: e.target.value }))}
                              className="eval-input h-7 flex-1 min-w-[160px] text-xs rounded"
                            />
                            <button
                              type="button"
                              disabled={gradingId === sub.id}
                              onClick={() => handleGrade(sub)}
                              className="eval-btn-primary h-7 px-2.5 text-[11px] rounded"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Save Grade
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>}
    </div>
  );
}
