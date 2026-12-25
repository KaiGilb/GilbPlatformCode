# Put your site on your own domain

A **domain** is your address, such as `example.com`. First publish the site ([PUBLISH.md](PUBLISH.md)).

Open your site first ([PUBLISH.md](PUBLISH.md), When the site goes public). If you connect the domain
while the site is locked, everyone who opens your domain sees a password box, also when another
website stood there before.

Does your domain already show a website? Then your new site takes its place when you connect the
domain. Keep a copy of the old site, and do this only when you are ready for the change.

Two ideas make this safe:
- The **registrar** is where you pay for the domain.
- **DNS** is the list of records that says where the website and the email go. It may be at another
  company than the registrar.

Changing DNS can stop your email if a record is lost. Follow part A in order.

## A. You already own the domain

### 1. Write down what you have now

1. Find the registrar and the current nameservers: look the domain up at lookup.icann.org.
2. Sign in where the DNS is managed now. Take a screenshot of **every** record.
3. Note these in particular: `MX` (where email goes), `TXT` records that start with `v=spf1`, names
   containing `_domainkey` (email signing), `_dmarc`, and records for `mail`, `webmail` or
   `autodiscover`. Ask your email provider which records they need if you are not sure.
4. Note the current nameservers exactly. You need them to go back.

### 2. Turn off DNSSEC

At your registrar, turn DNSSEC **off** if it is on, and wait a few hours. Changing nameservers while
it is on can make your domain stop working.

### 3. Add the domain to Cloudflare

1. In Cloudflare open **Domains** and choose **Onboard a domain**.
2. Enter the domain without `www` (for example `example.com`), let Cloudflare scan for records,
   choose **Continue**, and pick the free plan.
3. If Cloudflare asks about blocking AI crawlers, choose what you want. Blocking them means AI
   assistants may not show your site in their answers.
4. On the DNS records page, compare with your screenshots, record by record. The scan can miss
   records. Add missing ones by hand. Email records must be **DNS only** (grey cloud).
5. Cloudflare shows two nameservers. Copy them.

### 4. Change the nameservers

1. At your **registrar** replace the old nameservers with the two from Cloudflare, exactly.
2. Wait. It is often minutes, sometimes up to 24 hours. Cloudflare sends an email when the domain
   shows **Active**.

### 5. Test your email

Send a message to your domain address and from it. Do this before you go on.

### 6. Connect the domain to the site

1. Open **Workers & Pages**, your project, then **Custom domains**.
2. Choose **Set up a custom domain**, enter `example.com`, **Continue**, then **Activate domain**.
   Cloudflare makes the DNS record. If an old website record with the same name is in the way,
   remove the old `A`, `AAAA` or `CNAME` record for that name (never an `MX` or `TXT` record).
3. Wait until it says **Active**.

### 7. One address only: `www` and without `www`

This guide uses the address **without** `www` as the main one and sends `www` to it.

1. Delete any old record for `www`.
2. In **DNS**, add an `A` record, name `www`, address `192.0.2.1`, proxy **on** (orange cloud). The
   address is only a placeholder.
3. Open **Bulk Redirects**, make a list with one entry: source `www.example.com`, target
   `https://example.com`, status `301`, with "preserve query string", "subpath matching",
   "preserve path suffix" and "include subdomains" switched on.
4. Make a Bulk Redirect rule that uses the list.

### 8. https

1. In Cloudflare open **SSL/TLS**, **Edge Certificates**, and switch on **Always Use HTTPS**.
2. The site also tells browsers to use `https` for this name (the line `Strict-Transport-Security`
   in `public/_headers`). Browsers remember that for a long time, so keep `https` working on it.
   Other names under your domain are not touched.

### 9. Tell the site its new address

1. In `design-tokens.json` set `siteUrl` to `https://example.com` and upload the change.
2. In Turnstile, add `example.com` to the widget's hostnames.
3. If you use Resend with your own domain, finish [PUBLISH.md](PUBLISH.md) part E and change
   `CONTACT_FROM_EMAIL`. Add its records next to your email records, do not replace them.

### 10. Old page addresses

If your old website had pages at other addresses, list them in `public/_redirects`, one per line,
old first: `/old-page.html /new-page/ 301`.

### 11. Check it

1. Open `https://example.com` and `https://www.example.com` in a private window. Both must show your
   site, the second one by landing on the first.
2. Open `http://example.com`. It must change to `https`.
3. Send a test message with the contact form.
4. If your browser still shows the old site, wait, or try your phone without wifi. Your own network
   may still remember the old address.

The free `your-name.pages.dev` address keeps working. That is normal.

## Only `www`, keeping your current DNS

If you cannot move the nameservers: first add `www.example.com` under **Custom domains** in your Pages
project, **then** add a `CNAME` record at your DNS company: name `www`, value
`your-name.pages.dev`. Do it in this order, or visitors get an error. Then set `siteUrl` to
`https://www.example.com`, and use your DNS company's forwarding to send `example.com` to it.

## B. You want to buy a domain

1. In Cloudflare open **Register domains**, search for a name, and choose **Purchase** next to it.
2. Pick how many years, fill in your contact details and pay. Auto-renew is on by default; leave it on.
3. Answer any email about verifying your address.
4. Go to step 6 of part A. There is no old email or website to keep. Note that a domain bought here
   keeps Cloudflare's nameservers.

## Going back

1. At your registrar, put the old nameservers back.
2. Keep your old website and email accounts for a few weeks, and do not delete the old records there,
   so that going back works.
3. To take the domain off the site, open **Custom domains** in the Pages project and remove it.
4. Turn DNSSEC on again only when everything has worked for a few days.
