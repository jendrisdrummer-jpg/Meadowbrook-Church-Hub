# Two-step sign-in

**Who it's for:** admins, and anyone who has the **Finance** switch (giving). About 2 minutes, once.

Because you can see or change important things, the hub asks for a second step when you sign in: a
6-digit code. Even if someone learned your password, they couldn't get in without it. You still sign
in the usual way first (Google, an emailed code or your password), then type the code. You do this
once each time you sign in, not on every page.

If you aren't an admin and don't have the Finance switch, you'll never see this.

**When it starts:** your church turns this on in **Settings → Sign-in & accounts** (it starts switched
off). Until then nobody is held up, but you can set it up early from your menu (**Set up two-step
sign-in**). Once you've set it up, it applies to you.

## Set it up (the first time)

Sign in as usual. The hub asks **How would you like to get your code?**

### Email me a code (easiest)

1. Choose **Email me a code (easiest)**.
2. Open your email. You'll find a message with a 6-digit code. It works for 10 minutes.
3. Type the code and tap **Turn on two-step sign-in**. If the email hasn't come, tap **Send a new code**
   (and check your spam folder).

From then on, each time you sign in the hub emails you a new code and asks for it. There are no backup
codes with this way: if you can't get your email, ask another admin to reset your two-step sign-in.

### Use an authenticator app (strongest)

1. **Get a free authenticator app** on your phone, if you don't have one. Any of these work:
   **Google Authenticator**, **Microsoft Authenticator**, or the **Passwords** app that's built
   into iPhones.
2. Choose **Use an authenticator app (strongest)**.
3. **Add this account to your app.**
   - On a computer: open your app, choose to add an account, and **scan the picture** on the screen.
   - On your phone: tap **Open in my authenticator app**. It adds the account for you.
   - Or type the **key** (the letters in groups of four) into the app by hand.
4. Your app now shows a **6-digit code** that changes every 30 seconds. Type the current one
   into **The 6-digit code your app shows** and tap **Turn on two-step sign-in**.
5. **Save your backup codes.** You'll see ten. Tap **Copy the codes** and paste them somewhere safe,
   like a password manager. Each one works **once**, and we can't show them again. Then tap
   **I've saved these**.

If this option is greyed out, the server isn't ready for authenticator apps yet; use the emailed code
for now.

**If you sign in with Google:** the setup screen reminds you that the best protection is to turn on
2-Step Verification in your Google account too.

## Signing in afterwards

Sign in as usual, then type the code: the one we've just emailed you, or the one your authenticator
app shows. If an emailed code is refused, check you're using the newest email, or tap **Send a new
code**. If an app code is refused, wait for the next one and try again, and make sure your phone's date
and time are set to automatic.

After five wrong tries, the hub makes you wait about 15 minutes before it will check another code.
We also send at most three emails of codes in 15 minutes.

If the server can't check authenticator apps for a while, the hub emails you a code instead, so you
can still get in. (Backup codes can't be checked during that time.)

## Changing how you get your code, or a new phone

Open your menu (your name, or **More** on a phone) and choose **Change how I get my code**. Show it's
you with a current code (we'll email you one, or use your app or a backup code), then choose the new
way and set it up the same as the first time. If you're moving an authenticator app to a new phone,
don't wipe the old phone until this is done. We email you whenever two-step is set up or reset; if that
wasn't you, tell an admin straight away.

## Lost your phone, or can't get your email?

- **You use an authenticator app and have your backup codes:** at the code step, tap **Use a backup
  code instead** and type one. You're in. Then open your menu, choose **Change how I get my code**, and
  set up again.
- **You don't have them, or you use the emailed code and can't get your email:** ask another admin to
  reset it. They open **Settings → Sign-in & accounts**, find you, and choose **Reset two-step sign-in**.
  The next time you sign in, you set it up again. Only ask for this when it is really you asking, in
  person or by a call they recognise. (You can't reset your own from there; use the menu above when you
  can still sign in.)
- **You are the only admin:** whoever looks after the hub's hosting can reset it from Render. Ask them
  to follow "Two-step sign-in reset" in the developer notes ([development.md](../development.md#two-step-sign-in-reset-last-admin-escape-hatch)).

## For admins: resetting someone else

1. Open **Settings → Sign-in & accounts** and choose the person (or open their page in People and
   choose **Access**).
2. Under **Two-step sign-in**, tap **Reset two-step sign-in** and confirm.
3. Tell them to sign in again. They'll set it up from the start (and get new backup codes if they
   choose the app). They get an email saying it was reset.

## For admins: turning it on for everyone who needs it

In **Settings → Sign-in & accounts**, tick **Require two-step sign-in for admins and people with the
Finance switch**. It's off when the hub is first updated, so nobody is surprised. Before you turn it
on, check each admin's account email can receive mail. Settings → **Checks** shows whether it's on and
how many people still need to set it up. Turning it off again needs an admin who covers every campus.

Settings → **Checks** also tells you if the authenticator-app option can't be used on the server (the
`MB_MFA_KEY` isn't set). The emailed code works either way.

## The phone app

Admins and Finance people can sign in to the church app too. The same code step appears there, in the
same way. Staff who aren't admins and don't have Finance sign in as before.
