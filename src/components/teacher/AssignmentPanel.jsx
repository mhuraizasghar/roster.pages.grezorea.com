import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Lock,
  Search,
  Send,
  Settings2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  fetchTeacherClassroomData,
  getGroupDescendantIds,
} from '../../lib/classroomService';
import { useToast } from '../Toast';

const normEmail = (entry) => String(entry?.studentEmail || entry?.email || '').trim().toLowerCase();

function subjectFolderForQuiz(quiz, folders) {
  if (!quiz?.folderId) return '';
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const seen = new Set();
  let cursor = byId.get(quiz.folderId);
  let root = cursor;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    root = cursor;
    if (cursor.isSubject) return cursor.id;
    cursor = byId.get(cursor.parentId);
  }
  return root?.id || '';
}

/**
 * Modal for assigning a quiz (creates an immutable quiz_version snapshot).
 */
export function AssignQuizModal({ quiz, groups = [], rosterEntries = [], folders = [], onClose, onAssigned }) {
  const [title, setTitle] = useState(quiz?.title || '');
  const [targetType, setTargetType] = useState(quiz?.folderId ? 'subject' : 'all_roster');
  const [selectedGroupIds, setSelectedGroupIds] = useState([]);
  const [selectedEmails, setSelectedEmails] = useState([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState(() => subjectFolderForQuiz(quiz, folders));
  const [subjectEnrollments, setSubjectEnrollments] = useState([]);
  const [subjectGroupLinks, setSubjectGroupLinks] = useState({});
  const [studentSearch, setStudentSearch] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [timeLimitMin, setTimeLimitMin] = useState(0);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [showAnswersAfterSubmit, setShowAnswersAfterSubmit] = useState(true);
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [allowSaveProgress, setAllowSaveProgress] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [snapshotInfo, setSnapshotInfo] = useState(null);
  const { showToast } = useToast();

  const subjectFolders = useMemo(() => {
    const subs = folders.filter((f) => f.isSubject || !f.parentId);
    return subs.length ? subs : folders;
  }, [folders]);

  useEffect(() => {
    if (!selectedSubjectId && subjectFolders.length > 0) {
      const subjectId = subjectFolderForQuiz(quiz, folders);
      const match = subjectFolders.find((f) => f.id === subjectId);
      setSelectedSubjectId(match?.id || subjectFolders[0].id);
    }
  }, [subjectFolders, selectedSubjectId, quiz, folders]);

  useEffect(() => {
    if (targetType !== 'subject') return;
    fetchTeacherClassroomData()
      .then((res) => {
        setSubjectEnrollments(res?.enrollments || []);
        setSubjectGroupLinks(res?.subjectGroupLinks || {});
      })
      .catch(() => null);
  }, [targetType]);

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    return q ? groups.filter((g) => String(g.name || '').toLowerCase().includes(q)) : groups;
  }, [groups, groupSearch]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return q
      ? rosterEntries.filter((e) => `${e.displayName || ''} ${normEmail(e)}`.toLowerCase().includes(q))
      : rosterEntries;
  }, [rosterEntries, studentSearch]);

  const subjectTargetEmails = useMemo(() => {
    if (!selectedSubjectId) return [];
    const emails = new Set(
      subjectEnrollments
        .filter((enr) => enr.folder_id === selectedSubjectId)
        .map((enr) => String(enr.student_email || '').trim().toLowerCase())
        .filter(Boolean),
    );
    const linkedGroupIds = Array.isArray(subjectGroupLinks[selectedSubjectId]) ? subjectGroupLinks[selectedSubjectId] : [];
    if (linkedGroupIds.length) {
      const expandedGroupIds = new Set();
      for (const gid of linkedGroupIds) {
        for (const id of getGroupDescendantIds(groups, gid)) expandedGroupIds.add(id);
      }
      for (const entry of rosterEntries) {
        if (entry.groupId && expandedGroupIds.has(entry.groupId)) {
          const em = normEmail(entry);
          if (em) emails.add(em);
        }
      }
    }
    return [...emails];
  }, [selectedSubjectId, subjectEnrollments, subjectGroupLinks, groups, rosterEntries]);

  if (!quiz) return null;

  const toggleGroup = (id) => {
    setSelectedGroupIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleEmail = (email) => {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return;
    setSelectedEmails((prev) =>
      prev.includes(clean) ? prev.filter((x) => x !== clean) : [...prev, clean]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    let finalTargetType = targetType;
    let finalGroupIds = [];
    let finalEmails = [];
    let subjectFolderId = null;

    if (targetType === 'groups') {
      if (selectedGroupIds.length === 0) {
        showToast('Select at least one group.', 'warning');
        return;
      }
      const expanded = new Set();
      for (const gid of selectedGroupIds) {
        for (const id of getGroupDescendantIds(groups, gid)) expanded.add(id);
      }
      finalGroupIds = [...expanded];
    } else if (targetType === 'students') {
      if (selectedEmails.length === 0) {
        showToast('Select at least one student.', 'warning');
        return;
      }
      finalEmails = [...new Set(selectedEmails.map((em) => em.trim().toLowerCase()).filter(Boolean))];
    } else if (targetType === 'subject') {
      if (!selectedSubjectId) {
        showToast('Select a subject.', 'warning');
        return;
      }
      if (subjectTargetEmails.length === 0) {
        showToast('No students or groups are enrolled in this subject yet.', 'warning');
        return;
      }
      finalTargetType = 'students';
      finalEmails = subjectTargetEmails;
      subjectFolderId = selectedSubjectId;
    }

    setSubmitting(true);
    try {
      const res = await api.post('/api/assignments', {
        quizId: quiz.id,
        title: title.trim() || quiz.title,
        targetType: finalTargetType,
        targetGroupIds: finalTargetType === 'groups' ? finalGroupIds : [],
        targetEmails: finalTargetType === 'students' ? finalEmails : [],
        subjectFolderId,
        dueAt: dueAt ? new Date(dueAt).toISOString() : null,
        settings: {
          timeLimitMin: Math.max(0, Number(timeLimitMin || 0)),
          maxAttempts: Math.max(0, Number(maxAttempts ?? 1)),
          showAnswersAfterSubmit,
          shuffleQuestions,
          allowSaveProgress,
        },
      });
      setSnapshotInfo(res.snapshot);
      const sent = Number(res.notification?.sent || 0);
      const failed = Number(res.notification?.failed || 0);
      showToast(`Assignment published. ${sent} notification email(s) sent${failed ? `; ${failed} could not be sent` : ''}.`);
      onAssigned?.(res.assignment);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="eval-card max-w-xl w-full p-6 space-y-5 my-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: 'var(--eval-accent)' }}>
              Assign Self-Paced Quiz
            </div>
            <h2 className="text-lg font-semibold mt-0.5">{quiz.title}</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--eval-muted)' }}>
              {(quiz.draftQuestions || []).length} question(s) &middot; Creating an assignment freezes a snapshot so later draft edits stay safe.
            </p>
          </div>
          <button type="button" onClick={onClose} className="eval-btn-ghost p-1.5" aria-label="Close modal">
            <X className="w-4 h-4" />
          </button>
        </div>

        {snapshotInfo ? (
          <div className="space-y-4">
            <div
              className="p-4 rounded-lg border space-y-2"
              style={{
                backgroundColor: 'var(--status-pass-soft)',
                borderColor: 'var(--status-pass)',
              }}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--status-pass)' }} />
                Assignment Active & Snapshot Locked
              </div>
              <p className="text-xs" style={{ color: 'var(--eval-ink)' }}>
                Snapshot <code className="font-mono">{snapshotInfo.id}</code> (v{snapshotInfo.versionNumber}) was captured with{' '}
                <strong>{snapshotInfo.questions?.length || 0}</strong> question(s). Only targeted students on your roster can access it.
              </p>
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="eval-btn-primary text-xs">
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="asgTitle" className="block text-xs font-medium mb-1">
                Assignment Title
              </label>
              <input
                id="asgTitle"
                className="eval-input text-sm"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            {/* Audience Target */}
            <div className="space-y-2">
              <span className="block text-xs font-medium">Assign To</span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: 'all_roster', label: 'Entire Roster' },
                  { id: 'subject', label: 'Subject' },
                  { id: 'groups', label: 'Class Groups' },
                  { id: 'students', label: 'Specific Students' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTargetType(opt.id)}
                    className={
                      targetType === opt.id
                        ? 'eval-btn-primary py-2 text-xs'
                        : 'eval-btn-secondary py-2 text-xs'
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {targetType === 'subject' && (
                <div className="p-3 rounded-lg border space-y-2" style={{ borderColor: 'var(--eval-border)' }}>
                  {subjectFolders.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>
                      No subject folders created yet.
                    </p>
                  ) : (
                    <>
                      <select
                        value={selectedSubjectId}
                        onChange={(e) => setSelectedSubjectId(e.target.value)}
                        className="eval-input h-11 w-full px-3 text-sm"
                        aria-label="Select subject"
                      >
                        {subjectFolders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                        <strong>{subjectTargetEmails.length}</strong> enrolled student(s) in this subject will receive this assignment.
                      </p>
                    </>
                  )}
                </div>
              )}

              {targetType === 'groups' && (
                <div className="p-3 rounded-lg border space-y-2" style={{ borderColor: 'var(--eval-border)' }}>
                  {groups.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>
                      No groups created yet. Create class groups in the Groups tab.
                    </p>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--eval-muted)' }} />
                          <input
                            type="search"
                            value={groupSearch}
                            onChange={(e) => setGroupSearch(e.target.value)}
                            placeholder="Search groups..."
                            className="eval-input h-7 pl-7 text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedGroupIds(
                              selectedGroupIds.length === groups.length ? [] : groups.map((g) => g.id),
                            )
                          }
                          className="text-[11px] font-medium hover:underline shrink-0"
                          style={{ color: 'var(--eval-accent)' }}
                        >
                          {selectedGroupIds.length === groups.length ? 'Clear' : 'Select all'}
                        </button>
                      </div>
                      <div className="max-h-36 overflow-y-auto space-y-1.5">
                        {filteredGroups.map((g) => (
                          <label key={g.id} className="flex items-center gap-2 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedGroupIds.includes(g.id)}
                              onChange={() => toggleGroup(g.id)}
                            />
                            <span className="font-medium">{g.name}</span>
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {targetType === 'students' && (
                <div className="p-3 rounded-lg border space-y-2" style={{ borderColor: 'var(--eval-border)' }}>
                  {rosterEntries.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>
                      No students on your roster yet.
                    </p>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--eval-muted)' }} />
                          <input
                            type="search"
                            value={studentSearch}
                            onChange={(e) => setStudentSearch(e.target.value)}
                            placeholder="Search student name or email..."
                            className="eval-input h-7 pl-7 text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const all = rosterEntries.map(normEmail).filter(Boolean);
                            setSelectedEmails(selectedEmails.length === all.length ? [] : all);
                          }}
                          className="text-[11px] font-medium hover:underline shrink-0"
                          style={{ color: 'var(--eval-accent)' }}
                        >
                          {selectedEmails.length === rosterEntries.length ? 'Clear' : `Select all (${rosterEntries.length})`}
                        </button>
                      </div>
                      <div className="max-h-36 overflow-y-auto space-y-1.5">
                        {filteredStudents.map((entry) => {
                          const em = normEmail(entry);
                          return (
                            <label key={entry.id || em} className="flex items-center gap-2 text-xs cursor-pointer">
                              <input
                                type="checkbox"
                                checked={selectedEmails.includes(em)}
                                onChange={() => toggleEmail(em)}
                              />
                              <span className="font-medium">{entry.displayName || em}</span>
                              <span className="font-mono text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                                ({em})
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Timing & Limits */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="asgDue" className="block text-xs font-medium mb-1">
                  Due Date (optional)
                </label>
                <input
                  id="asgDue"
                  type="datetime-local"
                  className="eval-input text-xs"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="asgLimit" className="block text-xs font-medium mb-1">
                  Time Limit (min, 0 = none)
                </label>
                <input
                  id="asgLimit"
                  type="number"
                  min="0"
                  className="eval-input text-xs"
                  value={timeLimitMin}
                  onChange={(e) => setTimeLimitMin(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="asgAttempts" className="block text-xs font-medium mb-1">
                  Max Attempts (0 = unlimited)
                </label>
                <input
                  id="asgAttempts"
                  type="number"
                  min="0"
                  className="eval-input text-xs"
                  value={maxAttempts}
                  onChange={(e) => setMaxAttempts(e.target.value)}
                />
              </div>
            </div>

            {/* Toggles */}
            <div className="p-3.5 rounded-lg border space-y-2 text-xs" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAnswersAfterSubmit}
                  onChange={(e) => setShowAnswersAfterSubmit(e.target.checked)}
                />
                Show correct answers and explanations after submission
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shuffleQuestions}
                  onChange={(e) => setShuffleQuestions(e.target.checked)}
                />
                Shuffle question order per student attempt
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowSaveProgress}
                  onChange={(e) => setAllowSaveProgress(e.target.checked)}
                />
                Allow students to save progress and resume across devices
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={onClose} className="eval-btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="eval-btn-primary text-xs">
                <Send className="w-3.5 h-3.5" />
                {submitting ? 'Publishing...' : 'Publish Assignment'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/**
 * Assignments overview & per-student override manager for Teacher Workspace.
 */
export default function AssignmentPanel({ assignments = [], quizzes = [], onAssignQuiz, onRefresh }) {
  const [expandedId, setExpandedId] = useState(assignments[0]?.id || null);
  const [selectedQuizId, setSelectedQuizId] = useState(quizzes[0]?.id || '');
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [extendedDueAt, setExtendedDueAt] = useState('');
  const [extraAttempts, setExtraAttempts] = useState(1);
  const [reopened, setReopened] = useState(true);
  const [savingOverride, setSavingOverride] = useState(false);
  const { showToast } = useToast();

  const openOverride = (assignmentId, studentStatus) => {
    setOverrideTarget({ assignmentId, studentStatus });
    const existingDue = studentStatus.override?.extendedDueAt;
    setExtendedDueAt(existingDue ? existingDue.slice(0, 16) : '');
    setExtraAttempts(studentStatus.override?.extraAttempts ?? 1);
    setReopened(studentStatus.override?.reopened ?? true);
  };

  const handleSaveOverride = async (e) => {
    e.preventDefault();
    if (!overrideTarget) return;
    setSavingOverride(true);
    try {
      await api.post(`/api/assignments/${overrideTarget.assignmentId}/override`, {
        studentEmail: overrideTarget.studentStatus.studentEmail,
        extendedDueAt: extendedDueAt ? new Date(extendedDueAt).toISOString() : null,
        extraAttempts: Math.max(0, Number(extraAttempts || 0)),
        reopened,
      });
      showToast(`Updated access override for ${overrideTarget.studentStatus.displayName}.`);
      setOverrideTarget(null);
      onRefresh?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSavingOverride(false);
    }
  };

  const statusBadge = (status) => {
    if (status === 'submitted') return 'eval-badge eval-badge-pass';
    if (status === 'late') return 'eval-badge eval-badge-warn';
    if (status === 'in_progress') return 'eval-badge eval-badge-brand';
    return 'eval-badge eval-badge-neutral';
  };

  const activeQuizToAssign = quizzes.find((q) => q.id === selectedQuizId) || quizzes[0] || null;

  const assignBar = quizzes.length > 0 && onAssignQuiz && (
    <div className="eval-card p-3.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs">
        <Send className="w-3.5 h-3.5" style={{ color: 'var(--eval-accent)' }} />
        <span className="font-semibold">Assign a Quiz:</span>
        <select
          value={selectedQuizId || activeQuizToAssign?.id || ''}
          onChange={(e) => setSelectedQuizId(e.target.value)}
          className="eval-input h-8 text-xs min-w-[200px]"
          aria-label="Select quiz to assign"
        >
          {quizzes.map((q) => (
            <option key={q.id} value={q.id}>
              {q.title} ({(q.draftQuestions || []).length} Qs)
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        onClick={() => activeQuizToAssign && onAssignQuiz(activeQuizToAssign)}
        className="eval-btn-primary h-8 px-3 text-xs"
      >
        <Send className="w-3.5 h-3.5" /> Assign Selected Quiz
      </button>
    </div>
  );

  if (assignments.length === 0) {
    return (
      <div className="space-y-4">
        {assignBar}
        <div className="eval-card p-10 text-center space-y-2">
          <CalendarClock className="w-6 h-6 mx-auto" style={{ color: 'var(--eval-muted)' }} />
          <h3 className="text-sm font-semibold">No assignments published yet</h3>
          <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--eval-muted)' }}>
            Select a quiz above or open any quiz in your Library and click <strong>Assign</strong> to freeze a snapshot and distribute it to your roster, subjects, groups, or individual students.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {assignBar}
      {assignments.map((asg) => {
        const isExpanded = expandedId === asg.id;
        const completedCount = (asg.studentStatuses || []).filter(
          (s) => s.status === 'submitted' || s.status === 'late'
        ).length;
        return (
          <div key={asg.id} className="eval-card overflow-hidden">
            <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold">{asg.title}</h3>
                  <span className="eval-badge eval-badge-brand">{asg.subject}</span>
                  <span className="eval-badge eval-badge-neutral font-mono">
                    {asg.questionsCount} Qs
                  </span>
                  <span className="eval-badge eval-badge-neutral">
                    <Lock className="w-3 h-3" /> Snapshot
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: 'var(--eval-muted)' }}>
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" />
                    {completedCount}/{(asg.studentStatuses || []).length} submitted
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    {asg.dueAt ? `Due ${new Date(asg.dueAt).toLocaleString()}` : 'No due date'}
                  </span>
                  <span>
                    Max attempts: {asg.settings?.maxAttempts ? asg.settings.maxAttempts : 'Unlimited'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExpandedId(isExpanded ? null : asg.id)}
                className="eval-btn-secondary text-xs py-1.5 px-3"
              >
                {isExpanded ? 'Hide Roster Progress' : 'View Student Progress'}
              </button>
            </div>

            {isExpanded && (
              <div className="border-t overflow-x-auto" style={{ borderColor: 'var(--eval-border)' }}>
                <table className="w-full text-left text-xs">
                  <thead style={{ backgroundColor: 'var(--eval-bg)', color: 'var(--eval-muted)' }}>
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Student</th>
                      <th className="py-2.5 px-4 font-semibold">Status</th>
                      <th className="py-2.5 px-4 font-semibold">Attempts</th>
                      <th className="py-2.5 px-4 font-semibold">Best Score</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Overrides</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--eval-border)' }}>
                    {(asg.studentStatuses || []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center" style={{ color: 'var(--eval-muted)' }}>
                          No targeted roster students match this assignment yet.
                        </td>
                      </tr>
                    ) : (
                      asg.studentStatuses.map((st) => (
                        <tr key={st.studentEmail}>
                          <td className="py-2.5 px-4">
                            <div className="font-medium">{st.displayName}</div>
                            <div className="text-[11px] font-mono" style={{ color: 'var(--eval-muted)' }}>
                              {st.studentEmail}
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <span className={statusBadge(st.status)}>
                              {st.status.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 font-mono">{st.attemptsCount}</td>
                          <td className="py-2.5 px-4 font-mono">
                            {st.bestPercent !== null ? `${st.bestPercent}%` : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => openOverride(asg.id, st)}
                              className="eval-btn-ghost py-1 px-2.5 text-xs"
                            >
                              <Settings2 className="w-3.5 h-3.5" />
                              {st.override ? 'Edit Override' : 'Grant Extension'}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      {/* Per-Student Override Modal */}
      {overrideTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveOverride} className="eval-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Student Access Override</h3>
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="eval-btn-ghost p-1"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>
              Grant individual extensions or extra attempts for{' '}
              <strong style={{ color: 'var(--eval-ink)' }}>{overrideTarget.studentStatus.displayName}</strong>{' '}
              ({overrideTarget.studentStatus.studentEmail}).
            </p>
            <div>
              <label htmlFor="ovDue" className="block text-xs font-medium mb-1">
                Extended Due Date
              </label>
              <input
                id="ovDue"
                type="datetime-local"
                className="eval-input text-xs"
                value={extendedDueAt}
                onChange={(e) => setExtendedDueAt(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="ovAttempts" className="block text-xs font-medium mb-1">
                Extra Attempts
              </label>
              <input
                id="ovAttempts"
                type="number"
                min="0"
                className="eval-input text-xs"
                value={extraAttempts}
                onChange={(e) => setExtraAttempts(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={reopened}
                onChange={(e) => setReopened(e.target.checked)}
              />
              Reopen assignment immediately for one new attempt
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOverrideTarget(null)} className="eval-btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" disabled={savingOverride} className="eval-btn-primary text-xs">
                {savingOverride ? 'Saving...' : 'Save Override'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
