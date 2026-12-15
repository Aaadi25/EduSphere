-- 002_assessment: versioned assessments, attempts, assignments, rubric grading, certificates
CREATE TABLE assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  after_lesson_id uuid REFERENCES lessons(id),       -- gating lesson; NULL = all lessons
  title text NOT NULL,
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
  time_limit_sec integer NOT NULL DEFAULT 600 CHECK (time_limit_sec BETWEEN 30 AND 14400),
  pass_percent integer NOT NULL DEFAULT 60 CHECK (pass_percent BETWEEN 0 AND 100),
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- immutable content versions: questions incl. answer key (never sent to learners)
CREATE TABLE assessment_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  version integer NOT NULL,
  questions jsonb NOT NULL,
  change_note text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, version)
);
ALTER TABLE assessments ADD COLUMN current_version_id uuid REFERENCES assessment_versions(id);

CREATE TABLE attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  version_id uuid NOT NULL REFERENCES assessment_versions(id),
  user_id uuid NOT NULL REFERENCES users(id),
  enrollment_id uuid NOT NULL REFERENCES enrollments(id),
  attempt_no integer NOT NULL CHECK (attempt_no >= 1),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','graded','expired')),
  started_at timestamptz NOT NULL DEFAULT now(),
  deadline_at timestamptz NOT NULL,
  submitted_at timestamptz,
  answers jsonb,
  score numeric(8,2),
  max_score numeric(8,2),
  passed boolean,
  submit_key text,
  UNIQUE (assessment_id, user_id, attempt_no)
);
-- at most one open attempt per learner per assessment (concurrency guard)
CREATE UNIQUE INDEX attempts_one_open ON attempts(assessment_id, user_id) WHERE status = 'in_progress';
CREATE UNIQUE INDEX attempts_submit_key ON attempts(user_id, submit_key) WHERE submit_key IS NOT NULL;

CREATE TABLE assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  rubric jsonb NOT NULL,                 -- [{id, criterion, max}]
  pass_percent integer NOT NULL DEFAULT 50 CHECK (pass_percent BETWEEN 0 AND 100),
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  enrollment_id uuid NOT NULL REFERENCES enrollments(id),
  text_answer text NOT NULL DEFAULT '',
  file_key text,
  idempotency_key text NOT NULL,
  late boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','graded')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX submissions_assignment_idx ON submissions(assignment_id, status);

CREATE TABLE rubric_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  grader_id uuid NOT NULL REFERENCES users(id),
  scores jsonb NOT NULL,
  total numeric(8,2) NOT NULL,
  max_total numeric(8,2) NOT NULL,
  feedback text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT 'initial',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, revision)
);

CREATE TABLE certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL UNIQUE REFERENCES enrollments(id),  -- idempotent issuance
  user_id uuid NOT NULL REFERENCES users(id),
  course_id uuid NOT NULL REFERENCES courses(id),
  serial text NOT NULL UNIQUE,
  data jsonb NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoke_reason text
);
