CREATE TABLE check_ins (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES users (id),
  meal_id INTEGER NOT NULL REFERENCES meals (id),
  scanned_by INTEGER NOT NULL REFERENCES users (id),
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT check_ins_student_meal_unique UNIQUE (student_id, meal_id)
);
