import { supabase, isSupabaseConfigured } from './supabase';

const STORAGE_KEY = 'roster.workspace.v1';
const liveRoomJoinRequests = new Map();

const uid = (prefix) => {
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now()}${Math.random()}`;
  return `${prefix}_${String(random).replace(/-/g,'').slice(0,12)}`;
};

const iso = () => new Date().toISOString();

function isMissingRpcSignature(error) {
  return error?.code === 'PGRST202' || /could not find the function .* in the schema cache/i.test(String(error?.message || ''));
}

function isMissingColumnError(error, column = '') {
  const msg = String(error?.message || '');
  return error?.code === 'PGRST204' || new RegExp(`could not find the ['"]?${column}['"]? column`, 'i').test(msg);
}

async function getMailerAuthToken() {
  try {
    const stored = localStorage.getItem('eval.session.token');
    if (stored) return stored;
  } catch { /* ignore */ }
  if (isSupabaseConfigured && supabase) {
    const { data } = await supabase.auth.getSession().catch(() => ({ data: null }));
    if (data?.session?.access_token) return data.session.access_token;
  }
  return '';
}

function getTeacherInviteMeta(profile) {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem('roster.teacher.profile.v1') || '{}'); } catch { /* ignore */ }
  return {
    teacherName: stored.displayName || profile?.display_name || 'Your Instructor',
    designation: stored.designation || '',
    institution: stored.institutionName || profile?.institution_name || '',
    subjects: stored.subjects || '',
    bio: stored.bio || '',
  };
}

async function sendStudentInvitationEmail({ to, studentName, groupName, profile }) {
  const token = await getMailerAuthToken();
  if (!token || !to) return { sent: false, error: 'Not authenticated for mailing.' };
  const meta = getTeacherInviteMeta(profile);
  const res = await fetch('/api/mailer/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      to,
      template: 'student-invitation',
      data: {
        studentEmail: to,
        studentName: studentName || 'Student',
        groupName: groupName || '',
        ...meta,
      },
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) return { sent: false, error: payload.error || 'Could not send invitation email.' };
  return { sent: true, id: payload.id || null };
}

async function joinLiveRoomWithSchemaFallback(code, studentName, savedParticipantId) {
  const current = liveRoomJoinRequests.get(code);
  if (current) return current;
  const request = (async () => {
    let { data, error } = await supabase.rpc('roster_join_live_room', { p_code: code, p_name: studentName, p_participant: savedParticipantId });
    if (error && isMissingRpcSignature(error)) {
      ({ data, error } = await supabase.rpc('roster_join_live_room', { p_code: code, p_name: studentName }));
    }
    if (error) throw error;
    const participantId = data?.participantId;
    if (!participantId) throw new Error('Room join did not return a participant identity.');
    localStorage.setItem(`roster.room.participant.${code}`, participantId);
    return data;
  })();
  liveRoomJoinRequests.set(code, request);
  try { return await request; }
  finally { liveRoomJoinRequests.delete(code); }
}

function blank() {
  return {
    folders: [], quizzes: [], trashFolders: [], trashQuizzes: [],
    groups: [], rosterEntries: [], assignments: [], rooms: [], attempts: [], reports: [],
  };
}

function read() {
  try { return { ...blank(), ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') }; }
  catch { return blank(); }
}

function write(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function data(value) { return Promise.resolve(value); }

export function isWorkspacePath(path) {
  return /^\/api\/(library|roster|groups|assignments|rooms|attempts|reports|student)/.test(path);
}

async function getTeacherProfileId() {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const authUser = sessionData?.session?.user;
  if (!authUser) return null;
  const { data, error } = await supabase
    .from('users_profile')
    .select('id')
    .eq('auth_uid', authUser.id)
    .maybeSingle();
  if (error || !data?.id) return null;
  return data.id;
}

async function getCurrentProfile() {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const authUser = sessionData?.session?.user;
  if (!authUser) throw new Error('Your verified session is not ready. Sign in again.');
  const { data, error } = await supabase.from('users_profile').select('id,email,role,display_name').eq('auth_uid', authUser.id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
  return data;
}

const mapAssignment = (row, version, attempts = [], student = false) => {
  const settings = row.settings || {};
  const ownAttempts = attempts.filter((attempt) => attempt.assignment_id === row.id);
  const inProgress = ownAttempts.find((attempt) => attempt.status === 'in_progress');
  const submitted = ownAttempts.filter((attempt) => attempt.status !== 'in_progress');
  const maxAllowedAttempts = Number(settings.maxAttempts ?? 1);
  return {
    id: row.id, quizId: version?.quiz_id || null, quizVersionId: row.quiz_version_id,
    title: row.title, subject: version?.subject || 'General', teacherName: 'Instructor',
    targetType: row.target_type, targetEmails: row.target_emails || [], targetGroupIds: row.target_group_ids || [],
    dueAt: row.due_at, settings, createdAt: row.created_at, status: inProgress ? 'in_progress' : submitted.length ? 'submitted' : 'not_started',
    attemptsUsed: submitted.length, maxAllowedAttempts, hasInProgress: Boolean(inProgress),
    canStart: Boolean(inProgress) || maxAllowedAttempts === 0 || ownAttempts.length < maxAllowedAttempts,
    questionsCount: Number(version?.question_count || 0), snapshot: version ? { versionId: version.id, questionCount: Number(version.question_count || 0) } : undefined,
    ...(student ? { attemptId: inProgress?.id || null } : {}),
  };
};

function gradeLiveQuestionResponse(question, response) {
  const points = Number(question?.points || 1);
  if (response === undefined || response === null || response === '') {
    return { isCorrect: false, awardedPoints: 0 };
  }
  let isCorrect = false;
  if (question.type === 'short_answer') {
    const accepted = question.acceptedAnswers?.length ? question.acceptedAnswers : [question.correctAnswer];
    isCorrect = accepted.some((value) => String(value).trim().toLowerCase() === String(response).trim().toLowerCase());
  } else if (Array.isArray(question.correctAnswer) || Array.isArray(response)) {
    isCorrect = JSON.stringify([...(Array.isArray(response) ? response : [response])].sort()) === JSON.stringify([...(Array.isArray(question.correctAnswer) ? question.correctAnswer : [question.correctAnswer])].sort());
  } else {
    isCorrect = response === question.correctAnswer || Number(response) === Number(question.correctAnswer);
  }
  return { isCorrect, awardedPoints: isCorrect ? points : 0 };
}

function normalizeStoredRoom(row, questions = [], participants = [], host = false, participantId = '') {
  const keyedResponses = {};
  const distributions = {};
  (questions || []).forEach((question, index) => { distributions[index] = {}; });
  const mappedParticipants = (participants || []).map((item) => {
    const responses = item.responses || {};
    let computedScore = 0;
    const participantResponses = {};
    for (const [index, rawEntry] of Object.entries(responses)) {
      const qIndex = Number(index);
      const q = questions[qIndex];
      const qId = q?.id || index;
      const base = typeof rawEntry === 'object' && rawEntry !== null
        ? { ...rawEntry }
        : { response: rawEntry, isCorrect: null, awardedPoints: 0 };
      const hasKey = q && (q.correctAnswer !== undefined && q.correctAnswer !== null || (q.acceptedAnswers && q.acceptedAnswers.length > 0));
      const canGrade = hasKey && (host || row.status === 'ended' || (row.revealed_current && qIndex === Number(row.current_index || 0)));
      const hasImmediateFeedback = !host && Boolean(row.settings?.showFeedbackImmediately) && base.isCorrect !== null && base.isCorrect !== undefined;
      if (canGrade) {
        const graded = gradeLiveQuestionResponse(q, base.response);
        base.isCorrect = graded.isCorrect;
        let awardedPoints = graded.awardedPoints;
        if (graded.isCorrect && q.type === 'challenge') {
          const limit = Math.max(5, Number(q.timeLimitSec || 20));
          const elapsed = base.elapsedSec == null ? limit : Math.max(0, Math.min(limit, Number(base.elapsedSec)));
          awardedPoints = Number(q.points || 1) + Math.round(Number(q.points || 1) * 0.5 * Math.max(0, (limit - elapsed) / limit));
        }
        base.awardedPoints = awardedPoints;
        computedScore += awardedPoints;
      } else if (!host && !hasImmediateFeedback) {
        base.isCorrect = null;
        base.awardedPoints = 0;
      }
      participantResponses[qId] = base;
    }
    keyedResponses[item.id] = participantResponses;
    Object.entries(responses).forEach(([index, response]) => {
      const answer = response?.response ?? response;
      const keys = Array.isArray(answer) ? answer : [answer];
      keys.forEach((key) => { const dist = distributions[index] || (distributions[index] = {}); dist[String(key)] = (dist[String(key)] || 0) + 1; });
    });
    const totalScore = Number(item.total_score || 0) || computedScore;
    return { id: item.id, studentId: item.id, name: item.display_name, displayName: item.display_name, studentEmail: item.student_email, joinedAt: item.joined_at, leftAt: item.left_at || null, totalScore };
  });
  const sortedLeaderboard = [...mappedParticipants]
    .sort((a, b) => b.totalScore - a.totalScore)
    .map((p, index) => ({ rank: index + 1, studentId: p.studentId, displayName: p.displayName, totalScore: p.totalScore }));
  const room = {
    id: row.code, code: row.code, title: row.title, mode: row.mode, status: row.status,
    currentQuestionIdx: row.current_index || 0, currentIndex: row.current_index || 0,
    revealedCurrent: Boolean(row.revealed_current), openJoin: Boolean(row.open_join),
    questionsCount: questions.length, questions, participants: mappedParticipants,
    participantsCount: Number(row.participant_count ?? mappedParticipants.length), responses: keyedResponses, distributions,
    myResponses: keyedResponses[participantId] || {}, settings: row.settings || {},
    createdAt: row.created_at, updatedAt: row.updated_at, questionStartedAt: row.question_started_at || null,
    teacherName: 'Instructor', leaderboard: sortedLeaderboard,
  };
  if (!host && row.status !== 'ended' && !row.revealed_current) {
    room.questions = questions.map(({ correctAnswer, acceptedAnswers, explanation, ...q }) => q);
  }
  return room;
}

async function loadSupabaseRoom(code, participantId = '') {
  const { data: row, error } = await supabase.from('roster_live_rooms').select('*').eq('code', String(code).toUpperCase()).maybeSingle();
  if (error) throw error;
  if (!row) throw new Error('Room not found. Check the room code or ask the teacher for a new link.');
  let cachedRole = '';
  try { cachedRole = JSON.parse(localStorage.getItem('roster.auth.user') || 'null')?.role || ''; } catch {}
  const ownerId = cachedRole === 'teacher' ? await getTeacherProfileId() : null;
  const host = Boolean(ownerId && row.teacher_id === ownerId);
  let questions = row.questions || [];
  if (host || row.status === 'ended' || row.revealed_current) {
    const { data: keys, error: keyError } = await supabase.from('roster_live_room_keys').select('questions').eq('code', row.code).maybeSingle();
    if (keyError && host) throw keyError;
    if (keys?.questions) {
      questions = keys.questions.map((q, index) => (row.status === 'ended' || host || (row.revealed_current && index === row.current_index) ? q : { ...row.questions[index] }));
    }
  }
  let participants = [];
  let ownParticipantId = participantId;
  if (host) {
    const { data, error: participantError } = await supabase.from('roster_live_participants').select('*').eq('room_code', row.code).order('joined_at');
    if (participantError) throw participantError;
    participants = data || [];
  } else if (cachedRole === 'student') {
    let profile = null;
    try { profile = await getCurrentProfile(); } catch (profileError) {
      if (!participantId) throw profileError;
    }
    if (profile) {
      const { data, error: participantError } = await supabase.from('roster_live_participants')
        .select('*').eq('room_code', row.code).eq('student_id', profile.id).order('joined_at', { ascending: false }).limit(1).maybeSingle();
      if (participantError) throw participantError;
      if (data?.removed_at) {
        const room = normalizeStoredRoom(row, questions, [], false, data.id);
        room.removedFromRoom = true;
        return { room, host };
      }
      if (data) {
        participants = [data];
        ownParticipantId = data.id;
      }
    } else if (participantId) {
      const { data, error: participantError } = await supabase.rpc('roster_get_my_live_participant', { p_code: row.code, p_participant: participantId });
      if (participantError) throw participantError;
      if (data?.removed) {
        const room = normalizeStoredRoom(row, questions, [], false, participantId);
        room.removedFromRoom = true;
        return { room, host };
      }
      if (data) participants = [data];
    }
  } else if (participantId) {
    const { data, error: participantError } = await supabase.rpc('roster_get_my_live_participant', { p_code: row.code, p_participant: participantId });
    if (participantError) throw participantError;
    if (data?.removed) {
      const room = normalizeStoredRoom(row, questions, [], false, participantId);
      room.removedFromRoom = true;
      return { room, host };
    }
    if (data) participants = [data];
  }
  return { room: normalizeStoredRoom(row, questions, participants || [], host, ownParticipantId), host };
}

function buildLiveRoomReport(room) {
  const questions = room.questions || [];
  const studentRows = (room.participants || []).map((participant) => {
    let score = 0;
    let maxScore = 0;
    const answers = questions.map((question) => {
      const points = Number(question.points || 1);
      maxScore += points;
      const saved = room.responses?.[participant.studentId]?.[question.id];
      const response = saved?.response;
      let isCorrect = false;
      if (response !== undefined && response !== null) {
        if (question.type === 'short_answer') {
          const accepted = question.acceptedAnswers?.length ? question.acceptedAnswers : [question.correctAnswer];
          isCorrect = accepted.some((value) => String(value).trim().toLowerCase() === String(response).trim().toLowerCase());
        } else if (Array.isArray(question.correctAnswer) || Array.isArray(response)) {
          isCorrect = JSON.stringify([...(Array.isArray(response) ? response : [response])].sort()) === JSON.stringify([...(Array.isArray(question.correctAnswer) ? question.correctAnswer : [question.correctAnswer])].sort());
        } else isCorrect = response === question.correctAnswer || Number(response) === Number(question.correctAnswer);
      }
      const awardedPoints = isCorrect
        ? (Number.isFinite(Number(saved?.awardedPoints)) ? Number(saved.awardedPoints) : points)
        : 0;
      score += awardedPoints;
      return { id: `ans_${participant.id}_${question.id}`, questionId: question.id, response, isCorrect, awardedPoints, gradedBy: 'auto' };
    });
    return {
      attemptId: participant.id, displayName: participant.displayName, studentEmail: participant.studentEmail,
      status: 'submitted', score, maxScore, percent: maxScore ? Math.round((score / maxScore) * 1000) / 10 : 0,
      submittedAt: new Date().toISOString(), answers,
    };
  });
  const questionStats = questions.map((question, index) => {
    const correctCount = studentRows.filter((student) => student.answers[index]?.isCorrect).length;
    return { questionId: question.id, index: index + 1, prompt: question.prompt || question.text, correctCount, accuracyPercent: studentRows.length ? Math.round((correctCount / studentRows.length) * 100) : 0 };
  });
  return {
    id: crypto.randomUUID(), type: 'room', roomCode: room.code, code: room.code,
    title: room.title, mode: room.mode, subject: room.subject || 'Live Classroom',
    finishedAt: new Date().toISOString(), questions, studentRows, questionStats,
    mostMissed: questionStats.filter((item) => item.accuracyPercent < 50).sort((a, b) => a.accuracyPercent - b.accuracyPercent),
  };
}

export async function workspaceRequest(method, path, rawBody = {}) {
  const body = rawBody ?? {};
  const state = read();

  if (isSupabaseConfigured && supabase && /^\/api\/rooms(?:\/|$)/.test(path)) {
    const roomStateMatch = path.match(/^\/api\/rooms\/([^/]+)\/state$/);
    if (method === 'GET' && roomStateMatch) {
      const code = decodeURIComponent(roomStateMatch[1]).toUpperCase();
      const participantId = localStorage.getItem(`roster.room.participant.${code}`) || '';
      const result = await loadSupabaseRoom(code, participantId);
      return { room: result.room };
    }

    if (method === 'GET' && path === '/api/rooms') {
      const teacherId = await getTeacherProfileId();
      if (!teacherId) throw new Error('Sign in to view your live rooms.');
      const { data: rows, error } = await supabase.from('roster_live_rooms').select('*').eq('teacher_id', teacherId).order('updated_at', { ascending: false }).limit(50);
      if (error) throw error;
      const rooms = (rows || []).map((row) => normalizeStoredRoom(row, row.questions || [], [], true));
      return { rooms };
    }

    const roomDeleteMatch = path.match(/^\/api\/rooms\/([^/]+)$/);
    if (method === 'DELETE' && roomDeleteMatch) {
      const teacherId = await getTeacherProfileId();
      if (!teacherId) throw new Error('Sign in as the room owner to delete this live classroom.');
      const code = decodeURIComponent(roomDeleteMatch[1]).toUpperCase();
      const { error: reportError } = await supabase.from('roster_live_reports').delete().eq('teacher_id', teacherId).eq('room_code', code);
      if (reportError) throw reportError;
      const { data, error } = await supabase.from('roster_live_rooms').delete().eq('teacher_id', teacherId).eq('code', code).select('code').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('Live classroom not found or you do not own it.');
      return { ok: true };
    }

    if (method === 'POST' && path === '/api/rooms') {
      const teacherId = await getTeacherProfileId();
      if (!teacherId) throw new Error('Sign in to the teacher account before creating a room.');
      const { data: profile, error: profileError } = await supabase.from('users_profile').select('role').eq('id', teacherId).single();
      if (profileError) throw profileError;
      if (profile.role !== 'teacher') throw new Error('Only teacher accounts can create live rooms.');

      let quiz;
      if (body.quickQuestion) {
        const q = body.quickQuestion;
        quiz = { id: `quick_${crypto.randomUUID()}`, title: body.title || 'Quick Question', subject: 'Live Classroom', questions: [{ id: `q_${crypto.randomUUID()}`, type: q.type || 'mcq', prompt: q.prompt, text: q.prompt, options: q.options || [], correctAnswer: q.correctAnswer, acceptedAnswers: q.acceptedAnswers || [], points: q.points || 1, timeLimitSec: q.timeLimitSec || 30 }] };
      } else {
        const { data: savedQuiz, error } = await supabase.from('quizzes').select('*').eq('id', body.quizId).eq('owner_id', teacherId).single();
        if (error) throw new Error('Quiz not found in your Supabase library. Save the quiz and try again.');
        quiz = { id: savedQuiz.id, title: savedQuiz.title, subject: savedQuiz.subject, questions: savedQuiz.draft_questions || [] };
      }
      if (!quiz.questions.length) throw new Error('Add at least one saved question before launching this room.');
      const fullQuestions = quiz.questions.map((q, index) => ({ ...q, id: q.id || `q_${index}`, prompt: q.prompt || q.text || `Question ${index + 1}`, text: q.text || q.prompt || `Question ${index + 1}`, options: Array.isArray(q.options) ? q.options : [] }));
      const publicQuestions = fullQuestions.map(({ correctAnswer, acceptedAnswers, explanation, ...q }) => q);
      const code = String(body.code || `AU-${crypto.randomUUID().replace(/-/g, '').slice(0, 4)}`).toUpperCase();
      const insert = await supabase.from('roster_live_rooms').insert({
        code, teacher_id: teacherId, title: String(body.title || quiz.title || 'Live Classroom').slice(0, 160),
        mode: body.mode || 'teacher_paced', status: 'lobby', current_index: 0, revealed_current: false,
        open_join: Boolean(body.openJoin), questions: publicQuestions,
        settings: body.settings || {},
      }).select('*').single();
      if (insert.error) throw insert.error;
      const { error: keyError } = await supabase.from('roster_live_room_keys').insert({ code, teacher_id: teacherId, questions: fullQuestions });
      if (keyError) {
        await supabase.from('roster_live_rooms').delete().eq('code', code).eq('teacher_id', teacherId);
        throw keyError;
      }
      return { room: normalizeStoredRoom(insert.data, fullQuestions, [], true) };
    }

    const joinMatch = path.match(/^\/api\/rooms\/([^/]+)\/join$/);
    if (method === 'POST' && joinMatch) {
      const code = decodeURIComponent(joinMatch[1]).toUpperCase();
      const savedParticipantId = localStorage.getItem(`roster.room.participant.${code}`) || null;
      const studentName = String(body.studentName || 'Student').trim().slice(0, 80);
      // Share one in-flight join across React StrictMode's setup/cleanup replay
      // so an unverified guest does not create duplicate participant rows.
      const joined = await joinLiveRoomWithSchemaFallback(code, studentName, savedParticipantId);
      const participantId = joined?.participantId;
      if (!participantId) throw new Error('Room join did not return a participant identity.');
      const result = await loadSupabaseRoom(code, participantId);
      return { room: result.room };
    }

    const participantDeleteMatch = path.match(/^\/api\/rooms\/([^/]+)\/participants\/([^/]+)$/);
    if (method === 'DELETE' && participantDeleteMatch) {
      const code = decodeURIComponent(participantDeleteMatch[1]).toUpperCase();
      const participantId = decodeURIComponent(participantDeleteMatch[2]);
      const { error } = await supabase.rpc('roster_teacher_remove_live_participant', { p_code: code, p_participant: participantId });
      if (error) throw error;
      return { ok: true };
    }

    const actionMatch = path.match(/^\/api\/rooms\/([^/]+)\/(navigate|reveal|end|answer)$/);
    if (method === 'POST' && actionMatch) {
      const code = decodeURIComponent(actionMatch[1]).toUpperCase();
      const action = actionMatch[2];
      let result;
      let immediateFeedback = null;
      if (action === 'answer') {
        const participantId = localStorage.getItem(`roster.room.participant.${code}`);
        if (!participantId) throw new Error('Join this room before submitting an answer.');
        const { data: answerResult, error } = await supabase.rpc('roster_submit_live_answer', { p_code: code, p_participant: participantId, p_question: Number(body.questionIndex), p_response: body.response });
        if (error) throw error;
        immediateFeedback = answerResult?.feedback || null;
      } else {
        const teacherId = await getTeacherProfileId();
        if (!teacherId) throw new Error('Only the room owner can control this session.');
        const update = action === 'navigate' ? { current_index: Math.max(0, Number(body.questionIndex) || 0), status: 'active', question_started_at: iso() }
          : action === 'reveal' ? { revealed_current: Boolean(body.revealed) }
            : { status: 'ended' };
        const { error } = await supabase.from('roster_live_rooms').update({ ...update, updated_at: iso() }).eq('code', code).eq('teacher_id', teacherId);
        if (error) throw error;
        if (action === 'end') {
          const { room } = await loadSupabaseRoom(code);
          const report = buildLiveRoomReport(room);
          for (const student of report.studentRows) {
            const { error: scoreError } = await supabase.from('roster_live_participants').update({ total_score: student.score }).eq('id', student.attemptId).eq('room_code', code);
            if (scoreError) throw scoreError;
          }
          const { error: reportError } = await supabase.from('roster_live_reports').upsert({ id: report.id, teacher_id: teacherId, room_code: code, payload: report, finished_at: report.finishedAt }, { onConflict: 'room_code' });
          if (reportError) throw reportError;
        }
      }
      result = await loadSupabaseRoom(code, localStorage.getItem(`roster.room.participant.${code}`) || '');
      return { room: result.room, feedback: immediateFeedback };
    }

    const leaveMatch = path.match(/^\/api\/rooms\/([^/]+)\/leave$/);
    if (method === 'POST' && leaveMatch) {
      const code = decodeURIComponent(leaveMatch[1]).toUpperCase();
      const participantId = localStorage.getItem(`roster.room.participant.${code}`);
      if (!participantId) throw new Error('Your participant session was not found.');
      const { error } = await supabase.rpc('roster_leave_live_room', { p_code: code, p_participant: participantId });
      if (error && isMissingRpcSignature(error)) {
        return { ok: true, attendanceUpdated: false };
      }
      if (error) throw error;
      return { ok: true, attendanceUpdated: true };
    }
  }

  if (isSupabaseConfigured && supabase && method === 'GET' && path === '/api/reports/overview') {
    const teacherId = await getTeacherProfileId();
    if (!teacherId) throw new Error('Sign in to view your reports.');
    const [{ data: rows, error }, { data: assignmentRows, error: assignErr }, { data: taskRows, error: taskErr }, { data: rosterRows, error: rosterErr }, { data: subjectEnrollments, error: enrollmentErr }] = await Promise.all([
      supabase.from('roster_live_reports').select('id,room_code,payload,finished_at').eq('teacher_id', teacherId).order('finished_at', { ascending: false }),
      supabase.from('assignments').select('id,title,created_at,target_type,target_emails,target_group_ids,subject_folder_id,quiz_versions(subject)').eq('teacher_id', teacherId).order('created_at', { ascending: false }),
      supabase.from('classroom_tasks').select('id,title,folder_id,target_type,target_emails,target_group_ids,max_points,created_at,folders(name)').eq('teacher_id', teacherId).order('created_at', { ascending: false }),
      supabase.from('roster_entries').select('student_email,display_name,group_id').eq('teacher_id', teacherId),
      supabase.from('subject_enrollments').select('folder_id,student_email').eq('teacher_id', teacherId),
    ]);
    if (error) throw error;
    if (assignErr) throw assignErr;
    if (taskErr) throw taskErr;
    if (rosterErr) throw rosterErr;
    if (enrollmentErr) throw enrollmentErr;

    const assignmentIds = (assignmentRows || []).map((a) => a.id);
    let attemptsByAssignment = new Map();
    if (assignmentIds.length) {
      const { data: attemptRows, error: attErr } = await supabase
        .from('attempts')
        .select('id,assignment_id,status,percent')
        .in('assignment_id', assignmentIds)
        .in('status', ['submitted', 'late']);
      if (attErr) throw attErr;
      (attemptRows || []).forEach((att) => {
        if (!attemptsByAssignment.has(att.assignment_id)) attemptsByAssignment.set(att.assignment_id, []);
        attemptsByAssignment.get(att.assignment_id).push(att);
      });
    }

    const assignmentReports = (assignmentRows || []).map((a) => {
      const subs = attemptsByAssignment.get(a.id) || [];
      return {
        id: a.id,
        title: a.title || 'Assignment',
        subject: a.quiz_versions?.subject || 'General',
        targetType: a.target_type,
        targetEmails: a.target_emails || [],
        targetGroupIds: a.target_group_ids || [],
        submissions: subs.length,
        averagePercent: subs.length ? Math.round(subs.reduce((sum, s) => sum + Number(s.percent || 0), 0) / subs.length * 10) / 10 : 0,
      };
    });

    const roomReports = (rows || []).map((row) => {
      const report = row.payload || {};
      const studentRows = report.studentRows || [];
      return { id: row.room_code, code: row.room_code, title: report.title || 'Live Classroom', mode: report.mode || 'teacher_paced', studentEmails: studentRows.map((student) => String(student.studentEmail || '').toLowerCase()).filter(Boolean), submissions: studentRows.length, averagePercent: studentRows.length ? Math.round(studentRows.reduce((sum, student) => sum + Number(student.percent || 0), 0) / studentRows.length * 10) / 10 : 0, finishedAt: row.finished_at };
    });
    const reportableTaskRows = (taskRows || []).filter((task) => task.target_type !== 'students' || (task.target_emails || []).length > 0);
    const taskIds = reportableTaskRows.map((task) => task.id);
    const { data: taskSubmissions, error: taskSubError } = taskIds.length
      ? await supabase.from('task_submissions').select('id,task_id,student_email,status,grade,submitted_at').in('task_id', taskIds)
      : { data: [], error: null };
    if (taskSubError) throw taskSubError;
    const taskReports = reportableTaskRows.map((task) => {
      const subs = (taskSubmissions || []).filter((submission) => submission.task_id === task.id);
      const graded = subs.filter((submission) => submission.grade !== null && submission.grade !== undefined);
      return {
        id: task.id,
        title: task.title,
        subject: task.folders?.name || 'General',
        taskKind: task.task_kind || 'assignment',
        submissions: subs.length,
        averagePercent: graded.length ? Math.round(graded.reduce((sum, submission) => sum + Number(submission.grade || 0) / Math.max(1, Number(task.max_points || 100)) * 100, 0) / graded.length * 10) / 10 : 0,
        targetType: task.target_type,
        targetGroupIds: task.target_group_ids || [],
        targetEmails: task.target_emails || (task.target_type === 'subject' ? (subjectEnrollments || []).filter((entry) => entry.folder_id === task.folder_id).map((entry) => entry.student_email) : task.target_type === 'all_roster' ? (rosterRows || []).map((entry) => entry.student_email) : task.target_type === 'groups' ? (rosterRows || []).filter((entry) => (task.target_group_ids || []).includes(entry.group_id)).map((entry) => entry.student_email) : []),
      };
    });
    return { assignmentReports, roomReports, taskReports };
  }

  if (isSupabaseConfigured && supabase && method === 'GET' && path.startsWith('/api/reports/detail')) {
    const params = new URLSearchParams(path.split('?')[1] || '');
    const teacherId = await getTeacherProfileId();
    if (!teacherId) throw new Error('Sign in to view report details.');
    if (params.get('type') === 'room') {
      const { data: row, error } = await supabase.from('roster_live_reports').select('payload').eq('room_code', String(params.get('id') || '').toUpperCase()).eq('teacher_id', teacherId).maybeSingle();
      if (error) throw error;
      if (!row) throw new Error('The saved report for this live room could not be found. End the session again to save its report.');
      return { report: row.payload };
    }
    if (params.get('type') === 'task') {
      const taskId = String(params.get('id') || '');
      const { data: task, error: taskError } = await supabase.from('classroom_tasks').select('*,folders(name)').eq('id', taskId).eq('teacher_id', teacherId).maybeSingle();
      if (taskError) throw taskError;
      if (!task) throw new Error('Coursework report not found.');
      const { data: submissions, error: submissionError } = await supabase.from('task_submissions').select('*').eq('task_id', task.id).order('submitted_at', { ascending: false });
      if (submissionError) throw submissionError;
      const studentRows = (submissions || []).map((submission) => ({
        attemptId: submission.id,
        displayName: submission.student_name || submission.student_email,
        studentEmail: submission.student_email,
        status: submission.status,
        score: Number(submission.grade || 0),
        maxScore: Number(task.max_points || 100),
        percent: task.max_points ? Math.round(Number(submission.grade || 0) / Number(task.max_points) * 1000) / 10 : 0,
        submittedAt: submission.submitted_at,
        answers: [],
        submissionText: submission.submission_text || '',
        submissionUrl: submission.submission_url || '',
        submissionStoragePath: submission.submission_storage_path || '',
        submissionCompressed: Boolean(submission.submission_compressed),
        submissionContentType: submission.submission_content_type || '',
        fileName: submission.file_name || '',
        feedback: submission.feedback || '',
      }));
      return { report: { id: task.id, title: task.title, subject: task.folders?.name || 'General', taskKind: task.task_kind || 'assignment', questions: [], questionStats: [], studentRows } };
    }
    if (params.get('type') === 'assignment') {
      const assignmentId = String(params.get('id') || '');
      const { data: assignment, error: aErr } = await supabase
        .from('assignments')
        .select('id,title,quiz_version_id')
        .eq('id', assignmentId)
        .eq('teacher_id', teacherId)
        .maybeSingle();
      if (aErr) throw aErr;
      if (!assignment) throw new Error('Assignment report not found.');

      const [{ data: rawQuestions, error: qErr }, { data: rawAttempts, error: attErr }] = await Promise.all([
        supabase.from('questions').select('id,position,type,prompt,options,points').eq('quiz_version_id', assignment.quiz_version_id).order('position'),
        supabase.from('attempts').select('id,student_id,student_email,status,score,max_score,percent,submitted_at').eq('assignment_id', assignment.id).in('status', ['submitted', 'late']).order('submitted_at', { ascending: false }),
      ]);
      if (qErr) throw qErr;
      if (attErr) throw attErr;

      const attemptIds = (rawAttempts || []).map((a) => a.id);
      const studentIds = [...new Set((rawAttempts || []).map((a) => a.student_id).filter(Boolean))];
      const [{ data: rawAnswers, error: ansErr }, { data: profiles }] = await Promise.all([
        attemptIds.length ? supabase.from('answers').select('id,attempt_id,question_id,response,is_correct,awarded_points,graded_by').in('attempt_id', attemptIds) : Promise.resolve({ data: [], error: null }),
        studentIds.length ? supabase.from('users_profile').select('id,display_name,email').in('id', studentIds) : Promise.resolve({ data: [] }),
      ]);
      if (ansErr) throw ansErr;

      const profileMap = new Map((profiles || []).map((p) => [p.id, p]));
      const answersByAttempt = new Map();
      (rawAnswers || []).forEach((ans) => {
        if (!answersByAttempt.has(ans.attempt_id)) answersByAttempt.set(ans.attempt_id, []);
        answersByAttempt.get(ans.attempt_id).push({
          id: ans.id,
          questionId: ans.question_id,
          response: ans.response,
          isCorrect: Boolean(ans.is_correct),
          awardedPoints: Number(ans.awarded_points || 0),
          gradedBy: ans.graded_by || 'auto',
        });
      });

      const questions = (rawQuestions || []).map((q, idx) => ({
        id: q.id,
        index: idx + 1,
        prompt: q.prompt,
        type: q.type,
        options: q.options || [],
        points: Number(q.points || 1),
      }));

      const studentRows = (rawAttempts || []).map((att) => {
        const prof = profileMap.get(att.student_id);
        return {
          attemptId: att.id,
          displayName: prof?.display_name || att.student_email?.split('@')[0] || 'Student',
          studentEmail: att.student_email || prof?.email || '',
          status: att.status,
          score: Number(att.score || 0),
          maxScore: Number(att.max_score || 0),
          percent: Number(att.percent || 0),
          submittedAt: att.submitted_at,
          answers: answersByAttempt.get(att.id) || [],
        };
      });

      const questionStats = questions.map((q) => {
        const correctCount = studentRows.filter((row) => row.answers.some((a) => a.questionId === q.id && a.isCorrect)).length;
        const accuracyPercent = studentRows.length ? Math.round((correctCount / studentRows.length) * 100) : 0;
        return { questionId: q.id, index: q.index, prompt: q.prompt, correctCount, accuracyPercent };
      });
      const mostMissed = [...questionStats].sort((a, b) => a.accuracyPercent - b.accuracyPercent).slice(0, 3);

      return { report: { id: assignment.id, title: assignment.title, questions, studentRows, questionStats, mostMissed } };
    }
  }

  if (isSupabaseConfigured && supabase && method === 'POST' && path === '/api/reports/override-grade') {
    const teacherId = await getTeacherProfileId();
    if (!teacherId) throw new Error('Sign in as a teacher to override grades.');
    const attemptId = String(body.attemptId || '');
    const questionId = String(body.questionId || '');
    const isCorrect = Boolean(body.isCorrect);
    const awardedPoints = Math.max(0, Number(body.awardedPoints || 0));

    const { data: attempt, error: attErr } = await supabase
      .from('attempts')
      .select('id,assignment_id,max_score')
      .eq('id', attemptId)
      .maybeSingle();
    if (attErr) throw attErr;
    if (!attempt) throw new Error('Attempt not found.');

    const { data: updatedAnswer, error: ansErr } = await supabase
      .from('answers')
      .update({ is_correct: isCorrect, awarded_points: awardedPoints, graded_by: 'teacher' })
      .eq('attempt_id', attemptId)
      .eq('question_id', questionId)
      .select('id,question_id,response,is_correct,awarded_points,graded_by')
      .single();
    if (ansErr) throw ansErr;

    const { data: allAnswers, error: sumErr } = await supabase
      .from('answers')
      .select('awarded_points')
      .eq('attempt_id', attemptId);
    if (sumErr) throw sumErr;

    const totalScore = (allAnswers || []).reduce((sum, a) => sum + Number(a.awarded_points || 0), 0);
    const maxScore = Math.max(1, Number(attempt.max_score || 1));
    const percent = Math.round((totalScore / maxScore) * 1000) / 10;

    const { error: updErr } = await supabase
      .from('attempts')
      .update({ score: totalScore, percent })
      .eq('id', attemptId);
    if (updErr) throw updErr;

    return {
      ok: true,
      attempt: { id: attemptId, score: totalScore, maxScore, percent },
      answer: {
        id: updatedAnswer.id,
        questionId: updatedAnswer.question_id,
        response: updatedAnswer.response,
        isCorrect: Boolean(updatedAnswer.is_correct),
        awardedPoints: Number(updatedAnswer.awarded_points || 0),
        gradedBy: updatedAnswer.graded_by || 'teacher',
      },
    };
  }

  if (isSupabaseConfigured && supabase && method === 'GET' && path.startsWith('/api/reports/export.csv')) {
    const params = new URLSearchParams(path.split('?')[1] || '');
    const detailRes = await workspaceRequest('GET', `/api/reports/detail?type=${encodeURIComponent(params.get('type') || '')}&id=${encodeURIComponent(params.get('id') || '')}`);
    const report = detailRes.report;
    const csvCell = (val) => {
      const s = String(val ?? '');
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [['Student', 'Email', 'Status', 'Score', 'Max Score', 'Percent', 'Submitted At'].map(csvCell).join(',')];
    (report.studentRows || []).forEach((r) => {
      lines.push([r.displayName, r.studentEmail, r.status, r.score, r.maxScore, `${r.percent}%`, r.submittedAt || ''].map(csvCell).join(','));
    });
    return { csv: lines.join('\r\n'), filename: `roster-report-${params.get('id') || 'export'}.csv` };
  }

  // Library data is owned by the authenticated instructor and belongs in
  // Supabase. localStorage remains only a development fallback when Supabase
  // has not been configured at all; configured database errors must be shown.
  if (path === '/api/library' && method === 'GET' && isSupabaseConfigured && supabase) {
    const ownerId = await getTeacherProfileId();
    if (!ownerId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
    const [folderResult, quizResult] = await Promise.all([
      supabase.from('folders').select('*').eq('owner_id', ownerId).order('name'),
      supabase.from('quizzes').select('*').eq('owner_id', ownerId).order('updated_at', { ascending: false }),
    ]);
    if (folderResult.error) throw folderResult.error;
    if (quizResult.error) throw quizResult.error;
    const folders = (folderResult.data || []).map((f) => ({ id: f.id, name: f.name, parentId: f.parent_id, isSubject: f.is_subject, deletedAt: f.deleted_at, createdAt: f.created_at, updatedAt: f.updated_at }));
    const quizzes = (quizResult.data || []).map((q) => ({ id: q.id, title: q.title, subject: q.subject, folderId: q.folder_id, description: q.description || '', settings: q.settings || {}, draftQuestions: q.draft_questions || [], deletedAt: q.deleted_at, createdAt: q.created_at, updatedAt: q.updated_at }));
    return { folders: folders.filter((f) => !f.deletedAt), quizzes: quizzes.filter((q) => !q.deletedAt), trashFolders: folders.filter((f) => f.deletedAt), trashQuizzes: quizzes.filter((q) => q.deletedAt) };
  }

  if (isSupabaseConfigured && supabase && (path === '/api/library/folders' || path === '/api/library/quizzes')) {
    const ownerId = await getTeacherProfileId();
    if (!ownerId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
    if (method === 'POST' && path.endsWith('/folders')) {
      const { data: row, error } = await supabase.from('folders').insert({ owner_id: ownerId, name: String(body.name || '').trim(), parent_id: body.parentId || null, is_subject: Boolean(body.isSubject) }).select('*').single();
      if (error) throw error;
      return { folder: { id: row.id, name: row.name, parentId: row.parent_id, isSubject: row.is_subject, createdAt: row.created_at, updatedAt: row.updated_at } };
    }
    if (method === 'POST' && path.endsWith('/quizzes')) {
      const { data: row, error } = await supabase.from('quizzes').insert({ owner_id: ownerId, title: body.title || 'Untitled Quiz', subject: body.subject || 'General', folder_id: body.folderId || null, description: body.description || '', settings: body.settings || { passMark: 50, shuffleOptions: false }, draft_questions: body.draftQuestions || [] }).select('*').single();
      if (error) throw error;
      return { quiz: { id: row.id, title: row.title, subject: row.subject, folderId: row.folder_id, description: row.description || '', settings: row.settings || {}, draftQuestions: row.draft_questions || [], createdAt: row.created_at, updatedAt: row.updated_at } };
    }
  }

  if (isSupabaseConfigured && supabase && method === 'POST' && path === '/api/library/folders/bulk') {
    const ownerId = await getTeacherProfileId();
    if (!ownerId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
    const rows = (body.items || []).map((item) => ({
      owner_id: ownerId,
      name: String(item.name || '').trim(),
      parent_id: item.parentId || null,
      is_subject: Boolean(item.isSubject),
    })).filter((r) => r.name);
    if (!rows.length) return { folders: [] };
    const { data: inserted, error } = await supabase.from('folders').insert(rows).select('*');
    if (error) throw error;
    return { folders: (inserted || []).map((row) => ({ id: row.id, name: row.name, parentId: row.parent_id, isSubject: row.is_subject, createdAt: row.created_at, updatedAt: row.updated_at })) };
  }

  if (isSupabaseConfigured && supabase && method === 'POST' && path === '/api/library/quizzes/bulk') {
    const ownerId = await getTeacherProfileId();
    if (!ownerId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
    const rows = (body.items || []).map((item) => ({
      owner_id: ownerId,
      title: item.title || 'Untitled Quiz',
      subject: item.subject || 'General',
      folder_id: item.folderId || null,
      description: item.description || '',
      settings: item.settings || { passMark: 50, shuffleOptions: false },
      draft_questions: item.draftQuestions || [],
    }));
    if (!rows.length) return { quizzes: [] };
    const { data: inserted, error } = await supabase.from('quizzes').insert(rows).select('*');
    if (error) throw error;
    return { quizzes: (inserted || []).map((row) => ({ id: row.id, title: row.title, subject: row.subject, folderId: row.folder_id, description: row.description || '', settings: row.settings || {}, draftQuestions: row.draft_questions || [], createdAt: row.created_at, updatedAt: row.updated_at })) };
  }

  if (isSupabaseConfigured && supabase && method === 'POST' && (path === '/api/library/bulk-trash' || path === '/api/library/bulk-restore' || path === '/api/library/bulk-delete')) {
    const ownerId = await getTeacherProfileId();
    if (!ownerId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
    const folderIds = (body.folderIds || []).filter(Boolean);
    const quizIds = (body.quizIds || []).filter(Boolean);
    if (path.endsWith('/bulk-trash') || path.endsWith('/bulk-restore')) {
      const deletedAt = path.endsWith('/bulk-trash') ? iso() : null;
      if (folderIds.length) {
        const { error } = await supabase.from('folders').update({ deleted_at: deletedAt }).in('id', folderIds).eq('owner_id', ownerId);
        if (error) throw error;
      }
      if (quizIds.length) {
        const { error } = await supabase.from('quizzes').update({ deleted_at: deletedAt }).in('id', quizIds).eq('owner_id', ownerId);
        if (error) throw error;
      }
      return { ok: true, count: folderIds.length + quizIds.length };
    }
    if (folderIds.length) {
      for (let i = 0; i < folderIds.length; i += 25) {
        const slice = folderIds.slice(i, i + 25);
        await supabase.from('folders').update({ parent_id: null }).in('parent_id', slice).eq('owner_id', ownerId);
        await supabase.from('quizzes').update({ folder_id: null }).in('folder_id', slice).eq('owner_id', ownerId);
        const { error } = await supabase.from('folders').delete().in('id', slice).eq('owner_id', ownerId);
        if (error) throw error;
      }
    }
    if (quizIds.length) {
      for (let i = 0; i < quizIds.length; i += 25) {
        const slice = quizIds.slice(i, i + 25);
        const { error } = await supabase.from('quizzes').delete().in('id', slice).eq('owner_id', ownerId);
        if (error) throw error;
      }
    }
    return { ok: true, permanent: true, count: folderIds.length + quizIds.length };
  }

  const [cleanPath, rawQuery = ''] = path.split('?');
  const pathQuery = new URLSearchParams(rawQuery);
  const libraryMatch = cleanPath.match(/^\/api\/library\/(folders|quizzes)\/([^/]+)$/);
  if (libraryMatch && isSupabaseConfigured && supabase) {
    const ownerId = await getTeacherProfileId();
    if (!ownerId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
    const isQuiz = libraryMatch[1] === 'quizzes';
    const itemId = libraryMatch[2];
    const table = isQuiz ? 'quizzes' : 'folders';
    if (method === 'PATCH') {
      const values = isQuiz
        ? { ...(body.title !== undefined ? { title: body.title } : {}), ...(body.subject !== undefined ? { subject: body.subject } : {}), ...(body.folderId !== undefined ? { folder_id: body.folderId } : {}), ...(body.description !== undefined ? { description: body.description } : {}), ...(body.settings !== undefined ? { settings: body.settings } : {}), ...(body.draftQuestions !== undefined ? { draft_questions: body.draftQuestions } : {}), ...(body.deletedAt !== undefined ? { deleted_at: body.deletedAt } : {}) }
        : { ...(body.name !== undefined ? { name: body.name } : {}), ...(body.parentId !== undefined ? { parent_id: body.parentId } : {}), ...(body.deletedAt !== undefined ? { deleted_at: body.deletedAt } : {}) };
      const { data: row, error } = await supabase.from(table).update(values).eq('id', itemId).eq('owner_id', ownerId).select('*').single();
      if (error) throw error;
      return isQuiz ? { quiz: { id: row.id, title: row.title, subject: row.subject, folderId: row.folder_id, description: row.description || '', settings: row.settings || {}, draftQuestions: row.draft_questions || [], deletedAt: row.deleted_at, updatedAt: row.updated_at } } : { folder: { id: row.id, name: row.name, parentId: row.parent_id, isSubject: row.is_subject, deletedAt: row.deleted_at, updatedAt: row.updated_at } };
    }
    if (method === 'DELETE') {
      if (pathQuery.get('permanent') === 'true') {
        if (!isQuiz) {
          await supabase.from('folders').update({ parent_id: null }).eq('parent_id', itemId).eq('owner_id', ownerId);
          await supabase.from('quizzes').update({ folder_id: null }).eq('folder_id', itemId).eq('owner_id', ownerId);
        }
        const { error } = await supabase.from(table).delete().eq('id', itemId).eq('owner_id', ownerId);
        if (error) throw error;
        return { ok: true, permanent: true };
      }
      const { error } = await supabase.from(table).update({ deleted_at: iso() }).eq('id', itemId).eq('owner_id', ownerId);
      if (error) throw error;
      return { ok: true };
    }
  }

  const restoreMatch = path.match(/^\/api\/library\/(quizzes|folders)\/([^/]+)\/restore$/);
  if (restoreMatch && method === 'POST' && isSupabaseConfigured && supabase) {
    const ownerId = await getTeacherProfileId();
    if (!ownerId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
    const isQuizRestore = restoreMatch[1] === 'quizzes';
    const itemId = restoreMatch[2];
    if (isQuizRestore) {
      const { data: qRow } = await supabase.from('quizzes').select('folder_id').eq('id', itemId).eq('owner_id', ownerId).maybeSingle();
      let clearFolder = false;
      if (qRow?.folder_id) {
        const { data: parent } = await supabase.from('folders').select('id,deleted_at').eq('id', qRow.folder_id).maybeSingle();
        if (!parent || parent.deleted_at) clearFolder = true;
      }
      const { error } = await supabase.from('quizzes').update({ deleted_at: null, ...(clearFolder ? { folder_id: null } : {}) }).eq('id', itemId).eq('owner_id', ownerId);
      if (error) throw error;
    } else {
      const { data: fRow } = await supabase.from('folders').select('parent_id').eq('id', itemId).eq('owner_id', ownerId).maybeSingle();
      let clearParent = false;
      if (fRow?.parent_id) {
        const { data: parent } = await supabase.from('folders').select('id,deleted_at').eq('id', fRow.parent_id).maybeSingle();
        if (!parent || parent.deleted_at) clearParent = true;
      }
      const { error } = await supabase.from('folders').update({ deleted_at: null, ...(clearParent ? { parent_id: null } : {}) }).eq('id', itemId).eq('owner_id', ownerId);
      if (error) throw error;
    }
    return { ok: true };
  }

  const duplicateMatch = path.match(/^\/api\/library\/quizzes\/([^/]+)\/duplicate$/);
  if (duplicateMatch && method === 'POST' && isSupabaseConfigured && supabase) {
    const ownerId = await getTeacherProfileId();
    if (!ownerId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
    const { data: source, error: loadError } = await supabase.from('quizzes').select('*').eq('id', duplicateMatch[1]).eq('owner_id', ownerId).single();
    if (loadError) throw loadError;
    const { data: copy, error } = await supabase.from('quizzes').insert({ owner_id: ownerId, title: `${source.title} (Copy)`, subject: source.subject, folder_id: source.folder_id, description: source.description, settings: source.settings, draft_questions: source.draft_questions }).select('*').single();
    if (error) throw error;
    return { quiz: { id: copy.id, title: copy.title, subject: copy.subject, folderId: copy.folder_id, description: copy.description || '', settings: copy.settings || {}, draftQuestions: copy.draft_questions || [], createdAt: copy.created_at, updatedAt: copy.updated_at } };
  }

  if (method === 'GET' && path === '/api/library') return data({ folders: state.folders, quizzes: state.quizzes, trashFolders: state.trashFolders, trashQuizzes: state.trashQuizzes });
  if (method === 'GET' && path === '/api/roster') {
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (profileId) {
        const [groupsResult, rosterResult] = await Promise.all([
          supabase.from('groups').select('*').eq('teacher_id', profileId).order('name'),
          supabase.from('roster_entries').select('*').eq('teacher_id', profileId).order('created_at', { ascending: false }),
        ]);
        if (!groupsResult.error && !rosterResult.error) {
          const groups = (groupsResult.data || []).map((group) => ({ id: group.id, name: group.name, description: group.description || '', parentId: group.parent_id || null, createdAt: group.created_at }));
          const entries = (rosterResult.data || []).map((entry) => ({ id: entry.id, studentEmail: entry.student_email, email: entry.student_email, displayName: entry.display_name || '', groupId: entry.group_id, status: entry.status, createdAt: entry.created_at, updatedAt: entry.updated_at }));
          return data({ entries, groups });
        }
      }
    }
    return data({ entries: state.rosterEntries, groups: state.groups });
  }
  if (isSupabaseConfigured && supabase && method === 'GET' && path === '/api/assignments') {
    const profile = await getCurrentProfile();
    if (profile.role !== 'teacher') throw new Error('Sign in to the instructor account to view assignments.');
    const { data: rows, error } = await supabase.from('assignments').select('*').eq('teacher_id', profile.id).order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    const versionIds = [...new Set((rows || []).map((row) => row.quiz_version_id))];
    const { data: versions, error: versionError } = versionIds.length
      ? await supabase.from('quiz_versions').select('id,quiz_id,title,subject,question_count').in('id', versionIds)
      : { data: [], error: null };
    if (versionError) throw versionError;
    const assignmentIds = (rows || []).map((row) => row.id);
    const [rosterResult, attemptsResult, subjectEnrollmentResult] = await Promise.all([
      supabase.from('roster_entries').select('student_email,display_name,group_id').eq('teacher_id', profile.id).limit(2000),
      assignmentIds.length ? supabase.from('attempts').select('id,assignment_id,student_email,status,score,max_score,percent,submitted_at,started_at').in('assignment_id', assignmentIds).order('started_at', { ascending: false }).limit(5000) : Promise.resolve({ data: [], error: null }),
      supabase.from('subject_enrollments').select('folder_id,student_email').eq('teacher_id', profile.id),
    ]);
    if (rosterResult.error) throw rosterResult.error;
    if (attemptsResult.error) throw attemptsResult.error;
    if (subjectEnrollmentResult.error) throw subjectEnrollmentResult.error;
    const assignments = (rows || []).map((row) => {
      const version = (versions || []).find((v) => v.id === row.quiz_version_id);
      const assignment = mapAssignment(row, version);
      const audience = (rosterResult.data || []).filter((student) => row.target_type === 'all_roster'
        || (row.target_type === 'students' && (row.target_emails || []).some((email) => String(email).toLowerCase() === String(student.student_email).toLowerCase()))
        || (row.target_type === 'groups' && (row.target_group_ids || []).includes(student.group_id)));
      if (row.subject_folder_id) {
        const audienceEmails = new Set(audience.map((student) => String(student.student_email || '').toLowerCase()));
        (subjectEnrollmentResult.data || []).filter((enrollment) => enrollment.folder_id === row.subject_folder_id).forEach((enrollment) => {
          const email = String(enrollment.student_email || '').toLowerCase();
          if (email && (row.target_emails || []).some((target) => String(target).toLowerCase() === email)) audienceEmails.add(email);
        });
        for (const email of audienceEmails) {
          if (!audience.some((student) => String(student.student_email || '').toLowerCase() === email)) audience.push({ student_email: email, display_name: email });
        }
      }
      assignment.studentStatuses = audience.map((student) => {
        const ownAttempts = (attemptsResult.data || []).filter((attempt) => attempt.assignment_id === row.id && String(attempt.student_email).toLowerCase() === String(student.student_email).toLowerCase());
        const submitted = ownAttempts.filter((attempt) => attempt.status !== 'in_progress');
        const active = ownAttempts.some((attempt) => attempt.status === 'in_progress');
        return { studentEmail: student.student_email, displayName: student.display_name || student.student_email, status: active ? 'in_progress' : submitted.some((attempt) => attempt.status === 'late') ? 'late' : submitted.length ? 'submitted' : 'not_started', attemptsCount: ownAttempts.length, bestPercent: submitted.length ? Math.max(...submitted.map((attempt) => Number(attempt.percent || 0))) : null };
      });
      return assignment;
    });
    return { assignments };
  }
  if (method === 'GET' && path === '/api/assignments') return data({ assignments: state.assignments });
  if (method === 'GET' && path === '/api/rooms') return data({ rooms: state.rooms });
  if (method === 'POST' && path === '/api/student/accept-invitations') {
    if (isSupabaseConfigured && supabase) {
      const profile = await getCurrentProfile();
      if (profile.role !== 'student') throw new Error('Sign in to a student account to accept invitations.');
      const { data: changedCount, error } = await supabase.rpc('roster_activate_student_links');
      if (!error) return { ok: true, accepted: Number(changedCount || 0) };
      if (!isMissingRpcSignature(error) && !/schema cache|roster_activate_student_links/i.test(error.message || '')) {
        throw error;
      }
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      const res = await fetch('/api/student/accept-invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || error.message || 'Could not accept invitation.');
      return payload;
    }
    const cachedEmail = String(JSON.parse(localStorage.getItem('roster.auth.user') || 'null')?.email || '').toLowerCase();
    let accepted = 0;
    for (const entry of state.rosterEntries) {
      if (String(entry.studentEmail || entry.email || '').toLowerCase() === cachedEmail && entry.status !== 'active') {
        entry.status = 'active';
        accepted += 1;
      }
    }
    write(state);
    return data({ ok: true, accepted });
  }

  if (method === 'GET' && path === '/api/student/dashboard') {
    if (isSupabaseConfigured && supabase) {
      const profile = await getCurrentProfile();
      if (profile.role !== 'student') throw new Error('Sign in to the student account to view this dashboard.');
      const email = String(profile.email || '').toLowerCase();
      const [rosterResult, assignmentResult, attemptResult, participantResult, subjectEnrollmentResult] = await Promise.all([
        supabase.from('roster_entries').select('id,teacher_id,group_id,status').ilike('student_email', email),
        supabase.from('assignments').select('*').order('created_at', { ascending: false }).limit(200),
        supabase.from('attempts').select('id,assignment_id,status,started_at,submitted_at,score,max_score,percent').eq('student_id', profile.id).order('started_at', { ascending: false }).limit(200),
        supabase.from('roster_live_participants').select('id,room_code,total_score,joined_at').eq('student_id', profile.id).order('joined_at', { ascending: false }).limit(100),
        supabase.from('subject_enrollments').select('teacher_id,folder_id').ilike('student_email', email),
      ]);
      for (const result of [rosterResult, assignmentResult, attemptResult, participantResult, subjectEnrollmentResult]) if (result.error) throw result.error;
      const rosterRows = rosterResult.data || [];
      const activeRows = rosterRows.filter((row) => row.status === 'active');
      const pendingRows = rosterRows.filter((row) => row.status !== 'active');
      let pendingInvitations = [];
      if (pendingRows.length > 0) {
        const teacherIds = [...new Set(pendingRows.map((r) => r.teacher_id).filter(Boolean))];
        const { data: teachers } = teacherIds.length
          ? await supabase.from('users_profile').select('id,display_name,email,institution_name').in('id', teacherIds)
          : { data: [] };
        const teacherMap = new Map((teachers || []).map((t) => [t.id, t]));
        pendingInvitations = pendingRows.map((r) => {
          const t = teacherMap.get(r.teacher_id);
          return {
            id: r.id,
            teacherId: r.teacher_id,
            teacherName: t?.display_name || t?.email || 'Instructor',
            teacherEmail: t?.email || '',
            institutionName: t?.institution_name || '',
            groupId: r.group_id || null,
          };
        });
      }
      const rosterTeacherIds = new Set(activeRows.map((row) => row.teacher_id));
      const subjectEnrollments = subjectEnrollmentResult.data || [];
      const enrolledSubjectIds = new Set(subjectEnrollments.map((row) => row.folder_id));
      const groupIds = new Set(activeRows.map((row) => row.group_id).filter(Boolean));
      const assignedRows = (assignmentResult.data || []).filter((row) => {
        if (row.subject_folder_id && enrolledSubjectIds.has(row.subject_folder_id)
          && (row.target_emails || []).some((item) => String(item).toLowerCase() === email)) return true;
        if (!rosterTeacherIds.has(row.teacher_id)) return false;
        if (row.target_type === 'students') return (row.target_emails || []).some((item) => String(item).toLowerCase() === email);
        if (row.target_type === 'groups') return (row.target_group_ids || []).some((id) => groupIds.has(id));
        return row.target_type === 'all_roster';
      });
      const versionsIds = [...new Set(assignedRows.map((row) => row.quiz_version_id))];
      const roomCodes = [...new Set((participantResult.data || []).map((item) => item.room_code))];
      const [versionsResult, roomsForRosterResult, completedRoomsResult] = await Promise.all([
        versionsIds.length ? supabase.from('quiz_versions').select('id,quiz_id,title,subject,question_count').in('id', versionsIds) : Promise.resolve({ data: [], error: null }),
        rosterTeacherIds.size ? supabase.from('roster_live_rooms').select('*').in('teacher_id', [...rosterTeacherIds]).in('status', ['lobby', 'active']).order('updated_at', { ascending: false }).limit(50) : Promise.resolve({ data: [], error: null }),
        roomCodes.length ? supabase.from('roster_live_rooms').select('code,title,mode,status,updated_at,questions').in('code', roomCodes).eq('status', 'ended') : Promise.resolve({ data: [], error: null }),
      ]);
      if (versionsResult.error) throw versionsResult.error;
      if (roomsForRosterResult.error) throw roomsForRosterResult.error;
      if (completedRoomsResult.error) throw completedRoomsResult.error;
      const assignments = assignedRows.map((row) => mapAssignment(row, (versionsResult.data || []).find((version) => version.id === row.quiz_version_id), attemptResult.data || [], true));
      const attempts = attemptResult.data || [];
      const results = attempts.filter((attempt) => attempt.status !== 'in_progress').map((attempt) => {
        const assignment = assignments.find((row) => row.id === attempt.assignment_id);
        return { id: attempt.id, attemptId: attempt.id, assignmentId: attempt.assignment_id, title: assignment?.title || 'Assessment', subject: assignment?.subject || 'General', status: attempt.status, source: 'Self-paced quiz', score: Number(attempt.score || 0), maxScore: Number(attempt.max_score || 0), percent: Number(attempt.percent || 0), submittedAt: attempt.submitted_at };
      });
      const completedRoomMap = new Map((completedRoomsResult.data || []).map((row) => [row.code, row]));
      for (const participant of participantResult.data || []) {
        const room = completedRoomMap.get(participant.room_code);
        if (!room) continue;
        const maxScore = (room.questions || []).reduce((sum, question) => sum + Number(question.points || 1), 0);
        const score = Number(participant.total_score || 0);
        results.push({ id: `room-${participant.id}`, roomCode: room.code, title: room.title, subject: 'Live Classroom', teacherName: 'Instructor', status: 'submitted', source: 'Live classroom', score, maxScore, percent: maxScore ? Math.round((score / maxScore) * 1000) / 10 : 0, submittedAt: room.updated_at });
      }
      results.sort((a, b) => new Date(b.submittedAt || 0).getTime() - new Date(a.submittedAt || 0).getTime());
      const roomRows = roomsForRosterResult.data || [];
      return {
        assignments,
        liveRooms: roomRows.map((row) => ({ id: row.code, code: row.code, title: row.title, mode: row.mode, status: row.status, participantsCount: row.participant_count || 0, teacherName: 'Instructor' })),
        attempts,
        results,
        pendingInvitations,
        activeRosterCount: activeRows.length,
      };
    }
    let cachedEmail = '';
    try {
      const cached = JSON.parse(localStorage.getItem('roster.auth.user') || 'null');
      cachedEmail = String(cached?.email || '').trim().toLowerCase();
    } catch {}
    const assignments = state.assignments.filter((assignment) => {
      if (assignment.targetType === 'students') return (assignment.targetEmails || []).map((email) => String(email).toLowerCase()).includes(cachedEmail);
      if (assignment.targetType === 'groups') {
        const entry = state.rosterEntries.find((item) => (item.studentEmail || item.email) === cachedEmail);
        return entry ? (assignment.targetGroupIds || []).includes(entry.groupId) : false;
      }
      return assignment.targetType === 'all_roster' || !assignment.targetType;
    });
    return data({ assignments, liveRooms: state.rooms, rooms: state.rooms, attempts: state.attempts, results: [] });
  }

  if (method === 'POST' && path === '/api/library/folders') {
    const folder = { id: uid('folder'), name: body.name, parentId: body.parentId || null, isSubject: Boolean(body.isSubject), deletedAt: null, createdAt: iso(), updatedAt: iso() };
    state.folders.push(folder); write(state); return data({ folder });
  }

  if (method === 'POST' && path === '/api/library/quizzes') {
    const quiz = { id: uid('quiz'), title: body.title || 'Untitled Quiz', subject: body.subject || 'General', folderId: body.folderId || null, description: body.description || '', settings: body.settings || { passMark: 50, shuffleOptions: false }, draftQuestions: body.draftQuestions || [], deletedAt: null, createdAt: iso(), updatedAt: iso() };
    state.quizzes.push(quiz); write(state); return data({ quiz });
  }

  if (method === 'POST' && path === '/api/library/folders/bulk') {
    const folders = (body.items || []).map((item) => ({ id: uid('folder'), name: String(item.name || '').trim(), parentId: item.parentId || null, isSubject: Boolean(item.isSubject), deletedAt: null, createdAt: iso(), updatedAt: iso() })).filter((f) => f.name);
    state.folders.push(...folders); write(state); return data({ folders });
  }
  if (method === 'POST' && path === '/api/library/quizzes/bulk') {
    const quizzes = (body.items || []).map((item) => ({ id: uid('quiz'), title: item.title || 'Untitled Quiz', subject: item.subject || 'General', folderId: item.folderId || null, description: item.description || '', settings: item.settings || { passMark: 50, shuffleOptions: false }, draftQuestions: item.draftQuestions || [], deletedAt: null, createdAt: iso(), updatedAt: iso() }));
    state.quizzes.push(...quizzes); write(state); return data({ quizzes });
  }
  if (method === 'POST' && path === '/api/library/bulk-trash') {
    const fSet = new Set(body.folderIds || []);
    const qSet = new Set(body.quizIds || []);
    const now = iso();
    state.folders = state.folders.filter((f) => { if (fSet.has(f.id)) { f.deletedAt = now; state.trashFolders.push(f); return false; } return true; });
    state.quizzes = state.quizzes.filter((q) => { if (qSet.has(q.id)) { q.deletedAt = now; state.trashQuizzes.push(q); return false; } return true; });
    write(state); return data({ ok: true, count: fSet.size + qSet.size });
  }
  if (method === 'POST' && path === '/api/library/bulk-restore') {
    const fSet = new Set(body.folderIds || []);
    const qSet = new Set(body.quizIds || []);
    state.trashFolders = state.trashFolders.filter((f) => { if (fSet.has(f.id)) { f.deletedAt = null; state.folders.push(f); return false; } return true; });
    state.trashQuizzes = state.trashQuizzes.filter((q) => { if (qSet.has(q.id)) { q.deletedAt = null; state.quizzes.push(q); return false; } return true; });
    write(state); return data({ ok: true, count: fSet.size + qSet.size });
  }
  if (method === 'POST' && path === '/api/library/bulk-delete') {
    const fSet = new Set(body.folderIds || []);
    const qSet = new Set(body.quizIds || []);
    state.folders = state.folders.filter((f) => !fSet.has(f.id));
    state.trashFolders = state.trashFolders.filter((f) => !fSet.has(f.id));
    state.quizzes = state.quizzes.filter((q) => !qSet.has(q.id));
    state.trashQuizzes = state.trashQuizzes.filter((q) => !qSet.has(q.id));
    write(state); return data({ ok: true, permanent: true, count: fSet.size + qSet.size });
  }

  let match = path.match(/^\/api\/library\/quizzes\/([^/]+)$/);
  if (match && method === 'PATCH') {
    const quiz = state.quizzes.find((item) => item.id === match[1]);
    if (!quiz) return Promise.reject(new Error('Quiz not found.'));
    Object.assign(quiz, body, { updatedAt: iso() }); write(state); return data({ quiz });
  }
  match = path.match(/^\/api\/library\/folders\/([^/]+)$/);
  if (match && method === 'PATCH') {
    const folder = state.folders.find((item) => item.id === match[1]);
    if (!folder) return Promise.reject(new Error('Folder not found.'));
    Object.assign(folder, body, { updatedAt: iso() }); write(state); return data({ folder });
  }

  match = path.match(/^\/api\/library\/quizzes\/([^/]+)\/duplicate$/);
  if (match && method === 'POST') {
    const source = state.quizzes.find((item) => item.id === match[1]);
    if (!source) return Promise.reject(new Error('Quiz not found.'));
    const copy = { ...source, id: uid('quiz'), title: `${source.title} (Copy)`, draftQuestions: (source.draftQuestions || []).map((q) => ({ ...q })), deletedAt: null, createdAt: iso(), updatedAt: iso() };
    state.quizzes.push(copy); write(state); return data({ quiz: copy });
  }

  match = cleanPath.match(/^\/api\/library\/quizzes\/([^/]+)$/);
  if (match && method === 'DELETE') {
    if (pathQuery.get('permanent') === 'true') {
      state.quizzes = state.quizzes.filter((item) => item.id !== match[1]);
      state.trashQuizzes = state.trashQuizzes.filter((item) => item.id !== match[1]);
      write(state);
      return data({ ok: true, permanent: true });
    }
    const index = state.quizzes.findIndex((item) => item.id === match[1]);
    if (index >= 0) { const [quiz] = state.quizzes.splice(index, 1); quiz.deletedAt = iso(); state.trashQuizzes.push(quiz); write(state); }
    return data({ ok: true });
  }

  match = cleanPath.match(/^\/api\/library\/folders\/([^/]+)$/);
  if (match && method === 'DELETE') {
    if (pathQuery.get('permanent') === 'true') {
      state.folders = state.folders.filter((item) => item.id !== match[1]);
      state.trashFolders = state.trashFolders.filter((item) => item.id !== match[1]);
      write(state);
      return data({ ok: true, permanent: true });
    }
    const index = state.folders.findIndex((item) => item.id === match[1]);
    if (index >= 0) { const [folder] = state.folders.splice(index, 1); folder.deletedAt = iso(); state.trashFolders.push(folder); write(state); }
    return data({ ok: true });
  }

  match = path.match(/^\/api\/library\/([^/]+)\/([^/]+)\/restore$/);
  if (match && method === 'POST') {
    const [, kind, itemId] = match;
    const trash = kind === 'quizzes' ? state.trashQuizzes : state.trashFolders;
    const live = kind === 'quizzes' ? state.quizzes : state.folders;
    const index = trash.findIndex((item) => item.id === itemId);
    if (index >= 0) { const [item] = trash.splice(index, 1); item.deletedAt = null; live.push(item); }
    write(state); return data({ ok: true });
  }

  if (method === 'PATCH' && path.startsWith('/api/groups/')) {
    const groupId = path.split('/').pop();
    const hasName = body.name !== undefined;
    const name = hasName ? String(body.name || '').trim().slice(0, 80) : undefined;
    if (hasName && !name) throw new Error('Group name is required.');
    const hasDescription = body.description !== undefined;
    const description = hasDescription ? String(body.description || '').trim().slice(0, 300) : undefined;
    const hasParent = body.parentId !== undefined;
    const parentId = hasParent ? (body.parentId || null) : undefined;
    if (parentId && parentId === groupId) throw new Error('A group cannot be its own parent.');
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (!profileId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
      const values = {
        ...(hasName ? { name } : {}),
        ...(hasDescription ? { description } : {}),
        ...(hasParent ? { parent_id: parentId } : {}),
      };
      let { data: updated, error } = await supabase.from('groups').update(values).eq('id', groupId).eq('teacher_id', profileId).select('*').maybeSingle();
      if (error && (isMissingColumnError(error, 'description') || isMissingColumnError(error, 'parent_id'))) {
        if (hasParent && isMissingColumnError(error, 'parent_id') && !hasName && !hasDescription) {
          throw new Error('Subgroups require running the 010_group_subgroups.sql migration in Supabase.');
        }
        const fallbackValues = {
          ...(hasName ? { name } : {}),
          ...(!isMissingColumnError(error, 'description') && hasDescription ? { description } : {}),
          ...(!isMissingColumnError(error, 'parent_id') && hasParent ? { parent_id: parentId } : {}),
        };
        if (Object.keys(fallbackValues).length) {
          ({ data: updated, error } = await supabase.from('groups').update(fallbackValues).eq('id', groupId).eq('teacher_id', profileId).select('*').maybeSingle());
        }
      }
      if (error?.code === '23505') throw new Error('A group with this name already exists.');
      if (error) throw error;
      if (!updated) throw new Error('Group not found.');
      return data({ group: { id: updated.id, name: updated.name, description: updated.description ?? (description || ''), parentId: updated.parent_id ?? null, createdAt: updated.created_at } });
    }
    const group = state.groups.find((item) => item.id === groupId);
    if (!group) return Promise.reject(new Error('Group not found'));
    if (hasName) group.name = name;
    if (hasDescription) group.description = description;
    if (hasParent) group.parentId = parentId;
    write(state);
    return data({ group });
  }

  if (method === 'DELETE' && path.startsWith('/api/groups/')) {
    const groupId = path.split('/').pop();
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (!profileId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
      const { data: deleted, error } = await supabase.from('groups').delete().eq('id', groupId).eq('teacher_id', profileId).select('id').maybeSingle();
      if (error) throw error;
      if (!deleted) throw new Error('Group not found.');
      return data({ ok: true });
    }
    state.groups = state.groups.filter((item) => item.id !== groupId);
    state.rosterEntries = state.rosterEntries.map((item) => item.groupId === groupId ? { ...item, groupId: null } : item);
    write(state);
    return data({ ok: true });
  }

  if (method === 'POST' && path === '/api/groups/bulk') {
    const items = (body.items || []).map((item) => ({
      name: String(item.name || '').trim().slice(0, 80),
      description: String(item.description || '').trim().slice(0, 300),
      parentId: item.parentId || null,
    })).filter((g) => g.name);
    if (!items.length) return data({ groups: [] });
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (!profileId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
      const rows = items.map((g) => ({
        teacher_id: profileId,
        name: g.name,
        description: g.description,
        ...(g.parentId ? { parent_id: g.parentId } : {}),
      }));
      const { data: created, error } = await supabase.from('groups').insert(rows).select('*');
      if (error) throw error;
      return data({ groups: (created || []).map((row) => ({ id: row.id, name: row.name, description: row.description ?? '', parentId: row.parent_id ?? null, createdAt: row.created_at })) });
    }
    const groups = items.map((g) => ({ id: uid('group'), name: g.name, description: g.description, parentId: g.parentId, createdAt: iso() }));
    state.groups.push(...groups); write(state); return data({ groups });
  }

  if (method === 'POST' && path === '/api/groups') {
    const name = String(body.name || '').trim().slice(0, 80);
    if (!name) throw new Error('Group name is required.');
    const description = String(body.description || '').trim().slice(0, 300);
    const parentId = body.parentId || null;
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (!profileId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
      const insertRow = { teacher_id: profileId, name, description, ...(parentId ? { parent_id: parentId } : {}) };
      let { data: created, error } = await supabase.from('groups').insert(insertRow).select('*').single();
      if (error && (isMissingColumnError(error, 'description') || isMissingColumnError(error, 'parent_id'))) {
        if (parentId && isMissingColumnError(error, 'parent_id')) {
          throw new Error('Subgroups require running the 010_group_subgroups.sql migration in Supabase.');
        }
        const fallbackRow = {
          teacher_id: profileId,
          name,
          ...(!isMissingColumnError(error, 'description') ? { description } : {}),
          ...(parentId && !isMissingColumnError(error, 'parent_id') ? { parent_id: parentId } : {}),
        };
        ({ data: created, error } = await supabase.from('groups').insert(fallbackRow).select('*').single());
      }
      if (error?.code === '23505') throw new Error('A group with this name already exists.');
      if (error) throw error;
      return data({ group: { id: created.id, name: created.name, description: created.description ?? description, parentId: created.parent_id ?? null, createdAt: created.created_at } });
    }
    const group = { id: uid('group'), name, description, parentId, createdAt: iso() }; state.groups.push(group); write(state); return data({ group });
  }

  if (method === 'POST' && path === '/api/roster') {
    const studentEmail = String(body.email || body.studentEmail || '').trim().toLowerCase();
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (!profileId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
      {
        if (body.groupId) {
          const { data: group, error: groupError } = await supabase.from('groups').select('id').eq('id', body.groupId).eq('teacher_id', profileId).maybeSingle();
          if (groupError) throw groupError;
          if (!group) throw new Error('Choose a group that belongs to your roster.');
        }
        const { data: created, error } = await supabase.from('roster_entries').upsert({ teacher_id: profileId, student_email: studentEmail, display_name: body.displayName || '', group_id: body.groupId || null, status: 'pending' }, { onConflict: 'teacher_id,student_email' }).select('*').single();
        if (error) throw error;
        const teacherProf = await getCurrentProfile().catch(() => null);
        const groupName = body.groupId ? (await supabase.from('groups').select('name').eq('id', body.groupId).maybeSingle()).data?.name || '' : '';
        sendStudentInvitationEmail({
          to: created.student_email,
          studentName: created.display_name || '',
          groupName,
          profile: teacherProf,
        }).catch(() => {});
        return data({ entry: { id: created.id, studentEmail: created.student_email, email: created.student_email, displayName: created.display_name || '', groupId: created.group_id, status: created.status, createdAt: created.created_at, updatedAt: created.updated_at } });
      }
    }
    const entry = { id: uid('roster'), email: studentEmail, studentEmail, displayName: body.displayName || '', groupId: body.groupId || null, status: body.status || 'pending', createdAt: iso(), updatedAt: iso() };
    if (studentEmail && !state.rosterEntries.some((item) => (item.studentEmail || item.email) === studentEmail)) state.rosterEntries.push(entry);
    write(state); return data({ entry });
  }

  if (method === 'POST' && path === '/api/roster/bulk') {
    let importedCount = 0;
    let duplicateCount = 0;
    const invalid = [];
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (!profileId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
      const [existingResult, groupResult] = await Promise.all([
        supabase.from('roster_entries').select('student_email').eq('teacher_id', profileId),
        supabase.from('groups').select('id,name').eq('teacher_id', profileId),
      ]);
      if (existingResult.error) throw existingResult.error;
      if (groupResult.error) throw groupResult.error;
      const existingEmails = new Set((existingResult.data || []).map((entry) => String(entry.student_email).toLowerCase()));
      const groupsByName = new Map((groupResult.data || []).map((group) => [group.name.trim().toLowerCase(), group.id]));
      const allowedGroupIds = new Set((groupResult.data || []).map((group) => group.id));
      const requestedGroups = [...new Set((body.entries || []).map((entry) => String(entry.groupName || '').trim()).filter(Boolean))];
      for (const name of requestedGroups) {
        if (groupsByName.has(name.toLowerCase())) continue;
        const { data: created, error } = await supabase.from('groups').insert({ teacher_id: profileId, name }).select('id,name').single();
        if (error) throw error;
        groupsByName.set(name.toLowerCase(), created.id);
        allowedGroupIds.add(created.id);
      }
      const toInsert = [];
      for (const item of body.entries || []) {
        const studentEmail = String(item.email || item.studentEmail || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(studentEmail)) { if (studentEmail) invalid.push(studentEmail); continue; }
        if (existingEmails.has(studentEmail)) { duplicateCount += 1; continue; }
        const groupId = item.groupId || body.groupId || groupsByName.get(String(item.groupName || '').trim().toLowerCase()) || null;
        if (groupId && !allowedGroupIds.has(groupId)) { invalid.push(`${studentEmail} (invalid group)`); continue; }
        toInsert.push({ teacher_id: profileId, student_email: studentEmail, display_name: String(item.displayName || item.name || '').trim().slice(0, 120), group_id: groupId, status: 'pending' });
        existingEmails.add(studentEmail);
      }
      for (let offset = 0; offset < toInsert.length; offset += 250) {
        const { error } = await supabase.from('roster_entries').insert(toInsert.slice(offset, offset + 250));
        if (error) throw error;
        importedCount += Math.min(250, toInsert.length - offset);
      }
      if (toInsert.length) {
        const teacherProf = await getCurrentProfile().catch(() => null);
        Promise.all(
          toInsert.slice(0, 50).map((item) =>
            sendStudentInvitationEmail({
              to: item.student_email,
              studentName: item.display_name || '',
              profile: teacherProf,
            }).catch(() => {}),
          ),
        ).catch(() => {});
      }
      return { importedCount, duplicateCount, invalidCount: invalid.length, invalid };
    }
    for (const item of body.entries || []) {
      const studentEmail = String(item.email || item.studentEmail || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(studentEmail)) {
        if (studentEmail) invalid.push(studentEmail);
        continue;
      }
      if (state.rosterEntries.some((existing) => (existing.studentEmail || existing.email) === studentEmail)) {
        duplicateCount += 1;
        continue;
      }
      const namedGroup = state.groups.find((group) => group.name.toLowerCase() === String(item.groupName || '').trim().toLowerCase());
      const entry = { id: uid('roster'), email: studentEmail, studentEmail, displayName: item.displayName || '', groupId: item.groupId || body.groupId || namedGroup?.id || null, status: item.status || 'pending', createdAt: iso(), updatedAt: iso() };
      state.rosterEntries.push(entry);
      importedCount += 1;
    }
    write(state);
    return data({ entries: state.rosterEntries, importedCount, duplicateCount, invalidCount: invalid.length, invalid });
  }

  const resendInviteMatch = path.match(/^\/api\/roster\/([^/]+)\/resend-invitation$/);
  if (resendInviteMatch && method === 'POST') {
    if (!isSupabaseConfigured || !supabase) throw new Error('Invitation email is unavailable in this environment.');
    const profile = await getCurrentProfile();
    if (!profile || profile.role !== 'teacher') throw new Error('Sign in as a teacher to resend this invitation.');
    const { data: entry, error: entryError } = await supabase.from('roster_entries').select('student_email,display_name,group_id,status').eq('id', resendInviteMatch[1]).eq('teacher_id', profile.id).maybeSingle();
    if (entryError) throw entryError;
    if (!entry) throw new Error('Roster entry not found. Refresh the student list and try again.');
    if (entry.status === 'active') throw new Error('This student has already verified their account.');
    const groupName = entry.group_id ? (await supabase.from('groups').select('name').eq('id', entry.group_id).maybeSingle()).data?.name || '' : '';
    const mailRes = await sendStudentInvitationEmail({
      to: entry.student_email,
      studentName: entry.display_name || '',
      groupName,
      profile,
    });
    if (!mailRes.sent) throw new Error(mailRes.error || 'Could not send invitation email.');
    return { ok: true, email: entry.student_email };
  }

  match = path.match(/^\/api\/roster\/([^/]+)$/);
  if (match && method === 'PATCH') {
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (!profileId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
      const updates = {};
      if (Object.prototype.hasOwnProperty.call(body, 'displayName')) updates.display_name = String(body.displayName || '').trim().slice(0, 120);
      if (Object.prototype.hasOwnProperty.call(body, 'groupId')) {
        const groupId = body.groupId || null;
        if (groupId) {
          const { data: group, error: groupError } = await supabase.from('groups').select('id').eq('id', groupId).eq('teacher_id', profileId).maybeSingle();
          if (groupError) throw groupError;
          if (!group) throw new Error('Choose a group that belongs to your roster.');
        }
        updates.group_id = groupId;
      }
      if (!Object.keys(updates).length) throw new Error('No roster changes were provided.');
      updates.updated_at = iso();
      const { data: updated, error } = await supabase.from('roster_entries').update(updates).eq('id', match[1]).eq('teacher_id', profileId).select('*').maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error('Roster entry not found. Refresh the roster and try again.');
      return data({ entry: { id: updated.id, email: updated.student_email, studentEmail: updated.student_email, displayName: updated.display_name || '', groupId: updated.group_id, status: updated.status, createdAt: updated.created_at, updatedAt: updated.updated_at } });
    }
    const entry = state.rosterEntries.find((item) => item.id === match[1]);
    if (!entry) return Promise.reject(new Error('Roster entry not found.'));
    Object.assign(entry, body, { updatedAt: iso() }); write(state); return data({ entry });
  }
  if (match && method === 'DELETE') {
    if (isSupabaseConfigured && supabase) {
      const profileId = await getTeacherProfileId();
      if (!profileId) throw new Error('Your Roster profile is still loading. Sign in again and retry.');
      const { data: removed, error } = await supabase.from('roster_entries').delete().eq('id', match[1]).eq('teacher_id', profileId).select('id').maybeSingle();
      if (error) throw error;
      if (!removed) throw new Error('Roster entry not found. Refresh the roster and try again.');
      return data({ ok: true });
    }
    state.rosterEntries = state.rosterEntries.filter((item) => item.id !== match[1]); write(state); return data({ ok: true });
  }

  if (method === 'POST' && path === '/api/assignments' && isSupabaseConfigured && supabase) {
    const profile = await getCurrentProfile();
    if (profile.role !== 'teacher') throw new Error('Only an instructor can publish an assignment.');
    const { data: quiz, error: quizError } = await supabase.from('quizzes').select('*').eq('id', body.quizId).eq('owner_id', profile.id).is('deleted_at', null).maybeSingle();
    if (quizError) throw quizError;
    if (!quiz) throw new Error('Quiz not found in your library. Refresh and try again.');
    const questions = Array.isArray(quiz.draft_questions) ? quiz.draft_questions : [];
    if (!questions.length) throw new Error('Add at least one question before assigning this quiz.');
    let emails = [...new Set((body.targetEmails || []).map((email) => String(email).trim().toLowerCase()).filter(Boolean))];
    const groupIds = [...new Set((body.targetGroupIds || []).map(String))];
    if (body.targetType === 'students' && !emails.length) throw new Error('Select at least one student.');
    if (body.targetType === 'groups' && !groupIds.length) throw new Error('Select at least one group.');
    if (!['students', 'groups', 'all_roster'].includes(body.targetType)) throw new Error('Choose a valid assignment audience.');
    if (body.targetType !== 'students' && emails.length) throw new Error('Assignment recipients are invalid.');
    if (body.targetType !== 'groups' && groupIds.length) throw new Error('Assignment groups are invalid.');
    let subjectFolderId = null;
    if (body.subjectFolderId) {
      const { data: subjectFolder, error: folderError } = await supabase
        .from('folders')
        .select('id,is_subject')
        .eq('id', body.subjectFolderId)
        .eq('owner_id', profile.id)
        .is('deleted_at', null)
        .maybeSingle();
      if (folderError) throw folderError;
      if (!subjectFolder || !subjectFolder.is_subject) throw new Error('Choose one of your subject folders.');
      const { data: enrolledRows, error: enrolledError } = await supabase
        .from('subject_enrollments')
        .select('student_email')
        .eq('teacher_id', profile.id)
        .eq('folder_id', subjectFolder.id);
      if (enrolledError) throw enrolledError;
      emails = [...new Set((enrolledRows || []).map((row) => String(row.student_email || '').trim().toLowerCase()).filter(Boolean))];
      if (!emails.length) throw new Error('Enroll students in this subject before assigning its quiz.');
      subjectFolderId = subjectFolder.id;
    }
    const { data: versions, error: versionListError } = await supabase.from('quiz_versions').select('version_number').eq('quiz_id', quiz.id).order('version_number', { ascending: false }).limit(1);
    if (versionListError) throw versionListError;
    const { data: version, error: versionError } = await supabase.from('quiz_versions').insert({ quiz_id: quiz.id, owner_id: profile.id, version_number: Number(versions?.[0]?.version_number || 0) + 1, title: quiz.title, subject: quiz.subject || 'General', description: quiz.description || '', settings: quiz.settings || {}, question_count: questions.length }).select('*').single();
    if (versionError) throw versionError;
    const questionRows = questions.map((question, index) => ({
      quiz_version_id: version.id, position: index, type: ['mcq', 'tf', 'short_answer', 'challenge'].includes(question.type) ? question.type : 'mcq',
      prompt: String(question.prompt || question.text || `Question ${index + 1}`).slice(0, 10000),
      options: Array.isArray(question.options) ? question.options : [],
      correct_answer: question.correctAnswer ?? null, accepted_answers: question.acceptedAnswers || [],
      match_options: question.matchOptions || {}, points: Math.max(0, Number(question.points || 1)),
      time_limit_sec: Math.max(0, Number(question.timeLimitSec || question.time_limit_sec || 0)),
      explanation: String(question.explanation || ''), image_url: String(question.imageUrl || question.image_url || ''),
    }));
    const { error: questionsError } = await supabase.from('questions').insert(questionRows);
    if (questionsError) {
      await supabase.from('quiz_versions').delete().eq('id', version.id);
      throw questionsError;
    }
    const { data: assignment, error: assignmentError } = await supabase.from('assignments').insert({
      teacher_id: profile.id, quiz_version_id: version.id, title: String(body.title || quiz.title).trim().slice(0, 160), target_type: body.targetType,
      target_emails: emails, target_group_ids: groupIds, due_at: body.dueAt || null,
      subject_folder_id: subjectFolderId,
      settings: body.settings || {},
    }).select('*').single();
    if (assignmentError) {
      await supabase.from('quiz_versions').delete().eq('id', version.id);
      throw assignmentError;
    }
    let notification = { sent: 0, failed: 0 };
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const response = await fetch('/api/roster-notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'assignment', assignmentId: assignment.id, accessToken: sessionData?.session?.access_token, anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY }) });
      if (response.ok) notification = await response.json();
      else notification.failed = 1;
    } catch { notification.failed = 1; }
    const mapped = mapAssignment(assignment, version);
    return { assignment: mapped, snapshot: mapped.snapshot, notification };
  }
  if (method === 'POST' && path === '/api/assignments') {
    const assignment = { id: uid('assignment'), ...body, status: 'published', createdAt: iso(), updatedAt: iso() }; state.assignments.push(assignment); write(state); return data({ assignment });
  }

  if (method === 'POST' && path === '/api/rooms') {
    const code = body.code || String(Math.floor(100000 + Math.random() * 900000));
    const room = { id: uid('room'), code, status: 'active', currentIndex: 0, participants: [], answers: {}, quizId: body.quizId || null, quiz: body.quiz || null, createdAt: iso(), updatedAt: iso(), ...body }; state.rooms.push(room); write(state); return data({ room });
  }

  match = path.match(/^\/api\/rooms\/([^/]+)\/state$/);
  if (match && method === 'GET') {
    const room = state.rooms.find((item) => item.code === decodeURIComponent(match[1]));
    if (!room) return Promise.reject(new Error('Live room not found.'));
    return data({ room });
  }

  match = path.match(/^\/api\/rooms\/([^/]+)\/(navigate|reveal|end|join|answer)$/);
  if (match && method === 'POST') {
    const room = state.rooms.find((item) => item.code === decodeURIComponent(match[1]));
    if (!room) return Promise.reject(new Error('Live room not found.'));
    if (match[2] === 'navigate') room.currentIndex = body.index ?? room.currentIndex;
    if (match[2] === 'reveal') room.revealAnswer = Boolean(body.reveal);
    if (match[2] === 'end') room.status = 'ended';
    if (match[2] === 'join') {
      room.participants = room.participants || [];
      const participantName = String(body.studentName || 'Student').trim().slice(0, 80);
      if (participantName && !room.participants.some((participant) => participant.name?.toLowerCase() === participantName.toLowerCase())) {
        room.participants.push({ id: uid('participant'), name: participantName, joinedAt: iso(), active: true });
      }
    }
    if (match[2] === 'answer') room.answers = room.answers || {};
    room.updatedAt = iso(); write(state); return data({ room });
  }

  const attemptReviewMatch = path.match(/^\/api\/attempts\/([^/]+)\/review$/);
  if (isSupabaseConfigured && supabase && attemptReviewMatch && method === 'GET') {
    const profile = await getCurrentProfile();
    if (profile.role !== 'student') throw new Error('Student sign-in is required to review an attempt.');
    const { data: attempt, error } = await supabase.from('attempts').select('*').eq('id', attemptReviewMatch[1]).eq('student_id', profile.id).maybeSingle();
    if (error) throw error;
    if (!attempt || !['submitted', 'late'].includes(attempt.status)) throw new Error('Submitted attempt not found.');
    const [{ data: assignment, error: assignmentError }, { data: rawQuestions, error: questionError }, { data: answers, error: answerError }] = await Promise.all([
      supabase.from('assignments').select('id,title,settings').eq('id', attempt.assignment_id).maybeSingle(),
      supabase.rpc('get_student_questions', { p_quiz_version_id: attempt.quiz_version_id, p_reveal: true }),
      supabase.from('answers').select('question_id,response,is_correct,awarded_points').eq('attempt_id', attempt.id),
    ]);
    if (assignmentError) throw assignmentError;
    if (questionError) throw questionError;
    if (answerError) throw answerError;
    const answerMap = new Map((answers || []).map((answer) => [answer.question_id, answer]));
    const showAnswers = Boolean(assignment?.settings?.showAnswersAfterSubmit);
    const items = (rawQuestions || []).map((q) => {
      const saved = answerMap.get(q.id) || {};
      return { question: { id: q.id, position: q.position, type: q.type, prompt: q.prompt, options: q.options || [], points: q.points, correctAnswer: showAnswers ? q.correct_answer : null, explanation: showAnswers ? q.explanation : '' }, response: saved.response, isCorrect: showAnswers ? Boolean(saved.is_correct) : null, awardedPoints: showAnswers ? Number(saved.awarded_points || 0) : 0 };
    });
    return { attempt: { id: attempt.id, title: assignment?.title || 'Assessment', subject: 'Assessment', status: attempt.status, score: Number(attempt.score || 0), maxScore: Number(attempt.max_score || 0), percent: Number(attempt.percent || 0), submittedAt: attempt.submitted_at }, items, showAnswers };
  }

  if (isSupabaseConfigured && supabase && method === 'POST' && path === '/api/attempts/start') {
    const profile = await getCurrentProfile();
    if (profile.role !== 'student') throw new Error('Student sign-in is required to start an assignment.');
    const { data: assignment, error: assignmentError } = await supabase.from('assignments').select('*,quiz_versions(id,quiz_id,title,subject,question_count)').eq('id', body.assignmentId).maybeSingle();
    if (assignmentError) throw assignmentError;
    if (!assignment) throw new Error('This assignment is not available to your account.');
    const settings = assignment.settings || {};
    const { data: attempt, error: startError } = await supabase.rpc('roster_start_assignment_attempt', { p_assignment_id: assignment.id });
    if (startError) throw startError;
    if (!attempt?.id) throw new Error('Could not create or resume this assignment attempt.');
    const [questionResult, answerResult] = await Promise.all([
      supabase.rpc('get_student_questions', { p_quiz_version_id: assignment.quiz_version_id, p_reveal: false }),
      supabase.from('answers').select('question_id,response').eq('attempt_id', attempt.id),
    ]);
    if (questionResult.error) throw questionResult.error;
    if (answerResult.error) throw answerResult.error;
    const questions = (questionResult.data || []).map((q) => ({ id: q.id, position: q.position, type: q.type, prompt: q.prompt, options: q.options || [], points: q.points, timeLimitSec: q.time_limit_sec, imageUrl: q.image_url, correctAnswer: null }));
    const savedAnswers = (answerResult.data || []).map((answer) => ({ questionId: answer.question_id, response: answer.response }));
    return { attempt: { id: attempt.id, title: assignment.title, subject: assignment.quiz_versions?.subject || 'General', status: attempt.status, startedAt: attempt.started_at, timeLimitMin: Number(settings.timeLimitMin || 0), answers: savedAnswers }, questions };
  }

  const supabaseAnswerMatch = path.match(/^\/api\/attempts\/([^/]+)\/answer$/);
  if (isSupabaseConfigured && supabase && supabaseAnswerMatch && method === 'PUT') {
    const { error } = await supabase.rpc('roster_save_assignment_answer', { p_attempt_id: supabaseAnswerMatch[1], p_question_id: body.questionId, p_response: body.response });
    if (error) throw error;
    return { ok: true };
  }

  const supabaseSubmitMatch = path.match(/^\/api\/attempts\/([^/]+)\/submit$/);
  if (isSupabaseConfigured && supabase && supabaseSubmitMatch && method === 'POST') {
    const profile = await getCurrentProfile();
    if (profile.role !== 'student') throw new Error('Student sign-in is required to submit this attempt.');
    const { data, error } = await supabase.rpc('roster_submit_assignment_attempt', { p_attempt_id: supabaseSubmitMatch[1], p_answers: body.answers || {} });
    if (error) throw error;
    return { attempt: { id: supabaseSubmitMatch[1], ...data?.[0] } };
  }

  if (method === 'POST' && path === '/api/attempts/start') {
    const attempt = { id: uid('attempt'), assignmentId: body.assignmentId, status: 'in_progress', answers: {}, startedAt: iso(), updatedAt: iso() }; state.attempts.push(attempt); write(state); return data({ attempt });
  }

  match = path.match(/^\/api\/attempts\/([^/]+)\/submit$/);
  if (match && method === 'POST') {
    const attempt = state.attempts.find((item) => item.id === match[1]);
    if (!attempt) return Promise.reject(new Error('Attempt not found.'));
    Object.assign(attempt, body, { status: 'submitted', submittedAt: iso(), updatedAt: iso() }); write(state); return data({ attempt });
  }

  match = path.match(/^\/api\/attempts\/([^/]+)\/answer$/);
  if (match && method === 'PUT') {
    const attempt = state.attempts.find((item) => item.id === match[1]);
    if (!attempt) return Promise.reject(new Error('Attempt not found.'));
    attempt.answers = { ...(attempt.answers || {}), ...(body.answers || {}) }; attempt.updatedAt = iso(); write(state); return data({ attempt });
  }

  if (method === 'GET' && path === '/api/reports/overview') return data({ assignments: state.assignments.length, submissions: state.attempts.length, average: 0, quizzes: state.quizzes.length });
  if (method === 'GET' && path.startsWith('/api/reports/detail')) return data({ report: { attempts: state.attempts, assignments: state.assignments } });

  return Promise.reject(new Error(`Feature unavailable before Supabase migration: ${method} ${path}`));
}
