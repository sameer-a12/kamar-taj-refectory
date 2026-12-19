CREATE TABLE ledger (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type TEXT NOT NULL,
  actor_id INTEGER NOT NULL REFERENCES users (id),
  student_id INTEGER REFERENCES users (id),
  meal_id INTEGER REFERENCES meals (id),
  details JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ledger_event_type_check CHECK (
    event_type IN ('meal_created', 'choice_updated', 'preference_updated', 'check_in')
  )
);

CREATE FUNCTION ledger_refuse_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ledger is append-only';
END;
$$;

CREATE TRIGGER ledger_append_only
BEFORE UPDATE OR DELETE ON ledger
FOR EACH ROW EXECUTE FUNCTION ledger_refuse_change();
