## Implementation plan: Irish eTenders local-first dashboard

This plan is based on the uploaded project prompt, which specifies a plain HTML/CSS/JavaScript dashboard, Node.js data pipeline, local processed JSON files, idempotent downloads, and source-adapter-based ingestion. 

## Phase 1: Confirm data sources and formats

First, identify the actual available public data sources for completed Irish procurement contracts.

Tasks:

1. Check current eTenders export/download options for:

   * contract award notices;
   * completed competitions;
   * CPV codes;
   * buyer/contracting authority;
   * supplier/winner;
   * award value;
   * award/publication date.

2. Check data.gov.ie / OGP datasets for reusable CSV, JSON, XLSX, XML, or API formats.

3. Create a `config/sources.json` file describing each source.

Example:

```json
[
  {
    "id": "sample-contract-awards",
    "name": "Sample Contract Awards",
    "type": "csv",
    "url": "https://example.com/contract-awards.csv",
    "adapter": "generic-csv",
    "enabled": true
  }
]
```

Deliverable from this phase:

```text
/config/sources.json
/docs/data-source-notes.md
```

The notes file should record which fields are confirmed, which are uncertain, and which mappings are TODOs.

---

## Phase 2: Create project skeleton

Create the base structure:

```text
/etenders-dashboard
  /data
    /raw
    /processed
    /cache
  /scripts
    /adapters
    download.js
    normalize.js
    build-index.js
    serve.js
  /src
    index.html
    styles.css
    app.js
    charts.js
    filters.js
    table.js
    data-loader.js
  /config
    sources.json
    category-map.json
    supplier-aliases.json
  /docs
    data-source-notes.md
  package.json
  README.md
```

Use ES modules in Node and browser JavaScript.

Recommended `package.json` scripts:

```json
{
  "scripts": {
    "download": "node scripts/download.js",
    "normalize": "node scripts/normalize.js",
    "build": "node scripts/build-index.js",
    "prepare": "npm run download && npm run normalize && npm run build",
    "serve": "node scripts/serve.js"
  }
}
```

---

## Phase 3: Implement idempotent downloader

Implement `scripts/download.js`.

Core behaviour:

1. Read `config/sources.json`.
2. For each enabled source:

   * make a conditional HTTP request using saved `ETag` and `Last-Modified` headers where available;
   * skip download if unchanged;
   * download if new, changed, missing locally, or `--force` is passed.
3. Save files to:

```text
/data/raw/{source-id}.{extension}
```

4. Maintain:

```text
/data/cache/download-manifest.json
```

Manifest shape:

```json
{
  "sources": {
    "sample-contract-awards": {
      "source_url": "https://example.com/contract-awards.csv",
      "local_filename": "sample-contract-awards.csv",
      "downloaded_at": "2026-05-31T09:00:00.000Z",
      "etag": "...",
      "last_modified": "...",
      "sha256": "...",
      "file_size": 12345
    }
  }
}
```

Implementation details:

* Use Node built-in `fetch`, `fs/promises`, `crypto`, and `path`.
* Hash the downloaded body using SHA-256.
* If hash is unchanged, log as unchanged even if the file was re-fetched.
* Support:

```bash
npm run download
npm run download -- --force
```

---

## Phase 4: Implement adapter layer

Create one adapter per source type:

```text
/scripts/adapters/generic-csv.js
/scripts/adapters/generic-json.js
/scripts/adapters/etenders-award-notices.js
```

Each adapter should expose a function like:

```js
export async function parseSource({ sourceConfig, rawFilePath }) {
  return records;
}
```

Adapters should return raw-ish records in a consistent intermediate shape, but should not do final normalization.

Example intermediate record:

```js
{
  source: "etenders",
  source_url: "...",
  notice_url: "...",
  raw: { ...originalRecord }
}
```

This keeps source-specific parsing separate from common normalization.

Important design choice: do not hard-code all field names inside `normalize.js`. Put source-specific field extraction in adapters so eTenders changes do not break the whole pipeline.

---

## Phase 5: Implement normalization

Implement `scripts/normalize.js`.

Inputs:

```text
/data/raw/*
/config/sources.json
/config/category-map.json
/config/supplier-aliases.json
```

Outputs:

```text
/data/processed/contracts.json
/data/processed/contracts.csv
```

Canonical contract shape:

```json
{
  "id": "stable unique id",
  "source": "etenders",
  "source_url": "...",
  "notice_url": "...",
  "title": "...",
  "buyer_name": "...",
  "supplier_name": "...",
  "supplier_normalized": "...",
  "award_date": "YYYY-MM-DD",
  "publication_date": "YYYY-MM-DD",
  "contract_value_eur": 123456.78,
  "value_confidence": "exact",
  "currency": "EUR",
  "cpv_codes": ["45000000"],
  "main_cpv": "45000000",
  "category": "Construction",
  "category_confidence": "cpv",
  "procedure_type": "...",
  "contract_type": "Works",
  "nuts_region": "...",
  "duration_months": 12,
  "framework": false,
  "lots": [],
  "raw": {}
}
```

Normalization logic:

### Stable ID

Use the first available:

1. official notice ID;
2. source notice URL;
3. hash of title + buyer + supplier + date + value.

Example:

```js
sha256(`${title}|${buyer}|${supplier}|${awardDate}|${value}`)
```

### Supplier normalization

Rules:

* lowercase;
* remove punctuation;
* remove suffixes such as:

  * `ltd`;
  * `limited`;
  * `teoranta`;
  * `dac`;
  * `plc`;
  * `company`;
  * `inc`;
* collapse whitespace;
* apply manual alias map.

Example:

```json
{
  "microsoft ireland operations limited": "Microsoft",
  "microsoft ireland operations ltd": "Microsoft"
}
```

### Category mapping

Use CPV prefix matching first.

Example `category-map.json`:

```json
[
  {
    "category": "Construction",
    "cpv_prefixes": ["45"],
    "keywords": ["building", "construction", "works", "refurbishment"]
  },
  {
    "category": "Catering",
    "cpv_prefixes": ["555", "1589"],
    "keywords": ["catering", "meal", "food service"]
  },
  {
    "category": "ICT / Software",
    "cpv_prefixes": ["48", "72"],
    "keywords": ["software", "ICT", "IT services", "cloud", "system"]
  }
]
```

If CPV exists, category confidence is `cpv`.

If CPV is missing, infer from title/description keywords and set confidence to `keyword`.

If neither works, category is `Other`.

### Contract value

Parse values defensively:

* remove `€`, commas, spaces;
* handle missing/null/blank;
* set `value_confidence`;
* preserve original raw value in `raw`.

Do not invent missing values.

---

## Phase 6: Add sample data

Before real sources are configured, the dashboard should work.

Create 5–10 mock records at:

```text
/data/processed/contracts.json
```

Example categories:

* Construction;
* Catering;
* ICT / Software;
* Cleaning;
* Health / Medical;
* Professional Services.

Also generate:

```text
/data/processed/contracts.csv
```

This allows the dashboard to load immediately after cloning.

---

## Phase 7: Build precomputed indexes

Implement `scripts/build-index.js`.

Input:

```text
/data/processed/contracts.json
```

Outputs:

```text
/data/processed/summary.json
/data/processed/by-category.json
/data/processed/by-company.json
/data/processed/by-buyer.json
```

### `summary.json`

Should include:

```json
{
  "total_contracts": 1234,
  "total_value_eur": 987654321,
  "unique_suppliers": 321,
  "unique_buyers": 98,
  "date_range": {
    "min": "2020-01-01",
    "max": "2026-05-31"
  },
  "contracts_by_year": {},
  "value_by_year": {},
  "contracts_by_category": {},
  "value_by_category": {}
}
```

### `by-category.json`

For each category:

```json
{
  "Construction": {
    "total_contracts": 100,
    "total_value_eur": 50000000,
    "suppliers": [
      {
        "supplier": "Example Ltd",
        "supplier_normalized": "Example",
        "contracts_won": 12,
        "percent_of_category_contracts": 12.0,
        "total_value_eur": 7000000,
        "percent_of_category_value": 14.0,
        "average_contract_value": 583333.33,
        "buyers_served": 4
      }
    ]
  }
}
```

Important: exclude missing-value contracts from the value-percentage denominator unless the dashboard toggle says to include unknown as zero.

Since the dashboard is static, precompute both variants if useful:

```json
{
  "value_percent_excluding_missing": 14.0,
  "value_percent_missing_as_zero": 12.5
}
```

---

## Phase 8: Build dashboard shell

Implement:

```text
/src/index.html
/src/styles.css
/src/app.js
/src/data-loader.js
```

The browser should load:

```js
/data/processed/contracts.json
/data/processed/summary.json
/data/processed/by-category.json
/data/processed/by-company.json
/data/processed/by-buyer.json
```

The user should run:

```bash
npm run serve
```

Do not rely on opening `index.html` directly, because local file loading may be blocked by browser CORS/file restrictions.

Dashboard layout:

```text
Header
  Title
  Data status
  Last processed date

Navigation tabs
  Overview
  Category Explorer
  Company Explorer
  Buyer Explorer
  Contract Table

Main content area
```

Use semantic HTML:

```html
<header>
<nav>
<main>
<section>
<table>
```

---

## Phase 9: Implement Overview view

Files:

```text
/src/app.js
/src/charts.js
```

Overview cards:

* total awarded contracts;
* total awarded value;
* unique suppliers;
* unique buyers;
* date range covered.

Charts:

* contracts by year;
* value by year;
* contracts by category;
* value by category;
* category share by value.

Use Chart.js from CDN or local vendor file.

For local-first robustness, I would vendor Chart.js into:

```text
/src/vendor/chart.umd.js
```

Then `index.html` can load it locally.

---

## Phase 10: Implement Category Explorer

Files:

```text
/src/filters.js
/src/charts.js
/src/table.js
```

Controls:

```text
Category dropdown
Include unknown values as zero toggle
```

For selected category, show:

* total contracts;
* total value;
* top 20 suppliers by count;
* top 20 suppliers by value;
* supplier share by count;
* supplier share by value;
* supplier table.

Table columns:

```text
Supplier
Contracts won
% of category contracts
Total value EUR
% of category value
Average contract value
Buyers served
```

This is the core view for answering questions such as:

> What percentage of catering tenders went to a given company?

and:

> Which companies won the most construction tenders by value?

---

## Phase 11: Implement Company Explorer

Controls:

```text
Company search box
Company dropdown/autocomplete
```

For selected company, show:

* contracts won;
* total value;
* categories won in;
* top buyers;
* yearly trend;
* all awards table.

Use `supplier_normalized` for selection but display the most common original supplier name.

---

## Phase 12: Implement Buyer Explorer

Controls:

```text
Buyer search box
Buyer dropdown/autocomplete
```

For selected buyer, show:

* total awards issued;
* total value;
* top suppliers;
* category breakdown;
* contract table.

This is useful for identifying which public bodies repeatedly award to the same companies.

---

## Phase 13: Implement Contract Table

Files:

```text
/src/table.js
/src/filters.js
```

Filters:

* category;
* supplier;
* buyer;
* year/date range;
* CPV code;
* min/max value;
* contract type.

Columns:

```text
Title
Buyer
Supplier
Category
Award date
Value
CPV
Source link
```

Features:

* search;
* sort;
* pagination;
* CSV export of filtered rows.

No DataTables dependency is needed. Implement sorting/filtering manually to stay lightweight.

---

## Phase 14: Implement formatting and defensive helpers

Create shared browser helpers inside `app.js` or a dedicated file:

```text
/src/utils.js
```

Useful functions:

```js
formatEUR(value)
formatDate(value)
safeText(value)
groupBy(array, keyFn)
sumBy(array, valueFn)
sortByNumberDesc(array, key)
downloadCsv(filename, rows)
```

Rules:

* missing values display as `Unknown`;
* missing EUR values display as `—`;
* invalid dates display as `Unknown`;
* broken source links should not crash the table.

---

## Phase 15: README and documentation

The README should include:

1. What the project does.
2. How to install:

```bash
npm install
```

3. How to run with sample data:

```bash
npm run serve
```

4. How to download and process real data:

```bash
npm run prepare
```

5. How idempotent downloading works.
6. Where downloaded files go.
7. Where processed files go.
8. How category mapping works.
9. How supplier normalization works.
10. How to add a new source adapter.
11. Known limitations.

Example limitations:

* source field names may differ by eTenders export format;
* older notices may have missing supplier/value fields;
* framework agreements may overstate or understate actual spend;
* multi-lot contracts may require special handling;
* supplier aliases need manual curation;
* CPV-based categories are approximate.

---

## Phase 16: Testing checklist

Manual tests:

```text
npm run download
npm run download
npm run download -- --force
npm run normalize
npm run build
npm run prepare
npm run serve
```

Verify:

* second download skips unchanged files;
* manifest is updated correctly;
* no duplicate contracts after normalization;
* mock data loads;
* charts render;
* table filters work;
* CSV export works;
* missing values do not crash the UI;
* supplier aliases apply correctly;
* CPV category mapping works.

Optional lightweight automated tests can be added later using Node’s built-in test runner.

---

## Recommended build order

I would implement in this order:

1. Project skeleton.
2. Mock `contracts.json`.
3. Static dashboard loading mock data.
4. Overview charts.
5. Contract table and filters.
6. Category Explorer.
7. Company Explorer.
8. Buyer Explorer.
9. `build-index.js`.
10. `normalize.js`.
11. Source adapters.
12. `download.js`.
13. README and source notes.

This gets the UI working early, then connects the real data pipeline after the dashboard behaviour is clear.
