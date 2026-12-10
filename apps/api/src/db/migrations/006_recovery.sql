-- Getting deleted data back (, gaps G1 and G2).

-- G1: who deleted a contact, and whether it was merged into another one (a merged duplicate is not offered for restore:
-- its appointments, files and history already moved to the contact it was merged into).
ALTER TABLE contacts ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE contacts ADD COLUMN merged_into uuid REFERENCES contacts(id) ON DELETE SET NULL;
-- Merges made before this column existed are recorded in the audit log ("merge", data.duplicateId).
UPDATE contacts d SET merged_into = a.entity_id::uuid
  FROM audit_log a
 WHERE a.action = 'merge' AND a.entity = 'contact' AND (a.data->>'duplicateId')::uuid = d.id AND d.merged_into IS NULL;

-- G2: deleting a file hides it for 30 days (like contacts) instead of erasing it at once.
ALTER TABLE files ADD COLUMN deleted_at timestamptz;
ALTER TABLE files ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
-- G2: when the second copy in the backups bucket was made (NULL = not copied yet; the nightly job retries).
ALTER TABLE files ADD COLUMN backed_up_at timestamptz;

CREATE INDEX files_deleted_at_idx ON files (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX files_not_backed_up_idx ON files (created_at) WHERE status = 'ready' AND backed_up_at IS NULL;
