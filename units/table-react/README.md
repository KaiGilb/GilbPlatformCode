Needs: base-record, record-autosave, table-core

# table-react

A read-only table of vault records on screen: one row per record and one column per field, with only the rows in view drawn.

## What this is

A read-only table of vault records on screen: one row per record and one column per field, with only the rows in view drawn.

One component, `RecordTable`, built on TanStack Table (the column and row model) and TanStack Virtual (only the rows in view are in the page). It draws the `TableModel` that `table-core` built and nothing else.

- `RecordTable({ table, loading?, selectedId?, onOpenRow, renderRef?, onRefIntent?, narrow?, editing?, label?, rowHeight?, overscan? })`.
  - **Columns.** Name is the first column and stays in place when the table scrolls sideways. Every other column is 190 px wide; Name is 280 px. A heading carries `data-column-source` (`name`, `type`, `view`, `other`, `stored`, as `table-core` gives it), and the heading of a column that is not a field of the type says in its title why it is there.
  - **Headings and labels.** A column's heading in the grid and a field's label in the narrow list are the same letters, the label as its term gives it, in its own case; both are drawn as small spaced capitals by one style, never typed in capitals (since 0.1.1).
  - **Links.** Every link is drawn as a chip, whether its cell holds one value or several, and in the list of all values too; plain text is a value that is not a link (since 0.1.1). `onRefIntent(ref)` tells the host when the person goes to a cell that holds a link (a mouse over it, a tap or a click on it), with the cell's first link: for a host that reads a link's name only on request.
  - **Editing (since 0.2.0, only with `editing`).** `editing: { write, rowReadOnly?, cellReadOnly?, systemKeys?, locale? }` (`rowReadOnly(row)` and `cellReadOnly(row, column)` answer the host's reason when the person may not write a row, or when the host saves one field by a rule of its own; `systemKeys` are fields the vault sets itself). A click, a tap or the arrows select one cell; the keys go to its row. Enter opens a box on the stored value, and Enter again saves and moves down; Tab saves and moves right (Shift reverses both); leaving the box saves; Escape gives the edit up. A typed character starts an edit that replaces the value. Delete and Backspace clear the cell. A yes-or-no cell has no box: Space, Enter or a click on it changes it and saves at once. Space on any other cell still opens the row's record. On the narrow list a tap on a value selects it and a second tap opens its box. What may be edited, how typed text is read, and each read-only reason are `table-core`'s (`editabilityOf`, `parseEdit`): text (a box that grows; Alt+Enter is a new line), a number in the locale's marks, a date in a date box, a choice from a closed list (the list is shown; a value outside it stays in the box in red with "<value> is not in this list" and is not written). A cell that cannot be edited can still be selected; it says why in the line under the table and in its title, and holds no disabled control.
    - **The write is the host's.** `write({ rowId, columnId, plan, value, base })` is called once for one finished edit: `value` is the value to store (`null` removes the fact), `base` is what the field held when the edit started. It resolves when the vault has confirmed, or rejects with a `CellWriteError`: `{ theirs }` when the field no longer holds `base` (and not `value`), else `{ problem }` (a `CellProblem` of `table-core`'s `problemOf`). The table never writes a record cache: after the write resolves, the host's table model must hold the value.
    - **A clash outside the table.** `CONFLICT_WORDS` and `ConflictActs` are the clash's words ("Changed by someone else: …", "Yours: …") and its two buttons ("Use theirs", "Keep mine"), exported so a host's own form offers the same choice as a cell.
    - **Changes the host holds.** `editing.held` lists cells whose save did not reach the vault (the host keeps them, for example in an app-level holder): each is drawn as not saved and handed to `write` once. `editing.onDropped(rowId, columnId)` is called when the person gives a cell's change up ("Change dropped", "Use theirs"), so the host forgets it.
    - **A host that owns the saves (since 0.4.0).** `editing.saves` (`HostCellSaves`: `views`, `commit`, `retry`, `retryAll`, `keepMine`, `useTheirs`, `drop`) in place of `write`: the host holds every value once it is committed and says what each cell shows (`views`, by `cellKey`). The table then keeps no copy of a committed value: it has no save machine, no `online` retry and no leave question of its own, and does not use `held` or `onDropped`. Only the text of the box being typed in is the table's; it is handed to `commit({ rowId, columnId, plan, value, base })` when the edit is finished and the value really changed from what the cell shows (a box opened and left as it was hands nothing on). Retry, "Try again", "Keep mine", "Use theirs" and Escape on a cell not saved call the host's acts, and the clash's choice is shown only while the host's view of the cell is a conflict. For a host with one edit store for several views (GilbApp's card beside the table: tester round 8, R8-A, R8-B, R8-C).
    - **A blank row to add a record (since 0.5.0).** `editing.newRow: { create, disabledReason?, placeholder? }` draws one blank row under the last row (outside the drawn-rows list, so it is always there, also with no rows; not on the narrow list yet). Its Name cell is a text box: Enter, or Tab, with a name hands the trimmed name to `create(name)` once; while it is pending the box is read-only and more Enters are ignored; on success the box is cleared and keeps the focus; on a refusal the text stays and the Error's message is shown in the row; Escape clears the text. The table only collects the name: the host makes the record and adds its row to `table`. A `disabledReason` string draws no blank row. Keys typed in the box never reach the grid's cell keys.
    - **A field with several text values is typed as a list (since 0.6.0).** A cell of a field of several open-text values (an empty cell, one value or several; not links, not a closed list, not numbers) opens one text line holding the card's list text (`111, 222`; an entry with a comma or a double quote is in double quotes). Under it a muted live hint (`data-testid="cell-list-hint"`) reads `2 entries: 111 · 222`, `1 entry: a` or `No entries`, as text only. Enter, Tab or leaving the box finishes it the way a text cell does: the host gets the RAW text (never an array; `null` when blank) as `value`, through `write` or `saves.commit`, and reads it with table-core's `parseListText` (the store's list rule). A box left as it was writes nothing. The read view (first value and `+N`) is unchanged. Needs table-core ^0.3.0.
    - **An "Add a column" button (since 0.7.0).** `editing.addColumn: { search, add, disabledReason? }` draws a "+" header cell (`aria-label="Add a column"`, `data-testid="table-add-column"`) after the last column of the grid (not on the narrow list); a `disabledReason` string draws it disabled with that reason as its title. A click opens a panel (in a portal on the page body, so the grid's scroll box does not clip it) with a "Find a field" box. From two typed letters on, `search(words)` is called after a 250 ms pause; only the answer to the latest words is shown. Each candidate (`ColumnCandidate`: `term`, `label`, `status`, `text?`) is an option showing its label, status, term address and its text cut at 140 characters, all as text. Nothing is picked for the person: no option is active after a search; the arrow keys move the active option, Enter picks only an active one, a click picks the one clicked. `add(candidate)` is called once; while it is pending the panel says "Adding <label>…" and ignores more picks; on success the panel closes; on a rejection the Error's message is shown and the panel stays open. No match says "No live field is named “<words>”. New names come with a later step." Escape or a click outside closes the panel without adding. Keys typed in the panel never reach the grid. The host adds the picked field to its view and passes it to table-core's `viewFields`. Needs table-core ^0.4.0 (a `view` column source).
    - **The blank row ignores invisible characters (since 0.7.1).** A name of only spaces or the invisible format characters U+200B to U+200D, U+2060 and U+FEFF counts as empty: Enter and Tab do not call `newRow.create`. A real name is passed on as typed with a normal trim; invisible characters inside it are kept. `blankRowName(text)` is exported.
    - **A list cell with an unclosed quote stays open (since 0.8.1).** Enter keeps the editor open with the typed text and shows the reason in the same alert a number's refusal uses; the hint reads "Not a list yet: <reason>" instead of a count. Needs table-core ^0.5.2.
    - **Polish after round 3 (since 0.8.2).** A refused pick in the add-column panel puts the focus back in the search box (text and results kept), so Escape and typing work; a list cell's refusal is said once, in the hint ("Not a list yet: A quoted entry must end with a quote."), which the box points to with `aria-describedby`; a move's error clears after a good move and when the menu is reopened.
    - **Polish after round 4 (since 0.8.3).** Escape closes the add-column panel wherever the focus is (a `keydown` listener on the page while it is open), and a click on the panel's own padding keeps the focus in the search box; only one column menu is open at a time, and opening one closes another with its error.
    - **Ask for a new field (since 0.9.0).** `editing.addColumn.create: { run, disabledReason? }` (`AddColumnCreate`) lets the add-column panel offer "Make “<words>” a new field…" under a finished search (empty or not; not while searching or after a failed search). It opens a form: a plain line that the name and meaning are shared by everyone on GilbPlatform, the name (prefilled, editable, 1 to 80 characters without invisible characters) and the meaning (1 to 200 characters), then "Make field" calls `run({ label, meaning })` once; while it runs both boxes and buttons are off and "This can take a minute." shows; a rejection shows its message and keeps the form; a resolve closes the panel and focuses "+". A `disabledReason` string turns the button off and shows the reason. Without `create` the panel is as in 0.8.x.
    - **Polish after round 5 (since 0.9.1).** The new-field form names each box: a visible "Field name" above the name and "What the field means (one line — not a value)" above the meaning (the accessible names are unchanged), and the meaning's example reads "e.g. Whether a person is single, married, divorced or widowed".
    - **The form stays while a make runs (since 0.9.2).** While `create.run` is going, a mouse click outside the panel does not close it (the person may click in the chat, approve a card or press Stop elsewhere); Escape closes it only when the focus is in the panel, on its "+" button or on the page itself, not when it is pressed in another focused element (a message box, a dialog); the "+" button still closes it. Before and after a run an outside click closes it as before. `create.onUntold?(message)` is called once when a make fails after its panel was closed or the component was unmounted (not for a failure the panel shows, nor a success); without it that failure is dropped as before.
    - **Move a view column (since 0.8.0).** `editing.moveColumn(columnId, "left" | "right")` puts a small "Column options" button on the header of each `source: "view"` column; its menu has "Move left" (off on the first view column) and "Move right" (off on the last). One call per choice; both entries are off while it is pending; a rejection shows its message in an alert and keeps the menu open; Escape or a click outside closes it. No menu on Name or other columns, none without `moveColumn`, none on the narrow list. Needs table-core ^0.5.0.
    - **What a cell shows.** The typed value at once; "…" while it is sent; a tick when confirmed; a red edge when it was not saved, with the typed value kept and, when sending again can help, a Retry button in the cell. Escape on such a cell puts the stored value back and says "Change dropped". Someone else's change: a red edge, and with that cell selected the line under the table says "Changed by someone else: <theirs> · Yours: <mine>" with "Use theirs" and "Keep mine" ("Keep mine" calls `write` again with `base` set to the value the person was shown). A refusal that the same value cannot get past (required, read-only, gone) puts the stored value back and says why. Text that cannot be stored and whose box was left stays in its cell, in red, with the reason.
    - **The line under the table** (`data-testid="record-table-bar"`): at the left it speaks for the selected cell (a polite live region); at the right it is the code library's `SaveStateLine` over all cells: "Saving…", "Saved", or "Not saved: N cells" with "Show" (goes to the first unsaved cell) while another cell is selected, and with "Try again" (every cell that can be tried again) once an unsaved cell is. The two choices of a conflict are a line of their own under it, right-aligned.
    - **The saves** are the code library's save-as-you-type machine, one per edited cell (`record-autosave`, `saveOn: "commit"`): a value is sent once, a refused write keeps what was typed, and what is unsaved is sent when the page is hidden or left. While a cell is being saved or is not saved, the browser asks before the page is left. Nothing is kept on the device.
  - **Cells.** An empty cell holds nothing at all. A value is its text (a boolean reads Yes or No); a value longer than 300 characters is in the page once, in its cell, and not again as a tooltip. A value with no plain reading is shown as its JSON text. A fact that was not read says "Not loaded", with the reason as its title.
  - **Several values in one cell.** The cell shows the first value and a button with how many more it holds (`+4`, `data-testid="record-table-more"`). The list of ALL the cell's values (`role="group"`, named "All 5 values", drawn outside the table so it is not clipped) is opened three ways, and each is ended by its own opposite. A mouse pointer on the button or on the list opens it; the pointer leaving both puts it away (a finger is not a hover: the mouse events a browser makes up after a touch are not counted). Focus that came from the keyboard opens it; the focus leaving puts it away (focus that a tap or click put on the button is not counted). A tap or click on the cell or on the button opens it; a second one anywhere on the same cell puts it away, in any order (the button then the value beside it, the value then the button, the cell's edge), and a third opens it again. Escape, any scroll outside the list, and a press anywhere outside the cell and the list put it away whatever opened it. When that press is a finger's it ONLY puts the list away: its click is held back, so the first tap outside does not also open the row under it; a mouse click outside is delivered. A press or a scroll inside the list keeps it. A tap on the cell never opens the record. No value is cut without a sign. The area a finger can hit around `+N` is a box centred on the chip, 44 px wide (the chip's own width when that is more); in the narrow layout it is 44 px high (see Narrow screen), in the grid the row's 36 px.
  - **Links.** A link cell is drawn by the host: `renderRef({ uri, id })`. With no `renderRef` the stored address is shown (`data-ref-state="unresolved"`): a link is never given a made-up name. A short form the record does not explain is shown as stored (`data-ref-state="unknown"`) and is not handed to the host.
  - **Opening a row.** Space on a focused row, or the button at the left of the row (`aria-label="Open <name>"`), calls `onOpenRow(id)`. A click on the row does not open it.
  - **Keys.** Arrow up and down move one row, Page up and Page down one screen of rows less one, Home to the first row and End to the last; each brings its row into view under the header. Exactly one drawn row holds the Tab stop at any time: the row the person last focused or moved to while it has focus or is in view, else the open record's row when it is in view, else the first row in view. The row with focus stays in the page while the table is scrolled away from it, so the keys always have a row to act from. In that row the `+N` buttons take a Tab stop too.
  - **Selected.** The row of `selectedId` is marked (`aria-selected="true"`), and brought into view when `selectedId` changes (a link that opens on a record far down the list shows it).
  - **Loading.** With `loading`, or `table={null}`, the header and 12 rows are drawn as a skeleton in the real layout (`aria-busy="true"`). When the columns are already known the real header is drawn over skeleton rows of the same column widths. Rows given while loading are not drawn.
  - **Empty.** A table with no rows shows its column headers only. No words are put in their place.
  - **Narrow screen.** With `narrow` it is a list (`role="list"`): each row shows the name and, under it, only the columns that hold a value in that row: the first three of them in column order, each on its own line with its label (since 0.1.1). A row that holds nothing is its name alone, and a row is as tall as what it lists. A tap on the row opens the record; the name is the button a keyboard uses (`button[data-row-id]`). A cell with several values is the one part of a row that does not: a tap on it lists its values. The line such a cell is on is 44 px high (other lines are 20 px), so a finger has 44 px on the cell and around its `+N` while the chip is drawn no larger; the row is taller by 24 px for each such line.
  - Test ids and marks: `record-table` (with `data-layout="grid"` or `"list"`), `record-table-skeleton`, `record-table-open`; rows carry `data-row-id`, cells and headers `data-column-id`.
- Types: `RecordTableProps`, `TableRef`.

## What this is not

- Not the table's data: `table-core` builds it, and the host reads the records and the fields.
- Not an editor. No cell can be changed, no row or column added, nothing sorted or filtered.
- Not a card: the host opens its own card when `onOpenRow` is called.
- Not the notice of a list that is cut short: the host draws its own, outside the table.
- Not a namer of links: the host's `renderRef` draws them.
- Not a breakpoint: the host says when the screen is narrow.

## How to take it

Package: `@kaigilb/gilbplatformcode-table-react`

From a clone of this repository, install the unit's folder; `npm install` takes its peers first, in the order `node scripts/peers.mjs units/table-react` prints. The app also installs `@tanstack/react-table` (9.3.1 or later in 9) and `@tanstack/react-virtual` (3.14.28 or later in 3); `react-dom` is a peer beside `react` (the list of all values is drawn through a portal):

```sh
npm install --install-links <path-to-the-library>/units/table-react
npm install @tanstack/react-table@^9.3.1 @tanstack/react-virtual@^3.14.28
```

Put this line in your app's own `.npmrc` so the units are installed as copies and not links:

```
install-links=true
```

The package ships TypeScript source (`src/`); your bundler compiles it.

## Examples

```tsx
import { buildTable } from "@kaigilb/gilbplatformcode-table-core";
import { RecordTable } from "@kaigilb/gilbplatformcode-table-react";

<RecordTable
  table={fields ? buildTable({ fields, records, nameOf }) : null}
  loading={recordsPending}
  selectedId={openRecordId}
  onOpenRow={(id) => openCard(id)}
  renderRef={({ uri }) => <RecordName address={uri} />}
  narrow={screenIsNarrow}
  label="Garment stock lines"
/>;
```

## What the host must supply

- A parent with a height: the table fills it and scrolls inside it.
- The style: Tailwind (the classes are in `src/`, so the app's Tailwind must scan this package, for example `@source "../node_modules/@kaigilb/gilbplatformcode-table-react/src";`), and these CSS variables: `--surface`, `--paper-2`, `--ink`, `--ink-soft`, `--ink-faint`, `--ink-ghost`, `--line`, `--line-2`, `--accent`, `--accent-ink`, `--sel`, `--r-sm`, `--r-md`, `--shadow-md`, `--mono`. The unit holds no colour of its own.
- `onOpenRow`: opens the host's own card for the record and keeps the selection where the host keeps it.
- `renderRef`: draws a link as the record's name, at the cell's own text size. It is called once for each link in view, so it must not read once per link: resolve the names in view together.
- `narrow`: true below the host's own breakpoint.

## Module state

None.

## Do not

- Do not pass rows while they are still loading and expect them drawn: `loading` draws the skeleton.
- Do not put text into the empty state from outside by making up rows. An empty table is its headers.
- Do not hand `renderRef` a component that fetches once per cell without a shared cache: a column of links would ask once per row in view.

## Wrong readings

- "The rows in the page are the rows of the table." Only the rows in view are in the page. `aria-rowcount` on the grid is the whole count plus the header row.
- "Enter opens a row." Space does, and the row's button.
- "A cell shows all its values." It shows the first and `+N`; all of them are one focus, hover or tap away.

## Where it came from

New code, written for the table view (GilbApp, Solution TableView.SameRecords, delivery step 1).

Tests: `src/RecordTable.editing.test.tsx` (43, with a stand-in host write: the selection and the arrows; Enter, Tab, Escape, a typed character, leaving the box, the page being hidden; clearing and a required field; a number, a date, a yes-or-no cell, a choice with Purple refused in Red/Green; text that cannot be stored; no connection, Retry, Escape on a failed cell, the question before leaving the page; a refusal that puts the stored value back; a conflict with both choices; read-only cells and rows; the narrow list; no device store; axe; and, with a host that owns the saves, the edit handed on once, only the host's view drawn, no send of the table's own on `online` or Retry, and the clash's choice following the host's view). `src/RecordTable.test.tsx` (54, in jsdom with the viewport size given to it): the keys on a long table (one Tab stop among the drawn rows after a far open record, a wheel scroll, Page keys, Home and End); a cell with several values (the count, the list on focus, hover and tap, and how the list is put away: a second tap in every order of the count, the value beside it and the cell; a scroll; a press outside by finger and by mouse, also after the list was opened from the value; Escape; the focus leaving); a long value in the page once; three accessibility-rule runs (axe, contrast left to the browser); Name first and marked frozen; a cell with no fact holds nothing; a link drawn by the host; Space and the row's button open; the skeleton in the real layout; an empty table is headers only; 1000 rows drawn as the rows in view; the list on a narrow screen; where a column comes from. jsdom lays nothing out and has no finger: the tests of how the list is put away send what a real tap sends (the press, the focus it brings, the click), with a pointer type the test gives the event. That the Name column stays in place while the table scrolls sideways, and what real touch events do at 390 px (tap, second tap, scroll, tap elsewhere, the 44 px a finger has), are proved in a browser by the host (GilbApp `scripts/measure-sheet.mjs`), not by these tests. `src/hostAgnostic.test.ts` is the same host-agnostic check test as the other units.
