-- Keep historical duplicates and their notes.
-- Block new repeats at insert time.

CREATE INDEX leads_submission_id
ON leads(submission_id);

CREATE TRIGGER prevent_duplicate_submission
BEFORE INSERT ON leads
WHEN NEW.submission_id IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM leads
    WHERE submission_id = NEW.submission_id
  )
BEGIN
  SELECT RAISE(IGNORE);
END;