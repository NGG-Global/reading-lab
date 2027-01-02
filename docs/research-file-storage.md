# Research file storage (Phase 18C)

How copies of research materials are kept in the study's private Supabase
Storage, and the rules that apply to them. The database part is
`supabase/migrations/0015_research_file_storage.sql`; the deployment guide
(Hebrew) is [`phase-18c-deployment.md`](phase-18c-deployment.md).

**Status.** On 23 December 2026 the project owner authorised storing copies of the
necessary research materials in the existing Supabase project, on condition that
nothing in Pupil Cloud is deleted or changed. The feature was developed on
synthetic files, mocks and a local PostgreSQL only. The local database has a
stand-in for the `storage` schema: **the tests do not prove how Supabase Storage
enforces the policies on the live project.** That is checked by hand
(`acceptance-phase18c.md`, part 2). Every storage switch is off until an
administrator turns it on in the SQL Editor.

## What is stored

| Bucket (private) | Contents | Switch in `studies` |
| ---------------- | -------- | ------------------- |
| `study-stimuli` | Reference images of the stimulus library (PNG) | `stimulus_storage_enabled` |
| `study-enrichments` | Files of one enrichment export: `fixations.csv`, `aoi_fixations.csv`, `aoi_metrics.csv`, `sections.csv`, `gaze.csv`, the reference image | `enrichment_storage_enabled` |
| `study-eye-tracking` | `fixations.csv` and `gaze.csv` of a raw recording export (Timeseries Data) | `eye_tracking_storage_enabled` |

Scene videos are kept apart, in `study-recordings` (see "Scene videos" below).

The original ZIP packages of books are kept in `study-book-packages` (see "The book library" below).

Never stored: any other ZIP archive, files that were not chosen, `info.json`,
video, audio, eye images, and the original file, folder, recording or
enrichment names.

## The registry

- `research_files` – one row per file: kind, SHA-256, size, MIME type, source,
  version, the file it replaces, the reference image, the mapper, row count,
  image size, and three separate statuses (upload, validation, processing).
- `research_file_recordings` – the recordings whose data the file holds. A
  file with fixations or gaze is not confirmed without at least one. The
  participant and session follow from the recording and are not duplicated.
- `research_enrichments` – one row per stored export: its identifier
  (`group_sha256`, the same as in analysis runs), the hashes it is computed
  from, and the hashes of the stored files.

The object path is `<study id>/<file id>`, set by the database. It says nothing
about the content, the child or the original name. All writes go through
`public.save_study_changes`; the bytes are sent to Storage directly.

The registry is read separately from the study dataset
(`ResearchFileGateway`). It is not part of the JSON backup, and if it cannot be
read (for example before migration 0015) the rest of the application works.

### Statuses

| Column | Values |
| ------ | ------ |
| `upload_status` | `reserved` (registered, arrival not confirmed), `stored` (the database found the object with the registered size), `failed` (given up; final), `missing` (no longer in the bucket) |
| `validation_status` | `valid` (structure checked), `unverified` (headers and identifiers only), `invalid` (a download did not match the hash) |
| `processing_status` | `processed` (used by the application), `not_processed` (kept for a later phase), `failed` |

"Superseded" is derived: a file or export is superseded when an active stored
one replaces it.

### Storing a file

1. The bytes are hashed again and compared with the hash from the check.
2. If the study holds an active copy of the same kind and hash, nothing is sent.
3. A row is reserved, the bytes are uploaded without `upsert`, and the database
   confirms the object and its size.

Two researchers storing the same content at once end with one row: the unique
index refuses the second reservation and the application continues with the
first. An existing object is never overwritten.

### Recovery

| State | What happens |
| ----- | ------------ |
| Upload interrupted | The row stays `reserved`. Choosing the same content again completes the same row. The file center can also settle it without the file: it is confirmed if the object arrived, and otherwise marked `failed` |
| Confirmation lost | The next attempt finds the object ("already exists") and only confirms |
| Object missing | A failed download marks the row `missing`; the same content can be stored again |
| Content differs | Every download is hashed. A difference marks the row `invalid`, the content is not used, and the content can be stored again |

The server checks existence and size. **It does not check the hash**; the
application does, on every download.

## Access

| | Administrator | Researcher | Viewer | Not a member |
| --- | --- | --- | --- | --- |
| Book reference images | read, store, archive | read, store | read | – |
| Enrichment and eye tracking files | read, store, archive | read, store | – | – |
| Archived study | read | read | book images | – |
| Delete or overwrite an object | no | no | no | no |

- Row Level Security applies to the three tables and to `storage.objects`. The
  object policies look the file up in the registry: an upload needs a reserved
  row of the caller's study with the switch on; a read needs a stored row.
- There is no `update` or `delete` policy, no public bucket and no signed URL.
  Files are downloaded with the member's own session.
- The switches are refused through the API and changed in the SQL Editor only.
- Audit entries name the changed columns, never values.

## Replacing a file or an export

A replacement is a new row with the next version number. The replaced row and
its bytes stay. Analysis approvals given on a replaced export stop counting and
are shown as outdated until they are approved on the new export; the saved
records are not changed.

## Retention, archiving, withdrawal and deletion

These are procedures for the copies in Supabase only. **Nothing here is ever done
in Pupil Cloud.** The retention period and the handling of a withdrawal are
decisions of the research team under its approvals; none is built in.

- **Archiving** (administrator, in the application) removes a file or export from
  use. The bytes stay and still take up space.
- **Withdrawal** of a child does not delete files. The child is excluded from the
  analysis as before. If the consent form requires deletion, follow the procedure
  below for the files linked to the child's recordings. A file may hold several
  children: then it must be replaced by an export without that child first.
- **Authorised deletion** is manual, by a project administrator, after a
  written decision: archive the files, list their paths with the query in the
  deployment guide, delete the objects in the Dashboard (Storage) or through the
  Storage API, and mark the rows `missing`. Do not delete rows of
  `storage.objects` with SQL: Supabase documents that this leaves the object in
  place ([delete objects](https://supabase.com/docs/guides/storage/management/delete-objects)).
  Deletion cannot be undone, and database backups do not include objects
  ([backups](https://supabase.com/docs/guides/platform/backups)).

Pupil Cloud and the team's own exports remain the source. Supabase holds copies.

## Capacity

Limits as documented on 23 December 2026; they change, so check them before
deciding: the Free plan includes 1 GB of storage and 5 GB of egress (plus 5 GB
cached), a file limit of 50 MB, no automatic backups, and pauses a project after
one week without activity ([pricing](https://supabase.com/pricing),
[file limits](https://supabase.com/docs/guides/storage/uploads/file-limits)).
Over the quota, Supabase documents that uploads and downloads are refused with 402
after a notice and a grace period whose length it does not state.

**The estimates below are calculations from assumed sizes, not measurements.**
Assumptions: gaze sampled at 200 Hz, about 170 bytes per CSV row, about three
fixations per second, 15 minutes of recording per child of which 8 are mapped to
the book, and 2–5 MB per reference image. Replace them with the sizes of one real
export before enabling a category.

| Material | Per unit | 60 children |
| -------- | -------- | ----------- |
| Reference images, 5 editions × 15 images | 2–5 MB each | 150–375 MB (once) |
| Mapped fixations, AOI files, sections | about 0.3–1 MB per child | 20–60 MB |
| Reference images inside exports | 1–5 MB per export | depends on the number of exports; identical images are stored once |
| Raw fixations | about 0.5 MB per child | 30 MB |
| Mapped `gaze.csv` | about 16 MB per child | about 1 GB |
| Raw `gaze.csv` | about 30 MB per child | about 1.8 GB |
| Scene video | not measured; likely the largest by far | outside the Free plan |

Conclusions:

- Reference images, mapped fixations, AOI files and raw fixations fit the Free
  plan on these assumptions. **Gaze files do not**, for a full study. The
  application therefore leaves `gaze.csv` unselected by default.
- At 2 MB a minute a raw `gaze.csv` reaches the 50 MB limit after about 25
  minutes of recording.
- Opening an edition downloads its images once per visit (30–75 MB on these
  assumptions). Images load only when an edition, the AOI editor or the spread
  timeline is opened, to keep egress low.

No plan is changed by the application or by this phase.

## Files pulled from Pupil Cloud (Phase 18D)

Four more kinds may be stored under the raw data switch: `raw_events`, `raw_blinks`,
`raw_saccades` and `scene_timestamps` (migration 0016). They come from the same export as
`raw_fixations` and are used in no calculation. A file pulled from the cloud takes the path
described above: hash, reservation, upload without overwriting, confirmation. The archive is
opened in the browser and discarded; camera intrinsics, video and unknown files in it are not
stored. `events.csv` holds event names and `sections.csv` may hold recording names, both as
typed in Pupil Cloud: the application neither shows nor filters them, so a file with a
person's name must not be stored.

A build older than 18D cannot read the registry once a file of a new kind is stored.

### Centralised collection (Phase 22A)

A collected export is stored by the same rules: mapped fixations, AOI files, sections and the reference image, each
content once. The archive and `gaze.csv` are not stored, although they pass through the download. Every changed
export stores another full version of its fixations; nothing is removed. Estimates: `phase-22a-enrichment-collection.md`,
section 7.

## Scene videos (Phase 18F)

Private copies of scene videos have a bucket, table, switch and function of their own, and are
off by default: [`scene-video-storage.md`](scene-video-storage.md). They are not part of this
registry or of the file center.

## The book library (Phase 19A)

On 26 December 2026 the project owner authorised storing book reference images **and the original
ZIP packages of validated books** in private Storage. No other archive is covered. The deployment
guide (Hebrew) is [`phase-19a-deployment.md`](phase-19a-deployment.md).

- **Images** follow the path above: one `stimulus_image` per PNG, unchanged bytes. An image with the
  same hash is stored once.
- **A package** (`book_packages`) records which image revisions were uploaded together, with a
  checksum over the ordered positions, kinds, labels and image hashes.
- **The original archive** is split into parts of 6 MiB, the size up to which Supabase
  recommends standard uploads, because a Free project limits a file to 50 MB. The manifest
  (`book_package_parts`) states the size and SHA-256 of every part and of the whole. A download is
  assembled and checked against both; a difference is refused.
- **Resumable (TUS) uploads are not used.** They continue a transfer; the documentation does not
  say that they exceed the file limit. An interrupted upload continues here at the first missing
  image or part, after the same package is chosen again.
- **Only checked content is kept** (`services/archivePurity.ts`). An archive with any file outside
  the index, hidden data between or after the entries, unknown extra fields or a comment is not
  stored. The images still are, and a clean ZIP is built from them on request. `Preview.jpg` is
  accepted only as a complete JPEG with nothing after its end.
- **A folder has no original.** Its ZIP is built from the stored PNG bytes and the index metadata:
  the images are identical, the file as a whole is not.
- **Several archives of one book** are read as one virtual folder only when the user declares them
  parts of one book.
- **Matching an edition** is by image hash. Identical images: the files are attached and no record
  changes. Changed images: a new revision only after an explicit choice; AOI versions, segments and
  saved decisions stay on the revision they were made on.
- **Access:** administrators and researchers upload and download; viewers see the images only;
  archiving is for administrators. A book may be downloaded to the device, unlike other stored files.
- **In the browser** images are loaded when shown, at most 200 MB are kept, and all are dropped on
  sign-out, session expiry, study switch and reload.
- **What is measured:** the sizes in the file center are the registered sizes of confirmed files.
  Reserved uploads are not included, and the total and free space of the project are not known here.

Keeping the original roughly doubles the space of a book, since PNG images barely compress. Five
books of 120 MB with their originals would pass the 1 GB of the Free plan (a calculation, not a
measurement); the original can be left out for each book.

## Design notes

- Standard uploads are used, on the project origin that the Content-Security-Policy
  already allows. Supabase accepts them up to the file limit and recommends
  resumable uploads above 6 MB; an interrupted upload here starts again from the
  first byte.
- The upload request is the one supabase-js sends, made with `XMLHttpRequest`
  because the library offers neither progress nor cancellation.
- The demo workspace uses the same code over an in-memory store: files stay in the
  browser and disappear on reload.
