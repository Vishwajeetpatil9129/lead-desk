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