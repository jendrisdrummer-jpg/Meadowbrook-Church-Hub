# Two-step sign-in

**Who it's for:** admins, and anyone who has the **Finance** switch (giving). About 5 minutes, once.

Because you can see or change important things, the hub asks for a second step when you sign in: a
6-digit code from an app on your phone. Even if someone learned your password, they couldn't get in
without your phone. You still sign in the usual way first (Google, an emailed code or your password),
then type the code. You do this once each time you sign in, not on every page.

If you aren't an admin and don't have the Finance switch, you'll never see this.

## Set it up (the first time)

1. **Get a free authenticator app** on your phone, if you don't have one. Any of these work:
   **Google Authenticator**, **Microsoft Authenticator**, or the **Passwords** app that's built
   into iPhones.
2. Sign in as usual. The hub shows **Let's add a second lock**.
3. **Add this account to your app.**
   - On a computer: open your app, choose to add an account, and **scan the picture** on the screen.
   - On your phone: tap **Open in my authenticator app**. It adds the account for you.
   - Or type the **key** (the letters in groups of four) into the app by hand.
4. Your app now shows a **6-digit code** that changes every 30 seconds. Type the current one
   into **The 6-digit code your app shows** and tap **Turn on two-step sign-in**.
5. **Save your backup codes.** You'll see ten. Tap **Copy the codes** and paste them somewhere safe,
   like a password manager. Each one works **once**, and we can't show them again. Then tap
   **I've saved these**.

## Signing in afterwards

Sign in as usual, then open your authenticator app and type the code. If your code is refused, wait
for the next one and try again. Make sure your phone's date and time are set to automatic.

After five wrong tries, the hub makes you wait about 15 minutes before it will check another code.

## Getting a new phone

**You still have the old phone:** open your menu (your name, or **More** on a phone) and choose
**Use a new phone**. Type a code from the old phone, then add the account to the new phone
the same way as the first time. Don't wipe the old phone until this is done.

**You don't have the old phone:** see the next part.

## Lost your phone?

- **You have your backup codes:** at the code step, tap **Use a backup code instead** and type one.
  You're in. Then open your menu, choose **Use a new phone**, and set up again. (Backup codes used up
  are gone; setting up again gives you ten fresh ones.)
- **You don't have them:** ask another admin to reset it. They open **Settings → Sign-in &
  accounts**, find you, and choose **Reset two-step sign-in**. The next time you sign in, you set it up
  again. Only ask for this when it is really you asking, in person or by a call they recognise.
- **You are the only admin:** whoever looks after the hub's hosting can reset it from Render. Ask them
  to follow "Two-step sign-in reset" in the developer notes ([development.md](../development.md#two-step-sign-in-reset-last-admin-escape-hatch)).

## For admins: resetting someone else

1. Open **Settings → Sign-in & accounts** and choose the person (or open their page in People and
   choose **Access**).
2. Under **Two-step sign-in**, tap **Reset two-step sign-in** and confirm.
3. Tell them to sign in again. They'll set it up from the start, and get new backup codes.

Settings → **Checks** shows whether two-step is ready on the server and how many people still need
to set it up. If it says the server's `MB_MFA_KEY` isn't set, the person who looks after the hosting
needs to add it first (see the runbook); until then nobody is asked for a code.

## The phone app

Admins and Finance people can sign in to the church app too. The same code step appears there, in the
same way. Staff who aren't admins and don't have Finance sign in as before.
