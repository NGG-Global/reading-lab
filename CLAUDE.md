# Daniel Test – project guide

Guidance for anyone (human or AI assistant) working in this repository.
Read the **Privacy** section before changing anything.

## What this project is

Daniel Test (repository name: `reading-lab`) is a Hebrew-language research
management web application for a cognitive psychology team studying shared book reading and
visual attention in young children, using Pupil Labs eye tracking.

The project is developed incrementally. The application itself is still
frontend-only: only synthetic data may be used (the built-in demonstration data
or a synthetic file imported in the browser), it is clearly marked, and it is
held in memory. The research data model is documented in `docs/data-model.md` –
read it before changing anything under `src/models/` or `src/services/`.

Supabase was selected as the backend. Its database is designed in `supabase/`
and documented in `docs/database-schema.md` – read that before changing any SQL.
The application is **not connected** to it yet.

## Tech stack

| Area      | Choice                                                        |
| --------- | ------------------------------------------------------------- |
| UI        | React 19, TypeScript (strict), Tailwind CSS 4                 |
| Build     | Vite 8                                                        |
| Routing   | React Router (`HashRouter` – required for GitHub Pages)       |
| Icons     | Lucide React                                                  |
| Charts    | Recharts (lazy-loaded)                                        |
| Files     | Papa Parse (CSV), Zod (validation); import page lazy-loaded   |
| Tests     | Vitest, Testing Library, jsdom                                |
| Lint      | ESLint 10 with typescript-eslint (type-checked rules)         |
| Fonts     | Heebo (variable) for the UI, IBM Plex Mono for identifiers – both bundled locally via `@fontsource` |
| Packages  | npm                                                           |

TypeScript is pinned to 6.0.x because typescript-eslint does not yet support
TypeScript 7. Re-check before upgrading.

## Commands

```bash
npm run dev        # development server
npm run lint       # ESLint (includes privacy rules, see below)
npm run test       # Vitest, single run
npm run build      # type-check, then production build into dist/
npm run validate:dist  # check that dist/ is safe to publish (run after build)
npm run preview    # serve the production build at /reading-lab/, as on GitHub Pages
npm run build:supabase-setup  # regenerate supabase/setup.sql from the migrations
npm run test:db    # database tests on a disposable local PostgreSQL (not in CI)
```

Lint, test, build and `validate:dist` must all pass before every commit.
CI uses the Node.js version in `.nvmrc` (24 LTS).

## Architecture

```
src/
  models/         Domain types only. No logic, no React.
  repositories/   StudyRepository interface + InMemoryStudyRepository.
  services/       Pure functions over models (summaries, sorting, demo data).
  hooks/          React hooks and the study-data context.
  components/     Reusable UI.
    brand/          Logo (vector paths traced from the original), loader, empty-state motif.
    layout/         App shell: sidebar, header, mobile drawer, navigation config.
    ui/             Generic primitives (Button, Card, Badge, Modal, Tabs, Field, ...).
    workflow/       Stage markers and legend shared by every screen.
    dashboard/      Overview widgets, attention list, coverage map and charts.
    participants/   Participants table, filters, forms and the detail workspace.
    importExport/   Import wizard, CSV export and JSON backup cards.
  pages/          One component per route.
  utils/          Small pure helpers (dates, formatting, labels, seeded random).
  tests/          All tests and test helpers (`fixtures.ts` builds test records).
scripts/          Node scripts run in CI (build validation, setup.sql generator)
                  and their tests; `test-database.sh` for local database tests.
supabase/         Database: migrations, generated setup.sql, bootstrap example, tests.
docs/             Project documentation (`data-model.md`, `database-schema.md`,
                  `supabase-setup.md`).
```

Dependency direction: `pages → components → hooks → services → repositories → models`.
Lower layers never import from higher ones. `utils` may be used anywhere.

### Research data model

Full description, ER diagram and Hebrew data dictionary: `docs/data-model.md`.
The rules below are binding.

- **The child is the research participant.** `Participant` is a discriminated
  union (`ChildParticipant | CaregiverParticipant`). A caregiver is a companion
  record of a dyad and is never counted as a child. Use `listChildren()` /
  `isChild()` from `services/participants.ts`; do not count `participants`.
- **Identifiers.** `id` is the internal identifier; a child's `code` is the
  research participant code, always a string. Never parse, pad or trim it:
  leading zeros and letter suffixes (`007`, `012A`) are significant.
- **An appointment is not participation.** `Session.status` (scheduled /
  completed / cancelled) and `Session.participation` (unknown / none / partial /
  full) are separate. A completed session may have no participation.
- **Three conditions per session.** Every session has one
  `ExperimentalCondition` per type (`fictional_script`, `hebrew`, `english`),
  including conditions that were not presented. A condition may have several
  recordings, or none.
- **Story identity and printed language are separate variables.** Story display
  names live only in the story catalogue (`services/studyProtocol.ts`).
- **Recordings carry four independent statuses:** `availability`,
  `qualityReview`, `mapping`, `aoiAnnotation`. Do not derive one from another.
- **Null is not zero.** Unavailable values are `null` in models, `null` in
  calculations and "–" (`MISSING_VALUE`) on screen. Never default a missing
  number to `0`.
- **CDI-III scores are raw values as entered.** No scoring rules, norms,
  percentiles or maximum scores exist in the code. Do not add any without a
  written specification from the research team.
- **Observed data is never corrected silently.** `detectProtocolDeviations`
  and `validateDataset` report findings; they do not modify, reject or drop
  records, and neither does the repository.

### Data access

- The UI depends only on the `StudyRepository` interface
  (`src/repositories/StudyRepository.ts`). Every method is asynchronous so a
  network-backed implementation can replace the in-memory one without changing
  any signature.
- The implementation is chosen in exactly one place: `src/main.tsx`.
  `App` receives it as a prop; `StudyDataProvider` exposes it to the tree through
  `useStudyData()`.
- Components never construct a repository and never import
  `InMemoryStudyRepository` directly.
- Derived figures (dashboard metrics, table rows) are computed by pure functions
  in `services/` and unit-tested there, not inside components.
- The dashboard's workflow stages, coverage map and "דורש טיפול" list are derived
  in `services/childWorkflow.ts` from the participant table rows. The unit is the
  child, and the recording, quality and mapping stages follow the same session
  as the research status (`findLatestAttendedSession`). Each attention item
  counts children with the very filter preset its link applies, so the list and
  the table always agree.

### Editing

- A user action is saved as one batch of `DatasetChanges` (`models/changes.ts`)
  through `useStudyData().applyChanges(changes, description)`, which calls
  `StudyRepository.applyChanges`. Components never mutate records.
- Each form has a string-based draft and three pure functions in
  `services/*Editing.ts`: create the draft, validate it, build the changes.
  Validation returns error codes (`models/validation.ts`); the Hebrew messages
  are in `utils/labels.ts`. Parse numeric fields with `parseOptionalNumber`
  (`utils/numbers.ts`) so an empty field stays `null`.
- Saving is always explicit. Forms use `useDraft` for dirty tracking and
  `useUnsavedGuard` to confirm before unsaved changes are discarded.
- Records are archived (`archivedOn`), not deleted. Summaries are computed on
  `excludeArchived(dataset)`. Destructive actions ask for confirmation.
- `undoLastChange()` restores the dataset as it was before the most recent
  change. `localChangeCount` drives the temporary-changes notice in the shell.
- Table filters and sorting live in `ParticipantFiltersProvider` (memory only).
  The selected participant is component state. Neither appears in the URL.
- Recordings are edited as references and statuses. Do not add any upload of
  video files. The only file inputs are on the import/export page (CSV and
  JSON backup), and they read the file in the browser.
- No calculated questionnaire scores, percentiles or attention metrics.

### Import, export and backup

Rules and assumptions are in `docs/data-model.md` ("Import, export and
backup"). The points below are binding.

- **Everything is local.** Files are read with `utils/files.ts` and written
  with `utils/download.ts` (an in-memory `Blob`). No file or parsed record is
  sent anywhere or stored in the browser.
- **Allowlist only.** Importable fields are listed in
  `services/importFields.ts`. A column that is not mapped to one of them is
  never read. Do not add free-text, name, contact or researcher-name fields.
- **Ignored content is never shown.** The preview, findings and exports contain
  only normalised values of allowlisted fields. Findings are codes
  (`ImportIssueCode`) and never quote a cell. Unrecognised headers are shown as
  column letters only.
- **Nothing is invented.** Unreadable or missing values stay `null`/`unknown`
  and are flagged for review. Imported sessions and registrations have no date
  (`experimentDate` and `registeredOn` are nullable). Import creates no
  recordings and infers neither participation nor family links.
- **Nothing is overwritten.** Import only adds records; existing participants,
  duplicates within the file and ambiguous codes are reported and skipped.
  Nothing is saved before explicit confirmation, and cancelling leaves the
  dataset untouched.
- **Pipeline:** `parseCsv` → `suggestMapping`/`validateMapping` →
  `buildImportPreview` (pure, changes nothing) → `buildImportChanges` →
  `useStudyData().importChanges`. Row values are validated with Zod in
  `services/importRows.ts`.
- **CSV output** goes through `toCsv` (`services/csv.ts`): UTF-8 byte order
  mark, CRLF, and formula neutralisation of every text cell. Never build CSV
  text by hand.
- **Backup** (`services/backup.ts`) carries `schemaVersion` and is restored
  only after validation against a strict Zod schema; unknown keys reject the
  file. Keep the schema in step with `src/models/` (the `satisfies` clause
  enforces it) and raise `BACKUP_SCHEMA_VERSION` on incompatible changes.
- **Unexported changes.** `hasUnexportedChanges` drives the shell notice and the
  `beforeunload` warning; only a full JSON backup (`markExported`) clears it.
- `dataset.origin` is `synthetic` or `imported`; pages show
  `<DataOriginNotice>` accordingly.

### Database (Supabase)

Design, role model and open decisions: `docs/database-schema.md`. Manual setup
(Hebrew): `docs/supabase-setup.md`. The points below are binding.

- **Manual deployment only.** SQL is reviewed and then run by the team in the
  Supabase SQL Editor. Never connect to a live database, never ask for or store
  credentials, and never add a key, password, connection string or project URL
  to the repository.
- **Migrations are the source.** `supabase/setup.sql` is generated
  (`npm run build:supabase-setup`); never edit it by hand. A test fails when it
  is out of date. Once a migration has been run on a real project, do not edit
  it – add a new numbered migration.
- **Every table**: `study_id` (except `profiles`), Row Level Security enabled in
  the migration that creates it, explicit grants, no privilege for `anon`, no
  `DELETE` or `TRUNCATE` for any API role. Relationships between study-owned
  tables are composite foreign keys that include `study_id`.
- **Access comes from an active `study_members` row only.** Policies are written
  for `authenticated`, call the helpers in the `private` schema, and carry
  `USING` and `WITH CHECK`. Never write a policy that queries `study_members`
  directly (recursion) or that is simply `true`.
- **Functions** live in `private`, which is never exposed through the Data API,
  with `set search_path = ''` and fully qualified names. `SECURITY DEFINER` only
  where a client must not hold the privilege itself.
- **The audit log is append-only** and stores column names, not values.
- **No names or contact details** of participants or team members in any table;
  no scoring rules; `NULL` for unknown values; observed data is not rejected for
  deviating from the protocol.
- **Every rule change needs a test** in `supabase/tests/rls-tests.sql`, run with
  `npm run test:db`. Tests use synthetic fixtures and roll back.
- The frontend must not be connected to Supabase, and the
  Content-Security-Policy must not be relaxed, without the review noted under
  Phase 7.

### Routing

Hash-based routes: `#/`, `#/participants`, `#/tasks`, `#/import-export`,
`#/settings`. The dashboard metrics and the "דורש טיפול" list open the
participants table with a filter preset (`DASHBOARD_FILTER_PRESETS`,
`ATTENTION_FILTER_PRESETS`) that is set in `ParticipantFiltersProvider` before
navigating; nothing is passed in the URL or in router state. Participant details
open in a panel (`ParticipantDetailPanel`) on the current page, from the table
or from the dashboard's coverage map; no route identifies a participant.
Navigation entries live in `src/components/layout/navigation.ts`;
add a page by adding an entry there and a `<Route>` in `src/App.tsx`.
The production build uses the base path `/reading-lab/`, taken from the
`homepage` field in `package.json` (the deployment workflow overrides it with the
path GitHub Pages reports). Reference public assets with a leading slash in
`index.html` (`/favicon.svg`) so Vite applies the base path; never hard-code
`/reading-lab/` in source.

## Deployment

- `.github/workflows/pages.yml` validates pull requests and, on pushes to `main`,
  builds, validates and deploys `dist/` to GitHub Pages
  (https://ngg-global.github.io/reading-lab/). `.github/workflows/ci.yml` runs the
  same checks on development branches.
- Workflows use official `actions/*` actions only, read-only permissions by
  default, and no secrets. Keep it that way.
- `scripts/validate-dist.mjs` is the last gate before publication. It allow-lists
  file types and scans for secrets, source maps and personal data. Do not weaken
  it to make a build pass: extend the allow-list only after confirming the new
  file type cannot carry research data, and add a test in
  `scripts/validate-dist.test.mjs` for every rule change.
- The build never loads `.env` files (`envDir: false`), exposes only
  `READING_LAB_PUBLIC_*` variables, and produces no source maps.
- The published site is public. Real study data must never be deployed to it.

## Privacy and research-data restrictions

These rules are binding in the current phase. Changing any of them requires an
explicit decision by the research team, not a code change alone.

1. **No real participant information and no real research data** anywhere:
   source, tests, fixtures, screenshots, commit messages, issues.
2. **All mock participants are fictional.** They are generated algorithmically in
   `src/services/demoData.ts` and identified by codes only. The participant
   models deliberately have no name, birth date, contact, address or free-text
   fields; researchers are referenced by identifier, never by name. Files used
   to develop and test the import are synthetic as well, and are written as
   strings in TypeScript source.
   The Supabase database design follows the same rule: its tables have no such
   columns, and team members are referenced by a researcher code.
3. **No persistence in the browser.** No `localStorage`, `sessionStorage`,
   `IndexedDB` or cookies. Data lives in memory and is gone on reload.
   Enforced by ESLint (`no-restricted-globals` / `no-restricted-properties`).
4. **No console output.** `no-console` is an error, so participant data cannot
   leak into logs.
5. **No participant information in URLs.** Routes identify pages, never people.
   When detail pages arrive, do not put anything beyond an opaque internal
   identifier in the hash, and review that decision with the team first.
6. **No external services.** No analytics, no telemetry, no external AI services,
   no font or script CDNs, no uploading of user files (files chosen for import
   are read in the browser's memory and never leave it). The production build
   carries a Content-Security-Policy (`vite.config.ts`) that restricts every
   request to the site's own origin, and `scripts/validate-dist.mjs` blocks
   publication of data files, media, secrets and source maps.
7. **No Pupil Labs API integration and no API tokens** in this phase. Never
   commit secrets; `.env*` files are git-ignored.
8. **No data files in git.** `.gitignore` blocks common data formats (`*.csv`,
   `*.xlsx`, video). Synthetic fixtures belong in TypeScript source.
9. **Database: synthetic data only.** The frontend-only restriction was revised
   by the project owner for the planned Supabase integration; all other rules
   stand. A Supabase project may hold synthetic data only (`studies.data_origin
   = 'synthetic'`) until the security and ethics review has approved real data.
   No database password, service-role key or other secret is ever committed,
   pasted into a chat, or placed in frontend code.

The UI always shows a demo-mode indicator in the header and a data-origin
notice (`DataOriginNotice`) on every page that displays records: the
synthetic-data notice for demonstration data, and a local-file notice stating
that only synthetic data may be used once a file was imported. Keep both until
real data handling has been designed and approved.

## Coding conventions

- TypeScript strict mode with `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`. No `any`; no non-null assertions.
- Function components and hooks only. Named exports (the lazy-loaded chart is the
  one default export, as `React.lazy` requires).
- One component per file; file name matches the component name.
- Use `import type` for type-only imports.
- Styling with Tailwind utilities. Design tokens are defined in `src/index.css`
  (see "Design" below). Use the semantic colour names (`surface`, `ink`,
  `line`, `accent`, `danger-ink`, ...); do not use Tailwind's default `slate`,
  `red`, `amber` or `white` colours in components.
- Dates are ISO strings (`YYYY-MM-DD`) in models; all date arithmetic goes
  through `src/utils/dates.ts` (UTC-based, week starts on Sunday).
- Code comments are written in Hebrew or English; keep them short and explain
  *why*, not *what*.

### Hebrew and RTL

- The whole interface is in natural Hebrew. `index.html` sets
  `lang="he" dir="rtl"`.
- Identifiers (participant, dyad, recording, task codes) use `<LtrText mono>`.
- Use logical Tailwind utilities (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`,
  `border-s`, `border-e`, `text-start`) – never `left`/`right` variants.
- Wrap technical identifiers, study codes and dates in `<LtrText>` so their
  character order is preserved inside Hebrew text.
- Status and category labels are centralised in `src/utils/labels.ts`.
- Charts: the time axis runs left to right, following scientific convention, so
  the Recharts container is `dir="ltr"`. Horizontal bars built in HTML grow from
  the right, following the reading direction.

### Design

The visual system is defined as tokens in `src/index.css`:

- **Base tokens** (`@theme`): navy and teal scales derived from the logo
  (`#08132F`, `#01807C`, `#009891`), semantic colours (success, warning,
  danger, info, pending – each with a base hue for marks and an `-ink` shade
  for text), radii (4–14px), minimal shadows, motion easing.
- **Semantic tokens** (`:root` → `@theme inline`): `canvas`, `surface`, `line`,
  `ink`, `ink-2`, `ink-3`, `accent`, ... Components use these role names, so a
  future dark mode only needs to redefine the `--dt-*` variables.
- Text on white or tinted backgrounds must meet WCAG AA (4.5:1). Use the `-ink`
  shades and `teal-700` for text; base hues and `teal-500` are for marks only.
- Teal (`accent`) marks primary actions, selection and completed work. Amber is
  reserved for the demo-mode indicator and "waiting for the team" states; red
  for issues that need a decision.
- Light canvas, white surfaces, 1px borders, `shadow-xs` at most on resting
  surfaces. No gradients on data, no glassmorphism.
- **Brand motifs** (fixation points, thin scanpaths, focal rings, dotted grid)
  appear only in the logo, the active-navigation dot, the loader and empty
  states. They are muted and carry no values, so they can
  never be mistaken for gaze data. Never draw synthetic gaze visualisations.
- **Workflow states** use one vocabulary everywhere (`StageState`): done,
  active, todo, issue, none – each with a distinct *shape* (`StageMarker`), not
  only a colour.
- Motion: 150–250ms, `ease-out-soft`; used for entering content, dialogs,
  panels and bar growth. Everything is disabled under
  `prefers-reduced-motion`. No continuous animation except the loader.
- Target devices: desktop and tablets (notably a Samsung Galaxy Tab S9 Ultra in
  both orientations), with mobile supported. Touch targets are at least 40px
  high (44px for primary actions and navigation).
- Breakpoints: below 768px the sidebar becomes a drawer; from 768px it is a
  persistent icon rail; from 1024px it is expanded by default.
- Every chart has an equivalent table view. Pages must never scroll
  horizontally; wide tables scroll inside their own container. A scroll
  container must be `position: relative` so screen-reader-only text inside it
  cannot escape and widen the page.

### Accessibility

- One `<h1>` per page (rendered in the header), sections labelled with headings.
- Visible keyboard focus everywhere; the mobile drawer traps focus via `inert`
  and closes on Escape.
- Status is never conveyed by colour alone – always pair with text or an icon.

## Testing

- Tests live in `src/tests/` and run with `npm run test`.
- Services and utilities get unit tests with hand-written fixtures whose expected
  values are obvious. Build records with the helpers in `src/tests/fixtures.ts`.
- The demo generator must always produce a dataset with no validation issues;
  scripted edge cases are listed in `DEMO_SCENARIOS` and each has a test.
- UI behaviour is tested through `renderApp()` (`src/tests/renderApp.tsx`), which
  renders the full app over an in-memory repository. Use
  `setViewportWidth()` to exercise responsive behaviour.
- Editing flows (create, edit, cancel, duplicate codes, undo, archive, session
  editing, dashboard synchronisation) are covered in
  `participantsPage.test.tsx`; assert on the repository as well as the screen.
- Import, export and backup rules are covered in `importExport.test.ts`
  (services) and `importExportPage.test.tsx` (wizard, downloads, restore,
  unexported-change warnings). Test files are built as strings in the test
  source; never add `.csv` or `.json` data files. When a rule about ignored
  columns changes, keep the tests that search the preview, the dataset and
  every export for the ignored content.
- The demo generator takes a `referenceDate` and a seed; always pass a fixed
  date in tests so results are deterministic.
- Privacy safeguards (no console output, no storage writes, no data in the URL)
  are covered by tests – keep them passing.

## Incremental development strategy

Work proceeds in small phases. Each phase ends with passing lint, tests and
build, a browser check at 390px, 800px and 1280px, and a push to a development
branch for review. Nothing is merged automatically.

| Phase | Scope                                                                    | Status  |
| ----- | ------------------------------------------------------------------------ | ------- |
| 1     | App shell, navigation, dashboard, read-only lists, synthetic data        | Done    |
| 2     | GitHub Pages deployment, build validation                                | Done    |
| 3     | Research data architecture: sessions, conditions, recordings, CDI-III    | Done    |
| 4     | Participant management: table, filters, detail workspace, editing        | Done    |
| 5     | Local import, validation and export (processed in the browser only)      | Done    |
| 6     | Database architecture on Supabase: schema, RLS, audit log, tests (SQL only) | Done |
| 7     | Connecting the application: authentication, Supabase repository, real data | Planned |
| 8     | Tasks: create, assign, update; links to participants and recordings      | Planned |
| 9     | Pupil Labs integration (server-side, tokens never in the frontend)       | Planned |

Phase 6 produced reviewed SQL only; it was verified on a local PostgreSQL and
must still be verified on the Supabase project (see `docs/supabase-setup.md`).
Phase 7 (before any real data is stored or the application is connected) and
Phase 9 require a security and ethics review before implementation.

### Open questions for the research team

These were decided provisionally in Phase 1 and should be confirmed:

- **"Registered participants"** counts children only. **"Participating
  children"** counts children who have not withdrawn and took part, fully or
  partially, in at least one session.
- **Mapping progress** is measured against available recordings approved in
  quality review, excluding recordings marked `not_applicable`.
- One CDI-III questionnaire is expected per child.
- The English display name of the second storybook, the story identity of the
  fictional-script book, and the vocabularies of interruption reasons and
  quality flags are provisional.
- The demo age range and all demo distributions, spread counts and
  questionnaire scores are arbitrary.
- The import assumptions: sessions imported without a date, "first/second
  book" stored as positions 2 and 3, a row with experiment content recorded as
  a session that took place with unknown participation, no questionnaire record
  for "לא", and the accepted value vocabularies.
- The rules behind the overall research status in the participants table, the
  exclusion of archived records from the metrics, and the filter each dashboard
  metric opens are a first proposal.
- The database decisions listed at the end of `docs/database-schema.md`
  (administrator-only archiving, the permitted characters of a participant
  code, researchers as study members, and others).

The complete list is in `docs/data-model.md`.
