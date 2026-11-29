import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  CalendarClock,
  FolderTree,
  Radio,
  UserCog,
  Users,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import LibraryPanel from '../components/teacher/LibraryPanel';
import QuizEditorPanel from '../components/teacher/QuizEditorPanel';
import RosterPanel from '../components/teacher/RosterPanel';
import GroupManagementPanel from '../components/teacher/GroupManagementPanel';
import AssignmentPanel, { AssignQuizModal } from '../components/teacher/AssignmentPanel';
import RoomsPanel from '../components/teacher/RoomsPanel';
import ReportsPanel from '../components/teacher/ReportsPanel';

const TABS = [
  { id: 'library', label: 'Library', icon: FolderTree },
  { id: 'trash', label: 'Trash', icon: Trash2 },
  { id: 'roster', label: 'Students', icon: Users },
  { id: 'groups', label: 'Groups', icon: Users },
  { id: 'assignments', label: 'Assignments', icon: CalendarClock },
  { id: 'rooms', label: 'Live Classrooms', icon: Radio },
  { id: 'reports', label: 'Results & Analytics', icon: BarChart3 },
];

const TEACHER_PROFILE_KEY = 'roster.teacher.profile.v1';

function readStoredTeacherProfile(user) {
  try {
    const saved = JSON.parse(localStorage.getItem(TEACHER_PROFILE_KEY) || '{}');
    return {
      displayName: saved.displayName || user?.displayName || '',
      institutionName: saved.institutionName || user?.institutionName || '',
      designation: saved.designation || '',
      subjects: saved.subjects || '',
      bio: saved.bio || '',
    };
  } catch {
    return {
      displayName: user?.displayName || '',
      institutionName: user?.institutionName || '',
      designation: '',
      subjects: '',
      bio: '',
    };
  }
}

export default function TeacherWorkspacePage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const tabParam = searchParams.get('tab');
  const validTabIds = new Set(TABS.map((t) => t.id));
  const activeTab = validTabIds.has(tabParam) ? tabParam : 'library';

  const reportTypeParam = searchParams.get('reportType');
  const reportIdParam = searchParams.get('reportId');

  const setActiveTab = useCallback((nextTab, extraParams = {}) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', nextTab);
      if (nextTab !== 'reports') {
        next.delete('reportType');
        next.delete('reportId');
      }
      Object.entries(extraParams).forEach(([k, v]) => {
        if (v === null || v === undefined || v === '') next.delete(k);
        else next.set(k, v);
      });
      return next;
    }, { replace: false });
  }, [setSearchParams]);

  const [loading, setLoading] = useState(true);
  const [teacherProfile, setTeacherProfile] = useState(() => readStoredTeacherProfile(user));
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const [library, setLibrary] = useState({
    folders: [],
    quizzes: [],
    trashFolders: [],
    trashQuizzes: [],
  });
  const [roster, setRoster] = useState({ entries: [], groups: [] });
  const [assignments, setAssignments] = useState([]);
  const [rooms, setRooms] = useState([]);

  const [editingQuiz, setEditingQuiz] = useState(null);
  const [assigningQuiz, setAssigningQuiz] = useState(null);
  const [initialRoomQuiz, setInitialRoomQuiz] = useState(null);
  const [initialReportTarget, setInitialReportTarget] = useState(() =>
    reportTypeParam && reportIdParam ? { type: reportTypeParam, id: reportIdParam } : null,
  );

  useEffect(() => {
    if (reportTypeParam && reportIdParam) {
      setInitialReportTarget({ type: reportTypeParam, id: reportIdParam });
    } else {
      setInitialReportTarget(null);
    }
  }, [reportTypeParam, reportIdParam]);

  useEffect(() => {
    if (user) {
      setTeacherProfile((prev) => ({
        ...prev,
        displayName: prev.displayName || user.displayName || '',
        institutionName: prev.institutionName || user.institutionName || '',
      }));
    }
  }, [user]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const clean = {
        displayName: teacherProfile.displayName.trim() || user?.displayName || 'Instructor',
        institutionName: teacherProfile.institutionName.trim(),
        designation: teacherProfile.designation.trim(),
        subjects: teacherProfile.subjects.trim(),
        bio: teacherProfile.bio.trim(),
      };
      localStorage.setItem(TEACHER_PROFILE_KEY, JSON.stringify(clean));
      setTeacherProfile(clean);
      if (isSupabaseConfigured && supabase) {
        const { data: authData } = await supabase.auth.getUser().catch(() => ({ data: null }));
        if (authData?.user) {
          await supabase.auth.updateUser({
            data: {
              full_name: clean.displayName,
              institution_name: clean.institutionName,
              designation: clean.designation,
              subjects: clean.subjects,
              bio: clean.bio,
            },
          }).catch(() => null);
          await supabase.from('users_profile')
            .update({ display_name: clean.displayName, institution_name: clean.institutionName })
            .eq('auth_uid', authData.user.id)
            .catch(() => null);
        }
      }
      setShowProfileModal(false);
      showToast('Teacher profile saved.');
    } catch (err) {
      showToast(err.message || 'Could not save teacher profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const loadAll = useCallback(async () => {
    try {
      const [libRes, rosRes, asgRes, roomRes] = await Promise.all([
        api.get('/api/library'),
        api.get('/api/roster'),
        api.get('/api/assignments'),
        api.get('/api/rooms'),
      ]);
      setLibrary({
        folders: libRes.folders || [],
        quizzes: libRes.quizzes || [],
        trashFolders: libRes.trashFolders || [],
        trashQuizzes: libRes.trashQuizzes || [],
      });
      setRoster({
        entries: rosRes.entries || [],
        groups: rosRes.groups || [],
      });
      setAssignments(asgRes.assignments || []);
      setRooms(roomRes.rooms || []);
    } catch (err) {
      showToast(err.message || 'Failed to load workspace data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const loadLibrary = useCallback(async () => {
    try {
      const result = await api.get('/api/library');
      setLibrary({ folders: result.folders || [], quizzes: result.quizzes || [], trashFolders: result.trashFolders || [], trashQuizzes: result.trashQuizzes || [] });
    } catch (err) { showToast(err.message || 'Could not refresh the quiz library.', 'error'); }
  }, [showToast]);

  const loadRoster = useCallback(async () => {
    try {
      const result = await api.get('/api/roster');
      setRoster({ entries: result.entries || [], groups: result.groups || [] });
    } catch (err) { showToast(err.message || 'Could not refresh students and groups.', 'error'); }
  }, [showToast]);

  const loadAssignments = useCallback(async () => {
    try {
      const result = await api.get('/api/assignments');
      setAssignments(result.assignments || []);
    } catch (err) { showToast(err.message || 'Could not refresh assignments.', 'error'); }
  }, [showToast]);

  const loadRooms = useCallback(async () => {
    try {
      const result = await api.get('/api/rooms');
      setRooms(result.rooms || []);
    } catch (err) { showToast(err.message || 'Could not refresh live rooms.', 'error'); }
  }, [showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activeRoomsCount = rooms.filter((r) => r.status !== 'ended').length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Workspace Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b" style={{ borderColor: 'var(--eval-border)' }}>
        <div className="space-y-1">
          <div className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--eval-accent)' }}>
            Teacher Workspace
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            {teacherProfile.displayName || user?.displayName}
          </h1>
          <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>
            {teacherProfile.designation ? `${teacherProfile.designation} · ` : ''}
            {(teacherProfile.institutionName || user?.institutionName) ? `${teacherProfile.institutionName || user?.institutionName} · ` : ''}
            {library.quizzes.length} quiz(zes) · {roster.entries.length} rostered student(s) · {assignments.length} assignment(s)
          </p>
        </div>

        {/* Summary KPIs */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            className="eval-btn-secondary h-8 px-3 py-1 text-xs"
          >
            <UserCog className="w-3.5 h-3.5" />
            Teacher Profile
          </button>
          <div className="px-3 py-1.5 rounded-lg border text-xs" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-surface)' }}>
            Active Rooms: <strong className="font-mono">{activeRoomsCount}</strong>
          </div>
          <div className="px-3 py-1.5 rounded-lg border text-xs" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-surface)' }}>
            Roster Active:{' '}
            <strong className="font-mono">
              {roster.entries.filter((r) => r.status === 'active').length}/{roster.entries.length}
            </strong>
          </div>
        </div>
      </div>

      {/* Tab Navigation (hidden while editing a quiz) */}
      {!editingQuiz && (
        <div className="flex max-w-full items-center gap-4 overflow-x-auto border-b" style={{ borderColor: 'var(--eval-border)' }} role="tablist" aria-label="Workspace sections">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`relative inline-flex shrink-0 items-center gap-2 px-1 py-3 text-xs font-medium transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:origin-left after:scale-x-0 after:bg-[var(--eval-accent)] after:transition-transform after:content-[''] ${active ? 'after:scale-x-100' : 'hover:after:scale-x-100'}`}
                style={{ color: active ? 'var(--eval-ink)' : 'var(--eval-muted)' }}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
                {tab.id === 'trash' && library.trashFolders.length + library.trashQuizzes.length > 0 && (
                  <span className="ml-0.5 text-[10px] font-mono" style={{ color: 'var(--eval-accent)' }}>{library.trashFolders.length + library.trashQuizzes.length}</span>
                )}
                {tab.id === 'rooms' && activeRoomsCount > 0 && (
                  <span className="ml-0.5 text-[10px] font-mono" style={{ color: 'var(--eval-accent)' }}>
                    {activeRoomsCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Content Area */}
      {loading ? (
        <div className="eval-card p-12 text-center text-sm" style={{ color: 'var(--eval-muted)' }}>
          Loading workspace...
        </div>
      ) : editingQuiz ? (
        <QuizEditorPanel
          quiz={editingQuiz}
          onBack={() => {
            setEditingQuiz(null);
            loadLibrary();
          }}
          onSaved={(updated) => {
            setEditingQuiz(updated);
            loadLibrary();
          }}
        />
      ) : (
        <>
          {(activeTab === 'library' || activeTab === 'trash') && (
            <LibraryPanel
              folders={library.folders}
              quizzes={library.quizzes}
              trashFolders={library.trashFolders}
              trashQuizzes={library.trashQuizzes}
              onRefresh={loadLibrary}
              onEditQuiz={(quiz) => setEditingQuiz(quiz)}
              onAssignQuiz={(quiz) => setAssigningQuiz(quiz)}
              onLaunchLive={(quiz) => {
                setInitialRoomQuiz(quiz);
                setActiveTab('rooms');
              }}
              view={activeTab}
            />
          )}

          {activeTab === 'roster' && (
            <RosterPanel
              entries={roster.entries}
              groups={roster.groups}
              onRefresh={loadRoster}
            />
          )}

          {activeTab === 'groups' && (
            <GroupManagementPanel groups={roster.groups} entries={roster.entries} onRefresh={loadRoster} />
          )}

          {activeTab === 'assignments' && (
            <AssignmentPanel
              assignments={assignments}
              onRefresh={loadAssignments}
            />
          )}

          {activeTab === 'rooms' && (
            <RoomsPanel
              rooms={rooms}
              quizzes={library.quizzes}
              initialQuiz={initialRoomQuiz}
              onClearInitialQuiz={() => setInitialRoomQuiz(null)}
              onRefresh={loadRooms}
              onViewReport={(target) => {
                setInitialReportTarget(target);
                setActiveTab('reports', { reportType: target.type, reportId: target.id });
              }}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsPanel
              initialTarget={initialReportTarget}
              onSelectTarget={(target) => {
                setActiveTab('reports', target ? { reportType: target.type, reportId: target.id } : { reportType: null, reportId: null });
              }}
            />
          )}
        </>
      )}

      {/* Assign Quiz Modal */}
      {assigningQuiz && (
        <AssignQuizModal
          quiz={assigningQuiz}
          groups={roster.groups}
          rosterEntries={roster.entries}
          onClose={() => setAssigningQuiz(null)}
          onAssigned={() => loadAssignments()}
        />
      )}

      {/* Teacher Profile Modal */}
      {showProfileModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowProfileModal(false);
          }}
        >
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-md rounded-md border bg-[var(--eval-bg)] p-5 shadow-lg space-y-3"
            style={{ borderColor: 'var(--eval-border-strong)' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="teacher-profile-title"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="teacher-profile-title" className="text-sm font-semibold">Teacher Profile</h3>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--eval-muted)' }}>
                  Shown to students when you invite them to your Roster workspace.
                </p>
              </div>
              <button type="button" onClick={() => setShowProfileModal(false)} aria-label="Close" className="eval-btn-ghost h-7 w-7 p-0 rounded-md">
                ×
              </button>
            </div>
            <label className="block text-xs font-medium">
              Full Name
              <input
                className="eval-input mt-1 w-full text-xs"
                value={teacherProfile.displayName}
                onChange={(e) => setTeacherProfile({ ...teacherProfile, displayName: e.target.value })}
                required
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-medium">
                Designation
                <input
                  className="eval-input mt-1 w-full text-xs"
                  value={teacherProfile.designation}
                  onChange={(e) => setTeacherProfile({ ...teacherProfile, designation: e.target.value })}
                  placeholder="e.g. Assistant Professor"
                />
              </label>
              <label className="block text-xs font-medium">
                Institution
                <input
                  className="eval-input mt-1 w-full text-xs"
                  value={teacherProfile.institutionName}
                  onChange={(e) => setTeacherProfile({ ...teacherProfile, institutionName: e.target.value })}
                  placeholder="e.g. Grezorea University"
                />
              </label>
            </div>
            <label className="block text-xs font-medium">
              Subjects Taught
              <input
                className="eval-input mt-1 w-full text-xs"
                value={teacherProfile.subjects}
                onChange={(e) => setTeacherProfile({ ...teacherProfile, subjects: e.target.value })}
                placeholder="e.g. Data Structures, Algorithms, DBMS"
              />
            </label>
            <label className="block text-xs font-medium">
              Info for Students <span style={{ color: 'var(--eval-muted)' }}>(optional)</span>
              <textarea
                className="eval-input mt-1 w-full text-xs"
                rows={2}
                value={teacherProfile.bio}
                onChange={(e) => setTeacherProfile({ ...teacherProfile, bio: e.target.value })}
                placeholder="Course instructions, office hours, or welcome note"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setShowProfileModal(false)} className="eval-btn-secondary h-9 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={savingProfile} className="eval-btn-primary h-9 py-1.5 text-xs">
                Save Profile
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
