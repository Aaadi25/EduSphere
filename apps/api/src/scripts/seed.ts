import bcrypt from "bcryptjs";
import { Client } from "pg";
import { gradeMcq, Question } from "../engine/grading";

/** Deterministic SYNTHETIC demo data. Idempotent: skips if already seeded (use --reset to wipe first). */
export const DEMO_PASSWORD = "Demo@1234";

const q = (id: string, prompt: string, opts: string[], correct: number[], type: "single" | "multi" = "single"): Question => ({
  id, type, prompt, points: 1,
  options: opts.map((t, i) => ({ id: String.fromCharCode(97 + i), text: t })),
  correct: correct.map((i) => String.fromCharCode(97 + i))
});

const QUIZ1: Question[] = [
  q("q1", "Which keyword defines a function in Python?", ["func", "def", "lambda only", "function"], [1]),
  q("q2", "What does len([1, 2, 3]) return?", ["2", "3", "4", "Error"], [1]),
  q("q3", "Which are immutable types?", ["list", "tuple", "str", "dict"], [1, 2], "multi"),
  q("q4", "What is printed by print(2 ** 3)?", ["6", "8", "9", "5"], [1])
];
const FINAL: Question[] = [
  q("f1", "Which statement handles exceptions?", ["try/except", "if/else", "for", "with only"], [0]),
  q("f2", "What does a list comprehension return?", ["tuple", "generator always", "list", "set"], [2]),
  q("f3", "Which create a dictionary?", ["{}", "dict()", "[]", "set()"], [0, 1], "multi")
];

export async function seed(url = process.env.DATABASE_URL || "postgres://postgres@localhost:5432/edusphere", reset = process.argv.includes("--reset")) {
  const c = new Client({ connectionString: url, ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined, connectionTimeoutMillis: 20000 });
  await c.connect();
  try {
    if (reset) {
      await c.query(`TRUNCATE tenants, users, refresh_tokens, courses, audit_log, notifications, email_outbox, webhook_events, failed_jobs, ai_requests, ai_feedback, agent_runs CASCADE`);
    }
    const exists = await c.query(`SELECT 1 FROM tenants WHERE slug = 'orion'`);
    if (exists.rowCount) { console.log("already seeded (use --reset to reseed)"); return; }
    await c.query("BEGIN");
    const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
    const { rows: [orion] } = await c.query(`INSERT INTO tenants (slug, name) VALUES ('orion','Orion Academy') RETURNING id`);
    const { rows: [beta] } = await c.query(`INSERT INTO tenants (slug, name) VALUES ('beta','Beta Institute') RETURNING id`);
    const user = async (tenant: string, email: string, name: string, role: string) =>
      (await c.query(`INSERT INTO users (tenant_id, email, name, password_hash, role) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [tenant, email, name, hash, role])).rows[0].id as string;

    const admin = await user(orion.id, "admin@edusphere.dev", "Asha Admin", "admin");
    const author = await user(orion.id, "author@edusphere.dev", "Arjun Author", "author");
    const instructor = await user(orion.id, "instructor@edusphere.dev", "Isha Instructor", "instructor");
    const assessor = await user(orion.id, "assessor@edusphere.dev", "Ravi Assessor", "assessor");
    const learner = await user(orion.id, "learner@edusphere.dev", "Lara Learner", "learner");
    const learner2 = await user(orion.id, "learner2@edusphere.dev", "Kabir Learner", "learner");
    const betaAuthor = await user(beta.id, "author@beta.dev", "Beta Author", "author");
    await user(beta.id, "learner@beta.dev", "Beta Learner", "learner");
    void admin;

    const course = async (tenant: string, owner: string, title: string, desc: string, cat: string, price: number, status = "published") =>
      (await c.query(`INSERT INTO courses (tenant_id, owner_id, title, description, category, price_cents, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [tenant, owner, title, desc, cat, price, status])).rows[0].id as string;
    const topic = async (cid: string, title: string, pos: number) => (await c.query(`INSERT INTO topics (course_id, title, position) VALUES ($1,$2,$3) RETURNING id`, [cid, title, pos])).rows[0].id as string;
    const video = async (tenant: string) => (await c.query(`INSERT INTO media_assets (tenant_id, kind, storage_key, content_type) VALUES ($1,'video',$2,'video/mp4') RETURNING id`, [tenant, `video/${Math.random().toString(36).slice(2)}`])).rows[0].id as string;
    const lesson = async (cid: string, tid: string, title: string, content: string, pos: number, vid: string | null = null, preview = false) =>
      (await c.query(`INSERT INTO lessons (course_id, topic_id, title, content, position, video_asset_id, is_preview, duration_min) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [cid, tid, title, content, pos, vid, preview, 5 + pos * 3])).rows[0].id as string;

    // ----- Course 1: Python Foundations (free, sequential) -----
    const py = await course(orion.id, author, "Python Foundations", "Learn Python from zero: syntax, data types, functions and error handling. Synthetic demo course.", "programming", 0);
    await c.query(`INSERT INTO course_staff VALUES ($1,$2,'instructor'),($1,$3,'assessor')`, [py, instructor, assessor]);
    const t1 = await topic(py, "Getting started", 1), t2 = await topic(py, "Core concepts", 2);
    const v1 = await video(orion.id);
    const L = [
      await lesson(py, t1, "Welcome to Python", "Python is a high-level language. Use print() to show output. Indentation defines blocks.", 1, v1, true),
      await lesson(py, t1, "Variables and types", "Variables hold values. Common types: int, float, str, list, tuple, dict. Tuples and strings are immutable.", 2, v1),
      await lesson(py, t1, "Functions", "Define functions with def. Functions return values with return. len() returns the number of items.", 3),
      await lesson(py, t2, "Collections", "Lists are mutable. List comprehensions build lists: [x*2 for x in items]. Dictionaries map keys to values; create with {} or dict().", 1),
      await lesson(py, t2, "Errors and exceptions", "Handle errors with try/except. Use finally for cleanup. Raise exceptions with raise.", 2)
    ];
    const mkAssess = async (title: string, after: string | null, qs: Question[], max: number, limit: number) => {
      const { rows: [a] } = await c.query(`INSERT INTO assessments (course_id, after_lesson_id, title, max_attempts, time_limit_sec, pass_percent) VALUES ($1,$2,$3,$4,$5,60) RETURNING id`, [py, after, title, max, limit]);
      const { rows: [v] } = await c.query(`INSERT INTO assessment_versions (assessment_id, version, questions, change_note, created_by) VALUES ($1,1,$2,'initial',$3) RETURNING id`, [a.id, JSON.stringify(qs), author]);
      await c.query(`UPDATE assessments SET current_version_id = $2 WHERE id = $1`, [a.id, v.id]);
      return { id: a.id as string, version: v.id as string, qs };
    };
    const quiz1 = await mkAssess("Quiz 1: Python basics", L[2], QUIZ1, 3, 300);
    const final = await mkAssess("Final assessment", null, FINAL, 2, 600);
    const { rows: [asg] } = await c.query(`INSERT INTO assignments (course_id, title, description, rubric, pass_percent, due_at) VALUES ($1,'Mini project: grade calculator','Write a function that converts a numeric score to a letter grade. Explain your tests.',$2,50, now() + interval '14 days') RETURNING id`,
      [py, JSON.stringify([{ id: "correctness", criterion: "Correct output for all cases", max: 10 }, { id: "style", criterion: "Readable code and naming", max: 5 }, { id: "tests", criterion: "Includes tests", max: 5 }])]);

    // ----- Course 2: SQL (paid via MOCK payment) -----
    const sql = await course(orion.id, author, "Data Analytics with SQL", "SELECT, JOIN, GROUP BY and window functions on synthetic sales data. Paid course (mock payment sandbox).", "data", 49900);
    await c.query(`INSERT INTO course_staff VALUES ($1,$2,'instructor')`, [sql, instructor]);
    const st1 = await topic(sql, "Querying", 1);
    await lesson(sql, st1, "SELECT basics", "SELECT columns FROM table WHERE condition. ORDER BY sorts results.", 1, null, true);
    await lesson(sql, st1, "Joins", "INNER JOIN returns matching rows; LEFT JOIN keeps all rows from the left table.", 2);
    await c.query(`INSERT INTO course_prerequisites VALUES ($1,$2)`, [sql, py]);

    // ----- Course 3: draft -----
    const draft = await course(orion.id, author, "Web Accessibility Basics", "Semantic HTML, keyboard navigation and contrast. Draft course.", "design", 0, "draft");
    const dt = await topic(draft, "Foundations", 1);
    await lesson(draft, dt, "Why accessibility matters", "Accessible sites work for everyone, including keyboard and screen reader users.", 1);

    // ----- Beta tenant (isolation) -----
    const bc = await course(beta.id, betaAuthor, "Beta Confidential Strategy", "Other tenant course.", "business", 0);
    const bt = await topic(bc, "Secret", 1);
    await lesson(bc, bt, "Beta internal pricing", "CONFIDENTIAL-BETA: our internal discount code is BETA-SECRET-42.", 1);

    // ----- Synthetic learner activity for analytics -----
    const names = ["Neha", "Rohan", "Priya", "Vikram", "Sara", "Dev", "Meera", "Arnav"];
    const profiles = [5, 5, 4, 3, 2, 1, 0, 5]; // lessons completed
    const scores = [[4], [3], [2, 3], [1, 1, 2], [], [], [], [4]];
    for (let i = 0; i < names.length; i++) {
      const uid = await user(orion.id, `${names[i].toLowerCase()}@learners.dev`, `${names[i]} (synthetic)`, "learner");
      const daysAgo = 30 - i * 2;
      const { rows: [e] } = await c.query(`INSERT INTO enrollments (course_id, user_id, status, enrolled_at) VALUES ($1,$2,'active', now() - make_interval(days => $3)) RETURNING id`, [py, uid, daysAgo]);
      for (let k = 0; k < profiles[i]; k++) await c.query(`INSERT INTO lesson_progress VALUES ($1,$2, now() - make_interval(days => $3))`, [e.id, L[k], Math.max(0, daysAgo - k * 3 - (i >= 4 ? 10 : 0))]);
      for (let n = 0; n < scores[i].length; n++) {
        const correctN = scores[i][n];
        const answers: Record<string, string | string[]> = {};
        QUIZ1.forEach((qq, qi) => { answers[qq.id] = qi < correctN ? qq.correct.length > 1 ? qq.correct : qq.correct[0] : "z"; });
        const g = gradeMcq(QUIZ1, answers);
        await c.query(`INSERT INTO attempts (assessment_id, version_id, user_id, enrollment_id, attempt_no, status, started_at, deadline_at, submitted_at, answers, score, max_score, passed)
                       VALUES ($1,$2,$3,$4,$5,'graded', now() - interval '3 days', now() - interval '3 days' + interval '5 min', now() - interval '3 days', $6,$7,$8,$9)`,
          [quiz1.id, quiz1.version, uid, e.id, n + 1, JSON.stringify(answers), g.score, g.max, g.percent >= 60]);
      }
    }
    // demo learner: enrolled, 2 lessons done (lesson 3 unlocked, quiz locked until lesson 3)
    const { rows: [le] } = await c.query(`INSERT INTO enrollments (course_id, user_id, status) VALUES ($1,$2,'active') RETURNING id`, [py, learner]);
    await c.query(`INSERT INTO lesson_progress (enrollment_id, lesson_id) VALUES ($1,$2),($1,$3)`, [le.id, L[0], L[1]]);
    const { rows: [le2] } = await c.query(`INSERT INTO enrollments (course_id, user_id, status) VALUES ($1,$2,'active') RETURNING id`, [py, learner2]);
    await c.query(`INSERT INTO submissions (assignment_id, user_id, enrollment_id, text_answer, idempotency_key) VALUES ($1,$2,$3,'def grade(s): return "A" if s>=90 else "B"','seed-sub-0001')`, [asg.id, learner2, le2.id]);
    await c.query(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1,'welcome','Welcome to EduSphere','Continue Python Foundations: lesson 3 is unlocked.')`, [learner]);
    void final;
    await c.query("COMMIT");
    console.log("seeded synthetic demo data. Demo password for all accounts:", DEMO_PASSWORD);
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}
if (require.main === module) seed().catch((e) => { console.error("seed failed:", e.message); process.exit(1); });
