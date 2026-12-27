# Daniel Test – ניהול מחקר קשב חזותי בקריאה משותפת

> Repository name: `reading-lab`. The product was renamed from "Reading Lab" to "Daniel Test" in the visual redesign.

A Hebrew-language (RTL) research management web application for a cognitive
psychology team studying shared book reading and visual attention in young
children with Pupil Labs eye tracking.

> **Two modes.** Without configuration the application is the frontend-only
> demonstration: clearly marked synthetic data held in browser memory, no
> sign-in, no network request. When the build is configured with a Supabase
> project, researchers sign in with email and password (Phase 7) and work on the
> study their active membership authorizes: viewers read, researchers create and
> update, administrators also archive (Phase 8). Since 19 December 2026 the
> database may hold real research data in a study classified `study`, under the
> approval recorded in `CLAUDE.md` ("Review status"); the repository never does. See
> [`docs/authentication.md`](./docs/authentication.md) and
> [`docs/shared-data.md`](./docs/shared-data.md). Pupil Cloud is reached only
> through a server-side connection test (Phase 9C, a Supabase Edge Function that
> is disabled by default and not deployed by this repository); recording
> discovery is not enabled, and the synchronisation preview runs on synthetic
> data in the demo only
> ([`docs/pupil-cloud-integration.md`](./docs/pupil-cloud-integration.md)).

## What is included

- Hebrew RTL application shell: header, collapsible right-side navigation, and a
  drawer on small screens.
- Seven sections: סקירה כללית, נבדקים, הקלטות, משימות, ייבוא וייצוא, חיבורי
  מערכת, הגדרות.
- Overview dashboard with six study metrics, a "דורש טיפול" list of open
  issues, progress by workflow stage, a child-by-stage coverage map that opens
  the participant's details, a weekly sessions chart (each chart has a table
  view), a breakdown of recordings by processing stage and a data-quality
  summary (protocol deviations, missing recordings, record consistency).
- Participant management: a table with one row per child (search by code,
  sorting, multi-select filters, session selector), an accessible form for
  adding a participant, and a detail workspace with five tabs – general
  details, experiment session, recordings, CDI-III questionnaire and data
  processing.
- Editing with explicit save and cancel, a warning before unsaved changes are
  discarded and archiving instead of deletion; in the demo workspace also undo
  of the most recent change and a persistent notice that changes are temporary.
- Dashboard metrics and attention items that open the participants table with
  the matching filter.
- Local import and export, processed in the browser only: a four-step CSV
  import wizard (file, column mapping, validation, confirmation), four CSV
  exports, a full JSON backup with validated restore, and a downloadable
  synthetic CSV template.
- Research tasks: create and edit, assign to a researcher code, link to a child
  and a recording.
- A research data model for the study: children and caregivers, sessions,
  the three experimental conditions, recordings, CDI-III questionnaires and
  counterbalancing orders.
- A `StudyRepository` interface with an in-memory implementation for the demo
  and a Supabase implementation for signed-in researchers.
- A Supabase (PostgreSQL) database design in `supabase/`: schema, study-specific
  roles enforced by Row Level Security, an append-only audit log and a test
  suite. It is installed manually – see [Database](#database-supabase).
- Supabase authentication (Phase 7): a Hebrew sign-in screen (email and
  password, no registration), access only through an active study membership,
  the researcher code, study and role in the header, sign-out that clears all
  research data from memory, handling of expired sessions and revoked access,
  and switching between studies. Sessions are kept in memory only.
- Shared research data (Phase 8): participants, sessions, conditions,
  recordings, CDI-III questionnaires and tasks saved in the database, one
  transaction per action, with role-based permissions enforced by Row Level
  Security; optimistic locking so that two researchers never overwrite each
  other silently; connection states in Hebrew (מחובר, מסנכרן, נשמר בהצלחה,
  שגיאה בשמירה, אין חיבור), last synchronisation time and a refresh button;
  CSV import into the database after preview, validation and confirmation.
- Recording management (Phase 9B): a table of every recording reference with
  search, sorting, multi-select and status filters, a duration range, quality
  flags, grouping by child or condition, a filtered count and (demo only) CSV
  export of the rows shown; six summary cards; missing expected recordings
  listed separately and never counted as recordings; and a side drawer with
  the recording, its child, quality review (status and structured flags,
  editable by researchers and administrators), processing statuses and change
  history.
- Integrations page (Phase 9B): a Pupil Labs card with connection status,
  the research project (`daniel test`), last synchronisation and linked and
  unlinked counts, and a synchronisation preview in which each candidate match
  is approved or rejected individually. Ambiguous participant codes are never
  matched automatically. The preview works on synthetic data in the demo only.
- Pupil Cloud connection test (Phase 9C): in the database workspace an
  administrator can ask the server whether the configured token, workspace and
  research project are reachable. The check runs in the Supabase Edge Function
  `pupil-connection-test`, which verifies the caller's administrator membership,
  reads two documented Pupil Cloud resources and returns fixed codes only
  (טרם הוגדר, בודק חיבור, מחובר, חיבור חלקי, הרשאה חסרה, פרויקט המחקר לא אומת,
  שגיאת חיבור). See [`docs/pupil-connection-test.md`](./docs/pupil-connection-test.md),
  [`docs/pupil-edge-functions-setup.md`](./docs/pupil-edge-functions-setup.md)
  (deployment from the Supabase Dashboard, Hebrew) and
  [`docs/pupil-cloud-api.md`](./docs/pupil-cloud-api.md) (the official API).
- Research data acquisition (Phase 18D): raw fixations, events, blinks, saccades and frame
  times of selected recordings are pulled from Pupil Cloud without the video, previewed,
  and stored in the study's private storage; enrichment exports are imported from the
  device or, behind an experimental switch that is off by default, from the cloud. Built on
  mocked answers only. See
  [`docs/phase-18d-deployment.md`](./docs/phase-18d-deployment.md) (Hebrew) and
  [`docs/pupil-cloud-api.md`](./docs/pupil-cloud-api.md), section 8 (capability matrix).
- Eye tracking explorer (Phase 18E, `#/eye-tracking`): every fixation of the opened exports in
  a filterable table that reconciles with the approved totals, inspection on the book image,
  fixation map, scanpath and heatmap, quality counts, and controlled CSV exports at fixation
  level. No statistical tests. See
  [`docs/phase-18e-deployment.md`](./docs/phase-18e-deployment.md) (Hebrew).
- Watching recordings from Pupil Cloud without storing them, with gaze and fixations over the video and,
  for mapped exports, next to the book image (Phase 19B; off by default, see
  [`docs/scene-video-storage.md`](docs/scene-video-storage.md)).
- Experimental mapping of gaze to the book images in the browser, without a Pupil Cloud enrichment, for display and
  comparison only (Phase 20A). Tested on synthetic scenes only. See [`docs/book-mapping.md`](docs/book-mapping.md).
- Persistent book library (Phase 19A, `#/stimuli`): a book is uploaded once to the study's private
  storage and opens on any device without selecting files; approved AOIs stay with their image
  revision, and the original ZIP can be downloaded unchanged. Built on synthetic books only. See
  [`docs/phase-19a-deployment.md`](./docs/phase-19a-deployment.md) (Hebrew).

## Research data model

The model is documented in [`docs/data-model.md`](docs/data-model.md), which
includes an entity relationship diagram and a Hebrew data dictionary. In short:

- The **child** is the research participant. Caregivers are companion records
  and are never counted as children. Twins and siblings share a family
  identifier.
- A **session** records the appointment status separately from the child's
  actual participation, with structured completion and interruption reasons.
- Every session has **three experimental conditions** (fictional script,
  Hebrew, English), recorded even when a condition was not presented. Story
  identity and printed language are separate variables.
- A condition can have **several recordings**. Each recording tracks file
  availability, quality review, mapping and AOI annotation independently.
- **CDI-III** scores are stored as raw values. The application defines no
  scoring rules, norms or maximum scores.
- Unavailable values are stored as `null`, never as zero.
- Protocol deviations and data inconsistencies are **reported, not corrected**:
  observed data is stored exactly as recorded.

### Editing in the current phase

All edits are held in memory and are lost when the page is reloaded; nothing is
written to browser storage or sent anywhere. Recordings are managed as
references and statuses only – there is no video upload. Questionnaire scores
are stored as entered, with no calculated scores or percentiles, and the
processing tab shows mapping and annotation statuses without attention metrics.

### Import, export and backup

Files chosen on the ייבוא וייצוא page are read in the browser's memory. They are
not uploaded, and nothing is written to browser storage.

- **Import** reads a UTF-8 CSV file (with or without a byte order mark) and
  only the columns on an explicit allowlist: מספר סידורי, מספר נבדק,
  גיל (בחודשים) ביום הניסוי, מין, ספר ראשון, ספר שני, מילאו שאלון?. Notes, names,
  contact details and unknown columns are never read, shown or stored.
  Participant codes stay strings (`007`, `003a`), empty cells stay missing, and
  existing participants are never changed. Nothing is saved before the explicit
  confirmation in the last step, and the import can be undone.
- **Export** produces participant, session, recording and questionnaire CSV
  files with a UTF-8 byte order mark for Excel and protection against
  spreadsheet formula injection.
- **Backup** downloads the whole dataset as JSON with a `schemaVersion`.
  Restoring validates the file against the permitted model and rejects invalid
  files in full.
- While the data in memory has changes that are not in a downloaded backup, the
  application shows a notice and the browser warns before the page is closed.

Use synthetic files only. The rules and their assumptions are described in
[`docs/data-model.md`](docs/data-model.md#import-export-and-backup).

## Requirements

- Node.js 24 LTS (the version in `.nvmrc`, used by CI). Node.js 22 also works.
- npm 10 or later

## Setup

```bash
git clone https://github.com/NGG-Global/reading-lab.git
cd reading-lab
npm install
```

## Development

```bash
npm run dev
```

Vite prints the local address (by default `http://localhost:5173`). The app
opens with an empty state; choose **טעינת נתוני הדגמה** to load the synthetic
dataset. Data is held in memory only and disappears when the page is reloaded.

## Testing and quality checks

```bash
npm run lint            # ESLint, including the project's privacy rules
npm run test            # unit and component tests (Vitest)
npm run build           # TypeScript type-check followed by a production build
npm run validate:dist   # checks that dist/ is safe to publish (run after build)
```

`npm run test:watch` runs the tests in watch mode during development.

## Database (Supabase)

The backend is Supabase. Phase 6 delivered the database; Phase 7 connects the
application to it for sign-in, and Phase 8 for shared, role-based editing, when
the build is configured (see [Connecting the application](#connecting-the-application)).

| File | Purpose |
| ---- | ------- |
| `supabase/setup.sql` | Complete schema for a new project, one transaction (generated from the migrations) |
| `supabase/migrations/` | The same schema in seventeen reviewed steps |
| `supabase/bootstrap-admin.example.sql` | Creates the first study ("Daniel Test") and its first administrator |
| `supabase/tests/rls-tests.sql` | 201 security and integrity tests; rolls back everything it creates |

- Setup instructions (Hebrew, written for work from a tablet):
  [`docs/supabase-setup.md`](./docs/supabase-setup.md).
- Schema, role model, audit log and open decisions:
  [`docs/database-schema.md`](./docs/database-schema.md).

The SQL is run by hand in the Supabase SQL Editor. No key, password or
connection string belongs in this repository. Develop and test with synthetic
data only; real data stays in the Supabase project.

```bash
npm run build:supabase-setup   # regenerate supabase/setup.sql after editing a migration
npm run build:edge-functions   # regenerate supabase/dashboard/*.ts after editing a function
npm run test:db                # run migrations and tests on a disposable local PostgreSQL
```

Migration 0006 (unique Pupil Cloud identifiers) comes with a read-only
preflight query, `supabase/preflight/0006_duplicate_pupil_recording_ids.sql`,
to run first ([`docs/supabase-setup.md`](./docs/supabase-setup.md), section 13).

The Edge Function sources are in `supabase/functions/` and are tested with
Vitest (`npm run test`). They are deployed by hand from the Supabase Dashboard,
using the generated single file in `supabase/dashboard/`; no workflow deploys
them.

`npm run test:db` needs a local PostgreSQL 16 superuser connection
(`PGHOST`, `PGPORT`, `PGUSER`) to a server that holds nothing of value. It is
not part of CI; the static checks in `scripts/supabase-setup.test.mjs` are.

### Connecting the application

The application reads two build-time values, set as GitHub Actions **repository
variables** (Settings → Secrets and variables → Actions → Variables):

| Variable | Value |
| -------- | ----- |
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | the project's publishable key, `sb_publishable_…` |

- Both unset: a demo-only build, exactly as before.
- Both set: sign-in, membership check and the study's data, editable according
  to the role. The Content-Security-Policy allows connections to that one origin
  only. Migrations `0004_transactional_writes.sql` and
  `0005_recording_quality_flags.sql` must have been run on the project
  ([`docs/supabase-setup.md`](./docs/supabase-setup.md), sections 11 and 12);
  `0006_unique_pupil_recording_ids.sql` is recommended after its preflight
  (section 13).
- One missing, a secret key (`sb_secret_…`), a legacy JWT key or a URL with a
  path: the build fails and nothing is published.

Never use a service-role or secret key, a database password or a Pupil Labs
token in the frontend. Variable values appear in workflow logs; if a secret is
ever placed in one, rotate it in Supabase immediately. Step-by-step setup
(Hebrew): [`docs/supabase-setup.md`](./docs/supabase-setup.md), section 10.

To build locally against a project, export the two variables before
`npm run build`; to validate that build, run `npm run validate:dist` with
`VITE_SUPABASE_URL` set to the same value.

## Production build

```bash
npm run build     # output in dist/
npm run preview   # serves dist/ at http://localhost:4173/reading-lab/
```

The preview uses the same `/reading-lab/` sub-path as GitHub Pages, so it is the
closest local equivalent of the published site.

## Deployment to GitHub Pages

The site is published at **https://ngg-global.github.io/reading-lab/** by the
workflow in `.github/workflows/pages.yml`.

### How it works

| Event                         | What runs                                                                 |
| ----------------------------- | ------------------------------------------------------------------------- |
| Pull request                  | `npm ci`, lint, test, build, build validation. Nothing is published.      |
| Push to `main`                | The same checks, then `dist/` is uploaded and deployed to GitHub Pages.   |
| Manual run (Actions tab)      | Same as a push to `main`, when started from `main`.                       |
| Push to a development branch  | `.github/workflows/ci.yml` runs the same checks. Nothing is published.    |

A deployment happens only if every check passes. The steps are:

1. **Validate** – lint and tests.
2. **Build** – `npm run build`, using the base path GitHub Pages reports for the
   site.
3. **Validate the build** – `npm run validate:dist` (see below).
4. **Upload** – only the `dist/` directory is uploaded as the Pages artifact.
5. **Deploy** – the official `actions/deploy-pages` action publishes it.

The workflow uses only official GitHub actions. Its default permission is
read-only access to the repository; the deploy job alone receives `pages: write`
and `id-token: write`. No secrets are passed to any step.

### One-time setup

In the repository, open **Settings → Pages** and set **Build and deployment →
Source** to **GitHub Actions**. (Already done for this repository.)

### Base path and routing

- The site lives under the repository name, so assets are built with the base
  path `/reading-lab/`. The value comes from the `homepage` field in
  `package.json`; during deployment the workflow overrides it with the path
  GitHub Pages itself reports, so a repository rename or a custom domain does
  not break asset URLs. If the repository is renamed, update `homepage` as well.
- Routing is hash-based (`/reading-lab/#/participants`). The server only ever
  serves `index.html`, so refreshing or bookmarking any page works without
  server configuration.
- A static `404.html` covers mistyped addresses and links back to the app.
- Study data and the sign-in session are held in memory only. After a refresh the
  page stays the same but the demo data must be loaded again, or the researcher
  must sign in again – this is intentional (see Privacy).

### Build validation

`scripts/validate-dist.mjs` runs after every build in CI and fails the workflow
before anything is uploaded if `dist/`:

- contains any file type outside a short allow-list (`.html`, `.js`, `.css`,
  `.svg`, `.woff`, `.woff2`) – this blocks data files (`.csv`, `.xlsx`, `.json`,
  …), audio, video and images, archives, documents, source maps and credential
  files;
- contains hidden files (such as `.env`) or symbolic links;
- contains a file over 2 MB, or more than 10 MB in total;
- contains, in any text file, a source-map reference, a recognisable credential
  (private key, GitHub / AWS / Google / Slack token, JWT, bearer token), a
  privileged Supabase key (secret key, personal access token, `service_role`
  JWT), a PostgreSQL connection string with a password, an e-mail address, or a
  reference to the Pupil Labs cloud service;
- has an `index.html` without a Content-Security-Policy, with an external
  reference, or with an asset reference that is missing or outside the base path;
- has a Content-Security-Policy that allows scripts from anywhere but the site,
  `'unsafe-eval'`, a wildcard, or connections to any origin other than the site
  and the configured Supabase project (read from `VITE_SUPABASE_URL`).

The check reduces the risk of accidental publication; it does not replace
review. Pattern-based scanning cannot recognise every secret or every piece of
personal data.

In addition, the build itself never loads `.env` files, exposes only variables
prefixed `READING_LAB_PUBLIC_` (plus the two validated Supabase values above), and
does not generate source maps.

### Verifying a deployment

1. Open the repository's **Actions** tab and select the **Pages** workflow.
2. Open the latest run for `main`. Both jobs – *Validate and build* and
   *Deploy to GitHub Pages* – should be green.
3. The *Deploy to GitHub Pages* job shows the site address. Open it.
4. Load the demo data, visit each section, and refresh on a section such as
   `#/settings` to confirm the page reloads in place.

### Troubleshooting

| Symptom | Likely cause and fix |
| ------- | -------------------- |
| *Read the GitHub Pages configuration* fails with "Get Pages site failed" | Pages is not enabled, or its source is not **GitHub Actions**. Fix it under Settings → Pages, then re-run the workflow. If the repository is private and the error mentions "Resource not accessible by integration", add `pages: read` to the build job's permissions. |
| *Deploy* fails with a message about environment protection rules or a branch not being allowed | By default the `github-pages` environment accepts deployments from the default branch only. Check Settings → Environments → github-pages → Deployment branches. |
| *Validate the build* fails | Read the listed problems – each names the file and the reason. Remove the file or the offending content. Add a file type to the allow-list in `scripts/validate-dist.mjs` only after confirming it cannot carry research data. |
| *Validate the build* reports an asset "not under the expected base path" | The build and the validation used different base paths. Check the `homepage` field in `package.json` against the real site address. |
| The site opens as a blank page; the browser console shows 404 errors for `/assets/...` | The base path does not match the address the site is served from. Compare the site URL with `homepage` in `package.json` and redeploy. |
| The workflow succeeded but the tablet still shows the old version | Browser cache. Reload the page, or open the site in a private/incognito tab. A new deployment can take a minute or two to become visible. |
| A page shows "עדיין אין נתונים להצגה" after a refresh | Expected. Data is kept in memory only; load the demo data again. |
| *Build* fails with "Supabase configuration is invalid" | One of the two repository variables is missing or holds the wrong kind of value. The message names the problem without printing the value. Fix the variables and re-run. |
| The sign-in screen appears after a refresh | Expected. The session is kept in memory only. |
| Opening `/reading-lab/participants` shows the 404 page | Addresses need the hash: `/reading-lab/#/participants`. |
| A pull request from a fork shows no deployment | Expected. Pull requests are validated only; deployment happens from `main`. |
| `npm ci` fails in CI | `package-lock.json` is out of step with `package.json`. Run `npm install` locally and commit the updated lock file. |

### Before publishing real data

The repository is currently public, and a GitHub Pages site is publicly
reachable. The published files contain no study data: in database mode the data
is fetched only after sign-in and an active membership, under Row Level Security.
Real research data may be stored in the database since the approval recorded in
`CLAUDE.md` ("Review status", 19 December 2026), in a study classified `study`
only. It never enters the repository, the published files, tests or
screenshots. The one binding restriction of the approval: the system must never
delete, modify or otherwise harm the original recordings in Pupil Cloud; every
request to Pupil Cloud is a read (`GET`) made by a server-side Edge Function.

## Project structure

```
src/
  models/         domain types
  repositories/   StudyRepository and AuthRepository interfaces; in-memory and
                  Supabase implementations
  services/       pure business logic and the synthetic data generator
  hooks/          React hooks and context
  components/     reusable UI (auth, sync, layout, ui, dashboard, participants,
                  recordings, integrations, tasks)
  pages/          one component per route
  utils/          formatting, dates, labels
  tests/          tests and test helpers
scripts/          build validation, setup.sql and Edge Function bundle generators,
                  local database test runner
supabase/         database migrations, setup.sql, preflight query, bootstrap
                  example and tests; Edge Functions (functions/) and their
                  single-file dashboard bundles (dashboard/)
docs/             project documentation (data model, database schema, Supabase setup,
                  authentication, shared data, acceptance checklist, Pupil Cloud
                  integration, API matrix, connection test and its deployment)
.github/workflows pages.yml (pull requests and deployment), ci.yml (branches)
```

See [CLAUDE.md](./CLAUDE.md) for architecture details, coding conventions,
privacy restrictions and the phased development plan.

## Privacy

- No real participant information or research data.
- No browser storage (`localStorage`, `IndexedDB`, cookies). The sign-in session
  is kept in memory (`persistSession: false`) and research data is cleared from
  memory on sign-out.
- No analytics, external AI services, or third-party requests. The only other
  origin the browser may contact is the configured Supabase project. Files
  selected for import are read in the browser and are never uploaded. Copies of
  book images and Pupil Cloud exports are uploaded to the study's private
  storage only by an explicit action, and only in a study whose storage switch
  was turned on by hand (`docs/research-file-storage.md`). In the
  database workspace only the validated, allowlisted records the user confirmed
  are saved to the study.
- No Pupil Labs token in the browser, the repository or a GitHub variable. The
  browser never contacts Pupil Cloud; Supabase Edge Functions read the
  token from a server-side secret and are disabled by default. They only read: nothing in
  Pupil Cloud is changed. An export the researcher asks for is relayed to the browser and
  is not kept on the server.
- The database design holds no names or contact details of participants, and no
  key, password or service-role key is stored in the repository.
- No participant information in URLs or console output.

These rules are enforced by lint rules, tests, the build's
Content-Security-Policy and the pre-deployment build validation, and are
described in full in `CLAUDE.md`.
