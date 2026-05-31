import { renderBarList } from "./charts.js";
import { loadBuyers, loadCompanies, loadContracts, loadInitialData } from "./data-loader.js";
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
  byCompany: null,
  byBuyer: null,
  contracts: null,
  filteredContracts: [],
  companyIndexPromise: null,
  buyerIndexPromise: null,
  contractsPromise: null
};

const elements = {};

document.addEventListener("DOMContentLoaded", async () => {
  bindElements();
  bindTabs();
  bindControls();

  try {
    const { summary, byCategory } = await loadInitialData();
    state.summary = summary;
    state.byCategory = byCategory;
    renderInitialDashboard();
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
    button.addEventListener("click", () => activateTab(button.dataset.tab));
  });
}

function bindControls() {
  elements["category-select"].addEventListener("change", () => renderCategory(elements["category-select"].value));
  elements["company-search-button"].addEventListener("click", renderCompanyOptions);
  elements["company-search"].addEventListener("input", debounce(renderCompanyOptions, 250));
  elements["company-select"].addEventListener("change", () => renderCompany(elements["company-select"].value));
  elements["buyer-search-button"].addEventListener("click", renderBuyerOptions);
  elements["buyer-search"].addEventListener("input", debounce(renderBuyerOptions, 250));
  elements["buyer-select"].addEventListener("change", () => renderBuyer(elements["buyer-select"].value));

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
    ["Top awarded supplier", linkedInsight(topSupplier.supplier, formatEUR(topSupplier.allocated_awarded_value_eur), () => navigateToCompany(topSupplier.supplier))],
    ["Top buyer by budget", linkedInsight(topBuyer.buyer, formatEUR(topBuyer.estimated_value_eur), () => navigateToBuyer(topBuyer.buyer))]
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
    { formatValue: formatEUR, onClickLabel: (row) => navigateToBuyer(row.label) }
  );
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
    { formatValue: formatInteger, onClickLabel: (row) => navigateToCompany(row.label) }
  );
  renderBarList(
    elements["category-supplier-value-chart"],
    data.top_suppliers_by_value.map((row) => ({ label: row.supplier, value: row.allocated_awarded_value_eur })),
    { formatValue: formatEUR, onClickLabel: (row) => navigateToCompany(row.label) }
  );
  renderTable(elements["category-supplier-table"], [
    { header: "Supplier", value: (row) => entityButton(row.supplier, () => navigateToCompany(row.supplier)) },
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
    onClickLabel: (row) => navigateToBuyer(row.label)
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
    { formatValue: formatEUR, onClickLabel: (row) => navigateToCompany(row.label) }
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
    { header: "Title", value: (row) => row.title },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name)) : "Unknown" },
    { header: "Supplier", value: (row) => supplierButtons(row) },
    { header: "Category", value: (row) => row.category },
    { header: "Published", value: (row) => formatDate(row.publication_date) },
    { header: "Value", value: (row) => formatEUR(row.contract_value_eur), numeric: true },
    { header: "CPV", value: (row) => row.main_cpv || "Unknown" },
    { header: "Source", value: (row) => sourceLink(row.notice_url) }
  ], filtered, { limit: 100 });
}

function renderContractSummaryTable(container, rows, limit) {
  renderTable(container, [
    { header: "Title", value: (row) => row.title },
    { header: "Buyer", value: (row) => row.buyer_name ? entityButton(row.buyer_name, () => navigateToBuyer(row.buyer_name)) : "Unknown" },
    { header: "Supplier", value: (row) => supplierButtons(row) },
    { header: "Category", value: (row) => row.category },
    { header: "Date", value: (row) => formatDate(row.award_date || row.publication_date) },
    { header: "Awarded", value: (row) => formatEUR(row.allocated_awarded_value_eur ?? row.awarded_value_eur), numeric: true }
  ], rows ?? [], { limit });
}

function activateTab(tab) {
  document.querySelectorAll(".tab").forEach((node) => node.classList.toggle("is-active", node.dataset.tab === tab));
  document.querySelectorAll(".view").forEach((node) => node.classList.toggle("is-active", node.id === tab));
  if (tab === "company") ensureCompanyIndex();
  if (tab === "buyer") ensureBuyerIndex();
  if (tab === "contracts") ensureContracts();
}

async function navigateToCompany(companyName) {
  if (!companyName) return;
  activateTab("company");
  await ensureCompanyIndex();
  const matches = matchingKeys(state.byCompany, companyName, 200).filter((name) => name !== companyName);
  fillSelect(elements["company-select"], [companyName, ...matches]);
  elements["company-search"].value = companyName;
  renderCompany(companyName);
  elements["company-title"].scrollIntoView({ behavior: "smooth", block: "start" });
}

async function navigateToBuyer(buyerName) {
  if (!buyerName) return;
  activateTab("buyer");
  await ensureBuyerIndex();
  const matches = matchingKeys(state.byBuyer, buyerName, 200).filter((name) => name !== buyerName);
  fillSelect(elements["buyer-select"], [buyerName, ...matches]);
  elements["buyer-search"].value = buyerName;
  renderBuyer(buyerName);
  elements["buyer-title"].scrollIntoView({ behavior: "smooth", block: "start" });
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

function supplierButtons(row) {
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
    list.append(entityButton(display[index] ?? target, () => navigateToCompany(target)));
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
