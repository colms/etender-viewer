import { renderBarList } from "./charts.js";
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
const validTabs = new Set(["overview", "category", "company", "buyer", "contract-insights", "low-competition", "contracts"]);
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
    { formatValue: formatEUR }
  );
  renderBarList(
    elements["category-awards-chart"],
    topEntries(state.summary.awards_by_category, 10),
    { formatValue: formatInteger }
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

  renderTable(elements["bid-category-table"], [
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToLowCompetition("category", row.category, { preserveReturnScroll: true })) },
    { header: "Tenders", value: (row) => formatInteger(row.total_tenders), numeric: true },
    { header: "Known bids", value: (row) => formatInteger(row.known_bid_count), numeric: true },
    { header: "Missing bids", value: (row) => formatInteger(row.missing_bid_count), numeric: true },
    { header: "Zero bids", value: (row) => formatInteger(row.zero_bid_count), numeric: true },
    { header: "One bid", value: (row) => formatInteger(row.one_bid_count), numeric: true },
    { header: "Single or zero", value: (row) => formatPercent(row.single_bid_or_less_rate), numeric: true },
    { header: "Median bids", value: (row) => safeNumber(row.median_bids), numeric: true },
    { header: "Avg bids", value: (row) => safeNumber(row.average_bids), numeric: true },
    { header: "Budget won", value: (row) => formatPercent(row.weighted_award_to_estimate_percent), numeric: true }
  ], insights.by_category, { limit: 50 });

  renderTable(elements["low-bid-category-table"], [
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToCategory(row.category, { preserveReturnScroll: true })) },
    { header: "Zero bids", value: (row) => formatInteger(row.zero_bid_count), numeric: true },
    { header: "One bid", value: (row) => formatInteger(row.one_bid_count), numeric: true },
    { header: "Total", value: (row) => formatInteger(row.low_bid_count), numeric: true },
    { header: "Awarded value", value: (row) => formatEUR(row.total_awarded_value_eur), numeric: true }
  ], insights.low_bid_by_category, { limit: 25 });

  renderTable(elements["low-bid-buyer-table"], [
    { header: "Buyer", value: (row) => entityButton(row.buyer, () => navigateToLowCompetition("buyer", row.buyer, { preserveReturnScroll: true })) },
    { header: "Zero bids", value: (row) => formatInteger(row.zero_bid_count), numeric: true },
    { header: "One bid", value: (row) => formatInteger(row.one_bid_count), numeric: true },
    { header: "Total", value: (row) => formatInteger(row.low_bid_count), numeric: true },
    { header: "Awarded value", value: (row) => formatEUR(row.total_awarded_value_eur), numeric: true }
  ], insights.low_bid_by_buyer, { limit: 25 });

  renderTable(elements["low-bid-supplier-table"], [
    { header: "Awarded supplier", value: (row) => row.supplier === "Unknown" ? entityButton("Unknown", () => navigateToLowCompetition("supplier", "Unknown", { preserveReturnScroll: true })) : entityButton(row.supplier, () => navigateToLowCompetition("supplier", row.supplier, { preserveReturnScroll: true })) },
    { header: "Zero bids", value: (row) => formatInteger(row.zero_bid_count), numeric: true },
    { header: "One bid", value: (row) => formatInteger(row.one_bid_count), numeric: true },
    { header: "Total", value: (row) => formatInteger(row.low_bid_count), numeric: true },
    { header: "Awarded value", value: (row) => formatEUR(row.allocated_awarded_value_eur), numeric: true }
  ], insights.low_bid_by_supplier, { limit: 25 });

  renderTable(elements["frequent-awarded-suppliers-table"], [
    { header: "Supplier", value: (row) => entityButton(row.supplier, () => navigateToCompany(row.supplier, { preserveReturnScroll: true })) },
    { header: "Awards", value: (row) => formatInteger(row.award_count), numeric: true },
    { header: "Awarded value", value: (row) => formatEUR(row.allocated_awarded_value_eur), numeric: true },
    { header: "Estimated budget", value: (row) => formatEUR(row.allocated_estimated_value_eur), numeric: true },
    { header: "Budget won", value: (row) => formatPercent(row.weighted_award_to_estimate_percent), numeric: true },
    { header: "Comparable awards", value: (row) => formatInteger(row.budget_capture_count), numeric: true }
  ], insights.frequent_awarded_suppliers, { limit: 50 });

  renderTable(elements["low-bid-contract-table"], [
    { header: "Title", value: (row) => entityButton(row.title, () => navigateToContractSearch(row.title, { preserveReturnScroll: true })) },
    { header: "Bids", value: (row) => formatInteger(row.no_of_bids_received), numeric: true },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown" },
    { header: "Supplier", value: (row) => supplierButtons(row, { lowCompetition: true }) },
    { header: "Category", value: (row) => entityButton(row.category, () => navigateToCategory(row.category, { preserveReturnScroll: true })) },
    { header: "Awarded", value: (row) => formatEUR(row.awarded_value_eur), numeric: true }
  ], insights.low_bid_contracts, { limit: 100 });

  renderTable(elements["award-estimate-outlier-table"], [
    { header: "Title", value: (row) => contractTitleLink(row) },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name, { preserveReturnScroll: true })) : "Unknown" },
    { header: "Supplier", value: (row) => supplierButtons(row) },
    { header: "Category", value: (row) => row.category },
    { header: "Estimated", value: (row) => formatEUR(row.estimated_value_eur), numeric: true },
    { header: "Awarded", value: (row) => formatEUR(row.awarded_value_eur), numeric: true },
    { header: "% budget won", value: (row) => formatPercentOrUnknown(row.award_to_estimate_percent), numeric: true }
  ], insights.award_to_estimate_outliers, { limit: 50 });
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
      onClickLabel: (row) => navigateToLowCompetition("buyer", row.label, { preserveReturnScroll: true })
    }
  );
  renderBarList(
    elements["low-competition-suppliers-chart"],
    groupedContractRows(contracts, (contract) => firstSupplierName(contract), "awardedValue").slice(0, 15),
    {
      formatValue: formatEUR,
      onClickLabel: (row) => navigateToLowCompetition("supplier", row.label, { preserveReturnScroll: true })
    }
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
  renderTable(elements["category-supplier-table"], [
    { header: "Supplier", value: (row) => entityButton(row.supplier, () => navigateToCompany(row.supplier, { preserveReturnScroll: true })) },
    { header: "Awards", value: (row) => formatInteger(row.award_count), numeric: true },
    { header: "% awards", value: (row) => formatPercent(row.percent_of_category_contracts), numeric: true },
    { header: "Awarded value", value: (row) => formatEUR(row.allocated_awarded_value_eur), numeric: true },
    { header: "% value", value: (row) => formatPercent(row.percent_of_category_value), numeric: true },
    { header: "Avg award", value: (row) => formatEUR(row.average_awarded_value), numeric: true },
    { header: "Buyers served", value: (row) => formatInteger(row.buyers_served), numeric: true }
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
  renderBarList(elements["company-category-chart"], objectRows(data.categories), { formatValue: formatInteger });
  renderBarList(elements["company-buyer-chart"], objectRows(data.buyers), {
    formatValue: formatInteger,
    onClickLabel: (row) => navigateToBuyer(row.label, { preserveReturnScroll: true })
  });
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
  elements["buyer-select"].value = buyerName;
  renderKpis(elements["buyer-kpis"], [
    ["Tenders issued", formatInteger(data.tender_count)],
    ["Estimated budget", formatEUR(data.estimated_value_eur)],
    ["Awards", formatInteger(data.award_count)],
    ["Awarded value", formatEUR(data.awarded_value_eur)],
    ["Avg tender budget", formatEUR(data.average_estimated_value_eur)]
  ]);
  renderBarList(elements["buyer-category-chart"], objectRows(data.categories), { formatValue: formatInteger });
  renderBarList(
    elements["buyer-supplier-chart"],
    data.top_suppliers.map((row) => ({ label: row.supplier, value: row.allocated_awarded_value_eur })),
    { formatValue: formatEUR, onClickLabel: (row) => navigateToCompany(row.label, { preserveReturnScroll: true }) }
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
    eurColumn("Value", (row) => row.contract_value_eur),
    percentOptionalColumn("% budget won", (row) => row.award_to_estimate_percent),
    textColumn("CPV", (row) => row.main_cpv || "Unknown"),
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
    ["id", "title", "buyer", "supplier", "category", "publication_date", "award_date", "value_eur", "cpv", "notice_url"],
    ...state.filteredContracts.map((contract) => [
      contract.id,
      contract.title,
      contract.buyer_name,
      contract.supplier_name,
      contract.category,
      contract.publication_date,
      contract.award_date,
      contract.contract_value_eur ?? "",
      contract.main_cpv,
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
