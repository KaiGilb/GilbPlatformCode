# Design a first version that belongs to this business

You are designing for one business. The test of every choice: could another business in the same trade use this page by swapping the name? If yes, the choice is not finished.

Aim for a page people remember: one huge thing first, pictures as large as the screen, few words, whole fields of color. Careful and tidy is not enough.

Work in this order. Write steps 1 to 6 in `DESIGN-PLAN.md` before any code.

## 1. Read the person
- Who arrives, from where, in what state of mind, and what must they be able to do in five seconds?
- List every concrete thing in the brief: numbers, times, places, materials, names, processes, prices. These are your raw material. Mark the three that only this business could say.
- Decide what the visitor must **see** before they trust or buy: the product, the work, the food, the place, the person. If there is such a subject, it leads the first screen, and the facts support it. If there is none, the facts lead.

## 2. Look at real work
- Open 3 live sites with `node tools/kz-see/kz-see.mjs <url> --out <folder>` and look at the pictures: one from this trade, one from a neighbouring trade, and one from print-minded design (a museum, a publisher, a record label, a type foundry). If one blocks you, refuses or covers itself with a pop-up, skip it and choose another, once or twice. With no network or no browser, or when the tool opens only pages on this computer, skip this step and work from this guide. Never get stuck here.
- For each, write what it does with **structure**, not with colour: how the first screen is composed, how sections differ, what is very large and what is very small.
- Never copy text, pictures or code.

## 3. Find the one idea
- If the visitor must see a subject, the idea is how that subject is shown. Otherwise choose one of the three marked facts and let it decide the **structure** of the first screen: its layout, its scale, or the way the page is read. A piano tuner's page could be read along a keyboard's intervals; a boatyard's could follow the tide table. The idea must come from the facts, work as real information, and be HTML and CSS, not decoration.
- Write three different ideas in one line each. Drop the first one that came to mind unless it clearly beats the others. Say why the chosen one is right for this visitor.
- Repeat the idea once more further down.
- Then choose an art direction in [ART-DIRECTIONS.md](ART-DIRECTIONS.md): it gives scenes, typefaces, colors, picture light and movement that belong together. The idea decides how you bend it. Write which one, why, and what you changed so it belongs to this business.

## 4. Compose every section before building
Make a table with one row per section: its job, its composition, its width, its density, its largest element.
- No two neighbouring sections share a composition.
- At most one section on the whole site may be a row of equal columns or cards. Prefer a list with rules, a table, a full-width statement, an offset pair, or a large figure with a note.
- The first screen holds one huge thing: a headline at least 9 % of the screen width (5 words or fewer), or a picture over at least 70 % of the screen.
- The lower half needs one moment as strong as the first screen, and the end is composed, not left over.
- At least two pictures stand 80 % of the screen height or more. Pair pictures of unequal size. Let one touch the edge of the screen.
- The whole page color changes 2 to 4 times. Page edges are 16 to 40 px, also on a wide screen: do not put every section in the same centered column.
- Use the full width with intent. A half-empty row needs a reason you can write down.

## 5. Choose the materials
- **Type.** One face with real character for display, one very readable face for text, self-hosted. Start from the direction's pair. If you change it, set the real headline in four faces of clearly different kinds, look at them in one picture, and choose by eye. Generated sites fall back on Inter, Fraunces, Newsreader, Instrument Serif, Playfair, Space Grotesk and Young Serif: use one of these only where a direction names it, at the size and weight it gives.
- **Scale.** Make a clear jump between display and text: the largest type at least 7 times the text size on desktop, in weight 300 to 500 or 800 and up. Half-bold (600 or 700) at every size is the mark of a generated site. Text is 20 px or more on desktop and 17 px or more on the phone, at 45 to 75 characters a line. Labels and captions are 16 px or more on desktop, 14 px on the phone: beside huge type anything smaller looks forgotten. Check the figures: a slashed zero or uneven numerals spoil a page built on numbers.
- **Colour.** Take the palette from something you can point at in this business's world, and name it. Cream paper with dark green or terracotta is the current default look: do not use it unless the brief or the direction demands it. Body text has at least 7:1 contrast; do not use pale grey for reading text.
- **Cut-out pictures in dark mode.** A pale studio shadow glows on a dark page: crop it away, or put the picture on a light mount.
- **Dark palette.** Design it as the same place at night: its own ground, its own accent strength. Not an inversion.
- **Shape.** Choose one corner and one line treatment and keep to them. No soft shadows on rounded boxes by default.

## 6. Pictures
- The person's own photos come first. Look at every one before you design. Choose the strongest for the first screen and give it the size of the screen. Crop with intent, give all photos one treatment, and leave out weak ones.
- Without photos, ask: does the person have some, or want them made? Made pictures follow the direction's recipe, all in one light, and the person is told which are made.
- If there are none, let type, color and true numbers lead at full size. A drawing only if it is exact: true measurements, few lines, read as an illustration and never as a photo.
- A made picture draws the same product differently every time. A product the owner sells needs the owner's own photos; ask for three on a phone by a window rather than making them.
- Never pass a made picture off as the owner's own room, product, work or people, and never make a real person's face.
- No clipped glows, no crude line drawings, no initials in circles, no "photo to come" notes. If a drawing does not look finished, simplify it until it does.
- Check that no mark you draw resembles a known logo.

## 7. Words
- Use the brief's facts and tone. Headlines say something only this business could say.
- No invented facts, people, quotes or numbers. No filler, no slogans that fit anyone.
- A small label above a heading is allowed only when it adds information.

## 8. Build
- Put the tokens in `design-tokens.json` (light and `colorDark`) and use brand utilities only.
- On the phone, recompose: reorder, change scale, cut. Do not just stack. The first phone screen holds the idea, the promise and the main action.
- Content must be visible without JavaScript and without scrolling effects. Movement comes from the direction: at most one scene that holds while the visitor scrolls and one slow strip, small entrances besides. All of it off for people who ask for reduced motion.

## 9. Look, judge, fix: at least three rounds
Run `npm run build`, capture at 1280 and 375 in light and dark, and open every picture. Each round, answer in writing:
1. Cover the name. What business is this, and does the mood fit it? A warm place must feel warm. If a stranger could not tell, the idea is too weak.
2. Can the visitor see what they came for on the first screen?
3. Which section looks most like a template? Recompose it; do not restyle it.
4. Look only at the lower half. Is it as good as the top?
5. Is anything empty, cut off by mistake, touching, too small, too pale, or repeated? Do letters collide? Does a photo's edge show on its field?
   Do the left edges of header, headings and text stand on one line?
6. What can be taken away?
7. Look at the first screen as a small picture, 300 px wide. Is there one thing you would remember tomorrow? If not, make the largest thing larger and remove another.
Fix the worst two things each round. Stop only when a round finds nothing you would be embarrassed to show the person.

## 10. Finish
Contrast check passes, axe reports 0 violations, nothing overflows at 375, tap targets are 44 px or more, the keyboard focus is visible. Write in `DESIGN-PLAN.md` the one idea, the faces, the art direction and the palette you used, so the next site can be different.
