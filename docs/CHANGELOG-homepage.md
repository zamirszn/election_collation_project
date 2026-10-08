# Homepage update: significant changes

Base: `collation-feature-5-admin-console-v1-foundation.zip`. No database or Edge Function changes. No new dependencies.

## What the uploaded zip already had
The route `/` already pointed at a homepage with a hero, the live track count and the next-election cards. The header and footer already linked to `#elections`, `#how-it-works` and `#faq`, but those sections did not exist, so the links went nowhere. Three illustrations (`ec8a-sheet.svg`, `bvas-device.svg`, `ballot-box.svg`) sat in `public/assets` unused.

## Added
- `src/components/home/ElectionsSection.jsx` (`#elections`): five national numbers, an offices table (seats and how each winner is decided), the EC8A to EC8E collation chain, a PVC / BVAS / IReV panel with the BVAS illustration, the 2027 election calendar with Done / Next / Upcoming markers, and the 2023 presidential result for reference.
- `src/components/home/HowItWorks.jsx` (`#how-it-works`): four steps that match what the app does, using the EC8A and ballot box illustrations, plus audit trail, election lock and no-self-sign-up notes.
- `src/components/home/Faq.jsx` (`#faq`): ten questions in native `<details>` elements, keyboard accessible, no JavaScript.
- `src/components/home/CallToAction.jsx`: closing band using `band-pattern.svg`.

## Changed
- `src/pages/Home.jsx`: now renders hero, live track count, next elections, elections guide, how it works, FAQ and call to action. Anchor scrolling is unchanged.
- `src/lib/electionFacts.js`: now holds all homepage facts (numbers, offices, calendar, collation chain, 2023 result) in one reviewable file with a "last reviewed" date of 4 October 2026.
- `README.md`: results dashboard documented at `/results`, homepage section added, project structure updated.

## Kept as it was
- Live track count (`LiveTrackCount.jsx`, `useLive.js`, `useCountUp.js`): reads `reporting_progress`, refreshes on realtime events and every 20 seconds.
- Montserrat and Poppins loading (`index.html`) and the font tokens in `src/index.css`.
- Tailwind CSS v4 setup, header, footer, routes and every other page.

## Facts checked against sources on 4 October 2026
- 16 January 2027 and 6 February 2027 election dates, the 26 February 2026 revised timetable, and the 19 August 2026 campaign start (INEC statement as reported by VON, NAN, AllAfrica and others).
- Electoral Act 2026 signed 18 February 2026.
- 176,846 polling units, 8,809 wards, 774 LGAs and 93,469,008 registered voters (INEC figures for 2023).
- Ekiti poll of 20 June 2026: 2,445 polling units and 1,059,360 registered voters. Osun poll moved to 15 August 2026.

## Not verified against a live source (check before launch)
- The 2023 presidential vote counts and percentages, the 109 Senate and 360 House seats, the 25% / two-thirds winning rules, and the EC8A to EC8E form names are from the Constitution and INEC's published 2023 results as I know them. They were not re-fetched.
- The images are illustrations, not photographs. Add real photos to `public/assets` if you have the rights to use them.
- Tailwind classes and the page build were not run here (no package install was possible). Run `npm install && npm run build` once.

## Later: the election guide was removed (8 October 2026)

Everything above describes the homepage as it was built. The reference material it added — national
numbers, the offices table, the collation chain, the 2027 calendar and the 2023 presidential result —
was subsequently moved onto a dedicated `/elections` page ("How elections work in Nigeria"), and that
page has now been **deleted** at the owner's request: it sat between a reader and the live figures
without being what they came for.

- `src/pages/Elections.jsx` and the `/elections` route are gone, along with the "Nigerian elections"
  links in the header and footer, the "View election guide" link on the next-election cards and the
  closing line of the FAQ.
- `src/lib/electionFacts.js` keeps only `NEXT_ELECTIONS` and `daysUntil`, which the next-election cards
  on the homepage still use. The other exports are in git history if a reference page is ever wanted.
- The homepage is now hero → live track count → next election → how it works → FAQ → call to action.
