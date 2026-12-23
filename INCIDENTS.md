# Lead Desk — Incident Report

## 1. Missing leads in the daily summary

### Reported Issue

Leads submitted late at night were reported missing from the
next morning's summary.

### Investigation

I traced how incoming leads are timestamped and how the daily
summary selects leads from the previous calendar day.

Leads are stored in UTC. However, the summary calculation in
`server/lib/digest.js` used inconsistent timezone handling.

I reproduced the issue by simulating a UTC server and inserting
six leads around the boundaries of an IST calendar day.

Only two of the four expected leads were returned.

### Root Cause

The `digestWindow()` function calculated the start of the day
using the server's local timezone, while the end explicitly
used IST.

On a UTC server, the summary window started at 05:30 AM IST,
excluding leads received between midnight and 05:29:59.999 AM.

The reproduced issue affected early-morning leads. Pre-midnight
leads were included correctly. The actual production timezone
could not be independently verified.

### Fix

Added an explicit `+05:30` offset to the start boundary so both
boundaries consistently represent the previous IST calendar day.

The existing UTC timestamp storage and SQL query remain unchanged.

### Regression Test

`test/digest.test.js`

The test uses a fixed clock and verifies that only leads belonging
to the previous IST calendar day are included in the summary.

### Verification

- Before the fix — 4 tests passed, 1 failed.
- After the fix — all 5 tests passed.
- Verified identical date boundaries under UTC and Asia/Kolkata.

## Incident 2 — Leads today counter unexpectedly resets to zero

### Reported symptom

The Leads today counter intermittently drops to zero
in production, while appearing to work correctly on
the developer's laptop.

### Root cause

The counter was maintained using in-memory variables
inside createApp().

In production, AWS Lambda runs multiple independent
application instances. Each instance maintained its own
counter, and newly created instances started at zero
regardless of the leads already stored in SQLite.

The dashboard could therefore receive different counts
depending on which instance handled the request.

The counter also checked for a date change only when
a new enquiry was submitted. This allowed yesterday's
count to remain visible after midnight.

### Fix

Removed the in-memory counter and manual reset logic
from server/app.js.

GET /api/stats now calculates the count directly from
the shared SQLite database using a single COUNT(*) query.

The query uses IST calendar-day boundaries converted to
UTC to match the existing timestamp storage. Today's
midnight is inclusive and tomorrow's midnight is exclusive.

The existing API response format remains unchanged.

### Regression tests

File: test/stats.test.js

1. Multiple API instances

   Two independent Express instances share the same
   SQLite database. A lead is submitted through the first
   instance, and both instances must return the same count.

2. Midnight rollover

   A lead is created immediately before IST midnight.
   The simulated clock advances to midnight without
   submitting another enquiry. The counter must return zero.

The existing test helper was minimally updated to allow
an optional shared database.

### Verification

Before the fix:
- Multiple instances: expected 1, received 0.
- Midnight rollover: expected 0, received 1.
- 5 tests passed, 2 failed.

After the fix:
- Both regression tests passed.
- All 7 tests passed under UTC and Asia/Kolkata.
- Existing application tests continued to pass.

## Issue 3 — Slow loading of the leads list

### Reported symptom

The leads list takes several seconds to load after
the number of leads grows to a few hundred.

### Root cause

The GET /api/leads endpoint suffered from an N+1
query problem.

After retrieving the visible leads, the application
executed an additional query for each assigned owner
and another query to count notes for every lead.

With 400 seeded leads, including 267 assigned leads,
the endpoint executed 669 database queries, including
the current user lookup.

The production database has approximately 10 ms of
network latency per query. Simulating this latency
reproduced a response time of approximately 6.93 seconds.

### Fix

Replaced the per-lead database queries with a single
SQL query using LEFT JOIN, GROUP BY and COUNT(notes.id).

LEFT JOIN preserves unassigned leads and leads without
notes. COUNT(notes.id) correctly returns zero when a
lead has no associated notes.

The existing access control conditions, response
structure and descending creation-date ordering
were preserved.

### Regression test

File: test/lead-list.test.js

The test counts database reads while requesting
two leads and then 400 leads.

It verifies that the number of database reads remains
constant as the dataset grows. It also checks owner
names, note counts and unassigned leads.

Query counts are used instead of execution-time
thresholds to keep the test reliable across different
machines and environments.

### Verification

Before the fix:
- 2 leads: 5 database reads.
- 400 test leads: 668 database reads.
- 400 seeded leads: 669 database reads.
- 7 tests passed, 1 failed.

After the fix:
- 2 leads: 2 database reads.
- 400 test leads: 2 database reads.
- 400 seeded leads: 2 database reads.
- All 8 tests passed.

Complete API responses were identical before and
after the optimization for all five seeded users.

### Additional observation

Both manager accounts could already access all 400
seeded leads despite the team-only rule described in
server/lib/access.js. This existing behaviour was
preserved as part of the performance optimization.

## 4. Managers could access leads from other teams

### Reported Issue

A Sales manager reported being able to view leads belonging
to the Accounts team.

### Investigation

While investigating the previous performance issue, I noticed
that both managers could access leads across teams.

I reviewed the authorization logic in `server/lib/access.js`
and traced how permissions were applied across the lead-related
API endpoints.

The investigation also revealed that individual lead details
and note creation did not enforce team and ownership restrictions.

### Root Cause

The `leadScope()` function treated managers and administrators
equally, granting both unrestricted access to leads.

Additionally, the lead details and note creation endpoints
retrieved leads using only their IDs without applying the
existing authorization rules.

### Fix

Updated `leadScope()` to enforce the following permissions:

- Admins can access all leads.
- Managers can access leads belonging to their own team.
- Members can access leads within their team that are assigned
  to them or unassigned.

Added a shared `findVisibleLead()` helper to enforce the same
permissions when retrieving lead details and creating notes.

Inaccessible leads return HTTP 404, consistent with the
existing behaviour for missing leads.

The previous lead-list performance optimization was preserved.

### Regression Test

`test/access.test.js`

Added 18 regression tests covering six users across three
operations:

- Listing permitted leads.
- Accessing individual lead details and notes.
- Creating notes on permitted leads.

The tests also verify that unauthorized requests cannot
create records in the notes table.

### Verification

Before the fix:
- 14 tests passed.
- 12 tests failed.

After the fix:
- All 26 tests passed.
- Unauthorized lead access and note creation were prevented
  in the regression tests.
- Existing functionality and performance tests continued
  to pass.

  ## Issue 5 — Existing notes appear empty after migration

### Reported symptom

After the latest database migration, existing notes
appeared empty when viewing lead details.

### Root cause

Migration 003 introduced a new content column to
replace the existing body column.

The backfill statement used WHERE content IS NOT NULL.
Existing records had NULL content immediately after
the column was added, so none of their original note
text was copied.

The API retrieved content as text, causing existing
notes to appear empty despite the original text
remaining available in body.

The seed script also inserted notes using only the
body column, creating the same problem in freshly
seeded databases.

### Fix

Added a corrective migration,
004_backfill_notes_content.sql, to copy body into
content only where content IS NULL.

This preserves existing valid content and retains
the original body values.

Previously applied migrations 001 through 003 were
left unchanged.

Updated the seed script to populate both body and
content consistently with the note creation API.

### Regression tests

File: test/notes-migration.test.js

The upgrade test applies migrations 001 and 002,
inserts a historical note, applies migration 003,
and then applies any remaining migrations.

It verifies that historical text is restored in the
database and returned correctly by the API.

It also verifies that existing edited content is
preserved when it differs from the original body.

A second test creates a freshly seeded database and
verifies that seeded notes contain readable text
in both the database and API response.

### Verification

Before the fix, both migration-related regression
tests failed.

After the fix, all 28 tests passed.

A temporary existing database containing 399 affected
notes was upgraded successfully.

- Total notes before migration: 399
- Total notes after migration: 399
- Missing content before migration: 399
- Missing content after migration: 0

Running the migration command again reported
"Nothing to apply".

### Deployment

Back up the existing database and run npm run migrate.
No database deletion or reseeding is required.

## 6. Duplicate leads and thank-you emails

### Reported Issue

Some customers received multiple thank-you messages and
their enquiries appeared more than once in the leads list.

### Investigation

I traced the enquiry submission flow from the React form
through the API, database insertion and email generation.

The frontend already generated a submission ID for each
enquiry. However, the backend did not enforce uniqueness
using this identifier.

Repeated and concurrent submissions were reproduced using
both single and multiple API instances sharing a database.

### Root Cause

The API processed every request independently and queued
the thank-you email before inserting the lead.

There was no database-level duplicate prevention or atomic
transaction covering both operations.

As a result, retries and simultaneous submissions could
create multiple leads and multiple emails.

### Fix

Added migration 005_submission_ids.sql to index submission
IDs and prevent repeated non-null IDs through a database
trigger.

Existing duplicate records and their associated notes are
preserved.

The submission endpoint now uses a SQLite transaction to
insert the lead and queue its thank-you message together.

Repeated submissions return the existing lead ID without
creating another lead or email.

If email queue insertion fails, the transaction rolls back,
allowing the submission to be retried safely.

A SQLite busy timeout handles brief write contention between
database connections.

### Regression Tests

`test/submissions.test.js`

Seven regression tests cover:

- Retrying a successful submission.
- Concurrent submissions on one API instance.
- Concurrent submissions across multiple API instances.
- Separate enquiries with different submission IDs.
- Requests without submission IDs.
- Preservation of historical duplicates and associated notes.
- Transaction rollback and recovery after email queue failure.

### Verification

The original three duplicate submission regression tests
failed before the fix.

Additional tests were introduced to verify migration safety
and recovery from email queue failures.

After implementation, all 35 tests passed locally.

### Production Considerations

The supplied application simulates email delivery through
a SQLite outbox table.

The transaction ensures that a successfully created lead and
its queued thank-you message are committed together.

An external email provider would require an outbox dispatcher
and appropriate delivery idempotency to handle delivery retries.

Requests without submission IDs remain independent to preserve
backward compatibility. Such requests cannot be deduplicated
using the submission ID mechanism.