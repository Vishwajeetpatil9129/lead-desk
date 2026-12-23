-- Restore legacy notes without overwriting newer content.
UPDATE notes SET content = body WHERE content IS NULL;