import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Folder,
  FolderPlus,
  Home,
  LoaderCircle,
  Move,
  Pencil,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { syncGroupMembersToLinkedSubjects } from '../../lib/classroomService';
import { useToast } from '../Toast';
import ActionMenu from '../ActionMenu';
import ProgressOverlay from '../ProgressOverlay';

const GROUP_ORDER_KEY = 'roster.groups.order.v1';

function DragGrip12() {
  return (
    <span
      className="inline-grid grid-cols-3 gap-[2.5px] p-1 rounded cursor-grab active:cursor-grabbing opacity-55 group-hover:opacity-100 transition-opacity shrink-0"
      style={{ color: 'var(--eval-muted)' }}
      aria-hidden="true"
      title="Drag to reorder or drop into a group"
    >
      {Array.from({ length: 12 }).map((_, i) => (
        <span key={i} className="w-[3px] h-[3px] rounded-full bg-current" />
      ))}
    </span>
  );
}

function readCustomOrder() {
  try {
    return JSON.parse(localStorage.getItem(GROUP_ORDER_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeCustomOrder(orderMap) {
  try {
    localStorage.setItem(GROUP_ORDER_KEY, JSON.stringify(orderMap));
  } catch {
    // Ignore storage quota errors
  }
}

export default function GroupManagementPanel({
  groups = [],
  entries = [],
  onRefresh,
  initialGroupId = null,
  onGroupChange = null,
}) {
  const [currentGroupId, setCurrentGroupIdState] = useState(initialGroupId);
  const setCurrentGroupId = (nextId) => {
    const normalized = nextId || null;
    setCurrentGroupIdState(normalized);
    onGroupChange?.(normalized);
  };
  React.useEffect(() => {
    setCurrentGroupIdState(initialGroupId || null);
  }, [initialGroupId]);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState(() => (Object.keys(readCustomOrder()).length ? 'custom' : 'name'));
  const [customOrder, setCustomOrder] = useState(() => readCustomOrder());
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [editingId, setEditingId] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState(() => new Set());
  const [targetParentId, setTargetParentId] = useState(null);
  const [dialog, setDialog] = useState(null); // 'create' | 'edit' | 'import' | null
  const [importText, setImportText] = useState('');
  const [importProgress, setImportProgress] = useState(null);
  const [importFileName, setImportFileName] = useState('');
  const [opProgress, setOpProgress] = useState(null);
  const [movingGroup, setMovingGroup] = useState(null);
  const [deleteId, setDeleteId] = useState('');
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());
  const [memberSearch, setMemberSearch] = useState('');
  const [dragState, setDragState] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();

  const breadcrumbs = useMemo(() => {
    const chain = [];
    let cursor = currentGroupId;
    const byId = new Map(groups.map((g) => [g.id, g]));
    const seen = new Set();
    while (cursor && byId.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      const g = byId.get(cursor);
      chain.unshift(g);
      cursor = g.parentId || null;
    }
    return chain;
  }, [groups, currentGroupId]);

  const visibleGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? groups.filter((g) => `${g.name} ${g.description || ''}`.toLowerCase().includes(q))
      : groups.filter((g) => (g.parentId || null) === currentGroupId);

    const orderKey = `groups:${currentGroupId || 'root'}`;
    const savedIds = customOrder[orderKey] || [];
    const orderIndex = new Map(savedIds.map((id, idx) => [id, idx]));

    return [...list].sort((a, b) => {
      if (sortBy === 'custom' && (orderIndex.has(a.id) || orderIndex.has(b.id))) {
        const ia = orderIndex.has(a.id) ? orderIndex.get(a.id) : Number.MAX_SAFE_INTEGER;
        const ib = orderIndex.has(b.id) ? orderIndex.get(b.id) : Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
      }
      if (sortBy === 'created') {
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      }
      return a.name.localeCompare(b.name);
    });
  }, [groups, currentGroupId, search, sortBy, customOrder]);

  const visibleEntries = useMemo(() => {
    const query = memberSearch.trim().toLowerCase();
    if (!query) return entries;
    return entries.filter((entry) =>
      `${entry.displayName || ''} ${entry.studentEmail || entry.email || ''}`.toLowerCase().includes(query)
    );
  }, [entries, memberSearch]);
  const isSubgroupDialog = dialog === 'edit'
    ? Boolean(groups.find((group) => group.id === editingId)?.parentId)
    : Boolean(targetParentId);

  const createGroup = async (event) => {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName || busy) return;
    setBusy(true);
    try {
      await api.post('/api/groups', {
        name: cleanName,
        description,
        parentId: targetParentId ?? currentGroupId ?? null,
      });
      setName('');
      setDescription('');
      setTargetParentId(null);
      setDialog(null);
      showToast(targetParentId || currentGroupId ? 'Subgroup created.' : 'Group created.');
      await onRefresh();
    } catch (error) {
      showToast(error.message || 'Could not create group.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateGroup = async (event) => {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName || !editingId || busy) return;
    setBusy(true);
    try {
      await api.patch(`/api/groups/${editingId}`, { name: cleanName, description });
      const changedEntries = entries.filter((entry) => {
        const wasMember = entry.groupId === editingId;
        const isMember = selectedMemberIds.has(entry.id);
        return wasMember !== isMember;
      });
      const addedEmails = [];
      for (const entry of changedEntries) {
        const adding = selectedMemberIds.has(entry.id);
        await api.patch(`/api/roster/${entry.id}`, {
          groupId: adding ? editingId : null,
        });
        if (adding) {
          const em = String(entry.studentEmail || entry.email || '').trim().toLowerCase();
          if (em) addedEmails.push(em);
        }
      }
      if (addedEmails.length) {
        await syncGroupMembersToLinkedSubjects({ groupId: editingId, studentEmails: addedEmails, groups });
      }
      setEditingId('');
      setName('');
      setDescription('');
      setSelectedMemberIds(new Set());
      setDialog(null);
      showToast('Group updated.');
      await onRefresh();
    } catch (error) {
      showToast(error.message || 'Could not update group.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteGroup = async (groupId) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.del(`/api/groups/${groupId}`);
      if (currentGroupId === groupId) setCurrentGroupId(null);
      setDeleteId('');
      showToast('Group deleted. Students remain on the roster.', 'info');
      await onRefresh();
    } catch (error) {
      showToast(error.message || 'Could not delete group.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const setMembership = async (entry, groupId, checked) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.patch(`/api/roster/${entry.id}`, { groupId: checked ? groupId : null });
      if (checked && groupId) {
        const em = String(entry.studentEmail || entry.email || '').trim().toLowerCase();
        if (em) await syncGroupMembersToLinkedSubjects({ groupId, studentEmails: [em], groups });
      }
      await onRefresh();
    } catch (error) {
      showToast(error.message || 'Could not update group membership.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const getDescendantIds = (rootId) => {
    const descendants = new Set([rootId]);
    let grew = true;
    while (grew) {
      grew = false;
      groups.forEach((g) => {
        if (descendants.has(g.parentId) && !descendants.has(g.id)) {
          descendants.add(g.id);
          grew = true;
        }
      });
    }
    return descendants;
  };

  const moveGroupToParent = async (group, newParentId, newParentName) => {
    if (!group || group.id === newParentId) return;
    try {
      if (newParentId) {
        const descendants = getDescendantIds(group.id);
        if (descendants.has(newParentId)) {
          throw new Error('A group cannot be moved inside itself or one of its subgroups.');
        }
      }
      await api.patch(`/api/groups/${group.id}`, { parentId: newParentId || null });
      showToast(newParentName ? `Moved "${group.name}" into "${newParentName}".` : `Moved "${group.name}" to All Groups.`);
      await onRefresh();
    } catch (err) {
      showToast(err.message || 'Could not move group.', 'error');
    }
  };

  const reorderVisibleGroups = (draggedId, targetId, position) => {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const ids = visibleGroups.map((g) => g.id);
    const fromIdx = ids.indexOf(draggedId);
    let toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    ids.splice(fromIdx, 1);
    toIdx = ids.indexOf(targetId);
    const insertIdx = position === 'after' ? toIdx + 1 : toIdx;
    ids.splice(insertIdx, 0, draggedId);
    const orderKey = `groups:${currentGroupId || 'root'}`;
    const nextOrder = { ...customOrder, [orderKey]: ids };
    setCustomOrder(nextOrder);
    writeCustomOrder(nextOrder);
    if (sortBy !== 'custom') setSortBy('custom');
  };

  const toggleExpand = (groupId) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const getDraggedGroup = (e) => {
    if (dragState) return dragState;
    try {
      const raw = e.dataTransfer.getData('application/json');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const downloadFile = (filename, content, mimeType) => {
    const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const parseCsvRows = (text) => {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (quoted && char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { row.push(cell); cell = ''; }
      else if ((char === '\n' || char === '\r') && !quoted) {
        if (char === '\r' && text[i + 1] === '\n') i += 1;
        row.push(cell);
        if (row.some((v) => v.trim())) rows.push(row);
        row = [];
        cell = '';
      } else cell += char;
    }
    row.push(cell);
    if (row.some((v) => v.trim())) rows.push(row);
    if (!rows.length) return [];
    const headers = rows[0].map((v) => v.trim().toLowerCase());
    if (headers.some((h) => ['path', 'name', 'group', 'group_name', 'description'].includes(h))) {
      rows.shift();
      return rows.map((vals) => Object.fromEntries(headers.map((h, idx) => [h, (vals[idx] || '').trim()])));
    }
    return rows.map((vals) => ({ path: (vals[0] || '').trim(), description: (vals[1] || '').trim() }));
  };

  const exportGroups = (format) => {
    const byId = new Map(groups.map((g) => [g.id, g]));
    const buildPath = (group) => {
      const parts = [group.name];
      let cursor = group.parentId;
      const seen = new Set([group.id]);
      while (cursor && byId.has(cursor) && !seen.has(cursor)) {
        seen.add(cursor);
        const parent = byId.get(cursor);
        parts.unshift(parent.name);
        cursor = parent.parentId;
      }
      return parts.join(' / ');
    };
    const list = groups.map((g) => ({ path: buildPath(g), name: g.name, description: g.description || '' }));
    if (format === 'json') {
      downloadFile('roster-groups.json', JSON.stringify({ version: 1, groups: list }, null, 2), 'application/json');
    } else {
      const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = ['path,description', ...list.map((item) => [item.path, item.description].map(quote).join(','))];
      downloadFile('roster-groups.csv', lines.join('\r\n'), 'text/csv;charset=utf-8');
    }
    showToast(`Exported ${list.length} group${list.length === 1 ? '' : 's'} as ${format.toUpperCase()}.`);
  };

  const handleGroupFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const content = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(content);
        const list = Array.isArray(parsed) ? parsed : parsed.groups;
        if (!Array.isArray(list)) throw new Error('JSON must contain a groups array.');
        const lines = list
          .map((item) => {
            if (typeof item === 'string') return item;
            const p = item.path || [item.parentPath, item.name].filter(Boolean).join(' / ');
            return item.description ? `${p} | ${item.description}` : p;
          })
          .filter(Boolean);
        setImportFileName(file.name);
        setImportText(lines.join('\n'));
      } else {
        const rows = parseCsvRows(content);
        const lines = rows
          .map((r) => {
            const p = r.path || r.group_path || r.group || r.group_name || r.name || '';
            if (!p) return '';
            return r.description ? `${p} | ${r.description}` : p;
          })
          .filter(Boolean);
        if (!lines.length) throw new Error('No group paths were found in that CSV file.');
        setImportFileName(file.name);
        setImportText(lines.join('\n'));
      }
    } catch (err) {
      showToast(err.message || 'Could not read group file.', 'error');
    }
  };

  const handleImportGroups = async (event) => {
    event.preventDefault();
    const lines = importText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length || busy) return;
    setBusy(true);
    setImportProgress({ done: 0, total: lines.length });
    setOpProgress({
      title: 'Importing Groups',
      fileName: importFileName || undefined,
      totalRows: lines.length,
      done: 0,
      total: lines.length,
    });
    try {
      const cache = [...groups];
      const parsedLines = lines.map((line) => {
        const [rawPath, ...descParts] = line.split('|');
        return {
          parts: rawPath.split('/').map((p) => p.trim()).filter(Boolean),
          rowDesc: descParts.join('|').trim().slice(0, 300),
        };
      }).filter((x) => x.parts.length > 0);
      const maxDepth = parsedLines.reduce((m, x) => Math.max(m, x.parts.length), 0);
      const parentByLine = new Map(parsedLines.map((_, i) => [i, currentGroupId || null]));
      let createdCount = 0;

      for (let depth = 0; depth < maxDepth; depth += 1) {
        const toCreateMap = new Map();
        for (let i = 0; i < parsedLines.length; i += 1) {
          const { parts, rowDesc } = parsedLines[i];
          if (depth >= parts.length) continue;
          const part = parts[depth];
          const pId = parentByLine.get(i) || null;
          const key = `${pId || ''}::${part.toLowerCase()}`;
          const existing = cache.find(
            (g) => String(g.name || '').toLowerCase() === part.toLowerCase() && (g.parentId || null) === pId,
          );
          if (!existing && !toCreateMap.has(key)) {
            toCreateMap.set(key, {
              name: part,
              description: depth === parts.length - 1 ? rowDesc : '',
              parentId: pId,
            });
          }
        }
        const batchItems = [...toCreateMap.values()];
        const CHUNK = 50;
        for (let c = 0; c < batchItems.length; c += CHUNK) {
          const slice = batchItems.slice(c, c + CHUNK);
          const res = await api.post('/api/groups/bulk', { items: slice });
          const createdList = res.groups || [];
          cache.push(...createdList);
          createdCount += createdList.length;
        }
        for (let i = 0; i < parsedLines.length; i += 1) {
          const { parts } = parsedLines[i];
          if (depth >= parts.length) continue;
          const part = parts[depth];
          const pId = parentByLine.get(i) || null;
          const match = cache.find(
            (g) => String(g.name || '').toLowerCase() === part.toLowerCase() && (g.parentId || null) === pId,
          );
          if (match) parentByLine.set(i, match.id);
        }
        const done = parsedLines.filter((x) => x.parts.length <= depth + 1).length;
        setImportProgress({ done, total: lines.length });
        setOpProgress({
          title: 'Importing Groups',
          fileName: importFileName || undefined,
          totalRows: lines.length,
          done,
          total: lines.length,
          detail: `Level ${depth + 1} of ${maxDepth}`,
        });
      }
      setImportText('');
      setImportFileName('');
      setDialog(null);
      await onRefresh();
      showToast(createdCount ? `Imported ${createdCount} group${createdCount === 1 ? '' : 's'}.` : 'All groups already exist.');
    } catch (err) {
      showToast(err.message || 'Could not import groups.', 'error');
    } finally {
      setBusy(false);
      setImportProgress(null);
      setOpProgress(null);
    }
  };

  const renderGroupTree = (groupNode, depth = 0) => {
    const childGroups = groups.filter((g) => g.parentId === groupNode.id);
    const groupStudents = entries.filter((e) => e.groupId === groupNode.id);
    const isNodeExpanded = expandedGroups.has(groupNode.id);
    return (
      <React.Fragment key={`tree-${groupNode.id}`}>
        <div className="flex items-center gap-1.5 py-1" style={{ paddingLeft: `${depth * 16}px` }}>
          <button
            type="button"
            onClick={() => toggleExpand(groupNode.id)}
            aria-label={`${isNodeExpanded ? 'Collapse' : 'Expand'} ${groupNode.name}`}
            className="p-0.5"
          >
            <ChevronRight
              className={`h-3.5 w-3.5 transition-transform ${isNodeExpanded ? 'rotate-90' : ''}`}
              style={{ color: 'var(--eval-muted)' }}
            />
          </button>
          <Folder className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--eval-accent)' }} />
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setCurrentGroupId(groupNode.id);
            }}
            className="min-w-0 truncate text-left text-xs font-medium hover:underline"
          >
            {groupNode.name}
          </button>
          <span className="ml-auto pr-2 text-[11px]" style={{ color: 'var(--eval-muted)' }}>
            {childGroups.length ? `${childGroups.length} subgroups · ` : ''}
            {groupStudents.length} students
          </span>
        </div>
        {isNodeExpanded && (
          <>
            {childGroups.map((child) => renderGroupTree(child, depth + 1))}
            {groupStudents.map((stu) => {
              const stuEmail = stu.studentEmail || stu.email || '';
              return (
                <div
                  key={`tree-stu-${stu.id}`}
                  className="flex items-center gap-2 py-1 text-xs"
                  style={{ paddingLeft: `${(depth + 1) * 16 + 22}px` }}
                >
                  <Users className="h-3 w-3 shrink-0" style={{ color: 'var(--eval-muted)' }} />
                  <span className="truncate font-medium">{stu.displayName || stuEmail}</span>
                  {stu.displayName && stuEmail && (
                    <span className="truncate font-mono text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                      {stuEmail}
                    </span>
                  )}
                </div>
              );
            })}
          </>
        )}
      </React.Fragment>
    );
  };

  return (
    <section className="space-y-4">
      <ProgressOverlay progress={opProgress} />
      {/* Compact single-row group controls (body bg, bottom-border search, no radius) */}
      <div className="py-1" style={{ backgroundColor: 'var(--eval-bg)' }}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative min-w-0 flex-1">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--eval-muted)' }} />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search groups or subgroups…"
              aria-label="Search groups"
              className="w-full h-8 pl-8 pr-3 py-1 text-xs border rounded focus:outline-none transition-colors"
              style={{ borderColor: 'var(--eval-border-strong)', backgroundColor: 'var(--eval-surface)', color: 'var(--eval-ink)' }}
            />
          </div>
          <select
            value={sortBy}
            onChange={(event) => setSortBy(event.target.value)}
            aria-label="Sort groups"
            className="h-8 px-2.5 py-1 text-xs border rounded focus:outline-none lg:w-44"
            style={{ borderColor: 'var(--eval-border-strong)', backgroundColor: 'var(--eval-surface)', color: 'var(--eval-ink)' }}
          >
            <option value="custom">Sort: Custom Order</option>
            <option value="name">Sort: Name</option>
            <option value="created">Sort: Created Date</option>
          </select>
          <ActionMenu
            label="Group actions"
            trigger={<><FolderPlus className="h-3.5 w-3.5" />Group actions<ChevronDown className="h-3.5 w-3.5" /></>}
            triggerClassName="inline-flex items-center gap-1.5 h-8 py-1 px-3 text-xs font-medium rounded shrink-0 transition-colors cursor-pointer eval-btn-secondary"
            items={[
              {
                label: currentGroupId ? 'New subgroup' : 'Create group',
                icon: FolderPlus,
                onSelect: () => {
                  setName('');
                  setDescription('');
                  setEditingId('');
                  setTargetParentId(currentGroupId);
                  setDialog('create');
                },
              },
              {
                label: 'Import groups (CSV / JSON)',
                icon: Upload,
                onSelect: () => {
                  setImportText('');
                  setDialog('import');
                },
              },
              { label: 'Export groups (JSON)', icon: Download, onSelect: () => exportGroups('json') },
              { label: 'Export groups (CSV)', icon: Download, onSelect: () => exportGroups('csv') },
            ]}
          />
        </div>
      </div>

      {/* Breadcrumbs */}
      {!search && (
        <nav aria-label="Group breadcrumbs" className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setCurrentGroupId(null)}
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
              const dragged = getDraggedGroup(e);
              setDropTarget(null);
              setDragState(null);
              if (dragged) moveGroupToParent(dragged, null, null);
            }}
            className={`eval-btn-ghost py-1 px-2 text-xs rounded-md transition-colors ${dropTarget?.kind === 'breadcrumb' && dropTarget.id === null ? 'ring-2 ring-[var(--eval-accent)] bg-[var(--eval-surface-muted)]' : ''}`}
            style={!currentGroupId ? { color: 'var(--eval-ink)', fontWeight: 600 } : undefined}
          >
            <Home className="w-3.5 h-3.5" />
            All Groups
          </button>
          {breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={crumb.id}>
              <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--eval-muted)' }} />
              <button
                type="button"
                onClick={() => setCurrentGroupId(crumb.id)}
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
                  const dragged = getDraggedGroup(e);
                  setDropTarget(null);
                  setDragState(null);
                  if (dragged) moveGroupToParent(dragged, crumb.id, crumb.name);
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

      {/* Compact Library-style Rows */}
      <div className="eval-card overflow-hidden divide-y" style={{ borderColor: 'var(--eval-border)' }}>
        {visibleGroups.length === 0 ? (
          <div className="p-10 text-center text-xs" style={{ color: 'var(--eval-muted)' }}>
            {search
              ? 'No matching groups or subgroups.'
              : currentGroupId
                ? 'No subgroups in this group yet. Create a subgroup or drag an existing group here.'
                : 'No groups yet. Create a group, then open or expand it to add subgroups and students.'}
          </div>
        ) : (
          visibleGroups.map((group) => {
            const subgroupCount = groups.filter((g) => g.parentId === group.id).length;
            const memberCount = entries.filter((entry) => getDescendantIds(group.id).has(entry.groupId)).length;
            const expanded = expandedGroups.has(group.id);
            const isDraggingThis = dragState?.id === group.id;
            const isTarget = dropTarget?.kind === 'group' && dropTarget.id === group.id;
            const targetMode = isTarget ? dropTarget.mode : null;

            return (
              <div key={group.id}>
                <div
                  draggable
                  onDragStart={(e) => {
                    setDragState(group);
                    e.dataTransfer.effectAllowed = 'move';
                    try {
                      e.dataTransfer.setData('application/json', JSON.stringify(group));
                      e.dataTransfer.setData('text/plain', group.name);
                    } catch {
                      // Ignore dataTransfer restriction
                    }
                  }}
                  onDragEnd={() => {
                    setDragState(null);
                    setDropTarget(null);
                  }}
                  onDragOver={(e) => {
                    if (!dragState || dragState.id === group.id) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = (e.clientY - rect.top) / Math.max(rect.height, 1);
                    const mode = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside';
                    setDropTarget({ kind: 'group', id: group.id, mode });
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget) && isTarget) {
                      setDropTarget(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const dragged = getDraggedGroup(e);
                    const mode = targetMode || 'inside';
                    setDropTarget(null);
                    setDragState(null);
                    if (!dragged || dragged.id === group.id) return;
                    if (mode === 'inside') {
                      moveGroupToParent(dragged, group.id, group.name);
                    } else {
                      reorderVisibleGroups(dragged.id, group.id, mode);
                    }
                  }}
                  className={`group relative flex flex-wrap items-center gap-2 px-3 py-2 transition-colors ${isDraggingThis ? 'opacity-45' : ''} ${targetMode === 'inside' ? 'bg-[var(--eval-surface-muted)] ring-2 ring-inset ring-[var(--eval-accent)]' : ''}`}
                  style={{
                    borderTop: targetMode === 'before' ? '2px solid var(--eval-accent)' : undefined,
                    borderBottom: targetMode === 'after' ? '2px solid var(--eval-accent)' : undefined,
                  }}
                >
                  <DragGrip12 />

                  <button
                    type="button"
                    aria-label={`${expanded ? 'Collapse' : 'Expand'} ${group.name}`}
                    onClick={() => toggleExpand(group.id)}
                    className="p-1"
                  >
                    <ChevronRight
                      className={`h-4 w-4 transition-transform ${expanded ? 'rotate-90' : ''}`}
                      style={{ color: 'var(--eval-muted)' }}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setCurrentGroupId(group.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <Folder className="h-5 w-5 shrink-0" style={{ color: 'var(--eval-accent)' }} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {group.name}
                      {group.description && (
                        <span className="ml-2 text-[11px] font-normal" style={{ color: 'var(--eval-muted)' }}>
                          · {group.description}
                        </span>
                      )}
                    </span>
                    {targetMode === 'inside' && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded" style={{ color: 'var(--eval-accent)' }}>
                        Drop to make subgroup
                      </span>
                    )}
                    <span className="hidden text-[11px] sm:inline" style={{ color: 'var(--eval-muted)' }}>
                      {subgroupCount > 0 ? `${subgroupCount} subgroups · ` : ''}
                      {memberCount} students
                    </span>
                    <span className="eval-badge eval-badge-neutral text-[10px]">
                      {group.parentId ? 'Class / subgroup' : 'Department'}
                    </span>
                  </button>

                  {deleteId === group.id ? (
                    <div className="flex items-center gap-1">
                      <span className="mr-1 text-[11px]" style={{ color: 'var(--eval-muted)' }}>Remove?</span>
                      <button type="button" disabled={busy} onClick={() => deleteGroup(group.id)} className="eval-btn-primary py-1 px-2 text-[11px]">
                        Delete
                      </button>
                      <button type="button" onClick={() => setDeleteId('')} className="eval-btn-ghost p-1.5" aria-label="Cancel delete">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <ActionMenu
                      label={`Options for ${group.name}`}
                      items={[
                        {
                          label: 'New subgroup',
                          icon: FolderPlus,
                          onSelect: () => {
                            setName('');
                            setDescription('');
                            setEditingId('');
                            setTargetParentId(group.id);
                            setDialog('create');
                          },
                        },
                        {
                          label: 'Edit group',
                          icon: Pencil,
                          onSelect: () => {
                            setName(group.name);
                            setDescription(group.description || '');
                            setEditingId(group.id);
                            setMemberSearch('');
                            setSelectedMemberIds(
                              new Set(entries.filter((e) => e.groupId === group.id).map((e) => e.id)),
                            );
                            setDialog('edit');
                          },
                        },
                        { label: 'Move', icon: Move, onSelect: () => setMovingGroup(group) },
                        { label: 'Delete group', icon: Trash2, danger: true, onSelect: () => setDeleteId(group.id) },
                      ]}
                    />
                  )}
                </div>

                {/* Clean Tree Mapping of Subgroups & Students */}
                {expanded && (
                  <div className="ml-8 mr-3 mb-2 pl-3 border-l space-y-0.5 py-1" style={{ borderColor: 'var(--eval-border)' }}>
                    {groups.filter((sub) => sub.parentId === group.id).map((sub) => renderGroupTree(sub, 0))}
                    {entries
                      .filter((entry) => entry.groupId === group.id)
                      .map((entry) => {
                        const email = entry.studentEmail || entry.email || '';
                        return (
                          <div key={`stu-${entry.id}`} className="flex items-center gap-2 px-2 py-1 text-xs">
                            <Users className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--eval-muted)' }} />
                            <span className="truncate font-medium">{entry.displayName || email}</span>
                            {entry.displayName && email && (
                              <span className="truncate font-mono text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                                {email}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    {subgroupCount === 0 && memberCount === 0 && (
                      <div className="px-2 py-1 text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                        No subgroups or students assigned yet.
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Create / Edit Group Dialog */}
      {(dialog === 'create' || dialog === 'edit') && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setDialog(null);
              setEditingId('');
              setTargetParentId(null);
            }
          }}
        >
          <form
            onSubmit={dialog === 'create' ? createGroup : updateGroup}
            className="w-full max-w-md rounded-md border bg-[var(--eval-bg)] p-5 shadow-lg space-y-3"
            style={{ borderColor: 'var(--eval-border-strong)' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="group-dialog-title"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="group-dialog-title" className="text-sm font-semibold">
                  {dialog === 'edit' ? (isSubgroupDialog ? 'Edit class / subgroup' : 'Edit department') : isSubgroupDialog ? 'Create class / subgroup' : 'Create department'}
                </h3>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--eval-muted)' }}>
                  Use departments for top-level groups and classes as subgroups inside each department.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDialog(null);
                  setEditingId('');
                  setTargetParentId(null);
                }}
                aria-label="Close"
                className="eval-btn-ghost h-7 w-7 p-0 rounded-md"
              >
                ×
              </button>
            </div>
            <label className="block text-xs font-medium">
              {isSubgroupDialog ? 'Class / subgroup name' : 'Department name'}
              <input
                className="eval-input mt-1 w-full text-xs"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                required
                autoFocus
              />
            </label>
            <label className="block text-xs font-medium">
              Description <span style={{ color: 'var(--eval-muted)' }}>(optional)</span>
              <textarea
                className="eval-input mt-1 w-full text-xs"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={300}
                placeholder="Course, section, or term"
              />
            </label>
            {dialog === 'edit' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">Students ({selectedMemberIds.size})</span>
                  {entries.length > 5 && (
                    <input
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      className="eval-input py-1 px-2 text-[11px] w-44"
                      placeholder="Filter students…"
                      aria-label="Filter students in edit group"
                    />
                  )}
                </div>
                {visibleEntries.length ? (
                  <div className="max-h-44 overflow-y-auto divide-y rounded-md border" style={{ borderColor: 'var(--eval-border)' }}>
                    {visibleEntries.map((entry) => {
                      const email = entry.studentEmail || entry.email || '';
                      const checked = selectedMemberIds.has(entry.id);
                      return (
                        <label key={entry.id} className="flex cursor-pointer items-center gap-2.5 px-2.5 py-1.5 text-xs hover:bg-[var(--eval-surface-muted)]">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy}
                            onChange={(e) => {
                              setSelectedMemberIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(entry.id);
                                else next.delete(entry.id);
                                return next;
                              });
                            }}
                          />
                          <span className="min-w-0 flex-1 truncate font-medium">{entry.displayName || email}</span>
                          {entry.displayName && email && (
                            <span className="truncate font-mono text-[11px]" style={{ color: 'var(--eval-muted)' }}>{email}</span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <p className="py-2 text-center text-xs" style={{ color: 'var(--eval-muted)' }}>
                    No students on roster yet.
                  </p>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setDialog(null);
                  setEditingId('');
                  setTargetParentId(null);
                }}
                className="eval-btn-secondary h-9 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className="eval-btn-primary h-9 py-1.5 text-xs">
                {dialog === 'edit' ? 'Save changes' : targetParentId ? 'Create subgroup' : 'Create group'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Import Groups Modal */}
      {dialog === 'import' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDialog(null);
          }}
        >
          <form
            onSubmit={handleImportGroups}
            className="w-full max-w-lg rounded-md border bg-[var(--eval-bg)] p-5 shadow-lg space-y-3"
            style={{ borderColor: 'var(--eval-border-strong)' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="group-import-title"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="group-import-title" className="text-sm font-semibold">
                  Import groups &amp; subgroups
                </h3>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--eval-muted)' }}>
                  Enter one group path per line (use <code className="font-mono">/</code> for subgroups) or load a CSV / JSON file.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDialog(null)}
                aria-label="Close"
                className="eval-btn-ghost h-7 w-7 p-0 rounded-md"
              >
                ×
              </button>
            </div>
            <div>
              <label htmlFor="groupImportText" className="block text-xs font-medium mb-1">
                Group Path(s)
              </label>
              <textarea
                id="groupImportText"
                className="eval-input min-h-28 text-xs"
                placeholder={'BSCS Fall 2026 / Section A | Morning lab section\nBSCS Fall 2026 / Section B | Afternoon lab section'}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                required
              />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="eval-btn-secondary cursor-pointer h-8 py-1.5 text-xs">
                <Upload className="h-3.5 w-3.5" />
                Load CSV / JSON file
                <input type="file" accept=".csv,.json,text/csv,application/json" className="sr-only" onChange={handleGroupFile} />
              </label>
              <a className="underline" href="/templates/group-import-sample.json" download>JSON sample</a>
              <a className="underline" href="/templates/group-import-sample.csv" download>CSV sample</a>
            </div>
            {busy && importProgress && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                  <span className="inline-flex items-center gap-1.5">
                    <LoaderCircle className="h-3 w-3 animate-spin" style={{ color: 'var(--eval-accent)' }} />
                    Importing groups…
                  </span>
                  <span className="font-mono">{importProgress.done}/{importProgress.total}</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--eval-surface-muted)' }}>
                  <div className="h-full transition-all" style={{ width: `${Math.round((importProgress.done / Math.max(importProgress.total, 1)) * 100)}%`, backgroundColor: 'var(--eval-accent)' }} />
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => setDialog(null)} className="eval-btn-secondary h-9 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="eval-btn-primary h-9 py-1.5 text-xs">
                {busy ? <><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Importing…</> : 'Import groups'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Group Modal */}
      {movingGroup && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMovingGroup(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-md border bg-[var(--eval-bg)] p-5 shadow-lg space-y-4"
            style={{ borderColor: 'var(--eval-border-strong)' }}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-sm font-semibold">Move &ldquo;{movingGroup.name}&rdquo;</h3>
              <button type="button" onClick={() => setMovingGroup(null)} aria-label="Close" className="eval-btn-ghost h-7 w-7 p-0 rounded-md">×</button>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              <button
                type="button"
                onClick={async () => {
                  await moveGroupToParent(movingGroup, null, null);
                  setMovingGroup(null);
                }}
                className="w-full text-left px-3 py-2 rounded-lg border text-xs hover:bg-[var(--eval-surface-muted)]"
                style={{ borderColor: 'var(--eval-border)' }}
              >
                Root (All Groups)
              </button>
              {groups
                .filter((g) => !getDescendantIds(movingGroup.id).has(g.id))
                .map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={async () => {
                      await moveGroupToParent(movingGroup, g.id, g.name);
                      setMovingGroup(null);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg border text-xs hover:bg-[var(--eval-surface-muted)] flex items-center gap-2"
                    style={{ borderColor: 'var(--eval-border)' }}
                  >
                    <Folder className="w-3.5 h-3.5" style={{ color: 'var(--eval-accent)' }} />
                    {g.name}
                  </button>
                ))}
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={() => setMovingGroup(null)} className="eval-btn-secondary text-xs">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
