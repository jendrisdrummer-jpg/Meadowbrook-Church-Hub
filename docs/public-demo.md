# Public demo

A sample site the owner can send to friends (and later to other churches) as a link. It is the same
Hub, running as its **own free Render web service**, with a made-up church ("Grace Community
Church") in a throwaway database. It has no connection to Meadowbrook's live Hub, its data, its
disk or its keys. Turned on by one setting, `MB_PUBLIC_DEMO=1`; with it unset nothing changes.

## What visitors see

- The sign-in page offers **Explore as: Admin, Staff, Team leader, Volunteer, Waiting account**, and
  **Try the member app**. One click, no password.
- A bar on every page: "Demo: all names and data are made up. Changes reset every night." Once signed in it also says
  "You’re exploring as Staff" (or "You’re not signed in." outside the member app when nobody is) and has a **Switch role** button: a short list (Admin, Staff, Team leader, Volunteer, Waiting account) that signs
  out and straight back in as the one chosen, so there's no trip back to the sign-in page. In the Hub each role opens the Hub;
  in the member app each role stays in the member app, and **Visitor (not signed in)** shows the app as a guest sees it.
  "Open the member app as …" / "Open the Hub as …" moves between the two without changing role.
- **Waiting account** shows what someone who signed up but hasn't been confirmed by staff yet sees: the member app as a
  visitor sees it, and the Hub sends it straight to the app (so the app has no "Open the Hub" link for it). Sign in as
  Staff or Admin and set its person (Taylor Waiting, under new sign-ups) to Regular attender or Member to "confirm" it;
  the next click on Waiting account puts it back to waiting.
- Two campuses (North and South), about 24 families (adults, plus children for check-in), teams,
  services from six weeks ago to six weeks ahead, life groups (Serve, Growth, Social), a course,
  Bible studies, songs, events, forms and a media library of placeholders. No pictures.
- Admin actions work (add a person, schedule a team, post an announcement), inside the demo
  database. They are gone at 3 a.m. server time, and on every restart.
- Screens that would connect a real service (Stripe, Google, YouTube, Drive, Mux) say **Not
  available in the demo**. Uploading photos or files is switched off. Nothing is emailed or pushed.

## The owner's Render steps

Do this in your own Render account. You never type a secret anywhere.

1. In the Render dashboard click **New +**, then **Web Service**.
2. Choose **Build and deploy from a Git repository**, then **Next**, and pick the
   `meadowbrook-church-hub` repository.
3. Fill in the form:
   - **Name:** something like `church-hub-demo`. The link will be `https://church-hub-demo.onrender.com`.
   - **Region:** any (nearest to your friends).
   - **Branch:** `main`.
   - **Language / Runtime:** **Docker**. Leave **Dockerfile Path** as `./Dockerfile` (the same one the live Hub uses).
   - **Instance Type:** **Free**.
4. Open **Environment Variables** and add exactly these two (names and values as shown):

   | Name | Value |
   |---|---|
   | `MB_PUBLIC_DEMO` | `1` |
   | `MB_TRUST_PROXY` | `2` |

   `MB_TRUST_PROXY=2` makes the sign-in rate limit count each visitor separately instead of
   counting everyone as Render. No keys, passwords or secrets are needed, and none should be added:
   the demo refuses to start if it finds any (see below). Do **not** link an environment group
   from the live Hub.
5. Open **Advanced** and check:
   - **Health Check Path:** `/healthz`.
   - **Auto-Deploy:** **After CI Checks Pass** (it redeploys whenever `main` changes and its checks are green).
   - **Disks:** none. Do not add one. The demo keeps its database in the server's temporary
     folder on purpose, so every restart is a fresh church.
6. Click **Create Web Service**. The first build takes a few minutes. When the log says
   `Public demo on http://localhost:…` the link is ready. Open it and click **Admin**.

Good to know: a free service goes to sleep after about 15 minutes with no visitors and takes about
a minute to wake up on the next visit (it starts a fresh church each time it wakes, which is fine).
Tell friends the first click can be slow.

### If it doesn't start

Open the service's **Logs**. The demo stops with a plain message naming the setting it didn't like
(for example `GOOGLE_CLIENT_ID is set (Google sign-in)`). Remove that variable from the demo
service's **Environment** tab (never from the live Hub's) and let it redeploy. Values are never printed.

### Show unreleased work

The demo follows `main`, so it shows what the live Hub runs. To let friends see work that isn't released yet,
open the demo service, **Settings**, **Build & Deploy**, **Branch**, **Edit**, choose `milestone-1`, **Save**,
then **Manual Deploy**, **Deploy latest commit**. Switch back to `main` the same way when you're done. This
changes only the demo service.

## How it keeps itself apart (for developers)

- **One switch.** `MB_PUBLIC_DEMO=1` exactly; any other value is off. `server/demo-profile.js` holds
  the small pieces other files ask about; `server/publicdemo.js` (start, seed, reset) is only loaded
  when it is on.
- **Own database.** `MB_DEMO_DIR` (default `<temp>/church-hub-demo`) holds `demo-N.db` and `uploads/`.
  The folder must be under the temp folder or this project's `data/` folder, never `/data` (symlinks
  followed). `MB_DB`, `MB_UPLOADS` and `MB_BACKUP_DIR` are ignored, because the Dockerfile points them
  at `/data`. A leftover file that isn't marked `sample_data` is never deleted.
- **Refuses to start** (exit 1, message in the log, nothing created) if a real-only variable is set:
  `STRIPE_*`, `GOOGLE_CLIENT_ID/SECRET`, `MB_BACKUP_PASSWORD`, `MB_SMTP_USER/PASS`, `YOUTUBE_API_KEY`,
  `MUX_TOKEN_*`, `MB_DAILY_API_KEY`, `VAPID*`, `MB_ADMIN_EMAILS`, `MB_DEV_LOGIN`, and the live church's
  addresses and names (`PUBLIC_URL`, `MB_APP_URL`, `GOOGLE_WORKSPACE_DOMAIN`, `MB_SMTP_HOST`, `MB_MAIL_FROM`,
  `MB_BACKUP_DIR`); or if the folder is wrong.
- **No outgoing calls.** The same guard as offline mode refuses every web request to another site, mail
  stays in the in-memory outbox, push returns without sending, and no background jobs start (reminders,
  backups, media sync, calls). The routes that would reach a real service or take a file answer 403
  "Not available in the demo." (`blockedInDemo` in `server/demo-profile.js`; paths are lower-cased and
  trailing slashes dropped first, because Express ignores both). Each of the five file-writing handlers
  also refuses on its own in demo mode, so a path trick can't reopen uploads. Imports are capped at 30 an hour.
- **Switch role.** `public/js/demo-banner.js` (added to the pages only in demo mode) asks `/api/me` and `/auth/options`; if the
  visitor is one of the five accounts, or signed out, it adds the **Switch role** button. A role choice calls the existing
  `POST /auth/logout`, then `POST /auth/demo` with the fixed key, landing where the visitor already was (`/` or `/app/`).
  Visitor only signs out. Open the Hub / member app only moves page. No new route.
- **Sign-in.** `POST /auth/demo` (exists only in demo mode) takes `{ who }` as one of five fixed keys (`pastor`, `staff`, `leader`, `volunteer`, `waiting`),
  never an email, is rate limited, needs `x-mb: 1`, and puts the account's role, switches and campuses back
  as seeded before signing in. For `waiting` it also relinks the account to its made-up self sign-up and sets that
  person back to a guest, so it always counts as waiting (`WAITING_SQL` in `server/auth.js`); if that person was
  removed it is left unlinked, which is waiting too. The five accounts can't be deleted or edited through the Hub in demo mode.
  Google, emailed codes, passwords and test sign-in all answer 403 in demo mode.
- **Reset.** Every restart, and once a day in the 3 a.m. hour of the server's clock (checked every
  minute): a new database is seeded, a new app is swapped in, the old database is closed a minute later.
  Everyone is signed out. Each generation has its own `uploads-N` folder, removed at once on reset. If the
  database (with its `-wal`) plus uploads pass 200 MB, the same reset happens early. A reset that fails
  leaves the running church alone, removes anything half-made, and is tried again a minute later.
- **Seed.** `scripts/seed-demo.js` with `PUBLIC_PROFILE` (church name, campuses, `.example` email
  addresses, plus events, Bible studies, media placeholders and a second form). `npm run demo` still
  uses `LOCAL_PROFILE` as before.

Try it on a laptop: `npm run public-demo`, then open http://localhost:8090. That script does not load
`.env`, but real keys exported in your shell or set by your terminal will make it refuse to start, which is
the point.
