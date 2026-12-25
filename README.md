# AnnSetu, the food rescue agent

AnnSetu moves surplus food from donors to people who need it. The name means "food bridge". One agent, three pages. Each has its own sign-in, a chat box, and buttons for the same actions.

| Page | Address | Sign in with |
|---|---|---|
| Donor | http://localhost:8787/donor | Donor ID and the password the donor chose |
| NGO admin | http://localhost:8787/admin | `admin` and the `ADMIN_PASSWORD` you set in `.env` |
| Driver | http://localhost:8787/driver | Complete vehicle number and the password the driver chose |

The practice chat at `/try` needs no sign-in. Each visitor gets a throwaway copy with made-up records, which never touches the real ones.

Guides: [user guide](docs/user-guide.md) for donors, drivers and the NGO admin, [Judges guide](docs/judges-guide.md) for testing the live app, and [deployment guide](docs/deployment-guide.md) for links and Cloudflare.

## Start it

1. Install Node.js 24 or newer.
2. Copy `.env.example` to `.env` and set `ADMIN_PASSWORD`. If you leave it empty, the first start prints a random one.
3. Double-click `start.cmd` on Windows, or run `npm start`. Keep the window open while you use the pages.

Donors DN1 to DN5 are starting records without passwords. On the admin page, open Donors and choose **Setup code**. The donor uses the code once to choose a password. New donors choose a password when they register.

You can ask the agent on the admin page about any record: "phone of DN4", "which drivers are free", "hunger spots in Kukatpally for more than 50 people", "opportunities delivered today", "distance from DN1 to HSP3". The answer shows the conditions it used. It only reads, and it never shows passwords.

Donors and drivers can ask about their own opportunities, current and past: "who is collecting my food" (with the driver's phone number), "my past requests", "where do I deliver", "what did I deliver yesterday". Their questions are only ever run on their own records.

When a driver collects food, they can tell the agent the amounts: "collected 25 kg rice, dal missing" or "same as estimated". The agent compares each food with the donor's estimate and asks the driver to confirm any difference. It then asks the food check questions, one at a time or all together, and for a photo, which the driver sends with the **Photo** button in the chat. The pickup is confirmed only when the driver says yes to a summary. For the delivery, the driver says "delivered" and sends a photo. The buttons and forms on the job card still work. Photos are never sent to Claude. If the amounts differ by more than 25%, the NGO admin decides before delivery.

You can also add donors, hunger spots and drivers by chatting with the agent on the admin page. Say "add a donor", "add a hunger spot" or "add a driver". It asks for what it needs, shows a summary, and saves only after you confirm. New donors and hunger spots still need your approval. The tables show who added each record: the agent, by chat, or the admin. Starting records and donors who registered themselves count as admin.

Drivers work the same way: open Vehicles and drivers and choose **Setup code**. On the Driver page, the driver chooses **I have a setup code** and sets a password. Codes work once, for 24 hours. Adding a vehicle, or changing a driver's name, also gives a code, and a name change stops the old driver's password.

## Cloudflare AI (on by default on Cloudflare)

On Cloudflare, the agent uses an open model on Cloudflare Workers AI, Gemma 4 26B, within the account's free daily units. No key is needed. It does not run with `npm start` on your computer.

- **Reading messages:** simple text patterns read each message first. The AI is asked only where they are unsure, such as "twenty five kilos left from the wedding, come anytime". An amount or time it gives is used only if it is in the message, and it can never confirm or approve anything.
- **Choosing the hunger spot and driver:** it works as described for Claude below.
- **Cost:** the app stops asking at 9,000 units a day, below Cloudflare's 10,000 free ones, and starts again at midnight UTC. Change this with `daily_units` under `cloudflare_ai` in `config.json`. Other apps in the same Cloudflare account share the free units and are not counted here. Above 10,000, a Workers Paid plan is charged.
- **If it stops:** text patterns and fixed rules take over, and the reason is on the **Logs** tab.
- **To turn it off:** remove `cloudflare_ai` from `config.json`.

## Connect Claude (optional)

A Claude key takes the place of Cloudflare AI, and reads every message.

With no AI, the agent reads chat messages with simple text patterns, and the cost report is an estimate. To have Claude read messages and report real token counts:

1. Run `npm install` in this folder.
2. Add your API key to `.env`.
3. Restart. The model and prices are in `config.json`.

If Claude stops or its credit runs out, the app keeps working: after at most 15 seconds it reads the message with text patterns, then tries Claude again a minute later. The reason is on the admin's **Logs** tab. While this lasts, simple wording works best. The buttons and forms never need Claude.

With a key, Claude does two jobs:

- **Reading messages:** it turns a chat message into fields.
- **Choosing the hunger spot and driver:** the rules first list the choices that are allowed and can arrive in time. Claude picks one and gives a short reason, and the rules check the pick again. If Claude stops, is slow, runs out of credit or picks something that is not allowed, the fixed rules choose instead.

For the choice, Claude gets record numbers, amounts, distances and times, but no names, addresses or phone numbers. An opportunity shows who chose and why to the NGO admin only. When the amount is far too much or too little for the nearest hunger spot, the NGO admin still approves the place. To leave every choice to the fixed rules, set `claude_chooses` to `false` in `config.json`.

Safety checks, sums and approvals are always done by the code in `src/`.

## Your data

Everything is in `data/food-rescue.db`, including photos. Passwords are stored only as salted hashes. Delete the `data` folder to start again.

The starting records come from `seed/sample.json`, where the contacts, phone numbers, drivers and vehicles are made up. To use your own, put them in `seed/private.json` in the same shape. Git ignores that file, `.env` and `data/`.

## Reports, for the NGO admin only

The **Reports** tab shows a day, week, month or year in one of three versions: for the NGO team, for donors, and for food safety regulators such as FSSAI. Each version is put together on the server (`src/report.js`), so a donor's report never contains another donor's name or figures. Reports can be downloaded as CSV or printed; the app sends them to nobody.

The food safety version compares itself with Schedule II of the Food Safety and Standards (Recovery and Distribution of Surplus Food) Regulations, 2019. That list was read from a [published copy](https://www.casemine.com/act/in/5f5f11aa9fca195c05cce574), so check it against the official text before relying on it.

## Logs, for the NGO admin only

The admin's **Logs** tab shows whether the app is healthy, problems that donors and drivers report, and errors, warnings and notices.

- Donors and drivers report a problem with the button at the top of their page, or in the chat ("the app is not working", "my vehicle broke down"). The admin's answer goes back to their chat.
- An error shows the person a reference such as E12, which the admin can find in the list. The same error within a day is counted, not repeated.
- Photos, passwords, keys, email addresses and phone numbers are removed from error text before it is stored. A sign-in problem names an account only if it exists. Problem reports are kept as written.
- For each kind, the newest 300 entries of the last 30 days are kept.
- If the whole app is down, this page is too. Then use `npx wrangler tail`, or the logs in the Cloudflare dashboard.

## Voice to text

The **Speak** button in the chat turns spoken English into text in the message box. Nothing is sent until the person chooses Send.

- The browser does this, so it is free and needs no key. The browser may send the sound to its own speech service (Google for Chrome, Apple for Safari). This app never receives the sound.
- It needs a microphone, permission to use it, and usually an internet connection. In a browser without it, such as Firefox, the button is not shown. The microphone on a phone keyboard works there.
- "Twenty five kg" becomes "25 kg" and "D N four" becomes "DN4", so that the agent can read them.

## Live location

A driver can choose **Share my live location** on their page. The browser then sends the vehicle's position about every 30 seconds.

- **Choosing a vehicle:** the nearest free vehicle that can deliver in time is chosen, unless an AI is connected and chooses another that can. A live location is used if there is one from the last 10 minutes, otherwise the last known pincode.
- **Times:** each new position updates the expected pickup and drop times. They use a straight line plus 40% and the average speed in `config.json`, not traffic or real roads.
- **Who sees it:** the NGO admin, and the donor only while that vehicle is on their pickup. Only the latest position is kept. It is deleted when the driver stops sharing or signs out, or after a day.
- **Limit:** a web page can only send a location while it is open and the phone is awake.
- **Exact places:** put a Google Maps link that has the position (`?q=17.4300,78.4100`) on a donor or hunger spot. Without one, the centre of the pincode area is used, which can be a few km off.

## Rules used

The rules come from `my-agent-brief.pdf`. Rules D and E, and the data fields, come from `Food Rescue Agent Revised Brief (v2 draft).pdf`, because the first brief points to them without including them. The limits are in `config.json`.

These are additions that neither brief gives, so please check them:

- Average speed of 20 km/h and 15 minutes to load, used to check that food arrives in time.
- "Nearby" means within 10 km.
- Pincode distances are rough starter estimates. Correct them on the Distances tab.
- If a vehicle's location is unknown, the longest distance on record is assumed.
- The agent does not check whether a hunger spot already has another delivery on the way.
- An opportunity can exist without a hunger spot while the admin is deciding.

## Put it online with Cloudflare

The app runs as one Cloudflare Worker with one Durable Object, which holds the database and photos. The settings are in `wrangler.jsonc`. Run these in this folder, in PowerShell:

1. Install the tools: `npm.cmd install`
2. Sign in. This opens your browser: `npx.cmd wrangler login`
3. Upload the app: `npx.cmd wrangler deploy`. The first time, it may ask you to choose a `workers.dev` name. It then prints your web address.
4. Set the admin password, at least 10 characters: `npx.cmd wrangler secret put ADMIN_PASSWORD`. Type it when asked, never in the command. Until this is done the pages open, but nobody can sign in or register.
5. Optional, to have Claude read the messages: `npx.cmd wrangler secret put ANTHROPIC_API_KEY`

Then sign in at `/admin` on your new address, replace the sample drivers and contacts with your own, and give each driver a setup code.

Good to know:

- The online copy starts with the sample records. Nothing is copied from `data/` or `seed/private.json`.
- `ADMIN_PASSWORD` only sets the first password. After that, change it on the Account tab.
- To publish a later change, run step 3 again. The online data stays.
- Cloudflare's free plan allows 100,000 requests, 5 million database rows read and 100,000 rows written per day, and 1 GB of data for this app. Open pages check for news every 10 seconds, about 8,600 requests a day for a page that is always in view.
- The app has no backup or export button.

## Tests

See [docs/testing.md](docs/testing.md) for every saved test, how to run it, and the steps for a live rescue. `npm test` is the main one.
