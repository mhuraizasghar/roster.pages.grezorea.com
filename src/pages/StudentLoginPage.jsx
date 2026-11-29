import React, { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { beginGoogleSignIn } from '../lib/googleAuth';
import GoogleAuthButton from '../components/auth/GoogleAuthButton';

export default function StudentLoginPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const isInviteFlow = searchParams.get('invite') === '1';
  const [email, setEmail] = useState(() => searchParams.get('email') || '');
  const [otpCode, setOtpCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [challengeToken, setChallengeToken] = useState('');
  const [busy, setBusy] = useState(false);

  const emailInputRef = useRef(null);
  const [errorInfo, setErrorInfo] = useState(() => {
    const googleError = searchParams.get('google_error');
    return googleError ? { message: googleError } : null;
  });
  const nextPath = searchParams.get('next');
  const safeNext = nextPath && nextPath.startsWith('/') ? nextPath : '/student';

  const { user, loginWithToken } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const handleApiError = (err) => {
    if (err instanceof ApiError && err.errorCode === 'WRONG_PORTAL') {
      setErrorInfo({
        message: err.message,
        redirectPath: err.redirectPath || '/teacher/login',
        redirectLabel: 'Go to Teacher Portal',
      });
    } else {
      setErrorInfo({ message: err.message || 'Could not sign in.' });
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorInfo(null);
    setBusy(true);
    try {
      await beginGoogleSignIn({ portalRole: 'student', next: safeNext });
    } catch (err) {
      setErrorInfo({ message: err.message || 'Could not complete Google sign-in.' });
      setBusy(false);
    }
  };

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    setErrorInfo(null);
    setBusy(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await api.post('/api/auth/student/request-otp', { email: cleanEmail });
      if (res?.challengeToken) setChallengeToken(res.challengeToken);
      setOtpSent(true);
      showToast('One-time verification code sent to your email.', 'info');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setErrorInfo(null);
    setBusy(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await api.post('/api/auth/student/verify-otp', {
        email: cleanEmail,
        code: otpCode.trim(),
        displayName: displayName.trim(),
        challengeToken,
      });
      loginWithToken(res.token, res.user);
      showToast(`Signed in as ${res.user.displayName || cleanEmail}`);
      navigate(safeNext);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };


  return (
    <div className="max-w-md mx-auto px-4 py-12 sm:py-16 space-y-4">
      <div className="eval-card p-6 sm:p-8 space-y-6">
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: 'var(--eval-accent)' }}>
            Student Portal
          </div>
          <h1 className="text-2xl font-semibold">{isInviteFlow ? 'Accept Workspace Invitation' : 'Student Sign In'}</h1>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
            {isInviteFlow
              ? 'Sign in with your Google account or verified email code below to accept your invitation and verify your student account.'
              : 'Sign in with your Google account or verified email. Instructor assignments and grades appear here when they are shared with your account.'}
          </p>
        </div>

        {isInviteFlow && !errorInfo && (
          <div
            className="p-3 rounded-lg border text-xs flex items-start gap-2"
            style={{
              backgroundColor: 'var(--eval-surface-muted)',
              borderColor: 'var(--eval-border-strong)',
              color: 'var(--eval-ink)',
            }}
          >
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--eval-accent)' }} strokeWidth={1.75} />
            <span>Completing sign-in will automatically accept your roster invitation and mark your account as Verified.</span>
          </div>
        )}


        {errorInfo && (
          <div
            role="alert"
            className="p-3.5 rounded-lg border text-xs space-y-2"
            style={{
              backgroundColor: 'var(--status-fail-soft)',
              borderColor: 'var(--status-fail)',
              color: 'var(--eval-ink)',
            }}
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
              <span>{errorInfo.message}</span>
            </div>
            {errorInfo.redirectPath && (
              <Link
                to={errorInfo.redirectPath}
                className="inline-flex items-center gap-1 font-semibold underline"
                style={{ color: 'var(--eval-accent)' }}
              >
                {errorInfo.redirectLabel} <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        )}

        {/* Primary Google Sign-In */}
        {!otpSent && (
          <div className="space-y-3">
            <GoogleAuthButton onClick={handleGoogleSignIn} disabled={busy} loading={busy} />

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t" style={{ borderColor: 'var(--eval-border)' }} />
              <span className="px-3 text-[11px] uppercase tracking-wider" style={{ color: 'var(--eval-muted)' }}>
                or one-time code
              </span>
              <div className="flex-grow border-t" style={{ borderColor: 'var(--eval-border)' }} />
            </div>
          </div>
        )}

        {!otpSent ? (
          <form onSubmit={handleRequestOtp} className="space-y-3.5">
            <div>
              <label htmlFor="stuEmail" className="block text-xs font-medium mb-1">
                Email Address
              </label>
              <input
                ref={emailInputRef}
                id="stuEmail"
                type="email"
                className="eval-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="student@university.edu"
                required
              />
            </div>
            <button type="submit" disabled={busy} className="eval-btn-primary w-full">
              <Mail className="w-4 h-4" strokeWidth={1.75} />
              Send One-Time Code
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3.5">
            <div
              className="p-3 rounded-lg border text-xs space-y-1"
              style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} style={{ color: 'var(--eval-accent)' }} />
                Verification code dispatched
              </div>
              <div className="text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                Enter the 6-digit code sent to <strong style={{ color: 'var(--eval-ink)' }}>{email}</strong>.
              </div>
            </div>

            <div>
              <label htmlFor="otpInput" className="block text-xs font-medium mb-1">
                6-Digit Verification Code
              </label>
              <input
                id="otpInput"
                className="eval-input font-mono tracking-widest text-center text-base"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                maxLength={6}
                required
              />
            </div>

            <div>
              <label htmlFor="stuDisplayName" className="block text-xs font-medium mb-1">
                Display Name <span style={{ color: 'var(--eval-muted)' }}>(optional on first login)</span>
              </label>
              <input
                id="stuDisplayName"
                className="eval-input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your full name"
              />
            </div>

            <button type="submit" disabled={busy} className="eval-btn-primary w-full">
              <KeyRound className="w-4 h-4" strokeWidth={1.75} />
              Verify &amp; Continue
            </button>
            <button
              type="button"
              onClick={() => { setOtpSent(false); setOtpCode(''); setChallengeToken(''); setErrorInfo(null); }}
              className="eval-btn-ghost w-full text-xs"
            >
              Use a different email
            </button>
          </form>
        )}


        <div className="pt-3 border-t text-center text-xs" style={{ borderColor: 'var(--eval-border)', color: 'var(--eval-muted)' }}>
          Are you an instructor?{' '}
          <Link to="/teacher/login" className="font-semibold underline" style={{ color: 'var(--eval-accent)' }}>
            Enter Teacher Portal
          </Link>
        </div>
      </div>
    </div>
  );
}
