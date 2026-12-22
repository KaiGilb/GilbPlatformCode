# Website starter in React

A starting point for a content website, made with React 19, Vite 8, React Router 7 and Tailwind 4.
The site is in [`site/`](site/).

- The first request delivers the finished page. No server program makes or sends it.
- The browser gets no script unless a part of the page needs one.
- The build refuses a page that is not finished, sends a script it does not need, has a picture
  without a size, or has a link that leads nowhere.

```
cd site
npm install
npm run dev
```

The contact form's bot check is closed by default, and with Turnstile on a visitor with scripts off
cannot send. See [`site/AGENTS.md`](site/AGENTS.md) for that and for how to add a page, a picture
or a part.

The parts for the hero, the pricing table and the contact form are packed copies in `site/vendor/`;
the file `SOURCE` beside each names the commit it was packed from.

For maintainers: after changing a sample, run `node check-starter-hashes.mjs --write` (gate G7 uses the list).

Not included yet: blog and feed, share cards, preview lock, a second language.
