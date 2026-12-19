CREATE TABLE meals (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  meal_date DATE NOT NULL,
  meal_type TEXT NOT NULL,
  serve_start TIMESTAMPTZ NOT NULL,
  serve_end TIMESTAMPTZ NOT NULL,
  cutoff_at TIMESTAMPTZ NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT meals_type_check CHECK (meal_type IN ('breakfast', 'lunch', 'dinner')),
  CONSTRAINT meals_serve_window_check CHECK (serve_end > serve_start),
  CONSTRAINT meals_cutoff_check CHECK (cutoff_at < serve_start),
  CONSTRAINT meals_date_type_unique UNIQUE (meal_date, meal_type)
);

CREATE TABLE meal_choices (
  student_id INTEGER NOT NULL REFERENCES users (id),
  meal_id INTEGER NOT NULL REFERENCES meals (id),
  opted_in BOOLEAN NOT NULL,
  dietary_pref TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT meal_choices_pkey PRIMARY KEY (student_id, meal_id),
  CONSTRAINT meal_choices_dietary_pref_check CHECK (dietary_pref IN ('veg', 'non_veg'))
);
