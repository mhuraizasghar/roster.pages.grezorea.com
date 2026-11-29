import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  FolderTree,
  Lock,
  Radio,
  Shield,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

// Configure your walkthrough video link (MP4/WebM or YouTube/Vimeo embed URL) and poster thumbnail PNG:
const WALKTHROUGH_VIDEO_URL = import.meta.env.VITE_WALKTHROUGH_VIDEO_URL || '/20261126-1704-31.7221939.mp4';

function toEmbedUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return null;
  const ytMatch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{6,})/);
  if (ytMatch) return `https://www.youtube.com/embed/${ytMatch[1]}?rel=0`;
  const vimeoMatch = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vimeoMatch) return `https://player.vimeo.com/video/${vimeoMatch[1]}`;
  return null;
}

export default function HomePage() {
  const { user } = useAuth();
  const [roomCode, setRoomCode] = useState('');
  const navigate = useNavigate();

  const embedUrl = toEmbedUrl(WALKTHROUGH_VIDEO_URL);
  const hasVideo = Boolean(WALKTHROUGH_VIDEO_URL);

  const handleQuickJoin = (e) => {
    e.preventDefault();
    const clean = roomCode.trim().toUpperCase();
    if (!clean) return;
    navigate(`/room/${encodeURIComponent(clean)}`);
  };

  return (
    <div className="pb-12">
      {/* 1. Clean Full-Width Editorial Hero (No boxed right div) */}
      <section className="pt-14 sm:pt-24 pb-16 sm:pb-20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-8">
          <h1
            className="text-4xl sm:text-6xl lg:text-[4.15rem] font-semibold tracking-tight leading-[1.06] max-w-4xl mx-auto"
            style={{ color: 'var(--eval-ink)' }}
          >
            Live classrooms and structured exams, connected by one roster.
          </h1>

          <p className="text-base sm:text-xl max-w-2xl mx-auto leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
            Instructors curate subject libraries, run real-time live rooms, and schedule self-paced assessments. Verified students connect across institutions without public catalogs or shared passwords.
          </p>

          {/* Get started and live-room entry */}
          <div className="max-w-2xl mx-auto pt-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
            <Link
              to={user ? (user.role === 'teacher' ? '/teacher' : '/student') : '/teacher/signup'}
              className="eval-btn-secondary py-2.5 px-4 text-xs shrink-0 justify-center"
            >
              {user ? 'Open Dashboard' : 'Get Started'}
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </Link>
            <form id="join" onSubmit={handleQuickJoin} className="flex min-w-0 flex-1 items-stretch gap-2">
              <input
                type="text"
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                placeholder="Have a live room code? Enter code"
                maxLength={12}
                aria-label="Live room code"
                className="eval-input min-w-0 flex-1 py-2 font-mono uppercase tracking-wider text-xs text-center sm:text-left"
              />
              <button type="submit" className="eval-btn-primary py-2.5 px-4 text-xs shrink-0">
                Join Room
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </form>
          </div>

          {/* Key Platform Pillars */}
          <div className="flex flex-wrap items-center justify-center gap-x-7 gap-y-2 pt-2 text-xs" style={{ color: 'var(--eval-muted)' }}>
            {[
              'Verified Google & OTP login',
              'Multi-institution email rosters',
              'Immutable exam snapshots',
              'Real-time WebSocket rooms',
            ].map((item) => (
              <span key={item} className="inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" strokeWidth={2} style={{ color: 'var(--eval-accent)' }} />
                {item}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 2. Native-ratio Platform Walkthrough Video Frame + Heading Below */}
      <section id="walkthrough" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 sm:pt-24 space-y-6">
        <div
          className="rounded-xl border overflow-hidden shadow-lg"
          style={{
            backgroundColor: '#0a0908',
            borderColor: 'var(--eval-border-strong)',
          }}
        >
          {/* Native 1914:984 autoplay preview; muted playback is allowed by browsers. */}
          <div
            className="relative w-full flex items-center justify-center overflow-hidden"
            style={{
              aspectRatio: '1914 / 984',
              background: 'radial-gradient(circle at 50% 42%, rgba(73, 17, 28, 0.36), #0a0908 72%)',
            }}
          >
            {hasVideo && embedUrl ? (
              <iframe
                src={`${embedUrl}${embedUrl.includes('?') ? '&' : '?'}autoplay=1&mute=1`}
                title="Roster Platform Walkthrough"
                className="w-full h-full border-0"
                allow="autoplay; fullscreen; picture-in-picture"
                allowFullScreen
              />
            ) : hasVideo ? (
              <video
                className="w-full h-full object-contain"
                controls
                autoPlay
                muted
                loop
                playsInline
                preload="auto"
              >
                <source src={WALKTHROUGH_VIDEO_URL} />
                Your browser does not support embedded video.
              </video>
            ) : (
              <div className="px-6 text-center text-sm" style={{ color: '#f2f4f3' }}>
                The instructor walkthrough is not available yet.
              </div>
            )}
          </div>
        </div>

        {/* Heading and Paragraph Below Frame */}
        <div className="max-w-3xl space-y-2 pt-1">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--eval-accent)' }}>
            Product Walkthrough
          </div>
          <h2 className="text-2xl sm:text-3xl font-semibold">
            Inside the Roster workspace
          </h2>
          <p className="text-sm sm:text-base leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
            Follow the complete instructor and student workflow—from importing verified email rosters and organizing nested quiz libraries to directing real-time classrooms and reviewing item-level analytics.
          </p>
        </div>
      </section>

      {/* 3. Role-Separated Workflow (Instructors vs Students) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 sm:pt-28">
        <div className="max-w-2xl mb-10">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--eval-accent)' }}>
            TWO DISTINCT PORTALS
          </div>
          <h2 className="text-2xl sm:text-3xl font-semibold mt-1">
            Purpose-built experiences for teaching and assessment
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          {/* Instructor Card */}
          <div className="eval-card eval-card-hover p-6 sm:p-7 flex flex-col justify-between gap-6">
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--eval-border)' }}>
                <span className="font-mono text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--eval-accent)' }}>
                  01 &middot; FOR INSTRUCTORS
                </span>
                <BookOpen className="w-4 h-4" strokeWidth={1.75} style={{ color: 'var(--eval-accent)' }} />
              </div>

              <div className="space-y-2">
                <h3 className="text-xl font-semibold">Manage subjects, rosters, and live assessments</h3>
                <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
                  Organize your entire course catalog, classroom assignments, and quizzes in one structured workspace.
                </p>
              </div>

              <div className="grid gap-3 pt-1">
                {[
                  ['01', 'Subject & Folder Catalogs', 'Manage classroom assignments, quizzes, and course materials in nested Subject folders with CSV/JSON folder-map import and Trash recovery.'],
                  ['02', 'Verified Roster & Groups', 'Import students via CSV, organize class groups, send invitations, and track Verified acceptance status in real time.'],
                  ['03', 'Live Rooms, Overrides & Teams', 'Direct live sessions, grant per-student extensions, export formula-safe CSV grades, and manage collaborators or workspace transfers.'],
                ].map(([num, title, desc]) => (
                  <div
                    key={num}
                    className="p-3.5 rounded-lg border space-y-1"
                    style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold" style={{ color: 'var(--eval-accent)' }}>{num}</span>
                      <span className="text-xs font-semibold" style={{ color: 'var(--eval-ink)' }}>{title}</span>
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--eval-muted)' }}>{desc}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <Link to="/teacher/signup" className="eval-btn-primary py-2 px-4 text-xs">
                Sign up for free <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
              </Link>
              <Link to="/guide/instructors" className="eval-btn-secondary py-2 px-4 text-xs">
                Instructor Guide
              </Link>
            </div>
          </div>

          {/* Student Card */}
          <div className="eval-card eval-card-hover p-6 sm:p-7 flex flex-col justify-between gap-6">
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--eval-border)' }}>
                <span className="font-mono text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--eval-accent)' }}>
                  02 &middot; FOR STUDENTS
                </span>
                <Users className="w-4 h-4" strokeWidth={1.75} style={{ color: 'var(--eval-accent)' }} />
              </div>

              <div className="space-y-2">
                <h3 className="text-xl font-semibold">Invitation-only access across every class</h3>
                <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
                  Accept your instructor&apos;s email invitation with Google or a 6-digit OTP to unlock your unified student dashboard.
                </p>
              </div>

              <div className="grid gap-3 pt-1">
                {[
                  ['01', 'Instant Invitation Acceptance', 'Verify your account via Google or one-time email code to automatically accept pending roster invitations.'],
                  ['02', 'Unified Subject Catalog', 'Browse all course materials, classroom tasks, and assigned quizzes organized by Subject across every instructor.'],
                  ['03', 'Live Rooms & Saved Progress', 'Join live classrooms with a room code, save assignment answers automatically, and review released grade breakdowns.'],
                ].map(([num, title, desc]) => (
                  <div
                    key={num}
                    className="p-3.5 rounded-lg border space-y-1"
                    style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold" style={{ color: 'var(--eval-accent)' }}>{num}</span>
                      <span className="text-xs font-semibold" style={{ color: 'var(--eval-ink)' }}>{title}</span>
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--eval-muted)' }}>{desc}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <Link to="/student/login" className="eval-btn-primary py-2 px-4 text-xs">
                Student Login <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
              </Link>
              <Link to="/guide/students" className="eval-btn-secondary py-2 px-4 text-xs">
                Student Guide
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Architecture & Delivery Modes */}
      <section id="workflow" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 sm:pt-28">
        <div className="max-w-2xl mb-10">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--eval-accent)' }}>
            CORE ARCHITECTURE
          </div>
          <h2 className="text-2xl sm:text-3xl font-semibold mt-1">
            Engineered for academic integrity and zero friction
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            {
              step: '01',
              icon: Users,
              title: 'Verified Roster & Groups',
              desc: 'Add students individually or via CSV, assign class groups, send invitations, and track Verified acceptance status.',
            },
            {
              step: '02',
              icon: FolderTree,
              title: 'Subject & Folder Management',
              desc: 'Manage all classroom assignments, quizzes, and course catalogs inside nested Subject folders with CSV/JSON import and Trash recovery.',
            },
            {
              step: '03',
              icon: Lock,
              title: 'Immutable Snapshots',
              desc: 'Assigning or opening a room freezes a versioned snapshot so later library edits never alter active grades.',
            },
            {
              step: '04',
              icon: BarChart3,
              title: 'Analytics & Overrides',
              desc: 'Inspect per-question accuracy, review most-missed prompts, apply manual overrides, and export CSV reports.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.step} className="eval-card eval-card-hover p-6 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--eval-border)' }}>
                    <span className="font-mono text-xs font-semibold tracking-wider" style={{ color: 'var(--eval-accent)' }}>
                      {item.step}
                    </span>
                    <Icon className="w-4 h-4" strokeWidth={1.75} style={{ color: 'var(--eval-muted)' }} />
                  </div>
                  <h3 className="text-base font-semibold">{item.title}</h3>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
                    {item.desc}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Live Room Modes & Question Formats */}
      <section id="modes" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 sm:pt-24">
        <div className="eval-card p-6 sm:p-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--eval-accent)' }}>
                Classroom Cadence
              </div>
              <h2 className="text-2xl sm:text-3xl font-semibold">
                Every delivery mode in one live console
              </h2>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
                Run multiple classrooms concurrently in teacher-paced, student-paced, or timed challenge mode, or pose a single ad-hoc question without creating a quiz first.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Link to="/live-rooms" className="eval-btn-secondary text-xs py-2 px-3">
                  Live Rooms Guide <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </Link>
                <Link to="/question-formats" className="eval-btn-ghost text-xs py-2 px-3">
                  Question Formats
                </Link>
              </div>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                {
                  icon: Radio,
                  title: 'Teacher-Paced & Quick Question',
                  body: 'Advance question-by-question with real-time response distributions, or launch an instant exit ticket.',
                },
                {
                  icon: SlidersHorizontal,
                  title: 'Timed Challenge Scoring',
                  body: 'Per-question countdown timers with deterministic speed-bonus scoring and live participant rankings.',
                },
                {
                  icon: Check,
                  title: 'Four Question Formats',
                  body: 'Single and multi-select MCQs, True/False checks, timed Challenges, and forgiving Short Answer matching.',
                },
                {
                  icon: Shield,
                  title: 'Reconnection Resilience',
                  body: 'Answers persist per question on the server so mobile students who drop offline resume seamlessly.',
                },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.title}
                    className="p-4 rounded-lg border space-y-2"
                    style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}
                  >
                    <Icon className="w-4 h-4" strokeWidth={1.75} style={{ color: 'var(--eval-accent)' }} />
                    <h3 className="text-sm font-semibold">{card.title}</h3>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
                      {card.body}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 5b. Live Classrooms vs Self-Paced Assignments Comparison */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 sm:pt-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--eval-accent)' }}>
              Assessment Workflows
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold">
              Live sessions and assigned coursework, side by side
            </h2>
          </div>
          <Link to="/features" className="eval-btn-secondary text-xs self-start md:self-auto">
            Explore All Features <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
          </Link>
        </div>

        <div className="eval-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)', color: 'var(--eval-muted)' }}>
                  <th className="py-3.5 px-5 font-semibold">Capability</th>
                  <th className="py-3.5 px-5 font-semibold">Live Classrooms</th>
                  <th className="py-3.5 px-5 font-semibold">Self-Paced Assignments</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--eval-border)' }}>
                {[
                  ['Entry Method', '6-character room code or scannable QR link', 'Direct card on verified Student Dashboard'],
                  ['Pacing & Timing', 'Teacher-paced, student-paced, challenge timer, or quick poll', 'Due date, countdown limit, and auto-submit on expiry'],
                  ['Roster Control', 'Roster-gated by default with optional open-join toggle', 'Targeted to entire roster, sections/groups, or individuals'],
                  ['Snapshot Safety', 'Freezes QuizVersion snapshot when room launches', 'Freezes QuizVersion snapshot upon assignment publish'],
                  ['Grading & Analytics', 'Live response bars, leaderboard, and auto-saved room report', 'Incremental progress save, manual overrides, and CSV export'],
                ].map(([cap, live, assign]) => (
                  <tr key={cap}>
                    <td className="py-3.5 px-5 font-semibold">{cap}</td>
                    <td className="py-3.5 px-5" style={{ color: 'var(--eval-muted)' }}>{live}</td>
                    <td className="py-3.5 px-5" style={{ color: 'var(--eval-muted)' }}>{assign}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 6. Security & Isolation */}
      <section id="security" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 sm:pt-24">
        <div className="eval-card p-6 sm:p-10 space-y-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ color: 'var(--eval-accent)' }}>
                SECURITY &amp; ISOLATION
              </div>
              <h2 className="text-2xl sm:text-3xl font-semibold" style={{ color: 'var(--eval-ink)' }}>
                Designed for high-trust academic environments
              </h2>
            </div>
            <Link
              to="/security"
              className="eval-btn-secondary py-2 px-3.5 text-xs self-start md:self-auto"
            >
              Security Architecture <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                title: 'Zero Answer Leakage',
                desc: 'Answer keys and accepted short-answer patterns remain exclusively on the server until submission or explicit instructor reveal.',
              },
              {
                title: 'Verified Identity Gate',
                desc: 'Students authenticate strictly via verified Google identity or confirmed one-time email codes matched against instructor rosters.',
              },
              {
                title: 'Multi-Tenant Isolation',
                desc: 'Instructors maintain strictly isolated libraries, rosters, and gradebooks—even when teaching the same student.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="p-4 rounded-lg border space-y-2"
                style={{ borderColor: 'var(--eval-border)', backgroundColor: 'var(--eval-bg)' }}
              >
                <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--eval-ink)' }}>
                  <Lock className="w-4 h-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--eval-accent)' }} />
                  {item.title}
                </div>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--eval-muted)' }}>
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 7. Closing CTA */}
      <section className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 sm:pt-24 text-center space-y-5">
        <h2 className="text-2xl sm:text-4xl font-semibold tracking-tight">
          Ready to run your next classroom assessment on Roster?
        </h2>
        <p className="text-sm max-w-xl mx-auto" style={{ color: 'var(--eval-muted)' }}>
          Create an instructor account in under a minute, or sign in through your instructor&apos;s verified student roster.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link to="/teacher/signup" className="eval-btn-primary py-2.5 px-5 text-xs">
            Sign up for free <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
          </Link>
          <Link to="/student/login" className="eval-btn-secondary py-2.5 px-5 text-xs">
            Student Login
          </Link>
        </div>
      </section>
    </div>
  );
}
