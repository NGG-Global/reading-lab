# Daniel Test – project guide

Guidance for anyone (human or AI assistant) working in this repository.
Read the **Privacy** section before changing anything.

## What this project is

Daniel Test (repository name: `reading-lab`) is a Hebrew-language research
management web application for a cognitive psychology team studying shared book reading and
visual attention in young children, using Pupil Labs eye tracking.

The project is developed incrementally. Without build configuration the
application is the frontend-only demonstration: clearly marked synthetic data,
held in memory. The research data model is documented in `docs/data-model.md` –
read it before changing anything under `src/models/` or `src/services/`.

Supabase was selected as the backend. Its database is designed in `supabase/`
and documented in `docs/database-schema.md` – read that before changing any SQL.
Phase 7 connects the application to it when the build is configured: email and
password sign-in and access through an active study membership. Phase 8 makes it
the shared, persistent store of the authorized study: viewers read, researchers
create and update, administrators also archive, each save one transaction with
optimistic locking. Read `docs/authentication.md` before changing anything under
`src/components/auth/` or the build configuration, and `docs/shared-data.md`
before changing the Supabase repositories, the provider's save path or the
forms. Since 19 December 2026 the database may hold real research data in a
study classified `study` (see "Review status" under "Incremental development
strategy"); the repository never holds any.

Phase 9B adds the recordings workspace (`#/recordings`) and the integrations
page (`#/integrations`). It works without any connection to Pupil Cloud: the
database workspace shows the integration as not configured, and the
synchronisation preview runs on a synthetic listing in the demo only. Read
`docs/pupil-cloud-integration.md` before changing anything under
`src/components/integrations/`, the `PupilCloudGateway` implementations or
`services/pupilCloudSync.ts`.

Phase 9C adds a server-side connection test: the Supabase Edge Function
`pupil-connection-test` (`supabase/functions/`), called by
`EdgeFunctionPupilCloudGateway` in the database workspace. It is limited to
study administrators, scoped to one Pupil Cloud **project** (`daniel test`,
identified by UUID in a server-side secret), disabled by default, and reads
two documented resources only. Read `docs/pupil-cloud-api.md` and
`docs/pupil-connection-test.md` before changing anything under
`supabase/functions/` or the live gateway.

Phase 10A adds live recording discovery and metadata synchronisation: the Edge
Functions `pupil-discover-recordings` and `pupil-sync-recordings`, a four-step
onboarding wizard on the integrations page, migration 0007
(`recordings.recorded_at`, manual classification) and manual classification of
recordings by condition in the recordings workspace. The participant code is
the Pupil Cloud **wearer name**; recordings are linked to a participant and
session first and classified by book and language manually afterwards.
Synchronisation saves only into a study classified `study`; the team
reclassifies a study by hand (`docs/pupil-recording-sync-setup.md`, section ח),
and import stays blocked in a study classified `synthetic`.
Read `docs/pupil-cloud-integration.md` and `docs/pupil-recording-sync-setup.md`
before changing the discovery, the synchronisation or the wizard. Phase 10A
also lets the CSV import complete missing information of existing participants
by exact code, with an explicit choice for every conflicting value (see
"Import, export and backup" below and `docs/data-model.md`).

Phase 11 adds the raw page-turn coding of hypothesis H3: a "קידוד דפדוף" tab in
the participant card, the model `PageTurnCoding`, migration 0008
(`page_turn_codings`) and backup version 4. It stores what a coder observed in
the fictional-script book and derives `hebrew_consistent` on screen only;
eligibility and exports are not built. It was developed on synthetic data and
mocks only; the project owner reported running migration 0008 on the Supabase
project. Read
`docs/data-model.md` ("Page-turn coding") and section 4 of
`docs/research-analysis-specification.md` before changing it.

Phase 10B.1 adds manual post-session classification of recordings: a
"ממתינות לסיווג" tab in the recordings workspace (a queue grouped by child and
session), playback of a scene video the reviewer selects on their own device
(in memory, through an object URL, never uploaded or saved), migration 0009
(review status, observed book and printed language) and backup version 5.
Remote playback from Pupil Cloud (10B.2) is not built; the design note is
`docs/phase-10b2-remote-playback.md` (found infeasible in Phase 15). Read
`docs/data-model.md` ("Classification review") before changing the queue, the
player or the classification form.

Phase 10C adds the H3 observation and adjudication: an observation panel next
to the video of a fictional-script clip in the classification queue (coding
version 2: physical direction, assistance, whether the start was captured,
presentation, clip and paused player time; the reviewer is the signed-in
member), a "הכרעת H3" tab in the recordings workspace that derives one outcome
per child and requires an explicit, reasoned decision (`H3Decision`), the
synthetic demo export `H3_Binomial_Test.csv` with an `Exclusions.csv` report,
migration 0010 (`page_turn_codings` columns, `h3_decisions`) and backup
version 6. It runs no statistical test. Read `docs/data-model.md` ("Page-turn
coding" and "H3 adjudication") and section 4 of
`docs/research-analysis-specification.md` before changing it.

Phase 12 adds the stimulus library and the spread timeline: a "ספרי הניסוי"
page (`#/stimuli`) that holds printed editions of the books with a versioned
reference image of each cover, title page and spread, read from a folder or a
ZIP file on the device (`index.csv` and `References/*.png`); a "ציר הכפולות"
panel next to the existing player in the classification queue, where a
researcher marks the start and end of each stable spread display; migration
0011 (`stimulus_editions`, `reference_images`, `spread_segments`) and backup
version 7. Only metadata and SHA-256 content hashes are saved: the images stay
in memory and are chosen again after every reload. It builds no gaze join, no
automatic detection and no metric. It was developed on synthetic data and
mocks only; the project owner reported running migration 0011 on the Supabase
project on 20 December 2026. Read
`docs/data-model.md` ("Stimulus library and spread timeline") and section 5 of
`docs/research-analysis-specification.md` before changing it.

Phase 13 adds the preparation for analysis: a "הכנה לניתוח" page
(`#/analysis`) that reads gaze files exported from Pupil Cloud and saved on the
device (a fixation file and, optionally, an AOI metrics file), with an
explicit mapping of every column, time unit and AOI label value, checks them
(duplicate files, repeated runs, overlapping sections, several labels on one
fixation, reconciliation against the metrics file) and lets a researcher
approve mapped sections. On the same page it derives the print-attention
ratios (`PA_HE`, `PA_EN`, `PA_mean`, HE minus EN) from the approved sections,
decides H1 and H2 eligibility (H3 is the 10C assessment), and previews six
analysis files (`H1_Paired_T_Test.csv`, `H2_Multiple_Regression.csv`,
`H3_Binomial_Test.csv`, `Daniel_Test_Master.csv`, `Exclusions.csv`,
`Data_Dictionary.csv`), downloadable in the demo only. Everything is held in
memory; nothing is saved and no migration was added. The pilot's export
headers were not available, so no upstream schema is assumed and nothing has
been validated against a real export. Read `docs/data-model.md` ("Gaze
import" and "Print attention, eligibility and analysis exports") and sections
2, 3, 5 and 6 of `docs/research-analysis-specification.md` before changing it.

Phase 13B adds native import of Pupil Cloud enrichment exports on the same
page: a "ייצוא Pupil Cloud מקורי" card that reads single CSV files, several
files together, ZIP archives and folders with several enrichment folders,
recognises the documented files (`fixations.csv`, `aoi_fixations.csv`,
`aoi_metrics.csv`, `sections.csv`, the reference image) by their full
documented headers, and shows a Hebrew import report per folder. Timestamps
are exact nanoseconds (`bigint`), fixations are joined to AOI rows within
recording, section and folder, gaze has seven categories, the reference image
of a folder is confirmed explicitly (its content hash is a suggestion only),
and every section approval carries a fingerprint of its interpretation, so a
changed mapping, unit, label, file, reference or AOI version outdates it until
it is approved again. The generic mapping stays as the fallback. Everything is
in memory; no migration, no change to export permissions. The formats were
verified against the official Pupil Labs documentation
(`docs/pupil-cloud-export-formats.md`), **not against a genuine export of the
pilot**; the local acceptance guide is `docs/acceptance-phase13b.md`. Read
`docs/data-model.md` ("Native Pupil Cloud import" and "Review integrity")
before changing it.

Phase 14 adds persistent analysis runs and controlled exports on the same
page: a "ריצת ניתוח שמורה" card keeps the decisions of the preparation in the
study (the run with its units, mapped headers as hashes and the CDI-III
confirmation; registered source files by SHA-256, kind, size and rows; label
assignments by label hash; reference confirmations; AOI versions; section
decisions with the approved totals per gaze category, findings and three
fingerprints; session choices), migration 0012 (eight `analysis_*` tables and
`studies.analysis_exports_enabled`) and backup version 8. **The gaze files and
videos are never stored**: a run is resumed by selecting the same files
again, recognised by content. A saved decision is `verified` (files selected,
everything agrees), `stored` (files not selected; context and configuration
recomputed from the study and the run agree, so the saved totals count),
`outdated`, `blocked`, `rejected` or `withdrawn`. A dedicated capability,
`canExportAnalysis`, allows the controlled export ("ייצוא ניתוח מבוקר"): in the
demo always, in the database only for an administrator while the study's
switch is on; the switch is off by default and set by hand in the SQL Editor.
The export record is saved on the server before any file is downloaded. New
files: `Recording_Metrics.csv`, `Spread_Metrics.csv` and
`Analysis_Manifest.json`. It was developed on synthetic data, mocks and a local
PostgreSQL only; the project owner reported running migration 0012 on the
Supabase project on 20 December 2026.
Read `docs/data-model.md` ("Persistent analysis runs and controlled exports")
and `docs/supabase-setup.md` (section 19) before changing it.

Phase 15 verified again whether the scene video can be played securely from
Pupil Cloud, and found it **infeasible** with the documented API and the
current infrastructure: the API documents no byte ranges, streaming endpoint or
signed location, does not say which file is the scene video, redirects to an
undocumented origin, and a `<video>` element cannot carry the access token
(`docs/phase-10b2-remote-playback.md`, section 8; Hebrew report
`docs/phase-15-playback-report.md`). No remote adapter, Edge Function, migration
or Content-Security-Policy change was added. Instead the classification queue
reads a Pupil Cloud download folder ("Timeseries Data + Scene Video") selected
on the device: only each folder's `info.json` is read, and a scene video is
associated with a recording only when its `recording_id` equals the
recording's `pupilCloudId` (`services/sceneVideoBatch.ts`,
`SceneVideoBatchProvider`, `SceneVideoBatchCard`). The player gained frame
steps, millisecond time, full screen, pinning and keyboard shortcuts. Demo
recordings now carry visibly synthetic UUIDs as Pupil Cloud identifiers.
Everything stays in memory. It was developed on synthetic files only and **has
not been tested on a genuine download**; acceptance checklist
`docs/acceptance-phase15.md`. Read `docs/data-model.md` ("Scene video from an
export folder") before changing it.

Phase 16 adds a visual AOI editor to the stimulus library: an "אזורי עניין"
button on every slot of an edition opens a full-screen editor
(`components/aoi/`) over the reference image chosen on the device, with zoom
and pan, rectangles and polygons, moving and resizing, undo and redo, deletion
with confirmation, overlay opacity, per-category visibility, touch and pointer
input, fit to screen and a coordinate probe. Five categories are drawable
(`print`, `illustration`, `other_print`, `other_page`, `ignore`); overlaps
between different categories need an explicit resolution before review. The
geometry is whole image pixels with normalised copies and a deterministic
boundary rule, bound to the image's SHA-256 and dimensions, and versioned
(`draft`, `reviewed`, `approved`, `superseded`) in migration 0013
(`aoi_sets`) and backup version 9. JSON geometry files follow the existing
permissions. On the analysis page a "השוואת AOI" card classifies the mapped
fixation coordinates of a native Reference Image Mapper export against the
approved version, in memory only, and compares the result with the Pupil
Cloud assignment; it never changes the counted totals. It was developed on
synthetic images, mocks and a local PostgreSQL only; the project owner
reported running migration 0013 on the Supabase project on 20 December 2026.
The coordinate origin of the export has not been verified against a genuine
export. Acceptance checklist
`docs/acceptance-phase16.md`. Read `docs/data-model.md` ("Visual AOI
definitions") before changing it.

Phase 17 aligns data entry with how the study runs: the application documents
and analyses only, and registration and scheduling of participants happen in
another system. The interface records whether a child withdrew (yes or no)
instead of registration statuses and dates; there are no planned, cancelled or
"no-show" appointments; every child has **one experiment** (a second session
cannot be created); the **experiment date is the date of the recording**
(`services/experimentDate.ts`, earliest `recordedAt` in Israel time), shown
read-only everywhere and never entered by hand; and the book order is chosen
by its full sequence (fictional script open at the middle, then book and
language, then the other book in the other language) with the letter A–D as a
small secondary tag (`BookOrderChoice`). The synchronisation joins a recording
from another date to the child's one experiment with a flag, never
preselected and sent as a manual association, so no Edge Function changed.
Older records (two sessions, a scheduled or cancelled status, a stored date
that differs from the recording) are kept and reported as findings. No
migration was added: the database keeps `participants.status`,
`registered_on`, `sessions.status` and `experiment_date`. It was developed on
synthetic data and mocks only; acceptance checklist
`docs/acceptance-phase17.md`. Read `docs/data-model.md` ("Sessions: one
experiment per child", "Withdrawal" and "Counterbalancing") before changing
it.

Phase 18A audits the eye tracking pipeline from the recording to the exports
and adds an administrator-only **data diagnostic** ("אבחון נתוני מעקב העיניים",
`DataDiagnosticsCard`, integrations page) with the Edge Function
`pupil-data-diagnostics`: for one explicitly selected recording it reports
which fixation, gaze, enrichment and AOI data the Pupil Cloud API actually
offers, as codes, counts and column names only. Its central finding: without
Pupil-defined AOIs every on-image fixation is `unknown` and no print attention
is counted, because the local classification is for comparison only. The local
comparison now warns about such sections and shows a ratio independent of the
Pupil labels; the counted totals, approvals, runs and exports are unchanged.
No migration, no backup version. It was developed on mocked answers and
synthetic files only: **no address was tried on a live account**. Read
`docs/phase-18a-findings.md` (Hebrew: capability matrix, fixation trace, API
findings, routes, minimum files, Phase 18B architecture),
`docs/phase-18a-deployment.md` and section 7 of `docs/pupil-cloud-api.md`
before changing the diagnostic or planning Phase 18B.

Phase 18B makes **local AOIs a selectable primary measurement source**. Every
analysis run has an immutable source, `pupil_aoi` or `local_aoi`, chosen
explicitly at creation (older runs are `pupil_aoi` and unchanged). A local run
needs only `fixations.csv` and the reference image of a Reference/Auto Image
Mapper export; each mapped fixation is classified by the approved AOI version
of the confirmed revision into nine categories, and nothing counts before an
explicit **coordinate verification** per export folder. It adds a fixation
inspection view, migration 0014 (`measurement_source`,
`analysis_coordinate_verifications`, `analysis_section_review_history`),
backup version 10, provenance columns in the metadata exports and manifest
version 2. It was developed on synthetic data, mocks and a local PostgreSQL
only; the project owner reported on 23 December 2026 that 0014 was applied and
verified on the Supabase project. **The coordinate origin
has not been verified on a genuine export, so local values must not be used
scientifically before `docs/acceptance-phase18b.md`, part 3, passes**. Read
`docs/data-model.md` ("Local AOIs as the measurement source") and
`docs/phase-18b-deployment.md` before changing it.

Phase 18C adds **persistent storage of research files**: copies of book
images, Pupil Cloud enrichment exports and raw recording exports (`fixations.csv`,
`gaze.csv`) are kept in three private Supabase Storage buckets with a registry
(migration 0015: `research_files`, `research_file_recordings`,
`research_enrichments`), a "מרכז הקבצים" page (`#/files`) and a data
availability section on every recording. Storing is always an explicit action and
is refused until the category's switch in `studies` is turned on by hand in
the SQL Editor (all off by default). Nothing in Pupil Cloud is read, changed or
deleted by it; scene videos are not stored; no statistics and no backup version
were added. It was developed on synthetic files, mocks and a local PostgreSQL
with a stand-in for the `storage` schema: **this does not prove how Storage
enforces its policies on the live project** (`docs/acceptance-phase18c.md`, part 2,
must pass before real material is uploaded). Read
`docs/research-file-storage.md` and `docs/phase-18c-deployment.md` before
changing it.

Phase 18D adds **research data acquisition from Pupil Cloud**: the Edge Functions
`pupil-recording-assets`, `pupil-import-research-data` and `pupil-enrichment-import`,
a "נתוני מחקר" section in the recording drawer, batch pulls from the recordings
table, an "ייבוא העשרות" card in the file center (from the cloud, or several
folders and ZIP files at once), migration 0016 (four raw file kinds and the
append-only `research_acquisitions`) and no backup version. The server checks the
scope and **relays** one archive as a bounded stream; the browser reads it, and the
files the researcher chose are stored through the 18C path. The enrichment
addresses come from official example code, not the specification, and need the
secret `PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED`. It was developed on mocked
answers only: **no address was tried on a live account**. Read
`docs/pupil-cloud-api.md` (section 8), `docs/pupil-cloud-integration.md` (section
7a) and `docs/phase-18d-deployment.md` before changing it.

Phase 18E adds the **eye tracking explorer** ("נתוני מבט", `#/eye-tracking`): every fixation
observation of the opened exports in one table that must reconcile exactly with the approved
totals, inspection on the reference image, fixation map, scanpath, heatmap, quality counts and
controlled observation exports, with migration 0017 (allowed export file names) and no backup
version. It only reads the existing pipeline. It was developed on synthetic data, mocks and a
local PostgreSQL only and never tried on a genuine export or a tablet. Read `docs/data-model.md`
("Fixation observations and the explorer") and `docs/phase-18e-deployment.md` before changing it.

Phase 18F adds **private copies of scene videos** with the gaze point and fixation drawn over
them: the Edge Function `pupil-copy-scene-video` copies the scene video of one recording into the
private bucket `study-recordings` (migration 0018, `scene_videos`), and the player shows it in the
recording drawer and the classification queue. Everything is off by default (the study switch
`video_storage_enabled` and the secret `PUPIL_VIDEO_COPY_ENABLED`). It was built on synthetic data and
mocks only and **never tried on a live account or project**. Read `docs/scene-video-storage.md` and
`docs/phase-18f-deployment.md` before changing it.

Phase 19A adds the **persistent book library**: "העלאת ספר לענן" on the stimuli page uploads whole books
(one or several ZIP files, declared complementary parts, or a folder) after a review and an explicit
confirmation; the images are stored through the 18C path and the original ZIP, split into parts, in the
private bucket `study-book-packages` (migration 0019, `book_packages`, `book_package_parts`). Stored images
load by themselves wherever a book is shown. No Edge Function, switch or backup version was added. It was
built on synthetic books, mocks and a local PostgreSQL only and **never tried on the live project**. Read
`docs/research-file-storage.md` ("The book library") and `docs/phase-19a-deployment.md` before changing it.

Phase 19B adds **watching a recording from Pupil Cloud without a copy** and a "וידאו וספר" tab in the
explorer: the Edge Function `pupil-view-recording` relays one documented export (secret
`PUPIL_VIDEO_VIEW_ENABLED`, off by default), the browser reads the video and gaze files in memory
(`RecordingViewsProvider`), and the tab shows the video next to the book image with the mapped fixations and gaze
of the moment (`services/spreadReplay.ts`). No migration, switch, backup version or Content-Security-Policy change.
It was built on synthetic data and mocks only and **never tried on a live account**. Read
`docs/scene-video-storage.md` and `docs/phase-19b-deployment.md` before changing it.

Phase 20A adds an **experimental mapping of our own** ("מיפוי ניסיוני" tab in the explorer): the browser recognises the
book image in the scene video and places the gaze on it without a Pupil Cloud enrichment, for display and comparison
only. No migration, Edge Function, backup version or Content-Security-Policy change. It was built and measured on synthetic
scenes only and **never tried on a real recording**. Read `docs/book-mapping.md` before changing it.

Phase 21A adds the **research data coverage** page ("כיסוי נתוני המחקר", `#/coverage`): overview, a matrix of children and
spreads, the list of enrichments, readiness per hypothesis and open problems, all derived from the existing records and the
selected run. Migration 0020 adds explicit, append-only decisions about whether a spread was presented (`spread_decisions`)
and four operational export files; backup version 11. No Edge Function, secret or switch. It was built on synthetic data,
mocks and a local PostgreSQL only and **never tried on the live project**. Read `docs/phase-21a-coverage.md` and
`docs/phase-21a-deployment.md` before changing it.

Phase 21B adds the **research data integrity** page ("תקינות נתוני המחקר", `#/integrity`), an explicit research structure per
edition (roles and research numbers over the physical sequence), coverage of every visit, explicit decisions on findings, and
a block of the analysis files that an open material conflict concerns. Migration 0021 (`edition_structures`,
`integrity_decisions`), backup version 12. No Edge Function, secret or switch. It was built on synthetic data, mocks and a
local PostgreSQL only and **never tried on the live project**. Read `docs/phase-21b-data-integrity.md` and
`docs/phase-21b-deployment.md` before changing it.

Phase 22A adds **centralised enrichment collection** ("ניהול העשרות", `#/enrichments`): one list of the enrichments of the
verified project, persistent and resumable batch imports, decisions on changed or uncertain exports and one-time approval
of reference images. Migration 0022 (`enrichment_batches`, `enrichment_batch_items`, `enrichment_reference_approvals`) and an
updated `pupil-enrichment-import`; no secret, switch or backup version. It was built on synthetic data, mocks and a local
PostgreSQL only and **never tried on a live account or project**. Read `docs/phase-22a-enrichment-collection.md` and
`docs/phase-22a-deployment.md` before changing it.

The purpose of the application is to prepare clean, traceable, research-ready
datasets for statistical analysis in JASP. The planned hypotheses, variables
and exports are specified in `docs/research-analysis-specification.md`; read it
before designing any analysis-related feature (see "Research analysis (future
phases)" below).

## Tech stack

| Area      | Choice                                                        |
| --------- | ------------------------------------------------------------- |
| UI        | React 19, TypeScript (strict), Tailwind CSS 4                 |
| Build     | Vite 8                                                        |
| Routing   | React Router (`HashRouter` – required for GitHub Pages)       |
| Icons     | Lucide React                                                  |
| Charts    | Recharts (lazy-loaded)                                        |
| Files     | Papa Parse (CSV), Zod (validation); import page lazy-loaded; ZIP read without a dependency (`services/zipArchive.ts`) |
| Backend   | `@supabase/supabase-js` (Auth + Data API), loaded lazily and only in configured builds |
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
                   # (demo-only, unless VITE_SUPABASE_URL and
                   #  VITE_SUPABASE_PUBLISHABLE_KEY are both set)
npm run validate:dist  # check that dist/ is safe to publish (run after build;
                       # set VITE_SUPABASE_URL as for the build)
npm run preview    # serve the production build at /reading-lab/, as on GitHub Pages
npm run build:supabase-setup  # regenerate supabase/setup.sql from the migrations
npm run build:edge-functions  # regenerate supabase/dashboard/*.ts from supabase/functions/
npm run test:db    # database tests on a disposable local PostgreSQL (not in CI)
```

Lint, test, build and `validate:dist` must all pass before every commit.
CI uses the Node.js version in `.nvmrc` (24 LTS).

## Architecture

```
src/
  main.tsx        Chooses the application mode (the only place that does) and
                  mounts the boot animation (`BootSplash`) next to the app.
  App.tsx         Renders the mode: demo-only, configuration error, or database
                  (AuthProvider + AuthGate).
  ResearchApp.tsx The research interface (providers + routes), mounted per session.
  models/         Domain types only. No logic, no React.
  repositories/   StudyRepository and AuthRepository interfaces; InMemoryStudyRepository
                  (demo); Supabase implementations, imported only by
                  createSupabaseServices.ts, which main.tsx loads lazily;
                  PupilCloudGateway with EdgeFunctionPupilCloudGateway
                  (database), MockPupilCloudGateway (demo) and
                  NotConfiguredPupilCloudGateway (sends nothing);
                  ResearchFileGateway with SupabaseResearchFileGateway
                  (database) and InMemoryResearchFileGateway (demo).
  services/       Pure functions over models (summaries, sorting, demo data).
  hooks/          React hooks and the study-data context.
  components/     Reusable UI.
    auth/           AuthProvider, AuthGate, sign-in and access screens.
    sync/           Connection state, last synchronisation, refresh, save feedback.
    brand/          Logo (vector paths traced from the original), the boot animation
                    (`BootSplash`, `LogoBootAnimation`, `logoBootTimeline.ts`,
                    `logoBootPaths.ts`), loader, empty-state motif.
    layout/         App shell: sidebar, header, mobile drawer, navigation config.
    ui/             Generic primitives (Button, Card, Badge, Modal, Tabs, Field,
                    ChoiceGroup, ...).
    workflow/       Stage markers and legend shared by every screen.
    dashboard/      Overview widgets, attention list, coverage map and charts.
    participants/   Participants table, filters, forms and the detail workspace.
    recordings/     Recordings table, filters, summary cards, detail drawer, history,
                    the classification queue, its form, the local video player
                    and the export-folder card (`SceneVideoBatchCard`).
    h3/             H3 observation form and panel (queue), observation details,
                    the adjudication workspace and the decision dialog.
    stimuli/        Stimulus library (editions, image-set picker, reselection,
                    revisions) and the spread timeline panel and segment form.
    aoi/            AOI editor (Phase 16): `AoiEditorDialog` (versions of one
                    reference image), `AoiWorkspace`, the canvas, toolbar,
                    region, overlap, display and version panels, the point
                    probe and the JSON transfer card.
    analysis/       Preparation for analysis: the native Pupil Cloud export
                    card and import report, generic gaze files, column, value
                    and AOI label mapping, section review, findings, print
                    attention and eligibility, the JASP file preview and
                    downloads, the saved run card (`AnalysisRunCard`), the
                    controlled export dialog (`ControlledExportDialog`) and the
                    local AOI comparison (`LocalAoiComparisonCard`, Phase 16);
                    since Phase 18B the measurement source, the coordinate
                    verification (`CoordinateVerificationDialog`) and the
                    fixation inspection (`FixationInspectionDialog`,
                    `FixationCanvas`).
    GazeImportProvider.tsx  Gaze files, native export folders and reference
                    confirmations, mapping, section reviews, session choices
                    and the CDI-III confirmation, in memory; with a run open,
                    the saved run and the local changes not yet saved.
    ReferenceImageStoreProvider.tsx  Reference images of the visit, in memory only.
    SceneVideoBatchProvider.tsx  The scene-video export folder of the visit
                    (`info.json` identifiers and durations, file handles), in
                    memory only (Phase 15).
    dataCoverage/   Coverage page (Phase 21A): overview, matrix, cell and child panels, enrichment
                    list, readiness, problems and the operational export. Never name a folder
                    `coverage`: git, ESLint and Tailwind ignore it.
    CoverageProvider.tsx  Tab, filters, grouping, aliases and the open cell of the coverage page,
                    in memory only (Phase 21A).
    dataIntegrity/  Integrity page (Phase 21B): summary, filters, findings, resolution dialog, history.
    IntegrityProvider.tsx  Filters and grouping of the integrity page, in memory only (Phase 21B).
    enrichments/    Enrichment page (Phase 22A): collection, batch summary, list, review queue, reference approval.
    EnrichmentCollectionProvider.tsx  Cloud list and the batch this browser is working on (Phase 22A).
    integrations/   Pupil Cloud card, counters and the onboarding wizard
                    (SyncPreviewDialog with participant, session and summary steps),
                    and the data diagnostic (`DataDiagnosticsCard`, Phase 18A).
    importExport/   Import wizard, CSV export and JSON backup cards.
    files/          File center (Phase 18C): counters, filters, list, details,
                    exports, raw export upload, demo files, and the upload
                    queue shown by the shell.
    ResearchFilesProvider.tsx  Registry of stored files, upload queue and
                    downloads of the session (Phase 18C).
    SceneVideosProvider.tsx  Private scene video copies and the running copy, in memory (Phase 18F).
    DataAcquisitionProvider.tsx  Cloud checks and the pull queue of the session, one
                    recording at a time (Phase 18D).
    eyeTracking/    Eye tracking explorer (Phase 18E): sources, fixation table and filters, raw
                    samples, inspection, visual views, quality and observation exports.
    EyeTrackingProvider.tsx  Filters, columns, sorting, recording starts and raw samples of the
                    explorer, in memory only (Phase 18E).
    RecordingViewsProvider.tsx  Recordings opened from Pupil Cloud without a copy, in memory (Phase 19B).
    BookUploadsProvider.tsx  Upload queue of whole books: one at a time, with retry and
                    cancel (Phase 19A).
    FileCenterFiltersProvider.tsx  File center filters and the open file, in memory only.
    tasks/          Task form dialog.
  pages/          One component per route.
  utils/          Small pure helpers (dates, formatting, labels, seeded random,
                  exact nanosecond time, fingerprints).
  tests/          All tests and test helpers (`fixtures.ts` builds test records).
scripts/          Node scripts run in CI (build validation, setup.sql and Edge
                  Function bundle generators) and their tests;
                  `test-database.sh` for local database tests.
supabase/         Database: migrations, generated setup.sql, preflight queries,
                  bootstrap example, tests.
  functions/      Edge Functions (Deno): `pupil-connection-test`,
                  `pupil-discover-recordings`, `pupil-sync-recordings`,
                  `pupil-data-diagnostics`, `pupil-recording-assets`,
                  `pupil-import-research-data`, `pupil-enrichment-import`,
                  `pupil-copy-scene-video`, `pupil-view-recording`; `_shared/`
                  modules, `_tests/` (Vitest, mocked upstreams), `_types/`
                  (type shim for tsc). Type-checked by `tsconfig.functions.json`.
  dashboard/      Generated single-file bundles for deployment from the
                  Supabase Dashboard. Never edit by hand.
  config.toml     `verify_jwt = true` for each function.
docs/             Project documentation (`data-model.md`, `database-schema.md`,
                  `supabase-setup.md`, `authentication.md`, `shared-data.md`,
                  `acceptance-phase8.md`, `acceptance-phase10b1.md`,
                  `acceptance-phase10c.md`, `acceptance-phase12.md`,
                  `acceptance-phase13b.md`, `acceptance-phase14.md`,
                  `acceptance-phase15.md`, `acceptance-phase16.md`,
                  `acceptance-phase17.md`, `acceptance-phase18a.md`,
                  `phase-18a-findings.md`, `phase-18a-deployment.md`,
                  `acceptance-phase18b.md`, `phase-18b-deployment.md`,
                  `research-file-storage.md`, `phase-18c-deployment.md`,
                  `acceptance-phase18c.md`,
                  `phase-18d-deployment.md`, `acceptance-phase18d.md`,
                  `phase-18e-deployment.md`, `acceptance-phase18e.md`,
                  `scene-video-storage.md`, `phase-18f-deployment.md`,
                  `acceptance-phase18f.md`,
                  `phase-19a-deployment.md`, `acceptance-phase19a.md`,
                  `phase-19b-deployment.md`, `acceptance-phase19b.md`,
                  `book-mapping.md`, `acceptance-phase20a.md`,
                  `phase-21a-coverage.md`, `phase-21a-deployment.md`,
                  `acceptance-phase21a.md`,
                  `phase-21b-data-integrity.md`, `phase-21b-deployment.md`,
                  `acceptance-phase21b.md`,
                  `phase-22a-enrichment-collection.md`, `phase-22a-deployment.md`,
                  `acceptance-phase22a.md`,
                  `phase-10b2-remote-playback.md`,
                  `phase-15-playback-report.md`,
                  `pupil-cloud-export-formats.md`,
                  `pupil-cloud-integration.md`,
                  `pupil-cloud-api.md`, `pupil-connection-test.md`,
                  `pupil-edge-functions-setup.md`, `pupil-recording-sync-setup.md`,
                  `research-analysis-specification.md`).
```

Dependency direction: `App/ResearchApp → pages → components → hooks → services →
repositories → models`. Lower layers never import from higher ones (`AuthGate`
receives the research interface as a render function for that reason). `utils`
may be used anywhere.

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
- **Documentation, not scheduling (Phase 17).** Registration and scheduling
  happen in another system. The interface shows and edits withdrawal only
  ("פרש/ה מהמחקר"); `statusForWithdrawal` maps it to `Participant.status`
  (withdrawn → `withdrawn`; otherwise `active` for a new or un-withdrawn child,
  else the stored value unchanged). New records get `registeredOn: null`; no
  screen shows a registration date or status. Never add scheduling, planned
  dates or appointment reminders.
- **One experiment per child (Phase 17).** Every experiment takes place in one
  session. The interface creates a session only for a child with none
  (`status: 'completed'`, `sequence` 1); a second session is never created.
  `Session.status` is kept for older records and shown only when it is not
  `completed`. A child with several sessions is reported
  (`several_experiments`) and never merged or changed.
- **The experiment date is the recording date (Phase 17).**
  `deriveExperimentDate` / `buildExperimentDates` (`services/experimentDate.ts`)
  give the local date in `Asia/Jerusalem` of the session's earliest recording
  with a known `recordedAt`; without one, a stored date is shown as such, and
  otherwise "טרם קושרה הקלטה". The date is never entered by hand and never
  changed automatically: only an explicit save of the experiment form, which
  announces it, stores the recording date in place of a different stored
  `experimentDate`; a difference
  (`experiment_date_differs`) and recordings on several dates
  (`recordings_on_several_dates`) are findings. Every table, export and chart
  uses the derived date, never `Session.experimentDate` directly.
- **Book order is shown as a sequence (Phase 17).** `BookOrderChoice` and
  `bookOrderSteps` describe an order as fictional script (open at the middle)
  → book · language → the other book · the other language; the letter A–D is a
  small secondary tag only, never the sole description.
- **An appointment is not participation.** `Session.status` (scheduled /
  completed / cancelled, older records) and `Session.participation` (unknown /
  none / partial / full) are separate. A completed session may have no
  participation.
- **Three conditions per session.** Every session has one
  `ExperimentalCondition` per type (`fictional_script`, `hebrew`, `english`),
  including conditions that were not presented. A condition may have several
  recordings, or none.
- **Story identity and printed language are separate variables.** Story display
  names live only in the story catalogue (`services/studyProtocol.ts`).
- **Recordings carry four independent statuses:** `availability`,
  `qualityReview`, `mapping`, `aoiAnnotation`. Do not derive one from another.
- **Participant matching and condition classification are separate.** A
  recording with a verified participant and session and `conditionId = null` is
  "ממתינה לסיווג ספר" – a valid record, never invalid or unusable. The condition
  is chosen manually from the session's own conditions; never assign it from
  duration, order or anything else. A condition may have several recordings.
- **Classification review (10B.1)** is stored on the recording:
  `classificationStatus` (`pending`, `verified`, `test_clip`,
  `cannot_determine`), `observedStoryId` and `observedPrintedLanguage` – what
  the reviewer saw in the video, kept as observed (`services/recordingClassification.ts`).
  Only a `verified` clip has an observed book, and only a `verified` clip may
  carry a condition that was not set before; the database enforces this
  (`recordings_classification_consistent`). A condition is linked automatically
  only when exactly one condition of the session documents the same book and
  printed language; otherwise the reviewer chooses it. A difference from the
  documented condition is shown as a deviation (`findClassificationDeviations`)
  and never corrected. Returning a verified clip to `pending` removes its
  condition; a 10A classification that was never reviewed stays `pending` with
  its condition ("טרם אומת בצפייה"). The queue orders the clips of a session by
  the `recordedAt` instant, unknown times last in dataset order – never by
  identifier, duration or count. An interruption is a quality flag only.
- **`recordedAt` is kept as reported** (RFC 3339 with offset). Local dates and
  times are derived in `Asia/Jerusalem` through `utils/researchTime.ts` only.
- **Page-turn coding stores the raw observation only** (`services/pageTurnCoding.ts`).
  A coding belongs to the fictional-script condition, optionally names a
  recording of the same session, and keeps its `codingVersion` for good.
  `not_reviewed` is never stored (it is the absence of an active coding), and
  `hebrew_consistent` is never stored: `deriveHebrewConsistent` computes it from
  the direction and the convention of the coding version. Several active
  codings of one condition are never chosen, merged or voted between
  automatically. Codings are archived, never deleted.
- **Observations (coding version 2, Phase 10C)** keep the *physical* direction
  from the child's viewpoint (`left_to_right`, `right_to_left`, `no_turn`,
  `unclear`; never `assisted`), `assistance` (`independent`, `assisted`,
  `unknown`), `startCaptured` (yes / no / unknown) and `reviewedAt` (set by the
  database). The labels name the side the sheet moved from and to. The
  reviewer is the signed-in member (`useReviewerCode`; demo `RA-01`); the
  database accepts only the caller's own membership and only the reviewer
  corrects an observation. `firstTurnTimeMs` is local player time, never an
  eye-tracker timestamp, never described as frame-accurate. Version 1 codings
  stay as they are.
- **H3 adjudication (Phase 10C)** (`services/h3Assessment.ts`). The child is
  the unit: several clips, sessions or reviewers yield one outcome. Observations
  are ordered by session number, the clip's `recordedAt` instant and video
  time – never by identifier. An assisted first action, a start not captured,
  uncertain chronology, a later clip, a non-standard presentation, several
  sessions and differing observations are **flags**: never take a later action
  automatically. A child is eligible only through an active `H3Decision` that
  approves one observation whose first turn is `left_to_right` (1) or
  `right_to_left` (0), with a reason code when any flag applies; nothing is
  preselected. Everything else is excluded with a reason code and is missing,
  never 0. Eligibility never depends on mapping, AOI annotation, quality
  review, the shared-reading conditions or CDI-III. At most one active decision
  per child; a decision changes no observation; a newer observation makes it
  `decision_outdated`. Withdrawn children are excluded (provisional, open
  question 30). No count, share or test of directions on screen.
- **Stimulus library and spread timeline (Phase 12)** (`services/stimulusLibrary.ts`,
  `services/spreadTimeline.ts`). Story, printed language, edition
  (`StimulusEdition.editionCode`) and the position in the sequence the child
  meets the images (`ReferenceImage.sequence`) are separate variables. Cover
  and title page are image kinds of their own and never counted among the
  spreads; spreads are numbered by their place among the spreads; a printed
  page label is display only and orders nothing; no layout is assumed to be
  shared between languages. A `ReferenceImage` holds metadata and the SHA-256
  of the PNG only – never the image, file name or path – and never changes: a
  changed image is the next revision of its position, saved only after an
  explicit confirmation. Reselection matches by content hash only
  (`planReselection`); a different structure is rejected. A `SpreadSegment`
  keeps its recording and the revision it was marked on; nothing is ever
  transferred to a new revision unless the reviewer re-marks it explicitly
  (`superseded_revision` otherwise). Times are `scene_video_ms` (player time,
  not an eye-tracker timestamp); a second visit is a second segment, a gap is
  no segment, visits are counted across the clips of the condition by
  `recordedAt` and video time, never by identifier. Overlap, a time past the
  recording, an edition of another book, mixed editions, a skipped spread and
  uncertain order are flags; invalid times block saving. **Never join segments
  to gaze or fixation data without a verified timebase mapping, and never mark
  spreads automatically.** The second mapping engine of Phase 20A is display only (below).
- **Gaze import (Phase 13)** (`services/gazeImport.ts`, in memory only). No
  upstream column name is assumed: every field, time unit and AOI label value
  is mapped explicitly; the automatic suggestion matches only a header
  identical to the application's own field name. The fixation file's duration
  column is the one source of fixation time; the AOI metrics file is only
  compared (rounded to 0.001 ms) and **never added**. A fixation is identified
  by recording, enrichment, section and ID (IDs are not global). A file whose
  SHA-256 was already selected is a duplicate and is not added; the same
  section in two files (`repeated_run`) and two sections of one recording that
  map the same gaze on the book (`overlapping_sections`) are quarantined until
  one is rejected; a fixation in more than one row of a section is
  quarantined. Gaze has seven categories (Phase 13B): `print`,
  `illustration`, `other_print`, `other_page`, `off_book`, `mapping_missing`,
  `unknown`; only print and illustration enter a ratio. A section counts only
  after an explicit approval with a matching reference image revision and an
  AOI version; nothing is excluded by a quality cutoff. Raw rows stay
  unchanged with their quarantine reason. The reference image of a section is
  chosen by the reviewer, never derived from spread segment times.
- **Print attention and eligibility (Phase 13)** (`services/printAttention.ts`,
  `services/analysisExports.ts`). Per child, **one** session and printed
  language: sum the print and illustration ms of the counted sections, then
  `PA = print / (print + illustration)`; never a per-section ratio, never an
  average across sessions (several sessions with data → the researcher
  chooses; until then missing and `session_selection_required`). Zero
  denominator → missing; print 0 with illustration → 0. `PA_mean` and HE minus
  EN only with both ratios. H1: both ratios. H2: also the session's age as
  entered and exactly one completed CDI-III with a `vocabularyScore`, **and**
  the explicit confirmation on the page that this field is the raw expressive
  score (`cdiScoringVerified`, in memory, off by default). Never infer a score
  from completion, never residualise. H3: `assessH3` unchanged. Eligibility is
  independent per hypothesis; withdrawn children are excluded from all three
  (provisional).
- **Native Pupil Cloud import (Phase 13B)** (`services/pupilExport.ts`,
  `services/gazeRecords.ts`, `utils/exactTime.ts`, in memory only). A file is
  recognised only on every documented column of one structure (BOM, Unicode
  white space and letter case folded); a partial match is reported with its
  missing columns and not read; `recording name`, `gaze.csv` and media are
  never read. Timestamps are `bigint` read from the text, never `Number`;
  durations become integer nanoseconds exactly. The fixation file is the one
  source of durations; `aoi_fixations.csv` is joined on recording, section
  and fixation ID within the same folder, never globally; an identical
  repeated AOI row is one membership. The mapping column decides first:
  `false` with coordinates is `off_book`, `false` without coordinates is
  `mapping_missing` (inferred); **an unlabelled fixation is never an
  illustration and absence from an export is never off-book gaze**. Every AOI
  label is assigned explicitly (`PupilLabelAssignment`, including
  `not_used`); labels of different categories, an unassigned label,
  inconsistent durations, a duplicated fixation row and an AOI row off the
  reference image are quarantined; `repeated_run`, `overlapping_sections`,
  `unverified_join` and `inconsistent_identifiers` quarantine the section.
  `aoi_metrics.csv` (no section column) is compared per recording and label
  only, marked as such, and never added. A folder counts only after a
  reviewer confirms its reference image revision
  (`reference_association_missing` until then); a hash match is a suggestion,
  a differing hash a flag. The demo export (`services/demoPupilExport.ts`)
  follows the documented headers and is offered in the demo only.
- **Review integrity (Phase 13B).** Every section carries a fingerprint of its
  interpretation (`utils/fingerprint.ts`): recording, session, condition,
  language and child; reference revision and hash; AOI version; units,
  column mapping and value assignments (generic) or folder, file hashes and
  label assignments (native); and each fixation's category, quarantine,
  duration and times. An approval stores the fingerprint it was given on
  (`approvedFingerprint`); a difference makes it `approvalOutdated`, which
  never counts until an explicit re-approval. Never count an approval without
  comparing fingerprints, and never refresh a stored fingerprint
  automatically.
- **Persistent analysis runs (Phase 14)** (`services/analysisRuns.ts`,
  `services/sectionDigests.ts`, `models/analysisRun.ts`). A run stores
  decisions, hashes, codes, counts and approved totals only – **never a gaze
  file, video, file name, path, header or label text, fixation row, timestamp,
  URL or free text**; headers and label values are kept as SHA-256 and
  matched to the files of the visit by hash. Every section decision keeps
  three fingerprints: context and configuration (recomputable from the study
  and the run) and data (needs the files). A saved approval counts only as
  `verified` (files selected and everything equal) or `stored` (files not
  selected; context and configuration equal; the saved totals count); any
  difference is `outdated` and never counts until it is approved and saved
  again. With a run open only saved decisions count. Decisions are withdrawn
  or rejected (fixed reason codes), never deleted; one approval per logical
  section and run; the decider is the signed-in member and the time comes from
  the database. Every save goes through `planRunSave` with the versions it
  started from; a differing version is a `conflict` and overwrites nothing.
  Never count a saved approval without recomputing its context and
  configuration, never store the files in a run (Storage is separate, Phase 18C), and never refresh a stored
  fingerprint automatically.
- **Visual AOI definitions (Phase 16)** (`models/aoi.ts`,
  `services/aoiGeometry.ts`, `aoiSets.ts`, `aoiEditor.ts`, `aoiView.ts`,
  `aoiTransfer.ts`). Drawable categories are `print` (narrative text),
  `illustration`, `other_print` (text inside an illustration), `other_page`
  and `ignore`; **`off_book` and `mapping_missing` are derived gaze states and
  are never drawn**, and nothing is filled automatically: a point in no region
  is `none`, never an illustration. Geometry is in the image's pixel frame
  (origin top-left, y downwards); vertices are whole pixels on pixel edges,
  stored with a normalised copy (half-up, 9 decimals), so nothing depends on
  the screen, zoom or device pixel ratio. **Boundary rule:** a point belongs
  to a region if the point infinitesimally to its right (then below) is
  inside (even–odd, exact `bigint` rationals); a rectangle is `[x0, x1) ×
  [y0, y1)`, the image `[0, W) × [0, H)`. Same-category overlap is a union; a
  different-category overlap needs an explicit, acyclic resolution before
  review. A version stores the image's SHA-256, width and height and its
  canonical geometry hash; any mismatch makes it read-only and unusable
  (`aoiSetIntegrity`). Versions go `draft` → `reviewed` → `approved` →
  `superseded`; a geometry change returns a version to `draft`; approving
  supersedes the previous approved version of the image in the same save;
  **an approved or superseded version never changes** (a change is a new
  version, `basedOnSetId`). At most one approved and one open version per
  image; archiving (draft or reviewed only) is for administrators; the
  editor, reviewer and approver are the signed-in member and the times come
  from the database. The same member may draw and approve (open question 37).
  The reference image itself is never stored, as in Phase 12.
- **Local AOI classification (Phase 16)** (`services/localAoiComparison.ts`,
  in memory only). Mapped fixations of a native Reference Image Mapper
  section (`FixationRecord.referencePoint`, exact decimal text) are classified
  against the approved, intact AOI version of the confirmed library revision,
  only when the export reference image has the same pixel dimensions (read
  from its PNG or JPEG header; basis `content` on an identical hash,
  otherwise `confirmed_dimensions`, marked). Pupil-provided (`pupil_aoi`) and
  locally derived (`local_aoi`: version identifier, number and geometry hash)
  assignments are kept apart. **The comparison card never changes a Pupil
  category, a counted section, an approval, a saved run or an analysis file**
  (the local category counts only in a `local_aoi` run, below), and nothing is
  uploaded to or changed in Pupil Cloud.
  The coordinate origin of the export is an unverified assumption.
  Without Pupil AOI rows (Phase 18A, `hasPupilAssignment: false`) no agreement
  is computed and the card warns that the section is not counted;
  `independent` includes label-only quarantines and is display only.
- **Local measurement source (Phase 18B)** (`services/localMeasurement.ts`,
  `coordinateVerification.ts`, `fixationInspection.ts`). The source of a run is
  chosen explicitly, never changes and is never substituted: a local run
  without an approved, intact AOI version or a verification counts nothing.
  Never mix the two sources in a run. Categories: `print`, `illustration`,
  `other_print`, `other_page`, `ignore`, `outside_all_aois`, `off_book`,
  `mapping_missing`, `unknown`; only print and illustration enter a ratio,
  outside every region is never an illustration, and missing mapping is never
  off-book. Pupil label problems do not quarantine a fixation in a local run;
  fundamental problems (duplicate row, invalid duration or identifiers) do. A
  verification (synthetic files included) needs five statements and matches in
  two opposite quadrants, starts with nothing selected, is blocked by any
  mismatch, and is bound to the folder, both image hashes, the dimensions and
  the convention `top_left_y_down_px`; it is withdrawn, never edited. **Never
  flip, rotate, resize or otherwise transform a coordinate or an image.** The
  fingerprints of a local section cover the AOI version, the hashes, the
  verification and `LOCAL_CLASSIFICATION_ALGORITHM`; raise the algorithm
  version when the rule changes. `pupil_aoi` fingerprints must stay as they are.
- **Stored research files (Phase 18C)** (`models/researchFile.ts`,
  `services/researchFiles.ts`, `researchFileStore.ts`, `pupilStorage.ts`,
  `fileCenter.ts`, `recordingAvailability.ts`). Supabase holds **copies**; Pupil
  Cloud stays the source and is never touched. A file is identified by kind and
  SHA-256 within the study; the bytes are kept unchanged at
  `<study id>/<file id>`, and no original file, folder, recording or enrichment
  name is saved. Order of a save: hash, reserve the row, upload without
  `upsert`, confirm on the server. **Never overwrite an object, never use a
  downloaded file whose hash differs (`downloadVerified`), and never count a
  reserved row as stored.** A replacement is a new version of the same kind; the
  previous one stays. A file with any recording the study does not hold is
  refused whole. A replaced export's approvals are `outdated`
  (`replacedGroupShas`); stored decisions are not changed. The registry is not
  part of `StudyDataset` or the backup, and a failure to read it never blocks
  the study. Availability has ten separate items and six statuses; what a role may
  not see is `unknown` and "–", never missing or 0.
- **Persistent book library (Phase 19A)** (`models/bookPackage.ts`, `services/bookPackageReader.ts`,
  `archivePurity.ts`, `bookPackageStore.ts`, `bookArchive.ts`, `bookLibrary.ts`,
  `components/BookUploadsProvider.tsx`). Selecting a file uploads nothing. Separate packages are never merged
  unless the user declares them parts of one book. A book is matched to an edition by image hashes: identical
  images attach files and change no record; changed images need an explicit choice and create the next
  revision, and **no AOI version, segment or decision moves to it**. An original ZIP is stored only when
  `inspectBookPackage` finds nothing in it but the index, the listed images and a valid preview. Parts and the
  whole archive are hashed on every download. A partial book is never shown as saved. PNG bytes are never changed, and
  Hebrew images are never mirrored. Images in memory are bounded (`MAX_IMAGE_MEMORY_BYTES`); one on screen
  is held (`hold`) and one without a stored copy is never dropped.
- **Data acquisition (Phase 18D)** (`models/acquisition.ts`, `services/dataAcquisition.ts`,
  `recordingAcquisition.ts`, `enrichmentImport.ts`). Source and storage are two
  states of every asset; an unverified, refused or unread capability is never
  "missing". Nothing is pulled without a preview and an explicit action, `gaze.csv`
  is never preselected, and what is stored is not downloaded again. An archive or
  export with any recording that does not belong is refused whole, and an archive
  is never stored. Raw fixations are scene-camera pixels and are never offered for
  measurement. An import approves nothing: association, coordinate verification and
  approval stay explicit. The queue stops on a failure that would repeat (rate
  limit, session, quota, network). A pull is recorded in `research_acquisitions`
  without any name. Files with mixed line breaks are normalised for reading
  (`parseCsv`), so no row can hide in the one before it.
- **Fixation observations (Phase 18E)** (`services/fixationDataset.ts`,
  `fixationReconciliation.ts`, `observationView.ts`, `heatmap.ts`, `recordingQuality.ts`). The
  explorer reads the gaze analysis and never classifies, approves, excludes or measures on its
  own. An observation (export, recording, section, fixation ID) is not a physical fixation; a
  repeated one is counted at most once, and raw fixations are never merged with mapped ones. A
  difference from the approved totals is a blocking finding and changes nothing. **Never draw a
  fixation on a book image without a verified coordinate system**, never join a scanpath across
  sections, hidden or unmapped fixations or gaps above `SCANPATH_MAX_GAP_MS`, and never present
  a heatmap as evidence. Mapping coverage is empty without a valid denominator; missing mapping
  is never looking away. Fixation rows are never stored in PostgreSQL or the browser.
- **Private scene videos (Phase 18F)** (`models/sceneVideo.ts`, `repositories/SceneVideoGateway.ts`,
  `sceneVideoCopy.ts`, `components/SceneVideosProvider.tsx`, `services/sceneGaze.ts`). One recording per
  explicit, confirmed action; only the server's explicit result is a success, and the registry decides
  after a cut answer. Administrators and researchers only; the application deletes nothing. The gaze
  layer is display only: scene-camera pixels over the video itself, refused for another recording,
  frame size or length, never filled across a gap, never saved and never a measurement. **The first
  frame as time zero is an unverified assumption.** Never use this layer to join gaze to the spread
  timeline or to a book image.
- **Watching without a copy (Phase 19B)** (`repositories/recordingView.ts`, `components/recordings/CloudVideoControl.tsx`,
  `services/spreadReplay.ts`). One recording per explicit, confirmed action; nothing is stored, and nothing is shown
  before the whole archive was read and `info.json` carries the recording's identifier. The "וידאו וספר" tab is display
  only: it draws only positions mapped by Pupil Cloud with verified coordinates, never converts scene-camera
  positions, never fills a gap, marks no spread, and joins the clocks only through `world_timestamps.csv`.
- **Experimental mapping (Phase 20A)** (`services/bookMapping.ts`, `mappingCheck.ts`, `workers/bookMapping.worker.ts`,
  `components/eyeTracking/BookMappingTab.tsx`). The project owner authorised a second mapping engine on 27 December 2026
  **for display and comparison only**. It never enters a category, total, approval, run, spread segment or export, is
  never saved, and is always marked as experimental; using it for measurement needs a new explicit decision. An
  image is recognised only from `MIN_PLACES` separate agreeing places, found without guided matching; an unrecognised
  frame is never looking away, and a point without nearby matches gets no position. The time of the mapped frame is always
  shown. Raise `BOOK_MAPPING_ALGORITHM` when the rule changes. Own TypeScript only: no WebAssembly and no external service.
- **Research data coverage (Phase 21A)** (`models/coverage.ts`, `spreadDecision.ts`, `services/coverage*.ts`,
  `enrichmentInventory.ts`, `enrichmentNames.ts`, `spreadDecisions.ts`). Derived only: it never approves, classifies,
  measures or excludes, and eligibility comes from `assessAnalysis` and `assessH3` alone. **A missing enrichment is never
  evidence that a spread was not shown, and missing fixations are never zero.** Presentation comes from a decision, the
  timeline, a counted section or the documented condition; otherwise it is unknown. Never multiply recordings by spreads,
  average percentages, join runs or sessions, or let a newer enrichment replace an approved one. A decision is
  append-only and changes no total. Status precedence is documented and tested; change both together. A name or
  dimensions only suggest an association, and a name read from Pupil Cloud is never saved. Tasks are created one at a time, by an
  explicit save. Phase 20A results are never used here.
- **Research data integrity (Phase 21B)** (`models/dataIntegrity.ts`, `services/editionStructure.ts`, `visitCoverage.ts`,
  `dataIntegrity.ts`, `integrityDecisions.ts`, `integrityExports.ts`). A research number comes from the edition's structure
  only: never derive it from a position, a name or a file, never fill it without review, and never renumber images. A visit is
  complete or partial only by an explicit decision whose evidence is unchanged; **never assign a measurement to a visit from
  times, and never split, move or drop a fixation at a visit boundary** (the protocol defines no rule). Findings change
  nothing: a measurement leaves the calculation only through the existing approval mechanism. An open blocking finding stops
  the files it concerns and never H3. A decision is append-only and lapses when its evidence changes. Add no threshold or
  exclusion rule, and never show an unchecked figure as 0. The server does not enforce the block.
- **Enrichment collection (Phase 22A)** (`models/enrichmentCollection.ts`, `services/enrichmentCollector.ts`,
  `exportStore.ts`, `enrichmentReferences.ts`, `enrichmentWorkspace.ts`). The database keeps the state and the browser does the
  work: bounded steps, a ten-minute lease, two downloads at a time, and never a claim of background processing. An
  enrichment belongs to many children: associate only through the recording identifiers inside the export, and refuse it
  whole for one unknown recording. Changed content never replaces an export that approved sections rely on without an
  explicit decision, and a decision applies only to the content it was made on. A reference approval is bound to the SHA-256
  of the export image; a name or dimensions never approve. It approves no section and verifies no coordinates. An unknown
  processing state is neither ready nor failed, and a field the API did not return is unavailable, never empty. Raise
  `PUPIL_EXPORT_PARSER_VERSION` when the reading rule changes.
- **Quality flags are findings, not decisions.** A flag never changes the
  quality review status and never excludes a recording from the research.
- **A missing expected recording is not a recording.** A presented condition of
  a completed session without an available recording is reported by
  `buildRecordingRows` (`services/recordingTable.ts`) as a separate row kind,
  listed only on request and never counted among the recordings.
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
  (`src/repositories/StudyRepository.ts`): `storage` (`local` | `shared`),
  `getSnapshot()` (dataset, record versions, researcher codes, read time),
  the `list*` readers, `refresh()`, `save(operations)` and `subscribe()`. Every
  method is asynchronous.
- `replaceDataset`, `applyChanges` and `clear` exist only on
  `LocalStudyRepository` (the in-memory demo), guarded by `isLocalRepository()`.
  The database repository never replaces or empties a study; there is no
  delete operation anywhere.
- The implementation is chosen in exactly one place: `src/main.tsx`, which
  passes an `AppMode` to `App`. In database mode `AuthProvider` creates one
  repository per authorized session through `DatabaseServices`; the demo
  repository is created only when the user opens demo mode explicitly.
  `StudyDataProvider` exposes the active repository through `useStudyData()`.
- Components never construct a repository and never import
  `InMemoryStudyRepository` or a Supabase implementation directly.
- Session-scoped repositories implement `dispose()`. It is called whenever the
  session ends, so a late response can never reach the interface.
- Derived figures (dashboard metrics, table rows) are computed by pure functions
  in `services/` and unit-tested there, not inside components.
- `getRecordHistory(entity, id)`: the in-memory repository returns the changes of
  the current visit; the Supabase repository reads `audit_log` for
  administrators only (column names, researcher codes, at most 50 entries) and
  returns `restricted` without a request for every other role.
- **Pupil Cloud gateway.** Components reach Pupil Cloud only through
  `usePupilCloud()` (`PupilCloudGateway`). The gateway is chosen in `App.tsx`
  only: `MockPupilCloudGateway` (synthetic listing from
  `buildDemoCloudListing`) for the demo,
  `DatabaseServices.createPupilCloudGateway(studyId)`
  (`EdgeFunctionPupilCloudGateway`) for the database. The browser never calls
  Pupil Cloud and never holds a Pupil Labs token; the live gateway calls
  Supabase Edge Functions only and parses every answer strictly
  (`parseConnectionTestBody`, `parseDiscoveryBody`, `parseSyncBody`,
  `parseDiagnosticsBody`). It sends
  `{ studyId }` to the connection test, `{ studyId, offset }` to discovery, and
  to synchronisation only which recordings go to which participant and session –
  never a time, duration, code or other value from Pupil Cloud. Never show
  `connected` unless the server returned it with every check passed; the demo
  reports `simulated`. The connection test is offered to administrators only
  (`canTestIntegrations`); discovery and synchronisation to researchers and
  administrators (`canEdit`).
- **Matching never guesses.** `buildOnboardingPlan` matches a wearer code to a
  child only on an identical code (no trimming, case folding or zero padding).
  A code similar to a registered one (case, leading zeros, twin suffix) or
  carried by several wearers is marked for manual review and never chosen
  automatically. A new participant or session is created only after explicit
  approval, with nothing invented (sex unknown, no age, no questionnaire).
  Since Phase 17 a new experiment is proposed only for a child with no
  session, on that child's earliest recording date (a later date is blocked,
  `other_date`); a child with exactly one session gets every recording joined
  to it, and a different stored date is flagged, not safe, and sent with
  `manual: true`; a date with several sessions (older records) requires a
  manual choice. `selectAllSafe` selects
  only safe, unsynchronised recordings; every item can be deselected; the last
  step lists exactly what will be created and requires a confirmation.
- **Synchronisation is server-side and idempotent.** `pupil-sync-recordings`
  re-reads each recording from the verified project, refuses the whole request
  on any mismatch, skips references that already exist (`already_synced`), and
  saves through `save_study_changes` with the caller's JWT, at most 25
  recordings per request, each all or nothing (`buildSyncBatches`,
  `runServerSync`). It never changes an existing reference, classification,
  flag, mapping or AOI status. It refuses a study whose `data_origin` is not
  `study` before any Pupil request; the wizard blocks the import as well.
- **Counters are never zero by default.** On the integrations page a value that
  is not known (before discovery, while it runs, after a failure) is "–"; the
  page distinguishes "טרם בוצע סנכרון", "אין הקלטות בפרויקט המחקר" and "שליפת
  הנתונים נכשלה", and a partial discovery says how many recordings were read.
- The dashboard's workflow stages, coverage map and "דורש טיפול" list are derived
  in `services/childWorkflow.ts` from the participant table rows. The unit is the
  child, and the recording, quality and mapping stages follow the same session
  as the research status (`findLatestAttendedSession`). Each attention item
  counts children with the very filter preset its link applies, so the list and
  the table always agree.

### Editing

- A user action is saved as one batch of `DatasetChanges` (`models/changes.ts`)
  through `useStudyData().applyChanges(changes, description)`, which returns a
  `SaveOutcome` (`{ ok: true, createdIds }` or `{ ok: false, reason }`). The
  provider turns the batch into create/update/archive operations
  (`planWriteOperations`, `services/writePlan.ts`) for `StudyRepository.save`.
  Components never mutate records.
- **Optimistic concurrency.** Every record has a version. A record listed in
  `DatasetChanges.expectedVersions` is an update of that version; any other
  record is a create. A form must pass the versions it started from
  (`withExpectedVersions(changes, baseVersions)`) for every existing record its
  batch touches, or the save fails. A differing stored version is a `conflict`:
  nothing is overwritten, the form keeps its content and offers to load the
  latest version (`SaveFeedback`).
- `useDraft(source, versions)` keeps `baseVersions` from when editing started.
  A clean draft follows a changed source; a dirty draft keeps its content and
  sets `isOutdated`, which disables saving. Call `markSaved()` after a
  confirmed save. `useSaveAction` runs a save, keeps the failure reason and
  offers `reloadLatest(reset)`; forms report their dirty state with
  `useReportUnsaved` so sign-out, study switch and closing the tab warn first.
- A save is shown as successful only after the repository confirmed it. One save
  runs at a time (`busy` otherwise), so double submissions send nothing. At most
  `MAX_OPERATIONS_PER_SAVE` (2,000) operations per save.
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
  change, in the demo workspace only. `localChangeCount` drives the
  temporary-changes notice in the shell (demo only).
- What the interface offers follows `useCapabilities()`
  (`services/capabilities.ts`): demo – everything; database viewer or archived
  study – read only; researcher – edit and import; admin – also archive.
  Export, backup, restore, undo and demo data management are demo only.
  The one exception is the controlled analysis export (Phase 14):
  `canExportAnalysis` is a separate capability – true in the demo, and in the
  database only for an administrator of a study whose
  `analysis_exports_enabled` switch is on (off by default, changed by hand in
  the SQL Editor only, refused through the API). Never derive it from
  `canExport`, never enable `canExport` in the database, and never add code
  that turns the switch on. `useCanEdit()` is `useCapabilities().canEdit`.
- Table filters and sorting live in `ParticipantFiltersProvider` (memory only).
  The selected participant is component state. Neither appears in the URL.
- Recordings are edited as references and statuses. Do not add any upload of
  video files from the browser (the only stored video is the server-side copy of
  Phase 18F). The recording drawer edits the quality review status and
  quality flags (`buildQualityReviewChanges`); mapping and AOI annotation are
  edited in the participant card. The drawer and the queue classify a
  recording with `RecordingClassificationForm` (`buildClassificationChanges`:
  review status, observed book and language, condition and, in the queue,
  quality flags, in one versioned update). "שמירה ומעבר לבאה" moves on only
  after the repository confirmed the save; skipping saves nothing. Never show
  eye-tracking measures outside the analysis page (see Phase 13 below).
- **Watching in Pupil Cloud.** `PupilCloudWatchLink` (recording drawer, classification queue; database
  workspace, linked recordings only) opens the Pupil Cloud web application in a new tab and shows the
  participant code, start time (Israel) and duration to find the recording by. No address of a single
  recording is documented, so the link is fixed: never add an identifier, code or path to it, and never
  turn it into a request or an embedded player.
- **H3 observation in the queue (10C).** After a clip is classified to the
  fictional-script condition the queue stays on it and shows
  `PageTurnObservationPanel`: the observations of the whole condition (every
  clip, in chronological order) and a form for this clip. "קליטת זמן הנגן"
  takes the paused player time only after the reviewer confirmed the video;
  the value stays editable. The H3 decision is saved from the "הכרעת H3" tab
  (`H3DecisionDialog`, `buildH3DecisionChanges`) with the versions it started
  from; the decider is the signed-in member and archiving is for
  administrators.
- **Local video only (10B.1).** `LocalVideoPlayer` plays a file the reviewer
  selects on the device through `URL.createObjectURL`, held in component state
  and revoked when the clip changes, the file is removed, the tab is left, the
  user signs out or the component unmounts. Nothing about the file (content,
  frames, name, path or URL) is saved, sent or logged; the file name is shown
  on screen only. The reviewer confirms that the file belongs to the recording
  before saving, and a duration difference above
  `VIDEO_DURATION_TOLERANCE_SECONDS` is a warning, not a block. Player time is
  not an eye-tracker timestamp and is not frame-accurate. No streaming or
  download from Pupil Cloud. A private copy (Phase 18F) plays in the same player from a
  temporary address, `verified` by the recording identifier unless its duration differs.
- **Scene video from an export folder (Phase 15).** Revised deliberately: the
  manual confirmation is not asked when the association is *verified by
  content* – the video comes from the folder whose `info.json` `recording_id`
  equals the recording's `pupilCloudId` (one folder, one recording, not
  archived), and neither the `info.json` duration nor the video's own duration
  differs from the recorded one by more than `VIDEO_DURATION_TOLERANCE_SECONDS`.
  Anything else needs the 10B.1 confirmation. Only `info.json` is read (two
  fields kept: `recording_id`, `duration`); folder names, which carry the Pupil
  Cloud recording name, are never shown, compared or stored; a folder with two
  `info.json` files is never used; videos are read only when played. Never
  associate a video by file name, folder name, order or duration alone. The
  player's time reaches the H3 panel and the spread timeline only from a
  confirmed or verified video of the clip shown. The folder lives in
  `SceneVideoBatchProvider` and is forgotten on removal, sign-out, session
  expiry, study switch and reload.
- **Storing files is explicit (Phase 18C, revises the three rules below).**
  "In memory only" describes a visit without storage. With the category's
  switch on and `canStore` (researcher or administrator of an open study), the user
  may choose which files to keep; nothing is uploaded by choosing or opening a
  file. Stored book images load by themselves when an edition, the AOI editor or
  the spread timeline opens; stored exports are opened on request and go through
  the same readers as a file from the device. Files are uploaded only through
  `useResearchFiles()`. Archiving is for administrators and deletes nothing;
  the application has no delete. Revised for Phase 19A at the project owner's request: a stored book may be
  downloaded to the device as a ZIP by administrators and researchers; no other stored file may.
  Videos, `info.json`, ZIP archives and unselected files are never stored, except the original ZIP of a
  **validated book package** (authorised by the project owner on 26 December 2026). This does not extend to any
  other archive or research material.
- **Reference images in memory only (Phase 12).** The image-set picker reads
  a folder or a ZIP file in the browser (`readImageSet`, `stimulusImport.ts`):
  `index.csv` is validated, `Preview.jpg` and unlisted files are never read,
  archive expansion is capped, unsafe paths, duplicate orders and invalid
  images reject the whole set. The images are kept by
  `ReferenceImageStoreProvider` (keyed by hash, shown as `data:` URLs) and are
  gone on reload unless a copy was stored explicitly (Phase 18C). Never cache
  or persist them in the browser, and never commit book scans.
- **Gaze files in memory only (Phase 13).** `GazeImportProvider` holds the
  files, the mapping and the section reviews; nothing about them is saved to
  the study, the backup or browser storage, and nothing is sent. The file name
  is shown on screen only. Approving and rejecting sections follow `canEdit`;
  the synthetic demo files (`services/demoGaze.ts`, the application's own
  field names, not the Pupil Cloud format) are offered in the demo only.
  Native export folders (Phase 13B) and their reference confirmations are
  held the same way. Revised for Phase 18B: the bytes of a valid reference
  image are kept in memory while its folder is selected, for the inspection
  and verification views only (`data:` URL), and are never saved or sent. Confirming a reference follows `canEdit`; the synthetic native
  export is offered in the demo only. Since Phase 14 the *decisions* can be
  saved in an analysis run (explicitly, `canEdit`); the files themselves stay
  in memory only.
- **AOI editor (Phase 16).** The editor opens only on a reference image chosen
  in the visit and matching the version's hash and dimensions; drawing,
  reviewing and approving follow `canEdit`, archiving follows `canArchive`;
  the viewer sees the versions read only. Points drawn on screen are
  converted to image pixels (`snapToImagePixel`) before anything is stored.
  Every save goes through `useStudyData().applyChanges` with the versions it
  started from; a conflict keeps the draft. A JSON file is downloaded only
  with `canExport` (demo) and imported only with `canEdit`, as a new unsaved
  version of the same image hash and dimensions.
- The file inputs are on the import/export page (CSV and JSON backup), the
  file center (raw recording exports), the single-image picker of an edition, the
  video and export-folder pickers of the classification queue, the image-set
  picker of the stimulus library, the AOI JSON picker of the AOI editor and
  the gaze-file and native-export pickers (files, ZIP, folder) of the
  analysis page; all of them read the files in the browser.
- No calculated questionnaire scores, percentiles or norms. **Revised for
  Phase 13 at the project owner's request:** the analysis page (`#/analysis`)
  shows fixation sums per gaze category and section, the print-attention
  ratios and eligibility per hypothesis, computed in memory from local files
  and approved sections. **Revised for Phase 18E:** the explorer
  (`#/eye-tracking`) shows single fixations, sums per region and quality
  counts; no other page shows eye-tracking measures or attention metrics, and no page shows aggregate statistics or a test.

### Import, export and backup

Rules and assumptions are in `docs/data-model.md` ("Import, export and
backup"). The points below are binding.

- **Files stay local.** (Import, export and backup files; stored research files
  are described under "Editing".) Files are read with `utils/files.ts` and written with
  `utils/download.ts` (an in-memory `Blob`). No file is uploaded or stored in
  the browser. In the database workspace, only the validated, allowlisted
  records and completions of the preview are saved to the study, after a second
  explicit confirmation, in one all-or-nothing call; export and backup stay
  demo only.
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
- **Nothing is overwritten silently.** The researcher chooses the import mode
  in the validation step (`ImportMode`, `services/importReconciliation.ts`):
  create new participants (the default: existing participants are reported and
  skipped), complete missing information of existing participants, or both in
  one save. Completion matches an existing child only on an identical code
  (preview status `existing`); duplicates and ambiguous codes are skipped. An
  empty stored value (`null`, sex `unknown`, a missing book part, no
  questionnaire) is filled; a different stored value is a conflict that keeps
  the stored value unless the researcher ticks it, conflict by conflict. The
  choice is bound to the value shown (the key includes it). Age and books are
  completed only when the child has exactly one session, a completed CDI-III is
  created only when none exists, and archived children are never changed. Every
  replacement is listed again in the confirmation, and every updated record is
  saved with the version of the snapshot shown (`expectedVersions`; the demo
  provider checks it too); a conflict saves nothing and returns to validation
  with the choices reset. Nothing is saved before explicit confirmation, and
  cancelling leaves the dataset untouched.
- **Pipeline:** `parseCsv` → `suggestMapping`/`validateMapping` →
  `buildImportPreview` (pure, changes nothing) → `buildCompletionPlan` (pure)
  → `buildReconciledImport` (`buildImportChanges` for new records plus the
  chosen completions) → `useStudyData().importChanges`. Row values are
  validated with Zod in `services/importRows.ts`.
- **CSV output** goes through `toCsv` (`services/csv.ts`): UTF-8 byte order
  mark, CRLF, and formula neutralisation of every text cell. Never build CSV
  text by hand. The recordings workspace exports the rows shown
  (`buildRecordingTableExport`), metadata and statuses only, in the demo only
  (`canExport`).
- **H3 export (10C, demo only, `canExport`).** `buildH3Exports` writes
  `H3_Binomial_Test.csv` (`participant_id`, `first_turn`, `hebrew_consistent`;
  one row per eligible child, 0/1 numeric) and `Exclusions.csv`
  (`participant_id`, `hypothesis`, `reason_code`, `detail_codes`) from the same
  assessment as the screen. The participant code is the identifier in both.
  Never add times, media, recording or record identifiers, reviewer codes or
  user identities to the analysis file.
- **Analysis exports (Phase 13, download demo only, `canExport`).**
  `buildAnalysisExportTables` builds the six files from the same assessment as
  the analysis page; the page previews them in both workspaces.
  `H3_Binomial_Test.csv` is built by the 10C functions unchanged;
  `Exclusions.csv` carries H1, H2 and H3 rows. The participant code is the
  identifier everywhere; numbers are written with a decimal point and never in
  exponent notation (`formatCsvNumber`), missing values as empty cells. The
  master file's provenance is file hashes, reference image revisions and AOI
  versions only – never recording identifiers, times, media, file names or
  reviewer codes. Every exported variable is in `DATA_DICTIONARY` (a test
  enforces it).
- **Controlled analysis export (Phase 14, `canExportAnalysis`).** From a
  saved run with no unsaved changes, the dialog shows the run, the analysis
  version (`CODE@` the first 12 characters of the analysis state hash), the
  scope with row counts, the counted sections (verified against files or
  from stored totals) and the missing-data warnings (codes and counts), and
  requires an explicit confirmation. The export record
  (`buildExportRecordChanges`, `analysis_exports`) is saved **before** any
  download; a refused record downloads nothing. The files are the six Phase
  13 files, `Recording_Metrics.csv` (one row per recording with a counted
  section, a readable key such as `007-S1-HE-1`, never an internal or Pupil
  Cloud identifier), `Spread_Metrics.csv` (one row per recording and
  reference image, sums only, no times) and `Analysis_Manifest.json` (hashes,
  rows, columns, warnings, provenance; no identities, file names, record or
  recording identifiers, times or media). `Daniel_Test_Master.csv` carries
  `analysis_id` (`P_` + participant code); the hypothesis files keep
  `participant_id` only, one child per row. Missing is an empty cell, a
  measured zero is `0`; no inferential statistics. The per-file downloads stay
  demo only (`canExport`).
- **Observation exports (Phase 18E, `canExportAnalysis`).** From the same saved run, with the
  record saved before any download (`prepareObservationExport`). `approved` writes `Fixations.csv`
  and `AOI_Metrics.csv` and is blocked unless reconciled; `exploratory` and `quality_control` use
  names of their own, an `export_scope` column and the manifest, and the database refuses to
  record them with a primary file. Every column is in the dictionary (a test enforces it).
  Never write a Pupil Cloud identifier, file name, address or filter value.
- **Operational export (Phase 21A, `canExportAnalysis`).** `Research_Coverage.csv`, `Participant_Readiness.csv`,
  `Enrichment_Inventory.csv` and `Outstanding_Findings.csv` with the manifest, from a saved run and only after the record
  was saved. The database refuses to record them with any other file. No Pupil Cloud identifier, name, researcher code
  or internal identifier; not input for JASP.
- **Backup** (`services/backup.ts`) carries `schemaVersion` and is restored
  only after validation against a strict Zod schema; unknown keys reject the
  file. Keep the schema in step with `src/models/` (the `satisfies` clause
  enforces it) and raise `BACKUP_SCHEMA_VERSION` on incompatible changes. The
  current version is 12 (edition structures and integrity decisions); version 11 is read without them, version 10 also without spread decisions, version 9 also as `pupil_aoi`, version 8 also without AOI versions,
  version 7 also without persistent analysis runs and export records, version 6 also without the stimulus library
  and spread timeline, version 5 also without decisions, versions 4 and 3 also
  with every recording `pending`,
  versions 2 and 1 also without codings and with `recordedAt: null`.
- **Unexported changes.** `hasUnexportedChanges` drives the shell notice and the
  `beforeunload` warning; only a full JSON backup (`markExported`) clears it.
- `dataset.origin` is `synthetic` or `imported`; pages show
  `<DataOriginNotice>` accordingly.

### Authentication and access (Phase 7)

Full description: `docs/authentication.md`. The points below are binding.

- **Configuration.** Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`,
  GitHub Actions repository variables passed to the build step in `pages.yml`.
  They are validated by `utils/supabaseConfig.ts` and embedded as the `define`
  constants `__SUPABASE_URL__` / `__SUPABASE_PUBLISHABLE_KEY__`; do not read them
  through `import.meta.env`. Both unset → demo-only build without Supabase code;
  one missing or any invalid value (secret key, legacy JWT key, URL with a path)
  → the build fails. Never put a service-role key, secret key, database password
  or Pupil Labs token in the frontend, a variable, or the repository.
- **Content-Security-Policy.** Built by `utils/contentSecurityPolicy.ts`; the
  configured project origin is added to `connect-src` only. `media-src` is
  `'self' blob:` for the local video player (10B.1), and in a configured build also
  `<origin>/storage/v1/object/sign/study-recordings/` (Phase 18F; approved by
  the project owner on 25 December 2026); `blob:` is allowed in no other directive. Reference images (Phase 12) are shown as `data:` URLs under
  the existing `img-src 'self' data:`. Do not relax any other directive. `validate-dist.mjs`
  enforces this.
- **Authentication alone grants nothing.** Access requires an active
  `study_members` row in a study the database returns (`resolveStudyAccess`).
  Anonymous users are never authorized. No public registration, magic link,
  OAuth or password reset in the application.
- **Sessions in memory only:** `persistSession: false`, `detectSessionInUrl:
  false`. Never add a storage adapter. Research data lives only in React state
  under `ResearchApp`, which is remounted for every session.
- **Sign-out, expired session, revoked access and switching study** all
  dispose the repository and unmount the research interface before anything
  else. Sign-out uses `scope: 'local'`.
- **No automatic fallback.** A failed database request shows an error with a
  retry; it never loads demo data. Demo mode opens only from the sign-in screen,
  on request, with its own in-memory repository and the demo-mode indicator.
- **Role-based writes (Phase 8).** `SupabaseStudyRepository.save` re-checks the
  membership, translates operations with `buildRpcChangeSet`
  (`supabaseWrites.ts`: explicit columns, new UUIDs, story and researcher codes
  resolved within the study, server-managed columns never sent) and calls the
  database function `save_study_changes`. Errors are classified by code only
  (`classifySaveError`); the server message is never shown or kept. After a save
  only the affected records are re-read. Never trust a role from the client:
  the database decides.
- **Display name** is the researcher code; names and email addresses are never
  shown or kept in state.
- Error messages are generic and never quote values, tokens or addresses.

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
- **Constraints over existing data** come with a read-only preflight query in
  `supabase/preflight/` (one `select`, not part of `setup.sql`) that lists the
  rows that would block them. A migration never deletes, merges or rewrites
  existing records to make a constraint pass.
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
  where a client must not hold the privilege itself. The one exception is
  `public.save_study_changes` (migration 0004): `SECURITY INVOKER`, static SQL,
  `EXECUTE` for `authenticated` only, a version check on every update.
  `scripts/supabase-setup.test.mjs` enforces that it stays the only one.
- **The audit log is append-only** and stores column names, not values.
- **No names or contact details** of participants or team members in any table;
  no scoring rules; `NULL` for unknown values; observed data is not rejected for
  deviating from the protocol.
- **Storage (migration 0015).** Private buckets only; policies on
  `storage.objects` are `select` and `insert` for `authenticated` and ask the
  registry (`private.can_read_research_object`,
  `can_upload_research_object`); there is no update or delete policy, no public
  URL and no signed URL, except the 30-minute address of one scene video (Phase 18F, held
  by the player only, never shown, logged or stored). Viewers read book images only. The four switches are
  refused through the API (`private.guard_study`); never add code that turns
  one on. Never delete rows of `storage.objects` with SQL.
- **Every rule change needs a test** in `supabase/tests/rls-tests.sql`, run with
  `npm run test:db`. Tests use synthetic fixtures and roll back.
- The frontend reaches Supabase only through `createSupabaseServices` with the
  publishable key, under Row Level Security; it writes only through
  `save_study_changes`. The published site may be a configured build and the
  database may hold real data under the approval recorded in "Review status";
  relaxing the Content-Security-Policy further requires an explicit decision of
  the project owner.

### Edge Functions (Phases 9C, 10A, 18A, 18D, 18F and 19B)

Description: `docs/pupil-connection-test.md`, `docs/pupil-cloud-integration.md`;
API sources: `docs/pupil-cloud-api.md`; deployment (Hebrew):
`docs/pupil-edge-functions-setup.md` (secrets, connection test) and
`docs/pupil-recording-sync-setup.md` (10A). The points below are binding.

- **Manual deployment only**, from the Supabase Dashboard editor, using the
  generated bundle in `supabase/dashboard/` (`npm run build:edge-functions`;
  `scripts/edge-functions.test.mjs` fails when it is out of date). No workflow
  deploys functions, and nothing is deployed automatically.
- **Secrets only on the server.** Pupil settings are the Edge Function secrets
  `PUPIL_CLOUD_TOKEN`, `PUPIL_WORKSPACE_ID`, `PUPIL_PROJECT_ID`,
  `PUPIL_AUTHORIZED_STUDY_ID` and `PUPIL_INTEGRATION_ENABLED` (exactly `true`
  enables). Never put their values, or real workspace or project identifiers,
  in the repository, a test, a document or the frontend.
- **Fail closed.** `verify_jwt = true`; the function re-checks the user with
  their own JWT, then an active `admin` membership and a non-archived study
  under RLS (publishable key only – never a secret or service-role key), then
  the configured study (`integrationScope.ts`). The connection test and the
  data diagnostic require an `admin`; discovery and synchronisation an `admin` or `researcher`. The
  browser cannot supply a workspace, project, label or URL. Request bodies are
  exact: `{ studyId }` (connection test), `{ studyId, offset }` (discovery),
  `{ studyId, participants, sessions, recordings }` (synchronisation, at most
  25 of each, 16 KiB), `{ studyId, recordingId, enrichmentId,
  includeExampleEndpoints }` (diagnostic); any other key rejects the request.
- **Project scoping.** The research scope is the Pupil Cloud project, by UUID,
  read only through `/workspaces/{ws}/projects/{pid}`; its name must be exactly
  `daniel test`. Never call the workspace recordings listing. A recording is
  read (`/workspaces/{ws}/recordings/{rid}`) only if the verified project lists
  it, and must carry the same `id` and `workspace_id`; its wearer is read
  (`/workspaces/{ws}/wearers/{wid}`) once per request through a per-request
  cache. Recording labels, AOI labels and projects are different objects.
- **Documented endpoints only**, on the fixed origin
  `https://api.cloud.pupil-labs.com/v2`: `GET` only, bounded timeouts, a 1 MiB
  response cap, no redirects, no automatic retries. The connection test makes
  at most two Pupil requests. Discovery (revised for 10A by the project owner)
  makes one scope request plus one per recording of a batch of 20 and one per
  new wearer, at most 4 in parallel, within a 30-second budget per request, and
  reports a stopped batch as `partial` with the resume position – never a
  silent truncation; at most 2,000 recordings per project. Nothing is created,
  changed, deleted or downloaded in Pupil Cloud: no video, audio, eye images,
  gaze, fixations, photographs or download URLs.
- **Sanitised output.** Fixed state and reason codes, per-check outcomes and
  counts. Revised for 10A: discovery also returns, per recording of the
  verified project only, the recording UUID, the participant code read from
  the wearer name (only when it matches the participant-code pattern and
  contains a digit; any other name is discarded, never returned), an opaque
  wearer reference (truncated SHA-256 of project and wearer UUIDs), the
  original `recorded_at`, local date and time (Asia/Jerusalem), duration in
  seconds (`duration_ns` / 1e9, millisecond precision), processing and
  availability. Never return upstream bodies, recording or wearer names other
  than a valid code, workspace or project identifiers, wearer UUIDs, URLs or
  tokens. No `console` output (tests assert it).
- **Writes** happen only in `pupil-sync-recordings`, through one
  `save_study_changes` call with the caller's JWT (`databaseWrite.ts`); only a
  study with `data_origin = 'study'` is written. Discovery and the connection
  test contain no write request (the bundle test asserts it).
- `recordingScope.ts` and `projectRecordingListing.ts` are tested helpers that
  no deployed function uses.
- **Data diagnostic (Phase 18A)** (`dataDiagnostics.ts`,
  `diagnosticEndpoints.ts`, `boundedBinary.ts`, `exportInspection.ts`): a
  deliberate, narrow exception made at the project owner's request to the two
  rules on documented endpoints and downloads. One recording of the verified
  project per call; at most nine `GET` requests; every address is built in
  `diagnosticEndpoints.ts` only. Addresses found in official Pupil Labs
  examples but not in the specification (enrichment list and export) are asked
  only when the administrator ticks the box, and are marked
  `official_example`. An export is read in memory within fixed limits and
  discarded. It returns statuses (`available`, `unavailable`, `unsupported`,
  `not_verified`, `manual_export`), codes, counts, column names, units and, on
  request, enrichment UUIDs – never rows, names, URLs or media – and saves
  nothing. A 403, 404, redirect or timeout is `not_verified`, never "no data".
  Never use it to deliver fixation data to the browser: the Phase 18D functions
  do that.
- **No media (Phase 15).** Except for the Phase 18A diagnostic, the Phase 18D relay, the Phase 18F copy and the Phase 19B view, no function lists or downloads recording files,
  archives or exports, refers to `download_url`, `transcoded_url`,
  `thumbnail_url` or `upload_url`, or follows a redirect;
  `scripts/edge-functions.test.mjs` enforces it. Remote playback needs the
  conditions of `docs/phase-10b2-remote-playback.md`, section 10.

- **Data acquisition (Phase 18D)** (`acquisitionEndpoints.ts`, `boundedStream.ts`,
  `acquisitionAccess.ts`, `recordingAssets.ts`, `recordingImport.ts`,
  `enrichmentImport.ts`): a second deliberate exception, at the project owner's
  request, to the rules on downloads, upstream bodies and media below and above.
  `GET` only, addresses built in `acquisitionEndpoints.ts` only, administrators and
  researchers, one archive per request, at most 200 MiB and 140 seconds, relayed
  and never kept, no redirect followed. The recording must be listed by the
  verified project **and** registered in the study, and the storage switch of the
  category must be on. `exclude=scene_video` is always sent; only the separate
  Phase 18F and 19B functions request a video. The enrichment addresses answer only when
  `PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED` is exactly `true`; never enable it in
  code. The server does not read an enrichment archive, so the browser's check of
  its recordings must stay. Never return the token, an upstream header, an address
  or an upstream error text.
- **Scene video copy (Phase 18F)** (`sceneVideoCopy.ts`, `sceneVideoStore.ts`, `zipStream.ts`,
  `crc32.ts`): one of the two functions that request a video. One documented export per request, `GET` only, no
  redirect; streamed from Pupil Cloud to private storage with the caller's JWT; the identifier in
  `info.json`, the CRC-32 and the size are checked before a copy is confirmed. It returns byte counts and
  codes only. Off unless `PUPIL_VIDEO_COPY_ENABLED` is exactly `true`; never enable it in code.
- **Recording view (Phase 19B)** (`recordingView.ts`, `sceneVideoSource.ts`): requested by the project owner on
  26 December 2026. The same checks and the same documented export as 18F, relayed to the browser and never kept; at
  most 1 GB and 140 seconds; a withdrawn child's recording is refused. Off unless `PUPIL_VIDEO_VIEW_ENABLED` is exactly
  `true`; never enable it in code.

### Routing

Hash-based routes: `#/`, `#/participants`, `#/recordings`, `#/stimuli`,
`#/tasks`, `#/files`, `#/import-export`, `#/analysis`, `#/eye-tracking`, `#/coverage`, `#/integrity`, `#/enrichments`, `#/integrations`, `#/settings`. The dashboard metrics and the "דורש טיפול" list open the
participants table with a filter preset (`DASHBOARD_FILTER_PRESETS`,
`ATTENTION_FILTER_PRESETS`) that is set in `ParticipantFiltersProvider` before
navigating; nothing is passed in the URL or in router state. Participant details
open in a panel (`ParticipantDetailPanel`) on the current page, from the table
or from the dashboard's coverage map; no route identifies a participant.
Recordings open in a drawer (`RecordingDetailDrawer`) in the same way; the
recordings filters live in `RecordingFiltersProvider` (memory only).
Navigation entries live in `src/components/layout/navigation.ts`;
add a page by adding an entry there and a `<Route>` in `src/ResearchApp.tsx`.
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
  default, and no secrets. The build step reads the two Supabase repository
  variables through the `vars` context; variable values appear in logs, so they
  may hold the publishable key and project URL only. Keep it that way.
- `scripts/validate-dist.mjs` is the last gate before publication. It allow-lists
  file types and scans for secrets, source maps and personal data. Do not weaken
  it to make a build pass: extend the allow-list only after confirming the new
  file type cannot carry research data, and add a test in
  `scripts/validate-dist.test.mjs` for every rule change. One mention of Pupil Cloud is permitted
  (26 December 2026, for the link the project owner requested): the fixed address
  `https://cloud.pupil-labs.com/` as the `href` of a link. Any other use still fails the build.
- The build never loads `.env` files (`envDir: false`), exposes only
  `READING_LAB_PUBLIC_*` variables plus the two validated Supabase constants, and
  produces no source maps.
- The published site is public. Real study data must never be deployed to it.

## Privacy and research-data restrictions

These rules are binding in the current phase. Changing any of them requires an
explicit decision by the research team, not a code change alone.

1. **No real participant information and no real research data** anywhere in
   the repository or around it: source, tests, fixtures, screenshots, commit
   messages, issues, and conversations with AI assistants. Real data lives only
   in the Supabase project and in Pupil Cloud.
2. **All mock participants are fictional.** They are generated algorithmically in
   `src/services/demoData.ts` and identified by codes only. The participant
   models deliberately have no name, birth date, contact, address or free-text
   fields; researchers are referenced by identifier, never by name. Files used
   to develop and test the import are synthetic as well, and are written as
   strings in TypeScript source.
   The Supabase database design follows the same rule: its tables have no such
   columns, and team members are referenced by a researcher code.
3. **No persistence in the browser.** No `localStorage`, `sessionStorage`,
   `IndexedDB` or cookies. Data and the sign-in session live in memory and are
   gone on reload. Enforced by ESLint (`no-restricted-globals` /
   `no-restricted-properties`). Known library behaviour: when the Supabase
   client module loads (configured builds only), auth-js writes and immediately
   removes a random `lswt-…` key to test whether `localStorage` is writable; it
   stores no data. Documented in `docs/authentication.md`.
4. **No console output.** `no-console` is an error, so participant data cannot
   leak into logs.
5. **No participant information in URLs.** Routes identify pages, never people.
   When detail pages arrive, do not put anything beyond an opaque internal
   identifier in the hash, and review that decision with the team first.
6. **No external services.** No analytics, no telemetry, no external AI services,
   no font or script CDNs, no uploading of user files (files chosen for import
   are read in the browser's memory and never leave it; so is a video or an
   export folder selected for classification). Revised by the project owner on
   23 December 2026 for Phase 18C: book images and Pupil Cloud exports may be
   uploaded, by an explicit action, to the study's private Supabase Storage as
   copies; nowhere else. The production build
   carries a Content-Security-Policy (`vite.config.ts`) that restricts every
   request to the site's own origin and, in a configured build, the configured
   Supabase project origin. `scripts/validate-dist.mjs` blocks publication of
   data files, media, secrets, privileged keys and source maps.
7. **No Pupil Labs token outside the server, and no browser request to Pupil
   Cloud.** Revised by the project owner for Phase 9C: a Supabase Edge Function
   may hold the Pupil Labs token as a server-side secret and read the
   configured workspace and project to test the connection. The token is never
   committed, placed in a GitHub variable, the frontend or a table, or pasted
   into a chat; `.env*` files are git-ignored. Never ask users to paste a
   token into the frontend, and never add a request from the browser to
   Pupil Cloud. Revised for Phase 10A: the Edge Functions may read recording
   metadata of the authorized project and the wearer name as the participant
   code, and save references to the study, which requires the study to be
   classified `study`. Any download of recordings, video, audio, gaze or
   fixation data is not part of 10A. Revised for Phase 18A: the
   administrator's data diagnostic may read the structure of one enrichment
   export in server memory and discard it; nothing of its content is returned
   or stored. Revised for Phase 18D: a
   researcher may pull the data files of one recording or enrichment, without video,
   through the server into the study's private storage. Revised for Phase 18F: the scene video of one
   recording may be copied the same way, once the team switched it on. Revised for Phase 19B: it may also be
   relayed to the browser's memory for watching, without a copy. Revised on 19 December 2026: the token may
   be entered and the integration enabled on the real project (see "Review
   status"). **Binding: nothing may delete, modify or otherwise harm the
   original recordings in Pupil Cloud.** Every request to Pupil Cloud is a
   `GET` (`fetchJson`, `supabase/functions/_shared/boundedFetch.ts`); never add
   a create, update, delete or upload request to Pupil Cloud, from the server
   or the browser.
8. **No data files in git.** `.gitignore` blocks common data formats (`*.csv`,
   `*.xlsx`, video). Synthetic fixtures belong in TypeScript source.
9. **Database: real data only in a study classified `study`.** The
   frontend-only restriction was revised by the project owner for the Supabase
   integration, and on 19 December 2026 for real data (see "Review status");
   all other rules stand. Real research data is stored only in a study whose
   `data_origin` is `study`; the team sets that by hand, never code. Synthetic
   and test records belong in a separate study classified `synthetic`, so they
   cannot mix with research data. No database password, service-role key or
   other secret is ever committed, pasted into a chat, or placed in frontend
   code.

In the demo workspace the UI always shows a demo-mode indicator in the header and
a data-origin notice (`DataOriginNotice`) on every page that displays records:
the synthetic-data notice for demonstration data, and a local-file notice stating
that only synthetic data may be used once a file was imported. In the database
workspace the header shows the researcher code, study, role, the study's data
classification, the access mode (`accessModeLabel`) and the synchronisation
state, and `DataOriginNotice` renders `DatabaseDataNotice`. Never present demo data as database data or the reverse.
Keep these notices until real data handling has been designed and approved.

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
  appear only in the logo (including its boot animation), the
  active-navigation dot, the loader and empty states. They are muted and carry no values, so they can
  never be mistaken for gaze data. Never draw synthetic gaze visualisations.
  The gaze visualisations are the fixation inspection (Phase 18B, analysis
  page) and the explorer (Phase 18E): imported fixations at their recorded
  positions only. The one exception is the experimental mapping tab (Phase 20A), whose
  computed positions have marks of their own and are labelled as experimental.
- **Workflow states** use one vocabulary everywhere (`StageState`): done,
  active, todo, issue, none – each with a distinct *shape* (`StageMarker`), not
  only a colour.
- Motion: 150–250ms, `ease-out-soft`; used for entering content, dialogs,
  panels and bar growth. Everything is disabled under
  `prefers-reduced-motion`. No continuous animation except the loader.
- **Boot animation (added 21 December 2026 at the project owner's request,
  a deliberate exception to the durations above).** `BootSplash` plays the
  logo animation the project owner supplied (`daniel-test-logo.js`, ported to
  React and the Web Animations API with the same timing and easing) once per
  page load, over the interface, which loads beneath it. It lasts 3.8 s and
  then fades in 250 ms; a timer starts the fade after 4.3 s at the latest,
  so it is gone within 4.55 s, under 5 s (WCAG 2.2.2). Any key or a tap skips it. Under
  `prefers-reduced-motion` it is a 350 ms fade only. Without the Web
  Animations API (jsdom, old browsers) it is not shown. It is decorative
  (`aria-hidden`), keeps nothing, and does not play again on sign-in,
  sign-out, a study switch or navigation – only on a reload. It uses the
  colours of `logoPaths.ts` (the supplied file's hex values differed by a few
  units), and the eye is painted in the canvas colour, like the cut-out of
  the static logo. Do not lengthen it or make it block loading.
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

## Research analysis (future phases)

Full specification: `docs/research-analysis-specification.md`. Phase 10A
documented it; Phase 11 implemented the raw H3 page-turn coding and the on-screen
derivation of `hebrew_consistent`; Phase 10C the H3 observation, adjudication,
eligibility and the demo-only `H3_Binomial_Test.csv` and `Exclusions.csv`;
Phase 12 the versioned reference images and the manual spread timeline
(`scene_video_ms`, no gaze join); Phase 13 the gaze import, the
print-attention ratios, H1 and H2 eligibility and the six analysis files;
Phase 13B the native Pupil Cloud export import; Phase 14 persistent analysis
runs, `Recording_Metrics.csv`, `Spread_Metrics.csv`, `Analysis_Manifest.json`
and the controlled export; Phase 18E the fixation explorer and observation exports. Nothing else of it is implemented. The
points below are binding for
every phase that touches fixations, annotations, derived metrics, eligibility
or analysis exports.

- The application prepares clean, traceable datasets for **JASP** (and R or
  Python). It does not run inferential tests and has no analysis dashboards.
- **The participant is the statistical unit.** Never treat fixations, spreads or
  recordings as independent observations.
- Keep **raw data, human annotations, derived metrics and analysis
  eligibility** separate. Eligibility is decided **per hypothesis** (H1, H2,
  H3); missing data in one condition never excludes a participant from the
  whole study.
- **H1** (Paired Samples t-test): `PA_HE` and `PA_EN` = text fixation ms /
  (text + illustration fixation ms), with durations **summed across all
  approved, non-overlapping spreads and recording segments before the ratio**;
  never average per-spread percentages. Denominator 0 → missing; illustration
  fixations with no print fixations → 0. One row per participant.
- **H2** (Multiple Linear Regression): `PA_mean = (PA_HE + PA_EN) / 2`;
  predictors CDI-III expressive vocabulary **raw** score (scoring protocol to be
  confirmed) and age in months at the experiment date. Keep the original age;
  never residualise automatically; never invent scoring rules.
- **H3** (Exact Binomial Test vs 0.5): store the raw physical first independent
  page-turn direction from the child's viewpoint (`left_to_right`,
  `right_to_left`, `no_turn`, `assisted`, `unclear`, `not_reviewed`), whether
  the book was presented open at the middle, the event time, coder ID and coding
  version. Derive `hebrew_consistent` (1 = left to right, 0 = right to left,
  missing otherwise) under a documented, versioned convention.
- **Missing is not zero**; preserve units, source recording IDs, reference
  image and AOI versions and coding provenance.
- **Exports**: `Daniel_Test_Master.csv`, `H1_Paired_T_Test.csv`,
  `H2_Multiple_Regression.csv`, `H3_Binomial_Test.csv`, `Exclusions.csv` and
  `Data_Dictionary.csv` are built (Phase 13), with `Recording_Metrics.csv`,
  `Spread_Metrics.csv` and `Analysis_Manifest.json` (Phase 14) and `Fixations.csv`
  (Phase 18E): stable English variable names,
  UTF-8, decimal points, no percentage symbols, empty cells for missing values,
  participant identifiers as text (leading zeros and twin suffixes kept).
- Until a phase changes them deliberately, the existing rules stand: no
  questionnaire scoring, and no download of gaze or fixation data from Pupil
  Cloud by the application until a phase introduces it deliberately with an
  explicit decision of the project owner. Phase 18D introduced it, by an explicit
  action per recording or enrichment. Phase 13 changed the rule on screen
  deliberately: gaze sums and print-attention ratios appear on the analysis
  page only, and CDI-III scores are passed on raw after an explicit
  confirmation, never scored. It downloads
  nothing from Pupil Cloud; it reads files the team exported and saved on the
  device.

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
  unexported-change warnings). Completing existing participants (exact codes,
  fill versus conflict, default keep, per-conflict replacement, stale choices,
  one-session and one-questionnaire rules, archived children, versions) is in
  `importReconciliation.test.ts`, the wizard in `importExportPage.test.tsx` and
  the versioned save against another researcher's change in
  `sharedEditing.test.tsx`. Test files are built as strings in the test
  source; never add `.csv` or `.json` data files. When a rule about ignored
  columns changes, keep the tests that search the preview, the dataset and
  every export for the ignored content.
- The demo generator takes a `referenceDate` and a seed; always pass a fixed
  date in tests so results are deterministic.
- Privacy safeguards (no console output, no storage writes, no data in the URL)
  are covered by tests – keep them passing.
- Database mode is tested with `renderDatabaseApp()` (`src/tests/renderDatabaseApp.tsx`):
  a fake `AuthRepository` and in-memory study repositories that can simulate
  expired sessions, revoked access and network failures. The Supabase
  repositories are tested against `src/tests/fakeSupabase.ts`, which records
  queries and never touches the network. Sign-in, failed sign-in, no membership,
  expired session, sign-out, missing configuration, unauthorized access and
  clearing data on sign-out are in `auth.test.tsx`. Never contact a real
  Supabase project from a test or a browser check; intercept requests instead.
- Shared editing (Phase 8): `renderDatabaseApp` keeps one `FakeDatabase` per
  study, shared by every render, so two "researchers" can edit the same records
  (`saveAsOtherResearcher`, `nextSaveFailure`, `holdSave`). Roles, connection
  states, conflicts, retained form content, duplicate submissions and import
  into the database are in `sharedEditing.test.tsx`; the change set sent to the
  database and error classification in `supabaseWrites.test.ts`
  (`fakeSupabase.ts` records `rpc` calls); versioned saves in
  `versionedWrites.test.ts`.
- Recordings and integrations (Phase 9B): filters, sorting, grouping, missing
  expected recordings, summary presets and the recordings export in
  `recordingTable.test.ts`; the page, drawer, quality review and roles in
  `recordingsPage.test.tsx`; record history in `recordHistory.test.ts`; the
  flag vocabulary against migration 0005 in `qualityFlags.test.ts`; matching,
  duplicates, ambiguous codes, twin suffixes, sync changes and both gateways in
  `pupilCloudSync.test.ts`; the integrations page (not-configured and
  unavailable states, permission-based actions, demo versus live separation) in
  `integrationsPage.test.tsx`. `renderDatabaseApp` takes a `pupilCloud`
  gateway or gateway factory option (default: not configured).
- Pupil Cloud connection (Phase 9C): the Edge Function in
  `supabase/functions/_tests/` (`// @vitest-environment node`, `FakeUpstream`
  mocks Supabase and Pupil Cloud with synthetic identifiers; every security
  case, no leakage, no console output); the bundle in
  `scripts/edge-functions.test.mjs`; the frontend contract, parser, gateway and
  invoker in `pupilConnection.test.ts`; the live states and roles in
  `integrationsPage.test.tsx`. Migration 0006 in `rls-tests.sql` and step 7 of
  `test-database.sh` (preflight on planted duplicates). Never contact Pupil
  Cloud or a real Supabase project from a test.
- Discovery and synchronisation (Phase 10A): the two Edge Functions in
  `supabase/functions/_tests/discovery.test.ts` and `synchronization.test.ts`
  (scope, roles, wrong workspace or project, batches, rate limits, timeouts,
  partial failures, empty project, disabled integration, synthetic study,
  idempotence, concurrent saves, no leakage, no console output);
  `pupilServiceContract.test.ts` wires the real server handlers to the live
  gateway (`// @vitest-environment node`) so that the contract cannot drift;
  the discovery loop, sync run and strict parsers in `pupilDiscovery.test.ts`;
  matching (exact codes, leading zeros, twins, unknown participants, missing
  sessions, multiple and interrupted recordings) in `pupilCloudSync.test.ts`;
  local time in `researchTime.test.ts`; the awaiting filter, start time and
  manual classification in `recordingTable.test.ts` and
  `recordingsPage.test.tsx`; migration 0007 in `rls-tests.sql` (1100–1112).
  Fixtures use synthetic UUIDs and codes only.
- Page-turn coding (Phase 11): derivation by coding version, coding states,
  event times, form validation, dataset findings, archive filtering and the
  in-memory save in `pageTurnCoding.test.ts`; the demo codings (two coders, no
  turn) in `demoData.test.ts`; backup version 4 in `importExport.test.ts`; the
  read and write path of `page_turn_codings` in `supabaseRepositories.test.ts`
  and `supabaseWrites.test.ts`; the tab (states, validation, several codings,
  archiving, viewer, researcher, administrator, conflict) in
  `pageTurnCodingTab.test.tsx`; migration 0008 in `rls-tests.sql` (1200–1223).
  `FakeStudyRepository` refuses a change of the archive state of a participant
  or coding by a non-administrator, as `guard_archive` does.
- Classification review (Phase 10B.1): status consistency, exact book and
  language matching, deviations, drafts, reopening, queue order (chronology,
  never identifiers), counts and navigation in
  `recordingClassification.test.ts`; the queue, local player and saving
  (interrupted clips, wrong video, two clips of one book, skip, viewer, save
  failure, concurrent edit, sign-out and another user, 390px order, object URLs
  revoked, no `fetch` or XHR carrying media) in `classificationQueue.test.tsx`,
  which stubs `URL.createObjectURL` and media playback because jsdom has
  neither; the demo queue in `demoData.test.ts`; backup version 5 in
  `importExport.test.ts`; `media-src` in `supabaseConfig.test.ts` and
  `scripts/validate-dist.test.mjs`; migration 0009 in `rls-tests.sql`
  (1300–1318). Browser checks use a synthetic test-pattern video only.
- H3 observation and adjudication (Phase 10C): chronology (never by
  identifier), flags, conflicting reviewers, two sessions, decisions and
  reasons, outdated and archived decisions, independence from mapping, quality
  and CDI-III, the required fixture (two valid directions and three
  non-scorable children → two rows, 1 and 0, and three exclusions) and the
  exact CSV content in `h3Assessment.test.ts`; the tab, decision dialog,
  exports, 390px layout and roles (viewer, researcher, administrator,
  conflict, decision on behalf of another member) in `h3Workspace.test.tsx`;
  the panel, paused-time capture, observations across clips and the viewer in
  `classificationQueue.test.tsx`; the observation form and roles in
  `pageTurnCodingTab.test.tsx`; the demo scenarios in `demoData.test.ts`;
  backup version 6 in `importExport.test.ts`; the read and write path of
  `h3_decisions` in `supabaseRepositories.test.ts` and
  `supabaseWrites.test.ts`; migration 0010 in `rls-tests.sql` (1400–1432) and
  step 8 of `test-database.sh` (preflight).
- Stimulus library and spread timeline (Phase 12): `index.csv` validation, ZIP
  reading (unsafe paths, duplicates, encryption, symbolic links, ZIP64, CRC,
  expansion and ratio limits), PNG checks, ignored preview images and folder
  sets in `stimulusImport.test.ts`, on archives and PNG files built in the test
  (`zipFixture.ts`, `services/syntheticImages.ts`); slots and ordinals,
  reselection by hash, revisions, two visits to one spread, gaps, overlap,
  time past the recording, invalid times, a skipped spread, interrupted clips,
  uncertain order and segment editing in `spreadTimeline.test.ts`; the panel
  (paused-time marking, replay, correction, previous and next, revisit, roles,
  conflict, archive) in `spreadTimelinePanel.test.tsx`; the page (creation
  from a ZIP, duplicate order, reselection of a folder, a new revision only
  after confirmation, a different structure, demo images, roles) in
  `stimuliPage.test.tsx`; findings in `datasetValidation.test.ts`; the demo
  scenarios in `demoData.test.ts`; backup version 7 in `importExport.test.ts`;
  the read and write path in `supabaseRepositories.test.ts` and
  `supabaseWrites.test.ts`; migration 0011 in `rls-tests.sql` (1500–1538).
  Tests and browser checks use synthetic images only.
- Gaze import (Phase 13): numbers and units, explicit mapping, duplicate
  files, gaze categories, quarantine reasons, fixation identity across
  recordings, repeated runs, overlapping sections (by time and by fixation ID),
  section review, blockers and flags, reconciliation and the demo files in
  `gazeImport.test.ts` on CSV text built in the test (`gazeFixtures.ts`); the
  page (in-memory reading, duplicate by content, mapping, approval, quarantine,
  demo files, database viewer, no network request) in `analysisPage.test.tsx`.
- Print attention and analysis exports (Phase 13): the required fixture (HE
  (1000, 9000) + (1000, 39000), EN (3000, 47000) → 0.04, 0.06, 0.05, −0.02),
  sums before ratios, one missing language, zero denominator, genuine zero,
  conflicting labels, duplicate files and repeated runs, session selection
  (no averaging), missing, unconfirmed, multiple and incomplete CDI-III,
  missing age, withdrawn children, an H3-only child, the exact H1 and H2 CSV
  text, the H3 file identical to 10C, exclusions, the master file, the data
  dictionary and text identifiers in `printAttention.test.ts`; the table, the
  CDI-III confirmation, the preview and downloads in the demo versus none in
  the database in `analysisPage.test.tsx`.
- Native Pupil Cloud import (Phase 13B): exact time, header recognition
  (documented headers, BOM, Unicode white space, quoted fields, CRLF, partial
  and duplicate headers, `recording name` never read), files together,
  folders, ZIP archives with several enrichments, ignored and unread files,
  duplicates, the join scope, the seven categories, every quarantine reason,
  section conflicts (including a 1 ns overlap above 2^53), recording-level
  reconciliation, reference suggestion and confirmation, the hand-calculated
  case (HE 1,500 / 8,500 → 0.15, EN 800 / 9,200 → 0.08, mean 0.115,
  HE − EN 0.07), zero denominator and zero print, and approval invalidation by
  every interpretation change in `pupilExport.test.ts`, on files built from
  the documented headers in `pupilFixtures.ts`; the card, the import report,
  label assignment, reference confirmation, outdated and renewed approvals,
  the demo export and the database viewer in `analysisPage.test.tsx`.
  `gazeFixtures.ts` stamps approvals with their fingerprint
  (`stampApprovals`, `analyzeApproved`).
- Persistent analysis runs and controlled exports (Phase 14): run codes,
  hashes only in the saved records, the save plan, archiving, resuming with
  the files (`verified`) and without them (`stored`, identical tables),
  unresolved fields, a true zero versus missing, invalidation by
  classification, reference image, unit and a label (only the sections that
  contain it), concurrency (stale label, run and review bases, withdrawals
  first), save blockers, the manifest (warnings, deterministic state hash, no
  identities), the export record, `Recording_Metrics.csv` and
  `Spread_Metrics.csv` rows, H1 and H2 independent of H3, and backup
  version 8 in `analysisRuns.test.ts`; two researchers (resume without files,
  then with files under another name), a version conflict that overwrites
  nothing, the viewer, cross-study isolation, the administrator's export with
  the switch on (nine files, the record) and off (forbidden, nothing
  downloaded or recorded), the researcher and the demo in
  `analysisRunsPage.test.tsx`; the change set and read path in
  `supabaseWrites.test.ts`; the dictionary in `printAttention.test.ts`;
  migration 0012 in `rls-tests.sql` (1600–1644: concurrent saves 1606,
  viewer 1628–1630, cross-study 1631, 1632, 1638, 1644, the switch and exports
  1633–1640). `FakeDatabase.analysisExportsEnabled` is the server switch the
  fake enforces; `StudyRecord.analysisExportsEnabled` is the value the client
  reads at sign-in.
- Scene video from an export folder (Phase 15): `info.json` parsing (two
  fields kept), documented scene-video names, grouping and counts, videos never
  read, section order, limits, two `info.json` files in one folder, matching by
  identifier only (misleading folder names, another study or project, archived
  children, duplicates, durations) and the demo identifiers in
  `sceneVideoBatch.test.ts`; the queue and player (verified association,
  save and next, duration mismatches, several sections, manual replacement,
  seeking, frame steps, keys, speed, full screen, pinning, H3 capture,
  cancelled pickers and readings, the viewer, a network failure, sign-out,
  session expiry, a folder of another study and a study switch) in
  `scenePlayback.test.tsx`, with synthetic files and no network; the bundle
  rule against file, archive and download references in
  `scripts/edge-functions.test.mjs`.
- Visual AOI definitions (Phase 16): exact decimals, the boundary rule
  (inside, outside, on every edge and corner of rectangles and polygons),
  simple polygons, overlaps and resolutions, cycles, the classifier, the
  canonical geometry hash and normalised coordinates in `aoiGeometry.test.ts`;
  the editor reducer (drawing, moving, resizing, undo and redo, the region
  limit) and the view transform (fit, zoom about a point, pixel snapping,
  independence from the screen) in `aoiEditor.test.ts`; the JSON format
  (round trip, no identities, times or images, wrong hash or dimensions,
  edited geometry, unknown keys) in `aoiTransfer.test.ts`; local
  classification on a synthetic 64 × 40 image with known coordinates inside,
  outside and on boundaries, dimension reading from synthetic PNG and JPEG
  headers, source separation, integrity, version changes and no mutation in
  `localAoiComparison.test.ts`; the dialog (touch drawing at two zoom levels
  with exact saved pixels, pinch zoom, polygons, resizing, overlap
  resolution, review, approval and supersession, a wrong image hash, the
  probe, JSON download and import, the viewer, researcher, administrator and
  a conflict) in `aoiEditorDialog.test.tsx`; the comparison card in
  `analysisPage.test.tsx`; the change set and read path in
  `supabaseWrites.test.ts`; the demo scenarios in `demoData.test.ts`;
  findings in `datasetValidation.test.ts`; backup version 9 in
  `importExport.test.ts`; migration 0013 in `rls-tests.sql` (1700–1743).
  Tests and browser checks use synthetic images only.
- Data entry (Phase 17): the derived experiment date (earliest recording,
  Israel date across midnight, stored date kept and reported, no recording)
  in `experimentDate.test.ts`; the weekly chart by recording date in
  `studySummary.test.ts`; one-experiment findings (several sessions, several
  dates, a differing stored date, nothing mutated) in
  `datasetValidation.test.ts`; withdrawal drafts, `statusForWithdrawal` and the
  first experiment created as `completed` with no date and the chosen order in
  `editing.test.ts`; the session resolution (`storedDate`, `other_date`,
  joining the one experiment, `manual: true` for a different or missing
  stored date) in `pupilCloudSync.test.ts`; the flagged recording from another
  date in the wizard in `integrationsPage.test.tsx`; the import of a row
  without experiment data (child only) in `importExport.test.ts` and
  `importExportPage.test.tsx`; the add dialog with the sequence choice and no
  date field in `participantsPage.test.tsx`; and the demo (at most one
  experiment per child, no scheduled sessions, no registration dates, stored
  dates equal to recording dates) in `demoData.test.ts`.
- Data diagnostic (Phase 18A): the function in
  `supabase/functions/_tests/dataDiagnostics.test.ts` (roles, scope, every
  status, 403, 404, 429, redirects, timeouts, size limits, damaged archives, no
  leakage); the address list, `GET` only and no write in
  `scripts/edge-functions.test.mjs`; the contract in
  `pupilServiceContract.test.ts`; the card and the strict parser in
  `dataDiagnosticsCard.test.tsx`; sections without Pupil AOIs in
  `localAoiComparison.test.ts`.
- Local measurement (Phase 18B): the acceptance case without Pupil AOI files
  (HE 1,500 / 8,500 → 0.15, EN 800 / 9,200 → 0.08, mean 0.115, difference
  0.07), categories, wrong images and coordinates, duplicates, overlaps, zero
  and empty denominators, AOI version changes, saved runs, backup and
  concurrent verifications in `localMeasurement.test.ts` (fixtures in
  `localFixtures.ts`); positions, quadrants and verification rules in
  `fixationInspection.test.ts`; the same case through the page, a second
  visitor without the files and the exported files, the dialogs, the viewer, an
  archived study and a conflict in `localMeasurementPage.test.tsx`; the demo
  export without AOI files in `demoLocalMeasurement.test.ts`; migration 0014 in
  `rls-tests.sql` (1800–1852).
- Stored research files (Phase 18C): the order of a save, duplicates, races,
  interruption, quota, verification and recovery in `researchFileStore.test.ts`;
  the live gateway against recorded requests in `supabaseResearchFiles.test.ts`;
  choosing and matching files, unknown recordings, replacement and reopening in
  `pupilStorage.test.ts`; images after a new sign-in in `stimuliPage.test.tsx`;
  a saved run reopened from stored files, and a replaced export, in
  `localMeasurementPage.test.tsx`; availability and the file center's rows in
  `recordingAvailability.test.ts`; the page, roles, isolation, archived studies
  and retry in `filesPage.test.tsx`; migration 0015 in `rls-tests.sql`
  (1900–1979). `renderDatabaseApp` takes `researchFiles` (one
  `ResearchFileMemory` per study). None of these proves live Storage
  behaviour.
- Data acquisition (Phase 18D): the functions in
  `supabase/functions/_tests/acquisition.test.ts` and `pupilServiceContract.test.ts`;
  planning, archives, interruption and history in `dataAcquisition.test.ts`; the
  drawer, batch pulls, retry, rate limit, cancel and roles in
  `recordingResearchData.test.tsx`; the import card in `enrichmentImport.test.tsx`;
  mixed line breaks in `pupilStorage.test.ts`; the whole path from a mocked Pupil
  Cloud through the real handlers to the JASP files in
  `acquisitionEndToEnd.test.tsx`; migration 0016 in `rls-tests.sql` (2000–2028).
  `FakeAcquisitionCloud` is the gateway stand-in.
- Eye tracking explorer (Phase 18E): identity, repeated observations, reconciliation and its
  causes in `fixationDataset.test.ts`; filters and sorting in `fixationQuery.test.ts`; the page in
  `eyeTrackingPage.test.tsx`; drawing, scanpath and heatmap in `eyeTrackingVisuals.test.ts`; the
  dialog, quality tab and export by role in `eyeTrackingInspection.test.tsx`; the files, scopes,
  dictionary, record and coverage in `observationExports.test.ts`; 10,000 observations in
  `eyeTrackingPerformance.test.ts`, which measures up to 500,000 when `EYE_TRACKING_BENCH` names
  a result file; migration 0017 in `rls-tests.sql` (2100–2117). Fixtures in `localRuns.ts`,
  `eyeTrackingLoad.ts` and `eyeTrackingSteps.ts`. `setup.ts` and `vite.config.ts` allow longer
  waits for the page tests.
- Book library (Phase 19A): packages, complementary parts, purity, hostile archives, a package above 100 MB,
  interruption, resume, concurrent uploads, exact reconstruction and derived status in `bookPackage.test.ts`
  (books built in `bookFixtures.ts`); the page, roles, isolation, revisions, a second account, downloads, session
  expiry, the storage section and the demo without requests in `bookLibraryPage.test.tsx`; the memory bound in
  `referenceImageMemory.test.tsx`; the recorded requests in `supabaseResearchFiles.test.ts`; migration 0019 in
  `rls-tests.sql` (2300–2353).
- Private scene videos (Phase 18F): the function in
  `supabase/functions/_tests/sceneVideoCopy.test.ts`; the reasons and a real refusal in
  `pupilServiceContract.test.ts`; the recorded requests in `sceneVideoGateway.test.ts`; time, positions and
  refusals of the gaze layer in `sceneGaze.test.ts`; copying, cancelling, watching, address renewal, roles,
  the switch and the layer in `sceneVideoPage.test.tsx` (`FakeSceneVideoGateway`); the policy in
  `supabaseConfig.test.ts` and `scripts/validate-dist.test.mjs`; migration 0018 in `rls-tests.sql` (from 2200).
- Watching without a copy (Phase 19B): the function in `supabase/functions/_tests/recordingView.test.ts`; its reasons in
  `pupilServiceContract.test.ts`; the archive reader and request in `recordingView.test.ts`; time, images and mapped gaze in
  `spreadReplay.test.ts`; the drawer, queue, roles, sign-out and the tab in `recordingViewPage.test.tsx`.
- Experimental mapping (Phase 20A): accuracy against a known truth, another, mirrored or missing book, ambiguity, covered pages,
  the lens model and the plane fit in `bookMapping.test.ts` (scenes rendered in `bookSceneFixtures.ts`); the sample and the
  comparison in `mappingCheck.test.ts`; the tab with the real engine and mocked frame reading in `bookMappingPage.test.tsx`.
- Research data coverage (Phase 21A): cells, presentation, status precedence, decisions, stale and duplicate sources, metrics and
  10,000 cells in `coverage.test.ts`; readiness, reconciliation with the export pipeline (child 8775: 0.2, 0.1, 0.15),
  findings and tasks in `coverageReadiness.test.ts`; names, inventory, filters and export files in
  `coverageInventory.test.ts`; the page, roles, a concurrent decision, study switch, keyboard, visible rows only and the export in
  `coveragePage.test.tsx`; the batch download with a retry in `enrichmentImport.test.tsx`; migration 0020 in
  `rls-tests.sql` (2400–2429). Fixtures in `coverageFixtures.ts`.
- Research data integrity (Phase 21B): structures, numbering, repeated, partial, overlapping and excluded visits, findings,
  blocked files, decisions and their evidence in `dataIntegrity.test.ts`; the page, roles, history, the controlled export with
  H3 only, the visit form and the structure dialog with a concurrent administrator in `integrityPage.test.tsx`; migration 0021
  in `rls-tests.sql` (2500–2554).
- Enrichment collection (Phase 22A): the engine (provenance, duplicates, retries, rate limits, another project, interruption,
  two members, cancellation, changed content) in `enrichmentCollector.test.ts` on `collectionHarness.ts`; 200 children in four
  editions, the list and one-time approvals in `enrichmentWorkspace.test.ts`; the page, a reload, decisions and roles in
  `enrichmentsPage.test.tsx`; the recorded requests in `supabaseResearchFiles.test.ts`; migration 0022 in `rls-tests.sql`
  (2600–2657).
- Boot animation: the timeline (the supplied timing, under 5 s, reduced
  motion), every animated part present, fade-out and removal, skipping by a
  key or a tap, the time limit when the browser never reports the end, an
  animation that cannot start, cancelling on removal and nothing shown
  without the Web Animations API in `bootSplash.test.tsx` (`Element.animate`
  is stubbed, as jsdom has none).

### Developing without real data

Every feature is built, tested and checked in the browser without access to
real participant data, a real Supabase project or Pupil Cloud. If a feature
cannot be verified that way, it is not ready.

- **Sources of synthetic data:** the demo generator (`services/demoData.ts`,
  fixed `referenceDate` and seed in tests), the record builders in
  `tests/fixtures.ts`, the in-memory repository, `renderApp()` and
  `renderDatabaseApp()` (`FakeDatabase`), `tests/fakeSupabase.ts`, a
  disposable local PostgreSQL (`npm run test:db`), and for Pupil Cloud
  `MockPupilCloudGateway` (`buildDemoCloudListing`) in the browser and
  `FakeUpstream` in `supabase/functions/_tests/`.
- **What a new feature ships with:** synthetic records in the demo generator
  (with a `DEMO_SCENARIOS` entry and a test for every edge case it adds),
  builders in `tests/fixtures.ts`, and database tests on synthetic fixtures for
  every new table or rule. Mocked responses of an external service follow
  the documented response shapes only (`docs/pupil-cloud-api.md`); never
  invent an endpoint or a field to make a mock work.
- **Live paths are off by default** and fail closed when unconfigured
  (`NotConfiguredPupilCloudGateway`, `PUPIL_INTEGRATION_ENABLED`). A feature
  that would read new data from Pupil Cloud is built against mocks and stays
  disabled until the project owner enables it.
- **Synthetic identifiers only:** participant codes from the generator or
  written by hand in tests, and UUIDs that are visibly synthetic. Never copy an
  identifier, code, count or file from the real project into the repository.
- `studies.data_origin` is never changed by code; the database tests keep the
  guard covered.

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
| 7     | Connecting the application: authentication, Supabase repository (read)  | In review |
| 8     | Shared research data: role-based writes, versions, synchronisation, tasks | In review |
| 9B    | Recordings workspace, integrations page, sync preview (no live connection) | In review |
| 9C    | Pupil Cloud API discovery, server-side connection test, migration 0006   | In review |
| 10A   | Recording discovery, metadata synchronisation, onboarding wizard, manual classification, migration 0007, CSV completion of existing participants | In review |
| 11    | H3 page-turn coding (raw coding, versioned derivation), migration 0008, backup version 4 | In review |
| 10B.1 | Post-session classification queue, local video playback, migration 0009, backup version 5 | In review |
| 10B.2 | Remote scene playback from Pupil Cloud (design note only)               | Infeasible (Phase 15) |
| 10C   | H3 observation in the queue, adjudication, synthetic JASP export, migration 0010, backup version 6 | In review |
| 12    | Stimulus library and spread timeline, migration 0011, backup version 7 | In review |
| 13    | Gaze import and checks (in memory), print-attention ratios, H1/H2 eligibility, JASP exports | In review |
| 13B   | Native Pupil Cloud export import, exact nanosecond time, seven gaze categories, approval fingerprints | In review |
| 14    | Persistent analysis runs, resumable reviews, controlled JASP exports, migration 0012, backup version 8 | In review |
| 15    | Remote playback feasibility (infeasible), export-folder scene videos with content-verified association, player controls | In review |
| 16    | Visual AOI editor, versioned AOI geometry, local AOI comparison, JSON geometry files, migration 0013, backup version 9 | In review |
| 17    | Data entry: withdrawal only, one experiment per child, experiment date from the recording, book order as a sequence (no migration) | In review |
| 18A   | Eye tracking pipeline audit, administrator data diagnostic (Edge Function), local classification of exports without Pupil AOIs (display only, no migration) | In review |
| 18B   | Local AOIs as a selectable measurement source, coordinate verification, fixation inspection, migration 0014, backup version 10 | In review |
| 18C   | Research file storage: private buckets, registry, persistent book images and exports, file center, recording availability, migration 0015 | In review |
| 18D   | Research data acquisition: server relay of recording and enrichment exports, recording UI, batch pulls, multi-export import, migration 0016 | In review |
| 18E   | Eye tracking explorer: fixation observations reconciled with the approved totals, inspection, heatmap, quality, observation exports, migration 0017 | In review |
| 18F   | Private copies of scene videos with gaze and fixations over them, off by default, migration 0018 | In review |
| 19A   | Persistent book library: whole-book uploads, original ZIP in parts, automatic image loading, migration 0019 | In review |
| 19B   | Watching recordings from Pupil Cloud without a copy; video next to the book with mapped fixations and gaze (no migration) | In review |
| 20A   | Experimental mapping of gaze to the book images without an enrichment, display and comparison only (no migration) | In review |
| 21A   | Research data coverage: matrix, enrichment list, readiness, problems, spread decisions, operational export, migration 0020, backup version 11 | In review |
| 21B   | Research data integrity: edition structures, coverage per visit, findings and decisions, export block, migration 0021, backup version 12 | In review |
| 22A   | Centralised enrichment collection: batches, review queue, one-time reference approvals, migration 0022 | In review |

Phase 6 produced reviewed SQL only; it was verified on a local PostgreSQL and
must still be verified on the Supabase project (see `docs/supabase-setup.md`).
Phases 7 and 8 were implemented on a development branch: sign-in,
membership-based access, and role-based shared editing through
`save_study_changes`, tested against mocks and a local PostgreSQL only.
Migration 0004 must be run on the Supabase project (`docs/supabase-setup.md`,
section 11) and the two-account checklist in `docs/acceptance-phase8.md` passed.
Phase 9B was implemented on the same branch; migration 0005 must be run on the
Supabase project (`docs/supabase-setup.md`, section 12). Phase 9C added the
connection test and migration 0006; neither has been deployed or run on the
Supabase project (`docs/supabase-setup.md`, section 13;
`docs/pupil-edge-functions-setup.md`). The project owner reported that the
connection test has since succeeded against the real project. Phase 10A added
discovery, synchronisation and migration 0007 (`docs/pupil-recording-sync-setup.md`);
the project owner reported running migration 0007 on the Supabase project.
Importing real recordings requires the study to be reclassified `study`, which
the team does by hand. Phase 11 added page-turn coding and migration 0008,
built on synthetic data and mocks only; the project owner reported running
0008 on the Supabase project on 19 December 2026 (`docs/supabase-setup.md`,
section 15). A configured build of Phase 11 or later reads `page_turn_codings`
and cannot load the study without it. Phase 10B.1 added the classification
queue and migration 0009, built on synthetic data and mocks only
(`docs/supabase-setup.md`, section 16; acceptance checklist
`docs/acceptance-phase10b1.md`). A configured build of Phase 10B.1 reads the
new recording columns and cannot load the study before 0009 has run. Phase 10C
added the H3 observation, adjudication and migration 0010, built on synthetic
data and mocks only (`docs/supabase-setup.md`, section 17, after 0009 and the
preflight query; acceptance checklist `docs/acceptance-phase10c.md`). A
configured build of Phase 10C reads `h3_decisions` and the new coding columns
and cannot load the study before 0010 has run. On 20 December 2026 the project
owner reported running the migrations on the Supabase project (0009 and 0010)
and instructed merging Phases 10B.1 and 10C into `main`; the results of the
verification queries and of `rls-tests.sql` on the project were not reported,
and the manual acceptance checklists have not been completed. Phase 12 added
the stimulus library, the spread timeline and migration 0011, built on
synthetic data and mocks only (`docs/supabase-setup.md`, section 18;
acceptance checklist `docs/acceptance-phase12.md`). A configured build of
Phase 12 reads the three new tables and cannot load the study before 0011 has
run. On 20 December 2026 the project owner reported running 0011 on the
Supabase project and instructed merging Phases 12 and 13 into `main`; the
results of the verification query and of `rls-tests.sql` on the project were
not reported, and the manual acceptance checklist has not been completed.
Phase 13 added no migration. Phase 13B added no migration either; it was built
on synthetic files that follow the documented Pupil Cloud headers, and has not
been tested on a genuine export (`docs/acceptance-phase13b.md`). Phase 14
added persistent analysis runs, controlled exports and migration 0012, built
on synthetic data, mocks and a local PostgreSQL only (`docs/supabase-setup.md`,
section 19; acceptance checklist `docs/acceptance-phase14.md`). A configured
build of Phase 14 reads the eight `analysis_*` tables and
`studies.analysis_exports_enabled` and cannot sign in to a study before 0012
has run. The export switch stays off in every study until the team turns it on
by hand after an explicit decision. Phase 15 added no migration, no Edge
Function and no Content-Security-Policy change; it was built on synthetic
files. On 20 December 2026 the project owner reported running 0012 on the
Supabase project and instructed merging Phases 13B, 14 and 15 into `main`; the
results of the verification query and of `rls-tests.sql` on the project were
not reported, and the manual acceptance checklists of Phases 13B, 14 and 15
have not been completed. Phase 16 added the AOI editor, the local AOI
comparison and migration 0013, built on synthetic images, mocks and a local
PostgreSQL only (`docs/supabase-setup.md`, section 20; acceptance checklist
`docs/acceptance-phase16.md`). A configured build of Phase 16 reads
`aoi_sets` and cannot load the study before 0013 has run. On 20 December 2026
the project owner reported running 0013 on the Supabase project and instructed
merging Phase 16 into `main`; the results of the verification query and of
`rls-tests.sql` on the project were not reported, and the manual acceptance
checklist of Phase 16 has not been completed. Phase 17 added no migration, no Edge Function
change and no backup version; it changes what the interface offers and
derives, on synthetic data only (acceptance checklist
`docs/acceptance-phase17.md`). On 21 December 2026 the project owner
instructed merging Phase 17 into `main`; the manual acceptance checklist of
Phase 17 has not been completed. Phase 18A added the Edge Function
`pupil-data-diagnostics` and no migration; it has not been deployed or run
against a live account (`docs/phase-18a-deployment.md`; acceptance checklist
`docs/acceptance-phase18a.md`). Phase 18B added the measurement source and
migration 0014, built on synthetic data, mocks and a local PostgreSQL only
(`docs/phase-18b-deployment.md`; acceptance checklist
`docs/acceptance-phase18b.md`). A configured build of
Phase 18B cannot load the study before 0014 has run, and an older build cannot
create runs or save section decisions after it. On 23 December 2026 the project
owner reported that 0014 was applied and verified on the Supabase project and
instructed merging Phase 18B into `main`; it was merged and published the same
day. The individual results of the verification queries and of `rls-tests.sql`
on the project were not reported, and the manual acceptance checklist of Phase
18B, including the coordinate validation on a genuine export (part 3), has not
been reported as completed. Phase 18C added migration 0015 and three private
buckets (`docs/phase-18c-deployment.md`; acceptance checklist
`docs/acceptance-phase18c.md`). On 23 December 2026 the project owner reported
running 0015 on the Supabase project and instructed merging Phase 18C into `main`;
the results of the verification queries and of `rls-tests.sql` on the project were
not reported, and the live Storage access checks (part 2) have not been reported as
completed. A build of Phase 18C loads
the study without 0015 and shows storage as not set up; an older build keeps
working after it. Phase 18D added three Edge Functions,
an optional secret and migration 0016 (`docs/phase-18d-deployment.md`; acceptance
checklist `docs/acceptance-phase18d.md`); the project owner reported on 25 December 2026
that 0016 was run on the Supabase project. On 26 December 2026 they reported
that the three functions were deployed; the acceptance results were not reported, and
no address was reported as tried on a live account. A build of Phase 18D loads the study without 0016; an older
build cannot read the file registry once a file of a new kind is stored. The current
`rls-tests.sql` assumes all twenty-two migrations. Phase 18E was built on the Phase 18D branch,
and added migration 0017 (`docs/phase-18e-deployment.md`; acceptance
checklist `docs/acceptance-phase18e.md`), which the project owner reported on 25 December 2026 as run
on the Supabase project. On the project owner's instruction both phases were merged into `main` and
published on 24 December 2026. The results of the verification queries and of `rls-tests.sql` on the
project were not reported, and the manual acceptance checklists have not been reported as completed.
A build of Phase 18E
loads the study without 0017 and can not record an observation export before it; an older build
can not load a study once such an export was recorded. Phase 18F added migration 0018, one Edge Function and one
optional secret (`docs/phase-18f-deployment.md`; acceptance checklist `docs/acceptance-phase18f.md`), of
which the project owner reported on 26 December 2026 that 0018 was run on the Supabase project (verification results not
reported); deployment of the function was not reported. The project owner decided to stay on the Free Supabase plan, whose limits
(50 MB per file, 1 GB in total) probably do not fit scene videos, so video copying stays unused. It revises two rules (a temporary address, `media-src`); on 25 December 2026 the
project owner approved both and instructed merging Phase 18F into `main`, and reported that the lab gave its approval (its terms were
not reported). Both switches stay off until the team turns them on. A build of Phase 18F loads the study without 0018.
Phase 19A added migration 0019 and one private bucket (`docs/phase-19a-deployment.md`; acceptance checklist
`docs/acceptance-phase19a.md`). On 26 December 2026 the project owner reported running 0019 on the Supabase project and
instructed merging Phase 19A into `main`; the results of the verification query and of `rls-tests.sql` on the project were not
reported, and the live access checks (part 2) have not been reported as completed. A build of
Phase 19A loads the study without 0019, storing the images but no original ZIP; an older build keeps working after it.

Phase 19B added one Edge Function and one secret (`docs/phase-19b-deployment.md`; acceptance checklist
`docs/acceptance-phase19b.md`); neither was reported as deployed or set. A build of Phase 19B works without them and
explains that the function is not installed. On 27 December 2026 the project owner instructed merging it into `main`, and it was
published the same day. Phase 20A was started on the same instruction, on a development branch; on 28 December 2026
the project owner instructed merging it into `main` and publishing it. Its acceptance checklist has not been reported as completed.

Phase 21A added migration 0020 (`docs/phase-21a-deployment.md`; acceptance checklist `docs/acceptance-phase21a.md`). On 28 December
2026 the project owner reported running 0020 on the Supabase project and instructed merging Phase 21A into `main`; the results of
the verification query and of `rls-tests.sql` on the project were not reported, and the acceptance checklist has not been
reported as completed. A build of Phase 21A loads the study without 0020 and then offers no spread decision
or operational export; an older build keeps working after it.

Phase 21B added migration 0021 (`docs/phase-21b-deployment.md`; acceptance checklist `docs/acceptance-phase21b.md`), not
reported as run. It is on a development branch and was not merged. A build of Phase 21B loads the study without 0021 and then
offers no structure or decision; an older build keeps working after it.

Phase 22A was built on the Phase 21B branch and added migration 0022 and an updated `pupil-enrichment-import`
(`docs/phase-22a-deployment.md`; acceptance checklist `docs/acceptance-phase22a.md`); neither was reported as run or deployed, and
it was not merged. 0021 runs before 0022, and the site is published before the function: an older build refuses a
list of more than 200 enrichments. A build of Phase 22A loads the study without 0022 and then offers the manual import only.

**Review status (19 December 2026, updated).** Earlier the same day this file
recorded that the security and ethics review had not been confirmed. The
project owner has since reported a final approval by the head of the lab to
make the interface live and working with real research data. The repository
holds no copy of the approval; institutional approvals that apply to the study
remain the responsibility of the research team. Accordingly:

- the published site may be a configured build (the two repository variables
  set), and real research data may be stored in the Supabase project, in a
  study classified `study` only;
- the live Pupil Cloud integration may be enabled (`PUPIL_INTEGRATION_ENABLED`
  is `true`, the Pupil Labs token is entered as an Edge Function secret only);
- **the one restriction of the approval is binding: the system must never
  delete, modify or otherwise harm the original recordings in Pupil Cloud.**
  It holds because the browser never calls Pupil Cloud (the
  Content-Security-Policy allows only the site and the Supabase project), the
  token exists only in the Edge Function secrets, every Pupil Cloud request is
  a `GET` (`fetchJson`, `supabase/functions/_shared/boundedFetch.ts`), and
  `scripts/edge-functions.test.mjs` fails on any `PUT`, `PATCH` or `DELETE`
  method or any write call other than `save_study_changes`. Keep it that way,
  and create the token in an account with the lowest workspace role that can
  read (Viewer, `docs/pupil-edge-functions-setup.md`, section ה);
- no code, migration, function or script changes a study's `data_origin`
  (the database refuses it through the API, `private.guard_study`, test 618 in
  `rls-tests.sql`); reclassifying a study is a manual step of the team;
- everything else stands: no real data in the repository, tests, fixtures,
  screenshots, commit messages, issues or conversations with AI assistants;
  development and tests on synthetic data and mocked responses only (see
  "Developing without real data" below); manual deployment of SQL and Edge
  Functions.

**Research files (23 December 2026).** The project owner authorised storing research
materials in the existing Supabase project, on condition that they are copies and that
nothing is deleted from Pupil Cloud. The storage switches stay off until the team
turns them on by hand after the live access checks. Upgrading a subscription and
storing scene videos need separate decisions. On 25 December 2026 the project owner asked to build
Phase 18F on synthetic data, switched off; copying real videos still needs the decisions listed in
`docs/scene-video-storage.md`. On 26 December 2026 the project owner authorised storing book reference images and the
original ZIP packages of validated books; no other archive is covered.

Merging a phase into `main` still requires an explicit instruction. A
configured build of Phase 10A may be published only after migration 0007 has
run: the 10A build cannot load the study without it, and a Phase 9C build
cannot update recordings once it has run.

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
- Phase 7: the researcher code as the displayed name, no password reset in the
  application, sign-in again after every reload, and no export or backup of
  database data (see `docs/authentication.md`).
- Phase 8: one CDI-III questionnaire per child (not enforced by the database),
  archiving of tasks, sessions and questionnaires from the interface, and
  whether a periodic background refresh is wanted (see `docs/shared-data.md`).
- Phase 9B: the new quality flags, the definition of a missing expected
  recording, uniqueness of the Pupil Cloud identifier, the status given to a
  synchronised reference, the 1-second duration tolerance and the study label
  (see `docs/pupil-cloud-integration.md`).
- Phase 9C: the project `daniel test` as the research scope (by UUID, with an
  exact name check), the connection test for administrators only, and
  migration 0006 excluding archived references and ignoring letter case (see
  `docs/pupil-cloud-api.md`, section 6).
- Phase 10A: a wearer name is read as a participant code only if it contains a
  digit; a session created from recordings is `completed` with participation
  `unknown`; the 2,000-recording limit; discovery and synchronisation times kept
  in memory only; researchers (not only administrators) may discover and import
  (see `docs/pupil-cloud-integration.md`, section 9).
- Classification review (Phase 10B.1): the four review statuses, the
  2-second duration tolerance of the local video, keeping unreviewed 10A
  classifications as `pending` with their condition, removing the condition
  when a verified clip is reopened, linking a condition automatically only on
  an exact book and language match, and whether a test clip should also be
  archived (see `docs/data-model.md`, open question 29).
- CSV completion (Phase 10A): sex `unknown` treated as empty, age and books
  completed only for a child with exactly one session, and the questionnaire
  rule (see `docs/data-model.md`, open question 27).
- Page-turn coding (Phase 11): convention version 1 (left to right = 1), coding
  the fictional-script condition only, several active codings left undecided,
  millisecond event times from the start of the recording, the signed-in
  researcher as the default coder, and no eligibility rule (see
  `docs/data-model.md`, open question 28).
- H3 observation and adjudication (Phase 10C): convention version 2, an
  unknown start or presentation and every version 1 coding as flags, the
  exclusion of withdrawn children, video-time differences not counted as a
  conflict, the reason codes, the convention version kept out of
  `H3_Binomial_Test.csv`, the byte order mark and text identifiers in JASP
  (not verified), and the demo reviewer `RA-01` (see `docs/data-model.md`,
  open question 30).
- Stimulus library and spread timeline (Phase 12): the `index.csv` format, the
  provisional archive and image limits, PNG only, a fixed edition structure,
  who may correct a segment marked by someone else, overlap as a warning, and
  the verified timebase mapping a gaze join will require (see
  `docs/data-model.md`, open question 31).
- Gaze import (Phase 13): the real headers and values of the Pupil Cloud
  exports (not verified), how missing mapping and off-book gaze are recorded,
  the file limits, whether a reconciliation mismatch or an unverified
  classification should block approval, and whether gaze data should be
  stored in the database (see `docs/data-model.md`, open question 32).
- Print attention and exports (Phase 13): which CDI-III field is the
  expressive vocabulary raw score and its protocol (H2 stays empty until
  confirmed on the page), the session choice when a child has data from more
  than one, the exclusion of withdrawn children, the provenance columns, the
  12-decimal rounding of ratios, and JASP's handling of the byte order mark
  and text identifiers (see `docs/data-model.md`, open question 33).
- Native Pupil Cloud import (Phase 13B): compatibility with the pilot's
  exports (not tested), the columns of `sections.csv`, whether `false` with
  empty coordinates means no mapping, the duration tolerances, AOI rows of a
  fixation in two AOIs with one label, repeated section IDs between
  enrichments, the archive layout, the default reading of page-number and
  whole-page AOIs, `other_page` only when a section has AOI rows, reviving an
  approval when an earlier interpretation is restored, and the file limits
  (see `docs/data-model.md`, open question 34).
- Persistent analysis runs and controlled exports (Phase 14): whether saved
  totals may count without the files (`stored`), whether a change outside a
  section should also outdate it, the run code format, who may withdraw
  another member's approval, the rejection reason codes, `analysis_id` in the
  hypothesis files, the format of `Recording_Metrics.csv` and
  `Spread_Metrics.csv`, and who decides to turn the export switch on (see
  `docs/data-model.md`, open question 35).
- Scene video from an export folder (Phase 15): the content match replacing
  the manual confirmation, the two-second tolerance for the `info.json`
  duration, the confirmation asked for one section of a split recording, the
  nominal 1/30 s frame step, and the download format verified against the
  documentation only (see `docs/data-model.md`, open question 36).
- Visual AOI definitions (Phase 16): the five categories, whether an approved
  version should be required before a section of that image counts, whether
  local classification should ever replace the Pupil assignment, the boundary
  rule, whole-pixel vertices, who may approve (today also the member who
  drew the version), the origin of the export's pixel coordinates (assumed
  top-left, not documented), EXIF orientation, comparing a JPEG export image
  with a PNG library image by dimensions, and the provisional limits (see
  `docs/data-model.md`, open question 37).
- Data entry (Phase 17): joining a later recording to the child's one
  experiment with a flag, proposing a new experiment only on the earliest
  date, the earliest recording's local date as the experiment date, keeping
  older two-session and scheduled or cancelled records as findings, whether
  `status` and `registeredOn` should eventually leave the schema, and the
  `registered` status the synchronisation still sets (see
  `docs/data-model.md`, open question 38).
- Local measurement (Phase 18B): the coordinate origin on a genuine export, EXIF
  rotation, images of equal dimensions with different content, two opposite
  quadrants as the minimum, `ignore` and `outside_all_aois` outside the
  denominator, separation of roles, and whether a low mapped share should block
  (see `docs/data-model.md`, open question 40).
- Stored research files (Phase 18C): retention and withdrawal, viewers seeing
  book pages, storing `gaze.csv`, refusing a whole file for one unknown recording,
  invalidation by a replaced export, downloads to the device, the meaning of
  "ready for export", capacity and video (see `docs/data-model.md`, open
  question 41).
- Data acquisition (Phase 18D): permission to use the enrichment addresses, whether
  `exclude=scene_video` works, names inside event and recording names, who may pull,
  and the limits (see `docs/data-model.md`, open question 42).
- Fixation explorer (Phase 18E): the heatmap kernel, the scanpath gap, who may export exploratory
  files, partial approved exports, 19-digit integers in JASP and the limit on a tablet (see
  `docs/data-model.md`, open question 43).
- Private scene videos (Phase 18F): consent, retention and withdrawal, who may watch, the plan, the
  temporary address and time zero of the gaze layer (see `docs/data-model.md`, open question 44).
- Book library (Phase 19A): copyright of full scans, keeping originals when space is short, viewers, retention of
  archived packages and the limits (see `docs/data-model.md`, open question 45).
- Watching without a copy (Phase 19B): time zero, real sizes, and mapping without an enrichment (see
  `docs/data-model.md`, open question 46).
- Experimental mapping (Phase 20A): accuracy on real recordings, the acceptable difference from Pupil Cloud and time zero (see
  `docs/data-model.md`, open question 47).
- Research data coverage (Phase 21A): who documents presentation and from what source, the reason codes, and whether a child with
  partial coverage is analysed (see `docs/data-model.md`, open question 48).
- Research data integrity (Phase 21B): fixations across a visit boundary, cover and endpaper sections in the ratio, who decides
  that a visit was fully measured, and which findings stop an export (see `docs/data-model.md`, open question 49).
- Enrichment collection (Phase 22A): permission for the addresses, real processing states, when to collect, and who approves a
  reference image (see `docs/data-model.md`, open question 50).
- Data pipeline (Phase 18A): the agreement threshold, and whether fixation data may be downloaded through the
  server once Pupil Labs confirms the export address (see
  `docs/data-model.md`, open question 39).
- Research analysis: the open questions in
  `docs/research-analysis-specification.md`, section 9 (`PA_mean` with one
  condition missing, valid fixations, approved spreads, the CDI-III expressive
  score, H3 eligibility, inter-rater reliability, JASP handling of identifiers).

The complete list is in `docs/data-model.md`.
