# Roster assignment import format

Importing creates and publishes assignments immediately. Students enrolled in each selected subject are notified by email.

## JSON

Provide an `assignments` array. Each item supports `title`, `subject`, `task_kind` (`assignment` or `lab_task`), `instructions`, `max_points`, `due_at` (ISO timestamp or blank), `submission_type` (`any`, `file`, `text`, or `link`), and an optional `reference_url`. File attachments are uploaded separately when creating an assignment.

## CSV

Use one assignment per row with these headers:

`title,subject,task_kind,instructions,max_points,due_at,submission_type,reference_url`

Subject names must exactly match a top-level subject folder. If you start the import from inside a subject, rows with no subject can use that current subject. Quote fields containing commas or line breaks and double embedded quotes.
