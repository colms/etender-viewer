# eTender Viewer

Local-first data pipeline and static dashboard for exploring Irish public procurement tender and award data.

The project is intentionally simple: Node.js scripts transform CSV data into JSON indexes, and a static HTML/CSS/JavaScript dashboard reads those local indexes. There is no database, framework, or hosted backend in the dashboard runtime.

## Quick Start

```bash
npm install
npm run prepare
npm run serve
```

Open:

```text
http://127.0.0.1:4173/
```

Useful individual commands:

```bash
npm run download   # fetch or refresh raw source files
npm run normalize  # build data/processed/contracts.json and contracts.csv
npm run build      # build dashboard indexes
npm test           # run Cucumber acceptance tests
```

On Windows PowerShell, choose a different server port with:

```powershell
$env:PORT=4200; npm run serve
```

## What This App Answers

The dashboard is intended for procurement-market analysis, especially questions useful to SMEs and new entrants:

- Which categories have high tender volume and weaker competition?
- Which buyers publish recurring opportunities?
- Which suppliers dominate a sector?
- Which categories have many one-bid or low-bid tenders?
- What contract sizes are common in a category?
- Which buyers appear more open to smaller or newer suppliers?
- What awards were won above or below the original estimated budget?
- Which open tenders exist, and how are they later replaced by award/completed data?

## Data Source

The primary configured source is the official Irish Government open data CSV:

- Dataset: Contract Notices Published on eTenders
- Publisher: Office of Government Procurement
- Dataset page: `https://data.gov.ie/en_GB/dataset/contract-notices-published-on-etenders`
- CSV URL: `https://assets.gov.ie/static/documents/7ba65f1b/Public_Procurement_Opendata_Dataset.csv`
- Config: `config/sources.json`
- Adapter: `scripts/adapters/ogp-etenders-contract-notices.js`
- Local raw file: `data/raw/ogp-etenders-contract-notices.csv`
- Canonical merged raw file: `data/raw/ogp-etenders-contract-notices.canonical.csv`

The source is a snapshot-style CSV. The dashboard does not call data.gov.ie or OGP at runtime.

Known useful source fields include:

- `Tender ID`
- `Parent Agreement ID`
- `Contracting Authority`
- `Name of Client Contracting Authority`
- `Agreement Owner`
- `Tender/Contract Name`
- `Notice Published Date/Contract Created Date`
- `Competition Type`
- `Main Cpv Code`
- `Main Cpv Code Description`
- `Additional CPV Codes on CFT`
- `Spend Category`
- `Contract Type`
- `Procedure`
- `Tender Submission Deadline`
- `Notice Estimated Value (€)`
- `Award Published`
- `Awarded Value (€)`
- `No of Bids Received`
- `No of SMEs Bids Received`
- `Awarded Suppliers`
- `TED Notice Link`
- `TED CAN Link`
- `Platform`

## Pipeline

```text
config/sources.json
  -> scripts/download.js
  -> data/raw/*.csv
  -> scripts/adapters/*
  -> scripts/normalize.js
  -> data/processed/contracts.json
  -> data/processed/contracts.csv
  -> scripts/build-index.js
  -> data/processed/summary.json
  -> data/processed/by-category.json
  -> data/processed/by-company.json
  -> data/processed/by-buyer.json
  -> data/processed/contract-insights.json
  -> src dashboard
```

## Important Files

- `prompt.md`: product requirements and intent.
- `docs/implementation.md`: phased implementation plan.
- `docs/data-source-notes.md`: source details and field assumptions.
- `config/sources.json`: source definitions, filenames, adapters, merge keys, and future delta config.
- `config/category-map.json`: CPV and keyword category mapping.
- `config/supplier-aliases.json`: supplier name normalization aliases.
- `scripts/download.js`: conditional download, manifest update, canonical CSV upsert.
- `scripts/normalize.js`: source adaptation, lifecycle merge, canonical contract output.
- `scripts/build-index.js`: summary, category, company, buyer, contract insight, and SME indexes.
- `scripts/serve.js`: local static server and TED/eTenders tender document resolver endpoint.
- `src/index.html`: dashboard shell.
- `src/app.js`: dashboard state, routing, rendering, and navigation.
- `src/charts.js`: Plotly chart renderers.
- `src/table.js`: sortable/filterable table renderer.
- `features/*.feature`: Cucumber acceptance tests.
- `features/step_definitions/project_steps.js`: acceptance test fixtures and assertions.

## Generated Data

`npm run normalize` writes:

- `data/processed/contracts.json`
- `data/processed/contracts.csv`

`npm run build` writes:

- `data/processed/summary.json`
- `data/processed/by-category.json`
- `data/processed/by-company.json`
- `data/processed/by-buyer.json`
- `data/processed/contract-insights.json`

These are derived artifacts. Large raw and processed files are ignored by git.

## Normalized Contract Shape

The normalizer keeps tender-market fields and award fields. Important normalized fields:

- `id`: stable source-specific id.
- `tender_key`: source-independent lifecycle key, based on Tender ID, eTenders resource ID, or fallback fingerprint.
- `sources`: all contributing source IDs after lifecycle merge.
- `source_kind`: for example `open`, `award-history`, or merged kinds.
- `tender_status`: `open`, `published`, `awarded`, or `cancelled`.
- `has_award`: true when an awarded supplier/value/date exists.
- `title`
- `buyer_name`
- `supplier_name`
- `supplier_names`
- `supplier_normalized`
- `supplier_normalized_names`
- `publication_date`
- `tender_submission_deadline`
- `award_date`
- `estimated_value_eur`
- `awarded_value_eur`
- `contract_value_eur`: awarded value when present, otherwise estimate.
- `value_confidence`: `exact`, `estimated`, or `missing`.
- `award_to_estimate_percent`
- `category`
- `category_confidence`
- `spend_category`
- `main_cpv`
- `cpv_codes`
- `procedure_type`
- `contract_type`
- `no_of_bids_received`
- `no_of_sme_bids_received`
- `notice_url`
- `ted_notice_url`
- `ted_award_url`
- `raw`

Do not invent missing values. Preserve source rows in `raw`.

## Lifecycle Merge

The normalizer can merge open tender records with later award/completed records.

Rules:

- Records are grouped by `tender_key`.
- Award/completed records have higher priority for award-sensitive fields.
- Open records can contribute early metadata: title, buyer, deadline, estimate, category, procedure, and notice URL.
- Later award records overwrite supplier, award value, award date, bid count, award URLs, and final status.
- The merged record keeps `sources` so analysts can see which source records contributed.

This supports adding a future non-scraper open-tenders source while letting completed/award data supersede it when available.

## Download And Delta Behavior

`npm run download`:

- Reads enabled sources from `config/sources.json`.
- Uses `ETag` and `Last-Modified` for conditional requests.
- Skips unchanged remote files when the server returns `304 Not Modified`.
- Saves raw downloads under `data/raw/`.
- Upserts CSV rows into a canonical raw CSV using the configured `merge_key`; for OGP this is `Tender ID`.
- Records metadata in `data/cache/download-manifest.json`.
- Supports `--force`.
- Continues if download fails but a non-empty local raw file exists.
- Fails if download fails and no local raw file exists.

The current OGP endpoint is a full CSV asset, so network-level delta downloads are not possible unless OGP publishes an incremental API/export. Local delta behavior is still useful: changed and new rows are upserted into the canonical CSV before normalization.

`config/sources.json` also supports future delta URL templates with:

- `{since}`
- `{max_publication_date}`
- `{max_award_date}`

## Dashboard Views

- Overview: total tenders, open tenders, awarded contracts, estimated budget, awarded value, top categories, top buyers, supplier award distributions, and award value distributions.
- Category Explorer: sector-level supplier concentration, top suppliers by count/value, supplier award distribution, buyers-served distribution, and supplier share table.
- Company Explorer: supplier awards, allocated awarded value, buyers served, category mix, top buyers, value/bid distributions, and recent awards table.
- Buyer Explorer: buyer tender volume, budgets, supplier mix, category mix, value distributions, and recent tenders/awards table.
- Contract Insights: bid competitiveness, one-bid and zero-bid metrics, weak categories/procedures, bid reporting by year, frequent awarded suppliers, budget capture, outliers, and low-competition tables.
- Low Competition Detail: zero/one-bid contracts by category, buyer, or supplier, with drilldown charts and underlying contracts.
- SME Opportunity: category and buyer scorecards for new entrants, value bands, recurring demand, incumbency, distributions, and new entrant examples.
- SME Category Detail: category-specific buyer targets, contract-size bands, incumbency, recurrence, heatmap, quadrant, funnel, Sankey flow, treemap, box plot, and contract examples.
- Contract Table: lazy-loaded full contract table with search, sort, generalized filters, CSV export, source links, and optional tender document resolution.

Dashboard URLs are linkable and support browser back/forward:

```text
/?view=overview
/?view=category&category=Construction
/?view=company&company=Ernst%20And%20Young
/?view=buyer&buyer=Health%20Service%20Executive%20(HSE)
/?view=contract-insights
/?view=low-competition&dimension=category&value=ICT%20%2F%20Software
/?view=sme-opportunity
/?view=sme-category&category=ICT%20%2F%20Software
/?view=contracts&search=software
```

## Charts And Tables

Charts use Plotly through `src/charts.js`. The server exposes Plotly from:

```text
/vendor/plotly.min.js
```

Chart behavior expected by tests and users:

- Plotly charts resize when tabs become visible.
- Entity labels and plotted entities should navigate where meaningful.
- Company/supplier labels navigate to Company Explorer.
- Buyer labels navigate to Buyer Explorer.
- Category labels navigate to Category Explorer or SME Category Detail depending on context.
- Contract titles navigate to Contract Table search.
- Treemap parents should be fully covered by displayed children; if a buyer has contracts outside visible value bands, the treemap should include an explicit `Other / unknown size` slice.

Tables use `src/table.js` and support:

- sorting all columns;
- filtering by typed operators;
- text, number, date, and boolean comparisons;
- preserving input focus while typing filters;
- CSV export from the Contract Table.

## Tender Document Resolver

The Contract Table has a `Tender docs` column. Clicking `Resolve` calls the local server:

```text
/api/resolve-resource-id?url=...
```

The resolver tries to find an Irish eTenders `resourceId` from TED notice XML. It prefers competition notices and uses award notices only to find the related competition notice. Resolved links use:

```text
https://www.etenders.gov.ie/epps/dps/prepareViewCfTDPSWS.do?resourceId=<resourceId>
```

This resolver is intentionally on demand. It must not block loading the Contract Table.

## Testing

Run:

```bash
npm test
```

Current tests are Cucumber acceptance tests. They use temporary project roots and small CSV fixtures to verify:

- downloader success, unchanged skip, canonical upsert, and offline fallback;
- normalization of awards, published tenders, open-to-award lifecycle merge, resource ID merge, and bid data quality;
- index totals, category/company/buyer summaries, low-competition rows, SME indexes, treemap hierarchy, and bid preservation;
- table filter operators;
- resolver helper parsing;
- dashboard shell, static server, Plotly wiring, chart resizing hooks, navigation hooks, and resolver endpoint.

Full browser automation is not implemented yet. Add Playwright or similar when verifying actual rendered pixels, tab switching, and click navigation becomes necessary.

## Data Quality Notes

Some source rows can be semantically odd. For example, an awarded DPS mini-competition may show `No of Bids Received = 0`. That likely means the field is missing, not applicable, or exported as a placeholder, rather than a genuine zero-bid award. Do not assume every `0` in the source is analytically meaningful without checking context such as procedure and competition type.

Award-to-estimate percentages can contain outliers when source estimates are placeholders such as `1`. The dashboard excludes estimates below EUR100 from the largest outlier chart, but the raw normalized fields are still preserved.

Supplier rankings are based on awarded suppliers. The current OGP CSV does not include unsuccessful bidder names.

For multi-supplier awards, awarded value is split evenly across listed suppliers in company indexes. The allocation method is recorded as `split-evenly`.

## Git And Data Policy

Do not commit raw downloads or large generated data.

Ignored data:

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

## Guidance For LLM Agents

Before broad changes, read:

- `prompt.md`
- `docs/implementation.md`
- this `README.md`

Implementation rules:

- Keep the app plain Node.js plus static HTML/CSS/JS.
- Do not add React, Vue, Angular, Svelte, or a database unless requirements change.
- Keep source-specific parsing in `scripts/adapters/`.
- Keep normalized records source-preserving and avoid invented values.
- Keep dashboard runtime local and static.
- Use `scripts/build-index.js` for derived analytics, not frontend-heavy recomputation.
- Use acceptance tests for pipeline behavior and dashboard contracts.
- Do not commit raw documents or large generated data.

When changing downloader behavior, verify:

- first download;
- second unchanged run;
- forced download;
- changed-source canonical upsert;
- failed remote with existing local file;
- failed remote without local file.

When changing dashboard behavior, verify:

- `npm run build`
- `npm test`
- chart renderers still load Plotly;
- hidden-tab charts resize when shown;
- entity labels still navigate to the right explorer/detail page;
- table sorting and filters still work over the full source rows, not only the visible page.
