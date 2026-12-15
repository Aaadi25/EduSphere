# RUN.md — Windows PowerShell

## 0. Prerequisites
Node 22.20+ (`node -v`), Python 3.12 (`py -3.12 --version`), Git, Docker Desktop running.

## 1. Local database
```powershell
docker run -d --name edusphere-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 pgvector/pgvector:pg16
docker exec edusphere-pg psql -U postgres -c "CREATE DATABASE edusphere" -c "CREATE DATABASE edusphere_test" -c "CREATE DATABASE edusphere_pytest"
```

## 2. API (terminal 1)
```powershell
cd apps/api; npm ci
$env:DATABASE_URL="postgres://postgres:postgres@localhost:5432/edusphere"
npm run migrate; npm run seed; npm run dev
```
Success: `api listening`; http://localhost:4000/health → `{"status":"ok"}`; http://localhost:4000/docs shows Swagger.

## 3. Python service (terminal 2)
```powershell
cd services/py; py -3.12 -m venv .venv; .venv\Scripts\pip install -r requirements-dev.txt
$env:DATABASE_URL="postgresql://postgres:postgres@localhost:5432/edusphere"
.venv\Scripts\python -m scripts.index_lessons
.venv\Scripts\uvicorn app.main:app --port 8000
```

## 4. Web (terminal 3)
```powershell
cd apps/web; npm ci; npm run dev
```
Open http://localhost:3000 → click "learner" demo button → Sign in.

## 5. Tests
```powershell
cd apps/api; $env:DATABASE_URL="postgres://postgres:postgres@localhost:5432/edusphere_test"; npm run lint; npm run typecheck; npm run build; npm test
cd ../web; npm run lint; npm run typecheck; npm test; npm run build
cd ../../services/py; $env:DATABASE_URL="postgresql://postgres:postgres@localhost:5432/edusphere_pytest"; .venv\Scripts\ruff check .; .venv\Scripts\pytest; .venv\Scripts\python -m evals.run_eval
```
Warning: API and Python tests DROP the schema of the database they point to. Use only the `_test` / `_pytest` databases.

## 6. Everything in Docker (optional)
```powershell
docker compose up --build -d; docker compose run --rm migrate
```
