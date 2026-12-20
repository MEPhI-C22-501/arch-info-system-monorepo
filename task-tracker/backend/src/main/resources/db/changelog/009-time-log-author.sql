-- Older clients stored the authenticated author in external_user_id.
-- NULL retains that meaning for pre-migration rows and rolling upgrades.
ALTER TABLE time_log_entry ADD COLUMN author_external_id text;
