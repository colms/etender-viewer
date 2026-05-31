import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = process.env.ETENDER_ROOT_DIR
  ? path.resolve(process.env.ETENDER_ROOT_DIR)
  : path.resolve(__dirname, "..");
const processedDir = path.join(rootDir, "data", "processed");
const contractsPath = path.join(processedDir, "contracts.json");

const VALUE_ALLOCATION_METHOD = "split-evenly";

async function main() {
  await mkdir(processedDir, { recursive: true });

  const contracts = await readJson(contractsPath);
  const summary = buildSummary(contracts);
  const byCategory = buildByCategory(contracts);
  const byCompany = buildByCompany(contracts);
  const byBuyer = buildByBuyer(contracts);

  await writeJson(path.join(processedDir, "summary.json"), summary);
  await writeJson(path.join(processedDir, "by-category.json"), byCategory);
  await writeJson(path.join(processedDir, "by-company.json"), byCompany);
  await writeJson(path.join(processedDir, "by-buyer.json"), byBuyer);

  console.log(`Built indexes for ${contracts.length} tenders.`);
  console.log(`Categories: ${Object.keys(byCategory).length}.`);
  console.log(`Companies: ${Object.keys(byCompany).length}.`);
  console.log(`Buyers: ${Object.keys(byBuyer).length}.`);
}

function buildSummary(contracts) {
  const suppliers = new Set();
  const buyers = new Set();
  const publicationDates = [];
  const awardDates = [];

  const summary = {
    generated_at: new Date().toISOString(),
    value_allocation_method: VALUE_ALLOCATION_METHOD,
    total_tenders: contracts.length,
    total_contracts: contracts.filter((contract) => contract.has_award).length,
    total_estimated_value_eur: 0,
    total_awarded_value_eur: 0,
    total_value_eur: 0,
    unique_suppliers: 0,
    unique_buyers: 0,
    date_range: {
      min: "",
      max: ""
    },
    award_date_range: {
      min: "",
      max: ""
    },
    tenders_by_year: {},
    estimated_value_by_year: {},
    awards_by_year: {},
    awarded_value_by_year: {},
    tenders_by_category: {},
    estimated_value_by_category: {},
    awards_by_category: {},
    awarded_value_by_category: {},
    tenders_by_status: {},
    tenders_by_contract_type: {},
    top_buyers_by_tender_count: [],
    top_buyers_by_estimated_value: [],
    top_suppliers_by_award_count: [],
    top_suppliers_by_awarded_value: []
  };

  const buyerStats = new Map();
  const supplierStats = new Map();

  for (const contract of contracts) {
    const publicationYear = yearOf(contract.publication_date);
    const awardYear = yearOf(contract.award_date);
    const category = contract.category || "Other";
    const status = contract.tender_status || "unknown";
    const contractType = contract.contract_type || "Unknown";
    const estimatedValue = numberOrZero(contract.estimated_value_eur);
    const awardedValue = numberOrZero(contract.awarded_value_eur);

    summary.total_estimated_value_eur += estimatedValue;
    summary.total_awarded_value_eur += awardedValue;
    summary.total_value_eur += numberOrZero(contract.contract_value_eur);
    increment(summary.tenders_by_category, category, 1);
    increment(summary.estimated_value_by_category, category, estimatedValue);
    increment(summary.tenders_by_status, status, 1);
    increment(summary.tenders_by_contract_type, contractType, 1);

    if (publicationYear) {
      increment(summary.tenders_by_year, publicationYear, 1);
      increment(summary.estimated_value_by_year, publicationYear, estimatedValue);
    }

    if (contract.has_award) {
      increment(summary.awards_by_category, category, 1);
      increment(summary.awarded_value_by_category, category, awardedValue);
      if (awardYear) {
        increment(summary.awards_by_year, awardYear, 1);
        increment(summary.awarded_value_by_year, awardYear, awardedValue);
      }
    }

    if (contract.publication_date) {
      publicationDates.push(contract.publication_date);
    }
    if (contract.award_date) {
      awardDates.push(contract.award_date);
    }

    if (contract.buyer_name) {
      buyers.add(contract.buyer_name);
      const buyer = ensureStats(buyerStats, contract.buyer_name, () => baseBuyerStats(contract.buyer_name));
      addTenderToBuyerStats(buyer, contract);
    }

    for (const allocation of supplierAllocations(contract)) {
      suppliers.add(allocation.supplier);
      const supplier = ensureStats(supplierStats, allocation.supplier, () => baseSupplierStats(allocation.supplier));
      addAwardToSupplierStats(supplier, contract, allocation);
    }
  }

  summary.unique_suppliers = suppliers.size;
  summary.unique_buyers = buyers.size;
  summary.date_range = minMax(publicationDates);
  summary.award_date_range = minMax(awardDates);
  summary.top_buyers_by_tender_count = topStats(buyerStats, "tender_count", 20);
  summary.top_buyers_by_estimated_value = topStats(buyerStats, "estimated_value_eur", 20);
  summary.top_suppliers_by_award_count = topStats(supplierStats, "award_count", 20);
  summary.top_suppliers_by_awarded_value = topStats(supplierStats, "allocated_awarded_value_eur", 20);

  return roundObject(summary);
}

function buildByCategory(contracts) {
  const groups = groupBy(contracts, (contract) => contract.category || "Other");
  const output = {};

  for (const [category, rows] of sortEntries(groups)) {
    const supplierStats = new Map();
    const buyerStats = new Map();
    const totalEstimatedValue = sumBy(rows, (row) => row.estimated_value_eur);
    const totalAwardedValue = sumBy(rows, (row) => row.awarded_value_eur);
    const awardedRows = rows.filter((row) => row.has_award);
    const awardedWithValueRows = rows.filter((row) => row.has_award && row.awarded_value_eur !== null);

    for (const contract of rows) {
      if (contract.buyer_name) {
        const buyer = ensureStats(buyerStats, contract.buyer_name, () => baseBuyerStats(contract.buyer_name));
        addTenderToBuyerStats(buyer, contract);
      }

      for (const allocation of supplierAllocations(contract)) {
        const supplier = ensureStats(supplierStats, allocation.supplier, () => baseSupplierStats(allocation.supplier));
        addAwardToSupplierStats(supplier, contract, allocation);
      }
    }

    const suppliers = [...supplierStats.values()]
      .map((supplier) => ({
        ...stripInternalSets(supplier),
        percent_of_category_contracts: percent(supplier.award_count, awardedRows.length),
        percent_of_category_value: percent(supplier.allocated_awarded_value_eur, totalAwardedValue),
        percent_of_category_value_missing_as_zero: percent(supplier.allocated_awarded_value_eur, totalAwardedValue),
        average_awarded_value: average(supplier.allocated_awarded_value_eur, supplier.award_value_count)
      }))
      .sort(compareBy("award_count", "allocated_awarded_value_eur", "supplier"));

    output[category] = roundObject({
      category,
      value_allocation_method: VALUE_ALLOCATION_METHOD,
      total_tenders: rows.length,
      total_contracts: awardedRows.length,
      tenders_with_estimated_value: rows.filter((row) => row.estimated_value_eur !== null).length,
      awards_with_value: awardedWithValueRows.length,
      total_estimated_value_eur: totalEstimatedValue,
      total_awarded_value_eur: totalAwardedValue,
      average_estimated_value_eur: average(totalEstimatedValue, rows.filter((row) => row.estimated_value_eur !== null).length),
      average_awarded_value_eur: average(totalAwardedValue, awardedWithValueRows.length),
      tenders_by_year: countByYear(rows, "publication_date"),
      estimated_value_by_year: valueByYear(rows, "publication_date", "estimated_value_eur"),
      awards_by_year: countByYear(awardedRows, "award_date"),
      awarded_value_by_year: valueByYear(rows, "award_date", "awarded_value_eur"),
      top_buyers_by_tender_count: topStats(buyerStats, "tender_count", 20),
      top_buyers_by_estimated_value: topStats(buyerStats, "estimated_value_eur", 20),
      top_suppliers_by_count: suppliers.slice(0, 20),
      top_suppliers_by_value: [...suppliers].sort(compareBy("allocated_awarded_value_eur", "award_count", "supplier")).slice(0, 20),
      suppliers
    });
  }

  return output;
}

function buildByCompany(contracts) {
  const companyStats = new Map();

  for (const contract of contracts) {
    for (const allocation of supplierAllocations(contract)) {
      const company = ensureStats(companyStats, allocation.supplier, () => ({
        ...baseSupplierStats(allocation.supplier),
        display_names: {},
        categories: {},
        buyers: {},
        awards_by_year: {},
        awarded_value_by_year: {},
        contracts: []
      }));

      addAwardToSupplierStats(company, contract, allocation);
      increment(company.display_names, allocation.displayName, 1);
      increment(company.categories, contract.category || "Other", 1);
      if (contract.buyer_name) {
        increment(company.buyers, contract.buyer_name, 1);
      }
      const awardYear = yearOf(contract.award_date);
      if (awardYear) {
        increment(company.awards_by_year, awardYear, 1);
        increment(company.awarded_value_by_year, awardYear, allocation.allocatedValue);
      }
      company.contracts.push(contractSummary(contract, {
        allocated_awarded_value_eur: allocation.allocatedValue,
        supplier_display_name: allocation.displayName
      }));
    }
  }

  return objectFromSortedMap(companyStats, (company) => roundObject({
    ...company,
    display_name: mostCommonKey(company.display_names) || company.supplier,
    categories: sortObjectByValue(company.categories),
    buyers: sortObjectByValue(company.buyers),
    top_buyers: objectEntriesAsRows(company.buyers, "buyer", "award_count", 20),
    top_categories: objectEntriesAsRows(company.categories, "category", "award_count", 20),
    average_awarded_value: average(company.allocated_awarded_value_eur, company.award_value_count),
    contracts: company.contracts.sort(compareContractSummaries)
  }));
}

function buildByBuyer(contracts) {
  const buyerStats = new Map();

  for (const contract of contracts) {
    if (!contract.buyer_name) {
      continue;
    }

    const buyer = ensureStats(buyerStats, contract.buyer_name, () => ({
      ...baseBuyerStats(contract.buyer_name),
      categories: {},
      suppliers: {},
      tenders_by_year: {},
      estimated_value_by_year: {},
      awards_by_year: {},
      awarded_value_by_year: {},
      contracts: []
    }));

    addTenderToBuyerStats(buyer, contract);
    increment(buyer.categories, contract.category || "Other", 1);
    const publicationYear = yearOf(contract.publication_date);
    if (publicationYear) {
      increment(buyer.tenders_by_year, publicationYear, 1);
      increment(buyer.estimated_value_by_year, publicationYear, numberOrZero(contract.estimated_value_eur));
    }

    if (contract.has_award) {
      const awardYear = yearOf(contract.award_date);
      if (awardYear) {
        increment(buyer.awards_by_year, awardYear, 1);
        increment(buyer.awarded_value_by_year, awardYear, numberOrZero(contract.awarded_value_eur));
      }
    }

    for (const allocation of supplierAllocations(contract)) {
      const supplier = ensureStatsMapObject(buyer.suppliers, allocation.supplier, () => ({
        supplier: allocation.supplier,
        display_name: allocation.displayName,
        award_count: 0,
        allocated_awarded_value_eur: 0
      }));
      supplier.award_count += 1;
      supplier.allocated_awarded_value_eur += allocation.allocatedValue;
    }

    buyer.contracts.push(contractSummary(contract));
  }

  return objectFromSortedMap(buyerStats, (buyer) => roundObject({
    ...buyer,
    categories: sortObjectByValue(buyer.categories),
    suppliers: Object.values(buyer.suppliers).sort(compareBy("award_count", "allocated_awarded_value_eur", "supplier")),
    top_suppliers: Object.values(buyer.suppliers).sort(compareBy("award_count", "allocated_awarded_value_eur", "supplier")).slice(0, 20),
    average_estimated_value_eur: average(buyer.estimated_value_eur, buyer.tenders_with_estimated_value),
    average_awarded_value_eur: average(buyer.awarded_value_eur, buyer.awards_with_value),
    contracts: buyer.contracts.sort(compareContractSummaries)
  }));
}

function baseSupplierStats(supplier) {
  return {
    supplier,
    award_count: 0,
    award_value_count: 0,
    allocated_awarded_value_eur: 0,
    buyers_served: 0,
    buyer_set: new Set()
  };
}

function baseBuyerStats(buyer) {
  return {
    buyer,
    tender_count: 0,
    award_count: 0,
    tenders_with_estimated_value: 0,
    awards_with_value: 0,
    estimated_value_eur: 0,
    awarded_value_eur: 0
  };
}

function addAwardToSupplierStats(supplier, contract, allocation) {
  supplier.award_count += 1;
  if (contract.awarded_value_eur !== null) {
    supplier.award_value_count += 1;
  }
  supplier.allocated_awarded_value_eur += allocation.allocatedValue;
  if (contract.buyer_name) {
    supplier.buyer_set.add(contract.buyer_name);
    supplier.buyers_served = supplier.buyer_set.size;
  }
}

function addTenderToBuyerStats(buyer, contract) {
  buyer.tender_count += 1;
  if (contract.has_award) {
    buyer.award_count += 1;
  }
  if (contract.estimated_value_eur !== null) {
    buyer.tenders_with_estimated_value += 1;
  }
  if (contract.awarded_value_eur !== null) {
    buyer.awards_with_value += 1;
  }
  buyer.estimated_value_eur += numberOrZero(contract.estimated_value_eur);
  buyer.awarded_value_eur += numberOrZero(contract.awarded_value_eur);
}

function supplierAllocations(contract) {
  const suppliers = contract.supplier_normalized_names?.length
    ? contract.supplier_normalized_names
    : contract.supplier_normalized
      ? [contract.supplier_normalized]
      : [];

  if (!contract.has_award || suppliers.length === 0) {
    return [];
  }

  const displayNames = contract.supplier_names?.length ? contract.supplier_names : suppliers;
  const allocatedValue = numberOrZero(contract.awarded_value_eur) / suppliers.length;

  return suppliers.map((supplier, index) => ({
    supplier,
    displayName: displayNames[index] ?? supplier,
    allocatedValue
  }));
}

function contractSummary(contract, extra = {}) {
  return {
    id: contract.id,
    title: contract.title,
    buyer_name: contract.buyer_name,
    supplier_name: contract.supplier_name,
    supplier_normalized: contract.supplier_normalized,
    category: contract.category,
    publication_date: contract.publication_date,
    award_date: contract.award_date,
    tender_status: contract.tender_status,
    has_award: contract.has_award,
    estimated_value_eur: contract.estimated_value_eur,
    awarded_value_eur: contract.awarded_value_eur,
    contract_value_eur: contract.contract_value_eur,
    main_cpv: contract.main_cpv,
    procedure_type: contract.procedure_type,
    contract_type: contract.contract_type,
    notice_url: contract.notice_url,
    ...extra
  };
}

function countByYear(rows, dateField) {
  const output = {};
  for (const row of rows) {
    const year = yearOf(row[dateField]);
    if (year) {
      increment(output, year, 1);
    }
  }
  return output;
}

function valueByYear(rows, dateField, valueField) {
  const output = {};
  for (const row of rows) {
    const year = yearOf(row[dateField]);
    if (year) {
      increment(output, year, numberOrZero(row[valueField]));
    }
  }
  return output;
}

function groupBy(rows, keyFn) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFn(row);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(row);
  }
  return groups;
}

function ensureStats(map, key, factory) {
  if (!map.has(key)) {
    map.set(key, factory());
  }
  return map.get(key);
}

function ensureStatsMapObject(object, key, factory) {
  if (!object[key]) {
    object[key] = factory();
  }
  return object[key];
}

function topStats(map, primaryKey, limit) {
  return [...map.values()]
    .map(stripInternalSets)
    .sort(compareBy(primaryKey, "tender_count", "award_count", "buyer", "supplier"))
    .slice(0, limit)
    .map(roundObject);
}

function objectFromSortedMap(map, mapper) {
  return Object.fromEntries(
    [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => [key, mapper(stripInternalSets(value))])
  );
}

function stripInternalSets(value) {
  const output = { ...value };
  delete output.buyer_set;
  return output;
}

function sortEntries(map) {
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function sortObjectByValue(object) {
  return Object.fromEntries(Object.entries(object).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

function objectEntriesAsRows(object, keyName, valueName, limit) {
  return Object.entries(sortObjectByValue(object))
    .slice(0, limit)
    .map(([key, value]) => ({ [keyName]: key, [valueName]: value }));
}

function compareBy(...keys) {
  return (a, b) => {
    for (const key of keys) {
      const aValue = a[key];
      const bValue = b[key];
      if (typeof aValue === "number" || typeof bValue === "number") {
        const difference = numberOrZero(bValue) - numberOrZero(aValue);
        if (difference !== 0) {
          return difference;
        }
      } else if (aValue || bValue) {
        const comparison = String(aValue ?? "").localeCompare(String(bValue ?? ""));
        if (comparison !== 0) {
          return comparison;
        }
      }
    }
    return 0;
  };
}

function compareContractSummaries(a, b) {
  return (
    String(b.award_date || b.publication_date).localeCompare(String(a.award_date || a.publication_date))
    || a.title.localeCompare(b.title)
    || a.id.localeCompare(b.id)
  );
}

function increment(object, key, amount) {
  object[key] = (object[key] ?? 0) + amount;
}

function sumBy(rows, getter) {
  return rows.reduce((total, row) => total + numberOrZero(getter(row)), 0);
}

function average(total, count) {
  return count > 0 ? total / count : null;
}

function percent(value, total) {
  return total > 0 ? (value / total) * 100 : 0;
}

function minMax(values) {
  if (values.length === 0) {
    return { min: "", max: "" };
  }
  const sorted = [...values].sort();
  return { min: sorted[0], max: sorted.at(-1) };
}

function mostCommonKey(object) {
  return Object.entries(object).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "";
}

function yearOf(date) {
  return typeof date === "string" && /^\d{4}-/.test(date) ? date.slice(0, 4) : "";
}

function numberOrZero(value) {
  return Number.isFinite(value) ? value : 0;
}

function roundObject(value) {
  if (Array.isArray(value)) {
    return value.map(roundObject);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entryValue]) => [key, roundObject(entryValue)])
    );
  }

  if (typeof value === "number") {
    return Number(value.toFixed(2));
  }

  return value;
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

await main();
