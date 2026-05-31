# eTender Viewer

Local-first dashboard and data pipeline for exploring Irish public procurement tender and award data.

This project is intentionally plain JavaScript: Node.js scripts for data processing, and static HTML/CSS/JS for the dashboard. There is no database and no frontend framework in v1.

## Current State

Implemented:

- Project skeleton.
- Official OGP/data.gov.ie CSV source config.
- Idempotent downloader in `scripts/download.js`.
- Download manifest in `data/cache/download-manifest.json`.
- Offline fallback: if a download fails but a non-empty local raw file exists, the downloader continues.
- CSV adapter layer in `scripts/adapters/`.
- Normalization in `scripts/normalize.js`.
- Index building in `scripts/build-index.js`.
- Static dashboard in `src/`.
- Local static server in `scripts/serve.js`.
- Category mapping in `config/category-map.json`.
- Supplier aliases in `config/supplier-aliases.json`.

Not implemented yet:

- Full browser automation tests.

## Important Files

- `prompt.md` contains the product and technical requirements.
- `docs/implementation.md` contains the phased implementation plan.
- `docs/data-source-notes.md` records confirmed source details and field assumptions.
- `config/sources.json` defines downloadable data sources.
- `scripts/download.js` downloads enabled sources into `data/raw/`.
- `data/raw/ogp-etenders-contract-notices.csv` is the downloaded raw source file, when present locally.
- `data/cache/download-manifest.json` records source URL, local filename, timestamps, `ETag`, `Last-Modified`, SHA-256 hash, and file size.

## Commands

```bash
npm run download
```

Downloads all enabled sources from `config/sources.json`.

```bash
npm run download -- --force
```

Forces a re-download even if the server says the file is unchanged.

```bash
npm run normalize
```

Reads downloaded raw files and writes:

- `data/processed/contracts.json`
- `data/processed/contracts.csv`

The normalized output keeps all tenders, not just completed awards, so it supports analysis by tender volume and estimated budget as well as winners and awarded value.

```bash
npm run build
```

Reads `data/processed/contracts.json` and writes dashboard-friendly indexes:

- `data/processed/summary.json`
- `data/processed/by-category.json`
- `data/processed/by-company.json`
- `data/processed/by-buyer.json`
- `data/processed/contract-insights.json`

The company index explodes multi-supplier awards. Awarded value is split evenly across listed suppliers, recorded as `value_allocation_method: "split-evenly"`.

```bash
npm run prepare
```

Runs download, normalize, and build.

```bash
npm run serve
```

Starts the local dashboard server. Open:

```text
http://127.0.0.1:4173/
```

Use `PORT` to choose another port:

```bash
PORT=4200 npm run serve
```

On Windows PowerShell:

```powershell
$env:PORT=4200; npm run serve
```

Dashboard URLs are linkable. The app stores the current view and selected entity in the query string and supports normal browser back/forward navigation.

Examples:

```text
http://127.0.0.1:4173/?view=contract-insights
http://127.0.0.1:4173/?view=sme-opportunity
http://127.0.0.1:4173/?view=low-competition&dimension=category&value=ICT%20%2F%20Software
http://127.0.0.1:4173/?view=category&category=Construction
http://127.0.0.1:4173/?view=company&company=Ernst%20And%20Young
http://127.0.0.1:4173/?view=buyer&buyer=Health%20Service%20Executive%20(HSE)
```

## Data Source

The current data is fetched from the official Irish Government open data catalogue. The configured source lives in `config/sources.json`:

- Name: Contract Notices Published on eTenders
- Publisher: Office of Government Procurement
- Dataset page: `https://data.gov.ie/en_GB/dataset/contract-notices-published-on-etenders`
- CSV URL: `https://assets.gov.ie/static/documents/7ba65f1b/Public_Procurement_Opendata_Dataset.csv`
- Local raw file: `data/raw/ogp-etenders-contract-notices.csv`
- Adapter: `scripts/adapters/ogp-etenders-contract-notices.js`

`npm run download` fetches the CSV URL above and saves it as `data/raw/ogp-etenders-contract-notices.csv`. The source is a snapshot-style CSV, not a runtime API used by the dashboard.

The CSV includes more than only completed awards. It includes tender notices, budget/estimated value fields, CPV/category fields, buyer fields, and award-related fields. Normalization keeps all tenders and marks award status, rather than assuming every row is a completed award. This is deliberate because the dashboard needs both:

- tender-market analysis: which buyers and sectors create the most tenders and estimated budget;
- award analysis: which suppliers won contracts and awarded value.

Known useful CSV columns include:

- `Tender ID`
- `Contracting Authority`
- `Tender/Contract Name`
- `Notice Published Date/Contract Created Date`
- `Main Cpv Code`
- `Main Cpv Code Description`
- `Additional CPV Codes on CFT`
- `Spend Category`
- `Contract Type`
- `Procedure`
- `Notice Estimated Value (€)`
- `Award Published`
- `Awarded Value (€)`
- `Awarded Suppliers`
- `TED Notice Link`
- `TED CAN Link`
- `Platform`

## Update And Delta Behavior

The downloader is delta-ready locally.

Current behavior with the configured OGP CSV:

- On each `npm run download`, the script asks the server whether the configured CSV changed using `ETag` and `Last-Modified`.
- If the remote file is unchanged, it skips downloading.
- If the remote file changed, it downloads the replacement CSV snapshot.
- The downloaded rows are upserted into `data/raw/{source-id}.canonical.csv` using `merge_key` from `config/sources.json`; for the OGP source this is `Tender ID`.
- The manifest records `canonical_filename` and `sync_state`, including rows seen, canonical row count, inserted rows, updated rows, unchanged rows, max publication date, and max award date.
- `npm run normalize` prefers the canonical merged CSV when it exists, then rebuilds `data/processed/contracts.json` and `data/processed/contracts.csv`.

This catches changed existing tenders as well as new tenders. That matters because an old tender can later gain award value, supplier, bid count, or award date data.

True network-level delta downloading still requires the source to publish an incremental endpoint, date-filtered export, or API that can return records changed since a timestamp. The current configured data.gov.ie/OGP source is a single CSV asset, so it cannot avoid downloading the full file when the asset changes. If an incremental source is added later, configure `delta.enabled` and `delta.url_template`; the downloader can substitute `{since}`, `{max_publication_date}`, and `{max_award_date}` from the previous `sync_state`, then upsert the returned changed rows into the same canonical CSV.

## Open Tender Source Merge

The normalizer supports adding a non-scraper open-tenders source alongside the award/completed source.

- Records are grouped by a source-independent `tender_key`, based on `Tender ID`, eTenders `resourceId`, or a fallback fingerprint.
- Open records can contribute early metadata such as title, buyer, deadline, estimate, category, procedure, and tender/source links.
- Later award/completed records have higher priority and overwrite award-sensitive fields such as supplier, award date, awarded value, bid count, and `tender_status`.
- The merged output keeps `sources` and `source_kind` so an LLM or analyst can see where the record came from.
- `config/sources.json` includes a disabled `etenders-open-competitions` template. Enable it only when a reliable CSV/API/export source is available; do not use scraping.

## Downloader Behavior

`scripts/download.js`:

- Reads `config/sources.json`.
- Processes sources where `enabled !== false`.
- Saves files to `data/raw/{source-id}.{extension}` unless `filename` is configured.
- Upserts CSV rows into `data/raw/{source-id}.canonical.csv`.
- Uses `merge_key` from `config/sources.json`; default is `Tender ID`.
- Supports future delta URL templates with `{since}`, `{max_publication_date}`, and `{max_award_date}` placeholders.
- Uses conditional request headers from the manifest:
  - `If-None-Match`
  - `If-Modified-Since`
- Skips when the server returns `304 Not Modified`.
- Hashes downloaded content with SHA-256.
- Logs unchanged content if a re-fetched file has the same hash.
- Updates `data/cache/download-manifest.json`.
- Supports `--force`.
- Continues on network/download failure if a non-empty local file already exists.
- Fails if the download fails and no local file exists.

## Git And Data Policy

Raw downloads must not be committed.

Ignored:

- `data/raw/*`
- `data/cache/*`
- `data/processed/contracts.json`
- `data/processed/contracts.csv`
- `data/processed/summary.json`
- `data/processed/by-category.json`
- `data/processed/by-company.json`
- `data/processed/by-buyer.json`
- `data/processed/contract-insights.json`

Tracked placeholders:

- `data/raw/.gitkeep`
- `data/cache/.gitkeep`
- `data/processed/.gitkeep`

Small processed sample data may be committed later so the dashboard can run immediately after cloning. Full processed outputs are generated locally because they are large derived artifacts.

## Intended Pipeline

The planned pipeline is:

```text
config/sources.json
  -> scripts/download.js
  -> data/raw/*
  -> scripts/adapters/*
  -> scripts/normalize.js
  -> data/processed/contracts.json
  -> scripts/build-index.js
  -> data/processed/summary.json
  -> data/processed/by-category.json
  -> data/processed/by-company.json
  -> data/processed/by-buyer.json
  -> src dashboard
```

## Canonical Contract Shape

Normalization should produce records like:

```json
{
  "id": "stable unique id",
  "source": "ogp-etenders-contract-notices",
  "source_url": "https://assets.gov.ie/static/documents/7ba65f1b/Public_Procurement_Opendata_Dataset.csv",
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

Do not invent missing values. Preserve original source rows in `raw`.

## Normalized Fields

`contracts.json` includes the canonical award-oriented fields from the prompt plus tender/budget fields needed for broader market analysis:

- `estimated_value_eur`
- `awarded_value_eur`
- `budget_value_eur`
- `tender_status`
- `has_award`
- `award_published`
- `award_published_date`
- `award_to_estimate_percent`
- `supplier_names`
- `supplier_normalized_names`
- `spend_category`
- `no_of_bids_received`
- `no_of_sme_bids_received`

`contract_value_eur` is set to awarded value when available, otherwise estimated value. Use `value_confidence` to distinguish `exact`, `estimated`, and `missing`.

## Index Files

`npm run build` creates:

- `summary.json`: top-level totals, date ranges, yearly breakdowns, category breakdowns, top buyers, and top suppliers.
- `by-category.json`: category totals, top buyers, supplier share by award count, and supplier share by allocated awarded value.
- `by-company.json`: per-supplier awards, allocated awarded value, buyers served, category breakdown, buyer breakdown, yearly trend, and award list.
- `by-buyer.json`: per-buyer tender count, estimated budget, awards, awarded value, category breakdown, supplier breakdown, yearly trend, and tender list.
- `contract-insights.json`: bid competitiveness metrics, including zero-bid tenders, one-bid tenders, single-bid-or-less rates, median bids, average bids, frequent awarded suppliers, award-to-estimated-budget percentages, zero/one-bid drilldowns by category/buyer/awarded supplier, and category/procedure/year breakdowns.

Supplier rankings in `contract-insights.json` are based on awarded suppliers because the current OGP CSV does not include the names of unsuccessful bidders.

Award-to-estimated-budget percentages can contain source-data outliers where awarded value is much larger than estimated value. The dashboard therefore emphasizes weighted percentage, median percentage, and percentiles rather than relying on the raw average alone.

The Contract Insights view also has an Award-To-Estimate Outliers section. This is intentionally separate because some source rows have estimated values such as `1`, which can produce extremely large percentages.

The indexes include both tender-market metrics and award metrics:

- tender count;
- estimated budget;
- award count;
- awarded value;
- average bids where available;
- category and year breakdowns.

## Dashboard Views

The dashboard is designed around the questions most likely to matter when exploring public procurement:

- Overview: total tender volume, estimated budget, awarded value, top sectors, top buyers, top suppliers, and yearly trend.
- Category Explorer: supplier concentration inside a sector, including supplier share by award count and awarded value.
- Company Explorer: awards won by supplier, allocated awarded value, top buyers, category mix, and recent awards.
- Buyer Explorer: public bodies by tender count and budget, supplier mix, category mix, and recent tenders.
- Contract Insights: bid competitiveness, zero-bid and one-bid counts, median bids, weak competition by category, bid reporting by year, frequent awarded suppliers, zero/one-bid drilldowns by category/buyer/awarded supplier, and the percentage of estimated budget won by final awarded value.
- Low Competition Detail: a focused drilldown for zero/one-bid tenders filtered by category, buyer, or awarded supplier, with KPIs, related buyers/suppliers, and the underlying contract table.
- SME Opportunity: category scorecard for new entrants, combining tender volume, low-competition rate, estimated budget, average contract size, bid medians, and budget-capture patterns.
- Award-to-estimate outliers are shown in their own chart and table so unusually low estimates do not distort the main summary.
- Contract Table: lazy-loads the full normalized dataset for search, filtering, source links, and CSV export.
- Contract Table also includes a `Tender docs` column. Click `Resolve` to look up the Irish eTenders `resourceId` from TED notice data and open `https://www.etenders.gov.ie/epps/dps/prepareViewCfTDPSWS.do?resourceId=...`. Resolution is asynchronous and does not block the table loading.

The dashboard loads `summary.json`, `by-category.json`, and `contract-insights.json` first. Larger files such as `by-company.json`, `by-buyer.json`, and `contracts.json` are loaded only when their views are opened.

## Next Implementation Step

Improve dashboard performance and add browser-level tests.

Recommended next files:

- Add smaller search indexes so company and buyer explorers do not need to load the full 80 MB index files up front.
- Add Playwright or another browser test harness for visual/render verification.
- Consider adding paginated detail JSON files per company and buyer.

The dashboard currently loads only files from `data/processed/` and does not call the live data source at runtime.

Exception: the `Tender docs` resolver is an explicit on-demand action in the Contract Table. It calls the local `npm run serve` server at `/api/resolve-resource-id`, and that server performs TED XML/search lookups to find the eTenders resource ID. It prefers competition notices and uses award notices only to find the related competition notice.

## Notes For LLM Agents

- Read `prompt.md` and `docs/implementation.md` before making broad changes.
- Prefer small, working increments.
- Do not add React, Vue, Angular, Svelte, or a backend.
- Use built-in Node modules where practical.
- Keep source-specific parsing in adapters.
- Keep dashboard runtime static and local.
- Do not commit raw downloaded files.
- If changing downloader behavior, verify:
  - first download;
  - second unchanged run;
  - `npm run download -- --force`;
  - failed remote with existing local file;
  - failed remote without local file.
