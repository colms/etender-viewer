import {
  makeHistogram,
  renderBarList,
  renderBoxPlot,
  renderFunnel,
  renderHeatmap,
  renderHistogram,
  renderSankey,
  renderScatter,
  renderTreemap
} from "./charts.js";
import { loadBuyers, loadCompanies, loadContracts, loadInitialData, resolveTenderDocumentLinks } from "./data-loader.js";
import { filterContracts, matchingKeys } from "./filters.js";
import { renderTable, sourceLink } from "./table.js";
import {
  clearElement,
  debounce,
  downloadCsv,
  formatDate,
  formatEUR,
  formatInteger,
  formatPercent,
  safeText,
  topEntries
} from "./utils.js";

const state = {
  summary: null,
  byCategory: null,
  contractInsights: null,
  byCompany: null,
  byBuyer: null,
  contracts: null,
  filteredContracts: [],
  lowCompetition: {
    dimension: "category",
    value: ""
  },
  companyIndexPromise: null,
  buyerIndexPromise: null,
  contractsPromise: null
};
const tenderDocsCache = new Map();

const elements = {};
const validTabs = new Set(["overview", "category", "company", "buyer", "contract-insights", "low-competition", "sme-opportunity", "sme-category", "contracts"]);
let restoringRoute = false;

document.addEventListener("DOMContentLoaded", async () => {
  bindElements();
  bindTabs();
  bindControls();

  try {
    const { summary, byCategory, contractInsights } = await loadInitialData();
    state.summary = summary;
    state.byCategory = byCategory;
    state.contractInsights = contractInsights;
    renderInitialDashboard();
    window.history.replaceState({ scrollX: window.scrollX, scrollY: window.scrollY }, "", window.location.href);
    window.addEventListener("popstate", (event) => applyRouteFromUrl({ state: event.state }));
    applyRouteFromUrl({ replace: true });
  } catch (error) {
    document.querySelector("main").prepend(errorNotice(error));
    setStatus("Data load failed", "Run npm run prepare before serving the dashboard.");
  }
});

function bindElements() {
  for (const element of document.querySelectorAll("[id]")) {
    elements[element.id] = element;
  }
}

function bindTabs() {
  document.querySelectorAll(".tab").forEach((button) => {
    button.addEventListener("click", () => activateTab(button.dataset.tab, { push: true }));
  });
}

function bindControls() {
  elements["category-select"].addEventListener("change", () => navigateToCategory(elements["category-select"].value, { push: true, scroll: false }));
  elements["company-search-button"].addEventListener("click", renderCompanyOptions);
  elements["company-search"].addEventListener("input", debounce(renderCompanyOptions, 250));
  elements["company-select"].addEventListener("change", () => navigateToCompany(elements["company-select"].value, { push: true, scroll: false }));
  elements["buyer-search-button"].addEventListener("click", renderBuyerOptions);
  elements["buyer-search"].addEventListener("input", debounce(renderBuyerOptions, 250));
  elements["buyer-select"].addEventListener("change", () => navigateToBuyer(elements["buyer-select"].value, { push: true, scroll: false }));
  elements["low-competition-dimension"].addEventListener("change", () => {
    populateLowCompetitionValues(elements["low-competition-dimension"].value);
    navigateToLowCompetition(elements["low-competition-dimension"].value, elements["low-competition-value"].value, { push: true, scroll: false });
  });
  elements["low-competition-value"].addEventListener("change", () => {
    navigateToLowCompetition(elements["low-competition-dimension"].value, elements["low-competition-value"].value, { push: true, scroll: false });
  });

  const rerenderContracts = debounce(renderContractsTable, 200);
  for (const id of ["contract-search", "contract-category-filter", "contract-year-filter", "contract-status-filter"]) {
    elements[id].addEventListener("input", rerenderContracts);
    elements[id].addEventListener("change", rerenderContracts);
  }
  elements["contract-export-button"].addEventListener("click", exportFilteredContracts);
}

function renderInitialDashboard() {
  setStatus("Processed data loaded", `${state.summary.date_range.min} to ${state.summary.date_range.max}`);
  renderOverview();
  renderContractInsights();
  renderSmeOpportunity();
  renderSmeCategoryDetail(state.contractInsights.sme_opportunities?.[0]?.category ?? "");
  populateLowCompetitionValues("category");
  renderLowCompetitionDetail("category", state.contractInsights.low_bid_by_category[0]?.category ?? "");
  populateCategorySelects();
  renderCategory(Object.keys(state.byCategory).sort()[0]);
}

function renderOverview() {
  renderKpis(elements["overview-kpis"], [
    ["Tenders", formatInteger(state.summary.total_tenders)],
    ["Estimated budget", formatEUR(state.summary.total_estimated_value_eur)],
    ["Awarded contracts", formatInteger(state.summary.total_contracts)],
    ["Open tenders", formatInteger(state.summary.tenders_by_status.open ?? 0)],
    ["Awarded value", formatEUR(state.summary.total_awarded_value_eur)],
    ["Suppliers", formatInteger(state.summary.unique_suppliers)],
    ["Buyers", formatInteger(state.summary.unique_buyers)]
  ]);

  const topBudgetSector = topEntries(state.summary.estimated_value_by_category, 1)[0];
  const topAwardSector = topEntries(state.summary.awarded_value_by_category, 1)[0];
  const topSupplier = state.summary.top_suppliers_by_awarded_value[0];
  const topBuyer = state.summary.top_buyers_by_estimated_value[0];
  renderInsights([
    ["Largest budget sector", `${topBudgetSector.label}: ${formatEUR(topBudgetSector.value)}`],
    ["Largest awarded sector", `${topAwardSector.label}: ${formatEUR(topAwardSector.value)}`],
    ["Top awarded supplier", linkedInsight(topSupplier.supplier, formatEUR(topSupplier.allocated_awarded_value_eur), () => navigateToCompany(topSupplier.supplier, { preserveReturnScroll: true }))],
    ["Top buyer by budget", linkedInsight(topBuyer.buyer, formatEUR(topBuyer.estimated_value_eur), () => navigateToBuyer(topBuyer.buyer, { preserveReturnScroll: true }))]
  ]);

  renderBarList(
    elements["category-budget-chart"],
    topEntries(state.summary.estimated_value_by_category, 10),
    {
      formatValue: formatEUR,
      onClickLabel: (row) => navigateToCategory(row.label, { preserveReturnScroll: true })
    }
  );
  renderBarList(
    elements["category-awards-chart"],
    topEntries(state.summary.awards_by_category, 10),
    {
      formatValue: formatInteger,
      onClickLabel: (row) => navigateToCategory(row.label, { preserveReturnScroll: true })
    }
  );
  renderBarList(
    elements["awarded-year-chart"],
    topEntries(state.summary.awarded_value_by_year, 20).sort((a, b) => a.label.localeCompare(b.label)),
    { limit: 20, formatValue: formatEUR }
  );
  renderBarList(
    elements["top-buyers-chart"],
    state.summary.top_buyers_by_estimated_value.slice(0, 10).map((row) => ({ label: row.buyer, value: row.estimated_value_eur })),
    { formatValue: formatEUR, onClickLabel: (row) => navigateToBuyer(row.label, { preserveReturnScroll: true }) }
  );
  renderHistogram(elements["overview-supplier-awards-histogram"], state.contractInsights.distributions.supplier_award_counts);
  renderHistogram(elements["overview-award-value-histogram"], state.contractInsights.distributions.award_values);
}

function renderContractInsights() {
  const insights = state.contractInsights;
  const overall = insights.overall;
  renderKpis(elements["contract-insights-kpis"], [
    ["Known bid counts", `${formatInteger(overall.known_bid_count)} of ${formatInteger(overall.total_tenders)}`],
    ["Zero-bid tenders", formatInteger(overall.zero_bid_count)],
    ["One-bid tenders", formatInteger(overall.one_bid_count)],
    ["Single bid or less", formatPercent(overall.single_bid_or_less_rate)],
    ["Median bids", safeNumber(overall.median_bids)],
    ["Average bids", safeNumber(overall.average_bids)],
    ["Budget won", formatPercent(insights.budget_capture.weighted_award_to_estimate_percent)],
    ["Median budget won", formatPercentOrUnknown(insights.budget_capture.median_award_to_estimate_percent)],
    ["P90 budget won", formatPercentOrUnknown(insights.budget_capture.p90_award_to_estimate_percent)]
  ]);

  renderBarList(
    elements["low-competition-category-chart"],
    insights.low_competition_categories.map((row) => ({
      label: row.category,
      value: row.single_bid_or_less_rate
    })),
    {
      formatValue: (value) => formatPercent(value),
      onClickLabel: (row) => navigateToCategory(row.label, { preserveReturnScroll: true })
    }
  );

  renderBarList(
    elements["median-bids-category-chart"],
    [...insights.by_category]
      .filter((row) => row.median_bids !== null)
      .sort((a, b) => Number(b.median_bids) - Number(a.median_bids))
      .map((row) => ({ label: row.category, value: row.median_bids })),
    {
      formatValue: (value) => safeNumber(value),
      onClickLabel: (row) => navigateToCategory(row.label, { preserveReturnScroll: true })
    }
  );

  renderBarList(
    elements["low-competition-procedure-chart"],
    insights.low_competition_procedures.map((row) => ({
      label: row.procedure_type,
      value: row.single_bid_or_less_rate
    })),
    { formatValue: (value) => formatPercent(value) }
  );

  renderBarList(
    elements["bid-known-year-chart"],
    insights.by_year.map((row) => ({
      label: row.year,
      value: row.known_bid_count
    })),
    { limit: 20, formatValue: formatInteger }
  );

  renderBarList(
    elements["frequent-awarded-suppliers-chart"],
    insights.frequent_awarded_suppliers.map((row) => ({
      label: row.supplier,
      value: row.award_count
    })),
    {
      formatValue: formatInteger,
      onClickLabel: (row) => navigateToCompany(row.label, { preserveReturnScroll: true })
    }
  );

  renderBarList(
    elements["budget-capture-suppliers-chart"],
    insights.top_budget_capture_suppliers.map((row) => ({
      label: row.supplier,
      value: row.weighted_award_to_estimate_percent
    })),
    {
      formatValue: (value) => formatPercent(value),
      onClickLabel: (row) => navigateToCompany(row.label, { preserveReturnScroll: true })
    }
  );

  renderBarList(
    elements["award-estimate-outlier-chart"],
    insights.award_to_estimate_outliers.slice(0, 10).map((row) => ({
      label: row.title,
      value: row.award_to_estimate_percent,
      contract: row
    })),
    {
      formatValue: (value) => formatPercent(value),
      onClickLabel: (row) => navigateToContractSearch(row.contract.title, { preserveReturnScroll: true })
    }
  );
  renderHistogram(elements["bid-count-histogram"], insights.distributions.bid_counts);
  renderHistogram(elements["supplier-buyers-served-histogram"], insights.distributions.supplier_buyers_served);
  renderHistogram(elements["buyer-tender-count-histogram"], insights.distributions.buyer_tender_counts);
  renderHistogram(elements["estimated-value-histogram"], insights.distributions.estimated_values);

  renderTable(elements["bid-category-table"], [
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToLowCompetition("category", row.category, { preserveReturnScroll: true })) },
    integerColumn("Tenders", (row) => row.total_tenders),
    integerColumn("Known bids", (row) => row.known_bid_count),
    integerColumn("Missing bids", (row) => row.missing_bid_count),
    integerColumn("Zero bids", (row) => row.zero_bid_count),
    integerColumn("One bid", (row) => row.one_bid_count),
    percentColumn("Single or zero", (row) => row.single_bid_or_less_rate),
    numberColumn("Median bids", (row) => row.median_bids),
    numberColumn("Avg bids", (row) => row.average_bids),
    percentOptionalColumn("Budget won", (row) => row.weighted_award_to_estimate_percent)
  ], insights.by_category, { limit: 50 });

  renderTable(elements["low-bid-category-table"], [
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToCategory(row.category, { preserveReturnScroll: true })) },
    integerColumn("Zero bids", (row) => row.zero_bid_count),
    integerColumn("One bid", (row) => row.one_bid_count),
    integerColumn("Total", (row) => row.low_bid_count),
    eurColumn("Awarded value", (row) => row.total_awarded_value_eur)
  ], insights.low_bid_by_category, { limit: 25 });

  renderTable(elements["low-bid-buyer-table"], [
    { header: "Buyer", value: (row) => entityButton(row.buyer, () => navigateToLowCompetition("buyer", row.buyer, { preserveReturnScroll: true })) },
    integerColumn("Zero bids", (row) => row.zero_bid_count),
    integerColumn("One bid", (row) => row.one_bid_count),
    integerColumn("Total", (row) => row.low_bid_count),
    eurColumn("Awarded value", (row) => row.total_awarded_value_eur)
  ], insights.low_bid_by_buyer, { limit: 25 });

  renderTable(elements["low-bid-supplier-table"], [
    { header: "Awarded supplier", value: (row) => row.supplier === "Unknown" ? entityButton("Unknown", () => navigateToLowCompetition("supplier", "Unknown", { preserveReturnScroll: true })) : entityButton(row.supplier, () => navigateToLowCompetition("supplier", row.supplier, { preserveReturnScroll: true })) },
    integerColumn("Zero bids", (row) => row.zero_bid_count),
    integerColumn("One bid", (row) => row.one_bid_count),
    integerColumn("Total", (row) => row.low_bid_count),
    eurColumn("Awarded value", (row) => row.allocated_awarded_value_eur)
  ], insights.low_bid_by_supplier, { limit: 25 });

  renderTable(elements["frequent-awarded-suppliers-table"], [
    { header: "Supplier", value: (row) => entityButton(row.supplier, () => navigateToCompany(row.supplier, { preserveReturnScroll: true })) },
    integerColumn("Awards", (row) => row.award_count),
    eurColumn("Awarded value", (row) => row.allocated_awarded_value_eur),
    eurColumn("Estimated budget", (row) => row.allocated_estimated_value_eur),
    percentOptionalColumn("Budget won", (row) => row.weighted_award_to_estimate_percent),
    integerColumn("Comparable awards", (row) => row.budget_capture_count)
  ], insights.frequent_awarded_suppliers, { limit: 50 });

  renderTable(elements["low-bid-contract-table"], [
    { header: "Title", value: (row) => entityButton(row.title, () => navigateToContractSearch(row.title, { preserveReturnScroll: true })) },
    integerColumn("Bids", (row) => row.no_of_bids_received),
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown" },
    { header: "Supplier", value: (row) => supplierButtons(row, { lowCompetition: true }) },
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToCategory(row.category, { preserveReturnScroll: true })) },
    eurColumn("Awarded", (row) => row.awarded_value_eur)
  ], insights.low_bid_contracts, { limit: 100 });

  renderTable(elements["award-estimate-outlier-table"], [
    { header: "Title", value: (row) => contractTitleLink(row) },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown" },
    { header: "Supplier", value: (row) => supplierButtons(row) },
    { header: "Category", value: (row) => row.category },
    eurColumn("Estimated", (row) => row.estimated_value_eur),
    eurColumn("Awarded", (row) => row.awarded_value_eur),
    percentOptionalColumn("% budget won", (row) => row.award_to_estimate_percent)
  ], insights.award_to_estimate_outliers, { limit: 50 });
}

function renderSmeOpportunity() {
  const opportunities = state.contractInsights.sme_opportunities ?? [];
  const top = opportunities[0];
  const topLowCompetition = [...opportunities].sort((a, b) => b.single_bid_or_less_rate - a.single_bid_or_less_rate)[0];
  const topVolume = [...opportunities].sort((a, b) => b.total_tenders - a.total_tenders)[0];

  renderKpis(elements["sme-opportunity-kpis"], [
    ["Best category", top?.category ?? "Unknown"],
    ["Best score", top ? safeNumber(top.opportunity_score) : "Unknown"],
    ["Most low-competition", topLowCompetition ? `${topLowCompetition.category} (${formatPercent(topLowCompetition.single_bid_or_less_rate)})` : "Unknown"],
    ["Largest volume", topVolume ? `${topVolume.category} (${formatInteger(topVolume.total_tenders)})` : "Unknown"]
  ]);

  renderBarList(
    elements["sme-opportunity-chart"],
    opportunities.slice(0, 10).map((row) => ({ label: row.category, value: row.opportunity_score })),
    {
      formatValue: (value) => safeNumber(value),
      onClickLabel: (row) => navigateToSmeCategory(row.label, { preserveReturnScroll: true })
    }
  );

  renderBarList(
    elements["sme-low-competition-chart"],
    [...opportunities]
      .sort((a, b) => b.single_bid_or_less_rate - a.single_bid_or_less_rate)
      .slice(0, 10)
      .map((row) => ({ label: row.category, value: row.single_bid_or_less_rate })),
    {
      formatValue: (value) => formatPercent(value),
      onClickLabel: (row) => navigateToSmeCategory(row.label, { preserveReturnScroll: true })
    }
  );
  renderHistogram(elements["sme-supplier-awards-histogram"], state.contractInsights.distributions.supplier_award_counts);
  renderHistogram(elements["sme-award-value-histogram"], state.contractInsights.distributions.award_values);
  renderHistogram(elements["sme-buyers-served-histogram"], state.contractInsights.distributions.supplier_buyers_served);
  renderHistogram(elements["sme-bid-count-histogram"], state.contractInsights.distributions.bid_counts);
  renderBarList(
    elements["sme-value-band-chart"],
    (state.contractInsights.sme_value_bands ?? []).map((row) => ({ label: row.band, value: row.tender_count })),
    { formatValue: formatInteger }
  );
  renderBarList(
    elements["sme-buyer-openness-chart"],
    (state.contractInsights.buyer_openness ?? []).slice(0, 10).map((row) => ({ label: row.buyer, value: row.openness_score })),
    {
      formatValue: (value) => safeNumber(value),
      onClickLabel: (row) => navigateToBuyer(row.label, { preserveReturnScroll: true })
    }
  );
  renderBarList(
    elements["sme-incumbency-chart"],
    [...(state.contractInsights.incumbency_risk ?? [])]
      .sort((a, b) => a.incumbency_risk_score - b.incumbency_risk_score)
      .slice(0, 10)
      .map((row) => ({ label: row.category, value: 100 - row.incumbency_risk_score })),
    {
      formatValue: (value) => safeNumber(value),
      onClickLabel: (row) => navigateToSmeCategory(row.label, { preserveReturnScroll: true })
    }
  );
  renderBarList(
    elements["sme-recurring-demand-chart"],
    (state.contractInsights.recurring_demand ?? []).slice(0, 10).map((row) => ({
      label: `${row.buyer}: ${row.category}`,
      value: row.tender_count,
      row
    })),
    {
      formatValue: formatInteger,
      onClickLabel: (entry) => navigateToBuyer(entry.row.buyer, { preserveReturnScroll: true })
    }
  );

  renderTable(elements["sme-opportunity-table"], [
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToSmeCategory(row.category, { preserveReturnScroll: true })), sortValue: (row) => row.category },
    numberColumn("Score", (row) => row.opportunity_score),
    integerColumn("Tenders", (row) => row.total_tenders),
    percentColumn("Single/zero bid", (row) => row.single_bid_or_less_rate),
    numberColumn("Median bids", (row) => row.median_bids),
    eurColumn("Avg estimated value", (row) => row.average_estimated_value_eur),
    eurColumn("Estimated budget", (row) => row.total_estimated_value_eur),
    percentOptionalColumn("Budget won", (row) => row.weighted_award_to_estimate_percent)
  ], opportunities, { limit: 50 });

  renderTable(elements["sme-buyer-openness-table"], [
    { header: "Buyer", value: (row) => entityButton(row.buyer, () => navigateToBuyer(row.buyer, { preserveReturnScroll: true })), sortValue: (row) => row.buyer },
    numberColumn("Score", (row) => row.openness_score),
    integerColumn("Tenders", (row) => row.tender_count),
    integerColumn("SME-friendly", (row) => row.sme_friendly_count),
    percentColumn("SME-friendly rate", (row) => row.sme_friendly_rate),
    percentColumn("New entrant awards", (row) => row.new_entrant_award_rate),
    percentColumn("Single/zero bid", (row) => row.single_bid_or_less_rate),
    eurColumn("Estimated budget", (row) => row.total_estimated_value_eur)
  ], state.contractInsights.buyer_openness ?? [], { limit: 50 });

  renderTable(elements["sme-new-entrant-table"], [
    { header: "Supplier", value: (row) => entityButton(row.supplier, () => navigateToCompany(row.supplier, { preserveReturnScroll: true })), sortValue: (row) => row.supplier },
    dateColumn("First award", (row) => row.first_award_date),
    { header: "Title", value: (row) => entityButton(row.title, () => navigateToContractSearch(row.title, { preserveReturnScroll: true })), sortValue: (row) => row.title },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown", sortValue: (row) => row.buyer_name },
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToCategory(row.category, { preserveReturnScroll: true })), sortValue: (row) => row.category },
    eurColumn("Awarded", (row) => row.awarded_value_eur),
    integerColumn("Bids", (row) => row.no_of_bids_received)
  ], state.contractInsights.new_entrant_winners ?? [], { limit: 50 });

  renderTable(elements["sme-recurring-demand-table"], [
    { header: "Buyer", value: (row) => entityButton(row.buyer, () => navigateToBuyer(row.buyer, { preserveReturnScroll: true })), sortValue: (row) => row.buyer },
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToCategory(row.category, { preserveReturnScroll: true })), sortValue: (row) => row.category },
    integerColumn("Tenders", (row) => row.tender_count),
    integerColumn("Active years", (row) => row.active_years),
    textColumn("Latest year", (row) => row.latest_year),
    eurColumn("Avg estimate", (row) => row.average_estimated_value_eur),
    numberColumn("Median bids", (row) => row.median_bids)
  ], state.contractInsights.recurring_demand ?? [], { limit: 50 });
}

function renderSmeCategoryDetail(category) {
  const details = state.contractInsights.sme_category_details?.[category];
  if (!details) {
    return;
  }

  elements["sme-category-title"].textContent = `${category} SME Detail`;
  elements["sme-category-subtitle"].textContent = "Category-specific buyers, new entrant examples, contract sizes, incumbency, and recurring demand.";
  renderKpis(elements["sme-category-kpis"], [
    ["Tenders", formatInteger(details.overview.tender_count)],
    ["Awards", formatInteger(details.overview.award_count)],
    ["Buyers", formatInteger(details.overview.buyer_count)],
    ["Suppliers", formatInteger(details.overview.supplier_count)],
    ["SME-friendly", `${formatInteger(details.overview.sme_friendly_count)} (${formatPercent(details.overview.sme_friendly_rate)})`],
    ["Low competition", formatPercent(details.overview.low_competition_rate)],
    ["Median bids", safeNumber(details.overview.median_bids)],
    ["Estimated budget", formatEUR(details.overview.total_estimated_value_eur)]
  ]);

  renderBarList(
    elements["sme-category-buyers-chart"],
    details.buyer_targets.slice(0, 10).map((row) => ({ label: row.buyer, value: row.target_score })),
    {
      formatValue: (value) => safeNumber(value),
      onClickLabel: (row) => navigateToBuyer(row.label, { preserveReturnScroll: true })
    }
  );
  renderBarList(
    elements["sme-category-value-band-chart"],
    details.value_bands.map((row) => ({ label: row.band, value: row.tender_count })),
    { formatValue: formatInteger }
  );
  renderBarList(
    elements["sme-category-incumbency-chart"],
    details.incumbent_suppliers.slice(0, 10).map((row) => ({ label: row.supplier, value: row.award_share })),
    {
      formatValue: (value) => formatPercent(value),
      onClickLabel: (row) => navigateToCompany(row.label, { preserveReturnScroll: true })
    }
  );
  renderBarList(
    elements["sme-category-recurring-chart"],
    details.recurring_buyers.slice(0, 10).map((row) => ({ label: row.buyer, value: row.tender_count })),
    {
      formatValue: formatInteger,
      onClickLabel: (row) => navigateToBuyer(row.label, { preserveReturnScroll: true })
    }
  );
  renderHeatmap(elements["sme-category-heatmap"], details.buyer_year_heatmap, {
    onClickCell: (cell) => navigateToBuyer(cell.buyer, { preserveReturnScroll: true })
  });
  renderScatter(
    elements["sme-category-scatter"],
    details.opportunity_quadrant,
    {
      xLabel: "Low competition",
      yLabel: "SME-sized",
      onClickPoint: (row) => navigateToBuyer(row.buyer, { preserveReturnScroll: true })
    }
  );
  renderFunnel(elements["sme-category-funnel"], details.funnel, { formatValue: formatInteger });
  renderSankey(elements["sme-category-sankey"], details.supplier_flow, {
    onClickNode: (node) => {
      if (node?.type === "supplier") navigateToCompany(node.supplier, { preserveReturnScroll: true });
      if (node?.type === "buyer") navigateToBuyer(node.buyer, { preserveReturnScroll: true });
      if (node?.type === "category") navigateToSmeCategory(node.category, { preserveReturnScroll: true });
    }
  });
  renderTreemap(
    elements["sme-category-treemap"],
    details.buyer_treemap,
    {
      height: 640,
      onClickNode: (row) => {
        if (row?.buyer) navigateToBuyer(row.buyer, { preserveReturnScroll: true });
        else if (row?.label) navigateToSmeCategory(row.label, { preserveReturnScroll: true });
      }
    }
  );
  renderBoxPlot(elements["sme-category-boxplot"], details.value_boxplot, {
    yLabel: "Contract value EUR",
    onClickSeries: (row) => navigateToBuyer(row.label, { preserveReturnScroll: true })
  });

  renderTable(elements["sme-category-buyer-table"], [
    { header: "Buyer", value: (row) => entityButton(row.buyer, () => navigateToBuyer(row.buyer, { preserveReturnScroll: true })), sortValue: (row) => row.buyer },
    numberColumn("Target score", (row) => row.target_score),
    integerColumn("Tenders", (row) => row.tender_count),
    integerColumn("Active years", (row) => row.active_years),
    integerColumn("SME-friendly", (row) => row.sme_friendly_count),
    percentColumn("SME-friendly rate", (row) => row.sme_friendly_rate),
    percentColumn("Low competition", (row) => row.low_competition_rate),
    percentColumn("New entrant awards", (row) => row.new_entrant_award_rate),
    eurColumn("Avg estimate", (row) => row.average_estimated_value_eur)
  ], details.buyer_targets, { limit: 50 });

  renderTable(elements["sme-category-new-entrant-table"], [
    { header: "Supplier", value: (row) => entityButton(row.supplier, () => navigateToCompany(row.supplier, { preserveReturnScroll: true })), sortValue: (row) => row.supplier },
    dateColumn("First award", (row) => row.first_award_date),
    { header: "Title", value: (row) => entityButton(row.title, () => navigateToContractSearch(row.title, { preserveReturnScroll: true })), sortValue: (row) => row.title },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown", sortValue: (row) => row.buyer_name },
    eurColumn("Awarded", (row) => row.awarded_value_eur),
    integerColumn("Bids", (row) => row.no_of_bids_received)
  ], details.new_entrant_winners, { limit: 50 });

  renderTable(elements["sme-category-contract-table"], [
    { header: "Title", value: (row) => entityButton(row.title, () => navigateToContractSearch(row.title, { preserveReturnScroll: true })), sortValue: (row) => row.title },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown", sortValue: (row) => row.buyer_name },
    { header: "Supplier", value: (row) => supplierButtons(row), sortValue: (row) => row.supplier_normalized || row.supplier_name },
    dateColumn("Published", (row) => row.publication_date),
    integerColumn("Bids", (row) => row.no_of_bids_received),
    eurColumn("Estimated", (row) => row.estimated_value_eur),
    eurColumn("Awarded", (row) => row.awarded_value_eur)
  ], details.opportunity_contracts, { limit: 100 });
}

function populateLowCompetitionValues(dimension) {
  const values = lowCompetitionValues(dimension);
  fillSelect(elements["low-competition-value"], values);
}

function renderLowCompetitionDetail(dimension, value) {
  if (!value) {
    return;
  }

  state.lowCompetition = { dimension, value };
  elements["low-competition-dimension"].value = dimension;
  populateLowCompetitionValues(dimension);
  elements["low-competition-value"].value = value;

  const contracts = lowCompetitionContracts(dimension, value);
  const zeroBidCount = contracts.filter((contract) => contract.no_of_bids_received === 0).length;
  const oneBidCount = contracts.filter((contract) => contract.no_of_bids_received === 1).length;
  const awardedCount = contracts.filter((contract) => contract.has_award).length;
  const estimatedValue = contracts.reduce((total, contract) => total + (contract.estimated_value_eur ?? 0), 0);
  const awardedValue = contracts.reduce((total, contract) => total + (contract.awarded_value_eur ?? 0), 0);

  elements["low-competition-subtitle"].textContent = `${dimensionLabel(dimension)}: ${value}`;
  renderKpis(elements["low-competition-kpis"], [
    ["Low-competition tenders", formatInteger(contracts.length)],
    ["Zero-bid tenders", formatInteger(zeroBidCount)],
    ["One-bid tenders", formatInteger(oneBidCount)],
    ["Awarded", formatInteger(awardedCount)],
    ["Estimated budget", formatEUR(estimatedValue)],
    ["Awarded value", formatEUR(awardedValue)]
  ]);

  renderBarList(
    elements["low-competition-buyers-chart"],
    groupedContractRows(contracts, (contract) => contract.buyer_name || "Unknown", "count").slice(0, 15),
    {
      formatValue: formatInteger,
      onClickLabel: (row) => navigateToBuyer(row.label, { preserveReturnScroll: true })
    }
  );
  renderBarList(
    elements["low-competition-suppliers-chart"],
    groupedContractRows(contracts, (contract) => firstSupplierName(contract), "awardedValue").slice(0, 15),
    {
      formatValue: formatEUR,
      onClickLabel: (row) => row.label !== "Unknown" ? navigateToCompany(row.label, { preserveReturnScroll: true }) : null
    }
  );
  renderHistogram(
    elements["low-competition-award-value-histogram"],
    makeHistogram(contracts.map((contract) => contract.awarded_value_eur), valueBins())
  );
  renderHistogram(
    elements["low-competition-estimated-value-histogram"],
    makeHistogram(contracts.map((contract) => contract.estimated_value_eur), valueBins())
  );

  renderTable(elements["low-competition-contract-table"], [
    { header: "Title", value: (row) => entityButton(row.title, () => navigateToContractSearch(row.title, { preserveReturnScroll: true })), sortValue: (row) => row.title },
    integerColumn("Bids", (row) => row.no_of_bids_received),
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToLowCompetition("buyer", row.buyer_name, { preserveReturnScroll: true })) : "Unknown", sortValue: (row) => row.buyer_name },
    { header: "Supplier", value: (row) => supplierButtons(row), sortValue: (row) => row.supplier_normalized || row.supplier_name },
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToLowCompetition("category", row.category, { preserveReturnScroll: true })), sortValue: (row) => row.category },
    dateColumn("Published", (row) => row.publication_date),
    eurColumn("Estimated", (row) => row.estimated_value_eur),
    eurColumn("Awarded", (row) => row.awarded_value_eur)
  ], contracts, { limit: 200 });
}

function textColumn(header, getter) {
  return { header, value: getter, sortValue: getter };
}

function integerColumn(header, getter) {
  return {
    header,
    value: (row) => formatInteger(getter(row)),
    sortValue: getter,
    numeric: true
  };
}

function eurColumn(header, getter) {
  return {
    header,
    value: (row) => formatEUR(getter(row)),
    sortValue: getter,
    numeric: true
  };
}

function percentColumn(header, getter) {
  return {
    header,
    value: (row) => formatPercent(getter(row)),
    sortValue: getter,
    numeric: true
  };
}

function percentOptionalColumn(header, getter) {
  return {
    header,
    value: (row) => formatPercentOrUnknown(getter(row)),
    sortValue: getter,
    numeric: true
  };
}

function numberColumn(header, getter) {
  return {
    header,
    value: (row) => safeNumber(getter(row)),
    sortValue: getter,
    numeric: true
  };
}

function dateColumn(header, getter) {
  return {
    header,
    value: (row) => formatDate(getter(row)),
    sortValue: getter
  };
}

function lowCompetitionValues(dimension) {
  const insights = state.contractInsights;
  if (dimension === "buyer") {
    return insights.low_bid_by_buyer.map((row) => row.buyer);
  }
  if (dimension === "supplier") {
    return insights.low_bid_by_supplier.map((row) => row.supplier);
  }
  return insights.low_bid_by_category.map((row) => row.category);
}

function lowCompetitionContracts(dimension, value) {
  return state.contractInsights.low_bid_contracts.filter((contract) => {
    if (dimension === "buyer") {
      return (contract.buyer_name || "Unknown") === value;
    }
    if (dimension === "supplier") {
      return supplierTargets(contract).includes(value);
    }
    return (contract.category || "Other") === value;
  });
}

function groupedContractRows(contracts, keyFn, metric) {
  const groups = new Map();
  for (const contract of contracts) {
    const key = keyFn(contract);
    if (!groups.has(key)) {
      groups.set(key, { label: key, count: 0, awardedValue: 0 });
    }
    const group = groups.get(key);
    group.count += 1;
    group.awardedValue += contract.awarded_value_eur ?? 0;
  }
  return [...groups.values()]
    .map((row) => ({ label: row.label, value: metric === "awardedValue" ? row.awardedValue : row.count }))
    .sort((a, b) => Number(b.value) - Number(a.value) || a.label.localeCompare(b.label));
}

function firstSupplierName(contract) {
  return supplierTargets(contract)[0] ?? "Unknown";
}

function supplierTargets(contract) {
  if (contract.supplier_normalized_names?.length) {
    return contract.supplier_normalized_names;
  }
  if (contract.supplier_normalized) {
    return contract.supplier_normalized.split(";").map((name) => name.trim()).filter(Boolean);
  }
  return ["Unknown"];
}

function dimensionLabel(dimension) {
  if (dimension === "buyer") return "Buyer";
  if (dimension === "supplier") return "Awarded supplier";
  return "Category";
}

function renderInsights(items) {
  clearElement(elements["overview-insights"]);
  for (const [label, value] of items) {
    const node = document.createElement("div");
    node.className = "insight";
    const title = document.createElement("b");
    title.textContent = label;
    const detail = document.createElement("span");
    if (value instanceof Node) {
      detail.append(value);
    } else {
      detail.textContent = value;
    }
    node.append(title, detail);
    elements["overview-insights"].append(node);
  }
}

function populateCategorySelects() {
  const categories = Object.keys(state.byCategory).sort();
  fillSelect(elements["category-select"], categories);
  fillSelect(elements["contract-category-filter"], ["", ...categories], "All");
}

function renderCategory(category) {
  if (!category || !state.byCategory[category]) {
    return;
  }

  elements["category-select"].value = category;
  const data = state.byCategory[category];
  renderKpis(elements["category-kpis"], [
    ["Tenders", formatInteger(data.total_tenders)],
    ["Estimated budget", formatEUR(data.total_estimated_value_eur)],
    ["Awards", formatInteger(data.total_contracts)],
    ["Awarded value", formatEUR(data.total_awarded_value_eur)],
    ["Avg award", formatEUR(data.average_awarded_value_eur)]
  ]);

  renderBarList(
    elements["category-supplier-count-chart"],
    data.top_suppliers_by_count.map((row) => ({ label: row.supplier, value: row.award_count })),
    { formatValue: formatInteger, onClickLabel: (row) => navigateToCompany(row.label, { preserveReturnScroll: true }) }
  );
  renderBarList(
    elements["category-supplier-value-chart"],
    data.top_suppliers_by_value.map((row) => ({ label: row.supplier, value: row.allocated_awarded_value_eur })),
    { formatValue: formatEUR, onClickLabel: (row) => navigateToCompany(row.label, { preserveReturnScroll: true }) }
  );
  renderHistogram(
    elements["category-supplier-awards-histogram"],
    makeHistogram(data.suppliers.map((supplier) => supplier.award_count), countBins())
  );
  renderHistogram(
    elements["category-buyers-served-histogram"],
    makeHistogram(data.suppliers.map((supplier) => supplier.buyers_served), buyerServedBins())
  );
  renderTable(elements["category-supplier-table"], [
    { header: "Supplier", value: (row) => entityButton(row.supplier, () => navigateToCompany(row.supplier, { preserveReturnScroll: true })) },
    integerColumn("Awards", (row) => row.award_count),
    percentColumn("% awards", (row) => row.percent_of_category_contracts),
    eurColumn("Awarded value", (row) => row.allocated_awarded_value_eur),
    percentColumn("% value", (row) => row.percent_of_category_value),
    eurColumn("Avg award", (row) => row.average_awarded_value),
    integerColumn("Buyers served", (row) => row.buyers_served)
  ], data.suppliers, { limit: 50 });
}

async function ensureCompanyIndex() {
  if (state.byCompany) {
    return;
  }
  if (state.companyIndexPromise) {
    await state.companyIndexPromise;
    return;
  }
  showLoading("company-loading", true);
  state.companyIndexPromise = loadCompanies();
  state.byCompany = await state.companyIndexPromise;
  state.companyIndexPromise = null;
  showLoading("company-loading", false);
  renderCompanyOptions();
}

function renderCompanyOptions() {
  if (!state.byCompany) return;
  const matches = matchingKeys(state.byCompany, elements["company-search"].value, 200);
  fillSelect(elements["company-select"], matches);
  if (matches[0]) {
    renderCompany(matches[0]);
  }
}

function renderCompany(companyName) {
  const data = state.byCompany?.[companyName];
  if (!data) return;
  elements["company-select"].value = companyName;
  renderKpis(elements["company-kpis"], [
    ["Awards won", formatInteger(data.award_count)],
    ["Allocated awarded value", formatEUR(data.allocated_awarded_value_eur)],
    ["Buyers served", formatInteger(data.buyers_served)],
    ["Avg award", formatEUR(data.average_awarded_value)]
  ]);
  renderBarList(elements["company-category-chart"], objectRows(data.categories), {
    formatValue: formatInteger,
    onClickLabel: (row) => navigateToCategory(row.label, { preserveReturnScroll: true })
  });
  renderBarList(elements["company-buyer-chart"], objectRows(data.buyers), {
    formatValue: formatInteger,
    onClickLabel: (row) => navigateToBuyer(row.label, { preserveReturnScroll: true })
  });
  renderHistogram(
    elements["company-award-value-histogram"],
    makeHistogram(data.contracts.map((contract) => contract.allocated_awarded_value_eur ?? contract.awarded_value_eur), valueBins())
  );
  renderHistogram(
    elements["company-bid-count-histogram"],
    makeHistogram(data.contracts.map((contract) => contract.no_of_bids_received), bidBins())
  );
  renderContractSummaryTable(elements["company-contracts-table"], data.contracts, 50);
}

async function ensureBuyerIndex() {
  if (state.byBuyer) {
    return;
  }
  if (state.buyerIndexPromise) {
    await state.buyerIndexPromise;
    return;
  }
  showLoading("buyer-loading", true);
  state.buyerIndexPromise = loadBuyers();
  state.byBuyer = await state.buyerIndexPromise;
  state.buyerIndexPromise = null;
  showLoading("buyer-loading", false);
  renderBuyerOptions();
}

function renderBuyerOptions() {
  if (!state.byBuyer) return;
  const matches = matchingKeys(state.byBuyer, elements["buyer-search"].value, 200);
  fillSelect(elements["buyer-select"], matches);
  if (matches[0]) {
    renderBuyer(matches[0]);
  }
}

function renderBuyer(buyerName) {
  const data = state.byBuyer?.[buyerName];
  if (!data) return;
  const indexedCategoryRows = objectRows(data.categories);
  const categoryRows = indexedCategoryRows.length
    ? indexedCategoryRows
    : groupedContractRows(data.contracts ?? [], (contract) => contract.category || "Other", "count").slice(0, 15);
  elements["buyer-select"].value = buyerName;
  renderKpis(elements["buyer-kpis"], [
    ["Tenders issued", formatInteger(data.tender_count)],
    ["Estimated budget", formatEUR(data.estimated_value_eur)],
    ["Awards", formatInteger(data.award_count)],
    ["Awarded value", formatEUR(data.awarded_value_eur)],
    ["Avg tender budget", formatEUR(data.average_estimated_value_eur)]
  ]);
  renderBarList(elements["buyer-category-chart"], categoryRows, {
    formatValue: formatInteger,
    onClickLabel: (row) => navigateToCategory(row.label, { preserveReturnScroll: true })
  });
  renderBarList(
    elements["buyer-supplier-chart"],
    data.top_suppliers.map((row) => ({ label: row.supplier, value: row.allocated_awarded_value_eur })),
    { formatValue: formatEUR, onClickLabel: (row) => navigateToCompany(row.label, { preserveReturnScroll: true }) }
  );
  renderHistogram(
    elements["buyer-tender-value-histogram"],
    makeHistogram(data.contracts.map((contract) => contract.estimated_value_eur ?? contract.awarded_value_eur), valueBins())
  );
  renderHistogram(
    elements["buyer-supplier-awards-histogram"],
    makeHistogram(data.suppliers.map((supplier) => supplier.award_count), countBins())
  );
  renderContractSummaryTable(elements["buyer-contracts-table"], data.contracts, 50);
}

async function ensureContracts() {
  if (state.contracts) {
    return;
  }
  if (state.contractsPromise) {
    await state.contractsPromise;
    return;
  }
  showLoading("contracts-loading", true);
  state.contractsPromise = loadContracts();
  state.contracts = await state.contractsPromise;
  state.contractsPromise = null;
  showLoading("contracts-loading", false);
  populateContractYears();
  renderContractsTable();
}

function populateContractYears() {
  const years = [...new Set(state.contracts.map((contract) => String(contract.publication_date ?? "").slice(0, 4)).filter(Boolean))]
    .sort((a, b) => b.localeCompare(a));
  fillSelect(elements["contract-year-filter"], ["", ...years], "All");
}

function renderContractsTable() {
  if (!state.contracts) return;
  const filters = {
    search: elements["contract-search"].value,
    category: elements["contract-category-filter"].value,
    year: elements["contract-year-filter"].value,
    status: elements["contract-status-filter"].value
  };
  const filtered = filterContracts(state.contracts, filters)
    .sort((a, b) => String(b.publication_date).localeCompare(String(a.publication_date)));
  state.filteredContracts = filtered;
  elements["contracts-table-summary"].textContent = `${formatInteger(filtered.length)} matching tenders. Showing first 100.`;

  renderTable(elements["contracts-table"], [
    { header: "Title", value: (row) => contractTitleLink(row), sortValue: (row) => row.title },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown", sortValue: (row) => row.buyer_name },
    { header: "Supplier", value: (row) => supplierButtons(row), sortValue: (row) => row.supplier_normalized || row.supplier_name },
    textColumn("Category", (row) => row.category),
    dateColumn("Published", (row) => row.publication_date),
    eurColumn("Estimated", (row) => row.estimated_value_eur),
    eurColumn("Awarded", (row) => row.awarded_value_eur),
    eurColumn("Value", (row) => row.contract_value_eur),
    percentOptionalColumn("% budget won", (row) => row.award_to_estimate_percent),
    { header: "Tender docs", value: (row) => tenderDocsCell(row), sortValue: (row) => tenderDocsCache.get(row.id)?.status || "" },
    { header: "Source", value: (row) => sourceLink(row.notice_url), sortValue: (row) => row.notice_url }
  ], filtered, { limit: 100 });
}

function renderContractSummaryTable(container, rows, limit) {
  renderTable(container, [
    { header: "Title", value: (row) => contractTitleLink(row), sortValue: (row) => row.title },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown", sortValue: (row) => row.buyer_name },
    { header: "Supplier", value: (row) => supplierButtons(row), sortValue: (row) => row.supplier_normalized || row.supplier_name || row.supplier_display_name },
    textColumn("Category", (row) => row.category),
    dateColumn("Date", (row) => row.award_date || row.publication_date),
    integerColumn("Bids", (row) => row.no_of_bids_received),
    eurColumn("Estimated", (row) => row.estimated_value_eur),
    eurColumn("Awarded", (row) => row.allocated_awarded_value_eur ?? row.awarded_value_eur),
    percentOptionalColumn("% budget won", (row) => row.award_to_estimate_percent)
  ], rows ?? [], { limit });
}

function contractTitleLink(row) {
  return entityButton(row.title || "Untitled", () => navigateToContractSearch(row.title, { preserveReturnScroll: true }));
}

function tenderDocsCell(contract) {
  const key = contract.id;
  const cached = tenderDocsCache.get(key);
  if (cached?.links?.length) {
    return tenderDocsLinks(cached.links);
  }
  if (cached?.status === "loading") {
    return "Resolving...";
  }
  if (cached?.status === "missing") {
    return "Not found";
  }
  if (cached?.status === "error") {
    return entityButton(cached.message || "Retry", () => resolveTenderDocsForContract(contract));
  }

  const button = entityButton("Resolve", () => resolveTenderDocsForContract(contract));
  button.title = "Resolve eTenders tender document link from TED notice data";
  return button;
}

async function resolveTenderDocsForContract(contract) {
  tenderDocsCache.set(contract.id, { status: "loading" });
  renderContractsTable();
  try {
    const result = await resolveTenderDocumentLinks(contract);
    tenderDocsCache.set(contract.id, result.links?.length ? { status: "resolved", links: result.links } : { status: "missing", links: [] });
  } catch (error) {
    tenderDocsCache.set(contract.id, { status: "error", links: [], message: tenderDocsErrorMessage(error) });
  }
  renderContractsTable();
}

function tenderDocsErrorMessage(error) {
  if (String(error.message).includes("404")) {
    return "Restart server";
  }
  return "Retry";
}

function tenderDocsLinks(links) {
  const list = document.createElement("div");
  list.className = "name-list";
  links.forEach((url, index) => {
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = links.length === 1 ? "Tender docs" : `Tender docs ${index + 1}`;
    list.append(link);
  });
  return list;
}

function activateTab(tab, options = {}) {
  if (!validTabs.has(tab)) {
    tab = "overview";
  }
  document.querySelectorAll(".tab").forEach((node) => node.classList.toggle("is-active", node.dataset.tab === tab));
  document.querySelectorAll(".view").forEach((node) => node.classList.toggle("is-active", node.id === tab));
  if (tab === "company") ensureCompanyIndex();
  if (tab === "buyer") ensureBuyerIndex();
  if (tab === "contracts") ensureContracts();
  if (options.push || options.replace) {
    updateUrl({ view: tab }, options);
  }
  resizeVisiblePlots();
}

async function navigateToCompany(companyName, options = {}) {
  if (!companyName) return;
  activateTab("company");
  await ensureCompanyIndex();
  const matches = matchingKeys(state.byCompany, companyName, 200).filter((name) => name !== companyName);
  fillSelect(elements["company-select"], [companyName, ...matches]);
  elements["company-search"].value = companyName;
  renderCompany(companyName);
  if (options.update !== false) {
    updateUrl({ view: "company", company: companyName }, urlOptions(options));
  }
  if (options.scroll !== false) {
    elements["company-title"].scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function navigateToBuyer(buyerName, options = {}) {
  if (!buyerName) return;
  activateTab("buyer");
  await ensureBuyerIndex();
  const matches = matchingKeys(state.byBuyer, buyerName, 200).filter((name) => name !== buyerName);
  fillSelect(elements["buyer-select"], [buyerName, ...matches]);
  elements["buyer-search"].value = buyerName;
  renderBuyer(buyerName);
  if (options.update !== false) {
    updateUrl({ view: "buyer", buyer: buyerName }, urlOptions(options));
  }
  if (options.scroll !== false) {
    elements["buyer-title"].scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function navigateToCategory(category, options = {}) {
  if (!category || !state.byCategory[category]) return;
  activateTab("category");
  renderCategory(category);
  if (options.update !== false) {
    updateUrl({ view: "category", category }, urlOptions(options));
  }
  if (options.scroll !== false) {
    elements["category-title"].scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function navigateToLowCompetition(dimension, value, options = {}) {
  if (!["category", "buyer", "supplier"].includes(dimension) || !value) return;
  activateTab("low-competition");
  renderLowCompetitionDetail(dimension, value);
  if (options.update !== false) {
    updateUrl({ view: "low-competition", dimension, value }, urlOptions(options));
  }
  if (options.scroll !== false) {
    elements["low-competition-title"].scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function navigateToSmeCategory(category, options = {}) {
  if (!category || !state.contractInsights.sme_category_details?.[category]) return;
  activateTab("sme-category");
  renderSmeCategoryDetail(category);
  if (options.update !== false) {
    updateUrl({ view: "sme-category", category }, urlOptions(options));
  }
  if (options.scroll !== false) {
    elements["sme-category-title"].scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function navigateToContractSearch(search, options = {}) {
  if (!search) return;
  activateTab("contracts");
  await ensureContracts();
  elements["contract-search"].value = search;
  elements["contract-category-filter"].value = "";
  elements["contract-year-filter"].value = "";
  elements["contract-status-filter"].value = "";
  renderContractsTable();
  if (options.update !== false) {
    updateUrl({ view: "contracts", search }, urlOptions(options));
  }
  if (options.scroll !== false) {
    elements["contracts-title"].scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function applyRouteFromUrl(options = {}) {
  restoringRoute = Boolean(options.state);
  const route = readRoute();
  if (route.view === "company" && route.company) {
    await navigateToCompany(route.company, { replace: options.replace, update: Boolean(options.replace), scroll: false });
    restoreRouteScroll(options.state);
    restoringRoute = false;
    return;
  }
  if (route.view === "buyer" && route.buyer) {
    await navigateToBuyer(route.buyer, { replace: options.replace, update: Boolean(options.replace), scroll: false });
    restoreRouteScroll(options.state);
    restoringRoute = false;
    return;
  }
  if (route.view === "category" && route.category) {
    navigateToCategory(route.category, { replace: options.replace, update: Boolean(options.replace), scroll: false });
    restoreRouteScroll(options.state);
    restoringRoute = false;
    return;
  }
  if (route.view === "low-competition" && route.lowDimension && route.lowValue) {
    navigateToLowCompetition(route.lowDimension, route.lowValue, { replace: options.replace, update: Boolean(options.replace), scroll: false });
    restoreRouteScroll(options.state);
    restoringRoute = false;
    return;
  }
  if (route.view === "sme-category" && route.category) {
    navigateToSmeCategory(route.category, { replace: options.replace, update: Boolean(options.replace), scroll: false });
    restoreRouteScroll(options.state);
    restoringRoute = false;
    return;
  }
  if (route.view === "contracts" && route.search) {
    await navigateToContractSearch(route.search, { replace: options.replace, update: Boolean(options.replace), scroll: false });
    restoreRouteScroll(options.state);
    restoringRoute = false;
    return;
  }
  activateTab(route.view, options.replace ? { replace: true } : {});
  restoreRouteScroll(options.state);
  restoringRoute = false;
}

function readRoute() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view") || "overview";
  return {
    view: validTabs.has(view) ? view : "overview",
    category: params.get("category") || "",
    company: params.get("company") || "",
    buyer: params.get("buyer") || "",
    search: params.get("search") || "",
    lowDimension: params.get("dimension") || "",
    lowValue: params.get("value") || ""
  };
}

function updateUrl(route, options = {}) {
  if (restoringRoute) {
    return;
  }
  if (options.preserveReturnScroll) {
    replaceCurrentScrollState();
  }
  const url = new URL(window.location.href);
  url.search = "";
  if (route.view && route.view !== "overview") {
    url.searchParams.set("view", route.view);
  }
  if (route.category) {
    url.searchParams.set("category", route.category);
  }
  if (route.company) {
    url.searchParams.set("company", route.company);
  }
  if (route.buyer) {
    url.searchParams.set("buyer", route.buyer);
  }
  if (route.search) {
    url.searchParams.set("search", route.search);
  }
  if (route.dimension) {
    url.searchParams.set("dimension", route.dimension);
  }
  if (route.value) {
    url.searchParams.set("value", route.value);
  }

  const next = `${url.pathname}${url.search}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (next === current) {
    return;
  }

  if (options.push) {
    window.history.pushState({ scrollX: 0, scrollY: 0 }, "", next);
  } else if (options.replace) {
    window.history.replaceState({ scrollX: window.scrollX, scrollY: window.scrollY }, "", next);
  }
}

function urlOptions(options) {
  if (options.replace) {
    return { replace: true };
  }
  return {
    push: options.push ?? true,
    preserveReturnScroll: options.preserveReturnScroll
  };
}

function replaceCurrentScrollState() {
  window.history.replaceState(
    { ...(window.history.state ?? {}), scrollX: window.scrollX, scrollY: window.scrollY },
    "",
    window.location.href
  );
}

function restoreRouteScroll(historyState) {
  if (!historyState || !Number.isFinite(historyState.scrollY)) {
    return;
  }

  requestAnimationFrame(() => {
    window.scrollTo(historyState.scrollX ?? 0, historyState.scrollY);
  });
}

function linkedInsight(name, value, onClick) {
  const fragment = document.createDocumentFragment();
  fragment.append(entityButton(name, onClick), `: ${value}`);
  return fragment;
}

function entityButton(label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "link-button";
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

function supplierButtons(row, options = {}) {
  const normalized = row.supplier_normalized_names?.length
    ? row.supplier_normalized_names
    : row.supplier_normalized
      ? row.supplier_normalized.split(";").map((name) => name.trim()).filter(Boolean)
      : [];

  const display = row.supplier_names?.length
    ? row.supplier_names
    : row.supplier_name
      ? row.supplier_name.split(";").map((name) => name.trim()).filter(Boolean)
      : row.supplier_display_name
        ? [row.supplier_display_name]
        : normalized;

  if (normalized.length === 0 && display.length === 0) {
    return "Unknown";
  }

  const list = document.createElement("div");
  list.className = "name-list";
  const targets = normalized.length ? normalized : display;
  targets.forEach((target, index) => {
    const action = options.lowCompetition
      ? () => navigateToLowCompetition("supplier", target, { preserveReturnScroll: true })
      : () => navigateToCompany(target, { preserveReturnScroll: true });
    list.append(entityButton(display[index] ?? target, action));
  });
  return list;
}

function exportFilteredContracts() {
  const rows = [
    ["id", "title", "buyer", "supplier", "category", "status", "publication_date", "award_date", "value_eur", "notice_url"],
    ...state.filteredContracts.map((contract) => [
      contract.id,
      contract.title,
      contract.buyer_name,
      contract.supplier_name,
      contract.category,
      contract.tender_status,
      contract.publication_date,
      contract.award_date,
      contract.contract_value_eur ?? "",
      contract.notice_url
    ])
  ];
  downloadCsv("filtered-contracts.csv", rows);
}

function renderKpis(container, items) {
  clearElement(container);
  for (const [label, value] of items) {
    const node = document.createElement("div");
    node.className = "kpi";
    const labelNode = document.createElement("span");
    labelNode.textContent = label;
    const valueNode = document.createElement("strong");
    valueNode.textContent = value;
    node.append(labelNode, valueNode);
    container.append(node);
  }
}

function fillSelect(select, values, emptyLabel = "") {
  clearElement(select);
  values.forEach((value, index) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value || emptyLabel || safeText(value);
    select.append(option);
    if (index === 0) {
      select.value = value;
    }
  });
}

function objectRows(object) {
  return Object.entries(object ?? {})
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => Number(b.value) - Number(a.value) || a.label.localeCompare(b.label))
    .slice(0, 15);
}

function resizeVisiblePlots() {
  if (!window.Plotly) {
    return;
  }
  requestAnimationFrame(() => {
    document.querySelectorAll(".view.is-active .plotly-chart").forEach((node) => window.Plotly.Plots.resize(node));
  });
}

function countBins() {
  return [
    { label: "1", min: 1, max: 1 },
    { label: "2", min: 2, max: 2 },
    { label: "3-5", min: 3, max: 5 },
    { label: "6-10", min: 6, max: 10 },
    { label: "11-20", min: 11, max: 20 },
    { label: "21-50", min: 21, max: 50 },
    { label: "51-100", min: 51, max: 100 },
    { label: "101+", min: 101, max: Number.POSITIVE_INFINITY }
  ];
}

function buyerServedBins() {
  return [
    { label: "1", min: 1, max: 1 },
    { label: "2", min: 2, max: 2 },
    { label: "3-5", min: 3, max: 5 },
    { label: "6-10", min: 6, max: 10 },
    { label: "11-25", min: 11, max: 25 },
    { label: "26-50", min: 26, max: 50 },
    { label: "51+", min: 51, max: Number.POSITIVE_INFINITY }
  ];
}

function bidBins() {
  return [
    { label: "0", min: 0, max: 0 },
    { label: "1", min: 1, max: 1 },
    { label: "2", min: 2, max: 2 },
    { label: "3", min: 3, max: 3 },
    { label: "4", min: 4, max: 4 },
    { label: "5", min: 5, max: 5 },
    { label: "6-10", min: 6, max: 10 },
    { label: "11-20", min: 11, max: 20 },
    { label: "21+", min: 21, max: Number.POSITIVE_INFINITY }
  ];
}

function valueBins() {
  return [
    { label: "< EUR10k", min: 0, max: 9999.99 },
    { label: "EUR10k-25k", min: 10000, max: 24999.99 },
    { label: "EUR25k-50k", min: 25000, max: 49999.99 },
    { label: "EUR50k-100k", min: 50000, max: 99999.99 },
    { label: "EUR100k-250k", min: 100000, max: 249999.99 },
    { label: "EUR250k-500k", min: 250000, max: 499999.99 },
    { label: "EUR500k-1m", min: 500000, max: 999999.99 },
    { label: "EUR1m-5m", min: 1000000, max: 4999999.99 },
    { label: "EUR5m+", min: 5000000, max: Number.POSITIVE_INFINITY }
  ];
}

function safeNumber(value) {
  return Number.isFinite(value) ? new Intl.NumberFormat("en-IE", { maximumFractionDigits: 1 }).format(value) : "Unknown";
}

function formatPercentOrUnknown(value) {
  return Number.isFinite(value) ? formatPercent(value) : "Unknown";
}

function showLoading(id, isLoading) {
  elements[id].classList.toggle("is-hidden", !isLoading);
}

function setStatus(status, range) {
  elements["data-status"].textContent = status;
  elements["data-range"].textContent = range;
}

function errorNotice(error) {
  const node = document.createElement("div");
  node.className = "notice";
  node.textContent = error.message;
  return node;
}
