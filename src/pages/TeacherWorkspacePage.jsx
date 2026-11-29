import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  CalendarClock,
  FolderTree,
  Menu,
  Radio,
  UserCog,
  Users,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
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
  const validTabIds = new Set([...TABS.map((t) => t.id), 'profile']);
  const activeTab = validTabIds.has(tabParam) ? tabParam : 'library';

  const folderParam = searchParams.get('folder') || null;
  const quizParam = searchParams.get('quiz') || null;
  const groupParam = searchParams.get('group') || null;
  const reportTypeParam = searchParams.get('reportType');
  const reportIdParam = searchParams.get('reportId');

  const updateUrlParams = useCallback((updates = {}) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      Object.entries(updates).forEach(([k, v]) => {
        if (v === null || v === undefined || v === '') next.delete(k);
        else next.set(k, v);
      });
      return next;
    }, { replace: false });
  }, [setSearchParams]);

  const setActiveTab = useCallback((nextTab, extraParams = {}) => {
    updateUrlParams({
      tab: nextTab,
      ...(nextTab !== 'library' ? { folder: null, quiz: null } : {}),
      ...(nextTab !== 'groups' ? { group: null } : {}),
      ...(nextTab !== 'reports' ? { reportType: null, reportId: null } : {}),
      ...extraParams,
    });
  }, [updateUrlParams]);

  const [loading, setLoading] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [teacherProfile, setTeacherProfile] = useState(() => readStoredTeacherProfile(user));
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
    if (!quizParam) {
      setEditingQuiz(null);
      return;
    }
    const found = library.quizzes.find((q) => q.id === quizParam);
    if (found) setEditingQuiz(found);
  }, [quizParam, library.quizzes]);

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
        try {
          const { data: authData } = await supabase.auth.getUser();
          if (authData?.user) {
            await supabase.auth.updateUser({
              data: {
                full_name: clean.displayName,
                institution_name: clean.institutionName,
                designation: clean.designation,
                subjects: clean.subjects,
                bio: clean.bio,
              },
            });
            const { error: profileErr } = await supabase
              .from('users_profile')
              .update({ display_name: clean.displayName, institution_name: clean.institutionName })
              .eq('auth_uid', authData.user.id);
            if (profileErr) throw profileErr;
          }
        } catch (syncErr) {
          console.warn('Profile sync warning:', syncErr?.message || syncErr);
        }
      }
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
  const trashCount = library.trashFolders.length + library.trashQuizzes.length;
  const activeRosterCount = roster.entries.filter((r) => r.status === 'active').length;
  const displayTeacherName = teacherProfile.displayName || user?.displayName || 'Instructor';
  const avatarUrl = user?.avatarUrl || '';
  const initials = displayTeacherName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'T';

  const renderAvatar = (sizeClass = 'h-7 w-7 text-[11px]') =>
    avatarUrl ? (
      <img
        src={avatarUrl}
        alt={displayTeacherName}
        className={`${sizeClass} shrink-0 rounded-full object-cover`}
      />
    ) : (
      <span
        className={`${sizeClass} inline-flex shrink-0 items-center justify-center rounded-full font-semibold`}
        style={{ backgroundColor: 'var(--eval-accent)', color: '#f2f4f3' }}
      >
        {initials}
      </span>
    );

  const renderSidebarContent = (isCollapsed = false) => (
    <div className="flex h-full flex-col justify-between overflow-y-auto">
      <div className="space-y-3">
        {/* Top: Just User Name + Collapse Toggle */}
        <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'} gap-2 px-2 py-1`}>
          {!isCollapsed && (
            <div className="min-w-0 truncate text-sm font-semibold" title={displayTeacherName}>
              {displayTeacherName}
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden md:inline-flex h-8 w-8 p-1 items-center justify-center shrink-0 bg-transparent hover:bg-transparent border-0 cursor-pointer opacity-80 hover:opacity-100 transition-opacity"
          >
            <img
              src="/sidebar-icon.png"
              alt=""
              className={`h-5 w-5 object-contain transition-transform ${isCollapsed ? 'rotate-180' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            aria-label="Close navigation"
            className="md:hidden eval-btn-ghost h-7 w-7 p-0 items-center justify-center shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Links (no left border on active, uses hover-like muted fill) */}
        <nav className="space-y-0.5" role="tablist" aria-label="Workspace sections">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id && !editingQuiz;
            const badge =
              tab.id === 'trash' && trashCount > 0
                ? trashCount
                : tab.id === 'rooms' && activeRoomsCount > 0
                  ? activeRoomsCount
                  : null;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                title={isCollapsed ? tab.label : undefined}
                onClick={() => {
                  setEditingQuiz(null);
                  setActiveTab(tab.id);
                  setMobileSidebarOpen(false);
                }}
                className={`flex w-full items-center ${isCollapsed ? 'justify-center px-2' : 'justify-between px-2.5'} py-2 rounded-md text-xs transition-colors ${
                  active ? 'bg-[var(--eval-surface-muted)] font-semibold' : 'font-medium hover:bg-[var(--eval-surface-muted)]'
                }`}
                style={{
                  color: active ? 'var(--eval-ink)' : 'var(--eval-muted)',
                }}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" style={active ? { color: 'var(--eval-accent)' } : undefined} />
                  {!isCollapsed && <span className="truncate">{tab.label}</span>}
                </span>
                {!isCollapsed && badge !== null && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded" style={{ color: 'var(--eval-accent)', backgroundColor: 'var(--eval-surface)' }}>
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Profile & Quick Status */}
      <div className="pt-3 mt-3 border-t space-y-2" style={{ borderColor: 'var(--eval-border)' }}>
        {!isCollapsed && (
          <div className="flex items-center justify-between gap-2 px-2 text-[11px]" style={{ color: 'var(--eval-muted)' }}>
            <span>Rooms: <strong className="font-mono" style={{ color: 'var(--eval-ink)' }}>{activeRoomsCount}</strong></span>
            <span>Active: <strong className="font-mono" style={{ color: 'var(--eval-ink)' }}>{activeRosterCount}/{roster.entries.length}</strong></span>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            setEditingQuiz(null);
            setActiveTab('profile');
            setMobileSidebarOpen(false);
          }}
          title="Teacher Profile"
          className={`flex w-full items-center ${isCollapsed ? 'justify-center px-1' : 'gap-2.5 px-2'} py-2 rounded-md text-left transition-colors ${
            activeTab === 'profile' ? 'bg-[var(--eval-surface-muted)] font-semibold' : 'hover:bg-[var(--eval-surface-muted)]'
          }`}
        >
          {renderAvatar()}
          {!isCollapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium" style={{ color: 'var(--eval-ink)' }}>
                {displayTeacherName}
              </div>
              <div className="truncate text-[10px]" style={{ color: 'var(--eval-muted)' }}>
                {teacherProfile.designation || 'Edit Teacher Profile'}
              </div>
            </div>
          )}
          {!isCollapsed && <UserCog className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--eval-muted)' }} />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      {/* Mobile Slide-Over Sidebar */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileSidebarOpen(false)} />
          <aside
            className="relative z-10 w-72 max-w-[85vw] h-full p-3 border-r shadow-lg"
            style={{ backgroundColor: 'var(--eval-bg)', borderColor: 'var(--eval-border)' }}
          >
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Desktop Edge-to-Edge Left Sidebar from top-0 (no border-radius, border ONLY on right side) */}
      <aside
        className={`hidden md:block shrink-0 sticky top-0 h-screen border-r p-3 transition-all duration-200 ${
          sidebarCollapsed ? 'w-16' : 'w-64 lg:w-72'
        }`}
        style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Right Column: Navbar + Mobile Bar + Main Workspace + Footer */}
      <div className="min-w-0 flex-1 flex flex-col">
        <Navbar />

        {/* Mobile / Short-screen Compact Workspace Bar */}
        <div className="flex md:hidden items-center justify-between gap-3 px-4 py-2.5 border-b" style={{ borderColor: 'var(--eval-border)' }}>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            className="eval-btn-secondary h-8 px-2.5 py-1 text-xs"
            aria-label="Open workspace menu"
          >
            <Menu className="h-4 w-4" />
            <span>{TABS.find((t) => t.id === activeTab)?.label || (activeTab === 'profile' ? 'Teacher Profile' : 'Workspace')}</span>
          </button>
          <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--eval-muted)' }}>
            <span>Rooms: <strong className="font-mono" style={{ color: 'var(--eval-ink)' }}>{activeRoomsCount}</strong></span>
            <span>Active: <strong className="font-mono" style={{ color: 'var(--eval-ink)' }}>{activeRosterCount}/{roster.entries.length}</strong></span>
          </div>
        </div>

        <main className="flex-1">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5">
          {loading ? (
            <div className="eval-card p-12 text-center text-sm" style={{ color: 'var(--eval-muted)' }}>
              Loading workspace...
            </div>
          ) : editingQuiz ? (
            <QuizEditorPanel
              quiz={editingQuiz}
              onBack={() => {
                setEditingQuiz(null);
                updateUrlParams({ quiz: null });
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
                  initialFolderId={folderParam}
                  onFolderChange={(nextFolderId) => updateUrlParams({ tab: activeTab, folder: nextFolderId })}
                  onEditQuiz={(quiz) => {
                    setEditingQuiz(quiz);
                    updateUrlParams({ tab: 'library', quiz: quiz.id });
                  }}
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
                <GroupManagementPanel
                  groups={roster.groups}
                  entries={roster.entries}
                  onRefresh={loadRoster}
                  initialGroupId={groupParam}
                  onGroupChange={(nextGroupId) => updateUrlParams({ tab: 'groups', group: nextGroupId })}
                />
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

              {activeTab === 'profile' && (
                <section aria-labelledby="teacher-profile-title" className="eval-card p-5 sm:p-6 space-y-5 max-w-3xl">
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b" style={{ borderColor: 'var(--eval-border)' }}>
                    <div className="flex items-center gap-3.5 min-w-0">
                      {renderAvatar('h-12 w-12 text-base')}
                      <div className="min-w-0">
                        <h2 id="teacher-profile-title" className="text-base font-semibold truncate">
                          {displayTeacherName}
                        </h2>
                        <p className="text-xs truncate" style={{ color: 'var(--eval-muted)' }}>
                          {user?.email || 'Instructor'} · Shared with students when you invite them to Roster.
                        </p>
                      </div>
                    </div>
                  </div>

                  <form onSubmit={handleSaveProfile} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="block text-xs font-medium">
                        Email Address <span style={{ color: 'var(--eval-muted)' }}>(read-only)</span>
                        <input
                          type="email"
                          className="eval-input mt-1 w-full text-xs opacity-70 cursor-not-allowed"
                          value={user?.email || ''}
                          disabled
                          readOnly
                        />
                      </label>

                      <label className="block text-xs font-medium">
                        Full Name
                        <input
                          className="eval-input mt-1 w-full text-xs"
                          value={teacherProfile.displayName}
                          onChange={(e) => setTeacherProfile({ ...teacherProfile, displayName: e.target.value })}
                          required
                        />
                      </label>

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
                        rows={4}
                        value={teacherProfile.bio}
                        onChange={(e) => setTeacherProfile({ ...teacherProfile, bio: e.target.value })}
                        placeholder="Course instructions, office hours, or welcome note"
                      />
                    </label>

                    <div className="flex justify-end gap-2 pt-2">
                      <button type="submit" disabled={savingProfile} className="eval-btn-primary h-9 px-4 py-1.5 text-xs">
                        {savingProfile ? 'Saving…' : 'Save Profile'}
                      </button>
                    </div>
                  </form>
                </section>
              )}
            </>
          )}
          </div>
        </main>
        <Footer />
      </div>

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
    </div>
  );
}
