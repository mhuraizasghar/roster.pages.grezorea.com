# Roster Application - Working Structure

## 1. Executive Summary

Roster is a web-based teacher-managed academic assessment and classroom platform. It combines a quiz library, student roster, timed self-paced assignments, live classroom rooms, classroom subjects/tasks, progress tracking, reports, and email notifications in one application.

The platform has two primary portals:

- **Teacher portal:** creates and manages quizzes, folders, rosters, groups, assignments, live rooms, subject materials, tasks, reports, and workspace settings.
- **Student portal:** accepts roster invitations, completes assigned work, joins live rooms, submits tasks, tracks progress, and reviews submitted attempts when answer reveal is allowed.

The frontend is a React single-page application. Shared data is stored in Supabase PostgreSQL. Authentication can use Supabase Google OAuth, Supabase email/password, or Roster email OTP. API requests are routed through the browser's `/api` abstraction, which can use Supabase-backed browser storage or an Express API depending on deployment and configuration.

The application is designed for roster-gated academic access. A signed-in student's email and group membership determine which assignments and subjects are visible to them.

---

## 2. Technology Stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend framework | React 18 | Page rendering, UI state, route navigation |
| Routing | React Router 6 | Public, teacher, student, assignment, review, and live-room routes |
| Styling | Tailwind CSS and custom global CSS | Responsive interface and theme variables |
| Icons | Lucide React | Interface controls and navigation indicators |
| Shared API client | `src/lib/api.js` | Authorization headers, JSON requests, API errors, live-room subscriptions |
| Primary database | Supabase PostgreSQL | Profiles, rosters, quizzes, assignments, attempts, answers, live rooms, reports |
| Authentication | Supabase Auth, Google OAuth, email OTP | Account identity and portal sessions |
| Browser fallback | `src/lib/workspaceStore.js` | Local-storage/workspace behavior when Supabase or shared API routes are unavailable |
| Express fallback/server | `server/app.js`, `server/index.js` | API routes, local database, HMAC sessions, mailer, and local application operation |
| Hosting support | Vite, Cloudflare Pages/Functions, Vercel, Express | Frontend and serverless or Node hosting |
| Mail | Resend-compatible mailer abstraction | OTPs, verification, password reset, and assignment notifications |
| Real-time updates | Supabase Realtime plus polling fallback | Live room and participant synchronization |

### 2.1 Application entry flow

1. `src/main.jsx` mounts the React application.
2. `src/App.jsx` wraps it with theme, authentication, toast, and browser-router providers.
3. `AuthContext` reads the local cached user and Roster session token.
4. It calls `/api/auth/me` to verify the session and refreshes Supabase Google/email sessions when necessary.
5. `ProtectedRoute` checks login state and role.
6. Teacher or student routes render their assigned workspace.

### 2.2 Session behavior

- Roster stores a session token in `localStorage` under `eval.session.token`.
- The application caches basic user information under `roster.auth.user` for fast page restoration.
- `/api/auth/me` is the normal source of truth for the current session.
- On an expired 401 response, Google or email Supabase sessions may be exchanged back into a Roster session.
- Logout clears the Roster token, cached user, Supabase session, and Google portal session marker.

---

## 3. Routes and Portal Structure

### 3.1 Public routes

| Route | Page | Purpose |
|---|---|---|
| `/` | Home | Platform overview and entry points for both portals |
| `/teacher/login` | Teacher authentication | Teacher sign-in |
| `/teacher/signup` | Teacher authentication | Teacher registration |
| `/teacher/reset` | Teacher authentication | Password recovery |
| `/student/login` | Student authentication | OTP or Google sign-in |
| `/auth/callback` | Google callback | Processes Google OAuth redirect |
| `/room/:code` | Live room student page | Public or roster-gated live-room join |
| Platform, guide, trust, operations, and legal routes | `SitePage` | Static informational pages resolved from `src/data/sitePages.js` |

The public live-room route can allow name-only anonymous joining if the room's `open_join` setting is enabled. Otherwise, the participant must sign in and be present on the teacher's roster.

### 3.2 Teacher routes

| Route | Access | Purpose |
|---|---|---|
| `/teacher` | Teacher only | Main workspace and tabbed management interface |
| `/teacher/room/:code` | Teacher only | Live-room host console |

Teacher route protection redirects unauthenticated users to `/teacher/login`. A signed-in student is shown a role mismatch page rather than the teacher workspace.

### 3.3 Student routes

| Route | Access | Purpose |
|---|---|---|
| `/student` | Student only | Dashboard, subjects, rooms, assignments, grades, and invitations |
| `/attempt/:assignmentId` | Student only | Starts/resumes a self-paced assignment |
| `/review/:attemptId` | Authenticated user | Submitted-attempt review |

A signed-in teacher is blocked from the student-only routes and directed to the teacher workspace.

---

## 4. Teacher Capabilities

## 4.1 Quiz Library

Teachers can create, organize, edit, duplicate, import, trash, restore, and permanently delete quizzes.

### Library structure

- Nested folders
- Subject folders
- Quizzes assigned to folders
- Trash for folders and quizzes
- Bulk import/export-oriented sample templates
- Bulk create, trash, restore, and delete operations

### Supported quiz question types

- MCQ / choice questions
- True/false
- Short answer
- Challenge questions

### Quiz editor fields

A quiz can contain:

- Title and description
- Subject
- Folder location
- Question prompt
- Answer options
- Correct answer or accepted answers
- Point value
- Time limit
- Explanation
- Optional image URL
- Pass mark
- Shuffle setting

### How the quiz library works

1. The teacher creates or imports a draft quiz.
2. The frontend calls `/api/library` or the matching create/update endpoint.
3. With Supabase configured, `workspaceRequest` writes to `folders` or `quizzes`.
4. `draft_questions` stores the mutable quiz question state.
5. Only a published live room or assignment creates immutable quiz/version records.
6. Draft edits do not alter an existing published snapshot.

This snapshot behavior is important: assignments and live rooms can continue using the original question content even if the teacher later edits the library draft.

## 4.2 Roster Management

Teachers can:

- Add individual students by email
- Add display names
- Import bulk roster entries
- Normalize email addresses
- Detect duplicates and invalid rows
- Assign students to groups
- Change a student's display name or email
- Remove or activate roster entries
- View pending versus active students

Roster rows contain:

- Teacher owner
- Student email
- Display name
- Group membership
- Pending or active status
- Linked student profile when activated

### Roster activation flow

1. Teacher adds a student's email.
2. The row starts as `pending`.
3. The student signs in with that email or Google account.
4. The student accepts the invitation or the activation workflow links matching roster entries.
5. The database updates matching entries to `active`.
6. The student gains access to assignment, live-room, and subject content for matching teachers.

## 4.3 Group Management

Teachers can create hierarchical groups and nested subgroups.

Group features include:

- Group names and descriptions
- Parent-child group relationships
- Assignment targeting by group
- Hierarchical audience expansion
- Moving or assigning roster entries
- Group deletion with roster handling

When a student belongs to a selected group or a descendant of that group, the group becomes an eligible assignment audience.

## 4.4 Assignment Publishing

A teacher can turn a saved quiz draft into a published assignment.

Assignment settings include:

- Assignment title
- Audience:
  - All roster students
  - Selected individual students
  - Selected groups
- Due date
- Time limit in minutes
- Maximum attempts
- Answer reveal after submission
- Question shuffle
- Save-progress behavior

### Assignment audience flow

1. The teacher chooses `students`, `groups`, or `all_roster`.
2. The frontend validates that a recipient or group was selected.
3. `/api/assignments` creates an immutable `quiz_version`.
4. The quiz's draft questions are copied into normalized `questions` rows.
5. The `assignments` row stores audience emails, group IDs, due date, and settings.
6. Assignment notification email is attempted for eligible recipients.

### Assignment attempt controls

- Due date enforcement
- Maximum attempt limit
- Existing in-progress attempt resume
- Single active attempt per student per assignment
- Optional timer
- Automatic submission when time expires
- Debounced saved progress
- Late submission status after due date
- Manual teacher grade override support

## 4.5 Live Classrooms

Teachers can launch saved quizzes or quick questions as live rooms.

### Live-room modes

| Mode | Working behavior |
|---|---|
| Teacher paced | Teacher moves through questions and controls the active index |
| Student paced | Students progress through questions in order at their own pace |
| Challenge | Timed question mode with a challenge countdown |
| Quick question | A one-off room launched from a question entered directly in the UI |

### Teacher live-room controls

- Generate a room code
- Copy a join link
- Display a QR code
- Enter lobby mode
- Start the room
- Navigate between questions
- Reveal or hide the current answer
- Monitor participant responses
- View answer distributions
- View leaderboard and score updates
- End the session
- Save the live-room report
- Present in a larger/full-screen mode

### Live-room database separation

The live room keeps public question content in `roster_live_rooms.questions` and protected answers in `roster_live_room_keys.questions`.

This separation prevents normal room reads from exposing every correct answer. Answer checking is performed through protected database RPC functions or server logic.

### Live-room update flow

1. Teacher creates a room through `/api/rooms`.
2. The quiz draft is converted into public question rows and private answer-key rows.
3. Supabase Realtime listens for room and participant table changes.
4. Teacher and student clients fetch `/api/rooms/:code/state` for normalized room state.
5. If Realtime disconnects, polling provides a slower fallback.
6. When the room ends, a report is generated and stored in `roster_live_reports`.

## 4.6 Classroom Subjects, Materials, and Tasks

The migration `012_classroom_subjects_and_tasks.sql` adds a Google-Classroom-style subject layer.

### Subject features

- Subject enrollments
- Subject course materials
- Classroom tasks
- Student submissions
- Task grading
- Submission feedback and status

### Classroom task targeting

A task can target:

- A subject
- The full roster
- Selected groups
- Selected students

### Student task submission fields

- Text response
- Submission URL
- File name
- Compressed file/data URL when selected from the browser

### Task status

- `submitted`
- `graded`
- `returned`

## 4.7 Reports and Analytics

The Reports tab provides:

- Assignment overview
- Submission overview
- Average scores
- Live-room reports
- Assignment detail
- Student-level results
- Teacher grade overrides
- CSV export

### Report data sources

- `roster_live_reports` for ended live rooms
- `assignments` for published work
- `quiz_versions` for assignment metadata
- `attempts` for status and scores
- `answers` for question-level grading
- `users_profile` for student names and email addresses

### Teacher override flow

1. Teacher opens assignment detail or report detail.
2. The application loads the questions, attempts, answers, and student profiles.
3. The teacher changes an answer or award points.
4. `/api/reports/override-grade` updates the answer record.
5. The attempt's total score, maximum score, and percentage are recalculated.

## 4.8 Workspace Settings

The teacher settings area can manage:

- Teacher display profile
- Institution name
- Designation
- Subjects
- Biography
- Workspace collaborators
- Workspace ownership transfer
- Mailer status
- Local Supabase configuration status

### Collaborators

The `workspace_collaborators` table supports:

- Editor role
- Viewer role
- Pending status
- Active status
- Owner and collaborator email relationship

### Workspace transfer

A transfer is based on a sender OTP and recipient OTP.

The transfer process requires:

- A pending transfer record
- Both OTP verifications
- A target teacher account
- Completion by an authorized teacher party
- Completion before the 24-hour expiration

On completion, ownership of library folders, quizzes, groups, roster entries, assignments, and live rooms is moved to the target teacher profile.

---

## 5. Student Capabilities

## 5.1 Student authentication

Students can sign in using:

- Google OAuth through Supabase
- Email OTP
- A verified email session in the Express/Supabase fallback

OTP sign-in uses a challenge token and a one-time code. It is designed to verify that a student controls the email before activating their roster membership.

## 5.2 Student dashboard sections

| Section | Content |
|---|---|
| Overview | Subjects, live rooms, assignments, and recent results |
| Subjects | Enrolled subjects, materials, and classroom tasks |
| Live classrooms | Active or completed room participation and room-code join |
| Assignments | Pending and completed assessment work |
| Results & grades | Submitted scores and average percentage |

## 5.3 Student roster invitations

If the student has one or more pending roster entries, the dashboard requires an invitation acceptance step before normal workspace access.

Acceptance performs a Supabase RPC or server activation flow that changes matching entries from `pending` to `active`.

## 5.4 Subjects and course materials

Active students can:

- View enrolled subjects
- View subject course materials
- Open a resource URL
- View task instructions
- Submit classroom tasks
- Re-submit or update a submission while the interface permits it
- View grades and teacher feedback when submitted to the database

## 5.5 Assignments

Students can:

- View assignments visible to their profile email or group
- See due dates and status
- Start or resume an attempt
- Navigate question by question
- Select MCQ answers
- Submit true/false answers
- Enter short answers
- Respond to challenge/multi-select questions
- Save progress with a short debounce
- View a live countdown
- Submit manually
- Experience automatic submission at timeout
- Review submitted work if reveal answers is enabled

## 5.6 Assignment result flow

1. `/api/attempts/start` verifies that the student has a roster-targeted assignment.
2. The database starts or resumes a single in-progress attempt.
3. The system verifies the due date and maximum-attempt limit.
4. The student receives only public question fields without correct answers.
5. Progress calls `/api/attempts/:id/answer` save each response.
6. Final submission calls `/api/attempts/:id/submit`.
7. Supabase compares MCQ, true/false, challenge, and short-answer responses.
8. It creates or updates answer rows and recalculates score, max score, and percentage.
9. The student is redirected to `/review/:attemptId`.

## 5.7 Live rooms

Students can:

- Join with a six-character or generated room code
- Scan or open a join link
- Enter a display name for guest access
- Join anonymously if open joining is enabled
- Join from a signed-in account for verified identity
- Answer the active question
- Navigate independently in student-paced mode
- View feedback after reveal when enabled
- View live progress or leaderboard data
- Leave and rejoin while preserving responses
- Submit one locked response per question

The student does not receive private answer-key data directly from the public live-room row.

---

## 6. Database Structure

## 6.1 Identity and access

### `users_profile`

Stores:

- Supabase auth UID
- Email
- Role: `teacher` or `student`
- Display name
- Institution
- Authentication provider
- Email verification state
- Created and updated timestamps

A database trigger creates a default student profile when a Supabase auth user is created.

### `workspace_collaborators`

Stores teacher workspace sharing relationships, with:

- Owner
- Collaborator email/profile
- Editor or viewer role
- Pending or active status

### `workspace_transfers`

Stores dual-OTP workspace ownership transfer records and expiration state.

## 6.2 Roster

### `groups`

Stores a teacher-owned group name and optional hierarchy data supplied by later migrations.

### `roster_entries`

Stores:

- Teacher owner
- Student email
- Display name
- Group ID
- Pending/active status
- Linked student profile

The teacher/email pair is unique, preventing duplicate roster entries from the same teacher.

## 6.3 Quiz library

### `folders`

- Teacher-owned
- Optional parent folder
- Name
- Subject marker
- Trash timestamp

### `quizzes`

- Mutable quiz draft
- Teacher owner
- Folder
- Title and subject
- Description
- Settings
- Draft questions JSON
- Trash timestamp

### `quiz_versions`

Immutable snapshots created for a published assignment or live session.

Fields include:

- Source quiz ID
- Owner
- Version number
- Title, subject, description
- Settings
- Question count

### `questions`

Versioned question records created for each `quiz_version`.

Fields include:

- Position
- Type
- Prompt
- Options
- Correct answer
- Accepted answers
- Match settings
- Point value
- Time limit
- Explanation
- Image URL

## 6.4 Assignments

### `assignments`

Stores:

- Teacher owner
- Quiz version snapshot
- Title
- Audience type
- Target emails
- Target group IDs
- Due date
- Assignment settings

### `assignment_overrides`

Stores per-student exceptions:

- Extended due date
- Extra attempts
- Reopened status

## 6.5 Attempts and answers

### `attempts`

Stores:

- Student and email
- Teacher
- Quiz snapshot
- Assignment or live-room origin
- Status:
  - `in_progress`
  - `submitted`
  - `late`
- Question order
- Start/submission timestamps
- Score
- Max score
- Percentage

### `answers`

Stores:

- Attempt
- Question
- Student response
- Correctness
- Awarded points
- Auto/teacher grading source
- Answer timestamp

A database unique constraint allows one answer row per question in an attempt.

## 6.6 Live rooms

### `roster_live_rooms`

Stores public live-room state:

- Code
- Teacher
- Title
- Mode
- Status
- Current question index
- Participant count
- Reveal state
- Open-join state
- Public questions
- Settings

### `roster_live_room_keys`

Stores answer keys and is restricted to the teacher.

### `roster_live_participants`

Stores:

- Room
- Student profile if authenticated
- Email
- Display name
- Responses
- Score
- Joined/left state

Later migrations add departure tracking for active participant calculations.

### `roster_live_reports`

Stores the final JSON report for an ended live room.

## 6.7 Classroom subjects and tasks

### `subject_enrollments`

Links subject folders to student emails.

### `subject_materials`

Stores subject resources, URLs, descriptions, and file names.

### `classroom_tasks`

Stores task instructions, attachments, due dates, points, and audience.

### `task_submissions`

Stores:

- Student response text
- Submission URL
- File name
- Grade
- Feedback
- Status
- Submission/grading timestamps

---

## 7. Core API and Database Workflows

## 7.1 Authentication: teacher

**UI action:** Teacher signs in or signs up.

**Frontend:** `TeacherAuthPage` calls Supabase Auth or `/api/auth/teacher/*` endpoints.

**Server/database:**

- Supabase Auth verifies identity.
- `users_profile` is resolved or created.
- The server verifies that the profile role is `teacher`.
- `/api/auth/me` returns the normalized user profile.

**App result:** `AuthContext` stores the Roster token and user object. `ProtectedRoute` grants `/teacher` access.

## 7.2 Authentication: student OTP

**UI action:** Student enters email and OTP.

**Flow:**

1. Frontend calls `/api/auth/student/request-otp`.
2. Server generates a challenge and OTP.
3. Mailer sends the verification code.
4. Frontend submits email, code, display name, and challenge token.
5. Server verifies OTP and creates or resolves the student profile.
6. Roster activates matching pending entries.
7. `/api/auth/me` exposes the student session.

**App result:** Student dashboard access and assignment visibility.

## 7.3 Library loading

**UI action:** Teacher opens Library, Students, Groups, Assignments, Rooms, or Reports.

**Frontend:** `loadAll()` in `TeacherWorkspacePage` requests:

- `/api/library`
- `/api/roster`
- `/api/assignments`
- `/api/rooms`

**Database:** Supabase queries owner-specific folders, quizzes, entries, groups, assignments, and live rooms.

**App result:** Workspace state is updated and the selected tab renders its records.

## 7.4 Publishing an assignment

**UI action:** Teacher selects Publish in assignment modal.

**Frontend:** Sends quiz ID, audience, due date, and settings.

**Database:**

1. Verifies the quiz belongs to the teacher.
2. Copies the mutable draft into a new `quiz_versions` row.
3. Copies questions into `questions`.
4. Inserts `assignments` with target data.
5. Attempts to send assignment notifications.

**App result:** The assignment becomes visible to matching students and is listed in teacher reports.

## 7.5 Starting and resuming an attempt

**UI action:** Student presses Start or Continue.

**Frontend:** POST `/api/attempts/start`.

**Database:**

1. Confirms the student role and profile.
2. Confirms roster/target audience membership.
3. Checks due date and attempt count.
4. Resumes an existing in-progress attempt or inserts a new attempt.
5. Loads public questions.
6. Loads saved answers.

**App result:** The runner renders question navigation, timer, and saved responses.

## 7.6 Saving an answer

**UI action:** Student changes an answer.

**Frontend:** Debounces one 500 ms PUT to `/api/attempts/:id/answer`.

**Database:** Calls `roster_save_assignment_answer`:

- Verifies the attempt belongs to the student.
- Verifies it is in progress.
- Limits response payload size.
- Verifies the question belongs to the attempt snapshot.
- Inserts or updates the answer.

**App result:** The UI shows saving, saved, or save-warning status.

## 7.7 Submitting an attempt

**UI action:** Student submits or timer expires.

**Frontend:** POST `/api/attempts/:id/submit`.

**Database:** Calls `roster_submit_assignment_attempt`:

- Verifies student ownership and active status.
- Grades MCQ, true/false, challenge, and short answers.
- Upserts answer records.
- Calculates earned points and max points.
- Calculates percentage.
- Marks submitted or late.

**App result:** Student is redirected to review if the attempt exists and is submitted.

## 7.8 Creating a live room

**UI action:** Teacher launches a live room.

**Frontend:** POST `/api/rooms` with quiz ID or quick-question content.

**Database:**

1. Reads the owner-verified quiz draft or quick question.
2. Creates public `roster_live_rooms.questions`.
3. Inserts protected `roster_live_room_keys.questions`.
4. Generates or accepts a room code.

**App result:** Teacher navigates to `/teacher/room/:code`.

## 7.9 Joining a live room

**UI action:** Student enters name and joins.

**Frontend:** POST `/api/rooms/:code/join`.

**Database:**

- Finds the room.
- Rejects ended rooms.
- Verifies open joining or roster membership.
- Creates or resumes a participant row.
- Saves the participant ID in browser local storage.

**App result:** Student receives public room state and connects to Realtime.

## 7.10 Submitting a live-room answer

**UI action:** Student chooses or enters a response.

**Frontend:** POST `/api/rooms/:code/answer`.

**Database:** Calls `roster_submit_live_answer`:

- Verifies the room is active.
- Verifies participant identity.
- Locks repeated answers.
- Enforces current question in teacher-paced mode.
- Enforces sequential question answers in student-paced mode.
- Saves the response JSON.

**App result:** Teacher room state and participant scores update through Realtime or polling.

## 7.11 Ending a live room

**UI action:** Teacher ends the room.

**Frontend:** POST `/api/rooms/:code/end`.

**Database:**

- Sets room status to `ended`.
- Builds the report payload.
- Saves participant scores.
- Upserts `roster_live_reports`.

**App result:** The live room is closed and results appear in Reports.

---

## 8. Security and Access Model

## 8.1 Browser route protection

`ProtectedRoute` prevents normal UI access based on:

- Missing session
- Student role
- Teacher role

This is useful for navigation but not the complete security boundary.

## 8.2 API role checks

Teacher endpoints use role middleware or Supabase profile checks. Student assignment endpoints verify student ownership and roster targeting.

## 8.3 Database RLS

The Supabase migrations enable Row Level Security for:

- Live rooms
- Live-room answer keys
- Live participants
- Live reports
- Workspace collaborators/transfers
- Subjects, materials, tasks, and submissions
- Assignment-related records

Answer keys are restricted to the owning teacher. Student assignment questions use a secure function that omits answers until a submitted attempt permits reveal.

## 8.4 Snapshot isolation

Publishing an assignment creates immutable quiz-version and question records rather than assigning the mutable `quizzes.draft_questions` JSON directly.

## 8.5 Main security boundaries

- Teacher-only data ownership checks
- Student-only attempt actions
- Roster-targeted assignment visibility
- Answer-key separation
- OTP or Supabase authentication
- Single active attempt constraints
- Participant identity checks
- RLS policies and protected SQL RPCs

## 8.6 Security cautions

The repository README explicitly warns that production deployments should use authenticated backend authorization and properly configured database policies rather than relying only on browser checks.

Email OTP implementation, secrets, migrations, RLS, and server environment configuration must therefore be reviewed before production use.

---

## 9. Deployment and Runtime Modes

## 9.1 Primary hosted mode

When Supabase environment variables are configured:

- React uses the Supabase JS client.
- Shared data is read and written in Supabase PostgreSQL.
- Auth can use Supabase/Google sessions.
- Live rooms use Realtime and protected RPCs.
- Server/API endpoints handle OTP, mail, or session exchange where needed.

## 9.2 Express/local mode

The Express server provides:

- Session-token authentication
- Local JSON or in-memory state fallback
- Roster and quiz API routes
- Assignment and live-room routes
- Mailer status and delivery
- OTP/password flows
- CSV report export

This mode is useful for local development or environments where Supabase is not configured.

## 9.3 Browser workspace fallback

`workspaceStore.js` intercepts selected `/api` requests and uses browser/local state or a direct Supabase client. This makes the frontend usable in development and supports direct browser-to-Supabase operations.

It is not a replacement for server-side authorization or a durable multi-user backend in production.

## 9.4 Hosting support

The repository includes configuration for:

- Vite development and builds
- Cloudflare Pages
- Cloudflare Pages Functions
- Vercel
- Node/Express
- Supabase migrations

---

## 10. Advantages and Benefits

## 10.1 Academic value

- Combines quiz creation, assignments, live teaching, and reporting.
- Supports both timed tests and real-time classroom interaction.
- Uses roster-gated access instead of exposing work to every signed-in account.
- Gives teachers repeatable, reusable quiz libraries.
- Lets published assignments remain stable even when draft quizzes change.
- Gives students a consolidated dashboard for subjects, work, results, and live rooms.

## 10.2 Operational value

- Centralizes teacher and student management.
- Supports individual, group, whole-roster, and subject audiences.
- Provides bulk roster and quiz import workflows.
- Supports progress saving and attempt resume.
- Calculates score, max score, percentage, and late status automatically.
- Provides CSV export and teacher grade override.
- Uses real-time room updates with polling fallback.

## 10.3 Technical value

- Clear separation of React presentation, API client, database, and server logic.
- PostgreSQL constraints and RLS add multi-tenant protection.
- Supabase RPC functions centralize grading and room identity rules.
- The Express fallback allows local development and API testing.
- The workspace structure is suitable for deployment across several static/serverless hosting environments.
- The document-based quiz draft plus immutable snapshot model makes assignment versions predictable.

## 10.4 User experience value

- Teacher and student portals are visually separate.
- Room codes and QR links simplify live join.
- Dashboards show status rather than exposing raw database records.
- Timers, save states, question navigation, and status badges provide clear progress feedback.
- Responsive layouts and a theme provider support multiple screen sizes and display preferences.

---

## 11. Limitations and Constraints

## 11.1 Data and infrastructure limits

- Supabase configuration is required for durable shared PostgreSQL storage and Realtime.
- Browser/local fallback data is not as strong a multi-user or multi-device source of truth.
- Some migrations may need to be applied in exact order manually in Supabase.
- Large live rooms or large reports depend on database, Realtime, network, and polling limits.
- The participant, report, and attempt queries include bounded limits in some UI flows, such as 50 rooms and 200 assignments.

## 11.2 Product and workflow limits

- The code supports MCQ, true/false, short answer, and challenge questions, but not every extended assessment format.
- File uploads are represented mainly as compressed or data-URL-style values in task submissions; no complete file-storage subsystem is documented in the core migration set.
- The application may need external object storage or signed uploads for large files and durable file management.
- Assignment override support exists, but the UI and server consistency may depend on migration and API deployment state.
- Workspace transfer is valid for 24 hours and requires both OTP verification steps.

## 11.3 Live-room limits

- Anonymous joining depends on `open_join` and public room settings.
- Browser participant identity is also protected by local participant IDs, so clearing browser storage can affect guest resume behavior.
- Realtime updates depend on Supabase publication and channel configuration.
- The fallback polling interval is slower than live subscriptions.
- Live room answer and report logic can differ slightly between Express and Supabase implementations.
- Opening or ending rooms from stale browser state can result in temporary UI mismatch until state refresh succeeds.

## 11.4 Authentication and security limits

- The README identifies browser-only checks and RLS correctness as production concerns.
- Email/password, OTP, Google OAuth, and Express session paths must all be configured consistently.
- OTP delivery depends on mail configuration.
- Supabase anon keys are expected to be browser-public; privileged secrets must remain server-side.
- Session caching may briefly display a cached user while `/api/auth/me` refreshes or rejects it.

## 11.5 Assessment limits

- Short-answer matching has configurable matching concepts, but challenge/checking behavior depends on question type and database implementation.
- Automated grading is strongest for MCQ, true/false, arrays, and normalized short answers.
- Subjective/free-form grading requires manual override or teacher workflow; it is not a general AI grading system.
- Shuffle behavior, saved progress, pass marks, and reveal settings depend on assignment data being provided consistently.
- A timer based on the browser and server timestamps can be affected by clock changes or network interruption; database/server validation remains important.

## 11.6 Reporting limits

- Reports summarize stored attempts and live-room payloads; they do not replace an external learning analytics warehouse.
- CSV export and browser downloads depend on the active server mode.
- Real-time report updates require refresh or Realtime state in each relevant view.
- Report detail is bounded in some queries by attempt limits and may not display every historical row in an extremely large workspace.

---

## 12. What Roster Delivers End to End

Roster delivers a complete teacher-to-student academic loop:

1. A teacher creates an account.
2. The teacher builds a nested quiz library.
3. The teacher imports or adds students and organizes groups.
4. The teacher publishes a roster-targeted quiz assignment or launches a live room.
5. The published assignment freezes a quiz snapshot.
6. The student receives or discovers the assignment.
7. The student starts or resumes the attempt.
8. Responses are saved progressively.
9. The submission is graded by database logic.
10. The student receives a result and optional answer review.
11. The teacher views reports and overrides grades when required.
12. Live rooms provide another real-time path for instruction, immediate participation, and score reporting.
13. Subjects and tasks add continuing classroom, material, and submission workflows outside individual quizzes.

The final result is a self-contained assessment and classroom workspace in which teacher content, student identity, roster access, quiz versions, attempts, live participation, grades, and reports are linked through PostgreSQL records and enforced by application/API and database rules.
