import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronRight,
  Copy,
  Edit3,
  Folder,
  FolderPlus,
  Home,
  Move,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Send,
  Trash2,
  FileText,
  Download,
  Upload,
  ChevronDown,
  LoaderCircle,
  Users,
  ClipboardList,
  Paperclip,
} from 'lucide-react';
import { api } from '../../lib/api';
import { assignClassroomTask, createClassroomTask, deleteClassroomTask, fetchTeacherClassroomData, getGroupDescendantIds, moveClassroomTaskInLibrary } from '../../lib/classroomService';
import { compressFileLossless, formatBytes } from '../../lib/fileCompression';
import { useToast } from '../Toast';
import ActionMenu from '../ActionMenu';
import ProgressOverlay from '../ProgressOverlay';

const LIBRARY_ORDER_KEY = 'roster.library.order.v1';

function DragGrip12({ draggable = false, onDragStart, onDragEnd }) {
  return (
    <span
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className="inline-grid grid-cols-3 gap-[2.5px] p-1 rounded cursor-grab active:cursor-grabbing opacity-55 group-hover:opacity-100 transition-opacity shrink-0"
      style={{ color: 'var(--eval-muted)' }}
      role={draggable ? 'button' : undefined}
      aria-label={draggable ? 'Drag item' : undefined}
      aria-hidden={draggable ? undefined : 'true'}
      title="Drag to reorder or drop into a folder"
    >
      {Array.from({ length: 12 }).map((_, i) => (
        <span
          key={i}
          className="w-[3px] h-[3px] rounded-full bg-current"
        />
      ))}
    </span>
  );
}

function readCustomOrder() {
  try {
    return JSON.parse(localStorage.getItem(LIBRARY_ORDER_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeCustomOrder(orderMap) {
  try {
    localStorage.setItem(LIBRARY_ORDER_KEY, JSON.stringify(orderMap));
  } catch {
    // Ignore storage quota errors
  }
}

export default function LibraryPanel({
  folders,
  quizzes,
  trashFolders,
  trashQuizzes,
  onRefresh,
  onEditQuiz,
  onAssignQuiz,
  onLaunchLive,
  onManageSubject = null,
  groups = [],
  rosterEntries = [],
  view = 'library',
  initialFolderId = null,
  onFolderChange = null,
}) {
  const [currentFolderId, setCurrentFolderIdState] = useState(initialFolderId);
  const setCurrentFolderId = (nextId) => {
    const normalized = nextId || null;
    setCurrentFolderIdState(normalized);
    onFolderChange?.(normalized);
  };
  React.useEffect(() => {
    setCurrentFolderIdState(initialFolderId || null);
  }, [initialFolderId]);
  const showTrash = view === 'trash';
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState(() => (Object.keys(readCustomOrder()).length ? 'custom' : 'name'));
  const [customOrder, setCustomOrder] = useState(() => readCustomOrder());
  const [dragState, setDragState] = useState(null); // { kind: 'folder'|'quiz', id: string, title: string }
  const [dropTarget, setDropTarget] = useState(null); // { kind: 'folder'|'quiz'|'breadcrumb', id: string|null, mode: 'inside'|'before'|'after' }
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderIsSubject, setNewFolderIsSubject] = useState(true);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [movingItem, setMovingItem] = useState(null);
  const [renamingFolder, setRenamingFolder] = useState(null);
  const [importing, setImporting] = useState(false);
  const [quizImportBusy, setQuizImportBusy] = useState(false);
  const [quizImportProgress, setQuizImportProgress] = useState(null);
  const [creatingFolders, setCreatingFolders] = useState(false);
  const [folderProgress, setFolderProgress] = useState(null);
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [opProgress, setOpProgress] = useState(null);
  const [folderImportFile, setFolderImportFile] = useState('');
  const [folderViewMode, setFolderViewMode] = useState('text');
  const [expandedFolders, setExpandedFolders] = useState(() => new Set());
  const [folderPaths, setFolderPaths] = useState('');
  const [assignments, setAssignments] = useState([]);
  const [assignmentSubmissions, setAssignmentSubmissions] = useState([]);
  const [showAssignmentDialog, setShowAssignmentDialog] = useState(false);
  const [showAssignmentImportDialog, setShowAssignmentImportDialog] = useState(false);
  const [assigningTask, setAssigningTask] = useState(null);
  const [assignTargetType, setAssignTargetType] = useState('subject');
  const [assignSubjectId, setAssignSubjectId] = useState('');
  const [assignGroupIds, setAssignGroupIds] = useState([]);
  const [assignStudentEmails, setAssignStudentEmails] = useState([]);
  const [assigningTaskBusy, setAssigningTaskBusy] = useState(false);
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [assignmentImportBusy, setAssignmentImportBusy] = useState(false);
  const [assignmentTitle, setAssignmentTitle] = useState('');
  const [assignmentInstructions, setAssignmentInstructions] = useState('');
  const [assignmentKind, setAssignmentKind] = useState('assignment');
  const [assignmentSubmission, setAssignmentSubmission] = useState('any');
  const [assignmentPoints, setAssignmentPoints] = useState(100);
  const [assignmentDueAt, setAssignmentDueAt] = useState('');
  const [assignmentFolderId, setAssignmentFolderId] = useState('');
  const [assignmentAttachment, setAssignmentAttachment] = useState(null);
  const assignmentImportInputRef = useRef(null);
  const { showToast } = useToast();

  const loadAssignments = async () => {
    try {
      const data = await fetchTeacherClassroomData();
      setAssignments(data.tasks || []);
      setAssignmentSubmissions(data.submissions || []);
    } catch (error) {
      showToast(error.message || 'Could not load assignments.', 'error');
    }
  };

  useEffect(() => { loadAssignments(); }, []);

  const parseCsv = (text) => {
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (quoted && char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { row.push(cell); cell = ''; }
      else if ((char === '\n' || char === '\r') && !quoted) {
        if (char === '\r' && text[i + 1] === '\n') i += 1;
        row.push(cell); if (row.some((value) => value.trim())) rows.push(row);
        row = []; cell = '';
      } else cell += char;
    }
    row.push(cell); if (row.some((value) => value.trim())) rows.push(row);
    if (!rows.length) throw new Error('The CSV file is empty.');
    const headers = rows.shift().map((value) => value.trim().toLowerCase());
    return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] || ''])));
  };

  const handleImport = async (event) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file || quizImportBusy) return;
    setQuizImportBusy(true);
    setQuizImportProgress({ done: 0, total: 0 });
    try {
      let imported = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text());
        imported = Array.isArray(parsed) ? parsed : parsed.quizzes;
        if (!Array.isArray(imported)) throw new Error('JSON must contain a quizzes array.');
      } else {
        const byTitle = new Map();
        parseCsv(await file.text()).forEach((row, rowIndex) => {
          const title = String(row.quiz_title || row.title || '').trim();
          const prompt = String(row.question || row.prompt || '').trim();
          if (!title || !prompt) throw new Error(`CSV row ${rowIndex + 2}: quiz_title and question are required.`);
          if (!byTitle.has(title)) byTitle.set(title, { title, subject: row.subject || 'General', description: row.description || '', draftQuestions: [] });
          const type = row.type || 'mcq';
          const options = type === 'tf' ? ['True', 'False'] : ['option_a', 'option_b', 'option_c', 'option_d'].map((key) => String(row[key] || '').trim()).filter(Boolean);
          const key = String(row.correct_option || '').trim();
          const correctAnswer = type === 'tf' ? /^true$/i.test(key) : Math.max(0, ['a', 'b', 'c', 'd'].indexOf(key.toLowerCase()));
          if (type !== 'short_answer' && (options.length < 2 || !['a', 'b', 'c', 'd'].includes(key.toLowerCase()))) throw new Error(`CSV row ${rowIndex + 2}: provide at least two options and correct_option a, b, c, or d.`);
          byTitle.get(title).draftQuestions.push({ id: `q_${crypto.randomUUID()}`, type, prompt, text: prompt, options, correctAnswer, acceptedAnswers: type === 'short_answer' ? [key] : [], explanation: row.explanation || '', points: 1 });
        });
        imported = [...byTitle.values()];
      }
      if (!imported.length || imported.length > 500) throw new Error('Import must include between 1 and 500 quizzes.');
      const prepared = imported.map((quiz) => {
        if (!quiz || typeof quiz.title !== 'string' || !quiz.title.trim() || !Array.isArray(quiz.draftQuestions)) {
          throw new Error('Each quiz needs a title and a draftQuestions array. Download the template for the supported format.');
        }
        if (quiz.draftQuestions.length > 500) throw new Error(`Quiz "${quiz.title}" has over 500 questions.`);
        return {
          title: quiz.title.trim().slice(0, 160),
          subject: String(quiz.subject || 'General').slice(0, 80),
          description: String(quiz.description || '').slice(0, 2000),
          folderId: currentFolderId,
          settings: quiz.settings || { passMark: 50, shuffleOptions: false },
          draftQuestions: quiz.draftQuestions,
        };
      });
      setQuizImportProgress({ done: 0, total: prepared.length });
      setOpProgress({ title: 'Importing Quizzes', fileName: file.name, totalRows: prepared.length, done: 0, total: prepared.length });
      let count = 0;
      const CHUNK = 25;
      for (let i = 0; i < prepared.length; i += CHUNK) {
        const chunk = prepared.slice(i, i + CHUNK);
        await api.post('/api/library/quizzes/bulk', { items: chunk });
        count += chunk.length;
        setQuizImportProgress({ done: count, total: prepared.length });
        setOpProgress({ title: 'Importing Quizzes', fileName: file.name, totalRows: prepared.length, done: count, total: prepared.length });
      }
      await onRefresh();
      setImporting(false);
      showToast(`Imported ${count} quiz${count === 1 ? '' : 'zes'} into this folder.`);
    } catch (error) { showToast(error.message || 'Could not import the quiz file.', 'error'); }
    finally { setQuizImportBusy(false); setQuizImportProgress(null); setOpProgress(null); }
  };

  const download = (name, content, type) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a'); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
  };

  const exportQuizzes = (format) => {
    const list = visibleQuizzes;
    if (format === 'json') download('roster-quizzes.json', JSON.stringify({ version: 1, quizzes: list.map(({ id, createdAt, updatedAt, ...quiz }) => quiz) }, null, 2), 'application/json');
    else {
      const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
      const lines = ['quiz_title,subject,question,type,option_a,option_b,option_c,option_d,correct_option,explanation'];
      list.forEach((quiz) => {
        (quiz.draftQuestions || []).forEach((q) => {
          const answer = q.type === 'tf'
            ? (q.correctAnswer === false ? 'false' : 'true')
            : q.type === 'short_answer'
              ? (q.acceptedAnswers || [q.correctAnswer])[0]
              : (['a', 'b', 'c', 'd'][Number(q.correctAnswer)] || q.correctAnswer);
          const cells = [quiz.title, quiz.subject, q.prompt || q.text, q.type || 'mcq', ...(q.options || []).slice(0, 4)];
          while (cells.length < 8) cells.push('');
          cells.push(answer, q.explanation || '');
          lines.push(cells.map(quote).join(','));
        });
      });
      download('roster-quizzes.csv', lines.join('\r\n'), 'text/csv;charset=utf-8');
    }
    showToast(`Exported ${list.length} quiz${list.length === 1 ? '' : 'zes'} as ${format.toUpperCase()}.`);
  };

  const openAssignmentDialog = () => {
    const rootId = activeSubjectFolderId || folders.find((folder) => folder.isSubject || !folder.parentId)?.id || '';
    setAssignmentFolderId(rootId);
    setAssignmentTitle('');
    setAssignmentInstructions('');
    setAssignmentKind('assignment');
    setAssignmentSubmission('any');
    setAssignmentPoints(100);
    setAssignmentDueAt('');
    setAssignmentAttachment(null);
    setShowAssignmentDialog(true);
  };

  const openAssignTaskDialog = (task) => {
    setAssigningTask(task);
    setAssignTargetType(task.folder_id ? 'subject' : 'subject');
    setAssignSubjectId(task.folder_id || activeSubjectFolderId || folders.find((folder) => folder.isSubject || !folder.parentId)?.id || '');
    setAssignGroupIds([]);
    setAssignStudentEmails([]);
  };

  const publishTaskAssignment = async (event) => {
    event.preventDefault();
    if (!assigningTask) return;
    setAssigningTaskBusy(true);
    try {
      const expandedGroups = [...new Set(assignGroupIds.flatMap((id) => getGroupDescendantIds(groups, id)))];
      const result = await assignClassroomTask({
        taskId: assigningTask.id,
        targetType: assignTargetType,
        subjectFolderId: assignSubjectId || null,
        targetGroupIds: expandedGroups,
        targetEmails: assignStudentEmails,
      });
      await loadAssignments();
      setAssigningTask(null);
      const status = result.emailStatus || { sent: 0, failed: 0 };
      showToast(`Assignment saved. ${status.sent} notification email(s) sent${status.failed ? `; ${status.failed} failed` : ''}.`, status.failed ? 'warning' : 'success');
    } catch (error) {
      showToast(error.message || 'Could not assign this task.', 'error');
    } finally {
      setAssigningTaskBusy(false);
    }
  };

  const handleAssignmentAttachmentPick = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      showToast('Assignment attachments must be 50 MB or smaller.', 'warning');
      return;
    }
    try {
      const result = await compressFileLossless(file);
      setAssignmentAttachment({ ...result, contentType: file.type || 'application/octet-stream' });
    } catch (error) {
      showToast(error.message || 'Could not process the assignment attachment.', 'error');
    }
  };

  const publishLibraryAssignment = async (event) => {
    event.preventDefault();
    if (!assignmentTitle.trim()) {
      showToast('Enter an assignment title.', 'warning');
      return;
    }
    setAssignmentBusy(true);
    try {
      const created = await createClassroomTask({
        folderId: assignmentFolderId || null,
        libraryFolderId: currentFolderId || assignmentFolderId || null,
        title: assignmentTitle.trim(),
        instructions: assignmentInstructions,
        attachmentFileDataUrl: assignmentAttachment?.dataUrl || '',
        attachmentFileName: assignmentAttachment?.fileName || '',
        attachmentIsCompressed: Boolean(assignmentAttachment?.compressed),
        attachmentContentType: assignmentAttachment?.contentType || '',
        dueAt: assignmentDueAt ? new Date(assignmentDueAt).toISOString() : null,
        maxPoints: assignmentPoints,
        targetType: assignmentFolderId ? 'subject' : 'students',
        submissionType: assignmentSubmission,
        taskKind: assignmentKind,
      });
      await loadAssignments();
      setShowAssignmentDialog(false);
      const emailStatus = created.emailStatus || { sent: 0, failed: 0 };
      showToast(assignmentFolderId
        ? `Assignment published to the selected subject. ${emailStatus.sent} notification email(s) sent${emailStatus.failed ? `; ${emailStatus.failed} failed` : ''}.`
        : 'Independent assignment saved in the Library. Assign it later from its row or drag it into a subject folder.', emailStatus.failed ? 'warning' : 'success');
    } catch (error) {
      showToast(error.message || 'Could not publish assignment.', 'error');
    } finally {
      setAssignmentBusy(false);
    }
  };

  const exportAssignments = (format) => {
    const list = visibleAssignments.map((task) => ({
      title: task.title,
      subject: folders.find((folder) => folder.id === task.folder_id)?.name || '',
      task_kind: task.task_kind || 'assignment',
      instructions: task.instructions || '',
      max_points: task.max_points ?? 100,
      due_at: task.due_at || '',
      submission_type: task.submission_type || 'any',
      reference_url: task.attachment_path ? '' : task.attachment_url || '',
    }));
    if (format === 'json') {
      download('roster-assignments.json', JSON.stringify({ version: 1, assignments: list }, null, 2), 'application/json');
    } else {
      const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
      const headers = ['title', 'subject', 'task_kind', 'instructions', 'max_points', 'due_at', 'submission_type', 'reference_url'];
      download('roster-assignments.csv', [headers.join(','), ...list.map((item) => headers.map((key) => quote(item[key])).join(','))].join('\r\n'), 'text/csv;charset=utf-8');
    }
    showToast(`Exported ${list.length} assignment${list.length === 1 ? '' : 's'} as ${format.toUpperCase()}.`);
  };

  const importAssignments = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || assignmentImportBusy) return;
    setAssignmentImportBusy(true);
    try {
      let rows;
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text());
        rows = Array.isArray(parsed) ? parsed : parsed.assignments;
        if (!Array.isArray(rows)) throw new Error('JSON must contain an assignments array.');
      } else {
        rows = parseCsv(await file.text());
      }
      if (!rows.length || rows.length > 200) throw new Error('Import between 1 and 200 assignments at a time.');
      const subjects = folders.filter((folder) => folder.isSubject || !folder.parentId);
      const prepared = rows.map((row, index) => {
        const title = String(row.title || row.assignment_title || '').trim();
        if (!title) throw new Error(`Assignment ${index + 1} is missing a title.`);
        const subjectName = String(row.subject || row.subject_name || '').trim();
        const namedSubject = subjectName ? subjects.find((folder) => folder.name.toLowerCase() === subjectName.toLowerCase()) : null;
        if (subjectName && !namedSubject) throw new Error(`Subject "${subjectName}" for assignment "${title}" was not found.`);
        const subject = namedSubject || (subjectName ? null : subjects.find((folder) => folder.id === (assignmentFolderId || activeSubjectFolderId)) || null);
        if (subjectName && !subject) throw new Error(`Subject "${subjectName}" for assignment "${title}" was not found.`);
        return { title, subject, instructions: String(row.instructions || row.description || ''), attachmentUrl: String(row.reference_url || row.attachment_url || ''), taskKind: row.task_kind === 'lab_task' ? 'lab_task' : 'assignment', submissionType: ['text', 'file', 'link', 'any'].includes(row.submission_type) ? row.submission_type : 'any', maxPoints: Math.max(1, Number(row.max_points || 100)), dueAt: row.due_at ? new Date(row.due_at).toISOString() : null };
      });
      let sent = 0;
      let failed = 0;
      for (const row of prepared) {
        const created = await createClassroomTask({ folderId: row.subject?.id || null, libraryFolderId: currentFolderId || row.subject?.id || null, title: row.title, instructions: row.instructions, attachmentUrl: row.attachmentUrl, taskKind: row.taskKind, submissionType: row.submissionType, maxPoints: row.maxPoints, dueAt: row.dueAt, targetType: row.subject ? 'subject' : 'students', targetEmails: [] });
        sent += Number(created.emailStatus?.sent || 0);
        failed += Number(created.emailStatus?.failed || 0);
      }
      await loadAssignments();
      setShowAssignmentImportDialog(false);
      const independentCount = prepared.filter((row) => !row.subject).length;
      showToast(`Imported ${prepared.length} assignment${prepared.length === 1 ? '' : 's'}; ${independentCount} saved independently, ${sent} notification email(s) sent${failed ? ` and ${failed} failed` : ''}.`, failed ? 'warning' : 'success');
    } catch (error) {
      showToast(error.message || 'Could not import assignments.', 'error');
    } finally {
      setAssignmentImportBusy(false);
    }
  };

  const exportFolders = (format) => {
    const byId = new Map(folders.map((f) => [f.id, f]));
    const buildPath = (folder) => {
      const parts = [folder.name];
      let cursor = folder.parentId;
      const seen = new Set([folder.id]);
      while (cursor && byId.has(cursor) && !seen.has(cursor)) {
        seen.add(cursor);
        const parent = byId.get(cursor);
        parts.unshift(parent.name);
        cursor = parent.parentId;
      }
      return parts.join(' / ');
    };
    const list = folders.map((f) => ({ path: buildPath(f), name: f.name, isSubject: Boolean(f.isSubject) }));
    if (format === 'json') {
      download('roster-folders.json', JSON.stringify({ version: 1, folders: list }, null, 2), 'application/json');
    } else {
      const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = ['path,is_subject', ...list.map((item) => [item.path, item.isSubject ? 'true' : 'false'].map(quote).join(','))];
      download('roster-folders.csv', lines.join('\r\n'), 'text/csv;charset=utf-8');
    }
    showToast(`Exported ${list.length} folder${list.length === 1 ? '' : 's'} as ${format.toUpperCase()}.`);
  };

  const breadcrumbs = useMemo(() => {
    const chain = [];
    let cursor = currentFolderId;
    const byId = new Map(folders.map((f) => [f.id, f]));
    const seen = new Set();
    while (cursor && byId.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      const f = byId.get(cursor);
      chain.unshift(f);
      cursor = f.parentId;
    }
    return chain;
  }, [folders, currentFolderId]);
  const activeSubjectFolderId = [...breadcrumbs].reverse().find((folder) => folder.isSubject)?.id || breadcrumbs[0]?.id || '';

  const visibleFolders = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = q
      ? folders.filter((f) => f && String(f.name || '').toLowerCase().includes(q))
      : folders.filter((f) => f && (f.parentId || null) === currentFolderId);

    const orderKey = `folders:${currentFolderId || 'root'}`;
    const savedIds = customOrder[orderKey] || [];
    const orderIndex = new Map(savedIds.map((id, idx) => [id, idx]));

    return [...list].sort((a, b) => {
      if (sortBy === 'custom' && (orderIndex.has(a.id) || orderIndex.has(b.id))) {
        const ia = orderIndex.has(a.id) ? orderIndex.get(a.id) : Number.MAX_SAFE_INTEGER;
        const ib = orderIndex.has(b.id) ? orderIndex.get(b.id) : Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
      }
      return sortBy === 'updated'
        ? new Date(b.updatedAt) - new Date(a.updatedAt)
        : String(a?.name || '').localeCompare(String(b?.name || ''));
    });
  }, [folders, currentFolderId, search, sortBy, customOrder]);

  const visibleQuizzes = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = q
      ? quizzes.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            (item.subject || '').toLowerCase().includes(q)
        )
      : quizzes.filter((item) => (item.folderId || null) === currentFolderId);

    const orderKey = `quizzes:${currentFolderId || 'root'}`;
    const savedIds = customOrder[orderKey] || [];
    const orderIndex = new Map(savedIds.map((id, idx) => [id, idx]));

    return [...list].sort((a, b) => {
      if (sortBy === 'custom' && (orderIndex.has(a.id) || orderIndex.has(b.id))) {
        const ia = orderIndex.has(a.id) ? orderIndex.get(a.id) : Number.MAX_SAFE_INTEGER;
        const ib = orderIndex.has(b.id) ? orderIndex.get(b.id) : Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
      }
      return sortBy === 'updated'
        ? new Date(b.updatedAt) - new Date(a.updatedAt)
        : a.title.localeCompare(b.title);
    });
  }, [quizzes, currentFolderId, search, sortBy, customOrder]);

  const visibleAssignments = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? assignments.filter((item) => `${item.title || ''} ${item.instructions || ''}`.toLowerCase().includes(q))
      : assignments.filter((item) => (item.library_folder_id ?? item.folder_id ?? null) === currentFolderId);
    return [...list].sort((a, b) => sortBy === 'updated'
      ? new Date(b.created_at || 0) - new Date(a.created_at || 0)
      : String(a.title || '').localeCompare(String(b.title || '')));
  }, [assignments, currentFolderId, search, sortBy]);

  const handleCreateFolder = async (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await api.post('/api/library/folders', {
        name: newFolderName.trim(),
        parentId: currentFolderId,
        isSubject: !currentFolderId && newFolderIsSubject,
      });
      setNewFolderName('');
      setShowNewFolder(false);
      showToast('Folder created.');
      onRefresh();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleCreateQuiz = async () => {
    const currentFolder = folders.find((f) => f.id === currentFolderId);
    try {
      const res = await api.post('/api/library/quizzes', {
        title: 'Untitled Quiz',
        subject: currentFolder ? currentFolder.name : 'General',
        folderId: currentFolderId,
        draftQuestions: [],
      });
      showToast('Created new quiz draft.');
      await onRefresh();
      onEditQuiz(res.quiz);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleDuplicate = async (quiz) => {
    try {
      await api.post(`/api/library/quizzes/${quiz.id}/duplicate`, {});
      showToast(`Duplicated "${quiz.title}".`);
      onRefresh();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleSoftDeleteQuiz = async (quiz) => {
    try {
      await api.del(`/api/library/quizzes/${quiz.id}`);
      showToast(`Moved "${quiz.title}" to Trash.`, 'info');
      onRefresh();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleSoftDeleteFolder = async (folder) => {
    if (!folder) return;
    try {
      await api.del(`/api/library/folders/${folder.id}`);
      if (currentFolderId === folder.id) setCurrentFolderId(folder.parentId || null);
      showToast(`Moved folder "${folder.name || 'Folder'}" to Trash.`, 'info');
      onRefresh();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const toggleSelectKey = (key) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleBulkMoveToTrash = async () => {
    if (!selectedKeys.size || bulkBusy) return;
    setBulkBusy(true);
    const items = [...selectedKeys];
    const total = items.length;
    setOpProgress({ title: 'Moving to Trash', done: 0, total });
    try {
      const CHUNK = 50;
      let done = 0;
      for (let i = 0; i < total; i += CHUNK) {
        const slice = items.slice(i, i + CHUNK);
        const folderIds = [];
        const quizIds = [];
        for (const itemKey of slice) {
          const [kind, id] = itemKey.split(':');
          if (kind === 'folder') {
            folderIds.push(id);
            if (currentFolderId === id) setCurrentFolderId(null);
          } else {
            quizIds.push(id);
          }
        }
        await api.post('/api/library/bulk-trash', { folderIds, quizIds });
        done += slice.length;
        setOpProgress({ title: 'Moving to Trash', done, total });
      }
      setSelectedKeys(new Set());
      setSelectionMode(false);
      await onRefresh();
      showToast(`Moved ${total} item${total === 1 ? '' : 's'} to Trash.`, 'info');
    } catch (err) {
      showToast(err.message || 'Could not delete selected items.', 'error');
    } finally {
      setBulkBusy(false);
      setOpProgress(null);
    }
  };

  const handleRestore = async (kind, id) => {
    try {
      await api.post(`/api/library/${kind}/${id}/restore`, {});
      await onRefresh();
      showToast('Item restored from Trash.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handlePermanentDelete = async (kind, id) => {
    try {
      await api.del(`/api/library/${kind}/${id}?permanent=true`);
      await onRefresh();
      showToast('Permanently deleted.', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleRestoreAll = async () => {
    if (bulkBusy || trashCount === 0) return;
    setBulkBusy(true);
    const total = trashCount;
    setOpProgress({ title: 'Restoring from Trash', done: 0, total });
    try {
      const CHUNK = 50;
      let done = 0;
      const all = [
        ...trashFolders.map((f) => ({ kind: 'folder', id: f.id })),
        ...trashQuizzes.map((q) => ({ kind: 'quiz', id: q.id })),
      ];
      for (let i = 0; i < all.length; i += CHUNK) {
        const slice = all.slice(i, i + CHUNK);
        await api.post('/api/library/bulk-restore', {
          folderIds: slice.filter((x) => x.kind === 'folder').map((x) => x.id),
          quizIds: slice.filter((x) => x.kind === 'quiz').map((x) => x.id),
        });
        done += slice.length;
        setOpProgress({ title: 'Restoring from Trash', done, total });
      }
      await onRefresh();
      showToast(`Restored ${total} item${total === 1 ? '' : 's'} from Trash.`);
    } catch (err) {
      showToast(err.message || 'Could not restore all items.', 'error');
    } finally {
      setBulkBusy(false);
      setOpProgress(null);
    }
  };

  const handleEmptyTrash = async () => {
    if (bulkBusy || trashCount === 0) return;
    setBulkBusy(true);
    const total = trashCount;
    setOpProgress({ title: 'Emptying Trash Permanently', done: 0, total });
    try {
      const CHUNK = 50;
      let done = 0;
      const all = [
        ...trashQuizzes.map((q) => ({ kind: 'quiz', id: q.id })),
        ...trashFolders.map((f) => ({ kind: 'folder', id: f.id })),
      ];
      for (let i = 0; i < all.length; i += CHUNK) {
        const slice = all.slice(i, i + CHUNK);
        await api.post('/api/library/bulk-delete', {
          folderIds: slice.filter((x) => x.kind === 'folder').map((x) => x.id),
          quizIds: slice.filter((x) => x.kind === 'quiz').map((x) => x.id),
        });
        done += slice.length;
        setOpProgress({ title: 'Emptying Trash Permanently', done, total });
      }
      await onRefresh();
      showToast('Trash emptied permanently.', 'info');
    } catch (err) {
      showToast(err.message || 'Could not empty Trash.', 'error');
    } finally {
      setBulkBusy(false);
      setOpProgress(null);
    }
  };

  const handleRenameSubmit = async (e) => {
    e.preventDefault();
    if (!renamingFolder || !renamingFolder.name.trim()) return;
    try {
      await api.patch(`/api/library/folders/${renamingFolder.id}`, { name: renamingFolder.name.trim() });
      setRenamingFolder(null);
      showToast('Folder renamed.');
      onRefresh();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const moveItemToFolder = async (item, targetFolderId, targetFolderName) => {
    if (!item) return;
    if (item.kind === 'folder' && item.id === targetFolderId) return;
    try {
      if (item.kind === 'folder' && targetFolderId) {
        const descendants = new Set([item.id]);
        let grew = true;
        while (grew) {
          grew = false;
          folders.forEach((folder) => {
            if (descendants.has(folder.parentId) && !descendants.has(folder.id)) {
              descendants.add(folder.id);
              grew = true;
            }
          });
        }
        if (descendants.has(targetFolderId)) {
          throw new Error('A folder cannot be moved inside itself or one of its subfolders.');
        }
      }
      if (item.kind === 'assignment') {
        const byId = new Map(folders.map((folder) => [folder.id, folder]));
        let cursor = targetFolderId ? byId.get(targetFolderId) : null;
        let subject = null;
        const seen = new Set();
        while (cursor && !seen.has(cursor.id)) { seen.add(cursor.id); if (cursor.isSubject || !cursor.parentId) subject = cursor; cursor = byId.get(cursor.parentId); }
        const result = await moveClassroomTaskInLibrary({ taskId: item.id, libraryFolderId: targetFolderId || null, subjectFolderId: subject?.id || null });
        await loadAssignments();
        const status = result.emailStatus || { sent: 0, failed: 0 };
        showToast(targetFolderName ? `Moved "${item.title}" into "${targetFolderName}"${result.assignedToSubject ? `. ${status.sent} email(s) sent.` : '.'}` : `Moved "${item.title}" to All Subjects.`, status.failed ? 'warning' : 'success');
      } else if (item.kind === 'quiz') {
        await api.patch(`/api/library/quizzes/${item.id}`, { folderId: targetFolderId || null });
      } else {
        await api.patch(`/api/library/folders/${item.id}`, { parentId: targetFolderId || null });
      }
      showToast(targetFolderName ? `Moved "${item.title}" into "${targetFolderName}".` : `Moved "${item.title}" to All Subjects.`);
      await onRefresh();
    } catch (err) {
      showToast(err.message || 'Could not move item.', 'error');
    }
  };

  const reorderVisibleList = (kind, draggedId, targetId, position) => {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const sourceList = kind === 'folder' ? visibleFolders : visibleQuizzes;
    const ids = sourceList.map((item) => item.id);
    const fromIdx = ids.indexOf(draggedId);
    let toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    ids.splice(fromIdx, 1);
    toIdx = ids.indexOf(targetId);
    const insertIdx = position === 'after' ? toIdx + 1 : toIdx;
    ids.splice(insertIdx, 0, draggedId);
    const orderKey = `${kind === 'folder' ? 'folders' : 'quizzes'}:${currentFolderId || 'root'}`;
    const nextOrder = { ...customOrder, [orderKey]: ids };
    setCustomOrder(nextOrder);
    writeCustomOrder(nextOrder);
    if (sortBy !== 'custom') setSortBy('custom');
  };

  const handleDragStart = (e, item) => {
    setDragState(item);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('application/json', JSON.stringify(item));
      e.dataTransfer.setData('text/plain', item.title);
    } catch {
      // Ignore dataTransfer restriction
    }
  };

  const handleDragEnd = () => {
    setDragState(null);
    setDropTarget(null);
  };

  const getDraggedItem = (e) => {
    if (dragState) return dragState;
    try {
      const raw = e.dataTransfer.getData('application/json');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const handleMoveSubmit = async (targetFolderId) => {
    if (!movingItem) return;
    const targetName = targetFolderId ? getFolderPath(targetFolderId) : null;
    await moveItemToFolder(movingItem, targetFolderId, targetName);
    setMovingItem(null);
  };

  const getFolderPath = (folderId) => {
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    const path = [];
    const seen = new Set();
    let cursor = byId.get(folderId);
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      path.unshift(cursor.name);
      cursor = byId.get(cursor.parentId);
    }
    return path.join(' / ');
  };

  const renderAssignmentRow = (task, compact = false) => (
    <div key={`assignment-${task.id}`} className={`group flex w-full items-center gap-2 ${compact ? 'px-3 py-1.5 text-xs' : 'px-3 py-3 text-sm'}`}>
      <DragGrip12 draggable onDragStart={(event) => { event.stopPropagation(); handleDragStart(event, { kind: 'assignment', id: task.id, title: task.title }); }} onDragEnd={handleDragEnd} />
      <ClipboardList className="h-4 w-4 shrink-0" style={{ color: 'var(--eval-accent)' }} />
      <button type="button" onClick={() => openAssignTaskDialog(task)} className="min-w-0 flex-1 truncate text-left font-medium" title={task.title}>
        {task.title}
      </button>
      <span className="eval-badge eval-badge-neutral text-[10px]">{task.task_kind === 'lab_task' ? 'Lab task' : 'Assignment'}</span>
      <span className="eval-badge eval-badge-neutral text-[10px]">{task.folder_id ? `For: ${folders.find((folder) => folder.id === task.folder_id)?.name || 'Subject'}` : 'Independent'}</span>
      {task.attachment_file_name && <Paperclip className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--eval-muted)' }} aria-label="Has attachment" title={task.attachment_file_name} />}
      {!compact && <span className="hidden text-[11px] sm:inline" style={{ color: 'var(--eval-muted)' }}>{task.max_points ?? 100} pts Â· {assignmentSubmissions.filter((submission) => submission.task_id === task.id).length} submissions</span>}
      <ActionMenu label={`Actions for ${task.title}`} items={[
        { label: 'Assign', icon: Send, onSelect: () => openAssignTaskDialog(task) },
        ...(onManageSubject && task.folder_id ? [{ label: 'Manage submissions', icon: ClipboardList, onSelect: () => onManageSubject(task.folder_id) }] : []),
        { label: 'Delete assignment', icon: Trash2, danger: true, onSelect: async () => {
          if (!window.confirm(`Delete "${task.title}" and its submissions?`)) return;
          try { await deleteClassroomTask(task.id); await loadAssignments(); showToast('Assignment deleted.'); }
          catch (error) { showToast(error.message || 'Could not delete assignment.', 'error'); }
        } },
      ]} />
    </div>
  );

  const trashCount = trashFolders.length + trashQuizzes.length;

  const renderFolderTree = (folder, depth = 0) => {
    const children = folders.filter((item) => item.parentId === folder.id);
    const files = quizzes.filter((item) => item.folderId === folder.id);
    const expanded = expandedFolders.has(folder.id);
    return (
      <React.Fragment key={`tree-${folder.id}`}>
        <div
          className={`flex min-h-10 items-center gap-1 rounded px-1 py-1 ${dropTarget?.kind === 'folder' && dropTarget.id === folder.id && dropTarget.mode === 'inside' ? 'bg-[var(--eval-surface-muted)] ring-2 ring-inset ring-[var(--eval-accent)]' : ''}`}
          style={{ paddingLeft: `${depth * 16}px` }}
          onDragOver={(e) => {
            if (!dragState || (dragState.kind === 'folder' && dragState.id === folder.id)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDropTarget({ kind: 'folder', id: folder.id, mode: 'inside' });
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget) && dropTarget?.kind === 'folder' && dropTarget.id === folder.id) setDropTarget(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            const item = getDraggedItem(e);
            setDropTarget(null);
            setDragState(null);
            if (item && !(item.kind === 'folder' && item.id === folder.id)) moveItemToFolder(item, folder.id, getFolderPath(folder.id));
          }}
        >
          <button type="button" onClick={() => setExpandedFolders((old) => { const next = new Set(old); next.has(folder.id) ? next.delete(folder.id) : next.add(folder.id); return next; })} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${folder.name}`} className="p-2">
            <ChevronRight className={`h-4 w-4 transition-transform ${expanded ? 'rotate-90' : ''}`} />
          </button>
          <Folder className="h-4 w-4 shrink-0" />
          <DragGrip12
            draggable
            onDragStart={(e) => { e.stopPropagation(); handleDragStart(e, { kind: 'folder', id: folder.id, title: folder.name }); }}
            onDragEnd={handleDragEnd}
          />
          <button
            type="button"
            onClick={() => { setSearch(''); setCurrentFolderId(folder.id); }}
            className="min-w-0 flex-1 truncate py-1 text-left text-sm hover:underline"
          >{folder.name}</button>
          <span className="px-2 text-[11px]" style={{ color: 'var(--eval-muted)' }}>{children.length + files.length} items</span>
        </div>
        {expanded && <>
          {children.map((child) => renderFolderTree(child, depth + 1))}
          {files.map((quiz) => (
            <div key={`tree-q-${quiz.id}`} className="group flex min-h-9 w-full items-center gap-2 py-1" style={{ paddingLeft: `${(depth + 1) * 16 + 32}px` }}>
              <DragGrip12
                draggable
                onDragStart={(e) => { e.stopPropagation(); handleDragStart(e, { kind: 'quiz', id: quiz.id, title: quiz.title }); }}
                onDragEnd={handleDragEnd}
              />
              <FileText className="h-4 w-4 shrink-0" />
              <button type="button" onClick={() => onEditQuiz(quiz)} className="min-w-0 flex-1 truncate py-1 text-left text-sm">{quiz.title}</button>
            </div>
          ))}
        </>}
      </React.Fragment>
    );
  };

  const folderPreviewTree = useMemo(() => {
    const lines = folderPaths.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const root = new Map();
    let uniqueCount = 0;
    for (const line of lines) {
      const parts = line.split('/').map((x) => x.trim()).filter(Boolean);
      let cursor = root;
      for (const part of parts) {
        const key = part.toLowerCase();
        if (!cursor.has(key)) {
          cursor.set(key, { name: part, children: new Map() });
          uniqueCount += 1;
        }
        cursor = cursor.get(key).children;
      }
    }
    const toArray = (map) => [...map.values()].map((n) => ({ name: n.name, children: toArray(n.children) }));
    return { roots: toArray(root), pathCount: lines.length, uniqueCount };
  }, [folderPaths]);

  const handleFolderFile = async (event) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    try {
      const content = await file.text();
      let paths;
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(content);
        const foldersInFile = Array.isArray(parsed) ? parsed : parsed.folders;
        if (!Array.isArray(foldersInFile)) throw new Error('JSON needs a folders array.');
        paths = foldersInFile.map((item) => typeof item === 'string' ? item : item.path || [item.parentPath, item.name].filter(Boolean).join('/'));
      } else paths = parseCsv(content).map((row) => row.path || row.folder_path || row.folder || row.name || Object.values(row)[0]).filter(Boolean);
      if (!paths.length) throw new Error('No folder paths were found in that file.');
      setFolderImportFile(file.name);
      setFolderPaths(paths.join('\n'));
      setFolderViewMode('map');
    } catch (error) { showToast(error.message || 'Could not read folder structure.', 'error'); }
  };

  return (
    <div className="space-y-4">
      <ProgressOverlay progress={opProgress} />
      {/* Compact single-row library controls (body bg, bottom-border search, no radius) */}
      <div className="py-1" style={{ backgroundColor: 'var(--eval-bg)' }}>
        {showTrash ? (
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b" style={{ borderColor: 'var(--eval-border)' }}>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">Trash</h2>
              <span className="text-xs" style={{ color: 'var(--eval-muted)' }}>({trashCount} items)</span>
            </div>
            {trashCount > 0 && (
              <div className="flex items-center gap-4 text-xs">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={handleRestoreAll}
                  className="inline-flex items-center gap-1 p-0 bg-transparent border-0 cursor-pointer hover:underline"
                  style={{ color: 'var(--eval-ink)' }}
                  title="Restore all items from Trash"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore all</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={handleEmptyTrash}
                  className="inline-flex items-center gap-1 p-0 bg-transparent border-0 cursor-pointer font-medium hover:underline"
                  style={{ color: 'var(--status-fail)' }}
                  title="Empty Trash permanently"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{bulkBusy ? 'Deletingâ€¦' : 'Empty Trash'}</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative min-w-0 flex-1">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--eval-muted)' }} />
              <input
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search libraryâ€¦"
                aria-label="Search library"
                className="w-full h-8 pl-8 pr-3 py-1 text-xs border rounded focus:outline-none transition-colors"
                style={{ borderColor: 'var(--eval-border-strong)', backgroundColor: 'var(--eval-surface)', color: 'var(--eval-ink)' }}
              />
            </div>
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value)}
              aria-label="Sort library"
              className="h-10 px-3 py-1 text-sm border rounded focus:outline-none lg:w-48"
              style={{ borderColor: 'var(--eval-border-strong)', backgroundColor: 'var(--eval-surface)', color: 'var(--eval-ink)' }}
            >
              <option value="custom">Sort: Custom Order</option>
              <option value="name">Sort: Name</option>
              <option value="updated">Sort: Last Updated</option>
            </select>
            <ActionMenu
              label="Library actions"
              trigger={<><Plus className="h-3.5 w-3.5"/>Library actions<ChevronDown className="h-3.5 w-3.5"/></>}
              triggerClassName="inline-flex items-center gap-1.5 h-8 py-1 px-3 text-xs font-medium rounded shrink-0 transition-colors cursor-pointer eval-btn-secondary"
              items={[
                {label:'New quiz',icon:Plus,onSelect:handleCreateQuiz},
                {label:'New assignment',icon:ClipboardList,onSelect:openAssignmentDialog},
                {label:'Import assignments (JSON / CSV)',icon:Upload,onSelect:()=>setShowAssignmentImportDialog(true)},
                {label:'Export assignments (JSON)',icon:Download,onSelect:()=>exportAssignments('json')},
                {label:'Export assignments (CSV)',icon:Download,onSelect:()=>exportAssignments('csv')},
                {label:selectionMode?'Done selecting':'Select items',icon:CheckSquare,onSelect:()=>{if(selectionMode){setSelectionMode(false);setSelectedKeys(new Set());}else{setSelectionMode(true);}}},
                {label:'Import quiz',icon:Upload,onSelect:()=>setImporting(true)},
                {label:'Export quizzes (JSON)',icon:Download,onSelect:()=>exportQuizzes('json')},
                {label:'Export quizzes (CSV)',icon:Download,onSelect:()=>exportQuizzes('csv')},
                {label:currentFolderId?'New / import subfolder':'New / import folders',icon:FolderPlus,onSelect:()=>{setFolderPaths('');setShowNewFolder(true)}},
                {label:'Export folders (JSON)',icon:Download,onSelect:()=>exportFolders('json')},
                {label:'Export folders (CSV)',icon:Download,onSelect:()=>exportFolders('csv')},
              ]}
            />
          </div>
        )}
      </div>

      {showAssignmentImportDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !assignmentImportBusy) setShowAssignmentImportDialog(false); }}>
          <div className="w-full max-w-md space-y-4 rounded-lg border bg-[var(--eval-bg)] p-5 shadow-xl" style={{ borderColor: 'var(--eval-border-strong)' }} role="dialog" aria-modal="true" aria-labelledby="import-assignment-title">
            <div className="flex items-start justify-between gap-3"><div><h2 id="import-assignment-title" className="text-base font-semibold">Import assignments</h2><p className="mt-1 text-xs" style={{ color: 'var(--eval-muted)' }}>Each assignment must name a subject, unless you opened this from inside a subject folder. Imported assignments publish immediately and notify enrolled students.</p></div><button type="button" disabled={assignmentImportBusy} onClick={() => setShowAssignmentImportDialog(false)} className="eval-btn-ghost h-7 w-7 p-0" aria-label="Close">Ã—</button></div>
            <label className={`eval-btn-secondary w-full justify-center text-xs ${assignmentImportBusy ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}><Upload className="h-4 w-4" />{assignmentImportBusy ? 'Importing assignmentsâ€¦' : 'Choose JSON or CSV'}<input ref={assignmentImportInputRef} type="file" accept=".json,.csv,application/json,text/csv" className="sr-only" onChange={importAssignments} disabled={assignmentImportBusy} /></label>
            <div className="flex flex-wrap gap-4 text-xs"><a className="underline" href="/templates/assignment-import-sample.json" download>JSON sample</a><a className="underline" href="/templates/assignment-import-sample.csv" download>CSV sample</a><a className="underline" href="/templates/assignment-import-format.md" download>Format guide</a></div>
            <div className="flex justify-end"><button type="button" disabled={assignmentImportBusy} onClick={() => setShowAssignmentImportDialog(false)} className="eval-btn-secondary h-8 px-3 text-xs">Close</button></div>
          </div>
        </div>
      )}

      {assigningTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !assigningTaskBusy) setAssigningTask(null); }}>
          <form onSubmit={publishTaskAssignment} className="w-full max-w-lg space-y-4 rounded-lg border bg-[var(--eval-bg)] p-5 shadow-xl" style={{ borderColor: 'var(--eval-border-strong)' }} role="dialog" aria-modal="true" aria-labelledby="assign-task-title">
            <div className="flex items-start justify-between gap-3"><div><h2 id="assign-task-title" className="text-base font-semibold">Assign: {assigningTask.title}</h2><p className="mt-1 text-xs" style={{ color: 'var(--eval-muted)' }}>Choose who should receive this assignment. Students will get an email.</p></div><button type="button" onClick={() => setAssigningTask(null)} disabled={assigningTaskBusy} className="eval-btn-ghost h-7 px-2 text-xs">Close</button></div>
            <label className="block text-xs font-medium">Assign to
              <select className="eval-input mt-1 h-10 px-3 py-1 text-sm" value={assignTargetType} onChange={(event) => setAssignTargetType(event.target.value)}>
                <option value="subject">A subject</option><option value="groups">Selected groups</option><option value="students">Selected students</option><option value="all_roster">Entire roster</option>
              </select>
            </label>
            {assignTargetType === 'subject' && <label className="block text-xs font-medium">Subject
              <select className="eval-input mt-1 h-10 px-3 py-1 text-sm" value={assignSubjectId} onChange={(event) => setAssignSubjectId(event.target.value)} required>
                <option value="">Choose a subject</option>{folders.filter((folder) => folder.isSubject || !folder.parentId).map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
              </select>
            </label>}
            {assignTargetType === 'groups' && <div className="max-h-52 space-y-1 overflow-y-auto rounded border p-2" style={{ borderColor: 'var(--eval-border)' }}>
              {groups.map((group) => <label key={group.id} className="flex items-center gap-2 py-1 text-xs"><input type="checkbox" checked={assignGroupIds.includes(group.id)} onChange={(event) => setAssignGroupIds((current) => event.target.checked ? [...current, group.id] : current.filter((id) => id !== group.id))} />{group.name}</label>)}
              {!groups.length && <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>Create a group first in Groups.</p>}
            </div>}
            {assignTargetType === 'students' && <div className="max-h-52 space-y-1 overflow-y-auto rounded border p-2" style={{ borderColor: 'var(--eval-border)' }}>
              {rosterEntries.map((student) => { const email = String(student.studentEmail || student.email || '').trim().toLowerCase(); return <label key={email} className="flex items-center gap-2 py-1 text-xs"><input type="checkbox" checked={assignStudentEmails.includes(email)} onChange={(event) => setAssignStudentEmails((current) => event.target.checked ? [...current, email] : current.filter((value) => value !== email))} />{student.displayName || email}<span style={{ color: 'var(--eval-muted)' }}>{student.displayName ? email : ''}</span></label>; })}
              {!rosterEntries.length && <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>Add students to your roster first.</p>}
            </div>}
            <div className="flex justify-end gap-2"><button type="button" disabled={assigningTaskBusy} onClick={() => setAssigningTask(null)} className="eval-btn-secondary h-9 px-3 text-xs">Cancel</button><button type="submit" disabled={assigningTaskBusy || (assignTargetType === 'groups' && !assignGroupIds.length) || (assignTargetType === 'students' && !assignStudentEmails.length)} className="eval-btn-primary h-9 px-4 text-xs"><Send className="h-3.5 w-3.5" />{assigningTaskBusy ? 'Saving...' : 'Assign'}</button></div>
          </form>
        </div>
      )}

      {showAssignmentDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !assignmentBusy) setShowAssignmentDialog(false); }}>
          <form onSubmit={publishLibraryAssignment} className="w-full max-w-xl space-y-4 rounded-lg border bg-[var(--eval-bg)] p-5 shadow-xl" style={{ borderColor: 'var(--eval-border-strong)' }} role="dialog" aria-modal="true" aria-labelledby="create-assignment-title">
            <div className="flex items-start justify-between gap-3">
              <div><h2 id="create-assignment-title" className="text-base font-semibold">New assignment</h2><p className="mt-1 text-xs" style={{ color: 'var(--eval-muted)' }}>Publish to a subject or save independently and assign later. Attach an optional PDF or Word document here.</p></div>
              <button type="button" onClick={() => setShowAssignmentDialog(false)} disabled={assignmentBusy} className="eval-btn-ghost h-7 w-7 p-0" aria-label="Close">Ã—</button>
            </div>
            <label className="block text-xs font-medium">Subject
              <select className="eval-input mt-1 h-10 px-3 py-1 text-sm" value={assignmentFolderId} onChange={(event) => setAssignmentFolderId(event.target.value)}>
                <option value="">Independent (not assigned yet)</option>
                {folders.filter((folder) => folder.isSubject || !folder.parentId).map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium">Type<select className="eval-input mt-1 h-10 px-3 py-1 text-sm" value={assignmentKind} onChange={(event) => setAssignmentKind(event.target.value)}><option value="assignment">Assignment</option><option value="lab_task">Lab task</option></select></label>
              <label className="block text-xs font-medium">Student submission<select className="eval-input mt-1 h-10 px-3 py-1 text-sm" value={assignmentSubmission} onChange={(event) => setAssignmentSubmission(event.target.value)}><option value="any">Text, link, or file</option><option value="file">File only</option><option value="text">Text only</option><option value="link">Link only</option></select></label>
            </div>
            <label className="block text-xs font-medium">Title<input className="eval-input mt-1 h-10 px-3 py-1 text-sm" value={assignmentTitle} onChange={(event) => setAssignmentTitle(event.target.value)} maxLength={160} required placeholder="For example: Essay 1" /></label>
            <label className="block text-xs font-medium">Instructions<textarea className="eval-input mt-1 min-h-24 px-3 py-2 text-sm" value={assignmentInstructions} onChange={(event) => setAssignmentInstructions(event.target.value)} maxLength={5000} placeholder="Describe the work students should complete." /></label>
            <div className="space-y-1.5"><label className="eval-btn-secondary h-9 w-full justify-center px-3 text-xs cursor-pointer"><Paperclip className="h-3.5 w-3.5" />{assignmentAttachment?.fileName || 'Attach instructions or reference file (optional)'}<input type="file" accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.ppt,.pptx,.xls,.xlsx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="sr-only" onChange={handleAssignmentAttachmentPick} /></label>{assignmentAttachment && <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--eval-muted)' }}><span className="truncate">{assignmentAttachment.fileName} Â· {assignmentAttachment.compressed ? `compressed ${formatBytes(assignmentAttachment.originalSize)} to ${formatBytes(assignmentAttachment.compressedSize)}` : `${formatBytes(assignmentAttachment.originalSize)} ready`}</span><button type="button" onClick={() => setAssignmentAttachment(null)} className="underline">Remove</button></div>}</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium">Points<input className="eval-input mt-1 h-10 px-3 py-1 text-sm" type="number" min="1" value={assignmentPoints} onChange={(event) => setAssignmentPoints(event.target.value)} /></label>
              <label className="block text-xs font-medium">Due date<input className="eval-input mt-1 h-10 px-3 py-1 text-sm" type="datetime-local" value={assignmentDueAt} onChange={(event) => setAssignmentDueAt(event.target.value)} /></label>
            </div>
            <div className="flex justify-end gap-2 pt-1"><button type="button" disabled={assignmentBusy} onClick={() => setShowAssignmentDialog(false)} className="eval-btn-secondary h-9 px-3 text-xs">Cancel</button><button type="submit" disabled={assignmentBusy || !assignmentTitle.trim()} className="eval-btn-primary h-9 px-4 text-xs"><Plus className="h-3.5 w-3.5" />{assignmentBusy ? 'Publishingâ€¦' : 'Publish assignment'}</button></div>
          </form>
        </div>
      )}

      {importing && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e)=>{if(e.target===e.currentTarget && !quizImportBusy)setImporting(false)}}><div className="w-full max-w-lg rounded-md border bg-[var(--eval-bg)] p-5 shadow-lg space-y-3" style={{borderColor:'var(--eval-border-strong)'}} role="dialog" aria-modal="true" aria-labelledby="quiz-import-title"><div className="flex items-start justify-between gap-3"><div><h3 id="quiz-import-title" className="text-sm font-semibold">Import quizzes</h3><p className="mt-0.5 text-xs" style={{color:'var(--eval-muted)'}}>Choose a JSON or CSV quiz file. It will be added to the current folder.</p></div><button type="button" disabled={quizImportBusy} onClick={()=>setImporting(false)} aria-label="Close" className="eval-btn-ghost h-7 w-7 p-0 rounded-md disabled:opacity-40">Ã—</button></div><div className="grid gap-2 sm:grid-cols-2"><label className={`eval-btn-secondary justify-center text-xs ${quizImportBusy ? 'opacity-60 pointer-events-none' : 'cursor-pointer'}`}>{quizImportBusy ? <LoaderCircle className="h-4 w-4 animate-spin"/> : <Upload className="h-4 w-4"/>} Import JSON<input type="file" accept=".json,application/json" className="sr-only" disabled={quizImportBusy} onChange={handleImport}/></label><label className={`eval-btn-secondary justify-center text-xs ${quizImportBusy ? 'opacity-60 pointer-events-none' : 'cursor-pointer'}`}>{quizImportBusy ? <LoaderCircle className="h-4 w-4 animate-spin"/> : <Upload className="h-4 w-4"/>} Import CSV<input type="file" accept=".csv,text/csv" className="sr-only" disabled={quizImportBusy} onChange={handleImport}/></label></div>{quizImportBusy && quizImportProgress && (<div className="space-y-1.5"><div className="flex items-center justify-between text-[11px]" style={{color:'var(--eval-muted)'}}><span className="inline-flex items-center gap-1.5"><LoaderCircle className="h-3 w-3 animate-spin" style={{color:'var(--eval-accent)'}}/>Importing quizzesâ€¦</span><span className="font-mono">{quizImportProgress.total ? `${quizImportProgress.done}/${quizImportProgress.total}` : 'Reading fileâ€¦'}</span></div><div className="h-1.5 w-full overflow-hidden rounded-full" style={{backgroundColor:'var(--eval-surface-muted)'}}><div className="h-full transition-all" style={{width:`${quizImportProgress.total ? Math.round((quizImportProgress.done / quizImportProgress.total) * 100) : 30}%`, backgroundColor:'var(--eval-accent)'}}/></div></div>)}<p className="text-xs" style={{color:'var(--eval-muted)'}}>Download a sample JSON or CSV file, or read the format guide before importing.</p><div className="flex flex-wrap gap-4 text-xs"><a className="underline" href="/templates/quiz-import-sample.json" download>Sample JSON</a><a className="underline" href="/templates/quiz-import-sample.csv" download>Sample CSV</a><a className="underline" href="/templates/quiz-import-format.md" download>Format guide</a></div></div></div>}

      {/* New / Import Folder Modal */}
      {showNewFolder && !showTrash && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3" onMouseDown={(e)=>{if(e.target===e.currentTarget && !creatingFolders)setShowNewFolder(false)}}><form onSubmit={async(e)=>{e.preventDefault(); if(creatingFolders) return; setCreatingFolders(true); try { const paths=folderPaths.split(/\r?\n/).map(x=>x.trim()).filter(Boolean); if(!paths.length) throw new Error('Enter at least one folder path.'); const folderCache=[...folders]; const splitPaths=paths.map(p=>p.split('/').map(x=>x.trim()).filter(Boolean)).filter(parts=>parts.length>0); const maxDepth=splitPaths.reduce((m,parts)=>Math.max(m,parts.length),0); const parentByPath=new Map(splitPaths.map((_,i)=>[i,currentFolderId])); setFolderProgress({done:0,total:paths.length,current:''}); setOpProgress({title:'Creating Folders',fileName:folderImportFile||undefined,totalRows:paths.length,done:0,total:paths.length}); let created=0; for(let depth=0;depth<maxDepth;depth+=1){ const toCreateMap=new Map(); for(let i=0;i<splitPaths.length;i+=1){ const parts=splitPaths[i]; if(depth>=parts.length) continue; const part=parts[depth]; const pId=parentByPath.get(i)||null; const key=`${pId||''}::${part.toLowerCase()}`; let existing=folderCache.find(f=>String(f.name||'').trim().toLowerCase()===part.toLowerCase()&&(f.parentId||null)===pId); if(!existing&&!toCreateMap.has(key)){ toCreateMap.set(key,{name:part,parentId:pId,isSubject:!pId&&newFolderIsSubject}); } } const batchItems=[...toCreateMap.values()]; const CHUNK=50; for(let c=0;c<batchItems.length;c+=CHUNK){ const slice=batchItems.slice(c,c+CHUNK); const res=await api.post('/api/library/folders/bulk',{items:slice}); const createdList=res.folders||[]; folderCache.push(...createdList); created+=createdList.length; } for(let i=0;i<splitPaths.length;i+=1){ const parts=splitPaths[i]; if(depth>=parts.length) continue; const part=parts[depth]; const pId=parentByPath.get(i)||null; const match=folderCache.find(f=>String(f.name||'').trim().toLowerCase()===part.toLowerCase()&&(f.parentId||null)===pId); if(match) parentByPath.set(i,match.id); } const doneNow=splitPaths.filter(parts=>parts.length<=depth+1).length; setFolderProgress({done:doneNow,total:paths.length,current:`Level ${depth+1}/${maxDepth}`}); setOpProgress({title:'Creating Folders',fileName:folderImportFile||undefined,totalRows:paths.length,done:doneNow,total:paths.length,detail:`Level ${depth+1} of ${maxDepth}`}); } setFolderPaths('');setFolderImportFile('');setShowNewFolder(false);await onRefresh();showToast(created ? `Created ${created} folder${created === 1 ? '' : 's'}.` : 'All folders already exist.'); } catch(err){showToast(err.message||'Could not create folders.','error')} finally { setCreatingFolders(false); setFolderProgress(null); setOpProgress(null); } }} className="w-full max-w-2xl rounded-md border bg-[var(--eval-bg)] p-3.5 sm:p-4 shadow-lg space-y-2.5" style={{borderColor:'var(--eval-border-strong)'}} role="dialog" aria-modal="true" aria-labelledby="folder-modal-title">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 id="folder-modal-title" className="text-sm font-semibold">{currentFolderId ? 'Create or import subfolders' : 'Create or import subject folders'}</h3>
              <p className="text-[11px]" style={{color:'var(--eval-muted)'}}>{folderImportFile ? `${folderImportFile} Â· ${folderPreviewTree.pathCount} paths (${folderPreviewTree.uniqueCount} folders)` : 'Enter one folder path per line, or load a CSV / JSON structure file.'}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex rounded border p-0.5 text-[11px]" style={{borderColor:'var(--eval-border-strong)',backgroundColor:'var(--eval-surface)'}}>
                <button type="button" onClick={()=>setFolderViewMode('map')} className={`px-2 py-0.5 rounded-sm transition-colors ${folderViewMode==='map'?'font-semibold bg-[var(--eval-surface-muted)]':''}`} style={{color:folderViewMode==='map'?'var(--eval-ink)':'var(--eval-muted)'}}>Folders map</button>
                <button type="button" onClick={()=>setFolderViewMode('text')} className={`px-2 py-0.5 rounded-sm transition-colors ${folderViewMode==='text'?'font-semibold bg-[var(--eval-surface-muted)]':''}`} style={{color:folderViewMode==='text'?'var(--eval-ink)':'var(--eval-muted)'}}>Plain text</button>
              </div>
              <button type="button" disabled={creatingFolders} onClick={() => setShowNewFolder(false)} aria-label="Close" className="eval-btn-ghost h-7 w-7 p-0 rounded-md disabled:opacity-40">Ã—</button>
            </div>
          </div>
          <div className="flex-1 min-w-[200px]">
            {folderViewMode === 'map' ? (
              <div className="h-56 overflow-y-auto rounded border p-2.5 space-y-1 text-xs" style={{borderColor:'var(--eval-border-strong)',backgroundColor:'var(--eval-surface)'}}>
                {folderPreviewTree.roots.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs" style={{color:'var(--eval-muted)'}}>No folders yet. Load a CSV/JSON file or switch to Plain text.</div>
                ) : (
                  (() => {
                    const renderPreviewNode = (node, depth = 0, keyPrefix = '') => (
                      <div key={`${keyPrefix}-${node.name}`}>
                        <div className="flex items-center gap-1.5 py-0.5" style={{paddingLeft:`${depth * 16}px`}}>
                          <Folder className="h-3.5 w-3.5 shrink-0" style={{color:'var(--eval-muted)'}} />
                          <span className={depth === 0 ? 'font-medium' : ''}>{node.name}</span>
                          {node.children.length > 0 && <span className="text-[10px] ml-auto" style={{color:'var(--eval-muted)'}}>{node.children.length}</span>}
                        </div>
                        {node.children.map((child, idx) => renderPreviewNode(child, depth + 1, `${keyPrefix}-${idx}`))}
                      </div>
                    );
                    return folderPreviewTree.roots.map((node, idx) => renderPreviewNode(node, 0, `root-${idx}`));
                  })()
                )}
              </div>
            ) : (
              <textarea
                id="newFldName"
                className="eval-input h-56 text-xs font-mono"
                placeholder="e.g. Data Structures / Week 1 / Practice"
                value={folderPaths}
                onChange={(e)=>setFolderPaths(e.target.value)}
                disabled={creatingFolders}
                required
              />
            )}
          </div>
          {!currentFolderId && (
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={newFolderIsSubject}
                onChange={(e) => setNewFolderIsSubject(e.target.checked)}
                disabled={creatingFolders}
              />
              Mark top-level folders as Subject containers
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3 text-xs"><label className={`eval-btn-secondary py-1.5 h-8 text-xs ${creatingFolders ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}><Upload className="h-3.5 w-3.5"/>Load CSV / JSON structure<input type="file" accept=".csv,.json,text/csv,application/json" className="sr-only" disabled={creatingFolders} onChange={handleFolderFile}/></label><a className="underline" href="/templates/folder-import-sample.json" download>JSON sample</a><a className="underline" href="/templates/folder-import-sample.csv" download>CSV sample</a></div>
          {creatingFolders && folderProgress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]" style={{color:'var(--eval-muted)'}}>
                <span className="inline-flex items-center gap-1.5 truncate">
                  <LoaderCircle className="h-3 w-3 animate-spin shrink-0" style={{color:'var(--eval-accent)'}}/>
                  {folderProgress.current ? `Creating "${folderProgress.current}"â€¦` : 'Saving foldersâ€¦'}
                </span>
                <span className="font-mono shrink-0">{folderProgress.done}/{folderProgress.total}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full" style={{backgroundColor:'var(--eval-surface-muted)'}}>
                <div className="h-full transition-all" style={{width:`${folderProgress.total ? Math.round((folderProgress.done / folderProgress.total) * 100) : 20}%`, backgroundColor:'var(--eval-accent)'}}/>
              </div>
            </div>
          )}
          <p className="text-[11px]" style={{color:'var(--eval-muted)'}}>Use <code className="font-mono">/</code> to create nested folders. JSON files can include a <code className="font-mono">folders</code> array; CSV files should include a <code className="font-mono">path</code> column.</p>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" disabled={creatingFolders} onClick={() => setShowNewFolder(false)} className="eval-btn-secondary text-xs h-9 py-1.5">Cancel</button>
            <button type="submit" disabled={creatingFolders} className="eval-btn-primary text-xs h-9 py-1.5">
              {creatingFolders ? <><LoaderCircle className="h-3.5 w-3.5 animate-spin"/>Creatingâ€¦</> : 'Create folders'}
            </button>
          </div>
        </form></div>
      )}

      {/* Breadcrumbs */}
      {!showTrash && !search && (
        <nav aria-label="Library breadcrumbs" className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setCurrentFolderId(null)}
            onDragOver={(e) => {
              if (!dragState) return;
              e.preventDefault();
              setDropTarget({ kind: 'breadcrumb', id: null, mode: 'inside' });
            }}
            onDragLeave={() => {
              if (dropTarget?.kind === 'breadcrumb' && dropTarget.id === null) setDropTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const item = getDraggedItem(e);
              setDropTarget(null);
              setDragState(null);
              if (item) moveItemToFolder(item, null, null);
            }}
            className={`eval-btn-ghost py-1 px-2 text-xs rounded-md transition-colors ${dropTarget?.kind === 'breadcrumb' && dropTarget.id === null ? 'ring-2 ring-[var(--eval-accent)] bg-[var(--eval-surface-muted)]' : ''}`}
            style={!currentFolderId ? { color: 'var(--eval-ink)', fontWeight: 600 } : undefined}
          >
            <Home className="w-3.5 h-3.5" />
            All Subjects
          </button>
          {breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={crumb.id}>
              <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--eval-muted)' }} />
              <button
                type="button"
                onClick={() => setCurrentFolderId(crumb.id)}
                onDragOver={(e) => {
                  if (!dragState || dragState.id === crumb.id) return;
                  e.preventDefault();
                  setDropTarget({ kind: 'breadcrumb', id: crumb.id, mode: 'inside' });
                }}
                onDragLeave={() => {
                  if (dropTarget?.kind === 'breadcrumb' && dropTarget.id === crumb.id) setDropTarget(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const item = getDraggedItem(e);
                  setDropTarget(null);
                  setDragState(null);
                  if (item) moveItemToFolder(item, crumb.id, crumb.name);
                }}
                className={`eval-btn-ghost py-1 px-2 text-xs rounded-md transition-colors ${dropTarget?.kind === 'breadcrumb' && dropTarget.id === crumb.id ? 'ring-2 ring-[var(--eval-accent)] bg-[var(--eval-surface-muted)]' : ''}`}
                style={idx === breadcrumbs.length - 1 ? { color: 'var(--eval-ink)', fontWeight: 600 } : undefined}
              >
                {crumb.name}
              </button>
            </React.Fragment>
          ))}
        </nav>
      )}

      {showTrash ? (
        <div className="eval-card divide-y" style={{ borderColor: 'var(--eval-border)' }}>
          {trashFolders.length === 0 && trashQuizzes.length === 0 ? (
            <div className="p-10 text-center text-xs" style={{ color: 'var(--eval-muted)' }}>
              Trash is empty. Soft-deleted folders and quizzes appear here so nothing is lost by mistake.
            </div>
          ) : (
            <>
              {trashFolders.map((f) => (
                <div key={f.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Folder className="w-4 h-4 shrink-0" style={{ color: 'var(--eval-muted)' }} />
                    <span className="text-xs font-medium truncate">{f.name}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--eval-surface-muted)]" style={{ color: 'var(--eval-muted)' }}>Folder</span>
                    <ActionMenu
                      label={`Trash options for ${f.name}`}
                      items={[
                        { label: 'Restore', icon: RotateCcw, onSelect: () => handleRestore('folders', f.id) },
                        { label: 'Delete Forever', icon: Trash2, danger: true, onSelect: () => handlePermanentDelete('folders', f.id) },
                      ]}
                    />
                  </div>
                </div>
              ))}
              {trashQuizzes.map((q) => (
                <div key={q.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 shrink-0" style={{ color: 'var(--eval-muted)' }} />
                    <span className="text-xs font-medium truncate">{q.title}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px]" style={{ color: 'var(--eval-muted)' }}>
                      {q.subject} &middot; {(q.draftQuestions || []).length}q
                    </span>
                    <ActionMenu
                      label={`Trash options for ${q.title}`}
                      items={[
                        { label: 'Restore', icon: RotateCcw, onSelect: () => handleRestore('quizzes', q.id) },
                        { label: 'Delete Forever', icon: Trash2, danger: true, onSelect: () => handlePermanentDelete('quizzes', q.id) },
                      ]}
                    />
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {currentFolderId && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{breadcrumbs.at(-1)?.name || 'Folder'}</h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--eval-muted)' }}>Quizzes and subfolders in this location.</p>
              </div>
              <button type="button" onClick={() => { setFolderPaths(''); setShowNewFolder(true); }} className="eval-btn-secondary py-2 text-xs"><FolderPlus className="h-3.5 w-3.5"/>New subfolder</button>
            </div>
          )}
          {/* Minimal Selection Bar (body bg, no border-radius, sliding bottom-border actions) */}
          {selectionMode && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 px-1 py-1.5 border-b rounded-none text-xs"
              style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}
            >
              <span className="font-medium" style={{ color: 'var(--eval-ink)' }}>
                {selectedKeys.size > 0 ? `${selectedKeys.size} selected` : 'Select items'}
              </span>
              <div className="flex items-center gap-4 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    const allKeys = [
                      ...visibleFolders.map((f) => `folder:${f.id}`),
                      ...visibleQuizzes.map((q) => `quiz:${q.id}`),
                    ];
                    setSelectedKeys(new Set(allKeys));
                  }}
                  className="bg-transparent border-0 border-b border-transparent hover:border-[var(--eval-accent)] pb-0.5 rounded-none transition-colors cursor-pointer"
                  style={{ color: 'var(--eval-ink)' }}
                >
                  Select all
                </button>
                {selectedKeys.size > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={handleBulkMoveToTrash}
                    className="inline-flex items-center gap-1 bg-transparent border-0 border-b border-transparent hover:border-[var(--status-fail)] pb-0.5 rounded-none font-medium transition-colors cursor-pointer"
                    style={{ color: 'var(--status-fail)' }}
                  >
                    {bulkBusy ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                    {bulkBusy && opProgress ? `Moving ${Math.round((opProgress.done / Math.max(1, opProgress.total)) * 100)}% (${opProgress.done}/${opProgress.total})` : bulkBusy ? 'Movingâ€¦' : 'Move to Trash'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => {
                    setSelectedKeys(new Set());
                    setSelectionMode(false);
                  }}
                  className="bg-transparent border-0 border-b border-transparent hover:border-[var(--eval-muted)] pb-0.5 rounded-none transition-colors cursor-pointer"
                  style={{ color: 'var(--eval-muted)' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          <div className="eval-card overflow-hidden divide-y" style={{ borderColor: 'var(--eval-border)' }}>
            {visibleFolders.length === 0 && visibleQuizzes.length === 0 && visibleAssignments.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-medium">{search ? 'No matching items' : 'This folder is empty'}</p>
                <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>
                  Create a quiz, assignment, or folder here, or move existing items into this location.
                </p>
              </div>
            ) : (
              <>
            {visibleFolders.map((folder) => {
                  const contents = folders.filter((item) => item.parentId === folder.id).length + quizzes.filter((item) => item.folderId === folder.id).length + assignments.filter((item) => (item.library_folder_id ?? item.folder_id) === folder.id).length;
                  const isDraggingThis = dragState?.kind === 'folder' && dragState.id === folder.id;
                  const isTarget = dropTarget?.kind === 'folder' && dropTarget.id === folder.id;
                  const targetMode = isTarget ? dropTarget.mode : null;
                  return <React.Fragment key={`folder-${folder.id}`}><div
                    draggable
                    onDragStart={(e) => handleDragStart(e, { kind: 'folder', id: folder.id, title: folder.name })}
                    onDragEnd={handleDragEnd}
                    onDragOver={(e) => {
                      if (!dragState || (dragState.kind === 'folder' && dragState.id === folder.id)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragState.kind === 'quiz' || dragState.kind === 'assignment') {
                        setDropTarget({ kind: 'folder', id: folder.id, mode: 'inside' });
                      } else {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = (e.clientY - rect.top) / Math.max(rect.height, 1);
                        const mode = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside';
                        setDropTarget({ kind: 'folder', id: folder.id, mode });
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget) && isTarget) {
                        setDropTarget(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const item = getDraggedItem(e);
                      const mode = targetMode || 'inside';
                      setDropTarget(null);
                      setDragState(null);
                      if (!item || (item.kind === 'folder' && item.id === folder.id)) return;
                      if (mode === 'inside') {
                        moveItemToFolder(item, folder.id, folder.name);
                      } else if (item.kind === 'folder') {
                        reorderVisibleList('folder', item.id, folder.id, mode);
                      }
                    }}
                    className={`group relative flex flex-wrap items-center gap-2 px-3 py-2 transition-colors ${isDraggingThis ? 'opacity-45' : ''} ${targetMode === 'inside' ? 'bg-[var(--eval-surface-muted)] ring-2 ring-inset ring-[var(--eval-accent)]' : ''}`}
                    style={{
                      borderTop: targetMode === 'before' ? '2px solid var(--eval-accent)' : undefined,
                      borderBottom: targetMode === 'after' ? '2px solid var(--eval-accent)' : undefined,
                    }}
                  >
                    <DragGrip12 />
                    {selectionMode && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${folder.name}`}
                        checked={selectedKeys.has(`folder:${folder.id}`)}
                        onChange={() => toggleSelectKey(`folder:${folder.id}`)}
                        className="h-3.5 w-3.5 shrink-0 cursor-pointer"
                      />
                    )}
                    <button type="button" aria-label={`${expandedFolders.has(folder.id)?'Collapse':'Expand'} ${folder.name}`} onClick={() => setExpandedFolders(old=>{const next=new Set(old); next.has(folder.id)?next.delete(folder.id):next.add(folder.id); return next})} className="p-1"><ChevronRight className={`h-4 w-4 transition-transform ${expandedFolders.has(folder.id)?'rotate-90':''}`} style={{color:'var(--eval-muted)'}}/></button>
                    <button type="button" onClick={() => { setSearch(''); setCurrentFolderId(folder.id); }} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                      <Folder className="h-5 w-5 shrink-0" style={{ color: 'var(--eval-accent)' }} />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{folder.name}</span>
                      {targetMode === 'inside' && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded" style={{ color: 'var(--eval-accent)' }}>
                          Drop to move inside
                        </span>
                      )}
                      <span className="hidden text-[11px] sm:inline" style={{ color: 'var(--eval-muted)' }}>{contents} items</span>
                      <span className="eval-badge eval-badge-neutral text-[10px]">{folder.isSubject ? 'Subject' : 'Folder'}</span>
                    </button>
                    <ActionMenu label={`More options for ${folder.name}`} items={[
                      ...(onManageSubject && (folder.isSubject || !folder.parentId) ? [{label:'Enroll students & groups',icon:Users,onSelect:()=>onManageSubject(folder.id)}] : []),
                      {label:'Rename',icon:Edit3,onSelect:()=>setRenamingFolder({id:folder.id,name:folder.name})},
                      {label:'Move',icon:Move,onSelect:()=>setMovingItem({kind:'folder',id:folder.id,title:folder.name})},
                      {label:'Move to Trash',icon:Trash2,danger:true,onSelect:()=>handleSoftDeleteFolder(folder)},
                    ]}/>
                    {/* legacy actions replaced by the compact menu */}<div className="hidden">
                      <button type="button" onClick={() => setRenamingFolder({ id: folder.id, name: folder.name })} className="eval-btn-ghost p-1.5" title="Rename folder"><Edit3 className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => setMovingItem({ kind: 'folder', id: folder.id, title: folder.name })} className="eval-btn-ghost p-1.5" title="Move folder"><Move className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => handleSoftDeleteFolder(folder)} className="eval-btn-ghost p-1.5" title="Move folder to Trash" style={{ color: 'var(--status-fail)' }}><Trash2 className="h-3.5 w-3.5" /></button>
                    </div></div>
                    {expandedFolders.has(folder.id) && <div className="ml-8 border-l border-[var(--eval-border)]">{folders.filter(f=>f.parentId===folder.id).map(child=>renderFolderTree(child,0))}{quizzes.filter(q=>q.folderId===folder.id).map(q=><div key={q.id} className="group flex w-full items-center gap-2 px-3 py-1.5 text-xs"><DragGrip12 draggable onDragStart={(e)=>{e.stopPropagation();handleDragStart(e,{kind:'quiz',id:q.id,title:q.title});}} onDragEnd={handleDragEnd}/><FileText className="h-3.5 w-3.5 shrink-0"/><button type="button" onClick={()=>onEditQuiz(q)} className="min-w-0 flex-1 truncate text-left">{q.title}</button></div>)}{assignments.filter(task=>(task.library_folder_id ?? task.folder_id)===folder.id).map(task=>renderAssignmentRow(task,true))}</div>}
                  </React.Fragment>
                })}
                {visibleQuizzes.map((quiz) => {
                  const isDraggingThis = dragState?.kind === 'quiz' && dragState.id === quiz.id;
                  const isTarget = dropTarget?.kind === 'quiz' && dropTarget.id === quiz.id;
                  const targetMode = isTarget ? dropTarget.mode : null;
                  return (
                  <div
                    key={`quiz-${quiz.id}`}
                    draggable
                    onDragStart={(e) => handleDragStart(e, { kind: 'quiz', id: quiz.id, title: quiz.title })}
                    onDragEnd={handleDragEnd}
                    onDragOver={(e) => {
                      if (!dragState || dragState.kind !== 'quiz' || dragState.id === quiz.id) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      const rect = e.currentTarget.getBoundingClientRect();
                      const mode = (e.clientY - rect.top) / Math.max(rect.height, 1) < 0.5 ? 'before' : 'after';
                      setDropTarget({ kind: 'quiz', id: quiz.id, mode });
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget) && isTarget) {
                        setDropTarget(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const item = getDraggedItem(e);
                      const mode = targetMode || 'after';
                      setDropTarget(null);
                      setDragState(null);
                      if (item?.kind === 'quiz' && item.id !== quiz.id) {
                        reorderVisibleList('quiz', item.id, quiz.id, mode);
                      }
                    }}
                    className={`group flex flex-wrap items-center gap-3 px-3 py-3 transition-colors hover:bg-[var(--eval-bg)] ${isDraggingThis ? 'opacity-45' : ''}`}
                    style={{
                      borderTop: targetMode === 'before' ? '2px solid var(--eval-accent)' : undefined,
                      borderBottom: targetMode === 'after' ? '2px solid var(--eval-accent)' : undefined,
                    }}
                  >
                    <DragGrip12 />
                    {selectionMode && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${quiz.title}`}
                        checked={selectedKeys.has(`quiz:${quiz.id}`)}
                        onChange={() => toggleSelectKey(`quiz:${quiz.id}`)}
                        className="h-3.5 w-3.5 shrink-0 cursor-pointer"
                      />
                    )}
                    <FileText className="h-5 w-5 shrink-0" style={{ color: 'var(--eval-muted)' }} />
                    <button type="button" onClick={() => onEditQuiz(quiz)} className="min-w-0 flex-1 text-left">
                      <span className="block truncate text-sm font-medium">{quiz.title}</span>
                      <span className="block truncate text-[11px]" style={{ color: 'var(--eval-muted)' }}>{quiz.subject || 'General'} Â· {(quiz.draftQuestions || []).length} questions{quiz.description ? ` Â· ${quiz.description}` : ''}</span>
                    </button>
                    <ActionMenu label={`More actions for ${quiz.title}`} items={[
                      {label:'Start live room',icon:Radio,onSelect:()=>onLaunchLive(quiz)},
                      {label:'Assign quiz',icon:Send,onSelect:()=>onAssignQuiz(quiz)},
                      {label:'Duplicate',icon:Copy,onSelect:()=>handleDuplicate(quiz)},
                      {label:'Move to folder',icon:Move,onSelect:()=>setMovingItem({kind:'quiz',id:quiz.id,title:quiz.title})},
                      {label:'Move to Trash',icon:Trash2,danger:true,onSelect:()=>handleSoftDeleteQuiz(quiz)},
                    ]}/>
                  </div>
                  );
                })}
                {visibleAssignments.map((task) => renderAssignmentRow(task))}
              </>
            )}
          </div>
        </div>
      )}

      {/* Rename Folder Modal */}
      {renamingFolder && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleRenameSubmit} className="eval-card p-6 max-w-sm w-full space-y-4">
            <h3 className="text-base font-semibold">Rename Folder</h3>
            <input
              className="eval-input"
              value={renamingFolder.name}
              onChange={(e) => setRenamingFolder({ ...renamingFolder, name: e.target.value })}
              required
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenamingFolder(null)} className="eval-btn-secondary text-xs">Cancel</button>
              <button type="submit" className="eval-btn-primary text-xs">Save</button>
            </div>
          </form>
        </div>
      )}

      {/* Move Modal */}
      {movingItem && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setMovingItem(null); }}>
          <div className="eval-card p-5 sm:p-6 max-w-xl w-full space-y-4" role="dialog" aria-modal="true" aria-labelledby="move-folder-title">
            <div>
              <h3 id="move-folder-title" className="text-base font-semibold">Move &ldquo;{movingItem.title}&rdquo;</h3>
              <p className="mt-1 text-sm" style={{ color: 'var(--eval-muted)' }}>Choose a destination. Folder paths show the full parent chain.</p>
            </div>
            <div className="space-y-2 max-h-[65vh] overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => handleMoveSubmit(null)}
                className="w-full min-h-11 text-left px-3 py-2.5 rounded-lg border text-sm hover:bg-[var(--eval-surface-muted)]"
                style={{ borderColor: 'var(--eval-border)' }}
              >
                All Subjects (root)
              </button>
              {folders
                .filter((f) => {
                  if (movingItem.kind !== 'folder') return true;
                  const descendants = new Set([movingItem.id]);
                  let grew = true;
                  while (grew) {
                    grew = false;
                    folders.forEach((folder) => {
                      if (descendants.has(folder.parentId) && !descendants.has(folder.id)) { descendants.add(folder.id); grew = true; }
                    });
                  }
                  return !descendants.has(f.id);
                })
                .map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => handleMoveSubmit(f.id)}
                    aria-label={`Move into ${getFolderPath(f.id)}`}
                    className="w-full min-h-11 text-left px-3 py-2.5 rounded-lg border text-sm hover:bg-[var(--eval-surface-muted)] flex items-center gap-2"
                    style={{ borderColor: 'var(--eval-border)' }}
                  >
                    <Folder className="w-3.5 h-3.5" style={{ color: 'var(--eval-accent)' }} />
                    <span className="truncate">{getFolderPath(f.id)}</span>
                  </button>
                ))}
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={() => setMovingItem(null)} className="eval-btn-secondary min-h-10 px-4 text-sm">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
