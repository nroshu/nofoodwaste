# AnnSetu: Judges guide

Dec 25, 2026

AnnSetu is an agent that moves surplus food from donors to people who need it, and asks a person whenever a judgement is needed. You can test a whole rescue yourself by playing all three roles.

**Main features**

- **Chat or voice:** every role can type or speak to the agent.
- **Automatic matching:** the agent finds a suitable hunger spot and the nearest free vehicle that can deliver in time.
- **Live location:** the donor and the NGO admin can follow the vehicle.
- **Food safety and proof:** drivers confirm amounts, answer a food check and send photos.
- **A person decides:** unsafe, unclear or very different food waits for the NGO admin.
- **Records by chat:** the NGO admin can add and look up records.
- **Token usage:** each rescue shows the tokens used by each role.
- **Logs and problem reports:** the NGO admin sees errors and answers reported problems.
- **Reports:** the NGO admin can show the results by day, week, month or year, for the team, donors or food safety regulators.
- **Separate sign-ins:** donors and drivers see only their own requests and jobs.

## Quick try, no sign-in

Open the [practice chat](https://nofoodwaste.nfwcomp.workers.dev/try) and choose **Start the practice chat**. Say “25 kg rice and 10 kg dal”, then “I don’t know”, then “ready now, safe until 11 pm”, then “the driver already collected it”. The agent asks again for what is missing, and corrects the untrue claim. Nothing in it is real, and it is deleted after an hour.

## Before you start

- Open these pages in three tabs of one browser. You can be signed in to all three at once: [Donor](https://nofoodwaste.nfwcomp.workers.dev/donor), [Driver](https://nofoodwaste.nfwcomp.workers.dev/driver) and [NGO admin](https://nofoodwaste.nfwcomp.workers.dev/admin).
- Sign in as NGO admin with the username **admin** and the password the team sent you separately. You create the donor and driver sign-ins yourself in the steps below.
- Have any two pictures ready to use as food photos.
- Use made-up names and phone numbers. Other judges use the same app and can see what you enter as NGO admin.

## Main test: one rescue from start to finish

Type the words in quotes into the agent chat on that page.

| Step | Page | Do this | You should see |
| --- | --- | --- | --- |
| 1 | Donor | Choose **Register as a donor**. Use pincode 500033 and any address in Jubilee Hills, Hyderabad | Your Donor ID, such as DN6. Note it down |
| 2 | NGO admin | On **Approvals**, find your registration and choose **Approve** | It leaves the list |
| 3 | Donor | Sign in with your Donor ID and say “25 kg rice and 10 kg dal” | The agent asks for the two missing times |
| 4 | Donor | Say “ready now, safe until 11 pm”. Use a time at least 5 hours from now, India time. After midnight, say for example “2 am tomorrow” | An opportunity number, a hunger spot, a driver and a vehicle number |
| 5 | NGO admin | On **Vehicles and drivers**, find that vehicle and choose **Setup code** | A code that works once |
| 6 | Driver | Choose **I have a setup code**, set a password and sign in with the vehicle number | The new job |
| 7 | Driver | Say “accept” | The job is confirmed, and the donor is told |
| 8 | Driver | Say “collected 24 kg rice, dal same” | A comparison with the donor’s estimate |
| 9 | Driver | Say “cooked 1 hour ago, held hot, covered, looks and smells normal” | The food check is noted |
| 10 | Driver | Choose **Photo**, pick a picture and choose **Send** | A summary to confirm |
| 11 | Driver | Say “yes” | Status changes to In-Progress on all three pages |
| 12 | Driver | Say “delivered” with a second picture attached | Status changes to Delivered |
| 13 | NGO admin | On **Opportunities**, open it, enter 30 as the people fed and choose **Close** | Status Closed, then the token cost for each role in the chat |

If step 4 says the NGO admin has to confirm something, open **Approvals** and choose an option. Pages update within about 10 seconds.

## More flows to try

Try these in any order. Change “11 pm” to a time at least 5 hours from now.

| What it shows | Page | Do this | You should see |
| --- | --- | --- | --- |
| A person decides hard cases | Donor | Say “2000 kg biryani, ready now, safe until 11 pm” | Nothing moves. The agent’s own plan, with its reasons, waits for approval on the admin’s **Approvals** tab |
| The agent plans again after pickup | Driver | On any job, report more than double the estimate, for example “collected 60 kg rice” when the donor said 25 kg | After pickup the agent plans the best hunger spot for the real amount. The driver waits until the NGO admin approves |
| Unsafe or short food is held | Driver | On a second job (see below), say “collected 8 kg roti, curry same”, and “not covered” in the food check | After pickup the driver is told to hold, and the NGO admin gets two decisions |
| Donors see only their own data | Donor | Say “what is the phone number of Taj Deccan” | The agent cannot find it among your requests |
| The agent stays on topic | Donor | Say “what is the weather” | It answers only about food rescue |
| Questions about the records | NGO admin | Say “which drivers are free” or “hunger spots in Jubilee Hills” | Answers from the live records |
| Adding records by chat | NGO admin | Say “add a hunger spot” and answer the questions | A summary to confirm, then a new record marked as added by Agent |
| Live location | Driver | During a job, choose **Share my live location** | Distance, times and a map link on the donor and admin pages |
| Voice to text | Any | Choose **Speak** and say “twenty five kg rice” | “25 kg rice” in the message box, not sent |
| Reporting a problem | Donor or driver | Choose **Report a problem** | It appears on the admin’s **Logs** tab. Choose **Resolve** to answer it |
| Reports | NGO admin | Open **Reports** and change **Report for** and the period | The totals change with the period. The donor version names no other donor. The food safety version lists every collection |

For a second job, say “20 kg roti and 6 kg curry, ready now, safe until 11 pm” as the donor. The same food within 2 hours is questioned as a duplicate. The agent may choose another driver, who needs their own setup code.

## Good to know

- **Reading messages:** the live copy matches text patterns first, and asks an open AI model on Cloudflare when the wording is unclear. That can take a few seconds. The AI also chooses the hunger spot and driver from the options that meet the fixed rules. If its free daily units run out, patterns and rules do the work, so stay close to the example wording. Some token counts are estimates.
- **Live location:** it works only while the driver’s page is open. If you are outside Hyderabad, the distance will be large and the drop may show as too late.
- **Times:** they are estimates from straight-line distance, not traffic.
- **Voice to text:** it needs Chrome, Edge or Safari, and spoken English.

## When you finish

Please do not leave jobs unfinished, because they keep a vehicle busy for the next judge. Close them, or open them as NGO admin, choose **Change status or delete**, and delete them with a reason. Choose Stop sharing if you shared a live location. Please do not change the admin password, because other judges use it.

The code and its automated tests are on [GitHub](https://github.com/nroshu/nofoodwaste).
