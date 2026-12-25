# AnnSetu: user guide

Dec 25, 2026

## What the app does

AnnSetu moves surplus food from donors to people who need it. An agent arranges each rescue, and the NGO admin decides whenever a judgement is needed.

**Main features**

- **Chat or voice:** donors, drivers and the NGO admin can type or speak to the agent in English, or use buttons and forms.
- **Automatic matching:** the agent finds a suitable hunger spot and the nearest free vehicle that can deliver in time.
- **Live location:** drivers can share where they are, so the donor and the NGO admin can follow the pickup and drop.
- **Food safety and proof:** drivers confirm the amounts, answer a food check and send photos.
- **A person decides:** anything unsafe, unclear or very different from the estimate waits for the NGO admin.
- **Records by chat:** the NGO admin can add and look up donors, hunger spots, drivers and opportunities.
- **Token usage:** each rescue shows the tokens used by the donor, driver and NGO admin.
- **Logs and problem reports:** the NGO admin sees errors, and answers problems that donors and drivers report.
- **Reports:** daily, weekly, monthly and yearly reports for the NGO team, donors and food safety regulators.
- **Separate sign-ins:** donors and drivers see only their own requests and jobs.

The app is at [nofoodwaste.nfwcomp.workers.dev](https://nofoodwaste.nfwcomp.workers.dev). It has one page for each kind of user, and every page has a chat with the agent.

| Page | Who uses it | What they do there |
| --- | --- | --- |
| [Donor](https://nofoodwaste.nfwcomp.workers.dev/donor) | Hotels, schools, canteens and others with surplus food | Ask for a pickup and follow it |
| [Driver](https://nofoodwaste.nfwcomp.workers.dev/driver) | Drivers of the collection vehicles | Accept, collect and deliver |
| [NGO admin](https://nofoodwaste.nfwcomp.workers.dev/admin) | The NGO’s coordinator | Approve, decide, keep records and close |

Each rescue is called an opportunity and has a number such as OPP0001. Its status moves in this order:

1. **Requested:** the donor has asked, and the agent arranges a hunger spot and a vehicle.
2. **In-Progress:** the driver has collected the food.
3. **Delivered:** the driver has handed it over.
4. **Closed:** the NGO admin has checked the proof.

## Try it without signing up

Open the [practice chat](https://nofoodwaste.nfwcomp.workers.dev/try) and choose **Start the practice chat**. You play a kitchen with surplus food, and the agent arranges a pretend pickup.

- Nothing in it is real: no driver comes, and the NGO admin does not see it.
- Each person gets their own private practice chat of up to 30 messages. It is deleted after an hour. **Start again** opens a new one.
- It covers the donor’s side only. Use made-up names and numbers.

## Sign in for the first time

Everyone chooses their own password. The NGO admin never sees the passwords of donors or drivers.

| Who | User ID | How to get a password |
| --- | --- | --- |
| New donor | Donor ID, such as DN6, shown when you register | Choose **Register as a donor**, then wait for the NGO admin to approve you |
| Donor added by the NGO | Donor ID | Ask the NGO admin for a setup code, then choose **I have a setup code** |
| Driver | Complete vehicle number, such as TS00ZZ1001 | Ask the NGO admin for a setup code, then choose **I have a setup code** |
| NGO admin | admin | Set by the person who runs the app, and changed on the **Account** tab |

A setup code works once, within 24 hours. If you forget your password, ask the NGO admin for a new code.

Five wrong passwords pause sign-in for that account for 15 minutes.

## Donor

### Ask for a pickup

1. In the chat, say what food you have, how much, when it is ready and until when it is safe to eat. For example: “25 kg rice and 10 kg dal, ready by 2 pm, safe until 6 pm”. For a time after midnight, say “2 am tomorrow”.
2. If something is missing, the agent asks for it once.
3. The agent replies with the opportunity number, the driver and the hunger spot.

You can use the **Ask for a pickup** form instead. For food counted in plates or packets, also say how many people it serves.

If you ask for the same food twice within 2 hours, the agent checks whether it is a new batch.

### Follow the pickup

- Your page shows the status, the driver and the expected pickup and drop times.
- If the driver shares a live location, you also see how far away the vehicle is, with a map link. This ends when the food is delivered.
- You can ask in the chat, for example “where is the driver”, “driver’s phone number” or “my past requests”.

You see only your own requests.

## Driver

### Share your live location

Choose **Share my live location** at the top of your page and allow it when the browser asks. The nearest free vehicle then gets each pickup.

Keep the page open. Sharing pauses if you lock the phone or open another app. Choose **Stop sharing** at any time, and your location is deleted.

### Do a job

1. **Accept it.** Choose **Accept this pickup** or say “accept”, within 15 minutes.
2. **Count the food.** Say what you collected, for example “24 kg rice, dal same”. The agent compares it with the donor’s estimate.
3. **Answer the food check.** Say when it was cooked, whether it is hot or chilled, whether it is covered, and whether it looks and smells normal. One message is enough: “cooked 1 hour ago, held hot, covered, looks and smells normal”.
4. **Add a photo.** Choose **Photo** in the chat, pick or take a picture, and choose **Send**.
5. **Confirm the pickup.** Read the summary and reply “yes”.
6. **Deliver it.** After you hand the food over, say “delivered” and send a photo.

The **Confirm pickup** and **Confirm delivery** buttons open forms that do the same.

If the agent says “please hold”, wait. The NGO admin is making a decision about the food.

## NGO admin

| Tab | What you do there |
| --- | --- |
| Approvals | Decide what the agent could not decide, and approve new donors and hunger spots |
| Opportunities | See every rescue, its vehicle, times and token usage. Open one to close it, or to change or delete it before it is closed |
| Reports | See and share what was achieved in a day, week, month or year |
| Donors | Add, edit, approve or suspend donors, and make setup codes |
| Hunger spots | Add, edit, check and approve the places that receive food |
| Vehicles and drivers | Add and edit drivers, make setup codes, and see shared live locations |
| Distances | Correct the distance between two pincodes |
| Costs | See the tokens and cost of each opportunity’s conversations |
| Logs | See app health, reported problems, errors and recent activity |
| Account | Change your password |

### Decide

Each decision shows what the agent knows, what it does not know, and the options. Where the food’s safety, amount or destination is in question, it waits until you choose.

### Make a report

1. Open the **Reports** tab and choose who the report is for.
2. Choose **Daily**, **Weekly**, **Monthly** or **Yearly**. Use **Previous**, **Next** or the date to move to another period. Weeks start on Monday.
3. Choose **Download for Excel**, or **Print or save as PDF**, and share the file yourself. The agent does not send reports to anyone.

| Report for | What it shows |
| --- | --- |
| NGO team | Food delivered, people fed and deliveries, compared with the period before, with a breakdown by donor, hunger spot, driver and kind of food |
| Donors | The same results for one donor, with each of their rescues. No other donor is named. **All donors together, no names** makes a version for everyone |
| Food safety regulators, such as FSSAI | Every collection, including food that was stopped: the food check, the times, where it went, and what a person decided |

- A rescue counts on the day its food was delivered. The people fed are added when you close it.
- Anything closed without proof is left out of the NGO team and donor reports. The food safety report still lists it.
- The food safety report is not an official FSSAI form. It shows which records on FSSAI’s Schedule II list the app keeps. It does not keep batch numbers, the food’s temperature or your NGO’s address.
- You can also ask the agent, for example “report for last month”.

### Close an opportunity

1. Open it, or say “close OPP0001” and choose **Check and close**.
2. Check the photos and amounts.
3. Enter how many people were fed, as reported by the hunger spot, and choose **Close**.

If proof is missing you must give a reason, and it is left out of the confirmed totals. The agent then posts the cost of the conversations.

### Add records by chat

Say “add a donor”, “add a hunger spot” or “add a driver”. The agent asks for each detail, shows a summary and saves it when you say “yes”. A new hunger spot gets food only after you check and approve it.

### Set exact positions

Edit a donor or hunger spot and enter a map link that contains its coordinates, such as `https://maps.google.com/?q=17.4300,78.4100`. Without one, the app uses the centre of the pincode area, which can be a few km off.

### Handle problems

Reported problems appear on the **Logs** tab and in your chat. Choose **Resolve** and write an answer, which goes to that person’s chat. If someone gives you a reference such as E12, find it in the list and choose **Details**.

## What to say to the agent

| Who | You want to | Say, for example |
| --- | --- | --- |
| Donor | Offer food | “20 kg roti and 6 kg curry, ready now, safe until 9 pm” |
| Donor | Find the driver | “where is the driver” |
| Donor | See earlier requests | “my past requests” |
| Driver | See the estimate | “what did the donor estimate” |
| Driver | Find the drop | “where do I deliver” |
| Driver | Know the arrival time | “when will I reach” |
| NGO admin | See what is waiting | “what is pending” |
| NGO admin | Look something up | “which drivers are free”, “phone of DN3” |
| NGO admin | Follow vehicles | “where are the vehicles” |
| NGO admin | See totals | “summary”, “how many people were fed today” |
| NGO admin | Compare results | “who donated the most this month”, “how much food did DN3 donate this year” |
| NGO admin | Check the app | “any errors or problems” |
| Donor or driver | Report a problem | “the app is not working”, or choose **Report a problem** |

To talk instead of typing, choose **Speak** and say it in English. Your words appear in the message box. Check them, then choose **Send**. If the button is missing, use the microphone on your phone’s keyboard.

The agent answers only questions about food rescue.

## How the agent decides

The agent follows fixed rules, and asks the NGO admin when a rule says a person must decide.

If Claude is connected, it chooses the hunger spot and driver from a list of choices that meet the rules. It weighs the amount, distance, time left, and who had food or jobs lately. If Claude is not connected or cannot answer, the fixed rules below choose. The NGO admin can open an opportunity to see who chose and why.

| Situation | What happens |
| --- | --- |
| Choosing a hunger spot | The nearest approved one that suits the amount, counting 1 kg as food for 1 person |
| Far too much or too little food for the nearest hunger spot | The agent plans another place, or a split between two, even if nothing fits well. The NGO admin approves it or chooses another |
| Choosing a vehicle | The nearest free vehicle that can deliver before the safe time |
| No vehicle location is known | A random free vehicle that can deliver in time |
| No free vehicle can deliver in time | The NGO admin chooses |
| Driver does not accept in 15 minutes | The NGO admin is asked what to do |
| Collected amount differs from the estimate by more than 25% | The agent works out the best hunger spot again for the real amount, and plans to keep or change it. Delivery waits until the NGO admin approves |
| A food check answer is “no” or “unsure” | Delivery waits for the NGO admin |
| Food passes its safe time before delivery | Delivery stops until the NGO admin decides |

A vehicle’s location comes from its live location in the last 10 minutes, or else its last known pincode. Times use straight-line distance plus 40% and an average of 20 km/h, not live traffic.

## Fix common problems

| Problem | What to do |
| --- | --- |
| A new button or feature is missing | Refresh the page |
| “Your registration is waiting” | Ask the NGO admin to approve you |
| Setup code does not work | Ask for a new one. Each code works once, within 24 hours |
| “Too many tries” | Wait 15 minutes |
| Microphone or location is blocked | Allow it for this site in the browser’s settings, then try again |
| Location says “Not sharing” or stops updating | Open the driver page again and keep the phone awake |
| The agent misreads a message | Say it again more simply, or use the form |
| “Something went wrong” with a reference such as E12 | Try again. If it repeats, give the NGO admin the reference |
