# AnnSetu: deployment guide

Dec 25, 2026

AnnSetu runs on Cloudflare at [nofoodwaste.nfwcomp.workers.dev](https://nofoodwaste.nfwcomp.workers.dev). Once uploaded it is always on: there is nothing to start each day, and your computer can be off.

## Links

| What | Address |
| --- | --- |
| Home page | https://nofoodwaste.nfwcomp.workers.dev |
| Practice chat, no sign-in | https://nofoodwaste.nfwcomp.workers.dev/try |
| Donor | https://nofoodwaste.nfwcomp.workers.dev/donor |
| Driver | https://nofoodwaste.nfwcomp.workers.dev/driver |
| NGO admin | https://nofoodwaste.nfwcomp.workers.dev/admin |
| Code on GitHub | https://github.com/nroshu/nofoodwaste |
| Cloudflare dashboard | https://dash.cloudflare.com (open **Workers & Pages**, then **nofoodwaste**) |
| User guide | [user-guide.md](user-guide.md) |
| Judges guide | [judges-guide.md](judges-guide.md) |

Use the full address. `nfwcomp.workers.dev` without `nofoodwaste.` in front does not open the app.

When the app runs on your own computer, the addresses are `http://localhost:8787/donor`, `/driver` and `/admin`. They work only on that computer.

## What runs where

| Part | Where it is |
| --- | --- |
| Pages (HTML, CSS, scripts) | The `public/` folder, served by the Worker |
| The agent and its rules | One Cloudflare Worker named `nofoodwaste`, from `src/worker.js` |
| Database and photos | One Durable Object, `FoodRescue`, inside Cloudflare |
| Practice chats | One small Durable Object, `PracticeChat`, for each visitor. It deletes itself after an hour. At most 20 can be started from one internet address in 15 minutes, and 100 a day. They never use AI |
| Cloudflare AI | An open model on Workers AI, through the `AI` binding. It reads unclear messages and chooses hunger spots and drivers, within the free daily units. The model and the daily limit are in `config.json` |
| Passwords and keys | Cloudflare secrets, never in the code |
| Settings | `wrangler.jsonc` for Cloudflare, `config.json` for the agent's limits |

## Before you start

You need:

- [Node.js](https://nodejs.org) 24 or newer
- [Git](https://git-scm.com)
- A [Cloudflare account](https://dash.cloudflare.com/sign-up). The free plan is enough for a trial.

The commands below are for PowerShell on Windows. On a Mac or Linux, type `npm` and `npx` instead of `npm.cmd` and `npx.cmd`.

## Way 1: upload from your computer

This is how the live app is uploaded today.

### First time

1. Get the code:

   ```powershell
   git clone https://github.com/nroshu/nofoodwaste.git
   ```

2. Open its folder:

   ```powershell
   cd nofoodwaste
   ```

3. Install the tools:

   ```powershell
   npm.cmd install
   ```

4. Sign in to Cloudflare. This opens your browser:

   ```powershell
   npx.cmd wrangler login
   ```

5. Upload the app. It prints the web address when it finishes:

   ```powershell
   npx.cmd wrangler deploy
   ```

6. Set the first admin password, at least 10 characters. Type it only when asked, never in the command itself:

   ```powershell
   npx.cmd wrangler secret put ADMIN_PASSWORD
   ```

Until step 6 is done, the pages open but nobody can sign in or register.

In a different Cloudflare account, the address is `https://nofoodwaste.<your-name>.workers.dev`, and the app starts there with only the sample records.

### Upload a later change

1. Get the newest code:

   ```powershell
   git pull
   ```

2. Install anything new:

   ```powershell
   npm.cmd install
   ```

3. Run the tests:

   ```powershell
   npm.cmd test
   ```

4. Upload:

   ```powershell
   npx.cmd wrangler deploy
   ```

Online records, photos and passwords stay as they are. New files can take about a minute to appear everywhere.

## Way 2: upload automatically from GitHub

Cloudflare can upload the app each time the `main` branch changes. This is **not set up** for the live app today, so pushing to GitHub does not change it.

To turn it on, do the first upload with Way 1, then:

1. In the Cloudflare dashboard, open **Workers & Pages** and choose **nofoodwaste**.
2. Open **Settings**, then **Builds**, and choose **Connect**.
3. Choose the GitHub repository `nroshu/nofoodwaste` and the branch `main`.
4. Leave the build command empty, and keep the deploy command `npx wrangler deploy`.

The Worker's name in Cloudflare must stay `nofoodwaste`, the same as in `wrangler.jsonc`. After this, every push to `main` goes live, so run the tests before you push. See [Cloudflare's instructions](https://developers.cloudflare.com/workers/ci-cd/builds/).

## Way 3: run it on your computer

Use this to try a change before uploading it. It has its own records and never touches the live ones.

- **Simplest:** copy `.env.example` to `.env`, set `ADMIN_PASSWORD` in it, then double-click `start.cmd` or run `npm.cmd start`. The app opens at http://localhost:8787.
- **The Cloudflare version:** with the same `.env` file, run the command below. It prints the local address.

  ```powershell
  npx.cmd wrangler dev --env-file .env
  ```

Never share `.env` or add it to Git.

## Secrets

| Name | Needed? | What it does |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Yes | Sets the first NGO admin password. After that, change the password on the **Account** tab |
| `ANTHROPIC_API_KEY` | No | Lets Claude read the chat messages and choose hunger spots and drivers, which is charged to your Anthropic account. Without it, the app uses Cloudflare AI, which needs no key |

The live app has only `ADMIN_PASSWORD` today. To add the key:

```powershell
npx.cmd wrangler secret put ANTHROPIC_API_KEY
```

To see which secrets are set, without their values:

```powershell
npx.cmd wrangler secret list
```

Changing the `ADMIN_PASSWORD` secret later does not change the admin password. The app has no reset for a forgotten admin password, so keep it in a password manager. Do not remove the secret either: the app does not run without it.

## Check that it works

1. Open the five app links above. Each page should load.
2. Sign in at `/admin` and open the **Logs** tab. It shows whether the app is healthy.
3. Follow the main test in the [Judges guide](judges-guide.md) with made-up details.

On a new copy, then replace the sample drivers and contacts with your own, and give each driver a setup code.

## Look after the live app

| To do this | Run |
| --- | --- |
| Check which account you are signed in to | `npx.cmd wrangler whoami` |
| See recent uploads | `npx.cmd wrangler deployments list` |
| Watch live messages from the app (Ctrl+C to stop) | `npx.cmd wrangler tail` |
| Go back to the previous version | `npx.cmd wrangler rollback` |

Going back changes the code only. Records and photos stay as they are. Cloudflare does not allow going back to a version from before the practice chat was added, because that upload also added a new kind of storage. To undo it, upload corrected code instead.

### Take it offline

Add `"workers_dev": false,` to `wrangler.jsonc` and upload again. The address stops working and the records stay. To bring it back, remove that line and upload again.

**Do not use `wrangler delete` for this.** It removes the app and can remove the records and photos with it. The app has no backup or export button.

## Fix common problems

| Problem | What to do |
| --- | --- |
| "Setup is not finished" | Set `ADMIN_PASSWORD` with at least 10 characters |
| PowerShell says running scripts is disabled | Type `npm.cmd` and `npx.cmd`, not `npm` and `npx` |
| Wrangler says you are not signed in | Run `npx.cmd wrangler login` again |
| The page still looks old after an upload | Wait a minute, then refresh |
| A change is on GitHub but not in the app | Upload it with Way 1. A push alone does not update the app |
| The app stops working after heavy use | The free plan's daily limit may be used up. It resets at 00:00 UTC, 5:30 am in India |

The free plan's daily limits include 100,000 requests to the database object, 5 million rows read and 100,000 rows written. An open page asks for news every 10 seconds, about 8,600 requests a day. See [Cloudflare's current limits](https://developers.cloudflare.com/durable-objects/platform/pricing/).
