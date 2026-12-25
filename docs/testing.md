# AnnSetu: saved tests

Run these commands in the app's folder, after `npm install`. A test passed if the end of its output shows `fail 0`, or for the secrets check `0 problems found`.

| Command | What it checks | Touches the live site? |
| --- | --- | --- |
| `npm test` | Every feature, driver assignment, the Judges guide and the practice chat, on made-up data in memory | No |
| `npm run test:assignment` | Only which driver gets a job, with and without live locations. Prints each choice | No |
| `npm run test:guide` | Only the steps and example words in the [Judges guide](judges-guide.md) | No |
| `npm run test:practice` | Only the practice chat, and the replies to missing details, untrue claims and "ignore your rules" | No |
| `npm run test:outage` | Only what happens when Claude stops or the tokens run out: a whole rescue for each kind of failure | No |
| `npm run test:ai` | Only Cloudflare AI, with a stand-in: what it may change, what it may never change, and each way it can fail | No |
| `npm run test:real-ai` | Part of a rescue in loose wording with the **real** Cloudflare AI, on this computer with a throwaway database. Needs `npx wrangler login` and uses about 100 of the 10,000 free daily units | No |
| `npm run test:choice` | Only Claude choosing the hunger spot and driver: what it may choose, what it is told, and the fixed rules taking over when it fails | No |
| `npm run test:report` | Only the reports: periods, totals, what each audience can see, and who can open them | No |
| `npm run test:cloudflare` | The Cloudflare version in Cloudflare's local runtime, with a throwaway database and a stand-in for Claude. Takes about a minute | No |
| `npm run test:live` | The live pages match this project, records need a sign-in, and private files are not served | Yes, but it never signs in and changes no records |
| `npm run check:secrets` | No passwords, keys or private records are in the files for GitHub. Run it before every commit | No |

`npm run test:live` fails if you changed a page and have not uploaded it yet. To check another address, set `LIVE_URL` first.

On Windows, if PowerShell refuses to run `npm`, use `npm.cmd` instead.

## Live rescue, by hand

This tests the live site signed in. It needs a person, because passwords are not saved in any file. Use made-up names only.

1. Note the totals at the top of the [NGO admin page](https://nofoodwaste.nfwcomp.workers.dev/admin).
2. Follow steps 1 to 12 of the main test in the [Judges guide](judges-guide.md). Name the donor "TEST Kitchen (delete me)". For the two photos, use `test/pictures/pickup.png` and `test/pictures/delivery.png`.
3. While the driver has the job, choose **Share my live location** on the driver page. As the donor, ask "where is the driver" and "driver's phone number". Then choose **Stop sharing**.
4. As NGO admin, ask "which drivers are free" and "any errors or problems". Look at the token usage on **Opportunities** and at the **Logs** tab.
5. Delete the test request **before closing it**: open it, choose **Change status or delete**, give a reason and delete it. A closed request cannot be deleted on the page, and it stays in the totals.
6. Check that the totals are the same as in step 1 and that the vehicle is free.
7. On **Donors**, choose **Suspend** for the test donor. It then shows as Requested and waits on **Approvals**. Do not approve it.
8. Sign out on all three pages.

The driver you used keeps the password you typed. Give a real driver of that vehicle a new setup code.

## Not covered by any saved test

- A practice chat deleting itself after an hour on Cloudflare. The local version of this is tested
- A real phone's camera, microphone and GPS
- Real replies and choices from Claude. The tests use a stand-in, and the live copy has no key. Cloudflare AI is tested for real with `npm run test:real-ai`
