-- Migration 0014:
-- Support operator-provisioned crew temporary passwords and credential update prompts
ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
