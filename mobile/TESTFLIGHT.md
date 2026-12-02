# Meadowbrook Hub on TestFlight (beta for a few members)

TestFlight is Apple's way to hand a pre-release app to testers. Members install Apple's free **TestFlight** app, then
install ours from it. Nothing goes in the public App Store. This page is for the person who has the Mac and the
church's Apple Developer account. You do not need to be a developer; every button is named.

**Never** type your Apple ID or password into a chat, an email to the team, or any file in this project. Only Xcode
and appstoreconnect.apple.com ever see them.

## What the app is called in each place (a decision for you)

| Where | Value | Note |
|---|---|---|
| Bundle id (the app's permanent Apple name) | `church.meadowbrook.hub.beta` | Set in `church.config.json` and in Xcode. A bundle id can't be renamed once an app record uses it, so settle it before step 5. |
| Name in App Store Connect and TestFlight | `Meadowbrook Hub Beta` | Must be unique across the whole App Store. If Apple says it's taken, add a word ("Meadowbrook Church Hub Beta"). Can be changed later. |
| Name under the icon on the phone | `Meadowbrook Hub` | Set in `ios/App/App/Info.plist` (`CFBundleDisplayName`). Different from the Subsplash app's name on purpose, so members with both don't see two identical icons. |

The beta has its **own** bundle id on purpose. Never upload Hub builds to the Subsplash app's record while Subsplash
still runs it (see the last section).

## Before you start

- A Mac with **Xcode** (current version from the Mac App Store) and **Node 22 or newer**.
- Your own Apple ID signed in to Xcode (Xcode, Settings, Accounts, **+**) with access to the church's team.
- The project folder on the Mac with `npm install` already run in `mobile/` (see [README.md](README.md) steps 1 to 5).
- The Hub address in `church.config.json` (`hostedUrl`) is the live Hub, not the demo. Leave it as it is unless you
  were told to point the beta somewhere else.
- The church's Apple Developer Program membership is active and the **Account Holder** has accepted any new
  agreements. If App Store Connect shows a yellow banner about an agreement, only the Account Holder can accept it,
  and until they do you cannot create apps or upload.

## Part 1: check your role (5 minutes)

1. Go to **appstoreconnect.apple.com** and sign in.
2. Click **Users and Access** (top of the home page).
3. Find your own name in the **People** list and read the **Role** column.
   - **Account Holder**, **Admin** or **App Manager** can create the app record and upload builds. Carry on.
   - **Developer**, **Marketing**, **Customer Support** or **Sales** cannot create an app. Ask the Account Holder (or
     an Admin) to open your row and change your role to **App Manager** (or **Admin**), then sign out and in again.
4. Also open **developer.apple.com/account** and sign in. If it says you need to accept an agreement, or the
   membership has lapsed, stop and tell the Account Holder.

Note: whether Xcode can create the signing certificate for you depends on your role. If step 12 says it can't,
ask an **Admin** or the **Account Holder** to do that one step, or to make you an Admin for the day.

## Part 2: register the bundle id and create the app record (10 minutes)

You can skip step 5 if you would rather let Xcode register the id for you in step 10; doing it here is easier to
follow because you can see the result.

5. On **developer.apple.com/account** click **Certificates, Identifiers & Profiles**, then **Identifiers**, then the
   blue **+**.
   1. Choose **App IDs**, **Continue**, choose **App**, **Continue**.
   2. **Description:** `Meadowbrook Hub Beta`.
   3. **Bundle ID:** choose **Explicit** and type `church.meadowbrook.hub.beta` exactly.
   4. Leave **Capabilities** alone (the beta needs none; notifications come later).
   5. **Continue**, then **Register**.
6. On **appstoreconnect.apple.com** click **Apps**, then the blue **+** at the top left, then **New App**.
   1. **Platforms:** tick **iOS**.
   2. **Name:** `Meadowbrook Hub Beta`.
   3. **Primary Language:** English (U.S.).
   4. **Bundle ID:** choose `Meadowbrook Hub Beta - church.meadowbrook.hub.beta` from the list. If it isn't listed, step 5
      didn't save, or give the page a minute and reload.
   5. **SKU:** any private label you like, for example `meadowbrook-hub-beta`. Members never see it. It can't be
      changed later.
   6. **User Access:** Full Access.
   7. Click **Create**.
7. You are now on the app's page. You do **not** need to fill in screenshots, description or categories for TestFlight.
   (Those belong to the real App Store version later.)

**While you are looking at the Apps list:** is there already a "Meadowbrook Church" app there? That is the question in
the last section. Do not touch it. Write down what you see.

## Part 3: build and upload from Xcode (30 to 60 minutes the first time)

8. In Terminal, in the `mobile` folder, run `npm run sync`. Then run `npx cap open ios`. Xcode opens.
9. In the left list click **App** (the blue icon at the very top), then in the middle choose **App** under
   **TARGETS**, then the **Signing & Capabilities** tab.
10. Tick **Automatically manage signing** (it should already be ticked). Under **Team** choose the **church's
    team**, not "(Personal Team)". Under **Bundle Identifier** check it reads `church.meadowbrook.hub.beta`.
    Xcode saves your team into the project file (`project.pbxproj`). Do **not** commit that change back to GitHub;
    it is only for your Mac.
11. Click the **General** tab. Check **Display Name** says `Meadowbrook Hub`, **Version** says `1.0` and **Build**
    says `1`. (Every upload needs a **Build** number higher than the last one; see "Sending a new build" below.)
12. At the top of Xcode, click the device menu (it shows an iPhone name) and choose **Any iOS Device (arm64)**.
    If Xcode shows a red signing error, read it: usually "No account" (sign in under Settings, Accounts) or "No
    certificate" (ask an Admin, see Part 1).
13. Menu bar: **Product**, then **Archive**. Wait a few minutes. When it finishes, the **Organizer** window opens
    on the **Archives** list. (If it doesn't, Xcode menu **Window**, **Organizer**.)
14. Click your new archive, then the blue **Distribute App** button on the right.
15. Choose **App Store Connect**, **Next**. Choose **Upload**, **Next**.
16. Leave the defaults on the next screens (including "Manage Version and Build Number" if shown, and automatic
    signing), clicking **Next**, then **Upload**. If Xcode asks about the encryption/export question, the project
    already says "no non-exempt encryption" so it should not ask.
17. When it says **Upload Successful**, click **Done**.
18. **Wait.** Apple "processes" the build. In App Store Connect open your app, then the **TestFlight** tab. The build
    appears under **iOS Builds** with a spinning "Processing" label, usually within 5 to 30 minutes, sometimes
    longer. You will also get an email, either "build has completed processing" or a list of problems. If problems:
    copy the email text to the developer; do not guess.
19. When processing finishes the build may show **Missing Compliance** with a yellow warning. Our project says it
    only uses standard HTTPS, so this should not appear. If it does, click **Manage**, choose **None of the
    algorithms mentioned above** (the app uses only encryption built into iOS), and save.

## Part 4: test it yourself first (internal testing, no Apple review)

Internal testers are people who are **users on your App Store Connect team** (up to 100). They get builds minutes
after processing, with no review. The cost: each one gets an App Store Connect login for your team. Use the lowest
role that works and only for people you trust (staff, not general members). Members use Part 5 instead.

20. In App Store Connect: **Users and Access**, **People**, **+**. Enter their name and the email of their Apple ID,
    choose a low role such as **Marketing** or **Customer Support**, leave **Apps** on only your beta app if it
    offers that choice, **Invite**. They accept the email invitation first.
    (You, as a team member, can be an internal tester without any invite.)
21. Open your app, **TestFlight** tab. In the left list, beside **Internal Testing**, click **+**, name the group
    (for example `Staff`), and tick **Enable automatic distribution** so new builds are offered automatically.
22. Open the group, click **+** beside **Testers**, tick the people, **Add**.
23. Each tester gets an email from TestFlight. Section "How members install it" below applies to them too.
24. Work through "What to test on the phone" in [README.md](README.md) before you invite anyone else.

## Part 5: invite members (external testing, needs a short Apple review the first time)

External testers are anyone with an email address or the public link: up to 10,000, no team login. Apple reviews
the **first build of each version** before external testers can get it (a "Beta App Review"; usually about a day,
but not guaranteed). Later builds of the same version are normally approved without another full review.

25. In **TestFlight**, left list, beside **External Testing** click **+**. Name the group (for example `Members`).
26. Click **Test Information** (left list, under the app name). Fill in:
    - **Beta App Description:** "Meadowbrook's member app for a small beta. It shows your church's schedule,
      messages and information in a phone app. Tell us what is confusing or broken."
    - **Feedback Email:** a church mailbox someone reads (not a personal one if you can avoid it).
    - **Privacy Policy URL:** your Hub's privacy page, the live address followed by `/privacy`, for example
      `https://meadowbrook-church-hub.onrender.com/privacy` (read it first so you stand behind what it says).
    - **Contact Information:** your name, phone, email (Apple's reviewer may call).
    - **Sign-In Information:** tick **Sign-in required** and enter the reviewer account (below).
    - **Review notes** (the box is also called "Notes"): paste the text below.
27. In the **Builds** section of the group click **+**, choose the processed build. Fill **What to Test** (below).
    Click **Submit for Review**. Status shows **Waiting for Review**, then **In Review**, then **Approved**.
28. When approved, in the group either:
    - **Add testers by email:** click **+** beside **Testers**, **Add New Testers**, type each member's first
      name, last name and email, **Add**. They are emailed an invitation; or
    - **Public link:** in the group click **Enable Public Link**, set a **limit** (for example 25), and copy the
      link. Anyone who has the link and installs TestFlight can join until the limit, so send it only to people you
      mean. **Disable** the link when you have enough testers.
29. Remember you can remove a tester or turn off a group at any time.

### What to Test (paste this per build; it can be changed)

> Please sign in with your usual email (you can use a code or a password) and spend 10 minutes looking around.
> Try: Home; My schedule (accept or decline a request if you have one); Chat (send a message and a photo); Watch;
> More. Tap links and files and check you can always get back. Turn your phone sideways once. Tell us anything that
> looks wrong, loads slowly, or has a word you don't understand. Giving opens in Safari on purpose.

### Notes for the reviewer (paste into Review notes)

> This is a beta of the Meadowbrook Church member app, for a small group of congregation members. The app is a
> native iOS shell around the church's member web application at https://meadowbrook-church-hub.onrender.com/app/.
> The web app is the church's own (it is not a third-party site or a template). Native features the shell adds:
> swipe-from-edge back navigation, a bundled offline screen with a retry button, an in-app viewer for church files
> (PDFs, pictures, audio), camera and photo-library access to attach pictures to church chat and to join video
> calls, and system handling of links (other sites open in Safari). Sign-in is required: members sign in with their
> email and a password or a one-time email code. Google sign-in is hidden inside the app. Giving opens in Safari and
> is not processed in the app. There is no in-app purchase. Push notifications are not in this build.
> Reviewer account: email REVIEWER-EMAIL, password REVIEWER-PASSWORD (a limited account; it can see a normal
> member's screens only). If sign-in fails, please contact CONTACT-EMAIL.

Replace the three capital placeholders with real values **in App Store Connect only**, never in a file you commit.
Don't write `REVIEWER-EMAIL` or the password into this repo.

### Create the reviewer account safely

Apple's reviewer cannot read your email, so the account must work with an email and a **password**, set by you in
advance. It should be an ordinary account with nothing sensitive behind it.

a. Decide on a mailbox you control for it (a church address like `appreview@yourchurch.org`, or a plus-address of
   your own such as `you+appreview@gmail.com`, if your email provider supports that).
b. In the Hub (as an admin): **People**, add a person called "App Reviewer" with that email. Do **not** put the person
   on any team, in a small group, in a family with real people, or give them any role above **Volunteer**, any
   Finance, check-in, medical-information or other switch. Give them one campus at most.
c. The account must be a **confirmed** one. An upcoming Hub change makes a sign-up whose email was never confirmed
   show as "waiting" rather than usable. So, before you give it to Apple, sign in once yourself as that person on the
   website (`/app/` in a private browser window), enter the mailbox's email, type the **code emailed to that
   mailbox** (that confirms it) and **choose a password** (at least 8 characters). Then sign out, sign in again with
   the password to prove it works, and check the person is linked and not marked "waiting".
d. Use a long, random password that you don't use anywhere else. Type it only into App Store Connect.
e. Open the Hub as that account and read every screen once: what it shows is exactly what the reviewer (and anyone
   who sees the review notes) can see. If real members' names, phone numbers or chat messages show, that account
   is too powerful for this purpose; restrict it before you submit.
f. After the review is approved and the beta is finished, set that person's access to inactive (or delete the
   account) and change the password. Apple may re-review later builds, so keep it until the beta ends.

## How members install it

Send this to testers (and read it yourself first):

1. On your iPhone, install **TestFlight** from the App Store (free, made by Apple).
2. Open the invitation email on your iPhone and tap **View in TestFlight** (or open the public link on your
   iPhone). TestFlight opens.
3. Tap **Accept**, then **Install**. The app appears with the name **Meadowbrook Hub**.
4. Open it and sign in with your email, as on the website. Tap **Try again** if it says it can't reach us.
5. Feedback: in TestFlight, tap the app, then **Send Beta Feedback** (it can attach a screenshot), or reply to the
   email you were sent.

Good to know: each build **expires after 90 days**, and the app stops opening then. TestFlight reminds testers and
offers new builds. To keep the beta going upload a fresh build before that. The phone needs a recent iOS (the app
asks for iOS 15 or newer).

## Sending a new build

1. In Xcode, **App** target, **General** tab, raise **Build** by one (`2`, `3`, ...). Apple refuses an upload whose
   build number it has already seen for that version. Change **Version** (for example `1.1`) only for a bigger
   release, and then the first build of the new version goes to external review again.
2. `npm run sync` in `mobile/` (pick up any changes to the church settings).
3. **Product**, **Archive**, then **Distribute App**, **App Store Connect**, **Upload** (steps 13 to 17).
4. After processing, internal testers get it automatically. For the external group open **TestFlight**, the group,
   **Builds**, **+**, choose the new build, fill **What to Test**, and submit. Testers update from TestFlight.
5. The hosted Hub updates by itself every time it is deployed, so most changes need **no** new build. A new build is
   needed only when something in `mobile/` changes (icon, name, permissions, Swift code).

## What was checked, and what wasn't

The project was prepared and its settings checked by reading files and an automated test (`npm test`, file
`test/mobile-config.test.js`). Nobody has yet built, archived or uploaded it in Xcode, so the first archive may show
a small problem this page doesn't predict. Send the exact message to the developer.

## Replacing the Subsplash app later

Today the members have the **Subsplash-built Meadowbrook app** from the App Store. The goal, if leadership agrees to
move to the Hub, is that members **keep the same app and just update it**. This section says what is likely true and
what you must check; Apple's rules and your contract with Subsplash have the last word.

**What must be true**

- Members keep the same app only if the Hub's build goes out as an **update to the existing App Store app**: the same
  app record and the same bundle id as today's Subsplash app. A different bundle id is a different app, which means a
  new download and a new listing, and the old one has to be retired.
- To publish an update, **the existing app has to be in the church's own App Store Connect account**. If Subsplash
  published it under **Subsplash's** developer account (many app vendors do), you can't update it, and neither can
  we. In that case the app must be **transferred**. Apple supports transferring an app between two developer
  accounts, with conditions (for example, the receiving account must be a paid member in good standing, and
  the sender must start the transfer and meet Apple's requirements about pending submissions and certain features).
  **Subsplash would have to agree and start it.** Apple's own page "Transfer an app" in App Store Connect Help lists
  the current conditions; read it before the conversation.
- When the app moves, who holds the signing certificates, push keys and the account of record, and what happens
  to existing reviews and ratings, depends on the transfer. Don't assume any of it.

**What to check (you can do the first today, with no risk)**

1. In App Store Connect, **Apps**. Is a Meadowbrook Church app listed there, with the Subsplash-era bundle id? If
   **yes**, the church owns the record and an update is possible. If **no**, it lives under Subsplash.
2. Look at the app's page on the App Store from an iPhone: tap **Developer** or **Seller** under the name. If it says
   Subsplash (or similar), it is under their account.
3. Ask Subsplash (writing, through the church's account contact): (a) under which account the app is published;
   (b) whether they will transfer it to the church's account and how long that takes; (c) what the contract says
   about ending, notice and fees; (d) what they will keep running (push, media, giving) and until when; (e) who
   holds the signing certificates and push keys.
4. Write down the **current bundle id** and **current version number** of the live app. The Hub's version must be
   higher than the live version.

**What happens at cutover** (not now)

- The Hub build **takes over the existing bundle id and record**: we change the bundle id in
  `church.config.json` and Xcode from `church.meadowbrook.hub.beta` to the existing one (we'd confirm the exact
  steps then, including the signing identity and any push set-up), then upload it as a new version of that app,
  and submit it for **App Review** like any update.
- Members get it through their normal app update. They sign in to the Hub with their email; their data does
  not come from Subsplash by itself. Subsplash people and kids' check-in data are a separate project (see
  [the cutover plan](../docs/plans/child-safety/subsplash-cutover.md)).
- **Never upload Hub builds to the Subsplash app's record while Subsplash still runs it.** It would put an unready
  app in front of the whole church and could break their app. Keep the beta on its own id until the cutover day.
- The beta (`church.meadowbrook.hub.beta`) can stay as a private test app, or be removed, afterwards.

**Review risk to plan for.** Apple can refuse apps that are mostly a website in a frame (App Review Guideline
**4.2, Minimum Functionality**), and guideline 4.2.6 targets apps made from a commercial template. The Hub is the
church's own software, not a template, but a thin shell with no native features is the thing reviewers push back
on. The approved plan lists the native features to add for that reason (native notifications, Face ID unlock, deep
links, unread badge, share sheet) and the other store rules: in-app **account deletion** (5.1.1(v)), **Sign in with
Apple** if Google sign-in is offered in the app (4.8), and giving outside the app (3.2.1/3.2.2). See
[docs/plans/mobile-and-multichurch/plan.md](../docs/plans/mobile-and-multichurch/plan.md) (the "Apple 4.2" item) and
[master-product-roadmap.md](../docs/master-product-roadmap.md) (section 12, items 21 and 22). The beta build has
**none of the push or Face ID work yet**, so passing TestFlight review does **not** mean a later
App Store review will pass.

**Account deletion (5.1.1(v)) is now addressed, request-based.** The member app has More → Account → Delete my account
(also in the Hub's name menu). It explains what happens, how long it takes (the office reviews it, usually within a few
days) and who to contact, and sends a request that an admin approves or cancels in Settings → Sign-in & accounts. Apple
allows a manual review step as long as the person is told this. Before submitting, the church should set **Settings →
Church → Account questions** (who to contact), make sure an admin checks Settings → Checks for waiting requests, and say so
in the review notes. Deleting an account never removes the person's record in People (family, giving statements, serving
history), and the screen says so. See [docs/permissions.md](../docs/permissions.md). Expect another round of review work before the real update.
