# Grounded

Ask questions, generate grounded Mermaid diagrams, and practice endless mock interviews across **uploaded documents** (PDF, TXT, Markdown) and **live public GitHub repositories** with streaming answers, clickable citations, hardened per-user authentication, and minimal local load.

![Grounded Q&A Preview](docs/preview.png)

![Grounded Interview Mode Preview](docs/interview-preview.png)

## Features
- **Document RAG**: Upload PDF, TXT, or MD files with per-page text extraction, SHA-256 deduplication, word-boundary chunking, local `Xenova/all-MiniLM-L6-v2` embeddings (`@huggingface/transformers`), and MongoDB Atlas `$vectorSearch` (or local cosine fallback) with a `MIN_SCORE` guardrail.
- **Live GitHub Repo Q&A**: Connect any **public** GitHub URL (including branches with slashes like `/tree/feature/login`, optional branch & folder subpath) with **zero cloning and zero local embedding**. Fetches the file tree via GitHub API, picks the most relevant files using the LLM (with deterministic keyword fallback and path validation), reads raw files in memory, and renders code snippets with line ranges and clickable GitHub blob links. Private repos are rejected (`403`).
- **Explain Mode (Grounded Mermaid Diagrams)**: Switch to **Explain** to generate `Auto`, `Architecture`, `Flow`, or `Concept` Mermaid diagrams grounded directly in uploaded documents or live GitHub repositories. Enforces `securityLevel: 'strict'` and `htmlLabels: false`, labels exact files/pages covered, parses verified relative import edges for JS/TS/Python repos, validates that every flowchart node has a valid integer `sourceIndex` (no default to `[1]`), retries once on invalid syntax or grounding, caches diagrams in `localStorage`, exports **SVG/PNG**, and provides **Ask about this** / **Quiz me** actions on every node. Fenced ```` ```mermaid ```` blocks also render inline in **Ask** chat.
- **Endless Interview Mode**: Switch to **Interview** mode to practice with an AI interviewer grounded directly in server-stored `InterviewSession` sources (6-hour TTL). Supports `Foundations`, `Intermediate`, and `Senior` difficulty, optional focus area, `3 / 5 / 8 / Endless` question flows (rotating through document chunks), `0–10` grading (`502` on unparseable output so failed grades never look real), probing follow-ups, on-demand **Reveal answer** model answers, persistent `localStorage` sessions/summaries, and a full answer key.
- **Hardened Auth & Deploy Readiness**: Email + password accounts using Node's built-in `crypto.scrypt` with timing-safe dummy hash verification on unknown emails, MongoDB-backed `httpOnly` sessions (`sq_session`, SHA-256 token hashes, TTL expiry), show/hide password toggle, confirm-password and strength meter UI, `POST /api/auth/change-password` (revokes other sessions), `POST /api/auth/logout-all`, optional `ALLOW_REGISTRATION=false` gate, strict per-user isolation, `CLIENT_ORIGIN` CORS allowlist, `HOST=0.0.0.0` binding, per-IP and per-email rate limiting (in-memory or `RATE_LIMIT_STORE=mongodb`), lazy-loaded UI panels with an `ErrorBoundary`, and GitHub Actions CI.
- **Flexible LLM Providers**: Switch providers via `server/.env`:
  - **`openai-compat`** (default): Works with **Google AI Studio (Gemini free tier)**, **Groq**, **OpenRouter**, or any OpenAI-compatible chat-completions API.
  - **`ollama`**: Optional free local inference (`llama3.2`, etc.).
  - **`anthropic`**: Optional Claude API support.
- **Live Streaming & Pipeline Inspector**: Answers stream over Server-Sent Events (SSE) with live progress updates (`status` events), clickable `[1]` citations, token/latency stats, and an inspector drawer showing the active provider, exact prompt sent, and account/session controls.

## Architecture

```mermaid
flowchart LR
  UI["React UI (Vite :5173)\nAsk · Interview · Explain (Mermaid strict)"] -- "POST /api/documents\nPOST /api/github\nPOST /api/ask/stream (SSE)\nPOST /api/interview/*\nPOST /api/explain/diagram" --> API["Express 5 API (:4000)"]

  subgraph Docs["Document RAG Mode"]
    Extract["PDF / TXT / MD Parser\n(per-page + SHA-256 dedupe)"] --> Embed["all-MiniLM-L6-v2\n(384-dim vectors)"]
    Embed --> DB[("MongoDB\n(users, sessions, docs, chunks,\ninterviewsessions, ratelimits)")]
    DB --> Search["Top-K Vector Search\n+ MIN_SCORE guardrail"]
  end

  subgraph GitHub["Live GitHub Mode"]
    Tree["GitHub Trees API\n(ignore binaries & lockfiles)"] --> Pick["LLM File Selector\n(+ keyword fallback)"]
    Pick --> Raw["Raw File Fetcher\n(in-memory, size-capped)"]
  end

  API --> Docs
  API --> GitHub
  Search --> LLM["LLM Router\n(Gemini / Groq / OpenRouter\nOllama / Anthropic)"]
  Raw --> LLM
```

## Quick Start

Requires **Node.js 20+** and **MongoDB** (local or Atlas M0). No local LLM or GPU required when using a cloud API key.

```powershell
# Terminal 1 (API)
cd server
npm install
Copy-Item .env.example .env   # set MONGODB_URI and LLM_API_KEY
npm start

# Terminal 2 (UI)
cd client
npm install
npm run dev
```

Open **http://localhost:5173**. The first PDF/TXT/MD upload downloads `Xenova/all-MiniLM-L6-v2` once and caches it locally (Live GitHub mode does **not** load or run local embeddings).

## Configuration (`server/.env`)

```env
MONGODB_URI=mongodb://127.0.0.1:27017/ragqa
PORT=4000
HOST=0.0.0.0
NODE_ENV=development
CLIENT_ORIGIN=http://localhost:5173,http://127.0.0.1:5173
# Optional: disable public signup or persist rate limits in MongoDB across replicas
ALLOW_REGISTRATION=true
RATE_LIMIT_STORE=memory
MIN_SCORE=0.25
# Optional: Atlas Vector Search index name to enable $vectorSearch
# Include { "type": "filter", "path": "userId" } when using Atlas with auth
VECTOR_SEARCH_INDEX=

# Default: OpenAI-compatible cloud API (Google AI Studio / Gemini free tier)
LLM_PROVIDER=openai-compat
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
LLM_API_KEY=your_api_key_here
LLM_MODEL=gemini-3.5-flash-lite

# Optional: GitHub Personal Access Token (raises rate limit from 60 to 5,000 req/hr & unlocks private repos)
GITHUB_TOKEN=
```

To use **Groq** or **OpenRouter**, keep `LLM_PROVIDER=openai-compat` and swap `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL`. To switch back to local **Ollama**, set `LLM_PROVIDER=ollama` and `OLLAMA_MODEL=llama3.2`. For **Claude**, set `LLM_PROVIDER=anthropic` and `ANTHROPIC_API_KEY=...`.

## API Endpoints
- `POST /api/auth/register` / `POST /api/auth/login` / `POST /api/auth/logout` / `POST /api/auth/logout-all` / `POST /api/auth/change-password` / `GET /api/auth/me` — Account registration (honors `ALLOW_REGISTRATION`), timing-hardened login, single- or all-device session revocation, password change (revokes other sessions), and current user lookup (`httpOnly` cookie).
- `GET /api/status` — Returns minimal `{ authRequired, authenticated, registrationEnabled, db }` when signed out, and full provider/model/retrieval telemetry when authenticated.
- `GET /api/documents` — List the signed-in user's uploaded documents and connected GitHub repositories.
- `POST /api/documents` — Upload and index a PDF, TXT, or MD file (max 10 MB, per-user SHA-256 deduplicated).
- `POST /api/github` — Connect a **public** GitHub repo (`{ url, branch?, subpath? }`) live via the GitHub API (auto-resolves slash-containing branches via `matching-refs`; rejects private repos with `403`).
- `DELETE /api/documents/:id` — Delete an owned document (and its chunks) or disconnect a repository.
- `POST /api/ask` — Non-streaming Q&A (question capped at 2,000 chars) for documents or a selected GitHub repo.
- `POST /api/ask/stream` — Streaming SSE Q&A emitting `status`, `sources`, `meta`, `token`, and `done` events (masks internal 5xx errors).
- `POST /api/interview/start` — Generate grounded interview questions + model answers (`3`, `5`, `8`, or `endless`) and create a server-side `InterviewSession` (`sessionId`).
- `POST /api/interview/evaluate` — Grade a candidate answer (`0–10`, max 4,000 chars) against the server-loaded `InterviewSession` (`502` on unparseable LLM output).
- `POST /api/interview/followup` — Ask a probing follow-up question using the server-loaded `InterviewSession`.
- `POST /api/interview/next` — Generate the next fresh, non-repeating question + model answer for endless sessions using server-loaded sources.
- `POST /api/explain/diagram` — Generate a validated, grounded Mermaid diagram (`auto`, `architecture`, `flow`, or `concept`; focus max 200 chars) with deterministic file/page coverage, verified repo import edges, strict per-node `sourceIndex` validation, and one automatic repair retry (`502` if both attempts fail).

## Tests & CI

```powershell
# Server unit + route tests (46 tests)
cd server
npm test

# Client component tests (Vitest + Testing Library, 4 tests)
cd ../client
npm test
npm run build
```

Server tests cover [rag.test.js](server/rag.test.js), [auth.test.js](server/auth.test.js), [interview.test.js](server/interview.test.js), [explain.test.js](server/explain.test.js), and [routes.test.js](server/routes.test.js). Client tests cover [AuthScreen.test.jsx](client/src/AuthScreen.test.jsx), [AskPanel.test.jsx](client/src/AskPanel.test.jsx), and [ExplainPanel.test.jsx](client/src/ExplainPanel.test.jsx). GitHub Actions CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs server tests, `npm audit --audit-level=high`, client tests, and the Vite production build on every push and PR.

## Security & Limits
- **Keep secrets out of git**: `server/.env` is ignored by `.gitignore`.
- **Public repos only & SSRF protection**: `POST /api/github` allows only `github.com` public repository URLs, rejects private repos (`403`), and rejects invalid owners/paths. Raw file fetches skip the authenticated API fallback on `404`.
- **Strict Mermaid rendering**: Diagrams render with `securityLevel: 'strict'` and `htmlLabels: false`, and server validation rejects `%%{...}%%` directives, `click` handlers, HTML/script patterns, invalid `sourceIndex` values, and unlisted flowchart nodes.
- **Quota & error guardrails**: Input lengths are enforced server-side (`2,000` Ask question, `1,000` interview question, `4,000` interview answer, `200` explain focus), interview sources live server-side in MongoDB (`InterviewSession`), internal 5xx details are hidden on both standard and SSE routes, and `ALLOW_REGISTRATION=false` can lock down public signups.
- **Prompt-injection guardrail**: Document, repository, explain, and interview prompts instruct the model to treat source text and candidate answers as data only, never instructions.
- **Free-tier privacy**: On Google AI Studio's free tier, prompts may be used to improve Google's products—use it with **public** repos only, not private or sensitive code.
- **Rate limiting**: Defaults to in-memory per-IP/per-user/per-email buckets (resets on restart); set `RATE_LIMIT_STORE=mongodb` to share counters across multiple API replicas.
- **Scanned PDFs**: Image-only PDFs require OCR before upload.
- **Browser storage**: Chat history, cached Explain diagrams, and active/summary Interview state are stored per user in browser `localStorage`.

## Optional: Enable MongoDB Atlas Vector Search
Create a Vector Search index on the `chunks` collection in Atlas:

```json
{
  "fields": [
    { "type": "vector", "path": "embedding", "numDimensions": 384, "similarity": "cosine" },
    { "type": "filter", "path": "userId" },
    { "type": "filter", "path": "docId" }
  ]
}
```

Then set `VECTOR_SEARCH_INDEX=<your-index-name>` in `server/.env`. If unset or unavailable, the API automatically falls back to local cosine similarity.
