# Reading Lab – מעבדת קריאה משותפת

A Hebrew-language (RTL) research management web application for a cognitive
psychology team studying shared book reading and visual attention in young
children with Pupil Labs eye tracking.

> **Demo mode.** This is Phase 1 of an incremental project. The application is
> frontend-only and runs entirely on synthetic, clearly marked demonstration
> data. It contains no real participant information and connects to no external
> service.

## What is included

- Hebrew RTL application shell: header, collapsible right-side navigation, and a
  drawer on small screens.
- Five sections: סקירה כללית, נבדקים, משימות, ייבוא וייצוא, הגדרות.
- Overview dashboard with six study metrics, a weekly sessions chart (with a
  table view) and a breakdown of recordings by processing stage.
- Read-only participant and task lists.
- A `StudyRepository` interface with an in-memory implementation, ready to be
  replaced by a secure backend.

## Requirements

- Node.js 22 or later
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
npm run lint    # ESLint, including the project's privacy rules
npm run test    # unit and component tests (Vitest)
npm run build   # TypeScript type-check followed by a production build
```

`npm run test:watch` runs the tests in watch mode during development.

The same three checks run in GitHub Actions on every push and pull request
(`.github/workflows/ci.yml`).

## Production build

```bash
npm run build     # output in dist/
npm run preview   # serve dist/ locally to check the production build
```

The production build includes a Content-Security-Policy that limits every
request to the site's own origin.

## Deployment to GitHub Pages

The app is a static site and is prepared for GitHub Pages:

- Routing is hash-based (`#/participants`), so no server rewrite rules are needed.
- Assets use relative paths (`base: './'`), so the build works under
  `https://<owner>.github.io/<repository>/` without further configuration.

### Automatic deployment

`.github/workflows/deploy.yml` builds and publishes the site whenever `main` is
updated, or on manual dispatch. One-time setup:

1. In the repository, open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Merge to `main` (or run the workflow manually from the **Actions** tab).

### Before publishing

To the best of our knowledge, a GitHub Pages site is publicly reachable even
when its repository is private, unless the organisation's plan provides access
control for Pages – please confirm this against your organisation's GitHub plan
before enabling Pages. The current build contains synthetic data only, so publishing it
discloses nothing sensitive. Review access settings again before any phase that
introduces real study data – such data must not be served from GitHub Pages.

## Project structure

```
src/
  models/         domain types
  repositories/   StudyRepository interface and in-memory implementation
  services/       pure business logic and the synthetic data generator
  hooks/          React hooks and context
  components/     reusable UI (layout, ui, dashboard)
  pages/          one component per route
  utils/          formatting, dates, labels
  tests/          tests and test helpers
```

See [CLAUDE.md](./CLAUDE.md) for architecture details, coding conventions,
privacy restrictions and the phased development plan.

## Privacy

- No real participant information or research data.
- No browser storage (`localStorage`, `IndexedDB`, cookies).
- No analytics, external AI services, or third-party requests.
- No Pupil Labs API integration and no API tokens in this phase.
- No participant information in URLs or console output.

These rules are enforced by lint rules, tests and the build's
Content-Security-Policy, and are described in full in `CLAUDE.md`.
