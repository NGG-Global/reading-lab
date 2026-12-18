# Daniel Test – project guide

Guidance for anyone (human or AI assistant) working in this repository.
Read the **Privacy** section before changing anything.

## What this project is

Daniel Test (repository name: `reading-lab`) is a Hebrew-language research
management web application for a cognitive psychology team studying shared book reading and
visual attention in young children, using Pupil Labs eye tracking.

The project is developed incrementally. **Phase 1 (current)** is a frontend-only
shell: layout, navigation, an overview dashboard and read-only lists, all running
on clearly marked synthetic data held in memory.

## Tech stack

| Area      | Choice                                                        |
| --------- | ------------------------------------------------------------- |
| UI        | React 19, TypeScript (strict), Tailwind CSS 4                 |
| Build     | Vite 8                                                        |
| Routing   | React Router (`HashRouter` – required for GitHub Pages)       |
| Icons     | Lucide React                                                  |
| Charts    | Recharts (lazy-loaded)                                        |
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
    ui/             Generic primitives (Button, Card, Badge, Drawer, Popover, ...).
    workflow/       Stage markers, labels and legend shared by every screen.
    dashboard/      Overview widgets, coverage map and charts.
    participants/   Participants table, dyad details drawer, status badges.
  pages/          One component per route.
  utils/          Small pure helpers (dates, formatting, labels, seeded random).
  tests/          All tests and test helpers.
scripts/          Node scripts run in CI (build validation) and their tests.
```

Dependency direction: `pages → components → hooks → services → repositories → models`.
Lower layers never import from higher ones. `utils` may be used anywhere.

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

### Routing

Hash-based routes: `#/`, `#/participants`, `#/tasks`, `#/import-export`,
`#/settings`. Links from the dashboard's "דורש טיפול" list pass a filter key
(never a participant code) in router state, not in the URL. Dyad details open in
a drawer on the current page; no route identifies a participant. Navigation entries live in `src/components/layout/navigation.ts`;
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
   `src/services/demoData.ts` and identified by study codes only (`RL-C-014`).
   The `Participant` model deliberately has no name, contact or address fields.
3. **No persistence in the browser.** No `localStorage`, `sessionStorage`,
   `IndexedDB` or cookies. Data lives in memory and is gone on reload.
   Enforced by ESLint (`no-restricted-globals` / `no-restricted-properties`).
4. **No console output.** `no-console` is an error, so participant data cannot
   leak into logs.
5. **No participant information in URLs.** Routes identify pages, never people.
   When detail pages arrive, do not put anything beyond an opaque internal
   identifier in the hash, and review that decision with the team first.
6. **No external services.** No analytics, no telemetry, no external AI services,
   no font or script CDNs, no uploading of user files. The production build
   carries a Content-Security-Policy (`vite.config.ts`) that restricts every
   request to the site's own origin, and `scripts/validate-dist.mjs` blocks
   publication of data files, media, secrets and source maps.
7. **No Pupil Labs API integration and no API tokens** in this phase. Never
   commit secrets; `.env*` files are git-ignored.
8. **No data files in git.** `.gitignore` blocks common data formats (`*.csv`,
   `*.xlsx`, video). Synthetic fixtures belong in TypeScript source.

The UI always shows a demo-mode indicator in the header and a synthetic-data
notice on every page that displays records. Keep both until real data handling
has been designed and approved.

## Coding conventions

- TypeScript strict mode with `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`. No `any`; no non-null assertions.
- Function components and hooks only. Named exports (the lazy-loaded chart is the
  one default export, as `React.lazy` requires).
- One component per file; file name matches the component name.
- Use `import type` for type-only imports.
- Styling with Tailwind utilities. Design tokens (navy scale, canvas, line
  colours, font) are defined in `src/index.css` under `@theme`.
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
  appear only in the logo, the active-navigation dot, the caregiver connector,
  the loader and empty states. They are muted and carry no values, so they can
  never be mistaken for gaze data. Never draw synthetic gaze visualisations.
- **Workflow states** use one vocabulary everywhere (`StageState`): done,
  active, todo, issue, none – each with a distinct *shape* (`StageMarker`), not
  only a colour.
- Motion: 150–250ms, `ease-out-soft`; used for entering content, drawers,
  popovers and bar growth. Everything is disabled under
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
  values are obvious.
- UI behaviour is tested through `renderApp()` (`src/tests/renderApp.tsx`), which
  renders the full app over an in-memory repository. Use
  `setViewportWidth()` to exercise responsive behaviour.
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
| 2     | Participant management: detail view, add/edit forms, validation, search  | Planned |
| 3     | Sessions and recordings: scheduling, quality-review workflow, mapping    | Planned |
| 4     | Tasks: create, assign, update; links to participants and recordings      | Planned |
| 5     | Import and export (processed in the browser only)                        | Planned |
| 6     | Secure backend: authentication, authorisation, audit trail, real data    | Planned |
| 7     | Pupil Labs integration (server-side, tokens never in the frontend)       | Planned |

Phases 6 and 7 require a security and ethics review before any implementation.

### Open questions for the research team

These were decided provisionally in Phase 1 and should be confirmed:

- **"Registered participants"** counts individuals (children and accompanying
  caregivers). **"Participating children"** counts children who completed at
  least one session and have not withdrawn.
- **Mapping progress** is measured against recordings approved in quality review.
- One recording per completed session, one CDI-III questionnaire per child.
- The demo age range (30–37 months) and all demo distributions are arbitrary.
