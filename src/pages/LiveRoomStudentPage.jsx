import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  LogOut,
  Send,
  Trophy,
  Users,
  Wifi,
  XCircle,
} from 'lucide-react';
import { api, connectRoomSocket } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { beginGoogleSignIn } from '../lib/googleAuth';
import GoogleAuthButton from '../components/auth/GoogleAuthButton';

function questionKind(question) {
  const type = String(question?.type || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['tf', 'true_false', 'truefalse'].includes(type)) return 'tf';
  if (['short_answer', 'shortanswer', 'text', 'free_response'].includes(type)) return 'short_answer';
  if (['mcq', 'challenge', 'choice', 'single_choice', 'multiple_choice', 'multi_select', 'multiple_select'].includes(type)) return 'choice';
  return Array.isArray(question?.options) && question.options.length ? 'choice' : 'short_answer';
}

export default function LiveRoomStudentPage() {
  const { code } = useParams();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [room, setRoom] = useState(null);
  const [loading, setLoading] = useState(true);
  const [joinError, setJoinError] = useState('');
  const [wsStatus, setWsStatus] = useState('connecting');
  const [studentIdx, setStudentIdx] = useState(0);
  const [draftResponse, setDraftResponse] = useState('');
  const [draftMulti, setDraftMulti] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedbackMap, setFeedbackMap] = useState({});
  const [secondsLeft, setSecondsLeft] = useState(null);
  const [joinRequested, setJoinRequested] = useState(() => searchParams.get('join') === '1');
  const [authLoading, setAuthLoading] = useState(false);
  const leavingRoomRef = useRef(false);
  const [studentName, setStudentName] = useState(() => {
    try {
      return localStorage.getItem('roster.live.studentName') || '';
    } catch {
      return '';
    }
  });

  const handleGoogleSignIn = async () => {
    setJoinError('');
    setAuthLoading(true);
    try {
      await beginGoogleSignIn({
        portalRole: 'student',
        next: `/room/${encodeURIComponent(code)}?join=1`,
        studentName,
      });
    } catch (error) {
      setJoinError(error.message || 'Could not start Google sign-in.');
      setAuthLoading(false);
    }
  };

  const syncState = useCallback(async () => {
    try {
      const res = await api.get(`/api/rooms/${encodeURIComponent(code)}/state`);
      setRoom(res.room);
    } catch {
      // Handled by joinError on initial load
    }
  }, [code]);

  useEffect(() => {
    let cleanupSocket = () => {};

    async function init() {
      setLoading(true);
      setJoinError('');
      if (!joinRequested) {
        setLoading(false);
        return;
      }
      const joinName = (studentName || user?.displayName || '').trim();
      if (!joinName) {
        setJoinError('Enter your name to join this room.');
        setLoading(false);
        return;
      }
      try {
        localStorage.setItem('roster.live.studentName', joinName);
        const savedParticipantId = localStorage.getItem(`roster.room.participant.${code}`);
        if (savedParticipantId || user?.role === 'student') {
          const previous = await api.get(`/api/rooms/${encodeURIComponent(code)}/state`).catch(() => null);
          if (previous?.room?.status === 'ended' || previous?.room?.removedFromRoom) {
            setRoom(previous.room);
            return;
          }
        }
        const res = await api.post(`/api/rooms/${encodeURIComponent(code)}/join`, { studentName: joinName });
        setRoom(res.room);
        cleanupSocket = connectRoomSocket(code, {
          onUpdate: (nextRoom) => setRoom(nextRoom),
          onEnded: (nextRoom) => {
            setRoom(nextRoom);
            showToast('The teacher ended this live session.', 'info');
          },
          onUnavailable: () => {
            setJoinError('The instructor deleted this live classroom.');
            setRoom(null);
            setJoinRequested(false);
          },
          onStatusChange: (st) => setWsStatus(st),
        });
      } catch (err) {
        setJoinError(err.message || 'Could not join this live room.');
      } finally {
        setLoading(false);
      }
    }

    init();
    return () => {
      cleanupSocket();
    };
  }, [code, showToast, syncState, studentName, user?.displayName, user?.role, joinRequested]);

  useEffect(() => {
    if (!joinRequested || !room || wsStatus === 'connected') return undefined;
    const pollTimer = setInterval(syncState, 25000);
    return () => clearInterval(pollTimer);
  }, [joinRequested, room?.code, wsStatus, syncState]);

  useEffect(() => {
    if (!joinRequested || !room?.code) return undefined;
    leavingRoomRef.current = false;
    return () => {
      if (leavingRoomRef.current) return;
      leavingRoomRef.current = true;
      // Browser Back unmounts the room route. Preserve saved answers while
      // marking this participation as departed for the teacher's live list.
      api.post(`/api/rooms/${encodeURIComponent(code)}/leave`, {}).catch(() => {});
    };
  }, [code, joinRequested, room?.code]);
  const activeIdx = room?.mode === 'student_paced' ? studentIdx : (room?.currentQuestionIdx || 0);
  const currentQ = room?.questions?.[activeIdx] || null;

  // Reset local draft when active question changes
  useEffect(() => {
    setDraftResponse('');
    setDraftMulti([]);
  }, [currentQ?.id]);

  // Challenge mode countdown timer
  useEffect(() => {
    if (!room || room.mode !== 'challenge' || room.status !== 'active' || !currentQ || !room.questionStartedAt) {
      setSecondsLeft(null);
      return;
    }
    const limit = Math.max(5, Number(currentQ.timeLimitSec || 20));
    const startMs = new Date(room.questionStartedAt).getTime();

    const tick = () => {
      const elapsed = Math.floor((Date.now() - startMs) / 1000);
      setSecondsLeft(Math.max(0, limit - elapsed));
    };
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [room?.mode, room?.status, room?.questionStartedAt, currentQ?.id, currentQ?.timeLimitSec]);

  const handleLeave = async () => {
    const confirmText = user?.role === 'student'
      ? 'Leave this live classroom? Your answers are saved and you can rejoin to resume while the session is active.'
      : 'Leave this live classroom? Your answers will be saved, but guest attempts cannot resume.';
    if (!leavingRoomRef.current && window.confirm(confirmText)) {
      leavingRoomRef.current = true;
      try {
        const result = await api.post(`/api/rooms/${encodeURIComponent(code)}/leave`, {});
        if (result.attendanceUpdated === false) showToast('You left the room. Your attendance may remain visible until the room ends.', 'info');
      } catch (error) {
        showToast(error.message || 'Could not update your room status.', 'error');
      }
      navigate('/student');
    }
  };

  const toggleMultiOption = (idx) => {
    setDraftMulti((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
    );
  };

  const handleSubmitAnswer = async (e) => {
    e.preventDefault();
    if (!currentQ) return;

    let responsePayload = draftResponse;
    const kind = questionKind(currentQ);
    if (kind === 'choice') {
      if (currentQ.multiSelect) {
        if (draftMulti.length === 0) {
          showToast('Select at least one option before submitting.', 'warning');
          return;
        }
        responsePayload = draftMulti;
      } else if (draftResponse === '' || draftResponse === null || draftResponse === undefined) {
        showToast('Choose an option first.', 'warning');
        return;
      } else {
        responsePayload = Number(draftResponse);
      }
    } else if (kind === 'tf') {
      if (draftResponse !== true && draftResponse !== false) {
        showToast('Select True or False first.', 'warning');
        return;
      }
      responsePayload = draftResponse;
    } else if (!String(draftResponse ?? '').trim()) {
      showToast('Type your answer before submitting.', 'warning');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post(`/api/rooms/${encodeURIComponent(code)}/answer`, {
        questionIndex: activeIdx,
        response: responsePayload,
      });
      setRoom(res.room);
      if (res.feedback) {
        setFeedbackMap((prev) => ({ ...prev, [currentQ.id]: res.feedback }));
      }
      showToast('Answer submitted!');
    } catch (err) {
      if (/removed|not registered/i.test(String(err.message || ''))) {
        setRoom((current) => current ? { ...current, removedFromRoom: true } : current);
        return;
      }
      if (/room is not active/i.test(String(err.message || ''))) {
        await syncState();
        return;
      }
      if (/room not found/i.test(String(err.message || ''))) {
        setJoinError('The instructor deleted this live classroom.');
        setRoom(null);
        setJoinRequested(false);
        return;
      }
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-14 text-center text-sm" style={{ color: 'var(--eval-muted)' }}>
        Connecting to live classroom {code}...
      </div>
    );
  }

  if (!joinRequested && !room) {
    return (
      <div className="max-w-lg mx-auto px-4 py-14">
        <div className="eval-card p-6 sm:p-8 text-center space-y-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: 'var(--eval-accent)' }}>Live Classroom</div>
            <h1 className="text-xl sm:text-2xl font-semibold mt-1">Join Room {code}</h1>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!studentName.trim()) {
                showToast('Enter your name to join.', 'warning');
                return;
              }
              setJoinError('');
              setLoading(true);
              setJoinRequested(true);
            }}
            className="space-y-3 text-left"
          >
            <label className="block text-xs font-medium">Your Name</label>
            <input
              type="text"
              value={studentName}
              onChange={(event) => setStudentName(event.target.value)}
              placeholder="Enter your name"
              className="eval-input text-sm"
              maxLength={80}
              autoFocus
              required
            />
            <button type="submit" className="eval-btn-primary w-full text-xs">Continue with Name</button>
            <GoogleAuthButton onClick={handleGoogleSignIn} loading={authLoading} disabled={authLoading} />
          </form>
        </div>
      </div>
    );
  }

  if (joinError || !room) {
    return (
      <div className="max-w-lg mx-auto px-4 py-14">
        <div className="eval-card p-6 sm:p-8 text-center space-y-4">
          <AlertCircle className="w-8 h-8 mx-auto" style={{ color: 'var(--status-fail)' }} />
          <h1 className="text-lg font-semibold">Unable to Join Room {code}</h1>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
            {joinError || 'Room could not be loaded.'}
          </p>
          <Link to="/" className="eval-btn-secondary text-xs inline-flex">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
          </Link>
        </div>
      </div>
    );
  }

  const myResponses = room.myResponses || {};
  const savedParticipantId = localStorage.getItem(`roster.room.participant.${code}`);
  const myParticipant = (room.participants || []).find((p) => p.id === savedParticipantId || (user?.email && String(p.studentEmail || '').toLowerCase() === user.email.toLowerCase()));
  const mySaved = currentQ ? myResponses[currentQ.id] : null;
  const myFeedback = currentQ ? feedbackMap[currentQ.id] : null;

  if (room.removedFromRoom) {
    return (
      <div className="max-w-lg mx-auto px-4 py-14">
        <div className="eval-card p-6 text-center space-y-3">
          <AlertCircle className="w-8 h-8 mx-auto" style={{ color: 'var(--status-fail)' }} />
          <h1 className="text-lg font-semibold">You were removed from this live classroom</h1>
          <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>You can no longer answer or rejoin this session. Contact your instructor if you think this was a mistake.</p>
          <Link to={user?.role === 'student' ? '/student' : '/'} className="eval-btn-secondary text-xs inline-flex"><ArrowLeft className="w-3.5 h-3.5" /> Leave classroom</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 sm:py-5 space-y-4">
      {/* Room Header */}
      <div className="eval-card p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold tracking-wider px-2 py-0.5 rounded bg-[var(--eval-accent-soft)]" style={{ color: 'var(--eval-accent)' }}>
              {room.code}
            </span>
            <h1 className="text-base font-semibold">{room.title}</h1>
            <span className={room.status === 'active' ? 'eval-badge eval-badge-pass' : room.status === 'ended' ? 'eval-badge eval-badge-neutral' : 'eval-badge eval-badge-warn'}>
              {room.status}
            </span>
          </div>
          <div className="text-xs flex flex-wrap items-center gap-3" style={{ color: 'var(--eval-muted)' }}>
            <span>{room.teacherName}</span>
            <span>&middot;</span>
            <span className="inline-flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> {room.participantsCount} joined
            </span>
            <span>&middot;</span>
            <span className="inline-flex items-center gap-1">
              <Wifi className="w-3 h-3" style={{ color: wsStatus === 'connected' ? 'var(--status-pass)' : 'var(--status-warn)' }} />
              {wsStatus === 'connected' ? 'Live' : 'Reconnecting'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {myParticipant && (
            <span className="eval-badge eval-badge-brand font-mono">
              {myParticipant.totalScore || 0} pts
            </span>
          )}
          <button type="button" onClick={handleLeave} className="eval-btn-secondary py-1.5 px-3 text-xs">
            <LogOut className="w-3.5 h-3.5" /> Leave
          </button>
        </div>
      </div>

      {/* Lobby View */}
      {room.status === 'lobby' && (
        <div className="eval-card p-7 text-center space-y-3">
          <div className="w-10 h-10 rounded-full mx-auto flex items-center justify-center border" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)', color: 'var(--eval-accent)' }}>
            <Clock className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <h2 className="text-lg font-semibold">You&apos;re in! Waiting for instructor to start...</h2>
          <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--eval-muted)' }}>
            Keep this tab open. Questions will appear automatically as soon as <strong>{room.teacherName}</strong> launches the session.
          </p>
        </div>
      )}

      {/* Active Question View */}
      {room.status === 'active' && currentQ && (
        <div className="space-y-4">
          {/* Student-Paced Navigator */}
          {room.mode === 'student_paced' && room.questions.length > 1 && (
            <div className="eval-card p-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={studentIdx <= 0}
                onClick={() => setStudentIdx((i) => Math.max(0, i - 1))}
                className="eval-btn-secondary py-1.5 px-3 text-xs"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <div className="flex flex-wrap items-center gap-1.5">
                {room.questions.map((q, idx) => {
                  const answered = Boolean(myResponses[q.id]);
                  const active = idx === studentIdx;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setStudentIdx(idx)}
                      className="w-7 h-7 rounded-md text-xs font-mono font-semibold border transition-all"
                      style={{
                        borderColor: active ? 'var(--eval-accent)' : 'var(--eval-border)',
                        backgroundColor: active
                          ? 'var(--eval-accent)'
                          : answered
                            ? 'var(--status-pass-soft)'
                            : 'var(--eval-bg)',
                        color: active ? '#f2f4f3' : 'var(--eval-ink)',
                      }}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={studentIdx >= room.questions.length - 1}
                onClick={() => setStudentIdx((i) => Math.min(room.questions.length - 1, i + 1))}
                className="eval-btn-secondary py-1.5 px-3 text-xs"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Question Card */}
          <form onSubmit={handleSubmitAnswer} className="eval-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="eval-badge eval-badge-brand font-mono">
                Question {activeIdx + 1} of {room.questions.length}
              </span>
              <div className="flex items-center gap-2">
                {secondsLeft !== null && (
                  <span
                    className={
                      secondsLeft <= 5
                        ? 'eval-badge eval-badge-fail font-mono'
                        : 'eval-badge eval-badge-warn font-mono'
                    }
                  >
                    <Clock className="w-3 h-3" /> {secondsLeft}s
                  </span>
                )}
                <span className="text-xs font-mono" style={{ color: 'var(--eval-muted)' }}>
                  {currentQ.points} pt(s)
                </span>
              </div>
            </div>

            <h2 className="text-base sm:text-lg font-semibold leading-snug">{currentQ.prompt}</h2>

            {questionKind(currentQ) === 'choice' && currentQ.multiSelect && !mySaved && (
              <p className="text-xs font-medium" style={{ color: 'var(--eval-accent)' }}>
                Select all answers that apply.
              </p>
            )}

            {/* Answer Inputs */}
            {questionKind(currentQ) === 'tf' ? (
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { val: true, label: 'True' },
                  { val: false, label: 'False' },
                ].map((opt) => {
                  const chosen = mySaved
                    ? mySaved.response === opt.val
                    : draftResponse === opt.val;
                  return (
                    <button
                      key={String(opt.val)}
                      type="button"
                      disabled={Boolean(mySaved)}
                      onClick={() => setDraftResponse(opt.val)}
                      className="py-2.5 px-4 rounded-md border text-xs sm:text-sm font-medium transition-colors text-center"
                      style={{
                        borderColor: chosen ? 'var(--eval-accent)' : 'var(--eval-border-strong)',
                        backgroundColor: chosen ? 'var(--eval-accent-soft)' : 'var(--eval-bg)',
                        color: chosen ? 'var(--eval-accent)' : 'var(--eval-ink)',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            ) : questionKind(currentQ) === 'short_answer' ? (
              <div>
                <label htmlFor="liveShortAnswer" className="block text-xs font-medium mb-1">
                  Your Answer
                </label>
                <input
                  id="liveShortAnswer"
                  type="text"
                  disabled={Boolean(mySaved)}
                  className="eval-input text-sm"
                  value={mySaved ? String(mySaved.response ?? '') : draftResponse}
                  onChange={(e) => setDraftResponse(e.target.value)}
                  placeholder="Type your response..."
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                {(currentQ.options || []).map((opt, idx) => {
                  const chosen = mySaved
                    ? Array.isArray(mySaved.response)
                      ? mySaved.response.includes(idx)
                      : Number(mySaved.response) === idx
                    : currentQ.multiSelect
                      ? draftMulti.includes(idx)
                      : draftResponse !== '' && Number(draftResponse) === idx;

                  const revealedCorrect =
                    room.revealedCurrent &&
                    (questionKind(currentQ) === 'tf'
                      ? (idx === 0 && currentQ.correctAnswer === true) || (idx === 1 && currentQ.correctAnswer === false)
                      : Array.isArray(currentQ.correctAnswer)
                        ? currentQ.correctAnswer.includes(idx)
                        : Number(currentQ.correctAnswer) === idx);

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={Boolean(mySaved)}
                      onClick={() =>
                        currentQ.multiSelect ? toggleMultiOption(idx) : setDraftResponse(idx)
                      }
                      className="w-full text-left px-3 py-2 rounded-md border text-xs sm:text-sm transition-colors flex items-center gap-2.5"
                      style={{
                        borderColor: revealedCorrect
                          ? 'var(--status-pass)'
                          : chosen
                            ? 'var(--eval-accent)'
                            : 'var(--eval-border)',
                        backgroundColor: revealedCorrect
                          ? 'var(--status-pass-soft)'
                          : chosen
                            ? 'var(--eval-accent-soft)'
                            : 'var(--eval-bg)',
                      }}
                    >
                      <span
                        className="w-5 h-5 rounded flex items-center justify-center text-[10px] font-mono font-semibold shrink-0 border"
                        style={{
                          borderColor: revealedCorrect
                            ? 'var(--status-pass)'
                            : chosen
                              ? 'var(--eval-accent)'
                              : 'var(--eval-border-strong)',
                          backgroundColor: chosen ? 'var(--eval-accent)' : 'transparent',
                          color: chosen ? '#ffffff' : 'var(--eval-muted)',
                        }}
                      >
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <span className="flex-1 leading-snug">{opt}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Submit or Locked Banner */}
            {mySaved ? (
              <div className="px-3 py-2 rounded-md border space-y-1.5 text-xs" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Lock className="w-3.5 h-3.5" style={{ color: 'var(--eval-accent)' }} />
                    Answer saved
                  </span>
                  {(myFeedback || room.revealedCurrent) && mySaved.isCorrect !== null && (
                    <span className="font-semibold inline-flex items-center gap-1" style={{ color: mySaved.isCorrect ? 'var(--status-pass)' : 'var(--status-fail)' }}>
                      {mySaved.isCorrect ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      {mySaved.isCorrect ? `+${mySaved.awardedPoints} pts` : '0 pts'}
                    </span>
                  )}
                </div>
                {(myFeedback || room.revealedCurrent) && (myFeedback?.explanation || currentQ.explanation) && (
                  <p style={{ color: 'var(--eval-muted)' }}>
                    {myFeedback?.explanation || currentQ.explanation}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex justify-end pt-1">
                <button type="submit" disabled={submitting} className="eval-btn-primary h-8 px-4 text-xs">
                  <Send className="w-3.5 h-3.5" />
                  {submitting ? 'Submitting...' : 'Submit'}
                </button>
              </div>
            )}
          </form>
        </div>
      )}

      {/* Ended Session Summary */}
      {room.status === 'ended' && (() => {
        const formatAnswer = (q, val) => {
          if (val === undefined || val === null || val === '') return 'Not answered';
          if (q.type === 'tf') return val === true || val === 'true' ? 'True' : 'False';
          if (Array.isArray(q.options) && q.options.length > 0) {
            if (Array.isArray(val)) return val.map((i) => q.options[Number(i)] ?? i).join(', ');
            const idx = Number(val);
            return Number.isInteger(idx) && q.options[idx] !== undefined ? q.options[idx] : String(val);
          }
          return String(val);
        };
        const maxScore = (room.questions || []).reduce((sum, q) => sum + Number(q.points || 1), 0);
        const computedEarned = (room.questions || []).reduce((sum, q) => sum + Number(myResponses[q.id]?.awardedPoints || 0), 0);
        const finalScore = myParticipant ? Number(myParticipant.totalScore ?? 0) : computedEarned;
        const percent = maxScore ? Math.round((finalScore / maxScore) * 100) : 0;

        return (
          <div className="space-y-5">
            <div className="eval-card p-6 sm:p-8 text-center space-y-3">
              <Trophy className="w-8 h-8 mx-auto" style={{ color: 'var(--eval-accent)' }} />
              <h2 className="text-xl font-semibold">Live Session Complete</h2>
              <p className="text-sm">
                Final Score: <strong className="font-mono">{finalScore} / {maxScore} pts</strong>{' '}
                <span className="text-xs font-mono" style={{ color: 'var(--eval-muted)' }}>({percent}%)</span>
              </p>
              <div className="pt-2">
                <Link to="/student" className="eval-btn-primary text-xs inline-flex">
                  <ArrowLeft className="w-3.5 h-3.5" /> Return to Student Dashboard
                </Link>
              </div>
            </div>

            {/* Question Review */}
            <div className="eval-card p-5 space-y-4">
              <h3 className="text-sm font-semibold">Session Question Review</h3>
              <div className="space-y-3">
                {(room.questions || []).map((q, idx) => {
                  const mine = myResponses[q.id];
                  const answered = mine !== undefined && mine?.response !== undefined && mine?.response !== null && mine?.response !== '';
                  const correctDisplay = q.type === 'short_answer'
                    ? (q.acceptedAnswers?.length ? q.acceptedAnswers.join(' / ') : formatAnswer(q, q.correctAnswer))
                    : formatAnswer(q, q.correctAnswer);
                  const selectedOptions = !answered
                    ? []
                    : questionKind(q) === 'tf'
                    ? [mine?.response === true || mine?.response === 'true' ? 0 : 1]
                    : Array.isArray(mine?.response)
                    ? mine.response.map(Number)
                    : mine?.response !== undefined && mine?.response !== null && mine?.response !== ''
                      ? [Number(mine.response)]
                      : [];
                  const correctOptions = questionKind(q) === 'tf'
                    ? [q.correctAnswer === true || q.correctAnswer === 'true' ? 0 : 1]
                    : Array.isArray(q.correctAnswer)
                    ? q.correctAnswer.map(Number)
                    : q.correctAnswer !== undefined && q.correctAnswer !== null
                      ? [Number(q.correctAnswer)]
                      : [];
                  return (
                    <div key={q.id} className="p-4 rounded-lg border space-y-2 text-xs" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold">
                          Q{idx + 1}. {q.prompt}
                        </span>
                        <span
                          className={
                            !answered
                              ? 'eval-badge eval-badge-neutral shrink-0'
                              : mine?.isCorrect
                                ? 'eval-badge eval-badge-pass shrink-0'
                                : 'eval-badge eval-badge-fail shrink-0'
                          }
                        >
                          {!answered
                            ? 'Not answered'
                            : mine?.isCorrect
                              ? `+${mine?.awardedPoints ?? Number(q.points || 1)} pts`
                              : '0 pts'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                        <span>
                          Your answer: <strong style={{ color: 'var(--eval-ink)' }}>{answered ? formatAnswer(q, mine.response) : '—'}</strong>
                        </span>
                        {q.correctAnswer !== undefined && q.correctAnswer !== null && (
                          <span>
                            Correct answer: <strong style={{ color: 'var(--status-pass)' }}>{correctDisplay}</strong>
                          </span>
                        )}
                      </div>
                      {(q.options || []).length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          {q.options.map((option, optionIndex) => {
                            const selected = selectedOptions.includes(optionIndex);
                            const correct = correctOptions.includes(optionIndex);
                            return (
                              <div key={optionIndex} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5" style={{
                                borderColor: correct ? 'var(--status-pass)' : selected ? 'var(--status-fail)' : 'var(--eval-border)',
                                backgroundColor: correct ? 'var(--status-pass-soft)' : selected ? 'var(--status-fail-soft)' : 'var(--eval-bg)',
                              }}>
                                <span className="font-mono text-[10px]" style={{ color: 'var(--eval-muted)' }}>{String.fromCharCode(65 + optionIndex)}.</span>
                                <span className="flex-1">{option}</span>
                                {selected && <strong className="text-[10px]" style={{ color: mine?.isCorrect ? 'var(--status-pass)' : 'var(--status-fail)' }}>Your choice</strong>}
                                {correct && <strong className="text-[10px]" style={{ color: 'var(--status-pass)' }}>Correct</strong>}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {q.explanation && (
                        <p className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>{q.explanation}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
