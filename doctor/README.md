# TuneSpace Doctor

An agent that finds problems in TuneSpace, explains them and (in later phases) fixes them, without ever losing data.

**Phase 1: finding problems. Phase 2: explaining them. Phase 3: fixing them on a new git branch.
Phase 4: deploying them safely, with backup, monitoring, automatic rollback and email reports.**

| Where | What it notices |
|---|---|
| TuneSpace server (`app/monitoring.py`) | every crash (with file, line and traceback) and every 5xx answer |
| The app on your phone / computer (`src/errorReporter.js`, `ErrorBoundary.jsx`) | uncaught errors, failed promises, crashed screens |
| This folder, on your computer (`health/`) | the server down, login, song list, streaming, search, playlists, favourites, cloud storage room, the app page |

Repeats of the same problem become **one issue** with a count. Severity: **critical** (cannot log in or play
music), **high** (a main page or action fails), **medium**, **low** (slow, minor app errors).

## Set up (once)

From the `tunespace-phase1` folder:

```powershell
python -m venv doctor\venv
doctor\venv\Scripts\activate
pip install -r doctor\requirements-dev.txt   # the Doctor + what its tests need
copy doctor\.env.example doctor\.env
notepad doctor\.env
```

Fill in your server and app addresses and your TuneSpace login. `doctor\.env` never goes to GitHub.

## Use

```powershell
python -m doctor health --once   # check everything once
python -m doctor health          # keep checking every CHECK_EVERY_MINUTES (Ctrl+C stops)
python -m doctor issues          # all open problems, worst first (S = server/app, H = health check)
python -m doctor issues --all    # also resolved and ignored ones
python -m doctor issue 3         # details of issue S3: traceback, request, when
python -m pytest doctor\tests    # the Doctor's own tests
```

## Phase 2: the diagnosis agent

```powershell
python -m doctor demo           # practice: plants a bug in a temporary COPY of the code; the agent must find it
python -m doctor diagnose S3    # explain a real issue (S = server / app, H = health check) and suggest a fix
```

The agent is a LangGraph graph: **investigate ⇄ tools** until it understands the problem (at most
`DOCTOR_MAX_STEPS`), then **conclude** with a structured diagnosis: summary, root cause in plain words, evidence
(file:line), suggested fix as a diff, a test that should fail now, confidence and permission level.
Reports are saved in `doctor\data\reports\`.

Its tools only look: `list_files`, `read_file`, `search_code`, `query_db_readonly`, `run_tests`,
`get_issue_details`, `read_logs`. **It cannot change any file.**

The AI model is set in `doctor\.env` (`LLM_PROVIDER=gemini|groq|ollama|openai`).

## Phase 3: the fixer

```powershell
python -m doctor fix --demo     # practice: the whole fix on a temporary copy of the project with a planted bug
python -m doctor fix S3         # diagnose + fix a real issue on a NEW branch (commit your own work first)
python -m doctor fixes          # the fixes tried so far
```

A LangGraph state machine: **diagnose → write a failing test → fix → verify → commit**, where code (not the
model) decides each step:

1. **Diagnose** (Phase 2). If the fix would touch the database, existing data or stored files: stop (propose only).
2. **Reproduce**: the agent writes a NEW test (`tests/test_doctor_*.py` or `*.doctor.test.jsx`). Code runs it and
   accepts it only if it FAILS for a real reason (not an import error or a missing fixture). At most 3 tries.
3. **Fix**: the agent edits source files only (never tests, never protected files). At most 3 tries.
4. **Verify**: the safety scanner reads the real git diff; the new test must pass; the WHOLE test suite must pass;
   the original crashing request is replayed on a copy of your library (500 before, not 500 after).
5. **Commit** on `doctor/fix-<issue>-<time>`: one commit with the test, one with the fix.

All of this happens in a separate git worktree (`doctor\data\worktrees\`): your own folder and `main` are never
touched, and nothing is merged, pushed or deployed (Phase 4). If it does not succeed, the branch is deleted.

## Phase 4: deploy, watch, roll back, report

```powershell
python -m doctor telegram-setup                   # find your Telegram chat id (message your bot first)
python -m doctor notify-test                      # send a test report (Telegram, or email)
python -m doctor deploy doctor/fix-s3-20261212-1015   # deploy a fix branch (asks you first)
python -m doctor heal S3                          # fix S3 and deploy it in one go
python -m doctor deploys                          # the deploys so far
python -m doctor watch                            # on duty: checks, alert emails, and (AUTO_HEAL=on) self-healing
```

A deploy: check the branch (on top of what is live, only the Doctor's commits) → approval if it changes
dependencies or settings → measure before → **back up the live library** (`/api/backup`, integrity-checked;
no backup, no deploy) → `git push` to main → wait until Render runs the new commit (`/api/version`, and the app
page's `tunespace-commit` tag) → **watch for 10 minutes** → if worse (a check that passed now fails twice, a new
crash, the fixed problem again, or fewer songs, playlists, favourites or cloud bytes): **push revert commits**
(never a force-push) and wait for them → report by Telegram (or email; `NOTIFY_VIA` in `.env`). Backups are kept in `doctor\data\backups\`.

## Data safety

- The health checks only **read**: no upload, edit, delete, favourite or play count, ever.
- The server only **adds** rows to its own `doctor_issues` / `doctor_events` tables; your songs, playlists and
  users are never read or changed by it.
- Passwords, login tokens and song-link tokens (`?mt=`) are hidden before anything is stored or sent.
- A problem while recording a problem never breaks the app.
- The agent cannot read `.env` files, keys, `venv`, `node_modules`, `.git` or `data` folders, or anything outside
  the project.
- Its database tool works on a COPY, opened read-only; only SELECT is allowed, and password hashes read as empty.
- Tests it runs use a throwaway library, with Backblaze switched off and no keys or passwords passed on.
- The fixer can only create a new test file and edit existing source files; the safety scanner refuses deleted or
  renamed files, protected files (db.py, dbsync.py, storage.py, cleanup_cloud.py, monitoring.py, doctor/), secrets,
  changed existing tests, data-changing code (DROP, DELETE, UPDATE, ALTER, file or Backblaze deletion) and changes
  over 150 lines. Dependency or settings changes are allowed on the branch but marked "ask before deploying".
- The permission level is decided by code from what the suggested patch touches (schema, data, stored files =
  propose only), and can only be raised, never lowered, compared with the model's own opinion.

## Folder plan (all phases)

```
doctor/
  config.py, store.py, api_client.py, __main__.py   phase 1: settings, local database, server issues, commands
  health/       checks.py, runner.py                phase 1: the health checker
  agent/        llm.py, tools.py, graph.py, prompts.py         phase 2: diagnosis (read-only)
  fixer/        git_ops.py, safety.py, repro.py, sandbox.py    phase 3: fixes on a branch, patch scanner
  deploy/       backup.py, release.py, monitor.py, rollback.py phase 4: backup, deploy, watch, roll back
  report/       telegram.py, email.py                          phase 4: reports
  eval/         bugs/, inject.py, run_eval.py, results.md      phase 5: bug injection and results table
  tests/
  data/         doctor.db (this computer only, never on GitHub)
```
