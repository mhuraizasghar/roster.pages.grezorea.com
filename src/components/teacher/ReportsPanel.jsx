import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Printer,
  X,
  XCircle,
} from 'lucide-react';
import { api, getStoredToken } from '../../lib/api';
import { downloadTaskSubmission } from '../../lib/classroomService';
import { useToast } from '../Toast';

export default function ReportsPanel({ initialTarget = null, onSelectTarget = null }) {
  const [overview, setOverview] = useState({ assignmentReports: [], roomReports: [], taskReports: [] });
  const [groups, setGroups] = useState([]);
  const [rosterEntries, setRosterEntries] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [studentFilter, setStudentFilter] = useState('');
  const [selected, setSelected] = useState(initialTarget);

  const selectReport = (target) => {
    setSelected(target);
    onSelectTarget?.(target);
  };
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [inspectStudent, setInspectStudent] = useState(null);
  const [savingGrade, setSavingGrade] = useState(false);
  const { showToast } = useToast();

  const loadOverview = async () => {
    setLoading(true);
    try {
      const [res, roster, library] = await Promise.all([
        api.get('/api/reports/overview'),
        api.get('/api/roster').catch(() => ({ entries: [], groups: [] })),
        api.get('/api/library').catch(() => ({ folders: [] })),
      ]);
      setOverview({
        assignmentReports: res.assignmentReports || [],
        roomReports: res.roomReports || [],
        taskReports: res.taskReports || [],
      });
      setGroups(roster.groups || []);
      setRosterEntries(roster.entries || []);
      setSubjects((library.folders || []).filter((folder) => folder.isSubject || !folder.parentId));
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (target) => {
    if (!target) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const res = await api.get(
        `/api/reports/detail?type=${encodeURIComponent(target.type)}&id=${encodeURIComponent(target.id)}`
      );
      setDetail(res.report);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  useEffect(() => {
    if (initialTarget) setSelected(initialTarget);
  }, [initialTarget]);

  useEffect(() => {
    if (selected) loadDetail(selected);
    else setDetail(null);
  }, [selected?.type, selected?.id]);

  const groupDescendants = (rootId) => {
    if (!rootId) return new Set();
    const result = new Set([rootId]);
    let changed = true;
    while (changed) {
      changed = false;
      groups.forEach((group) => {
        if (group.parentId && result.has(group.parentId) && !result.has(group.id)) {
          result.add(group.id);
          changed = true;
        }
      });
    }
    return result;
  };

  const groupPath = (group) => {
    const byId = new Map(groups.map((item) => [item.id, item]));
    const parts = [group.name];
    let cursor = byId.get(group.parentId);
    const seen = new Set([group.id]);
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      parts.unshift(cursor.name);
      cursor = byId.get(cursor.parentId);
    }
    return parts.join(' / ');
  };

  const emailMatchesFilters = (email, displayName = '') => {
    const cleanEmail = String(email || '').toLowerCase();
    const roster = rosterEntries.find((entry) => String(entry.studentEmail || entry.email || '').toLowerCase() === cleanEmail);
    const q = studentFilter.trim().toLowerCase();
    if (q && !`${displayName} ${roster?.displayName || ''} ${cleanEmail}`.toLowerCase().includes(q)) return false;
    if (groupFilter) {
      const ids = groupDescendants(groupFilter);
      if (!roster?.groupId || !ids.has(roster.groupId)) return false;
    }
    return true;
  };

  const visibleStudentRows = useMemo(() => (detail?.studentRows || []).filter((row) =>
    emailMatchesFilters(row.studentEmail, row.displayName)), [detail, rosterEntries, groups, groupFilter, studentFilter]);

  const visibleQuestionStats = useMemo(() => (detail?.questionStats || []).map((stat) => {
    const questionId = stat.questionId;
    const correctCount = visibleStudentRows.filter((row) => row.answers?.some((answer) => answer.questionId === questionId && answer.isCorrect)).length;
    return { ...stat, correctCount, accuracyPercent: visibleStudentRows.length ? Math.round((correctCount / visibleStudentRows.length) * 100) : 0 };
  }), [detail, visibleStudentRows]);

  const visibleAssignmentReports = overview.assignmentReports.filter((report) => {
    if (subjectFilter && report.subject !== subjectFilter) return false;
    if (studentFilter.trim()) {
      const q = studentFilter.trim().toLowerCase();
      if (!(report.targetEmails || []).some((email) => emailMatchesFilters(email)) && report.targetType !== 'all_roster') return false;
      if (report.targetType === 'all_roster' && !rosterEntries.some((entry) => emailMatchesFilters(entry.studentEmail || entry.email, entry.displayName))) return false;
      if (q && report.targetType === 'all_roster' && !rosterEntries.some((entry) => `${entry.displayName || ''} ${entry.studentEmail || entry.email || ''}`.toLowerCase().includes(q))) return false;
    }
    if (groupFilter) {
      const ids = groupDescendants(groupFilter);
      const emails = new Set(rosterEntries.filter((entry) => entry.groupId && ids.has(entry.groupId)).map((entry) => String(entry.studentEmail || entry.email || '').toLowerCase()));
      if (report.targetType === 'groups' && !(report.targetGroupIds || []).some((id) => ids.has(id))) return false;
      if (report.targetType !== 'groups' && report.targetType !== 'all_roster' && !(report.targetEmails || []).some((email) => emails.has(String(email).toLowerCase()))) return false;
      if (report.targetType === 'all_roster' && !emails.size) return false;
    }
    return true;
  });

  const visibleRoomReports = overview.roomReports.filter((report) => {
    if (subjectFilter) return false;
    const recipients = report.studentEmails || [];
    if (groupFilter || studentFilter.trim()) return recipients.some((email) => emailMatchesFilters(email));
    return true;
  });

  const visibleTaskReports = overview.taskReports.filter((report) => {
    if (subjectFilter && report.subject !== subjectFilter) return false;
    const q = studentFilter.trim().toLowerCase();
    if (q && !(report.targetEmails || []).some((email) => emailMatchesFilters(email))) return false;
    if (groupFilter) {
      const ids = groupDescendants(groupFilter);
      const emails = new Set(rosterEntries.filter((entry) => entry.groupId && ids.has(entry.groupId)).map((entry) => String(entry.studentEmail || entry.email || '').toLowerCase()));
      if (report.targetType === 'groups' && !(report.targetGroupIds || []).some((id) => ids.has(id))) return false;
      if (report.targetType !== 'groups' && report.targetType !== 'all_roster' && !(report.targetEmails || []).some((email) => emails.has(String(email).toLowerCase()))) return false;
      if (report.targetType === 'all_roster' && !emails.size) return false;
    }
    return true;
  });

  const filterControls = (
    <div className="eval-card p-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
      <select value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} className="eval-input h-10 px-3 text-sm" aria-label="Filter reports by subject">
        <option value="">All subjects</option>
        {subjects.map((subject) => <option key={subject.id} value={subject.name}>{subject.name}</option>)}
      </select>
      <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} className="eval-input h-10 px-3 text-sm" aria-label="Filter reports by department, class, or subgroup">
        <option value="">All departments and classes</option>
        {groups.map((group) => <option key={group.id} value={group.id}>{groupPath(group)}</option>)}
      </select>
      <input value={studentFilter} onChange={(e) => setStudentFilter(e.target.value)} className="eval-input h-10 px-3 text-sm" placeholder="Search student name or email" aria-label="Filter reports by student" />
    </div>
  );

  const filteredMostMissed = visibleQuestionStats
    .filter((item) => item.accuracyPercent < 50)
    .sort((a, b) => a.accuracyPercent - b.accuracyPercent)
    .slice(0, 3);

  const handleOverrideGrade = async (studentRow, question, ans, isCorrect, customPoints) => {
    setSavingGrade(true);
    try {
      const res = await api.post('/api/reports/override-grade', {
        attemptId: studentRow.attemptId,
        answerId: ans?.id,
        questionId: question.id,
        isCorrect,
        awardedPoints: customPoints,
      });
      showToast(`Grade updated (${res.attempt.percent}%).`);
      await loadDetail(selected);
      // Update inspect modal state cleanly
      setInspectStudent((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          score: res.attempt.score,
          maxScore: res.attempt.maxScore,
          percent: res.attempt.percent,
          answers: prev.answers.map((a) =>
            a.questionId === question.id ? res.answer : a
          ),
        };
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSavingGrade(false);
    }
  };

  const handleExportCsv = async () => {
    if (!selected) return;
    try {
      const exportPath = `/api/reports/export.csv?type=${encodeURIComponent(selected.type)}&id=${encodeURIComponent(selected.id)}`;
      const resData = await api.get(exportPath).catch(() => null);
      let blob;
      if (resData?.csv) {
        blob = new Blob([resData.csv], { type: 'text/csv;charset=utf-8' });
      } else {
        const token = getStoredToken();
        const res = await fetch(exportPath, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) throw new Error('Failed to export CSV report.');
        blob = await res.blob();
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `roster-report-${selected.id}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('CSV report downloaded.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  if (loading) {
    return (
      <div className="eval-card p-10 text-center text-xs" style={{ color: 'var(--eval-muted)' }}>
        Loading reports...
      </div>
    );
  }

  if (selected) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => selectReport(null)}
            className="eval-btn-secondary text-xs py-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> All Reports
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => window.print()} className="eval-btn-secondary text-xs py-2">
              <Printer className="w-3.5 h-3.5" /> Print / PDF
            </button>
            <button type="button" onClick={handleExportCsv} className="eval-btn-primary text-xs py-2">
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </div>
        </div>

        {filterControls}

        {loadingDetail || !detail ? (
          <div className="eval-card p-10 text-center text-xs" style={{ color: 'var(--eval-muted)' }}>
            Loading detailed analytics...
          </div>
        ) : (
          <>
            <div className="eval-card p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: 'var(--eval-accent)' }}>
                    {selected.type === 'room' ? 'Live Room Report' : selected.type === 'task' ? `${detail.taskKind === 'lab_task' ? 'Lab Task' : 'Written Assignment'} Report` : 'Quiz Assignment Report'}
                  </div>
                  <h2 className="text-xl font-semibold mt-0.5">{detail.title}</h2>
                </div>
                <div className="flex items-center gap-3">
                  <div className="px-4 py-2 rounded-lg border text-center" style={{ borderColor: 'var(--eval-border)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>Submissions</div>
                    <div className="text-lg font-bold font-mono">{visibleStudentRows.length}</div>
                  </div>
                  <div className="px-4 py-2 rounded-lg border text-center" style={{ borderColor: 'var(--eval-border)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>Class Average</div>
                    <div className="text-lg font-bold font-mono">
                      {visibleStudentRows.length
                        ? `${Math.round(
                            (visibleStudentRows.reduce((s, r) => s + r.percent, 0) / visibleStudentRows.length) * 10
                          ) / 10}%`
                        : '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Most Missed Questions */}
              {filteredMostMissed.length > 0 && visibleStudentRows.length > 0 && (
                <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--eval-border)' }}>
                  <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--status-warn)' }}>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Lowest Accuracy Questions (Review Focus)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {filteredMostMissed.map((m) => (
                      <div key={m.questionId} className="p-3 rounded-lg border text-xs space-y-1" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}>
                        <div className="flex items-center justify-between font-semibold">
                          <span>Q{m.index}</span>
                          <span className="font-mono" style={{ color: m.accuracyPercent < 50 ? 'var(--status-fail)' : 'var(--status-warn)' }}>
                            {m.accuracyPercent}% correct
                          </span>
                        </div>
                        <p className="line-clamp-2" style={{ color: 'var(--eval-muted)' }}>{m.prompt}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Question Breakdown */}
            {detail.questions?.length > 0 && <div className="eval-card p-5 space-y-3">
              <h3 className="text-sm font-semibold">Question Accuracy Breakdown</h3>
              <div className="space-y-3">
                {visibleQuestionStats.map((qs) => (
                  <div key={qs.questionId} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-3">
                      <span className="font-medium truncate">
                        Q{qs.index}. {qs.prompt}
                      </span>
                      <span className="font-mono shrink-0" style={{ color: 'var(--eval-muted)' }}>
                        {qs.correctCount}/{visibleStudentRows.length} ({qs.accuracyPercent}%)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--eval-surface-muted)' }}>
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${qs.accuracyPercent}%`,
                          backgroundColor:
                            qs.accuracyPercent >= 70
                              ? 'var(--status-pass)'
                              : qs.accuracyPercent >= 40
                                ? 'var(--status-warn)'
                                : 'var(--status-fail)',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>}

            {/* Student Results Table */}
            <div className="eval-card overflow-hidden">
              <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--eval-border)' }}>
                <h3 className="text-sm font-semibold">Student Submissions</h3>
                <span className="text-xs" style={{ color: 'var(--eval-muted)' }}>
                  Click &ldquo;Grade / Inspect&rdquo; to manually override short answers or points.
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead style={{ backgroundColor: 'var(--eval-bg)', color: 'var(--eval-muted)' }}>
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Student</th>
                      <th className="py-2.5 px-4 font-semibold">Status</th>
                      <th className="py-2.5 px-4 font-semibold">Score</th>
                      <th className="py-2.5 px-4 font-semibold">Percent</th>
                      <th className="py-2.5 px-4 font-semibold">Submitted</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--eval-border)' }}>
                    {visibleStudentRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center" style={{ color: 'var(--eval-muted)' }}>
                          No completed student submissions recorded yet.
                        </td>
                      </tr>
                    ) : (
                      visibleStudentRows.map((row) => (
                        <tr key={row.attemptId}>
                          <td className="py-3 px-4">
                            <div className="font-medium">{row.displayName}</div>
                            <div className="text-[11px] font-mono" style={{ color: 'var(--eval-muted)' }}>
                              {row.studentEmail}
                            </div>
                            {row.submissionText && <div className="mt-1 max-w-sm whitespace-pre-wrap text-[11px]">{row.submissionText}</div>}
                            {row.feedback && <div className="mt-1 text-[11px]" style={{ color: 'var(--eval-muted)' }}>Feedback: {row.feedback}</div>}
                          </td>
                          <td className="py-3 px-4">
                            <span className={row.status === 'late' ? 'eval-badge eval-badge-warn' : 'eval-badge eval-badge-pass'}>
                              {row.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono">
                            {row.score} / {row.maxScore}
                          </td>
                          <td className="py-3 px-4 font-mono font-semibold">{row.percent}%</td>
                          <td className="py-3 px-4" style={{ color: 'var(--eval-muted)' }}>
                            {row.submittedAt ? new Date(row.submittedAt).toLocaleString() : '—'}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {selected.type === 'task' && row.submissionStoragePath ? <button type="button" onClick={async () => { try { await downloadTaskSubmission(row); } catch (err) { showToast(err.message || 'Could not download student work.', 'error'); } }} className="eval-btn-secondary py-1 px-2.5 text-xs"><Download className="h-3.5 w-3.5"/>Download</button> : selected.type === 'task' && row.submissionUrl ? <a href={row.submissionUrl} target="_blank" rel="noreferrer" className="eval-btn-secondary py-1 px-2.5 text-xs">Open Link</a> : selected.type !== 'task' && <button
                              type="button"
                              onClick={() => setInspectStudent(row)}
                              className="eval-btn-secondary py-1 px-2.5 text-xs"
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Grade / Inspect
                            </button>}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* Manual Grading / Inspect Modal */}
        {inspectStudent && detail && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="eval-card max-w-2xl w-full p-6 space-y-4 my-8 max-h-[88vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-4 pb-3 border-b" style={{ borderColor: 'var(--eval-border)' }}>
                <div>
                  <h3 className="text-base font-semibold">{inspectStudent.displayName}</h3>
                  <p className="text-xs font-mono" style={{ color: 'var(--eval-muted)' }}>
                    {inspectStudent.studentEmail} &middot; Total: {inspectStudent.score}/{inspectStudent.maxScore} ({inspectStudent.percent}%)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectStudent(null)}
                  className="eval-btn-ghost p-1"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3">
                {detail.questions.map((q, idx) => {
                  const ans = inspectStudent.answers.find((a) => a.questionId === q.id);
                  const displayResp = Array.isArray(ans?.response)
                    ? ans.response.map((i) => q.options?.[i] ?? i).join(', ')
                    : q.type === 'mcq' || q.type === 'challenge'
                      ? (q.options?.[ans?.response] ?? String(ans?.response ?? 'No answer'))
                      : String(ans?.response ?? 'No answer');

                  return (
                    <div key={q.id} className="p-4 rounded-lg border space-y-2" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="text-xs font-semibold">
                          Q{idx + 1}. {q.prompt}
                        </div>
                        <span className={ans?.isCorrect ? 'eval-badge eval-badge-pass shrink-0' : 'eval-badge eval-badge-fail shrink-0'}>
                          {ans?.awardedPoints ?? 0} / {q.points} pts
                        </span>
                      </div>
                      <div className="text-xs" style={{ color: 'var(--eval-muted)' }}>
                        Student response: <strong style={{ color: 'var(--eval-ink)' }}>{displayResp || '—'}</strong>
                        {ans?.gradedBy === 'teacher' && (
                          <span className="ml-2 eval-badge eval-badge-brand text-[10px]">Manual Override</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={savingGrade || !ans}
                          onClick={() => handleOverrideGrade(inspectStudent, q, ans, true, q.points)}
                          className="eval-btn-secondary py-1 px-2.5 text-[11px]"
                        >
                          <CheckCircle2 className="w-3 h-3" style={{ color: 'var(--status-pass)' }} />
                          Mark Correct ({q.points} pts)
                        </button>
                        <button
                          type="button"
                          disabled={savingGrade || !ans}
                          onClick={() => handleOverrideGrade(inspectStudent, q, ans, false, 0)}
                          className="eval-btn-secondary py-1 px-2.5 text-[11px]"
                        >
                          <XCircle className="w-3 h-3" style={{ color: 'var(--status-fail)' }} />
                          Mark Incorrect (0 pts)
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {filterControls}
      {/* Assignments Reports */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4" style={{ color: 'var(--eval-accent)' }} />
          Assignment Reports ({visibleAssignmentReports.length})
        </h3>
        {visibleAssignmentReports.length === 0 ? (
          <div className="eval-card p-6 text-center text-xs" style={{ color: 'var(--eval-muted)' }}>
            No assignments created yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleAssignmentReports.map((rep) => (
              <button
                key={rep.id}
                type="button"
                onClick={() => selectReport({ type: 'assignment', id: rep.id })}
                className="eval-card eval-card-hover p-5 text-left flex items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="text-sm font-semibold truncate">{rep.title}</div>
                  <div className="text-xs" style={{ color: 'var(--eval-muted)' }}>
                    {rep.subject} &middot; {rep.submissions} submission(s)
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-lg font-bold font-mono">{rep.averagePercent}%</div>
                  <div className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>Average</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4" style={{ color: 'var(--eval-accent)' }} />
          Written Assignment &amp; Lab Task Reports ({visibleTaskReports.length})
        </h3>
        {visibleTaskReports.length === 0 ? (
          <div className="eval-card p-6 text-center text-xs" style={{ color: 'var(--eval-muted)' }}>No coursework matches these filters.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleTaskReports.map((report) => (
              <button key={report.id} type="button" onClick={() => selectReport({ type: 'task', id: report.id })} className="eval-card eval-card-hover p-5 text-left flex items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="text-sm font-semibold truncate">{report.title}</div>
                  <div className="text-xs" style={{ color: 'var(--eval-muted)' }}>{report.subject} · {report.taskKind === 'lab_task' ? 'Lab task' : 'Assignment'} · {report.submissions} submission(s)</div>
                </div>
                <div className="text-right shrink-0"><div className="text-lg font-bold font-mono">{report.averagePercent}%</div><div className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>Graded average</div></div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Live Room Reports */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <BarChart3 className="w-4 h-4" style={{ color: 'var(--eval-accent)' }} />
          Ended Live Room Reports ({visibleRoomReports.length})
        </h3>
        {visibleRoomReports.length === 0 ? (
          <div className="eval-card p-6 text-center text-xs" style={{ color: 'var(--eval-muted)' }}>
            End a live room session to automatically record its class report and scores.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleRoomReports.map((rep) => (
              <button
                key={rep.id}
                type="button"
                onClick={() => selectReport({ type: 'room', id: rep.id })}
                className="eval-card eval-card-hover p-5 text-left flex items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold">{rep.code}</span>
                    <span className="text-sm font-semibold truncate">{rep.title}</span>
                  </div>
                  <div className="text-xs" style={{ color: 'var(--eval-muted)' }}>
                    {rep.mode.replace('_', ' ')} &middot; {rep.submissions} participant(s)
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-lg font-bold font-mono">{rep.averagePercent}%</div>
                  <div className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>Average</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
