CREATE TABLE IF NOT EXISTS sitmap_records (
  store_name text NOT NULL,
  record_id text NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_name, record_id)
);

CREATE INDEX IF NOT EXISTS sitmap_records_updated_at_idx
  ON sitmap_records (updated_at);

CREATE TABLE IF NOT EXISTS reports (
  id text PRIMARY KEY,
  current_revision integer NOT NULL CHECK (current_revision > 0),
  status text NOT NULL CHECK (status IN ('pending', 'published')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS report_revisions (
  report_id text NOT NULL REFERENCES reports (id) ON DELETE RESTRICT,
  revision integer NOT NULL CHECK (revision > 0),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  reason text,
  PRIMARY KEY (report_id, revision)
);

CREATE OR REPLACE FUNCTION sitmap_reject_immutable_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; rows cannot be updated or deleted', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END;
$$;

DROP TRIGGER IF EXISTS report_revisions_are_immutable ON report_revisions;
CREATE TRIGGER report_revisions_are_immutable
  BEFORE UPDATE OR DELETE ON report_revisions
  FOR EACH ROW EXECUTE FUNCTION sitmap_reject_immutable_change();

CREATE TABLE IF NOT EXISTS report_approvals (
  report_id text NOT NULL,
  revision integer NOT NULL,
  assessment_version integer NOT NULL CHECK (assessment_version > 0),
  approved_by text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, assessment_version),
  FOREIGN KEY (report_id, revision)
    REFERENCES report_revisions (report_id, revision) ON DELETE RESTRICT
);
