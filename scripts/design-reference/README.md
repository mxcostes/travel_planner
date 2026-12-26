# Design reference

Every KOSMOS page and pop-up, rendered by the app itself from sample data, with a
viewer for picking an element and getting its template file and line.

    node scripts/design-reference/build.js --note "What changed"

It starts its own temporary MySQL and server: no `.env`, real database, R2, Claude
or Viator. It needs MySQL 8 and, for thumbnails, Chrome. At the end it lists the
files that changed, which are the ones to publish to the artifact again.

- `pages.js`: the pages shown. Add new pages and states here.
- `seed.sql`, `samples.js`: the sample trips and the stand-in service answers.
- `viewer.html`, `frame.js`: the viewer, and what runs inside each page.
- `history.json`: written by the build, to tell what changed since the last one.
