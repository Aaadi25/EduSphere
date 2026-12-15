# Submission description

EduSphere is a multi-tenant learning management, course authoring and assessment platform built with Next.js 16, Express 5, FastAPI and
PostgreSQL + pgvector. Learners enroll (free or via a mock payment sandbox), progress through sequentially unlocked lessons with signed
video playback, take timed quizzes graded deterministically on the server, submit assignments graded with versioned rubric revisions, and
receive verifiable, idempotently issued certificates. Authors build versioned courses and assessments with full change history; instructors
see transparent at-risk analytics and run a human-approved AI outreach agent; every learner has a grounded, citation-based study assistant
that never crosses tenant, role or enrollment boundaries.

The capstone requirement is proven by 22 automated tests: learners cannot unlock lessons, exceed attempt limits, alter grades or obtain
certificates by manipulating the browser or calling the API directly, including under concurrent and duplicate requests.
Test results: API 67/67, Web 10/10, Python 47/47, AI evaluation 15/15 cases with all thresholds met. All data is synthetic;
payment, email, video, storage and LLM providers are clearly labelled mocks.

Repository: https://github.com/Aaadi25/EduSphere
Live app: <web URL after deploy>   ·   API: <api URL after deploy> (Swagger at /docs)

## Demo logins (synthetic data)
| Role | Email | Password |
|---|---|---|
| Learner | learner@edusphere.dev | Demo@1234 |
| Instructor | instructor@edusphere.dev | Demo@1234 |
| Course author | author@edusphere.dev | Demo@1234 |
| Assessor | assessor@edusphere.dev | Demo@1234 |
| Administrator | admin@edusphere.dev | Demo@1234 |
| Learner (other tenant) | learner@beta.dev | Demo@1234 |
