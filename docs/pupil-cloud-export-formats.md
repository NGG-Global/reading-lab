# Pupil Cloud enrichment exports – verified formats (Phase 13B)

This document records what the official Pupil Labs documentation says about
the files a Pupil Cloud enrichment download contains, as read on
**20 December 2026**, and how the analysis page (`#/analysis`) reads them. It
separates three levels of certainty:

| Level | Meaning |
| ----- | ------- |
| **Documented** | Stated on an official Pupil Labs documentation page listed in section 1, in the words quoted or paraphrased here. |
| **Inferred** | Not stated, but read from the documented descriptions. The application relies on it only where it says so below, and the acceptance guide checks it. |
| **Assumed / unknown** | Not documented. The application does not depend on it, or treats it as unverified and asks for an explicit decision. |

**Nothing here has been tested against a genuine export of the pilot.** No
file from the research project was opened during development, by people or by
an AI assistant. Compatibility with the pilot is unproven until the local
acceptance test in `docs/acceptance-phase13b.md` has been completed by the team.

## 1. Sources

All pages are on the official documentation site `docs.pupil-labs.com`
(product: Neon). They were fetched without an account. GitHub sources of the
documentation (`pupil-labs/pupil-docs`) could not be read from the development
environment and were not used.

| Topic | Address |
| ----- | ------- |
| Enrichments and sections | `https://docs.pupil-labs.com/neon/pupil-cloud/enrichments/` |
| Reference Image Mapper – export format | `https://docs.pupil-labs.com/neon/pupil-cloud/enrichments/reference-image-mapper/#export-format` |
| Auto Image Mapper – export format | `https://docs.pupil-labs.com/neon/pupil-cloud/enrichments/auto-image-mapper/` |
| Marker Mapper – export format | `https://docs.pupil-labs.com/neon/pupil-cloud/enrichments/marker-mapper/` |
| Manual Mapper – export format | `https://docs.pupil-labs.com/neon/pupil-cloud/enrichments/manual-mapper/` |
| Areas of Interest – AOI exports | `https://docs.pupil-labs.com/neon/pupil-cloud/areas-of-interest/#exporting-aoi-metrics` |
| Recording data format (raw timeseries) | `https://docs.pupil-labs.com/neon/data-collection/data-format/` |
| Face Mapper (only for the `sections.csv` sentence) | `https://docs.pupil-labs.com/neon/pupil-cloud/enrichments/face-mapper/` |

Pages that were requested and do not exist (HTTP 404):
`/neon/pupil-cloud/visualizations/areas-of-interest/` and
`/neon/pupil-cloud/downloads/`. No official page describes the layout of the
downloaded ZIP archive or the names of its folders.

## 2. Enrichment sections (documented)

- An enrichment is computed on **sections** of a recording, between a start
  and an end event. A recording with several pairs of events contributes
  several sections.
- "Every enrichment section has a unique ID, which is referenced in all
  enrichment exports."
- "All enrichments downloads would contain a `sections.csv` file that contains
  the start and end timestamps of all sections that were used for the
  enrichment calculation, along with the corresponding section and recording
  IDs."

**Not documented:** the column names of `sections.csv`. No page lists them.

## 3. Reference Image Mapper and Auto Image Mapper (documented)

The two enrichments document the same export. Files: `gaze.csv`,
`fixations.csv`, `sections.csv`, the reference image, and the AOI files when
AOIs are defined.

### `fixations.csv`

| Column (exact header) | Documented meaning | Unit |
| --------------------- | ------------------ | ---- |
| `section id` | Unique identifier of the corresponding section. | – |
| `recording id` | Unique identifier of the recording. | – |
| `fixation id` | "Identifier of fixation within the section. The id corresponds to the fixation id of the raw unmapped data." | – |
| `start timestamp [ns]` | UTC timestamp of the start of the fixation. | ns |
| `end timestamp [ns]` | UTC timestamp of the end of the fixation. | ns |
| `duration [ms]` | Duration of the fixation. | ms |
| `fixation detected in reference image` | Boolean: whether the fixation was inside or outside the reference image. | – |
| `fixation x [px]` | x in reference image coordinates; "the average of all mapped gaze samples within the fixation". | px |
| `fixation y [px]` | Same for y. | px |

### `gaze.csv`

`section id`, `recording id`, `timestamp [ns]`, `gaze detected in reference
image`, `gaze position in reference image x [px]`, `gaze position in reference
image y [px]`, `fixation id`, `blink id`. "This CSV file only contains
data-points where the reference image has been localised in the scene." The
gaze x/y values are empty when the reference image was not detected.

### Reference image

"The file is named `reference_image.jpeg|png`."

## 4. Other mappers (documented)

- **Marker Mapper** `fixations.csv`: the same identifiers and times, with
  `fixation detected on surface` and `fixation x [normalized]`,
  `fixation y [normalized]` instead of the reference-image columns.
- **Manual Mapper** `fixations.csv`: the same identifiers and times, with
  `fixation status` – "True if the fixation was mapped inside the reference
  image, False if it was marked as outside of the reference image, and Not
  mapped if the fixation was not mapped at all." No coordinates.

## 5. AOI exports (documented)

AOIs can be drawn after an Auto Image Mapper, Reference Image Mapper, Marker
Mapper or Manual Mapper enrichment. "AOIs can be associated with one or more
labels." Labels "exist in the Project scope" and "enable aggregation of gaze
metrics across multiple AOI instances and across one or more enrichments". The
AOI files are part of the enrichment folder; "the following CSV files will be
empty if no AOIs are defined".

### `aoi_fixations.csv`

| Column | Documented meaning | Unit |
| ------ | ------------------ | ---- |
| `label id` | Unique identifier of the AOI label. | – |
| `aoi label` | Label of the AOI. | – |
| `section id` | Unique identifier of the section. | – |
| `recording id` | Unique identifier of the recording. | – |
| `fixation id` | "Identifier of fixation within the section. The counter starts at the beginning of the recording." | – |
| `fixation duration [ms]` | Duration of the fixation. | ms |

### `aoi_metrics.csv`

| Column | Documented meaning | Unit |
| ------ | ------------------ | ---- |
| `label id` | Unique identifier of the AOI label. | – |
| `recording id` | Unique identifier of the recording. | – |
| `recording name` | Name of the recording. **Never read by the application.** | – |
| `aoi label` | Label of the AOI. | – |
| `average fixation duration [ms]` | Average fixation duration. | ms |
| `total fixations` | Number of fixations (the page says "in milliseconds", evidently a documentation error). | count |
| `time to first fixation [ms]` | Average time to the first fixation in a recording. | ms |
| `total fixation duration [ms]` | Total fixation duration. | ms |

`aoi_metrics.csv` has **no section column**: its aggregation level is
recording × label within one enrichment.

## 6. Raw recording data (documented)

The recording download ("Timeseries Data") has its own `fixations.csv` with
`section id`, `recording id`, `fixation id` ("The counter starts at the
beginning of the recording"), the two timestamps in ns, `duration [ms]`,
`fixation x [px]`, `fixation y [px]` in scene-camera coordinates,
`azimuth [deg]` and `elevation [deg]`. It is **not** mapped to a reference
image. Its `gaze.csv` (read on 23 December 2026 in the
[data format](https://docs.pupil-labs.com/neon/data-collection/data-format/) page) has
`section id`, `recording id`, `timestamp [ns]`, `gaze x [px]`, `gaze y [px]`, `worn`,
`fixation id`, `blink id`, `azimuth [deg]` and `elevation [deg]`, also in scene-camera
coordinates; a mapped `gaze.csv` is told apart by `gaze detected in reference image`.
Since Phase 18C the file center can store both raw files. They are recognised by these
headers and used in no calculation. `info.json` carries a `wearer_name`; the application never keeps it (only
`recording_id` and `duration` are read, Phase 15).

## 7. Relationships

| Relationship | Status |
| ------------ | ------ |
| A section belongs to one recording and one enrichment, and is identified by `section id`. | Documented ("unique ID … referenced in all enrichment exports"). |
| `fixations.csv` holds one row per fixation of a section. | Inferred from the description ("fixation events … mapped to the reference image"). The application treats a repeated key as a duplicate and quarantines it. |
| `fixation id` is unique within a recording, and the same physical fixation keeps its id across enrichments. | Inferred: the enrichment id "corresponds to the fixation id of the raw unmapped data", whose "counter starts at the beginning of the recording". The application never treats the id as global: the join key is enrichment folder + recording id + section id + fixation id. |
| `aoi_fixations.csv` lists the fixations that fall in AOIs, one row per label and fixation. | Inferred. Whether a fixation that falls in two AOIs with the same label appears once or twice is **unknown**; identical repeated rows are counted as one membership. |
| `aoi_fixations.csv` → `fixations.csv` join on (`recording id`, `section id`, `fixation id`) within one enrichment folder. | Inferred from the shared column names. A row without a fixation in the same scope is an **unverified join** and quarantines its section. |
| `aoi_metrics.csv` aggregates `aoi_fixations.csv` per recording and label. | Inferred. Used for comparison only, never added. |
| A fixation with `fixation detected in reference image` false and empty coordinates was made while the reference image was not localised (no mapping), not outside the book. | **Inferred** from "x … average of all mapped gaze samples" and the `gaze.csv` statement that coordinates are empty when the image was not detected. To be confirmed on a genuine export. |
| The enrichment folder and the archive layout. | **Unknown.** Files are grouped by the folder they come from; a folder name is shown on screen only. |
| Whether `section id` values are shared between two enrichments that run on the same events. | **Unknown.** The application treats the same `recording id` + `section id` in two folders as a repeated run (quarantine), which never double-counts. |
| Text form of the Boolean columns. | **Unknown** (documented only as "Boolean"). `true` and `false` are accepted in any letter case; any other value is quarantined. |
| Whether `duration [ms]` is rounded, and how closely it matches `end − start`. | **Unknown.** Tolerance 1 ms (provisional); a larger difference quarantines the fixation. |

## 8. How the application reads the files

- **Recognition by header, never by guessing.** A CSV file is recognised only
  when all of its documented columns are present. Headers are compared after
  removing a byte order mark, folding Unicode white space (including
  non-breaking and zero-width spaces) to one ASCII space, trimming and
  ignoring letter case. Quoted fields are supported. A file with some but not
  all documented columns is listed with the missing columns and not read.
- **Allowlist.** Only the columns in the tables above are read, and of those
  never `recording name`; any other column (in particular names in
  `sections.csv`) is never read. `gaze.csv`, raw recording files and media are
  listed as "not used" and not opened.
- **`sections.csv`** is recognised by its file name only. Its `section id` and
  `recording id` columns are used to check the identifiers when they carry
  exactly those headers; otherwise the report says that the file could not be
  verified.
- **Units come from the documented headers:** durations in ms, timestamps in
  ns. Timestamps are kept as exact integers (`BigInt`); a value with a decimal
  point or an exponent is invalid. Relative times and overlap checks are
  computed on the integers, so no nanosecond is lost.
- **Durations come from `fixations.csv` only.** `fixation duration [ms]` in
  `aoi_fixations.csv` is compared with it (difference above 0.001 ms →
  quarantine), and `aoi_metrics.csv` is compared per recording and label;
  neither is ever added to a sum.
- **Categories** (`docs/data-model.md`, "Native Pupil Cloud import"): `print`,
  `illustration`, `other_print`, `other_page`, `off_book`, `mapping_missing`,
  `unknown`. Each AOI label (by `label id`) is assigned explicitly; nothing is
  assigned automatically, an unlabelled fixation is never an illustration, and
  a fixation missing from an export is never counted as off-book.
- **Reference image.** The SHA-256 of `reference_image.png|jpeg` is compared
  with the hashes of the stimulus library. A single match is offered as a
  suggestion; the association is saved in memory only after an explicit
  confirmation. Pupil Cloud may re-encode the image, so a missing match proves
  nothing. The image bytes are hashed and discarded.
