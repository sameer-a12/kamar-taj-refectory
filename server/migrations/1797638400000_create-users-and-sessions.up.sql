CREATE TABLE users (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username TEXT NOT NULL,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  dietary_pref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_username_unique UNIQUE (username),
  CONSTRAINT users_role_check CHECK (role IN ('student', 'staff', 'admin')),
  CONSTRAINT users_dietary_pref_check CHECK (dietary_pref IN ('veg', 'non_veg')),
  CONSTRAINT users_student_has_pref_check CHECK (role <> 'student' OR dietary_pref IS NOT NULL)
);

CREATE TABLE session (
  sid VARCHAR NOT NULL,
  sess JSON NOT NULL,
  expire TIMESTAMPTZ NOT NULL,
  CONSTRAINT session_pkey PRIMARY KEY (sid)
);

CREATE INDEX session_expire_idx ON session (expire);
