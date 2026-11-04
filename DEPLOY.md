# Putting TuneSpace online for free (Render + GitHub + Backblaze)

Everything below is free. If any site asks for a card or payment details, STOP and tell Claude.

You need three free accounts: **GitHub** (stores the code), **Render** (runs it), **Backblaze** (you already have it).

Before you start: after TuneSpace is online, use it ONLY through the hosted address. Your PC copy and the hosted copy both
save the library database to Backblaze, and whichever saves last wins. If you still run the PC copy, put `DB_SYNC=off`
in its `.env` and remove its four B2 lines, so it can never overwrite your hosted library.

---------------------------------------------------------------------------------------------------------

## Part 1: Put the code on GitHub

1. Install **Git for Windows** (free): https://git-scm.com/download/win  (accept the default options).
2. Create a free account at https://github.com, then click **New repository**. Name it `tunespace`, choose **Private**,
   leave every tick box empty, and click **Create repository**.
3. Open a terminal in the folder that holds BOTH `tunespace` and `tunespace-backend`
   (the folder named `tunespace-phase1`), and copy the two extra files from the zip into it: `.gitignore` and `DEPLOY.md`.
4. Run, replacing YOUR-NAME with your GitHub user name:

```powershell
git init
git add .
git status
```

5. LOOK at the list from `git status`. It must NOT contain `.env`, `venv`, `data` or `node_modules`.
   If it does, stop and tell Claude. If the list looks right, continue:

```powershell
git commit -m "TuneSpace"
git branch -M main
git remote add origin https://github.com/YOUR-NAME/tunespace.git
git push -u origin main
```

A browser window may ask you to sign in to GitHub. Do it once.

---------------------------------------------------------------------------------------------------------

## Part 2: Create a new random secret (you will paste it into Render)

```powershell
python -c "import secrets; print(secrets.token_hex(32))"
```

Copy the long text it prints. Make a second one for the setup code the same way. Keep both somewhere private.

---------------------------------------------------------------------------------------------------------

## Part 3: The server (backend) on Render

1. Create a free account at https://render.com (you can sign up with GitHub). Allow Render to read your `tunespace` repository.
2. Click **New +** then **Web Service**, and pick your `tunespace` repository.
3. Fill in:

| Setting | Value |
|---|---|
| Name | `tunespace-api` (any name; it becomes part of the web address) |
| Root Directory | `tunespace-backend` |
| Language / Runtime | Python 3 |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
| Instance Type | **Free** |
| Health Check Path (under Advanced, if shown) | `/api/health` |

4. Under **Environment Variables** add these (copy the B2 values from your local `tunespace-backend\.env`):

| Name | Value |
|---|---|
| `B2_KEY_ID` | same as your `.env` |
| `B2_APP_KEY` | same as your `.env` |
| `B2_BUCKET` | same as your `.env` |
| `B2_ENDPOINT` | same as your `.env` (starts with https://) |
| `B2_QUOTA_GB` | `9` |
| `SECRET_KEY` | the first random text from Part 2 |
| `REQUIRE_CLOUD` | `true` |
| `SETUP_CODE` | the second random text (only used if the library has to be created from scratch) |
| `ALLOWED_ORIGINS` | leave for now; you set it in Part 5 |

Render's default Python version is new enough, so you do not need to set PYTHON_VERSION.

5. Click **Create Web Service** and wait for the build. When the log says the service is live, open
   `https://YOUR-API-NAME.onrender.com/api/health`. You should see `{"status":"ok"}`.
   Write down this web address. The first open after a quiet period takes up to about a minute: that is the free plan sleeping.

---------------------------------------------------------------------------------------------------------

## Part 4: The app screens (frontend) on Render

1. **New +** then **Static Site**, same repository.
2. Fill in:

| Setting | Value |
|---|---|
| Name | `tunespace` (becomes the address you open on your phone) |
| Root Directory | `tunespace` |
| Build Command | `npm install && npm run build` |
| Publish Directory | `dist` |

3. Add one environment variable (it is baked in while building, so it must be set BEFORE the build):

| Name | Value |
|---|---|
| `VITE_API_ORIGIN` | the server address from Part 3, for example `https://tunespace-api.onrender.com` (no slash at the end) |

4. Click **Create Static Site**. When it is live, open **Redirects/Rewrites** in the site's settings and add one rule:

| Source | Destination | Action |
|---|---|---|
| `/*` | `/index.html` | Rewrite |

   (Without it, refreshing a page like /library shows "not found".)
5. Write down the site's address, for example `https://tunespace.onrender.com`.

---------------------------------------------------------------------------------------------------------

## Part 5: Let the app talk to the server

1. Open the server (`tunespace-api`) on Render, then **Environment**.
2. Set `ALLOWED_ORIGINS` to the app's address from Part 4, exactly, with no slash at the end:
   `https://tunespace.onrender.com`
3. Save. Render restarts the server.

---------------------------------------------------------------------------------------------------------

## Part 6: First start and install on your phone

1. Open the app address on your computer. Wait while it says "Waking up the server".
2. If a library snapshot already exists in Backblaze (it does if you ran the PC copy with Backblaze on), you will see the
   LOGIN screen with your usual username and password. If you see "create the owner account" instead, type your
   username, a password, and the SETUP_CODE from Render.
3. Phone: open the same address in Chrome (Android) or Safari (iPhone), log in, then
   - Android: menu, **Install app**
   - iPhone: Share, **Add to Home Screen**
4. Play a song, lock the screen, and check the lock-screen controls.

---------------------------------------------------------------------------------------------------------

## Final checklist (try each one on the computer AND the phone)

- [ ] Log in and log out; wrong password shows a message
- [ ] Songs list and pictures appear
- [ ] Play a song; seek bar works; the next song starts by itself
- [ ] Search: try a spelling mistake, for example "naayka"
- [ ] Upload one song; it appears in the Backblaze `audio` folder
- [ ] Delete that song; the file disappears from Backblaze
- [ ] Create a playlist, add songs, play it
- [ ] Favourite a song on the phone; it shows as a favourite on the computer after a refresh
- [ ] Installed app opens in its own window; lock-screen controls work
- [ ] Turn off Wi-Fi: the app opens and shows "You are offline"

## Updating the app later

Change the code, then:

```powershell
git add .
git commit -m "what I changed"
git push
```

Render rebuilds both parts by itself. After changing the frontend, close and reopen the installed app once to get the new version.

## If something goes wrong

| What you see | Usual cause and fix |
|---|---|
| "Cannot reach the server" | The server is asleep (wait a minute, press Try again), or the app was built without `VITE_API_ORIGIN` (set it and redeploy the static site). |
| Login works but nothing loads, browser console says CORS | `ALLOWED_ORIGINS` on the server does not exactly match the app address. Fix it in Part 5. |
| Upload says "Cloud storage is full or unreachable" | The 9 GB limit is reached, or the B2 values on Render are wrong. The hosted server never keeps songs on its own disk. |
| "Create the owner account" appears and you expected a login | The server could not find the library snapshot. Check the B2 values and that `DB_SYNC` is not `off`. Do NOT create a new account until you have checked; ask Claude. |
| Songs slow to start the first time | Free hosting wakes up slowly, and Backblaze may be far away. Songs after the first start much faster. |
