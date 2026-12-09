# Demo data for the screenshots

The screenshots in `../shots-png` show **Acme Industrial**, a fictional organisation that exists only in the
**development** environment (unit code `ACME`, database `sourceline-development-acme`). Every person,
supplier and document in it is invented. Nothing here touches staging or production: `register-acme.mts`
refuses to run anywhere but development.

To recreate it (dev API on `localhost:3001`; run the `.mts` scripts with `npx tsx` from the `api` folder):

1. `register-acme.mts`: adds ACME to the dev registry, answering at `acme.localhost`.
2. `seed-acme.mts`: sites, departments, 12 staff, 8 suppliers and stock (password `Test@1234`).
3. `npm run bootstrap:sbus -w api -- --only ACME --with-indexes`: builds the indexes.
4. `python -I make-kys-pdfs.py`, then `node story-suppliers.mjs`: uploads and verifies supplier documents, and
   registers Kariba Cleaning Services.
5. `node story-kariba.mjs` and `node fix-kys.mjs`: completes the KYS checklists; Kariba is left awaiting activation.
6. `node story.mjs`: drives the API as each person, leaving work at every stage of a purchase. Safe to run
   again: scenarios that exist are skipped.

Then start the dev client on port 5174 (`npm run dev -w client -- --port 5174`) and take the screenshots with
`node shoot-acme.mjs ../shots-png` (needs `playwright-core` and Microsoft Edge). Rebuild the PDFs with
`python -I ../build.py`.

To remove the demo organisation, run `register-acme.mts --remove` and drop the `sourceline-development-acme`
database.
