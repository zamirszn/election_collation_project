# Premium pass: one visual system across the three surfaces

## Context

The owner's request:

> make the whole site feel more premium and easier using tailwind css

Two words pulling in different directions. **Premium** is about craft — the page should look like
someone made a decision about it rather than like it accumulated. **Easier** is about the reader
reaching the number they came for without being taught the interface first.

The previous pass (Part G of `docs/plan-admin-situation-room.md`, and the console reskin in
`b88d27e`) took the sharpest edges off. What it did **not** do is unify anything — so the site now
has several visual languages instead of one, and the seams are measurable. An audit of all 52
components found:

- **~20 distinct card recipes**, across **4 radius values** (`rounded-lg`, `-xl`, `-2xl`, `-3xl`) and
  **3 shadow treatments**, with the *same* class string typed out by hand in three different files.
- **Three copies of the button recipe** at three different paddings, and **five `!important` escapes**
  used purely to force `.btn` into sizes it does not have.
- **Four different `<h2>` recipes** at the same visual weight.
- The **same status tone re-typed by hand in at least 9 places** for "good" and **8** for "bad",
  while `lib/status.js` sits unused on the public pages.
- The **chart palette hard-coded in three files** — including `#008751`, which already exists as
  `--color-ng` in `index.css:4`.

Every one of those is a place where two things that should agree can drift apart. That is what makes
a site feel assembled rather than designed, and it is what this pass fixes.

### What "premium" does and does not mean here

It does **not** mean gradients, glassmorphism, a shadow on everything, animated counters or dark
mode. On a results page those read as decoration over data, which is the opposite of premium.

It means five things, all cheap to build and all verifiable:

1. **One of everything.** One card, one button, one badge, one heading scale — the same on the
   homepage, the console and the agent's phone.
2. **Depth from surfaces, not borders.** Today it is white cards on white pages held apart by grey
   outlines. Data surfaces get a tinted page, so a white card reads as raised without a heavier border.
3. **Restraint.** A small palette, more whitespace, fewer competing emphases.
4. **Craft in the figures.** Tabular numerals so columns line up; display weight on the numbers that
   matter; never a `0` where the honest answer is "not available".
5. **Feedback.** Skeletons instead of the word "Loading…", a visible affordance on anything clickable,
   and an announcement when a number changes under the reader.

## What already exists and must not be rebuilt

The foundations are good, and the plan is to **extend and adopt** them:

| Piece | Where | State |
|---|---|---|
| Brand tokens | `index.css:3-11` | `ng`, `ng-dark`, `ng-deep`, `ng-soft`, both typefaces — single source of truth |
| `.btn` / `.btn-ghost` / `.input` | `index.css:21-23` | Used on every surface; already `py-3`/`text-base`, clearing the 44 px and 16 px thresholds |
| Card primitive | `components/Card.jsx` | Correct abstraction, with the comment saying why — **imported by exactly one page** |
| Status vocabulary | `lib/status.js` | One `statusOf()`; consumed by 4 files, bypassed by the public ones |
| Admin chrome | `components/admin/DashboardShell.jsx` | One file controls all 12 admin routes |
| Party identity | `components/PartyMark.jsx` | `PartyMark` + `partyColor`; one fallback colour |
| Failure→English | `lib/messages.js` | `friendlyError`, used on every surface |

The diagnosis is therefore **not** "the design system is missing". It is: *the primitives exist and
the call sites bypass them.* The highest-leverage work is wiring call sites back onto `Card`,
`statusOf` and a handful of new primitives — not inventing a new language.

---

## Part 0 — Demo elections for Abia and Benue — **DONE** (2026-10-06)

Shipped first, because every judgement about the results pages has to be made against more than one
state — and against a state whose register is missing.

### How the demos were built

Not through the admin UI. Six committed, idempotent SQL seeds applied by an **untracked** runner:

| Piece | Path | Notes |
|---|---|---|
| Bayelsa election + scope | `supabase/seed_demo_scope.sql` | One `election_areas` row at `level='state'` |
| Bayelsa results | `supabase/seed_demo_results.sql` | 281 lines; per-unit loop; deterministic via `pg_temp.demo_rnd(seed)` over `md5()` |
| Abia + Benue election + scope | `supabase/seed_demo_scope_abia_benue.sql` | Same shape, same date |
| Abia + Benue results | `supabase/seed_demo_results_abia_benue.sql` | **Set-based**, not a loop — see below |
| Nasarawa election + scope | `supabase/seed_demo_scope_nasarawa.sql` | Same shape, same date |
| Nasarawa results | `supabase/seed_demo_results_nasarawa.sql` | Set-based; **keyed on the scope row, not the election name**, and its planted cases are derived from the register |
| Runner | `/tmp/m1-apply/apply.mjs` | **Not in the repo** — a direct `pg.Client` with the pinned Supabase CA |

**The results seeds are deliberately separate.** Bayelsa keeps the original loop, which is fine at
2,244 units and is the fixture screenshots already compare against; the other two files cover only their
own states and never read or write each other's. Two files cannot disagree about one election, which is
what a single generalised seed would have risked.

**Nasarawa departs from the Abia/Benue file in two ways, both deliberate.** It keys every query on the
state-level scope row rather than on `elections.name` — the Abia/Benue file looks its elections up as
`'Abia'` and `'Benue'` while the scope seed creates them as `'Demo Governorship — Abia'`, so it only
runs if they were renamed by hand in the console. And it *derives* its planted cases (first polling
unit by code in each LGA, kind rotating) rather than listing codes, because Nasarawa's register is not
in this repository. Whether INEC publishes a per-unit register for Nasarawa is unknown at the time of
writing, so both cases are handled: accreditation is drawn as a share of the register where one exists
and directly where none does, and over-accreditation is planted only in the first case.

Live state, verified by direct query:

| id | name | type | locked | results | reported | verified |
|---|---|---|---|---|---|---|
| 6 | `Bayelsa` | governorship | **yes** | 2,087 | 2,084 | 1,320 |
| 7 | `Benue` | senatorial | no | 4,718 | 4,715 | 3,013 |
| 8 | `Abia` | governorship | no | 3,765 | 3,762 | 2,359 |

The three were created as `Demo Governorship — <State>`, but the owner renamed them in the console to
plain state names on 2026-10-06 (audit_log 189832–189836), set Benue's type to `senatorial`, and locked
Bayelsa. **Two consequences worth knowing:**

- The seeds no longer key on the election *name* — the new file resolves each election through its
  `state`-level `election_areas` row, so a rename in the console cannot silently point it at the wrong
  election or make it seed nothing.
- Because the `Demo …` prefix is gone, the fabricated figures are no longer self-labelling in the UI.
  The date (`2027-02-06`, in the future) is now the only in-app signal that these are not real returns.
  Dated future elections cannot be read as the 2023 governorship, but if these ever face the public,
  the names should carry a demo marker again.
- 22 parties (`supabase/seed_parties.sql`): `A AA AAC ADC ADP APC APGA APM APP BP DLA LP NDC NDP NNPP NRM PDP PRP SDP YP YPP ZLP`.

### The three states, measured

| State | `states.id` | Polling units | LGAs | Wards | Units **with** a register | `pu_code` prefix |
|---|---|---|---|---|---|---|
| Bayelsa | 2281 | 2,244 | 8 | 105 | **2,244** (all) | `06` |
| Abia | 9014 | 4,062 | 17 | 184 | **0** | `01` |
| Benue | 13076 | 5,102 | 23 | 276 | **0** | `07` |

Confirmed by query: `count(registered_voters)` is `0` for both Abia and Benue; Bayelsa's register
totals exactly 1,056,862. The missing register is a real limitation, not a loading gap.

### The blocker, and the one change that fixes it

`seed_demo_results.sql:136-137` derives accreditation **from the register**:

```sql
reg   := coalesce(u.registered_voters, 500);
acc   := round(reg * (0.38 + 0.20 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':acc')));
```

Run unchanged for Abia and Benue, all 9,164 units get `reg = 500` and an accredited figure between
190 and 290 — a visibly uniform field, and worse, one that *implies a register those states do not
have*, which is the exact claim the rest of this plan goes to some trouble to avoid.

**Three changes, in a new `supabase/seed_demo_results_abia_benue.sql`:**

1. **Draw accreditation directly when the register is absent, and never invent one.**
   ```sql
   if u.registered_voters is null then
     -- No register is published for this state. Accreditation is drawn on its own, from a range a
     -- real polling unit plausibly falls in, and NO register figure is written anywhere — the column
     -- stays null, turnout stays uncomputable, and the UI says so.
     acc := 90 + round(360 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':acc'));
   else
     acc := round(u.registered_voters * (0.38 + 0.20 * pg_temp.demo_rnd(e.id || ':' || u.pu_code || ':acc')));
   end if;
   ```
   The existing `coalesce(..., 500)` is **deleted** rather than kept as a fallback: it exists only so
   Bayelsa renders before its register loads, and after this change Bayelsa's register is always
   loaded. `polling_units.registered_voters` is **never written by this seed.**

2. **Plant no over-accreditation case in these two states.** The condition is
   `accredited_voters > registered_voters`; with `registered_voters = null` it is undefined, and the
   house rule is that a null comparison must not flag. `over_accredited_pus` will read `0` for Abia
   and Benue — correct, and the seed's header must say so out loud so a later reader does not go
   hunting for the missing case. **Over-voting is still planted** (`over_voting` is
   `total_votes_cast - accredited_voters`, which needs no register), because it is the other
   red-flag branch and must be exercised here too.

3. **Do not touch Bayelsa at all.** The plan originally proposed one generalised seed carrying a
   Bayelsa branch "byte-for-byte identical" to the old one. That was dropped: a second copy of
   Bayelsa's arithmetic is a second thing to keep in step, and re-running the new file would have
   rewritten a fixture the owner had since locked. Bayelsa keeps `seed_demo_results.sql`, and the new
   file's `delete` is scoped to Abia and Benue only.

### Shape, as built

- **Names** `Abia` and `Benue` — created as `Demo Governorship — …`, renamed in the console by the
  owner (see the table above). The seed resolves them through `election_areas` rather than by name.
- **Date** `2027-02-06`, the same as Bayelsa — not a copy-paste slip: Nigeria holds governorship
  elections on one day, so states sharing a date is the honest shape. Still in the future, so nothing
  can be mistaken for a real return. Benue's type is `senatorial` as the owner set it.
- **Scope** one `election_areas` row at `level='state'`, checked by the seed's guard: each election
  must have exactly one scope row and it must point at the state the election is named after.
- **Planted cases** `silent` / `over_vote` / `flagged` / `submitted`, 11 per state, one per LGA so
  every case is reachable from a different part of the state. Codes were **read from the loaded
  register**, not guessed.
- **Idempotent** — `delete from results where election_id in (…)` then regenerate. Verified: re-running
  reproduces the same figures exactly.
- **Verified after the run:** zero rows failing `total = valid + rejected`; party votes summing to
  valid votes on every result; `registered_voters` still null for all 9,164 units; `over_accredited_pus`
  `0` for both states; and Bayelsa unchanged at 2,244 / 2,084 / 1,320.

### Cost, and how it is run — and why the plan was wrong about it

The plan estimated ~8,525 results and ~128,000 rows and concluded **"one election per transaction"**,
because a statement timeout partway through would roll back a long run for nothing. Measured, that
fear was misplaced — but for a reason the plan did not anticipate.

The first version of the new file was a per-unit PL/pgSQL loop, copied from Bayelsa's shape. It did not
finish. At 9,164 units × ~20 statements it ran past the pooler's **two-minute `statement_timeout`** and
was killed twice. Worse, it had to hold `alter table results disable trigger audit_results`, which takes
an **ACCESS EXCLUSIVE lock on `results`** — so for the whole run, every public read of the results pages
would have blocked behind it.

The file was rewritten as a handful of set operations over both elections at once — the accreditation
draw, the party split, and the largest-remainder allocation are each a single statement using window
functions. Same output, and the timings are now:

| Section | Time |
|---|---|
| Guards | 0.2 s |
| Figures for both elections | 0.5 s |
| Results insert | 0.8 s |
| Party allocation | 6.3 s |
| Status updates | 1.7 s |
| **Total, both elections, one transaction** | **~19 s** |

So both elections go in **one** `apply.mjs` call, not one per transaction. The exclusive lock is held
for seconds rather than minutes.

- Apply with the existing runner and pinned CA, `PGPASSWORD_` from the environment only. **The
  password is never written to a file in the repo and never committed.**
- Commit the **SQL** — that is what a reader of the repo needs — and note in its header that the
  runner is local to this machine, the same gap that exists for Bayelsa today.

### Why this is worth doing first

This was the first time the missing-register path is exercised at volume, on 9,164 units rather than
the handful a manual test produces. Turnout tiles, the `*_figures` roll-ups, `AreaCharts` and the ward
grid all take their "not available" branch here or nowhere.

---

## Part 1 — Foundations: cascade layers, tokens, tone, type

### 1.1 The component classes are in the wrong layer — the one real bug

`index.css:21-29` defines `.btn`, `.btn-ghost`, `.input`, `.skip-link` and `.eyebrow` **unlayered**.
In Tailwind v4, unlayered CSS beats layered CSS, so each of those silently outranks **every** Tailwind
utility. The file already documents the symptom and the workaround it forced:

```css
/* .input is unlayered CSS, so a Tailwind utility class such as border-red-400 would lose to it. */
.input[aria-invalid="true"] { @apply border-red-400 bg-red-50 ...; }
```

The cost is already visible in the codebase. `pages/admin/Users.jsx:193-195,204` and
`pages/admin/Home.jsx:109` write `btn-ghost !px-3 !py-1.5` — the `!important` is there because
`px-3` alone would do nothing. That is five sites paying for one missing cascade layer, and every
future contributor will hit it.

**Fix: move every component class into `@layer components`.** Utilities then win again, the
`[aria-invalid]` selector stays as the semantic hook it should have been, and the five `!important`
escapes are deleted. This is the smallest and highest-value change in the plan.

### 1.2 Tokens

Extend `@theme` so the scale has names instead of numbers repeated by hand:

```css
@theme {
  --radius-card: 1rem;          /* -> rounded-card */
  --radius-tile: 0.75rem;       /* -> rounded-tile */
  --shadow-card: 0 1px 2px rgb(15 23 42 / 0.04), 0 1px 3px rgb(15 23 42 / 0.06);
  --shadow-lift: 0 6px 16px -4px rgb(15 23 42 / 0.10), 0 2px 6px -2px rgb(15 23 42 / 0.06);
  --color-chart-grid: #f8fafc;  /* the Tooltip `cursor` fill, today typed out in 8 places */
}
```

Two shadows only: `shadow-card` for a resting surface, `shadow-lift` for a raised one (a dropdown, a
sticky bar, a hovered tile). Today `shadow-sm`, `shadow`, `shadow-lg`, `shadow-xl` and three
arbitrary `shadow-[1px_0_0_0_#e2e8f0]` are mixed with no rule about which means what.

### 1.3 Page tone

`index.css:16` sets `body { bg-white }`. Add a `page-app` tone (`bg-slate-50`) and apply it to the
**data** surfaces — live results, admin, agent, officer — leaving the marketing pages white. This is
what makes a white card read as raised, and it accounts for most of the difference between the
current pages and the Unfold demo the owner pointed at. `Layout.jsx` already has the `bare`/`wide`
flags to key off; it needs one more (`tone="app"`), applied through `main`.

### 1.4 Type scale

One scale as classes, rather than ad-hoc utilities re-typed in 20 files:

```css
@layer components {
  .h1 { @apply font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl; }
  .h2 { @apply font-display text-xl font-bold tracking-tight text-slate-900; }
  .h3 { @apply font-display text-base font-bold text-slate-900; }
  .caption { @apply text-xs text-slate-500; }
  .num { @apply font-display tabular-nums; }
}
```

The audit's sharpest finding is here: `Card.jsx:12`, `admin/Home.jsx:98`, `ResultsArea.jsx:126` and
`Users.jsx:46` render four *different* `<h2>` treatments — `font-display text-base font-bold`,
`font-display text-lg font-bold`, `text-lg font-semibold`, and bare `font-semibold` — all reading as
"a heading". Note also that `font-display` is already applied globally to `h1,h2,h3,h4` at
`index.css:17` and then re-declared explicitly in six files; the `.h*` classes make that redundant.

### 1.5 Two spacing rhythms, deliberately

The audit found the public marketing pages run on a 16/24/24 top-of-section rhythm while the console
and the agent screens cap at `mt-8` with 2–4 gaps. **That difference is correct and stays** — a
landing page should breathe and a data table should be dense. What changes is that each gets *named
steps* so it is consistent within itself, instead of `pt-24`, `pt-16` and `mt-24` being chosen per
section. The one improvised piece to remove is the bare `<div className="h-20" />` spacer at
`pages/Home.jsx:33`.

---

## Part 2 — The primitive set

Six components in `components/`, all thin, all built on what `Card.jsx` already establishes. After
this pass, no page hand-rolls the card recipe, the pill recipe or the message recipe again.

| Component | Replaces | Note |
|---|---|---|
| `Card` (+`StatTile`) | *(exists — adopt)* | Also absorbs `Panel` from `AreaCharts.jsx:67` and `ResultCharts.jsx:62`, which are currently **byte-identical copies of each other** and of `Card.jsx:8` |
| `Badge` | 20+ hand-typed pills | Reads `lib/status.js`; `variant="ok\|warn\|bad\|neutral"` |
| `Button` / `IconButton` | `.btn` escapes + 3 recipe copies | `variant="primary\|ghost\|quiet\|inverse"`, `size="md\|sm\|xs"`, all ≥44 px at `md` |
| `Alert` | 2 competing error recipes, ~18 sites | Generalises the admin-only `Msg` (`AdminPage.jsx:3-6`) for all three surfaces |
| `EmptyState` | ~14 inline paragraphs, 6 of them a bare `<p>` | Icon, sentence, **and a next action** |
| `Skeleton` | 7 different "Loading…" margins | Plus one `ChartTooltip` shell, replacing markup repeated **6 times verbatim** |

### Chart tokens

A new `lib/chartTheme.js` exporting `NG`, `NG_SOFT`, `OTHERS`, `AXIS`, `CURSOR`, `MAX_BARS`,
`heightFor`. Today `#008751`/`#a7d8bf` are declared in **both** `AreaCharts.jsx:20-21` and
`ResultCharts.jsx:11-12`, `OTHERS` (`#cbd5e1`) in **three** files, and the `#f8fafc` cursor fill in
**eight** places. `#008751` is already `--color-ng`, so the JS copies can drift from the token
silently — this removes the possibility.

Also consolidate the **two different slate fallbacks** (`'#64748b'` in four files, `'#475569'` in
three) into the one in `PartyMark.jsx:12`, and export the `ICONS`/`Icon` registry that currently
lives unexported inside `DashboardShell.jsx:12-24` — the FAQ chevron is duplicated byte-identically
at `home/Faq.jsx:44` and `pages/Elections.jsx:218`, and the close "X" at `SiteHeader.jsx:61` and
`DashboardShell.jsx:127`.

### Two rules for the set

Every component takes `className`, and none of them sets a colour that is not a token.

---

## Part 3 — The public surface

The live-results page is the surface the owner uses most.

- **`public/Area.jsx`** — the progress card (`:153`) onto `Card`; the PU status pill (`:193-198`) onto
  `Badge` driven by `statusOf`, deleting a **hand-rolled duplicate of `lib/status.js`**; the row
  chevrons onto the shared affordance.
- **`AreaCharts.jsx`** — `Panel` onto `Card`, `Legend` onto the shared one, palette onto
  `lib/chartTheme.js`. Container change only; chart content is untouched.
- **`public/PuDetail.jsx`** — pill (`:55`) onto `Badge`.
- **Home and its sections** — `Hero.jsx:18-19` and `CallToAction.jsx:12-13` onto `Button`; the CTA
  pair are inverted copies of `.btn`/`.btn-ghost` at a different padding (`px-6` vs `px-5`), which is
  exactly the drift `variant="inverse"` exists to end.
- **`pages/Elections.jsx`** — the newest page, so it is the reference for the target look; align it to
  the shared type scale rather than leaving it as its own dialect.
- **`SiteHeader.jsx:46-52`** — the header's three bespoke buttons onto `Button size="sm"`.

**The missing-register message is part of this pass.** With Abia and Benue loaded, `AreaCharts`'
turnout path and any register-derived figure must render "Registered voters are not available for
this state" in place of a number — stating the limitation plainly rather than showing a `0%` that
reads as a real turnout of nobody.

---

## Part 4 — The admin console

Closest to done; this is consolidation, not redesign.

- `DashboardShell` nav pills (~34 px, under the 44 px floor) and the drawer controls onto the shared
  size scale; the sidebar's active treatment onto a token.
- Every page's cards onto `Card`; every count onto `StatTile`. `Analytics.jsx:33`,
  `FiguresSummary.jsx:31`, `ResultsArea.jsx:146` and five list containers currently use the
  **`rounded-xl`-without-`bg-white`-without-shadow** variants — the drift is most visible here.
- The five `!important` button escapes disappear once `Button` has real sizes.
- `WardResultsGrid` keeps its frozen columns but moves `SN_W`/`PU_W` (`:15-16`) and the three
  `shadow-[1px_0_0_0_#e2e8f0]` into tokens.
- The three local `Badge` components — `Geography.jsx:52`, `WardResultsGrid.jsx:32`,
  `Parties.jsx:9` — collapse into the shared `Badge` (the third is a party avatar and becomes
  `PartyMark`).
- `Audit.jsx` **keeps its density** — it is a log and a log should be dense — but takes the shared
  type scale and `Alert`.

---

## Part 5 — Agent and officer surface

The phone is where "easier" matters most, and where the marketing header is still mounted: agents and
officers render the **public** `Layout`/`SiteHeader`/`SiteFooter`, so a presiding officer in a field
is offered "Home / Live results / How it works / FAQ". That was Part G4 and is
still open.

- **Role-aware header** — agents and officers get their unit, their name and **Log out**; nothing else.
- `ResultForm` fields onto the shared field treatment with `aria-invalid` **per field**, and the
  computed "Total votes cast" (`:117-120`) styled as a **result**, not an input — it currently uses
  the same `rounded-lg bg-slate-100 px-3 py-3` as a real field, so agents try to tap it.
- Queue banners onto `Alert` with `aria-live`, so a completed sync is announced rather than the row
  silently vanishing.
- `officer/Home.jsx:87` is a **duplicate of the `ScopePicker` pill** on a different surface — one
  `FilterPill`.

---

## Part 6 — Feedback and micro-interaction

- **Skeletons** replace every literal "Loading…" (7 different margin classes today). The only two
  that exist — `PuDetail.jsx:72` and `Verify.jsx:141` — become the pattern.
- **`aria-live="polite"`** on the live counts, the "Updated HH:MM" label and the queue banners: these
  change under the reader today and nothing announces it. `LiveTrackCount.jsx:80` can also render
  `aria-valuemax={0}` before load.
- One transition rule: `transition-colors` on interactive elements, `shadow-card → shadow-lift` on
  raised ones, all inside the existing `prefers-reduced-motion` guard.
- **Never a zero for an unknown.** Every branch that would render `0` for missing data gets an
  explicit "not available".

---

## Verification

1. `npm run build` green at the repo root after each part; `git pull` again before committing (PRD §15).
2. **The layer fix is proven, not assumed.** On a page using `.input`, a utility that previously lost
   (e.g. `rounded-xl`) now applies; the five `!important` escapes are deleted and those buttons still
   render at the intended size; and the built CSS shows `.btn`/`.input` inside `@layer components`.
3. **Abia and Benue seed:** each election exists, is scoped to its state, and reports a plausible
   reported/verified split. Assert the in-scope polling-unit counts are exactly **4,062** and **5,102**.
4. **The missing-register path is honest:** for an Abia and a Benue unit `registered_voters` is still
   `null`; the UI shows "not available", not `0%`; `over_accredited_pus` is `0`; and a planted
   over-voted unit still flags red. For a Bayelsa unit, turnout is computable and a planted
   over-accredited unit still flags.
5. **Bayelsa unchanged:** re-running the generalised seed reproduces 2,244 total / 2,084 reported /
   1,320 verified exactly.
6. **One of everything:** grep for `rounded-2xl border border-slate-200 bg-white`, for the bespoke
   button strings, and for `bg-ng-soft text-ng-dark`; the only remaining hits are inside the
   primitives and `lib/status.js`.
7. **Walk all four surfaces on a 360 px viewport with no mouse:** nothing under 44 px, every clickable
   row shows a persistent affordance, no literal "Loading…" remains.
8. Console clean — no React key warnings, no accessibility errors — using the Playwright capture from
   the previous pass.

## Risks

- **A site-wide class change is a wide diff.** Sequenced so the app is never broken: tokens and layers
  first (no visual change on their own), then primitives, then one surface at a time, building and
  eyeballing between each. The public live-results page goes last among the public pages.
- **The layer fix changes rendering wherever a utility was silently losing.** Verification step 2
  exists for this; expect a small number of layout corrections on the first pass, which is the bug
  surfacing rather than being introduced.
- **The demo data is synthetic and must never be mistaken for a return.** The `Demo …` naming, the
  future date, and the header comments in both seed files are the guard, and they are load-bearing.
- **The seed writes ~128,000 rows.** One election per transaction, and no `registered_voters` writes
  anywhere.
