import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  MailCheck,
  RotateCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useToast } from '../Toast';

function generateSixDigitOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

async function sendMailerTemplate({ to, template, data }) {
  let token = '';
  if (isSupabaseConfigured && supabase) {
    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: null }));
    token = sessionData?.session?.access_token || '';
  }
  if (!token) token = localStorage.getItem('roster.session.token') || '';
  const response = await fetch('/api/mailer/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ to, template, data }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) {
    throw new Error(payload?.error || 'Could not send notification email.');
  }
  return payload;
}

export default function SettingsPanel({
  user,
  teacherProfile,
  setTeacherProfile,
  onSaveProfile,
  savingProfile,
  renderAvatar,
  highlightTransferId = null,
  onWorkspaceTransferred = null,
}) {
  const { showToast } = useToast();
  const [section, setSection] = useState(highlightTransferId ? 'team' : 'account');
  const [profileId, setProfileId] = useState(null);
  const [deleteEmail, setDeleteEmail] = useState('');
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [collaborators, setCollaborators] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [loadingTeam, setLoadingTeam] = useState(false);
  const [schemaNotice, setSchemaNotice] = useState('');

  // Collaborator form
  const [collabEmail, setCollabEmail] = useState('');
  const [collabRole, setCollabRole] = useState('editor');
  const [addingCollab, setAddingCollab] = useState(false);

  // Transfer initiate form
  const [targetEmail, setTargetEmail] = useState('');
  const [initiating, setInitiating] = useState(false);

  // OTP inputs keyed by transfer id
  const [otpInputs, setOtpInputs] = useState({});
  const [busyTransferId, setBusyTransferId] = useState(null);

  useEffect(() => {
    if (highlightTransferId) setSection('team');
  }, [highlightTransferId]);

  const loadTeamData = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return;
    setLoadingTeam(true);
    setSchemaNotice('');
    try {
      const { data: authData } = await supabase.auth.getUser();
      if (!authData?.user) return;
      const { data: prof } = await supabase
        .from('users_profile')
        .select('id, email, display_name')
        .eq('auth_uid', authData.user.id)
        .maybeSingle();
      if (!prof) return;
      setProfileId(prof.id);

      const [collabRes, transferRes] = await Promise.all([
        supabase
          .from('workspace_collaborators')
          .select('*')
          .eq('owner_id', prof.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('workspace_transfers')
          .select('*')
          .or(`from_teacher_id.eq.${prof.id},to_email.ilike.${prof.email}`)
          .order('created_at', { ascending: false })
          .limit(20),
      ]);

      if (collabRes.error || transferRes.error) {
        const msg = collabRes.error?.message || transferRes.error?.message || '';
        if (msg.includes('workspace_collaborators') || msg.includes('workspace_transfers')) {
          setSchemaNotice('Run Supabase migration 011_workspace_transfer.sql to enable team & cross-OTP workspace transfers.');
        } else {
          showToast(msg, 'error');
        }
        return;
      }
      setCollaborators(collabRes.data || []);
      setTransfers(transferRes.data || []);
    } catch (err) {
      showToast(err.message || 'Could not load team settings.', 'error');
    } finally {
      setLoadingTeam(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (section === 'team') loadTeamData();
  }, [section, loadTeamData]);

  const handleAddCollaborator = async (e) => {
    e.preventDefault();
    const cleanEmail = collabEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      showToast('Enter a valid teacher email address.', 'error');
      return;
    }
    if (cleanEmail === String(user?.email || '').toLowerCase()) {
      showToast('You are already the workspace owner.', 'error');
      return;
    }
    if (!profileId || !supabase) {
      showToast('Sign in with Supabase to manage workspace collaborators.', 'error');
      return;
    }
    setAddingCollab(true);
    try {
      const { data: targetProf } = await supabase
        .from('users_profile')
        .select('id')
        .ilike('email', cleanEmail)
        .eq('role', 'teacher')
        .maybeSingle();

      const { error } = await supabase.from('workspace_collaborators').upsert(
        {
          owner_id: profileId,
          collaborator_email: cleanEmail,
          collaborator_id: targetProf?.id || null,
          role: collabRole,
          status: targetProf ? 'active' : 'pending',
        },
        { onConflict: 'owner_id,collaborator_email' },
      );
      if (error) throw error;

      await sendMailerTemplate({
        to: cleanEmail,
        template: 'workspace-collaborator-added',
        data: {
          ownerName: teacherProfile.displayName || user?.displayName || 'Instructor',
          ownerEmail: user?.email || '',
          role: collabRole,
        },
      }).catch(() => null);

      setCollabEmail('');
      showToast(`Added ${cleanEmail} as ${collabRole}.`);
      loadTeamData();
    } catch (err) {
      showToast(err.message || 'Could not add collaborator.', 'error');
    } finally {
      setAddingCollab(false);
    }
  };

  const handleRemoveCollaborator = async (id) => {
    if (!supabase) return;
    try {
      const { error } = await supabase.from('workspace_collaborators').delete().eq('id', id);
      if (error) throw error;
      setCollaborators((prev) => prev.filter((c) => c.id !== id));
      showToast('Collaborator removed.');
    } catch (err) {
      showToast(err.message || 'Could not remove collaborator.', 'error');
    }
  };

  const handleResendCollaboratorInvite = async (collab) => {
    try {
      await sendMailerTemplate({
        to: collab.collaborator_email,
        template: 'workspace-collaborator-added',
        data: {
          ownerName: teacherProfile.displayName || user?.displayName || 'Instructor',
          ownerEmail: user?.email || '',
          role: collab.role || 'editor',
        },
      });
      showToast(`Invitation resent to ${collab.collaborator_email}.`);
    } catch (err) {
      showToast(err.message || 'Could not resend invitation.', 'error');
    }
  };

  const handleResendTransferOtps = async (transfer) => {
    setBusyTransferId(transfer.id);
    try {
      await Promise.all([
        sendMailerTemplate({
          to: transfer.from_email,
          template: 'workspace-transfer-sender-otp',
          data: {
            code: transfer.sender_otp,
            toEmail: transfer.to_email,
            fromName: transfer.from_name || teacherProfile.displayName || user?.displayName || 'Instructor',
          },
        }),
        sendMailerTemplate({
          to: transfer.to_email,
          template: 'workspace-transfer-recipient-invite',
          data: {
            code: transfer.recipient_otp,
            fromName: transfer.from_name || teacherProfile.displayName || user?.displayName || 'Instructor',
            fromEmail: transfer.from_email,
            transferId: transfer.id,
          },
        }),
      ]);
      showToast('Cross-OTP transfer emails resent to both teachers.');
    } catch (err) {
      showToast(err.message || 'Could not resend transfer emails.', 'error');
    } finally {
      setBusyTransferId(null);
    }
  };

  const handleInitiateTransfer = async (e) => {
    e.preventDefault();
    const cleanTarget = targetEmail.trim().toLowerCase();
    const myEmail = String(user?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTarget)) {
      showToast('Enter a valid recipient teacher email.', 'error');
      return;
    }
    if (cleanTarget === myEmail) {
      showToast('You cannot transfer the workspace to your own email.', 'error');
      return;
    }
    if (!profileId || !supabase) {
      showToast('Supabase authentication is required for workspace transfer.', 'error');
      return;
    }

    setInitiating(true);
    try {
      const senderOtp = generateSixDigitOtp();
      const recipientOtp = generateSixDigitOtp();
      const fromName = teacherProfile.displayName || user?.displayName || 'Instructor';

      const { data: created, error } = await supabase
        .from('workspace_transfers')
        .insert({
          from_teacher_id: profileId,
          from_email: myEmail,
          from_name: fromName,
          to_email: cleanTarget,
          sender_otp: senderOtp,
          recipient_otp: recipientOtp,
        })
        .select('*')
        .single();
      if (error) throw error;

      // Send cross-OTPs via Resend mailing service
      await Promise.all([
        sendMailerTemplate({
          to: myEmail,
          template: 'workspace-transfer-sender-otp',
          data: { code: senderOtp, toEmail: cleanTarget, fromName },
        }),
        sendMailerTemplate({
          to: cleanTarget,
          template: 'workspace-transfer-recipient-invite',
          data: { code: recipientOtp, fromName, fromEmail: myEmail, transferId: created.id },
        }),
      ]);

      setTargetEmail('');
      showToast('Cross-OTP verification emails sent to both teachers.');
      loadTeamData();
    } catch (err) {
      showToast(err.message || 'Could not initiate workspace transfer.', 'error');
    } finally {
      setInitiating(false);
    }
  };

  const finalizeIfBothVerified = async (transferRow) => {
    if (!transferRow.sender_verified || !transferRow.recipient_verified) return false;
    const { error: rpcErr } = await supabase.rpc('complete_workspace_transfer', {
      p_transfer_id: transferRow.id,
    });
    if (rpcErr) throw rpcErr;

    await Promise.all([
      sendMailerTemplate({
        to: transferRow.from_email,
        template: 'workspace-transfer-complete',
        data: { status: 'completed', fromEmail: transferRow.from_email, toEmail: transferRow.to_email },
      }).catch(() => null),
      sendMailerTemplate({
        to: transferRow.to_email,
        template: 'workspace-transfer-complete',
        data: { status: 'completed', fromEmail: transferRow.from_email, toEmail: transferRow.to_email },
      }).catch(() => null),
    ]);

    showToast('Workspace transfer completed! Ownership has been moved.');
    onWorkspaceTransferred?.();
    return true;
  };

  const handleVerifySenderOtp = async (transfer) => {
    const code = String(otpInputs[`sender:${transfer.id}`] || '').trim();
    if (code !== transfer.sender_otp) {
      showToast('Invalid authorization OTP. Check your email.', 'error');
      return;
    }
    setBusyTransferId(transfer.id);
    try {
      const { data: updated, error } = await supabase
        .from('workspace_transfers')
        .update({ sender_verified: true })
        .eq('id', transfer.id)
        .select('*')
        .single();
      if (error) throw error;

      const completed = await finalizeIfBothVerified(updated);
      if (!completed) {
        showToast('Your authorization OTP is verified. Waiting for recipient acceptance.');
      }
      loadTeamData();
    } catch (err) {
      showToast(err.message || 'Verification failed.', 'error');
    } finally {
      setBusyTransferId(null);
    }
  };

  const handleAcceptWithOtp = async (transfer) => {
    const code = String(otpInputs[`recipient:${transfer.id}`] || '').trim();
    if (code !== transfer.recipient_otp) {
      showToast('Invalid acceptance OTP. Check your email.', 'error');
      return;
    }
    setBusyTransferId(transfer.id);
    try {
      const { data: updated, error } = await supabase
        .from('workspace_transfers')
        .update({ recipient_verified: true, to_teacher_id: profileId })
        .eq('id', transfer.id)
        .select('*')
        .single();
      if (error) throw error;

      const completed = await finalizeIfBothVerified(updated);
      if (!completed) {
        showToast('Acceptance verified! Waiting for current owner to verify their OTP.');
      }
      loadTeamData();
    } catch (err) {
      showToast(err.message || 'Acceptance failed.', 'error');
    } finally {
      setBusyTransferId(null);
    }
  };

  const handleUpdateTransferStatus = async (transfer, nextStatus) => {
    setBusyTransferId(transfer.id);
    try {
      const { error } = await supabase
        .from('workspace_transfers')
        .update({ status: nextStatus })
        .eq('id', transfer.id);
      if (error) throw error;

      await Promise.all([
        sendMailerTemplate({
          to: transfer.from_email,
          template: 'workspace-transfer-complete',
          data: { status: nextStatus, fromEmail: transfer.from_email, toEmail: transfer.to_email },
        }).catch(() => null),
        sendMailerTemplate({
          to: transfer.to_email,
          template: 'workspace-transfer-complete',
          data: { status: nextStatus, fromEmail: transfer.from_email, toEmail: transfer.to_email },
        }).catch(() => null),
      ]);

      showToast(`Transfer ${nextStatus}.`, 'info');
      loadTeamData();
    } catch (err) {
      showToast(err.message || 'Could not update transfer.', 'error');
    } finally {
      setBusyTransferId(null);
    }
  };

  const myEmail = String(user?.email || '').trim().toLowerCase();
  const displayTeacherName = teacherProfile.displayName || user?.displayName || 'Instructor';
  const outgoingTransfers = transfers.filter((t) => t.from_teacher_id === profileId);
  const incomingTransfers = transfers.filter(
    (t) => t.to_email?.toLowerCase() === myEmail && t.from_teacher_id !== profileId,
  );

  const handleDeleteAccount = async (event) => {
    event.preventDefault();
    if (!isSupabaseConfigured || !supabase || deletingAccount) return;
    setDeletingAccount(true);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) throw new Error('Please sign in again with Google before deleting your account.');
      const response = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: deleteEmail, confirmation: deletePhrase }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Account deletion failed.');
      await supabase.auth.signOut({ scope: 'global' }).catch(() => {});
      ['eval.session.token', 'roster.session.token', 'roster.auth.user', 'roster.teacher.profile.v1'].forEach((key) => localStorage.removeItem(key));
      window.location.replace('/');
    } catch (error) {
      showToast(error.message || 'Could not delete your account.', 'error');
      setDeletingAccount(false);
    }
  };

  return (
    <div className="space-y-4 max-w-4xl">
      {/* Compact Settings Sub-Navigation */}
      <div className="eval-card p-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSection('account')}
          className={`px-3 py-1.5 rounded text-xs transition-colors ${
            section === 'account' ? 'bg-[var(--eval-surface-muted)] font-semibold' : 'hover:bg-[var(--eval-surface-muted)]'
          }`}
          style={{ color: section === 'account' ? 'var(--eval-ink)' : 'var(--eval-muted)' }}
        >
          Account &amp; Profile
        </button>
        <button
          type="button"
          onClick={() => setSection('team')}
          className={`px-3 py-1.5 rounded text-xs inline-flex items-center gap-1.5 transition-colors ${
            section === 'team' ? 'bg-[var(--eval-surface-muted)] font-semibold' : 'hover:bg-[var(--eval-surface-muted)]'
          }`}
          style={{ color: section === 'team' ? 'var(--eval-ink)' : 'var(--eval-muted)' }}
        >
          <Users className="h-3.5 w-3.5" />
          Team &amp; Workspace Transfer
        </button>
      </div>

      {section === 'account' ? (
        <section aria-labelledby="teacher-profile-title" className="eval-card p-5 sm:p-6 space-y-5">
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

          <form onSubmit={onSaveProfile} className="space-y-4">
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
                rows={3}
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

          <section aria-labelledby="delete-account-title" className="rounded-xl border p-4 sm:p-5 space-y-3" style={{ borderColor: 'var(--status-fail)' }}>
            <div>
              <h3 id="delete-account-title" className="text-sm font-semibold" style={{ color: 'var(--status-fail)' }}>Delete account and data</h3>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
                Permanently removes your profile, students and groups, subjects, library folders and quizzes, coursework, submissions, reports, live classrooms, and stored course or submission files. This cannot be undone.
              </p>
            </div>
            <form onSubmit={handleDeleteAccount} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-medium">
                Confirm account email
                <input type="email" autoComplete="email" value={deleteEmail} onChange={(e) => setDeleteEmail(e.target.value)} className="eval-input mt-1 w-full text-xs" placeholder={user?.email || 'you@example.com'} required />
              </label>
              <label className="text-xs font-medium">
                Type DELETE MY ACCOUNT
                <input value={deletePhrase} onChange={(e) => setDeletePhrase(e.target.value)} className="eval-input mt-1 w-full text-xs" placeholder="DELETE MY ACCOUNT" required />
              </label>
              <div className="sm:col-span-2 flex justify-end">
                <button type="submit" disabled={deletingAccount || !isSupabaseConfigured || deleteEmail.trim().toLowerCase() !== myEmail || deletePhrase !== 'DELETE MY ACCOUNT'} className="eval-btn-primary h-9 px-4 text-xs disabled:opacity-50" style={{ backgroundColor: 'var(--status-fail)' }}>
                  <Trash2 className="h-3.5 w-3.5" />{deletingAccount ? 'Deleting account…' : 'Permanently delete account'}
                </button>
              </div>
              {!isSupabaseConfigured && <p className="sm:col-span-2 text-[11px]" style={{ color: 'var(--status-warn)' }}>Account deletion is unavailable because Supabase is not configured.</p>}
            </form>
          </section>
        </section>
      ) : (
        <div className="space-y-4">
          {schemaNotice && (
            <div className="eval-card p-4 text-xs" style={{ color: 'var(--status-warn)' }}>
              {schemaNotice}
            </div>
          )}

          {/* Workspace Collaborators */}
          <section className="eval-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <Users className="h-4 w-4" style={{ color: 'var(--eval-accent)' }} />
                  Workspace Team &amp; Collaborators
                </h2>
                <p className="text-[11px] mt-0.5" style={{ color: 'var(--eval-muted)' }}>
                  Invite fellow teachers to collaborate on your workspace. Email notifications are sent via Resend.
                </p>
              </div>
              <span className="eval-badge eval-badge-neutral text-[11px]">Owner: {user?.email}</span>
            </div>

            <form onSubmit={handleAddCollaborator} className="flex flex-col sm:flex-row gap-2">
              <input
                type="email"
                value={collabEmail}
                onChange={(e) => setCollabEmail(e.target.value)}
                placeholder="Colleague teacher email…"
                className="eval-input h-8 flex-1 text-xs rounded"
                required
              />
              <select
                value={collabRole}
                onChange={(e) => setCollabRole(e.target.value)}
                className="eval-input h-8 text-xs rounded sm:w-32"
                aria-label="Collaborator role"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <button type="submit" disabled={addingCollab} className="eval-btn-primary h-8 px-3 text-xs rounded shrink-0">
                <UserPlus className="h-3.5 w-3.5" />
                {addingCollab ? 'Adding…' : 'Add Collaborator'}
              </button>
            </form>

            {loadingTeam ? (
              <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>Loading team…</p>
            ) : collaborators.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--eval-muted)' }}>No collaborators added yet.</p>
            ) : (
              <div className="divide-y border rounded" style={{ borderColor: 'var(--eval-border)' }}>
                {collaborators.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{c.collaborator_email}</div>
                      <div className="text-[11px] capitalize" style={{ color: 'var(--eval-muted)' }}>
                        {c.role} · {c.status}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleResendCollaboratorInvite(c)}
                        className="eval-btn-ghost h-7 px-2 text-[11px]"
                        title="Resend invitation email"
                      >
                        <RotateCw className="h-3 w-3" />
                        Resend
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveCollaborator(c.id)}
                        className="eval-btn-ghost h-7 px-2 text-xs"
                        aria-label={`Remove ${c.collaborator_email}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Incoming Transfers (for recipient teacher to accept with their OTP) */}
          {incomingTransfers.length > 0 && (
            <section className="eval-card p-5 space-y-3">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <MailCheck className="h-4 w-4" style={{ color: 'var(--eval-accent)' }} />
                Incoming Workspace Transfer Requests
              </h3>
              <div className="space-y-3">
                {incomingTransfers.map((t) => {
                  const isHighlighted = highlightTransferId === t.id;
                  return (
                    <div
                      key={t.id}
                      className={`p-3.5 border rounded space-y-2.5 text-xs ${isHighlighted ? 'ring-2 ring-[var(--eval-accent)]' : ''}`}
                      style={{ borderColor: 'var(--eval-border)' }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <strong>{t.from_name || t.from_email}</strong> ({t.from_email}) wants to transfer their workspace to you.
                        </div>
                        <span className="eval-badge eval-badge-neutral capitalize">{t.status}</span>
                      </div>
                      <div className="flex flex-wrap gap-3 text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                        <span>Owner OTP: {t.sender_verified ? 'Verified ✓' : 'Pending'}</span>
                        <span>Your Acceptance OTP: {t.recipient_verified ? 'Verified ✓' : 'Pending'}</span>
                      </div>
                      {t.status === 'pending' && !t.recipient_verified && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            maxLength={6}
                            value={otpInputs[`recipient:${t.id}`] || ''}
                            onChange={(e) => setOtpInputs((prev) => ({ ...prev, [`recipient:${t.id}`]: e.target.value }))}
                            placeholder="Enter 6-digit Acceptance OTP"
                            className="eval-input h-8 w-48 text-xs font-mono rounded"
                          />
                          <button
                            type="button"
                            disabled={busyTransferId === t.id}
                            onClick={() => handleAcceptWithOtp(t)}
                            className="eval-btn-primary h-8 px-3 text-xs rounded"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Accept Transfer
                          </button>
                          <button
                            type="button"
                            disabled={busyTransferId === t.id}
                            onClick={() => handleUpdateTransferStatus(t, 'declined')}
                            className="eval-btn-secondary h-8 px-3 text-xs rounded"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Decline
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Transfer Ownership (Sender / Cross-OTP Verification) */}
          <section className="eval-card p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <ArrowRightLeft className="h-4 w-4" style={{ color: 'var(--eval-accent)' }} />
                Transfer Workspace Ownership (Cross-OTP)
              </h3>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--eval-muted)' }}>
                Transfers all folders, quizzes, students, groups, assignments, and live rooms to another teacher. Both emails receive separate OTPs and must verify before ownership moves.
              </p>
            </div>

            <form onSubmit={handleInitiateTransfer} className="flex flex-col sm:flex-row gap-2">
              <input
                type="email"
                value={targetEmail}
                onChange={(e) => setTargetEmail(e.target.value)}
                placeholder="Recipient teacher email (must have a Roster teacher account)…"
                className="eval-input h-8 flex-1 text-xs rounded"
                required
              />
              <button type="submit" disabled={initiating} className="eval-btn-primary h-8 px-3 text-xs rounded shrink-0">
                <ShieldCheck className="h-3.5 w-3.5" />
                {initiating ? 'Sending OTPs…' : 'Send Cross-OTP Request'}
              </button>
            </form>

            {outgoingTransfers.length > 0 && (
              <div className="space-y-2.5 pt-1">
                {outgoingTransfers.map((t) => (
                  <div key={t.id} className="p-3.5 border rounded space-y-2 text-xs" style={{ borderColor: 'var(--eval-border)' }}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        Transfer to <strong>{t.to_email}</strong>
                      </div>
                      <span className="eval-badge eval-badge-neutral capitalize">{t.status}</span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px]" style={{ color: 'var(--eval-muted)' }}>
                      <span>Your Authorization OTP: {t.sender_verified ? 'Verified ✓' : 'Pending'}</span>
                      <span>Recipient Acceptance OTP: {t.recipient_verified ? 'Verified ✓' : 'Pending'}</span>
                    </div>
                    {t.status === 'pending' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {!t.sender_verified && (
                          <>
                            <input
                              type="text"
                              maxLength={6}
                              value={otpInputs[`sender:${t.id}`] || ''}
                              onChange={(e) => setOtpInputs((prev) => ({ ...prev, [`sender:${t.id}`]: e.target.value }))}
                              placeholder="Enter your 6-digit OTP"
                              className="eval-input h-8 w-44 text-xs font-mono rounded"
                            />
                            <button
                              type="button"
                              disabled={busyTransferId === t.id}
                              onClick={() => handleVerifySenderOtp(t)}
                              className="eval-btn-primary h-8 px-3 text-xs rounded"
                            >
                              Verify My OTP
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={busyTransferId === t.id}
                          onClick={() => handleResendTransferOtps(t)}
                          className="eval-btn-secondary h-8 px-3 text-xs rounded"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          Resend Cross-OTPs
                        </button>
                        <button
                          type="button"
                          disabled={busyTransferId === t.id}
                          onClick={() => handleUpdateTransferStatus(t, 'cancelled')}
                          className="eval-btn-secondary h-8 px-3 text-xs rounded"
                        >
                          Cancel Transfer
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
