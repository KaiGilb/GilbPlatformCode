# Publish your site on Cloudflare Pages

This takes your site from your computer to its own address on the internet. You do not need your own
domain for this: Cloudflare gives you a free address like `your-name.pages.dev`. To use your own
domain afterwards, read [OWN-DOMAIN.md](OWN-DOMAIN.md).

Your site stays locked with a password until you open it yourself (see part H).

Words used here: a **repository** is your folder of files stored on GitHub. To **deploy** is to build
the site and put it online. A **secret** is a setting that is hidden after you save it.

Cloudflare changes its screens now and then. If a button has a slightly different name, look for the
nearest one.

## A. Check that the site builds

1. Open a terminal in your site's folder (the folder with `package.json`).
2. Run `npm ci`.
3. Run `npm run build`. It must end without an error. Fix what it says before you go on.

## B. Put the site on GitHub

1. Make a free account at github.com if you do not have one.
2. Make a new repository and upload your site's folder to it. A private repository works.
   Ask the person or AI who helped you make the site if you are unsure how.
3. Never put passwords or keys in the files. The file `.env` is left out for you; keep it that way.

## C. Make the Cloudflare project

1. Make a free account at dash.cloudflare.com.
2. Open **Workers & Pages**.
3. Choose **Create application**.
4. At the bottom of the page, choose the link for **Pages** (**Get started** or **Continue to Pages**).
   The first screen makes a "Worker", which is not what you want.
5. Choose **Import an existing Git repository**, then **GitHub**, and sign in.
6. Choose your repository, then **Begin setup**. If your repository is not in the list, open GitHub,
   go to Settings, Applications, configure the Cloudflare app and give it access to the repository.
7. Fill in:
   | Field | Value |
   | --- | --- |
   | Project name | the `name` in `wrangler.toml` |
   | Production branch | `main` |
   | Framework preset | None |
   | Build command | `PREVIEW_LOCK_BUILD=1 npm run build` |
   | Build output directory | `dist` |
   | Root directory | leave empty, or `app` if your site is in a folder called `app` |

   This keeps the site locked until you open it in part H. Want it open to everyone from the first
   minute? Then write only `npm run build`, and skip part H.
8. Choose **Save and Deploy** and wait. When it is done you get your address,
   `https://your-name.pages.dev`. Open it.
   A locked site shows: **This preview is locked. Its password is not set yet.** That is right. Do
   part H, steps 1 to 5, now, and then go on with part D.

Cloudflare builds with Node 22, which this site needs. If the build log shows an older Node, add a
file named `.node-version` in your site's folder containing only `22`, and upload it. (If you see a
setting for the Node version instead, you can set it to 22 there.)

## D. Tell the site its address

1. Open `design-tokens.json`.
2. Set `siteUrl` to your full address, for example `https://your-name.pages.dev`, with nothing after it.
3. Upload the change to GitHub. Cloudflare builds again by itself.

From now on the build refuses to publish if the starter's own logo, pictures, sample text or name are
still there. Replace them (see `AGENTS.md`).

## E. Contact mail

The contact form sends mail with the service Resend (resend.com). Without these settings the form
shows its "failed" page, so also fill in an email address or phone in `site.config.ts`.

1. Make a free account at resend.com.
2. To send from your own domain: open **Domains**, choose **Add Domain**, and enter a part of your
   domain such as `updates.example.com`. Add the records Resend shows where your domain's DNS is
   managed (in Cloudflare, set any CNAME record to **DNS only**, the grey cloud). Wait until it says
   verified. This can take minutes, sometimes longer.
3. No domain yet? You can test with `onboarding@resend.dev` as the sender. Resend then only sends to
   the email address of your own Resend account.
4. In Resend, open the page for API keys (it may be named **API Keys**) and make a new key that can
   send mail. Copy it. Do not paste it into
   any file.

## F. The bot check (Turnstile)

The form has a check that stops programs from sending you junk. It is free.

1. In Cloudflare open **Turnstile** and choose **Add widget**.
2. Give it a name. Under **Hostname management** add `your-name.pages.dev`, and later your own domain.
3. Widget mode: **Managed**. Choose **Create**.
4. Copy the **Sitekey** (public) and the **Secret Key** (private).
5. Put the Sitekey in the build command of your Pages project (look under **Settings** for the build
   settings). Which of these two do you need?
   - Your site is **locked**: `PREVIEW_LOCK_BUILD=1 TURNSTILE_SITE_KEY=your-sitekey npm run build`
   - Your site is **open** to everyone: `TURNSTILE_SITE_KEY=your-sitekey npm run build`

   The wrong one opens a locked site, or locks an open one, at the next deploy.
   After deploying, open the contact page. If you see no bot check there, the key did not reach the
   build: check the spelling of the build command.
6. Save the Secret Key as a secret, in the next part.

Good to know: with the bot check on, a visitor who has scripts switched off cannot send the form,
because the check is a script. That is why an email address or phone on the page matters.

## G. Settings and secrets

1. In your Pages project open **Settings**, then **Variables and Secrets**.
2. Choose **Add**, type the name and the value, choose **Encrypt**, then **Save**. Do this for each row.
   (If you see a note that settings are managed through `wrangler.toml` and only secrets can be added,
   that is expected. Encrypted secrets are what you need.)
   Choose the **Production** environment.

| Name | Value |
| --- | --- |
| `RESEND_API_KEY` | the key from Resend |
| `CONTACT_TO_EMAIL` | where you want the messages |
| `CONTACT_FROM_EMAIL` | the sender, on your verified domain |
| `TURNSTILE_SECRET_KEY` | the Turnstile Secret Key |

Without `TURNSTILE_SECRET_KEY` the server sends nothing. Only if you want to skip the bot check, add
`CONTACT_BOT_CHECK` with the value `off`; then only a hidden field stops programs.

3. Deploy again so the settings are used: open **Deployments**, choose the latest one and look for a
   button to deploy it again (it may be named **Retry deployment**). If you see none, upload any small
   change to GitHub, which also deploys.
4. Open your contact page, send a test message and check that it arrives (also in the junk folder).

## H. Keep the site private until it is ready

A locked site asks for a password in the browser's own box, and search engines are told to stay away.
With the build command from part C, your site is locked from its first deploy. This part gives it the
password. If you did steps 1 to 5 after part C, they are done.

The lock **does not limit wrong guesses**. A short password can be found by trying many, so use a long
random one.

1. Make a password on your computer and keep it somewhere safe, such as a password manager:
   ```
   node -e "console.log(require('node:crypto').randomBytes(18).toString('base64url'))"
   ```
2. In your Pages project open **Settings**, then **Variables and Secrets**. Add it as a secret
   (choose **Encrypt**) named `PREVIEW_PASSWORD`. Add it for **Production** and for **Preview**, if
   you see that choice. It must be at least 12 characters.
3. Only if it is not there already: in your Pages project set the build command to
   `PREVIEW_LOCK_BUILD=1 npm run build`
   (keep `TURNSTILE_SITE_KEY=...` if you have it).
4. Deploy again, so that your changes are used (see part G, step 3).
5. Check it from your site's folder, after `npm run build` there. Type the password when asked, it is
   not shown:
   ```
   read -rs PREVIEW_PASSWORD; export PREVIEW_PASSWORD
   node scripts/check-preview-lock.mjs https://your-name.pages.dev
   ```
   It must say `let in without password: 0` and `Preview lock check passed.`
6. Any user name works in the password box. Only the password counts.

If you see "This preview is locked. Its password is not set yet." the site is safe but nobody can
open it: the secret is missing, shorter than 12 characters, or was added after the last deploy. Add
it and deploy again.

### When the site goes public

1. Take `PREVIEW_LOCK_BUILD=1` out of the build command. Keep the rest.
2. Delete the `PREVIEW_PASSWORD` secret, for Production and for Preview.
3. Deploy again (part G, step 3). Until this deploy is ready, your site
   stays locked. If it is still locked when the deploy is done, upload any small change to GitHub:
   that deploys with the new settings.
4. Open the address in a private window. It must show your site without asking for a password.
5. Send a test message with the contact form. If it fails, look whether the `PREVIEW_PASSWORD`
   secret is really gone, and deploy once more: an open site refuses the form while that secret is
   there.
