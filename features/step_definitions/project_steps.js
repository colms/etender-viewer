import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { compareFilterValue, filterOperators } from "../../src/table.js";
import {
  etendersDocumentUrl,
  extractContractFolderId,
  extractResourceIds,
  publicationNumberFromUrlOrValue
} from "../../scripts/serve.js";

const repoRoot = path.resolve(".");

const sampleCsv = [
  "Tender ID,Parent Agreement ID,Contracting Authority,Name of Client Contracting Authority,Agreement Owner,Tender/Contract Name,Notice Published Date/Contract Created Date,Directive,Competition Type,Main Cpv Code,Main Cpv Code Description,Additional CPV Codes on CFT,Spend Category,Contract Type,Threshold Level,Procedure,Tender Submission Deadline,Evaluation Type,Notice Estimated Value (€),Contract Duration (Months),Cancelled Date,Award Published,Awarded Value (€),No of Bids Received,No of SMEs Bids Received,Awarded Suppliers,No of Awarded SMEs,TED Notice Link,TED CAN Link,Platform",
  "1001,NULL,Donegal County Council,NULL,NULL,Network software services,02/01/2025,Classic,Bespoke,72212200,Networking software,72212200;72710000,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,14/02/2025,MEAT,75000,36,NULL,20/03/2025,70000,4,2,Acme Software Ltd,1,https://example.test/notice/1001,https://example.test/award/1001,ED Platform",
  "1002,NULL,Cork City Council,NULL,NULL,Road resurfacing works,03/01/2025,Classic,Bespoke,45233220,Road-surface work,45233220,Minor Building Works and Civils,Works,National,Open Procedure,15/02/2025,MEAT,1200000,12,NULL,NULL,NULL,5,3,NULL,NULL,https://example.test/notice/1002,NULL,ED Platform",
  "1003,NULL,Health Service Executive,NULL,NULL,Hospital cleaning services,04/01/2025,Classic,Bespoke,90911200,Building-cleaning services,90911200,Cleaning and Sanitation Services,Services,National,Open Procedure,16/02/2025,MEAT,250000,24,10/01/2025,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,ED Platform",
  "1004,NULL,Sample County Council,NULL,NULL,Placeholder estimate award,05/01/2025,Classic,Bespoke,72212200,Networking software,72212200,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,17/02/2025,MEAT,1,12,NULL,21/03/2025,1000000,1,1,Placeholder Supplier Ltd,1,https://example.test/notice/1004,https://example.test/award/1004,ED Platform"
].join("\n");

Given("a temporary project with a configured CSV source", async function () {
  await setupTemporaryProject(this, { sourceUnavailable: false, writeRawFile: false });
});

Given("a temporary project with an unavailable CSV source", async function () {
  await setupTemporaryProject(this, { sourceUnavailable: true, writeRawFile: false });
});

Given("a temporary project with downloaded sample eTenders CSV data", async function () {
  await setupTemporaryProject(this, { sourceUnavailable: false, writeRawFile: true });
});

Given("a temporary project with many low competition tenders", async function () {
  await setupTemporaryProject(this, { sourceUnavailable: false, writeRawFile: true });
  const csv = manyLowCompetitionCsv(505);
  await writeFile(path.join(this.tempRoot, "data", "raw", "sample-etenders.csv"), csv);
});

Given("a temporary project with open and awarded records for the same tender", async function () {
  await setupTemporaryProject(this, { sourceUnavailable: false, writeRawFile: false });
  const header = sampleCsv.split("\n")[0];
  const openRow = "2001,NULL,Donegal County Council,NULL,NULL,Open network support,02/01/2025,Classic,Bespoke,72212200,Networking software,72212200,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,31/12/2099,MEAT,75000,36,NULL,NULL,NULL,NULL,NULL,NULL,NULL,https://example.test/notice/2001,NULL,ED Platform";
  const awardRow = "2001,NULL,Donegal County Council,NULL,NULL,Open network support,02/01/2025,Classic,Bespoke,72212200,Networking software,72212200,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,31/12/2099,MEAT,75000,36,NULL,20/03/2025,90000,3,1,Awarded Supplier Ltd,1,https://example.test/notice/2001,https://example.test/award/2001,ED Platform";
  await writeFile(path.join(this.tempRoot, "data", "raw", "sample-open.csv"), `${header}\n${openRow}\n`);
  await writeFile(path.join(this.tempRoot, "data", "raw", "sample-awards.csv"), `${header}\n${awardRow}\n`);
  await writeJson(path.join(this.tempRoot, "config", "sources.json"), [
    {
      id: "sample-open",
      name: "Sample Open",
      type: "csv",
      filename: "sample-open.csv",
      url: "https://example.test/open.csv",
      adapter: "ogp-etenders-contract-notices",
      source_kind: "open",
      source_priority: 10,
      enabled: true
    },
    {
      id: "sample-awards",
      name: "Sample Awards",
      type: "csv",
      filename: "sample-awards.csv",
      url: "https://example.test/awards.csv",
      adapter: "ogp-etenders-contract-notices",
      source_kind: "award-history",
      source_priority: 100,
      enabled: true
    }
  ]);
});

Given("a temporary project with open and awarded resource ID records without tender IDs", async function () {
  await setupTemporaryProject(this, { sourceUnavailable: false, writeRawFile: false });
  const header = sampleCsv.split("\n")[0];
  const openRow = ",NULL,Galway City Council,NULL,NULL,Resource linked support,02/01/2025,Classic,Bespoke,72212200,Networking software,72212200,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,31/12/2099,MEAT,60000,12,NULL,NULL,NULL,NULL,NULL,NULL,NULL,https://www.etenders.gov.ie/epps/cft/prepareViewCfTWS.do?resourceId=777,NULL,ED Platform";
  const awardRow = ",NULL,Galway City Council,NULL,NULL,Resource linked support,02/01/2025,Classic,Bespoke,72212200,Networking software,72212200,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,31/12/2099,MEAT,NULL,12,NULL,20/03/2025,55000,2,1,Resource Winner Ltd,1,https://www.etenders.gov.ie/epps/cft/prepareViewCfTWS.do?resourceId=777,https://example.test/award/resource-777,ED Platform";
  await writeOpenAwardSources(this, header, openRow, awardRow);
});

Given("a temporary project with blank and zero bid counts", async function () {
  await setupTemporaryProject(this, { sourceUnavailable: false, writeRawFile: false });
  const header = sampleCsv.split("\n")[0];
  const blankBidRow = "3001,NULL,Donegal County Council,NULL,NULL,Blank bids,02/01/2025,Classic,Bespoke,72212200,Networking software,72212200,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,14/02/2025,MEAT,75000,36,NULL,NULL,NULL,NULL,NULL,NULL,NULL,https://example.test/notice/3001,NULL,ED Platform";
  const zeroBidRow = "3002,NULL,Donegal County Council,NULL,NULL,Zero bids,03/01/2025,Classic,Bespoke,72212200,Networking software,72212200,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,15/02/2025,MEAT,85000,36,NULL,NULL,NULL,0,NULL,NULL,NULL,https://example.test/notice/3002,NULL,ED Platform";
  await writeFile(path.join(this.tempRoot, "data", "raw", "sample-etenders.csv"), `${header}\n${blankBidRow}\n${zeroBidRow}\n`);
});

Given("a temporary project with built dashboard data", async function () {
  await setupTemporaryProject(this, { sourceUnavailable: false, writeRawFile: true });
  const normalizeRun = await runNodeScript("scripts/normalize.js", this.tempRoot);
  assert.equal(normalizeRun.code, 0, normalizeRun.combined);
  const buildRun = await runNodeScript("scripts/build-index.js", this.tempRoot);
  assert.equal(buildRun.code, 0, buildRun.combined);
});

When("I run the downloader", async function () {
  this.lastRun = await runNodeScript("scripts/download.js", this.tempRoot);
  this.runs ??= [];
  this.runs.push(this.lastRun);
});

When("I run the downloader again", async function () {
  this.lastRun = await runNodeScript("scripts/download.js", this.tempRoot);
  this.runs ??= [];
  this.runs.push(this.lastRun);
});

When("the configured source becomes unavailable", async function () {
  await stopServer(this);
});

When("the configured source has one changed tender and one new tender", function () {
  this.sourceCsv = updatedSampleCsv();
  this.sourceEtag = '"sample-etag-v2"';
});

When("I run the normalizer", async function () {
  this.lastRun = await runNodeScript("scripts/normalize.js", this.tempRoot);
});

When("I run the index builder", async function () {
  this.lastRun = await runNodeScript("scripts/build-index.js", this.tempRoot);
});

When("I start the local dashboard server", async function () {
  const port = await freePort();
  this.dashboardPort = port;
  this.dashboardServer = spawn(process.execPath, ["scripts/serve.js"], {
    cwd: repoRoot,
    env: {
      ...process.env,
      ETENDER_ROOT_DIR: this.tempRoot,
      ETENDER_SRC_DIR: path.join(repoRoot, "src"),
      PORT: String(port)
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  await waitForServer(this.dashboardServer, port);
});

Then("the download should succeed", function () {
  assert.equal(this.lastRun.code, 0, this.lastRun.combined);
});

Then("the download should fail", function () {
  assert.notEqual(this.lastRun.code, 0, this.lastRun.combined);
});

Then("the raw CSV file should exist", async function () {
  const contents = await readFile(path.join(this.tempRoot, "data", "raw", "sample-etenders.csv"), "utf8");
  assert.match(contents, /Tender ID,Parent Agreement ID/);
});

Then("the manifest should record the source metadata", async function () {
  const manifest = await readJson(path.join(this.tempRoot, "data", "cache", "download-manifest.json"));
  const source = manifest.sources["sample-etenders"];
  assert.equal(source.local_filename, "sample-etenders.csv");
  assert.equal(source.canonical_filename, "sample-etenders.canonical.csv");
  assert.equal(source.file_size, Buffer.byteLength(sampleCsv));
  assert.equal(source.etag, '"sample-etag"');
  assert.match(source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(source.sync_state.canonical_rows, 4);
});

Then("the second download should be skipped as unchanged", function () {
  const secondRun = this.runs.at(-1);
  assert.equal(secondRun.code, 0, secondRun.combined);
  assert.match(secondRun.combined, /\[skipped\] sample-etenders: remote reports unchanged/);
});

Then("the canonical raw CSV should contain the changed and new tenders", async function () {
  assert.equal(this.lastRun.code, 0, this.lastRun.combined);
  assert.match(this.lastRun.combined, /\[merged\] sample-etenders: 1 inserted, 1 updated/);
  const contents = await readFile(path.join(this.tempRoot, "data", "raw", "sample-etenders.canonical.csv"), "utf8");
  assert.match(contents, /1005/);
  assert.match(contents, /Acme Software Ltd/);
  assert.match(contents, /90000/);

  const manifest = await readJson(path.join(this.tempRoot, "data", "cache", "download-manifest.json"));
  const syncState = manifest.sources["sample-etenders"].sync_state;
  assert.equal(syncState.canonical_rows, 5);
  assert.equal(syncState.inserted, 1);
  assert.equal(syncState.updated, 1);
});

Then("the download should succeed using the local raw file", function () {
  assert.equal(this.lastRun.code, 0, this.lastRun.combined);
  assert.match(this.lastRun.combined, /\[offline\] sample-etenders:/);
});

Then("the failure should mention the configured source", function () {
  assert.match(this.lastRun.combined, /\[failed\] sample-etenders:/);
});

Then("normalization should succeed", function () {
  assert.equal(this.lastRun.code, 0, this.lastRun.combined);
  assert.match(this.lastRun.combined, /Normalized \d+ tenders\./);
});

Then("the index build should succeed", function () {
  assert.equal(this.lastRun.code, 0, this.lastRun.combined);
  assert.match(this.lastRun.combined, /Built indexes for \d+ tenders\./);
});

Then("the processed JSON should contain {int} tenders", async function (count) {
  const contracts = await readJson(path.join(this.tempRoot, "data", "processed", "contracts.json"));
  assert.equal(contracts.length, count);
});

Then("the awarded tender should include supplier, award value, estimated value, and sector fields", async function () {
  const contracts = await readJson(path.join(this.tempRoot, "data", "processed", "contracts.json"));
  const awarded = contracts.find((contract) => contract.id === "sample-etenders:1001");
  assert.ok(awarded);
  assert.equal(awarded.has_award, true);
  assert.equal(awarded.award_date, "2025-03-20");
  assert.equal(awarded.awarded_value_eur, 70000);
  assert.equal(awarded.estimated_value_eur, 75000);
  assert.equal(Number(awarded.award_to_estimate_percent.toFixed(2)), 93.33);
  assert.equal(awarded.contract_value_eur, 70000);
  assert.equal(awarded.value_confidence, "exact");
  assert.deepEqual(awarded.supplier_names, ["Acme Software Ltd"]);
  assert.deepEqual(awarded.supplier_normalized_names, ["Acme Software"]);
  assert.equal(awarded.category, "ICT / Software");
  assert.equal(awarded.spend_category, "Information and Communication Technology, and Office Equipment");
  assert.equal(awarded.no_of_bids_received, 4);
  assert.equal(awarded.ted_notice_url, "https://example.test/notice/1001");
  assert.equal(awarded.ted_award_url, "https://example.test/award/1001");
});

Then("the published tender should include estimated budget fields without inventing an award", async function () {
  const contracts = await readJson(path.join(this.tempRoot, "data", "processed", "contracts.json"));
  const published = contracts.find((contract) => contract.id === "sample-etenders:1002");
  assert.ok(published);
  assert.equal(published.has_award, false);
  assert.equal(published.tender_status, "published");
  assert.equal(published.estimated_value_eur, 1200000);
  assert.equal(published.awarded_value_eur, null);
  assert.equal(published.contract_value_eur, 1200000);
  assert.equal(published.value_confidence, "estimated");
  assert.equal(published.supplier_name, "");
  assert.equal(published.category, "Construction");
});

Then("the open tender should be overwritten by the awarded tender", async function () {
  const contracts = await readJson(path.join(this.tempRoot, "data", "processed", "contracts.json"));
  assert.equal(contracts.length, 1);
  const contract = contracts[0];
  assert.equal(contract.tender_key, "tender:2001");
  assert.equal(contract.id, "sample-awards:2001");
  assert.equal(contract.tender_status, "awarded");
  assert.equal(contract.has_award, true);
  assert.equal(contract.awarded_value_eur, 90000);
  assert.equal(contract.estimated_value_eur, 75000);
  assert.equal(contract.no_of_bids_received, 3);
  assert.equal(contract.supplier_name, "Awarded Supplier Ltd");
  assert.deepEqual(contract.sources, ["sample-awards", "sample-open"]);
  assert.equal(contract.notice_url, "https://example.test/award/2001");
  assert.equal(contract.tender_submission_deadline, "2099-12-31");
});

Then("the resource ID records should merge into one awarded tender", async function () {
  const contracts = await readJson(path.join(this.tempRoot, "data", "processed", "contracts.json"));
  assert.equal(contracts.length, 1);
  const contract = contracts[0];
  assert.equal(contract.tender_key, "resource:777");
  assert.equal(contract.tender_status, "awarded");
  assert.equal(contract.has_award, true);
  assert.equal(contract.estimated_value_eur, 60000);
  assert.equal(contract.awarded_value_eur, 55000);
  assert.equal(contract.supplier_name, "Resource Winner Ltd");
  assert.deepEqual(contract.sources, ["sample-awards", "sample-open"]);
});

Then("blank bid counts should stay missing while literal zero is preserved", async function () {
  const contracts = await readJson(path.join(this.tempRoot, "data", "processed", "contracts.json"));
  const blank = contracts.find((contract) => contract.title === "Blank bids");
  const zero = contracts.find((contract) => contract.title === "Zero bids");
  assert.ok(blank);
  assert.ok(zero);
  assert.equal(blank.no_of_bids_received, null);
  assert.equal(zero.no_of_bids_received, 0);
});

Then("the processed CSV should be written", async function () {
  const contents = await readFile(path.join(this.tempRoot, "data", "processed", "contracts.csv"), "utf8");
  assert.match(contents, /id,tender_key,sources,source_kind,tender_status,has_award,title,buyer_name/);
  assert.match(contents, /sample-etenders:1001/);
});

Then("the summary index should include tender and award totals", async function () {
  const summary = await readJson(path.join(this.tempRoot, "data", "processed", "summary.json"));
  assert.equal(summary.total_tenders, 4);
  assert.equal(summary.total_contracts, 2);
  assert.equal(summary.total_estimated_value_eur, 1525001);
  assert.equal(summary.total_awarded_value_eur, 1070000);
  assert.equal(summary.unique_suppliers, 2);
  assert.equal(summary.unique_buyers, 4);
  assert.deepEqual(summary.date_range, { min: "2025-01-02", max: "2025-01-05" });
  assert.deepEqual(summary.award_date_range, { min: "2025-03-20", max: "2025-03-21" });
  assert.equal(summary.tenders_by_category["ICT / Software"], 2);
  assert.equal(summary.tenders_by_category.Construction, 1);
  assert.equal(summary.tenders_by_category.Cleaning, 1);
  assert.equal(summary.awards_by_category["ICT / Software"], 2);
  assert.equal(summary.value_allocation_method, "split-evenly");
});

Then("the category index should include tender budget and supplier award share", async function () {
  const byCategory = await readJson(path.join(this.tempRoot, "data", "processed", "by-category.json"));
  const ict = byCategory["ICT / Software"];
  assert.equal(ict.total_tenders, 2);
  assert.equal(ict.total_contracts, 2);
  assert.equal(ict.total_estimated_value_eur, 75001);
  assert.equal(ict.total_awarded_value_eur, 1070000);
  const acme = ict.suppliers.find((supplier) => supplier.supplier === "Acme Software");
  assert.ok(acme);
  assert.equal(acme.award_count, 1);
  assert.equal(acme.percent_of_category_contracts, 50);
  assert.equal(Number(acme.percent_of_category_value.toFixed(2)), 6.54);
  assert.equal(ict.top_buyers_by_tender_count[0].buyer, "Donegal County Council");
});

Then("the company index should allocate supplier award value", async function () {
  const byCompany = await readJson(path.join(this.tempRoot, "data", "processed", "by-company.json"));
  const company = byCompany["Acme Software"];
  assert.ok(company);
  assert.equal(company.display_name, "Acme Software Ltd");
  assert.equal(company.award_count, 1);
  assert.equal(company.allocated_awarded_value_eur, 70000);
  assert.equal(company.buyers_served, 1);
  assert.equal(company.buyers["Donegal County Council"], 1);
  assert.equal(company.categories["ICT / Software"], 1);
  assert.equal(company.contracts[0].allocated_awarded_value_eur, 70000);
});

Then("the buyer index should include tender and supplier breakdowns", async function () {
  const byBuyer = await readJson(path.join(this.tempRoot, "data", "processed", "by-buyer.json"));
  const donegal = byBuyer["Donegal County Council"];
  assert.ok(donegal);
  assert.equal(donegal.tender_count, 1);
  assert.equal(donegal.award_count, 1);
  assert.equal(donegal.estimated_value_eur, 75000);
  assert.equal(donegal.awarded_value_eur, 70000);
  assert.equal(donegal.top_suppliers[0].supplier, "Acme Software");
  assert.equal(donegal.top_suppliers[0].allocated_awarded_value_eur, 70000);

  const cork = byBuyer["Cork City Council"];
  assert.equal(cork.tender_count, 1);
  assert.equal(cork.award_count, 0);
  assert.equal(cork.estimated_value_eur, 1200000);
  assert.deepEqual(cork.top_suppliers, []);
});

Then("the explorer indexes should preserve bid counts and category mix inputs", async function () {
  const byCompany = await readJson(path.join(this.tempRoot, "data", "processed", "by-company.json"));
  const byBuyer = await readJson(path.join(this.tempRoot, "data", "processed", "by-buyer.json"));

  const companyContract = byCompany["Acme Software"].contracts.find((contract) => contract.title === "Network software services");
  assert.ok(companyContract);
  assert.equal(companyContract.no_of_bids_received, 4);
  assert.equal(companyContract.category, "ICT / Software");

  const buyer = byBuyer["Donegal County Council"];
  assert.equal(buyer.categories["ICT / Software"], 1);
  assert.ok(buyer.contracts.some((contract) => contract.no_of_bids_received === 4));

  const cork = byBuyer["Cork City Council"];
  assert.equal(cork.categories.Construction, 1);
  assert.ok(cork.contracts.some((contract) => contract.category === "Construction"));
});

Then("the contract insights index should include bid competitiveness metrics", async function () {
  const insights = await readJson(path.join(this.tempRoot, "data", "processed", "contract-insights.json"));
  assert.equal(insights.overall.total_tenders, 4);
  assert.equal(insights.overall.known_bid_count, 3);
  assert.equal(insights.overall.missing_bid_count, 1);
  assert.equal(insights.overall.zero_bid_count, 0);
  assert.equal(insights.overall.one_bid_count, 1);
  assert.equal(insights.overall.median_bids, 4);
  assert.equal(Number(insights.overall.average_bids.toFixed(2)), 3.33);
  assert.equal(insights.budget_capture.award_to_estimate_count, 2);
  assert.equal(Number(insights.budget_capture.weighted_award_to_estimate_percent.toFixed(2)), 70.16);
  assert.equal(Number(insights.budget_capture.median_award_to_estimate_percent.toFixed(2)), 50000046.67);

  const construction = insights.by_category.find((row) => row.category === "Construction");
  assert.ok(construction);
  assert.equal(construction.known_bid_count, 1);
  assert.equal(construction.median_bids, 5);

  const cleaning = insights.by_category.find((row) => row.category === "Cleaning");
  assert.ok(cleaning);
  assert.equal(cleaning.missing_bid_count, 1);

  const frequentAcme = insights.frequent_awarded_suppliers.find((supplier) => supplier.supplier === "Acme Software");
  assert.ok(frequentAcme);
  assert.equal(frequentAcme.award_count, 1);
  assert.equal(Number(frequentAcme.weighted_award_to_estimate_percent.toFixed(2)), 93.33);
  assert.equal(insights.award_to_estimate_outliers[0].id, "sample-etenders:1001");
  assert.equal(Number(insights.award_to_estimate_outliers[0].award_to_estimate_percent.toFixed(2)), 93.33);
  assert.ok(!insights.award_to_estimate_outliers.some((row) => row.id === "sample-etenders:1004"));

  assert.equal(insights.low_bid_contracts.length, 1);
  assert.equal(insights.low_bid_contracts[0].id, "sample-etenders:1004");
  assert.equal(insights.low_bid_by_category[0].category, "ICT / Software");
  assert.equal(insights.low_bid_by_category[0].one_bid_count, 1);
  assert.equal(insights.low_bid_by_buyer[0].buyer, "Sample County Council");
  assert.equal(insights.low_bid_by_supplier[0].supplier, "Placeholder Supplier");
  assert.equal(insights.low_bid_by_supplier[0].one_bid_count, 1);
  assert.ok(Array.isArray(insights.sme_opportunities));
  assert.ok(insights.sme_opportunities.some((row) => row.category === "ICT / Software"));
  assert.ok(Array.isArray(insights.sme_value_bands));
  assert.ok(insights.sme_value_bands.some((row) => row.band === "EUR50k-100k"));
  assert.ok(Array.isArray(insights.buyer_openness));
  assert.ok(Array.isArray(insights.new_entrant_winners));
  assert.ok(insights.new_entrant_winners.some((row) => row.supplier === "Acme Software"));
  assert.ok(Array.isArray(insights.incumbency_risk));
  assert.ok(insights.incumbency_risk.some((row) => row.category === "ICT / Software"));
  assert.ok(Array.isArray(insights.recurring_demand));
  assert.ok(insights.sme_category_details["ICT / Software"]);
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].buyer_targets));
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].opportunity_contracts));
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].buyer_year_heatmap.cells));
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].opportunity_quadrant));
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].funnel));
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].supplier_flow.links));
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].supplier_flow.nodes));
  assert.ok(insights.sme_category_details["ICT / Software"].supplier_flow.nodes.some((node) => node.type === "buyer"));
  assert.ok(insights.sme_category_details["ICT / Software"].supplier_flow.nodes.some((node) => node.type === "supplier"));
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].buyer_treemap));
  assert.ok(Array.isArray(insights.sme_category_details["ICT / Software"].value_boxplot));
  assert.equal(insights.distributions.supplier_award_counts.find((bin) => bin.label === "1").count, 2);
  assert.equal(insights.distributions.supplier_buyers_served.find((bin) => bin.label === "1").count, 2);
  assert.equal(insights.distributions.bid_counts.find((bin) => bin.label === "1").count, 1);
  assert.ok(insights.distributions.award_values.some((bin) => bin.count > 0));
});

Then("the SME treemap hierarchy should fully cover displayed parent values", async function () {
  const insights = await readJson(path.join(this.tempRoot, "data", "processed", "contract-insights.json"));
  const treemap = insights.sme_category_details["ICT / Software"].buyer_treemap;
  assert.ok(treemap.every((node) => node.id));

  for (const parent of treemap) {
    const children = treemap.filter((node) => node.parent === parent.id);
    if (!children.length) {
      continue;
    }
    const childTotal = children.reduce((total, child) => total + child.value, 0);
    assert.equal(childTotal, parent.value, `Children should cover ${parent.label}`);
  }
});

Then("the built indexes should have internally consistent totals", async function () {
  const summary = await readJson(path.join(this.tempRoot, "data", "processed", "summary.json"));
  const byCategory = await readJson(path.join(this.tempRoot, "data", "processed", "by-category.json"));
  const insights = await readJson(path.join(this.tempRoot, "data", "processed", "contract-insights.json"));

  const categoryTenderTotal = Object.values(byCategory).reduce((total, category) => total + category.total_tenders, 0);
  const categoryAwardedTotal = Object.values(byCategory).reduce((total, category) => total + category.total_awarded_value_eur, 0);
  assert.equal(categoryTenderTotal, summary.total_tenders);
  assert.equal(Number(categoryAwardedTotal.toFixed(2)), Number(summary.total_awarded_value_eur.toFixed(2)));

  const bidDistributionTotal = insights.distributions.bid_counts.reduce((total, bin) => total + bin.count, 0);
  assert.equal(bidDistributionTotal, insights.overall.known_bid_count);

  const lowBidCategoryTotal = insights.low_bid_by_category.reduce((total, row) => total + row.low_bid_count, 0);
  assert.equal(lowBidCategoryTotal, insights.low_bid_contracts.length);
});

Then("the low competition insight indexes should not be capped", async function () {
  const insights = await readJson(path.join(this.tempRoot, "data", "processed", "contract-insights.json"));
  assert.equal(insights.low_bid_contracts.length, 505);
  assert.equal(insights.low_bid_by_buyer.length, 505);
  assert.equal(insights.low_bid_by_supplier.length, 505);
  assert.ok(insights.low_bid_contracts.some((row) => row.awarded_value_eur === 10));
});

Then("the table filter helpers should support numeric, date, and text operators", function () {
  assert.ok(filterOperators("number").some((operator) => operator.value === ">="));
  assert.ok(filterOperators("date").some((operator) => operator.value === "before"));
  assert.ok(filterOperators("text").some((operator) => operator.value === "not-contains"));
  assert.equal(compareFilterValue(5, "3", ">=", "number"), true);
  assert.equal(compareFilterValue(5, "5", "<", "number"), false);
  assert.equal(compareFilterValue("2025-02-01", "2025-01-31", "after", "date"), true);
  assert.equal(compareFilterValue("2025-02-01", "2025-02-01", "before", "date"), false);
  assert.equal(compareFilterValue("Network Software", "software", "contains", "text"), true);
  assert.equal(compareFilterValue("Network Software", "cleaning", "not-contains", "text"), true);
});

Then("the resolver helpers should parse TED publication numbers and eTenders resource IDs", function () {
  assert.equal(publicationNumberFromUrlOrValue("https://ted.europa.eu/en/notice/-/detail/828726-2025"), "828726-2025");
  assert.deepEqual(extractResourceIds("https://www.etenders.gov.ie/epps/dps/prepareViewCfTDPSWS.do?resourceId=123&next=resourceId%3D456"), ["123", "456"]);
  assert.equal(extractContractFolderId("<cbc:ContractFolderID>ABC-123</cbc:ContractFolderID>"), "ABC-123");
  assert.equal(etendersDocumentUrl("123"), "https://www.etenders.gov.ie/epps/dps/prepareViewCfTDPSWS.do?resourceId=123");
});

Then("the dashboard page should be available", async function () {
  const response = await fetch(`http://127.0.0.1:${this.dashboardPort}/`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Irish eTenders Dashboard/);
  assert.match(html, /Category Explorer/);
  assert.match(html, /Contract Insights/);
  assert.match(html, /Zero And One-Bid Contracts By Category/);
  assert.match(html, /Low Competition Detail/);
  assert.match(html, /SME Opportunity/);
  assert.match(html, /Companies By Awards Won/);
  assert.match(html, /Number Of Bids Distribution/);
  assert.match(html, /Buyer Openness Scorecard/);
  assert.match(html, /Recent New Entrant Winners/);
  assert.match(html, /Recurring Buyer Demand/);
  assert.match(html, /SME Category Detail/);
  assert.match(html, /Recommended First Targets/);
  assert.match(html, /Opportunity Contract Examples/);
  assert.match(html, /Buyer \/ Year Heatmap/);
  assert.match(html, /Opportunity Quadrant/);
  assert.match(html, /Opportunity Funnel/);
  assert.match(html, /Buyer \/ Supplier Flow/);
  assert.match(html, /Buyer Value Treemap/);
  assert.match(html, /Buyer Contract Value Spread/);
  assert.match(html, /Contract Table/);
});

Then("the dashboard script should be available", async function () {
  const response = await fetch(`http://127.0.0.1:${this.dashboardPort}/app.js`);
  assert.equal(response.status, 200);
  const script = await response.text();
  assert.match(script, /loadInitialData/);
});

Then("the dashboard script should include company and buyer navigation", async function () {
  const response = await fetch(`http://127.0.0.1:${this.dashboardPort}/app.js`);
  assert.equal(response.status, 200);
  const script = await response.text();
  assert.match(script, /navigateToCompany/);
  assert.match(script, /navigateToBuyer/);
  assert.match(script, /applyRouteFromUrl/);
  assert.match(script, /updateUrl/);
  assert.match(script, /navigateToContractSearch/);
  assert.match(script, /navigateToLowCompetition/);
  assert.match(script, /navigateToSmeCategory/);
  assert.match(script, /resolveTenderDocumentLinks/);
  assert.match(script, /tenderDocsCell/);
  assert.match(script, /replaceCurrentScrollState/);
  assert.match(script, /restoreRouteScroll/);
  assert.match(script, /entityButton/);

  const tableResponse = await fetch(`http://127.0.0.1:${this.dashboardPort}/table.js`);
  assert.equal(tableResponse.status, 200);
  const tableScript = await tableResponse.text();
  assert.match(tableScript, /table-filter-bar/);
  assert.match(tableScript, /tableFilters/);
  assert.match(tableScript, /filterOperators/);
  assert.match(tableScript, /on-or-before/);
  assert.match(tableScript, /not-contains/);
});

Then("the dashboard should load Plotly and resize charts on tab changes", async function () {
  const htmlResponse = await fetch(`http://127.0.0.1:${this.dashboardPort}/`);
  assert.equal(htmlResponse.status, 200);
  const html = await htmlResponse.text();
  assert.match(html, /\/vendor\/plotly\.min\.js/);

  const vendorResponse = await fetch(`http://127.0.0.1:${this.dashboardPort}/vendor/plotly.min.js`);
  assert.equal(vendorResponse.status, 200);

  const appResponse = await fetch(`http://127.0.0.1:${this.dashboardPort}/app.js`);
  assert.equal(appResponse.status, 200);
  const appScript = await appResponse.text();
  assert.match(appScript, /resizeVisiblePlots/);
  assert.match(appScript, /Plotly\.Plots\.resize/);

  const chartsResponse = await fetch(`http://127.0.0.1:${this.dashboardPort}/charts.js`);
  assert.equal(chartsResponse.status, 200);
  const chartScript = await chartsResponse.text();
  assert.match(chartScript, /renderTreemap/);
  assert.match(chartScript, /linkPlotText/);
  assert.match(chartScript, /ResizeObserver/);
});

Then("the dashboard should include explorer bid columns and category mix fallback", async function () {
  const response = await fetch(`http://127.0.0.1:${this.dashboardPort}/app.js`);
  assert.equal(response.status, 200);
  const script = await response.text();
  assert.match(script, /integerColumn\("Bids", \(row\) => row\.no_of_bids_received\)/);
  assert.match(script, /groupedContractRows\(data\.contracts \?\? \[\], \(contract\) => contract\.category \|\| "Other", "count"\)/);
  assert.match(script, /renderBarList\(elements\["buyer-category-chart"\], categoryRows/);
});

Then("the summary data should be available through the server", async function () {
  const response = await fetch(`http://127.0.0.1:${this.dashboardPort}/data/processed/summary.json`);
  assert.equal(response.status, 200);
  const summary = await response.json();
  assert.equal(summary.total_tenders, 4);
  assert.equal(summary.total_contracts, 2);
});

Then("the contract insights data should be available through the server", async function () {
  const response = await fetch(`http://127.0.0.1:${this.dashboardPort}/data/processed/contract-insights.json`);
  assert.equal(response.status, 200);
  const insights = await response.json();
  assert.equal(insights.overall.total_tenders, 4);
  assert.equal(insights.overall.known_bid_count, 3);
});

Then("the server should expose a tender document resolver endpoint", async function () {
  const response = await fetch(`http://127.0.0.1:${this.dashboardPort}/api/resolve-resource-id`);
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error, "Missing url parameter");

  const direct = await fetch(`http://127.0.0.1:${this.dashboardPort}/api/resolve-resource-id?url=${encodeURIComponent("https://www.etenders.gov.ie/epps/dps/prepareViewCfTDPSWS.do?resourceId=12345")}`);
  assert.equal(direct.status, 200);
  const resolved = await direct.json();
  assert.deepEqual(resolved.resource_ids, ["12345"]);
  assert.equal(resolved.links[0], "https://www.etenders.gov.ie/epps/dps/prepareViewCfTDPSWS.do?resourceId=12345");
});

After(async function () {
  await stopServer(this);
  await stopDashboardServer(this);
  if (this.tempRoot) {
    await rm(this.tempRoot, { recursive: true, force: true });
  }
});

async function setupTemporaryProject(world, { sourceUnavailable, writeRawFile }) {
  world.tempRoot = await mkdtemp(path.join(tmpdir(), "etender-viewer-"));
  await mkdir(path.join(world.tempRoot, "config"), { recursive: true });
  await mkdir(path.join(world.tempRoot, "data", "raw"), { recursive: true });
  await mkdir(path.join(world.tempRoot, "data", "cache"), { recursive: true });
  await mkdir(path.join(world.tempRoot, "data", "processed"), { recursive: true });
  world.sourceCsv = sampleCsv;
  world.sourceEtag = '"sample-etag"';

  const sourceUrl = sourceUnavailable
    ? "http://127.0.0.1:1/sample.csv"
    : await startServer(world);

  await writeJson(path.join(world.tempRoot, "config", "sources.json"), [
    {
      id: "sample-etenders",
      name: "Sample eTenders",
      type: "csv",
      url: sourceUrl,
      adapter: "ogp-etenders-contract-notices",
      enabled: true
    }
  ]);
  await writeJson(path.join(world.tempRoot, "config", "category-map.json"), categoryMapFixture());
  await writeJson(path.join(world.tempRoot, "config", "supplier-aliases.json"), {});

  if (writeRawFile) {
    await writeFile(path.join(world.tempRoot, "data", "raw", "sample-etenders.csv"), sampleCsv);
    await writeJson(path.join(world.tempRoot, "data", "cache", "download-manifest.json"), {
      sources: {
        "sample-etenders": {
          source_url: sourceUrl,
          local_filename: "sample-etenders.csv",
          sha256: "fixture",
          file_size: Buffer.byteLength(sampleCsv)
        }
      }
    });
  }
}

function startServer(world) {
  return new Promise((resolve) => {
    world.requestCount = 0;
    world.server = createServer((request, response) => {
      world.requestCount += 1;
      if (request.headers["if-none-match"] === world.sourceEtag) {
        response.writeHead(304, {
          ETag: world.sourceEtag,
          "Last-Modified": "Mon, 01 Jan 2024 00:00:00 GMT"
        });
        response.end();
        return;
      }

      response.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        ETag: world.sourceEtag,
        "Last-Modified": "Mon, 01 Jan 2024 00:00:00 GMT"
      });
      response.end(world.sourceCsv);
    });

    world.server.listen(0, "127.0.0.1", () => {
      const address = world.server.address();
      resolve(`http://127.0.0.1:${address.port}/sample.csv`);
    });
  });
}

async function stopServer(world) {
  if (!world.server) {
    return;
  }

  await new Promise((resolve) => world.server.close(resolve));
  world.server = null;
}

function runNodeScript(scriptPath, rootDir) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: repoRoot,
      env: {
        ...process.env,
        ETENDER_ROOT_DIR: rootDir
      },
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (code) => {
      resolve({
        code,
        stdout,
        stderr,
        combined: `${stdout}${stderr}`
      });
    });
  });
}

function freePort() {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function waitForServer(child, port) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => {
      reject(new Error(`Dashboard server did not start: ${output}`));
    }, 5000);

    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes(`http://127.0.0.1:${port}/`)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Dashboard server exited with ${code}: ${output}`));
    });
  });
}

async function stopDashboardServer(world) {
  if (!world.dashboardServer) {
    return;
  }

  await new Promise((resolve) => {
    world.dashboardServer.once("exit", resolve);
    world.dashboardServer.kill();
    setTimeout(resolve, 1000);
  });
  world.dashboardServer = null;
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function writeOpenAwardSources(world, header, openRow, awardRow) {
  await writeFile(path.join(world.tempRoot, "data", "raw", "sample-open.csv"), `${header}\n${openRow}\n`);
  await writeFile(path.join(world.tempRoot, "data", "raw", "sample-awards.csv"), `${header}\n${awardRow}\n`);
  await writeJson(path.join(world.tempRoot, "config", "sources.json"), [
    {
      id: "sample-open",
      name: "Sample Open",
      type: "csv",
      filename: "sample-open.csv",
      url: "https://example.test/open.csv",
      adapter: "ogp-etenders-contract-notices",
      source_kind: "open",
      source_priority: 10,
      enabled: true
    },
    {
      id: "sample-awards",
      name: "Sample Awards",
      type: "csv",
      filename: "sample-awards.csv",
      url: "https://example.test/awards.csv",
      adapter: "ogp-etenders-contract-notices",
      source_kind: "award-history",
      source_priority: 100,
      enabled: true
    }
  ]);
}

function categoryMapFixture() {
  return [
    {
      category: "Construction",
      cpv_prefixes: ["45"],
      keywords: ["construction", "works"]
    },
    {
      category: "ICT / Software",
      cpv_prefixes: ["48", "72"],
      keywords: ["software", "network"]
    },
    {
      category: "Cleaning",
      cpv_prefixes: ["909"],
      keywords: ["cleaning"]
    },
    {
      category: "Other",
      cpv_prefixes: [],
      keywords: []
    }
  ];
}

function manyLowCompetitionCsv(count) {
  const header = sampleCsv.split("\n")[0];
  const rows = [];
  for (let index = 1; index <= count; index += 1) {
    const estimated = 1000 + index;
    const awarded = index === count ? 10 : 5000 + index;
    rows.push([
      2000 + index,
      "NULL",
      `Buyer ${index}`,
      "NULL",
      "NULL",
      `Low competition tender ${index}`,
      "02/01/2025",
      "Classic",
      "Bespoke",
      "72212200",
      "Networking software",
      "72212200",
      "\"Information and Communication Technology, and Office Equipment\"",
      "Services",
      "National",
      "Open Procedure",
      "14/02/2025",
      "MEAT",
      estimated,
      12,
      "NULL",
      "20/03/2025",
      awarded,
      1,
      1,
      `Supplier ${index} Ltd`,
      1,
      `https://example.test/notice/${2000 + index}`,
      `https://example.test/award/${2000 + index}`,
      "ED Platform"
    ].join(","));
  }
  return `${header}\n${rows.join("\n")}`;
}

function updatedSampleCsv() {
  const [header, ...rows] = sampleCsv.split("\n");
  const updatedRows = rows.map((row) => (
    row.startsWith("1001,")
      ? row.replace(",70000,4,2,", ",90000,4,2,")
      : row
  ));
  updatedRows.push(
    "1005,NULL,Galway City Council,NULL,NULL,Small software support,06/01/2025,Classic,Bespoke,72212200,Networking software,72212200,\"Information and Communication Technology, and Office Equipment\",Services,National,Open Procedure,18/02/2025,MEAT,45000,12,NULL,22/03/2025,42000,1,1,New Entrant Ltd,1,https://example.test/notice/1005,https://example.test/award/1005,ED Platform"
  );
  return `${header}\n${updatedRows.join("\n")}`;
}
