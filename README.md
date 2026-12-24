# Food rescue agent

One agent, three pages. Each has its own sign-in, a chat box, and buttons for the same actions.

| Page | Address | Sign in with |
|---|---|---|
| Donor | http://localhost:8787/donor | Donor ID and the password the donor chose |
| NGO admin | http://localhost:8787/admin | `admin` and the `ADMIN_PASSWORD` you set in `.env` |
| Driver | http://localhost:8787/driver | Complete vehicle number, and its last 4 digits |

## Start it

1. Install Node.js 24 or newer.
2. Copy `.env.example` to `.env` and set `ADMIN_PASSWORD`. If you leave it empty, the first start prints a random one.
3. Double-click `start.cmd` on Windows, or run `npm start`. Keep the window open while you use the pages.

Donors DN1 to DN5 are starting records without passwords. On the admin page, open Donors and choose **Setup code**. The donor uses the code once to choose a password. New donors choose a password when they register.

## Connect Claude (optional)

Without a key, the agent reads chat messages with simple text patterns, and the cost report is an estimate. To have Claude read messages and report real token counts:

1. Run `npm install` in this folder.
2. Add your API key to `.env`.
3. Restart. The model and prices are in `config.json`.

Claude only turns a message into fields. The rules, sums and approvals are always done by the code in `src/`.

## Your data

Everything is in `data/food-rescue.db`, including photos. Passwords are stored only as salted hashes. Delete the `data` folder to start again.

The starting records come from `seed/sample.json`, where the contacts, phone numbers, drivers and vehicles are made up. To use your own, put them in `seed/private.json` in the same shape. Git ignores that file, `.env` and `data/`.

## Rules used

The rules come from `my-agent-brief.pdf`. Rules D and E, and the data fields, come from `Food Rescue Agent Revised Brief (v2 draft).pdf`, because the first brief points to them without including them. The limits are in `config.json`.

These are additions that neither brief gives, so please check them:

- Average speed of 20 km/h and 15 minutes to load, used to check that food arrives in time.
- "Nearby" means within 10 km.
- Pincode distances are rough starter estimates. Correct them on the Distances tab.
- If a vehicle's location is unknown, the longest distance on record is assumed.
- The agent does not check whether a hunger spot already has another delivery on the way.
- An opportunity can exist without a hunger spot while the admin is deciding.

## Before you put it online

It answers only on this computer. To publish it you need HTTPS, `SECURE_COOKIES=1`, a new admin password, and a stronger driver sign-in: anyone who sees a vehicle's number plate can work out the current one.

## Tests

`npm test`
