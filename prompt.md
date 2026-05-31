You are a senior full-stack JavaScript engineer and data engineer.

Build a local-first dashboard project for exploring completed public procurement contracts / contract award notices in Ireland, especially eTenders data.

Goal:
I want to understand which companies won which Irish public tenders. I want to explore awards by category, supplier, buyer, CPV code, date, and contract value.

Important constraints:
- Tech stack must be plain HTML, CSS, and JavaScript.
- No frontend framework: no React, Vue, Angular, Svelte, etc.
- You may use one lightweight charting library. Prefer Chart.js unless there is a better reason to use another.
- The site must run locally from downloaded data.
- The data download process must be idempotent.
- The dashboard must not depend on live API calls at runtime.
- The output should be a complete project structure with all files and clear run commands.

Data sources to support:
1. Ireland eTenders public notices / contract award notices.
2. Irish open data datasets from data.gov.ie / Office of Government Procurement where available.
3. CSV exports, JSON exports, or downloaded notice files.
4. The implementation should be source-adapter based so that if the exact eTenders source format changes, only the adapter needs to change.

Before coding:
- Verify the current available Irish eTenders / OGP data source formats.
- Prefer official public/open datasets where available.
- Clearly document any assumptions about data fields.
- Do not rely on scraping if a CSV/JSON/open-data download is available.
- If scraping or HTML/PDF parsing is necessary, isolate it in a separate adapter and make it optional.

Project requirements:

Create a project with this structure or similar:

/etenders-dashboard
  /data
    /raw
    /processed
    /cache
  /scripts
    download.js
    normalize.js
    build-index.js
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
  package.json
  README.md

Data pipeline:

1. download.js
- Downloads all configured source files into /data/raw.
- Must be idempotent.
- Must skip files already downloaded unless the remote file has changed.
- Use ETag, Last-Modified, content hash, or a manifest file.
- Maintain /data/cache/download-manifest.json containing:
  - source URL
  - local filename
  - downloaded_at
  - etag if available
  - last_modified if available
  - sha256 hash
  - file size
- Must support re-running safely.
- Must support a --force option to redownload.
- Must log what was downloaded, skipped, changed, or failed.

2. normalize.js
- Reads raw CSV/JSON/PDF-extracted data.
- Produces a clean normalized JSON file at /data/processed/contracts.json.
- Also produce /data/processed/contracts.csv if practical.
- Normalize fields into this canonical shape:

{
  "id": "stable unique id",
  "source": "etenders/data.gov.ie/etc",
  "source_url": "...",
  "notice_url": "...",
  "title": "...",
  "buyer_name": "...",
  "supplier_name": "...",
  "supplier_normalized": "...",
  "award_date": "YYYY-MM-DD",
  "publication_date": "YYYY-MM-DD",
  "contract_value_eur": 123456.78,
  "value_confidence": "exact|estimated|missing|range_midpoint",
  "currency": "EUR",
  "cpv_codes": ["45000000"],
  "main_cpv": "45000000",
  "category": "Construction",
  "procedure_type": "...",
  "contract_type": "Works|Supplies|Services|Unknown",
  "nuts_region": "...",
  "duration_months": 12,
  "framework": true,
  "lots": [],
  "raw": {}
}

3. Category mapping
- Use CPV codes to map contracts into human-readable categories.
- Include a config/category-map.json file.
- Include at least these top-level categories:
  - Construction
  - Catering
  - ICT / Software
  - Professional Services
  - Facilities Management
  - Transport
  - Health / Medical
  - Education / Training
  - Energy / Utilities
  - Security
  - Cleaning
  - Other
- Use CPV prefix matching.
- The mapping must be easy to edit.
- If no CPV code exists, infer category from title/description using keyword rules, but mark it as lower confidence.

4. Supplier normalization
- Normalize company names to reduce duplicates.
- Examples:
  - remove “Ltd”, “Limited”, “Teoranta”, “DAC”, “plc”, punctuation, extra whitespace
  - case-fold names
  - preserve original supplier_name
  - store supplier_normalized separately
- Include a place for manual aliases, e.g. /config/supplier-aliases.json:
{
  "microsoft ireland operations limited": "Microsoft",
  "microsoft ireland operations ltd": "Microsoft"
}

5. build-index.js
- Precompute summary files for faster dashboard load:
  - /data/processed/summary.json
  - /data/processed/by-category.json
  - /data/processed/by-company.json
  - /data/processed/by-buyer.json
- These should support the dashboard without needing a backend.

Dashboard requirements:

The dashboard must be a static local website using HTML/CSS/JS.

Views:

1. Overview
- Total number of awarded contracts.
- Total awarded value in EUR.
- Number of unique suppliers.
- Number of unique buyers.
- Date range covered.
- Contracts by year.
- Value by year.
- Contracts by category.
- Value by category.

2. Category Explorer
- Select a category, e.g. Construction or Catering.
- Show:
  - total contracts in category
  - total value in category
  - top 20 companies by number of contracts won
  - top 20 companies by total EUR value won
  - percentage of category by number of tenders won
  - percentage of category by EUR value
- Include a table like:

Supplier | Contracts won | % of category contracts | Total value EUR | % of category value | Average contract value | Buyers served

3. Company Explorer
- Search/select a company.
- Show:
  - contracts won
  - total value
  - categories won in
  - top buyers
  - yearly trend
  - table of all awards

4. Buyer Explorer
- Search/select public body / contracting authority.
- Show:
  - total awards issued
  - total value
  - top suppliers
  - category breakdown
  - contract table

5. Contract Table
- Searchable and sortable.
- Filters:
  - category
  - supplier
  - buyer
  - year/date range
  - CPV code
  - min/max value
  - contract type
- Columns:
  - title
  - buyer
  - supplier
  - category
  - award date
  - value
  - CPV
  - source link
- Allow CSV export of filtered rows.

6. Charts
Use Chart.js or another lightweight chart library.
Charts required:
- Bar chart: top 20 suppliers by value.
- Bar chart: top 20 suppliers by count.
- Pie/doughnut or treemap-style equivalent: category share by value.
- Line chart: awards over time.
- Stacked bar: category value by year.
- For a selected category, show:
  - supplier share by count
  - supplier share by value

Metric definitions:
- “% of category contracts” = supplier contracts in category / total contracts in category.
- “% of category value” = supplier total EUR in category / total EUR in category.
- Exclude missing-value contracts from value percentage denominator unless the user toggles “include unknown as zero”.
- Count percentages should include all contracts unless duplicates are identified.
- Deduplication should be based on stable id, source notice id, title+buyer+date+supplier fallback.

Local running:
- Provide npm scripts:
  - npm run download
  - npm run normalize
  - npm run build
  - npm run prepare
  - npm run serve
- npm run prepare should run download, normalize, and build-index.
- npm run serve should start a simple local static server.

No backend requirement:
- The dashboard should read JSON files from /data/processed.
- If browser CORS/file restrictions apply, document that the user should run npm run serve rather than opening index.html directly.

Quality requirements:
- Use modular JavaScript.
- Use readable CSS.
- Use semantic HTML.
- Use accessible labels.
- Format EUR values properly.
- Handle missing data gracefully.
- Avoid crashing if some fields are missing.
- Include loading and error states.
- Include comments explaining the data assumptions.
- Use stable deterministic processing so repeated runs produce the same output when source data is unchanged.

README requirements:
Explain:
- What the project does.
- Data sources used.
- How to download data.
- How idempotent downloading works.
- How to run the local dashboard.
- How categories are mapped.
- How supplier names are normalized.
- Known limitations.
- How to add a new data source adapter.
- How to regenerate the processed data.

Deliverables:
1. Full project file tree.
2. All source code.
3. Example config files.
4. Sample normalized data with 5-10 mock records so the dashboard works before real data is downloaded.
5. Clear setup and run instructions.
6. Notes on where to adjust eTenders/data.gov.ie source URLs.

Implementation details:
- Use Node.js for scripts.
- Use only built-in Node modules where possible.
- If CSV parsing is needed, use a small reliable CSV parser package, or implement a simple parser if safe.
- For hashing, use Node crypto.
- For local server, use a minimal static server package or a small Node script.
- Do not use a database in v1.
- Design so SQLite could be added later, but do not require it.

Important:
Generate actual working files, not just pseudocode.
Where exact field names from source data are unknown, create an adapter layer with clearly marked TODO mappings and defensive parsing.
Do not silently invent values. Preserve raw records in the normalized output under raw.