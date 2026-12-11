# TuneSpace Doctor

An agent that finds problems in TuneSpace, explains them and (in later phases) fixes them, without ever losing data.

**Phase 1 (this version): finding problems.**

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

## Data safety

- The health checks only **read**: no upload, edit, delete, favourite or play count, ever.
- The server only **adds** rows to its own `doctor_issues` / `doctor_events` tables; your songs, playlists and
  users are never read or changed by it.
- Passwords, login tokens and song-link tokens (`?mt=`) are hidden before anything is stored or sent.
- A problem while recording a problem never breaks the app.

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
