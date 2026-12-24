# Six art directions

An art direction says which scenes, typefaces, colors, pictures and movement belong together. Choose one, then make it this
business's own. They come from measuring award-winning sites; no code, text or picture of theirs is here.

**Choose** by what the visitor must feel, not only by trade. None fits? Build your own with the same headings.

| | Direction | First thought for | In one line |
| --- | --- | --- | --- |
| A | Full Counter | cafe, bakery, street food, small food brand, shop with bright goods | things as cut-out shapes on loud flat color |
| B | One Lamp | maker of lamps, furniture, jewelry, instruments, spirits; evening restaurant | one object, one light, the rest in the dark |
| C | Wide Land | farm, vineyard, guesthouse, guide, garden, riding school | the whole land, then the hand and the leaf |
| D | Numbered Plates | photographer, painter, gallery, architect, florist | a printed book of plates; pictures speak, type whispers |
| E | Plain Words | consultant, coach, accountant, lawyer, clinic, trainer | one short claim very large, then the proof |
| F | Programme | conference, festival, course, club, theater | the date is the hero, every day has its color |

**Make it theirs.** Keep the direction's structure, sizes and picture light. Take from this business: at least the main color, the
order of the scenes, and one idea only its facts could give (the guide, step 3). Two cafes on direction A must not look like sisters.

**Rules for all six**
- A page is 6 to 8 scenes. At most one held scene (`HeldThing`, `StickySplit` or `SceneSlides`) and at most one `SlowStrip`.
- The first screen holds one huge thing: a headline at least 9 % of the screen width, or a picture over at least 70 % of the screen.
- The biggest type is at least 7 times the reading text. Its weight is 300 to 500, or 800 and up. Never 600 or 700.
- Page edges are 16 to 40 px. At least two pictures stand 80 % of the screen height or more, and one touches the screen's edge.
- The whole page color changes 2 to 4 times. The last scene is made on purpose (`NameEnding`, `ClosingWindow`).
- Forms, prices, questions and maps come between the scenes, in the direction's own type and color. The header menu stays.
- **One loud, then one quiet.** After a scene with huge type or a strong field comes a calm one: a paragraph, a picture with air, small type. Two loud ones in a row only once on a page.
- **The brief's mood wins.** Read its tone words again when the page stands. Warm or unhurried: fewer capitals, more air, softer fields. If the direction shouts and the brief does not, turn the direction down.
- Letters never touch: letter spacing is -0.04em at the tightest, also for the largest type. Look at pairs such as rn, ff, tt and 11 at full size.
- An outlined letter is filled with the color of its ground and has `paint-order: stroke fill`; otherwise lines show inside it.
- One edge: header, headings, captions and the ending start on the same line, unless a scene breaks it on purpose. Set `--gw-edge` once on `:root` in `site.css`; give no section an edge of its own. For a header in other colors set `--header-ink` and `--header-ground`. Words beside a picture keep at least the page's edge distance from it, and a title never touches the picture above it.
- People come for people and places. If the owner has a picture of the room, the maker or the speakers, one of them is on the first page.
- Each picture is used once on a page. White words go on a dark or middle-toned picture, dark words on a pale one.
- Large type may have 4.5:1 contrast. Reading text needs 7:1, so set it in the ink color.

**Will the headline fit?** Largest size = 0.94 x screen width / (letters in the longest word or line x em per letter). One word
broken in two, or four lines and more, means: write a shorter headline.

| Display face | Em per letter | Letters on a line at 1440 | at 390 |
| --- | --- | --- | --- |
| Anybody 850, width 135, capitals | 0.97 | 10 at 140 px | 7 at 54 px |
| Playfair 300 italic | 0.43 | 17 at 185 px | 13 at 65 px |
| Forum, capitals | 0.50 | 22 at 120 px | 14 at 49 px |
| Host Grotesk 500 | 0.50 | 19 at 142 px | 13 at 56 px |
| Big Shoulders 850 | 0.39 | 11 at 300 px | 8 at 110 px |

**Typefaces.** All are free to host (OFL). Fetch with `npm pack @fontsource-variable/<name>` (Forum: `@fontsource/forum`), copy the
one `latin` file named below and `LICENSE` into `public/fonts/`, and list it in `design-tokens.json`. Take `latin-ext` too when the
language needs it. Do not add the package to the site.

**Pictures.** The owner's own come first; ask for them. Generated ones only if the owner wants them, on the owner's own key
(AGENTS.md, Generated pictures). Put the recipe, unchanged, in the plan's `style`, and one plain sentence per picture in `shows`.
Lay all of them side by side and throw out any that breaks the light. Never show a made person, room or product as the owner's own.
Give the owner's mixed photos one look: the same crop, the same ground color, or all in black and white.

## A. Full Counter
- **Scenes:** `PosterCover look="behind"` · `SlowStrip` · `PicturePairs look="pair"` or `HeldThing` · `CutShelf` (the menu) · `ColorBands` (opening hours) · `NameEnding`.
- **Type:** Anybody 850, capitals, line 0.85, with `font-variation-settings: "wdth" 135` (`anybody-latin-wdth-normal.woff2`). For a warm, slow place: capitals only on the first screen and the name, small letters at width 110 elsewhere. Text: Hanken Grotesk 400 and 600, 20 to 22 px on a computer, 18 on the phone (`hanken-grotesk-latin-wght-normal.woff2`).
- **Color:** cream #FBF3E4, ink #2A1510, tomato #C7321B, saffron #F5B21A, pine #0F5C4D, flour pink #F2C9B8. Cream on tomato is for large type only.
- **Picture recipe:** "Single food or drink item filling 70 percent of the frame, seen slightly from above at 30 degrees, lens feel of 85 mm, sharp from front to back. One hard sun-like light from the upper left, short crisp shadow to the lower right. Saturated natural food colour, warm whites. Plain flat seamless background in exactly the one even colour named in the picture, edge to edge, no surface texture, no table edge, no props, no hands. No steam, no wooden board, no linen, no scattered herbs." Name the field color of its scene in each picture, and set the field to the color the picture really got: `node tools/pictures/ground-color.mjs <picture>` names it and warns where an edge will show; put it in `color.fields`. A side with a shadow running out of the frame goes to the screen's edge.
- **Movement:** quick and short; cards tilted 1 to 4 degrees, straight on hover.
- **Not here:** gradients, grey, thin type, a dark veil over photos, more than three field colors on one screen.

## B. One Lamp
- **Scenes:** `PosterCover look="split"` · `HeldThing` (three views of one object) · `BigWords look="paragraph"` on the light page · `PicturePairs look="pair"` (workshop) · `CutShelf` (the collection) · `PosterCover look="low"` (the object in a room) · `NameEnding`.
- **Type:** Playfair 300 italic, spacing -0.02em, line 0.95 (`playfair-latin-wght-italic.woff2`). Text: Instrument Sans 400, 17 to 18 px (`instrument-sans-latin-wght-normal.woff2`).
- **Color:** night #17110C, candle #F2E3C9, brass #C9A77C, ember #E08A3C (buttons and one detail), paper #EFE0C6, walnut #6E4A22.
- **Picture recipe:** "One object, three quarters of the frame height, camera at the object's own mid height, lens feel of 70 mm. One warm light at about 2700 K, from the object itself or from the left, soft fall-off, the far side almost black but still with detail. Background dark brown plaster, out of focus, two metres behind. Colours only from deep brown to pale amber. Fine film grain. No blue light, no second lamp, no studio reflections, no smoke."
- **Movement:** slow; cross-fades of 1.0 to 1.2 s.
- **Not here:** pure black or white, icons, bold type, card borders, sunlit garden pictures.

## C. Wide Land
- **Scenes:** `PosterCover look="split"` · `BigWords look="paragraph"` · `PicturePairs look="pair"` (far and near) · `LabelledPicture` (the place from above) · `PicturePairs look="rooms"` · `ClosingWindow` or `SlowStrip` · `NameEnding` over a full picture. `HorizonCover` only with the owner's own landscape layers.
- **Type:** Forum 400, capitals, spacing -0.02em, line 0.92 (`forum-latin-400-normal.woff2`); it has one weight, so use size, not bold. Text: Figtree 400, 18 px (`figtree-latin-wght-normal.woff2`).
- **Color:** bone #F4F0E6, forest #24301C, moss #4F6318, straw #D9D0BB, morning sky #C9DCE6.
- **Picture recipe:** "Real outdoor daylight within one hour after sunrise, sun low from the right, light haze in the distance, soft long shadows. Lens feel of 35 mm for land, 90 mm for details. Muted green, straw and grey-blue, no pure green, whites slightly warm. People only from behind or as hands at work, in plain worn clothes. Horizon in the upper third. No sunset orange, no high drone view, no smiling groups, no spotless tools." Make pairs: one far, one near, same hour.
- **Movement:** pictures slide 6 % inside their frame. Nothing springs.
- **Not here:** leaf icons, badges as decoration, rounded cards, green gradients, more than one button on a screen.

## D. Numbered Plates
- **Scenes:** `PicturePairs look="plate"` (one picture alone, centered) · `PicturePairs look="pair"` · one wide plate · `PictureMosaic` or three small in a row · `ShowList` (all works by name) · a full picture with small type to end.
- **Type:** Newsreader 400, roman and italic, 18 to 34 px, nothing larger (`newsreader-latin-wght-normal.woff2`, `-italic`). Places and dates: Schibsted Grotesk 500, 14 px (`schibsted-grotesk-latin-wght-normal.woff2`). The only direction without a huge headline: the pictures must carry it.
- **Color:** page #F8F7F4, ink #1C1B19, grey #57534B, one red #8A2B1E for the active link. All other color comes from the pictures.
- **Pictures:** the owner's own, always. No generated ones: they would pass for the owner's work.
- **Movement:** a fade of 0.6 s, no slide.
- **Not here:** a slogan, icons, colored fields, large quotes, rounded corners, text on pictures.

## E. Plain Words
- **Scenes:** `PosterCover look="claim"` · `BigWords look="paragraph"` · `ShowList` (the services) · `ColorBands` in two tones (how the work runs) · `BigWords look="number"` (one true number and its source) · `BigWords look="quote"` if there is a real one · `NameEnding` on the main color.
- **Type:** Host Grotesk 500, spacing -0.035em, line 0.94 (`host-grotesk-latin-wght-normal.woff2`). Reading: Source Serif 4, 400, 20 to 24 px (`source-serif-4-latin-wght-normal.woff2`).
- **Color:** cool paper #EEF0EE, ink #10201C, cobalt #1B3FD6, pale blue #D8E0FF, slate #46524E.
- **Picture recipe:** "Very near, lens feel of 85 mm. One large window from the left, soft, neutral white at about 5000 K, gentle shadow to the right. Plain pale grey-green wall one metre behind. Colours only navy, white, pale grey-green and natural skin or pencil wood. Skin with visible natural texture. Calm, exact, nothing decorative. No laptops, no screens, no sticky notes, no glass, no faces." A portrait must be the owner's real one; without it, use hands, paper and the tools of the trade.
- **Movement:** lines rise once, 0.75 s. Lists change in 0.3 s.
- **Not here:** three icon cards in a row, logo walls, gradients, a number without a source, stock people, handshakes.

## F. Programme
- **Scenes:** `PosterCover look="claim"` with the date at 20 to 24 % of the screen width · `BigWords look="paragraph"` · `ShowList` (speakers) · `ColorBands` (the timetable, the heart of the page) · `CutShelf` (tickets) · `SlowStrip` (last year) · `NameEnding` with the date again.
- **Type:** Big Shoulders 850, line 0.80, capitals and numbers (`big-shoulders-latin-wght-normal.woff2`). Text: Familjen Grotesk 400 to 600, 18 to 20 px (`familjen-grotesk-latin-wght-normal.woff2`).
- **Color:** ink #141311 on every field: concrete #DAD9D4, orange #FF6A3D, yellow #FFD23F, sky #9FE3F5, lilac #C9A6FF. One color per day, concrete for the rest.
- **Pictures:** the speakers' own portraits, cropped to the same head size, in black and white, printed on the day's color with `mix-blend-mode: multiply`. That makes mixed photos look like one shoot.
- **Movement:** the bands stack. Nothing else moves but the strip.
- **Not here:** a countdown clock, gradients over photos, small dates, dots or grids as decoration.
