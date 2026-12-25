# Reddit Intelligence

A research dashboard for studying public subreddit participation patterns and observed author-account statistics. The app starts in synthetic demo mode; it does not access Reddit until the operator records written API approval and separately enables the live provider.

## What it does

- Preview a configurable sample of 10–1,000 newest posts (200 by default).
- Deduplicate visible post authors before calculating author statistics.
- Summarize observed account age and post, comment, and combined karma using minima, medians, percentiles, and ranges.
- Register users with Supabase Auth, save private scan history, reopen reports, and export author snapshots to CSV.
- Keep live Reddit API access behind two independent backend flags.

**Important interpretation:** observed minima and distributions describe the authors visible in the sampled posts. They do not prove hidden subreddit entry restrictions or moderator-enforced thresholds. Demo profiles are synthetic and are not real Reddit accounts.

## Stack

- Frontend: Next.js 15, React 19, Tailwind CSS 4
- API: FastAPI / Python 3.12
- Database and authentication: Supabase Postgres + Auth
- Frontend hosting: Vercel
- API hosting: Render

## Repository layout

- `frontend/` — Next.js app
- `backend/` — FastAPI service and synthetic / approved Reddit providers
- `database/schema.sql` — database schema and row-level security policies
- `render.yaml` — Render blueprint for the API

## Local development

### Backend

```bash
cd backend
python -m venv .venv
# Activate the virtual environment, then:
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000
```

The API exposes `/health`, `/api/provider-status`, `/api/scans/preview`, scan history, report and CSV export endpoints.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Set `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in `frontend/.env.local`.

## Supabase setup

Run `database/schema.sql` in the Supabase SQL Editor. Create or enable Supabase email authentication for sign-up and sign-in.

The backend requires these environment variables:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `CORS_ORIGINS` — comma-separated deployed frontend origins.

The browser and backend use the Supabase publishable/anon key. For database reads and writes, the backend forwards the signed-in user's access token to PostgREST, so database access is subject to the user's RLS policies. This avoids a service-role secret entirely.

## Reddit API safety gate

The live provider is intentionally disabled by default. It is used only when **both** of the following backend variables are true and valid OAuth credentials are configured:

- `REDDIT_API_APPROVED=true`
- `REDDIT_LIVE_PROVIDER_ENABLED=true`

Keep both values `false` until Reddit has granted written API approval for this exact use. Do not use alternate endpoints, proxies, or other methods to bypass API restrictions. Preview requests always use synthetic sample data.

When live access is not approved and enabled, saved scans also use the synthetic provider. Clearly label synthetic results as demo data.

## Deployment

### Vercel

Create a project from this repository with root directory `frontend`. Set the three `NEXT_PUBLIC_*` variables above. Set `NEXT_PUBLIC_API_URL` to the public Render API URL after the backend is deployed.

### Render

Create a Python web service from this repository with:

- Root directory: `backend`
- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Health check: `/health`
- Region: Singapore (or the nearest supported region)
- Plan: Free

Configure `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `CORS_ORIGINS` in Render's environment settings. No service-role key is required. Set `CORS_ORIGINS` to the deployed Vercel origin. Keep both Reddit live flags false.

## Tests

Run the backend tests from `backend/`:

```bash
python -m pytest -q
```

## Data and compliance

Use only authorized API access. Respect Reddit terms, rate limits, deletion and retention requirements, and applicable privacy rules. Do not infer or advertise estimated sample statistics as confirmed hidden eligibility requirements.
