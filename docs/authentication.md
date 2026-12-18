# Authentication and study access (Phase 7)

This document describes how the application signs researchers in, decides which
study they may see, and keeps research data out of persistent browser storage.
The database it relies on is described in [`database-schema.md`](database-schema.md);
the manual setup steps (Hebrew) are in [`supabase-setup.md`](supabase-setup.md),
section 10.

> **Status.** Implemented on a development branch for review. The database may
> hold synthetic data only (`studies.data_origin = 'synthetic'`) until the
> security and ethics review required by `CLAUDE.md` has approved real data.
> Since Phase 8, researchers and administrators also write to the database
> ([`shared-data.md`](shared-data.md)); writing from the published site requires
> the same review.

## 1. Application modes

The mode is decided once, in `src/main.tsx`, from two build-time values.

| Build configuration | Mode | What the user sees |
| ------------------- | ---- | ------------------ |
| Neither variable set | `demo_only` | The demonstration app as before: synthetic data in memory, no sign-in. Supabase code is not part of the build at all. |
| Both variables set and valid | `database` | The sign-in screen. After sign-in and a successful membership check, the authorized study's data, editable according to the role (section 6). An isolated demo can be opened explicitly from the sign-in screen. |
| One variable missing, or a value invalid | — | **The build fails** (`vite.config.ts`). If such a bundle were produced anyway, the app shows a configuration error and nothing else (`configuration_error`). |

The application never switches to demonstration data on its own. Demo data
appears only in a demo-only build, or after the user chooses "המשך במצב הדגמה" on
the sign-in screen; it is then labelled as demo data in the header and on every
page, and it uses a separate in-memory repository that never contacts the database.

## 2. Configuration

Only two variables are read, both from the build environment:

| Variable | Value |
| -------- | ----- |
| `VITE_SUPABASE_URL` | The project URL, `https://<project-ref>.supabase.co`. https only (plain http is accepted for `localhost` during development); no path, query or credentials. |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | The project's **publishable** key, `sb_publishable_…`. |

In GitHub they are **repository variables** (Settings → Secrets and variables →
Actions → Variables), passed to the build step of `.github/workflows/pages.yml`
through the `vars` context. They are not secrets: the publishable key is designed
to be shipped to browsers, and its access is limited by Row Level Security.
Because variable values are printed in workflow logs, a secret must never be
stored in one.

`src/utils/supabaseConfig.ts` validates the values, both at build time and again
in the browser:

- a secret key (`sb_secret_…`) is refused, with an instruction to rotate it;
- a legacy JWT key (`anon` or `service_role`, `eyJ…`) is refused – the two cannot
  be told apart without decoding, and `service_role` bypasses every policy;
- anything that is not a publishable key is refused;
- the URL must be an origin only.

The values are embedded as two `define` constants (`__SUPABASE_URL__`,
`__SUPABASE_PUBLISHABLE_KEY__`). `import.meta.env` is not used for them, so no
other environment variable can reach the bundle. `envDir: false` and the
`READING_LAB_PUBLIC_` prefix are unchanged.

**Never** place a service-role key, secret key, database password, connection
string or Pupil Labs token in these variables, in the repository, or in a chat.

## 3. Content-Security-Policy and build validation

`src/utils/contentSecurityPolicy.ts` builds the policy that `vite.config.ts`
injects into `index.html`. All directives are unchanged from earlier phases except
`connect-src`, which adds the configured project origin – and nothing else – when
a project is configured:

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data:; font-src 'self'; connect-src 'self' https://<project-ref>.supabase.co;
object-src 'none'; base-uri 'self'; form-action 'none'
```

`scripts/validate-dist.mjs` (run in CI before anything is uploaded) additionally:

- rejects Supabase secret keys, Supabase personal access tokens, PostgreSQL
  connection strings with a password, and any JWT whose payload has the role
  `service_role` (on top of the existing rule that rejects every JWT);
- parses the policy in `index.html` and fails if scripts are allowed from anywhere
  but `'self'`, if `'unsafe-eval'` or a wildcard appears, if `connect-src` allows
  any source other than `'self'` and the configured origin, or if the configured
  origin is missing. It reads the expected origin from `VITE_SUPABASE_URL`, so a
  demo-only build must allow `'self'` only.

## 4. Sign-in and access decision

```
initializing ─► signed_out ──sign-in──► resolving ─┬─► authorized (one active membership)
                   ▲    │                           ├─► choosing  (several) ──choose──► authorized
                   │    └──demo (explicit)──► demo  ├─► unauthorized (none, suspended, anonymous)
                   │                                └─► access_check_failed (network) ──retry──┘
                   └──────── sign-out / session expired / access lost ◄─────────────────────────
```

- **Email and password only** (`signInWithPassword`). There is no registration,
  no magic link, no OAuth and no password reset in the application. Accounts are
  created manually by the project administrator (see `supabase-setup.md`).
- **Authentication alone grants nothing.** After sign-in, the app reads the user's
  own `study_members` rows and the `studies` rows that Row Level Security lets
  them read. `resolveStudyAccess` (`src/services/studyAccess.ts`) authorizes only
  an *active* membership in a study the database returned. Anonymous users are
  never authorized. With several studies the user chooses; the app never picks.
- **Generic failure messages.** Wrong password, unknown user, unconfirmed or
  blocked account all show the same message. Rate limiting, network failure and
  server errors have their own messages, none of which reveal whether an account
  exists.
- The email address is used for the sign-in request only; it is not kept in
  application state, shown, logged or placed in the URL.

### Display name

The database deliberately stores no names (`profiles` has no name or email
column). The header and settings therefore identify the signed-in researcher by
their **researcher code** (`study_members.researcher_code`, for example `RA-01`),
together with the study name and the role label (מנהל מחקר / חוקר / צופה). This is
a provisional decision for the research team to confirm.

## 5. Sessions and data in memory

- The client is created with `persistSession: false`, `autoRefreshToken: true`
  and `detectSessionInUrl: false` (`src/repositories/createSupabaseServices.ts`).
  The session lives in memory only: a refresh or a new tab requires signing in
  again, and a token in the URL is never accepted.
- Research data is held only in React state inside `ResearchApp`. `AuthGate`
  mounts a new `ResearchApp` for every sign-in (`sessionKey`), so data, undo
  history, filters and the selected participant of a previous session cannot
  survive.
- **Sign-out** first removes the research interface and disposes the repository,
  then calls `signOut({ scope: 'local' })`. The local session is cleared even if
  the network request fails.
- **Switching study.** A user with several active memberships can choose another
  study from the settings page ("החלפת מחקר"). The research interface is removed
  and the repository disposed before access is resolved again, so no record of
  the previous study remains in memory. Unsaved form content triggers a
  confirmation first, as for sign-out.
- **Expired session.** When the library ends the session (for example a refresh
  token is rejected), when the authentication server rejects the token during a
  re-check, or when the Data API answers 401, the data is cleared and the sign-in
  screen explains that the session expired.
- **Revoked or changed access.** Before every data load the repository re-reads
  the membership by its identifier and requires it to be active with the same
  role. The app also re-checks the user and the membership every five minutes and
  whenever the tab becomes visible again. If the membership was suspended, the
  study is no longer readable, or the role changed, the data is cleared and access
  is resolved again (which may lead to the unauthorized screen, or to a fresh
  workspace with the new role). A 403 from the Data API has the same effect.
- **Network failures** never end access silently and never fall back to demo
  data: the page shows an error with a retry button.

### Known library behaviour: storage probe

When the Supabase client module loads, `@supabase/auth-js` (2.120.1) checks
whether `localStorage` is writable: it writes a random key (`lswt-…`) and removes
it immediately, and reads one debug flag. No session or research data is stored.
The probe happens only in configured builds, because the module is loaded lazily
and only when a project is configured. The session itself is never written to
browser storage (verified in `src/tests/supabaseClientStorage.test.ts` and in a
browser check of the production build).

## 6. Reading study data

`SupabaseStudyRepository` implements the existing `StudyRepository` interface
over the Data API:

- explicit column lists only (`COLUMNS` in `src/repositories/supabaseRows.ts`),
  every query filtered by the authorized `study_id`;
- keyset pagination by `id` until an empty page, so the Data API's row limit can
  never truncate a table silently;
- every row validated against a closed vocabulary with Zod. An unknown value makes
  the load fail; nothing is corrected, defaulted or dropped, and error messages
  never quote values;
- mapping to the application model is documented in
  [`database-schema.md`](database-schema.md#mapping-to-the-application-model).

**Writing (Phase 8).** Researchers and administrators create and update records
through `save()`, which sends one transaction per user action to the database
function `public.save_study_changes`, with the version every edit was based on.
Viewers, and every member of an archived study, read only; archiving is reserved
for administrators. The interface follows `useCapabilities()`; the database
enforces the same rules independently. The repository has no operation that
replaces or empties the study. Details: [`shared-data.md`](shared-data.md).

## 7. Code map

| Path | Role |
| ---- | ---- |
| `src/utils/supabaseConfig.ts` | Validates the two variables |
| `src/utils/contentSecurityPolicy.ts` | Builds the policy |
| `src/repositories/AuthRepository.ts` | Interface for sign-in, memberships and sign-out |
| `src/repositories/SupabaseAuthRepository.ts` | Supabase implementation |
| `src/repositories/SupabaseStudyRepository.ts` | Study repository: reads, versioned saves, targeted re-reads |
| `src/repositories/supabaseRows.ts` | Column lists, row schemas, mapping |
| `src/repositories/supabaseWrites.ts` | Translates write operations into the database function's change set |
| `src/services/capabilities.ts` | What a role may do in the interface |
| `src/components/sync/` | Connection state, last synchronisation, refresh, save feedback |
| `src/repositories/createSupabaseServices.ts` | Creates the client (lazy-loaded) |
| `src/services/studyAccess.ts` | The access decision (pure) |
| `src/components/auth/` | `AuthProvider`, `AuthGate` and the screens |
| `src/hooks/useAuth.ts`, `useWorkspace.ts` | Auth state; demo or database workspace; `useCapabilities()`, `useCanEdit()` |
| `src/ResearchApp.tsx` | The research interface, mounted per session |

## 8. Tests

All tests use mocks; none contacts a network or a database.

- `supabaseConfig.test.ts` – variables, refused keys, the policy.
- `studyAccess.test.ts` – access decision.
- `supabaseRepositories.test.ts` – mapping, pagination, column lists, 401/403,
  suspended membership, sign-in error mapping.
- `supabaseWrites.test.ts`, `versionedWrites.test.ts` – the change set sent to the
  database function, identifier translation, error classification, conflicts,
  targeted re-reads; versioned saves in the in-memory repository.
- `sharedEditing.test.tsx` – roles in the interface, connection states, refresh,
  conflicts between two researchers, retained form content, duplicate submissions,
  import into the database.
- `supabaseClientOptions.test.ts`, `supabaseClientStorage.test.ts` – client options;
  no storage, cookie or request without sign-in.
- `auth.test.tsx` – successful and failed sign-in, validation, loading state, no
  membership, suspended and anonymous users, expired session, revoked access,
  sign-out, clearing data on sign-out, no demo fallback, the viewer's read-only
  interface, missing configuration, no storage or console output.
- `scripts/validate-dist.test.mjs` – privileged keys and the policy check.

## 9. Open decisions

- Researcher code as display name (above).
- The open decisions of shared editing (questionnaire uniqueness, archiving of
  tasks and sessions, background refresh): [`shared-data.md`](shared-data.md#11-open-decisions).
- Password reset and account recovery: done by the project administrator in
  Supabase for now; there is no flow in the application.
- Whether to keep the session across page reloads (would require browser storage,
  which the current privacy rules forbid).
- Whether CSV export and JSON backup of database data should ever be offered.
