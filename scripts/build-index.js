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
  const contractInsights = buildContractInsights(contracts);

  await writeJson(path.join(processedDir, "summary.json"), summary);
  await writeJson(path.join(processedDir, "by-category.json"), byCategory);
  await writeJson(path.join(processedDir, "by-company.json"), byCompany);
  await writeJson(path.join(processedDir, "by-buyer.json"), byBuyer);
  await writeJson(path.join(processedDir, "contract-insights.json"), contractInsights);

  console.log(`Built indexes for ${contracts.length} tenders.`);
  console.log(`Categories: ${Object.keys(byCategory).length}.`);
  console.log(`Companies: ${Object.keys(byCompany).length}.`);
  console.log(`Buyers: ${Object.keys(byBuyer).length}.`);
  console.log(`Contract insight categories: ${contractInsights.by_category.length}.`);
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

function buildContractInsights(contracts) {
  const supplierStats = new Map();
  const buyerStats = new Map();
  for (const contract of contracts) {
    if (contract.buyer_name) {
      const buyer = ensureStats(buyerStats, contract.buyer_name, () => baseBuyerStats(contract.buyer_name));
      addTenderToBuyerStats(buyer, contract);
    }
    for (const allocation of supplierAllocations(contract)) {
      const supplier = ensureStats(supplierStats, allocation.supplier, () => ({
        supplier: allocation.supplier,
        display_names: {},
        buyer_set: new Set(),
        buyers_served: 0,
        award_count: 0,
        allocated_awarded_value_eur: 0,
        allocated_estimated_value_eur: 0,
        budget_capture_count: 0
      }));
      supplier.award_count += 1;
      supplier.allocated_awarded_value_eur += allocation.allocatedValue;
      supplier.allocated_estimated_value_eur += allocation.allocatedEstimatedValue;
      if (allocation.hasBudgetCapture) {
        supplier.budget_capture_count += 1;
      }
      if (contract.buyer_name) {
        supplier.buyer_set.add(contract.buyer_name);
        supplier.buyers_served = supplier.buyer_set.size;
      }
      increment(supplier.display_names, allocation.displayName, 1);
    }
  }

  const byCategory = [...groupBy(contracts, (contract) => contract.category || "Other").entries()]
    .map(([category, rows]) => ({
      category,
      ...bidStats(rows),
      ...budgetCaptureStats(rows),
      total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
      total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur)
    }))
    .sort(compareBy("single_bid_or_less_rate", "known_bid_count", "category"));

  const byProcedure = [...groupBy(contracts, (contract) => contract.procedure_type || "Unknown").entries()]
    .map(([procedure_type, rows]) => ({
      procedure_type,
      ...bidStats(rows),
      ...budgetCaptureStats(rows),
      total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
      total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur)
    }))
    .sort(compareBy("single_bid_or_less_rate", "known_bid_count", "procedure_type"));

  const byYear = [...groupBy(contracts, (contract) => yearOf(contract.publication_date) || "Unknown").entries()]
    .filter(([year]) => year !== "Unknown")
    .map(([year, rows]) => ({
      year,
      ...bidStats(rows),
      ...budgetCaptureStats(rows),
      total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
      total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur)
    }))
    .sort((a, b) => a.year.localeCompare(b.year));

  const byStatus = [...groupBy(contracts, (contract) => contract.tender_status || "unknown").entries()]
    .map(([tender_status, rows]) => ({
      tender_status,
      ...bidStats(rows),
      ...budgetCaptureStats(rows),
      total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
      total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur)
    }))
    .sort(compareBy("total_tenders", "tender_status"));
  const lowBidContracts = contracts
    .filter((contract) => Number.isFinite(contract.no_of_bids_received) && contract.no_of_bids_received <= 1);

  return roundObject({
    generated_at: new Date().toISOString(),
    overall: bidStats(contracts),
    budget_capture: budgetCaptureStats(contracts),
    by_category: byCategory,
    sme_opportunities: buildSmeOpportunities(byCategory),
    sme_value_bands: buildSmeValueBands(contracts),
    buyer_openness: buildBuyerOpenness(contracts),
    new_entrant_winners: buildNewEntrantWinners(contracts),
    incumbency_risk: buildIncumbencyRisk(contracts),
    recurring_demand: buildRecurringDemand(contracts),
    sme_category_details: buildSmeCategoryDetails(contracts),
    distributions: buildDistributions(contracts, supplierStats, buyerStats),
    by_procedure: byProcedure,
    by_year: byYear,
    by_status: byStatus,
    low_bid_contracts: lowBidContracts
      .sort(compareBy("awarded_value_eur", "estimated_value_eur", "title"))
      .map((contract) => contractSummary(contract)),
    low_bid_by_category: lowBidBreakdown(lowBidContracts, (contract) => contract.category || "Other", "category"),
    low_bid_by_buyer: lowBidBreakdown(lowBidContracts, (contract) => contract.buyer_name || "Unknown", "buyer"),
    low_bid_by_supplier: lowBidSupplierBreakdown(lowBidContracts),
    low_competition_categories: byCategory
      .filter((row) => row.known_bid_count >= 25)
      .slice(0, 20),
    low_competition_procedures: byProcedure
      .filter((row) => row.known_bid_count >= 25)
      .slice(0, 20),
    frequent_awarded_suppliers: [...supplierStats.values()]
      .map((supplier) => ({
        supplier: supplier.supplier,
        display_name: mostCommonKey(supplier.display_names) || supplier.supplier,
        award_count: supplier.award_count,
        allocated_awarded_value_eur: supplier.allocated_awarded_value_eur,
        allocated_estimated_value_eur: supplier.allocated_estimated_value_eur,
        budget_capture_count: supplier.budget_capture_count,
        weighted_award_to_estimate_percent: percent(supplier.allocated_awarded_value_eur, supplier.allocated_estimated_value_eur)
      }))
      .sort(compareBy("award_count", "allocated_awarded_value_eur", "supplier")),
    top_budget_capture_suppliers: [...supplierStats.values()]
      .filter((supplier) => supplier.budget_capture_count >= 5 && supplier.allocated_estimated_value_eur > 0)
      .map((supplier) => ({
        supplier: supplier.supplier,
        display_name: mostCommonKey(supplier.display_names) || supplier.supplier,
        award_count: supplier.award_count,
        allocated_awarded_value_eur: supplier.allocated_awarded_value_eur,
        allocated_estimated_value_eur: supplier.allocated_estimated_value_eur,
        budget_capture_count: supplier.budget_capture_count,
        weighted_award_to_estimate_percent: percent(supplier.allocated_awarded_value_eur, supplier.allocated_estimated_value_eur)
      }))
      .sort(compareBy("budget_capture_count", "award_count", "allocated_awarded_value_eur", "supplier"))
      .slice(0, 50),
    award_to_estimate_outliers: contracts
      .filter((contract) => Number.isFinite(contract.award_to_estimate_percent) && contract.estimated_value_eur >= 100)
      .sort(compareBy("award_to_estimate_percent", "awarded_value_eur", "title"))
      .map((contract) => contractSummary(contract))
  });
}

function buildSmeOpportunities(categoryRows) {
  const knownBidFloor = categoryRows.reduce((total, row) => total + row.known_bid_count, 0) < 100 ? 1 : 25;
  return categoryRows
    .filter((row) => row.known_bid_count >= knownBidFloor)
    .map((row) => {
      const averageEstimatedValue = average(row.total_estimated_value_eur, row.total_tenders);
      const estimatedValueScore = clamp(averageEstimatedValue ? 100 - Math.abs(Math.log10(Math.max(averageEstimatedValue, 1)) - 4.7) * 25 : 35, 0, 100);
      const lowCompetitionScore = clamp(row.single_bid_or_less_rate * 2.2, 0, 100);
      const volumeScore = clamp(Math.log10(row.total_tenders + 1) * 22, 0, 100);
      const dataQualityScore = percent(row.known_bid_count, row.total_tenders);
      const opportunity_score = (
        lowCompetitionScore * 0.4
        + volumeScore * 0.25
        + estimatedValueScore * 0.2
        + dataQualityScore * 0.15
      );

      return {
        category: row.category,
        opportunity_score,
        total_tenders: row.total_tenders,
        known_bid_count: row.known_bid_count,
        single_bid_or_less_rate: row.single_bid_or_less_rate,
        median_bids: row.median_bids,
        average_bids: row.average_bids,
        total_estimated_value_eur: row.total_estimated_value_eur,
        average_estimated_value_eur: averageEstimatedValue,
        total_awarded_value_eur: row.total_awarded_value_eur,
        weighted_award_to_estimate_percent: row.weighted_award_to_estimate_percent
      };
    })
    .sort(compareBy("opportunity_score", "single_bid_or_less_rate", "total_tenders", "category"));
}

function buildSmeValueBands(contracts) {
  return smeValueBandDefinitions().map((band) => {
    const rows = contracts.filter((contract) => {
      const value = contract.awarded_value_eur ?? contract.estimated_value_eur;
      return Number.isFinite(value) && value >= band.min && value <= band.max;
    });
    return {
      band: band.label,
      min_value_eur: band.min,
      max_value_eur: band.max === Number.POSITIVE_INFINITY ? null : band.max,
      tender_count: rows.length,
      awarded_count: rows.filter((contract) => contract.has_award).length,
      single_bid_or_less_count: rows.filter((contract) => Number.isFinite(contract.no_of_bids_received) && contract.no_of_bids_received <= 1).length,
      single_bid_or_less_rate: percent(rows.filter((contract) => Number.isFinite(contract.no_of_bids_received) && contract.no_of_bids_received <= 1).length, rows.filter((contract) => Number.isFinite(contract.no_of_bids_received)).length),
      total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
      total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur)
    };
  });
}

function buildBuyerOpenness(contracts) {
  const supplierAwardCounts = supplierAwardCountMap(contracts);
  return [...groupBy(contracts, (contract) => contract.buyer_name || "Unknown").entries()]
    .filter(([buyer]) => buyer !== "Unknown")
    .map(([buyer, rows]) => {
      const awardedRows = rows.filter((contract) => contract.has_award);
      const smeFriendlyRows = rows.filter((contract) => {
        const value = contract.awarded_value_eur ?? contract.estimated_value_eur;
        return Number.isFinite(value) && value <= 250000;
      });
      const knownBidRows = rows.filter((contract) => Number.isFinite(contract.no_of_bids_received));
      const lowBidRows = knownBidRows.filter((contract) => contract.no_of_bids_received <= 1);
      const newEntrantAwards = awardedRows.filter((contract) => supplierTargets(contract).some((supplier) => (supplierAwardCounts.get(supplier) ?? 0) <= 2));
      const supplierSet = new Set(awardedRows.flatMap((contract) => supplierTargets(contract)));
      const openness_score = (
        percent(smeFriendlyRows.length, rows.length) * 0.3
        + percent(newEntrantAwards.length, awardedRows.length) * 0.3
        + percent(lowBidRows.length, knownBidRows.length) * 0.25
        + clamp(Math.log10(rows.length + 1) * 20, 0, 100) * 0.15
      );
      return {
        buyer,
        openness_score,
        tender_count: rows.length,
        award_count: awardedRows.length,
        supplier_count: supplierSet.size,
        sme_friendly_count: smeFriendlyRows.length,
        sme_friendly_rate: percent(smeFriendlyRows.length, rows.length),
        new_entrant_award_count: newEntrantAwards.length,
        new_entrant_award_rate: percent(newEntrantAwards.length, awardedRows.length),
        single_bid_or_less_rate: percent(lowBidRows.length, knownBidRows.length),
        total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
        total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur)
      };
    })
    .filter((row) => row.tender_count >= 3)
    .sort(compareBy("openness_score", "sme_friendly_count", "new_entrant_award_count", "buyer"))
    .slice(0, 100);
}

function buildNewEntrantWinners(contracts) {
  const firstAwards = new Map();
  for (const contract of contracts.filter((row) => row.has_award && row.award_date)) {
    for (const supplier of supplierTargets(contract)) {
      const existing = firstAwards.get(supplier);
      if (!existing || contract.award_date < existing.award_date) {
        firstAwards.set(supplier, { supplier, contract });
      }
    }
  }

  return [...firstAwards.values()]
    .map(({ supplier, contract }) => ({
      supplier,
      first_award_date: contract.award_date,
      title: contract.title,
      buyer_name: contract.buyer_name,
      category: contract.category,
      awarded_value_eur: contract.awarded_value_eur,
      estimated_value_eur: contract.estimated_value_eur,
      no_of_bids_received: contract.no_of_bids_received,
      award_to_estimate_percent: contract.award_to_estimate_percent,
      id: contract.id
    }))
    .sort((a, b) => b.first_award_date.localeCompare(a.first_award_date) || compareSortNumber(a.awarded_value_eur, b.awarded_value_eur))
    .slice(0, 100);
}

function buildIncumbencyRisk(contracts) {
  return [...groupBy(contracts.filter((contract) => contract.has_award), (contract) => contract.category || "Other").entries()]
    .map(([category, rows]) => {
      const supplierStats = new Map();
      for (const contract of rows) {
        for (const allocation of supplierAllocations(contract)) {
          const stats = ensureStats(supplierStats, allocation.supplier, () => ({ supplier: allocation.supplier, award_count: 0, value: 0 }));
          stats.award_count += 1;
          stats.value += allocation.allocatedValue;
        }
      }
      const suppliers = [...supplierStats.values()].sort(compareBy("award_count", "value", "supplier"));
      const totalValue = sumBy(rows, (row) => row.awarded_value_eur);
      const top = suppliers[0];
      return {
        category,
        award_count: rows.length,
        supplier_count: suppliers.length,
        top_supplier: top?.supplier ?? "",
        top_supplier_award_share: percent(top?.award_count ?? 0, rows.length),
        top_supplier_value_share: percent(top?.value ?? 0, totalValue),
        repeat_winner_count: suppliers.filter((supplier) => supplier.award_count > 1).length,
        low_frequency_supplier_rate: percent(suppliers.filter((supplier) => supplier.award_count <= 2).length, suppliers.length),
        incumbency_risk_score: (
          percent(top?.award_count ?? 0, rows.length) * 0.35
          + percent(top?.value ?? 0, totalValue) * 0.35
          + percent(suppliers.filter((supplier) => supplier.award_count > 1).length, suppliers.length) * 0.3
        )
      };
    })
    .sort(compareBy("incumbency_risk_score", "award_count", "category"));
}

function buildRecurringDemand(contracts) {
  return [...groupBy(contracts, (contract) => `${contract.buyer_name || "Unknown"}|${contract.category || "Other"}`).entries()]
    .map(([key, rows]) => {
      const [buyer, category] = key.split("|");
      const years = new Set(rows.map((contract) => yearOf(contract.publication_date)).filter(Boolean));
      return {
        buyer,
        category,
        tender_count: rows.length,
        active_years: years.size,
        latest_year: [...years].sort().at(-1) ?? "",
        total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
        total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur),
        average_estimated_value_eur: average(sumBy(rows, (row) => row.estimated_value_eur), rows.filter((row) => row.estimated_value_eur !== null).length),
        median_bids: bidStats(rows).median_bids
      };
    })
    .filter((row) => row.buyer !== "Unknown" && row.tender_count >= 3 && row.active_years >= 2)
    .sort(compareBy("active_years", "tender_count", "total_estimated_value_eur", "buyer"))
    .slice(0, 100);
}

function buildSmeCategoryDetails(contracts) {
  const supplierAwardCounts = supplierAwardCountMap(contracts);
  const globalFirstAwards = buildNewEntrantWinners(contracts);
  const output = {};

  for (const [category, rows] of groupBy(contracts, (contract) => contract.category || "Other").entries()) {
    const knownBidRows = rows.filter((contract) => Number.isFinite(contract.no_of_bids_received));
    const lowBidRows = knownBidRows.filter((contract) => contract.no_of_bids_received <= 2);
    const smeFriendlyRows = rows.filter((contract) => {
      const value = contract.awarded_value_eur ?? contract.estimated_value_eur;
      return Number.isFinite(value) && value <= 250000;
    });

    output[category] = roundObject({
      category,
      overview: {
        tender_count: rows.length,
        award_count: rows.filter((contract) => contract.has_award).length,
        buyer_count: new Set(rows.map((contract) => contract.buyer_name).filter(Boolean)).size,
        supplier_count: new Set(rows.flatMap((contract) => supplierTargets(contract))).size,
        sme_friendly_count: smeFriendlyRows.length,
        sme_friendly_rate: percent(smeFriendlyRows.length, rows.length),
        low_competition_rate: percent(lowBidRows.length, knownBidRows.length),
        median_bids: bidStats(rows).median_bids,
        total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
        total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur)
      },
      value_bands: buildSmeValueBands(rows),
      buyer_targets: categoryBuyerTargets(rows, supplierAwardCounts),
      new_entrant_winners: globalFirstAwards
        .filter((row) => row.category === category)
        .slice(0, 50),
      incumbent_suppliers: categoryIncumbentSuppliers(rows),
      recurring_buyers: categoryRecurringBuyers(rows),
      buyer_year_heatmap: categoryBuyerYearHeatmap(rows),
      opportunity_quadrant: categoryOpportunityQuadrant(rows),
      funnel: categoryOpportunityFunnel(rows),
      supplier_flow: categorySupplierFlow(category, rows),
      buyer_treemap: categoryBuyerTreemap(category, rows),
      value_boxplot: categoryValueBoxplot(rows),
      opportunity_contracts: categoryOpportunityContracts(rows)
    });
  }

  return Object.fromEntries(Object.entries(output).sort(([a], [b]) => a.localeCompare(b)));
}

function categoryBuyerTargets(rows, supplierAwardCounts) {
  return [...groupBy(rows, (contract) => contract.buyer_name || "Unknown").entries()]
    .filter(([buyer]) => buyer !== "Unknown")
    .map(([buyer, buyerRows]) => {
      const knownBidRows = buyerRows.filter((contract) => Number.isFinite(contract.no_of_bids_received));
      const lowBidRows = knownBidRows.filter((contract) => contract.no_of_bids_received <= 2);
      const awardedRows = buyerRows.filter((contract) => contract.has_award);
      const smeFriendlyRows = buyerRows.filter((contract) => {
        const value = contract.awarded_value_eur ?? contract.estimated_value_eur;
        return Number.isFinite(value) && value <= 250000;
      });
      const newEntrantAwards = awardedRows.filter((contract) => supplierTargets(contract).some((supplier) => (supplierAwardCounts.get(supplier) ?? 0) <= 2));
      const years = new Set(buyerRows.map((contract) => yearOf(contract.publication_date)).filter(Boolean));
      const target_score = (
        percent(smeFriendlyRows.length, buyerRows.length) * 0.3
        + percent(lowBidRows.length, knownBidRows.length) * 0.25
        + percent(newEntrantAwards.length, awardedRows.length) * 0.25
        + clamp(Math.log10(buyerRows.length + 1) * 20, 0, 100) * 0.1
        + clamp(years.size * 12, 0, 100) * 0.1
      );
      return {
        buyer,
        target_score,
        tender_count: buyerRows.length,
        active_years: years.size,
        latest_year: [...years].sort().at(-1) ?? "",
        sme_friendly_count: smeFriendlyRows.length,
        sme_friendly_rate: percent(smeFriendlyRows.length, buyerRows.length),
        low_competition_rate: percent(lowBidRows.length, knownBidRows.length),
        new_entrant_award_rate: percent(newEntrantAwards.length, awardedRows.length),
        median_bids: bidStats(buyerRows).median_bids,
        average_estimated_value_eur: average(sumBy(buyerRows, (row) => row.estimated_value_eur), buyerRows.filter((row) => row.estimated_value_eur !== null).length),
        total_estimated_value_eur: sumBy(buyerRows, (row) => row.estimated_value_eur)
      };
    })
    .filter((row) => row.tender_count >= 2)
    .sort(compareBy("target_score", "sme_friendly_count", "tender_count", "buyer"))
    .slice(0, 50);
}

function categoryIncumbentSuppliers(rows) {
  const supplierStats = new Map();
  const awardedRows = rows.filter((contract) => contract.has_award);
  const totalValue = sumBy(awardedRows, (row) => row.awarded_value_eur);
  for (const contract of awardedRows) {
    for (const allocation of supplierAllocations(contract)) {
      const stats = ensureStats(supplierStats, allocation.supplier, () => ({ supplier: allocation.supplier, award_count: 0, allocated_awarded_value_eur: 0 }));
      stats.award_count += 1;
      stats.allocated_awarded_value_eur += allocation.allocatedValue;
    }
  }
  return [...supplierStats.values()]
    .map((supplier) => ({
      ...supplier,
      award_share: percent(supplier.award_count, awardedRows.length),
      value_share: percent(supplier.allocated_awarded_value_eur, totalValue)
    }))
    .sort(compareBy("award_count", "allocated_awarded_value_eur", "supplier"))
    .slice(0, 50);
}

function categoryRecurringBuyers(rows) {
  return [...groupBy(rows, (contract) => contract.buyer_name || "Unknown").entries()]
    .filter(([buyer]) => buyer !== "Unknown")
    .map(([buyer, buyerRows]) => {
      const years = new Set(buyerRows.map((contract) => yearOf(contract.publication_date)).filter(Boolean));
      return {
        buyer,
        tender_count: buyerRows.length,
        active_years: years.size,
        latest_year: [...years].sort().at(-1) ?? "",
        average_estimated_value_eur: average(sumBy(buyerRows, (row) => row.estimated_value_eur), buyerRows.filter((row) => row.estimated_value_eur !== null).length),
        median_bids: bidStats(buyerRows).median_bids
      };
    })
    .filter((row) => row.tender_count >= 2)
    .sort(compareBy("active_years", "tender_count", "buyer"))
    .slice(0, 50);
}

function categoryBuyerYearHeatmap(rows) {
  const recentYears = [...new Set(rows.map((contract) => yearOf(contract.publication_date)).filter(Boolean))]
    .sort()
    .slice(-6);
  const topBuyers = [...groupBy(rows, (contract) => contract.buyer_name || "Unknown").entries()]
    .filter(([buyer]) => buyer !== "Unknown")
    .map(([buyer, buyerRows]) => ({ buyer, tender_count: buyerRows.length }))
    .sort(compareBy("tender_count", "buyer"))
    .slice(0, 10)
    .map((row) => row.buyer);

  const cells = [];
  for (const buyer of topBuyers) {
    const buyerRows = rows.filter((contract) => contract.buyer_name === buyer);
    for (const year of recentYears) {
      const yearRows = buyerRows.filter((contract) => yearOf(contract.publication_date) === year);
      cells.push({
        buyer,
        year,
        tender_count: yearRows.length,
        estimated_value_eur: sumBy(yearRows, (row) => row.estimated_value_eur)
      });
    }
  }
  return { buyers: topBuyers, years: recentYears, cells };
}

function categoryOpportunityQuadrant(rows) {
  return [...groupBy(rows, (contract) => contract.buyer_name || "Unknown").entries()]
    .filter(([buyer]) => buyer !== "Unknown")
    .map(([buyer, buyerRows]) => {
      const knownBidRows = buyerRows.filter((contract) => Number.isFinite(contract.no_of_bids_received));
      const lowBidRows = knownBidRows.filter((contract) => contract.no_of_bids_received <= 2);
      const smeFriendlyRows = buyerRows.filter((contract) => {
        const value = contract.awarded_value_eur ?? contract.estimated_value_eur;
        return Number.isFinite(value) && value <= 250000;
      });
      return {
        label: buyer,
        buyer,
        x: percent(lowBidRows.length, knownBidRows.length),
        y: percent(smeFriendlyRows.length, buyerRows.length),
        size: buyerRows.length,
        average_estimated_value_eur: average(sumBy(buyerRows, (row) => row.estimated_value_eur), buyerRows.filter((row) => row.estimated_value_eur !== null).length)
      };
    })
    .filter((row) => row.size >= 2)
    .sort(compareBy("size", "x", "y", "buyer"))
    .slice(0, 40);
}

function categoryOpportunityFunnel(rows) {
  const smeFriendlyRows = rows.filter((contract) => {
    const value = contract.awarded_value_eur ?? contract.estimated_value_eur;
    return Number.isFinite(value) && value <= 250000;
  });
  const knownBidRows = smeFriendlyRows.filter((contract) => Number.isFinite(contract.no_of_bids_received));
  const lowCompetitionRows = knownBidRows.filter((contract) => contract.no_of_bids_received <= 2);
  const newEntrantRows = lowCompetitionRows.filter((contract) => supplierTargets(contract).length > 0);
  return [
    { label: "All category tenders", value: rows.length },
    { label: "SME-sized", value: smeFriendlyRows.length },
    { label: "Known bid count", value: knownBidRows.length },
    { label: "Two bids or fewer", value: lowCompetitionRows.length },
    { label: "Awarded supplier known", value: newEntrantRows.length }
  ];
}

function categorySupplierFlow(category, rows) {
  const labels = [category];
  const nodes = [{ label: category, type: "category", category }];
  const labelIndex = new Map([[category, 0]]);
  const links = [];
  const topBuyerRows = [...groupBy(rows.filter((contract) => contract.has_award), (contract) => contract.buyer_name || "Unknown").entries()]
    .filter(([buyer]) => buyer !== "Unknown")
    .map(([buyer, buyerRows]) => ({ buyer, rows: buyerRows, value: sumBy(buyerRows, (row) => row.awarded_value_eur) }))
    .sort(compareBy("value", "buyer"))
    .slice(0, 7);

  for (const buyerRow of topBuyerRows) {
    const buyerIndex = addFlowLabel(labels, nodes, labelIndex, buyerRow.buyer, { type: "buyer", buyer: buyerRow.buyer });
    links.push({ source: 0, target: buyerIndex, value: Math.max(1, buyerRow.value) });
    const suppliers = new Map();
    for (const contract of buyerRow.rows) {
      for (const allocation of supplierAllocations(contract)) {
        suppliers.set(allocation.supplier, (suppliers.get(allocation.supplier) ?? 0) + allocation.allocatedValue);
      }
    }
    [...suppliers.entries()]
      .map(([supplier, value]) => ({ supplier, value }))
      .sort(compareBy("value", "supplier"))
      .slice(0, 4)
      .forEach((supplierRow) => {
        const supplierIndex = addFlowLabel(labels, nodes, labelIndex, supplierRow.supplier, { type: "supplier", supplier: supplierRow.supplier });
        links.push({ source: buyerIndex, target: supplierIndex, value: Math.max(1, supplierRow.value) });
      });
  }

  return { labels, nodes, links };
}

function addFlowLabel(labels, nodes, labelIndex, label, metadata) {
  if (!labelIndex.has(label)) {
    labelIndex.set(label, labels.length);
    labels.push(label);
    nodes.push({ label, ...metadata });
  }
  return labelIndex.get(label);
}

function categoryBuyerTreemap(category, rows) {
  const buyerRows = [...groupBy(rows, (contract) => contract.buyer_name || "Unknown").entries()]
    .filter(([buyer]) => buyer !== "Unknown")
    .map(([buyer, buyerContracts]) => ({ buyer, rows: buyerContracts, value: buyerContracts.length }))
    .sort(compareBy("value", "buyer"))
    .slice(0, 10);
  const rootValue = buyerRows.reduce((total, buyerRow) => total + buyerRow.value, 0);
  const rootId = `category:${category}`;
  const output = [{ id: rootId, label: category, parent: "", value: rootValue }];

  for (const buyerRow of buyerRows) {
    const buyerId = `buyer:${buyerRow.buyer}`;
    output.push({ id: buyerId, label: buyerRow.buyer, parent: rootId, value: buyerRow.value, buyer: buyerRow.buyer });
    const bands = buildSmeValueBands(buyerRow.rows).filter((band) => band.tender_count > 0);
    const bandTotal = bands.reduce((total, band) => total + band.tender_count, 0);
    for (const band of bands) {
      output.push({
        id: `${buyerId}:band:${band.band}`,
        label: `${buyerRow.buyer}: ${band.band}`,
        parent: buyerId,
        value: band.tender_count,
        buyer: buyerRow.buyer,
        band: band.band
      });
    }
    const unmatchedCount = buyerRow.value - bandTotal;
    if (unmatchedCount > 0) {
      output.push({
        id: `${buyerId}:band:other`,
        label: `${buyerRow.buyer}: Other / unknown size`,
        parent: buyerId,
        value: unmatchedCount,
        buyer: buyerRow.buyer,
        band: "Other / unknown size"
      });
    }
  }
  return output;
}

function categoryValueBoxplot(rows) {
  return [...groupBy(rows, (contract) => contract.buyer_name || "Unknown").entries()]
    .filter(([buyer]) => buyer !== "Unknown")
    .map(([buyer, buyerRows]) => ({
      label: buyer,
      values: buyerRows
        .map((contract) => contract.awarded_value_eur ?? contract.estimated_value_eur)
        .filter((value) => Number.isFinite(value) && value > 0)
    }))
    .filter((row) => row.values.length >= 3)
    .sort((a, b) => b.values.length - a.values.length || a.label.localeCompare(b.label))
    .slice(0, 10);
}

function categoryOpportunityContracts(rows) {
  return rows
    .filter((contract) => {
      const value = contract.awarded_value_eur ?? contract.estimated_value_eur;
      return Number.isFinite(value)
        && value <= 250000
        && (!Number.isFinite(contract.no_of_bids_received) || contract.no_of_bids_received <= 2);
    })
    .sort((a, b) => String(b.publication_date).localeCompare(String(a.publication_date)) || numberOrZero(a.no_of_bids_received) - numberOrZero(b.no_of_bids_received))
    .slice(0, 100)
    .map((contract) => contractSummary(contract));
}

function buildDistributions(contracts, supplierStats, buyerStats) {
  const suppliers = [...supplierStats.values()];
  const buyers = [...buyerStats.values()];
  return {
    supplier_award_counts: histogram(
      suppliers.map((supplier) => supplier.award_count),
      countBins()
    ),
    supplier_awarded_values: histogram(
      suppliers.map((supplier) => supplier.allocated_awarded_value_eur),
      valueBins()
    ),
    supplier_buyers_served: histogram(
      suppliers.map((supplier) => supplier.buyers_served),
      buyerServedBins()
    ),
    buyer_tender_counts: histogram(
      buyers.map((buyer) => buyer.tender_count),
      countBins()
    ),
    award_values: histogram(
      contracts.map((contract) => contract.awarded_value_eur).filter(Number.isFinite),
      valueBins()
    ),
    estimated_values: histogram(
      contracts.map((contract) => contract.estimated_value_eur).filter(Number.isFinite),
      valueBins()
    ),
    bid_counts: histogram(
      contracts.map((contract) => contract.no_of_bids_received).filter(Number.isFinite),
      bidBins()
    )
  };
}

function lowBidBreakdown(contracts, keyFn, keyName) {
  return [...groupBy(contracts, keyFn).entries()]
    .map(([key, rows]) => ({
      [keyName]: key,
      zero_bid_count: rows.filter((row) => row.no_of_bids_received === 0).length,
      one_bid_count: rows.filter((row) => row.no_of_bids_received === 1).length,
      low_bid_count: rows.length,
      awarded_count: rows.filter((row) => row.has_award).length,
      total_estimated_value_eur: sumBy(rows, (row) => row.estimated_value_eur),
      total_awarded_value_eur: sumBy(rows, (row) => row.awarded_value_eur)
    }))
    .sort(compareBy("low_bid_count", "total_awarded_value_eur", keyName));
}

function smeValueBandDefinitions() {
  return [
    { label: "< EUR25k", min: 0, max: 24999.99 },
    { label: "EUR25k-50k", min: 25000, max: 49999.99 },
    { label: "EUR50k-100k", min: 50000, max: 99999.99 },
    { label: "EUR100k-250k", min: 100000, max: 249999.99 },
    { label: "EUR250k-500k", min: 250000, max: 499999.99 }
  ];
}

function supplierAwardCountMap(contracts) {
  const counts = new Map();
  for (const contract of contracts) {
    if (!contract.has_award) {
      continue;
    }
    for (const supplier of supplierTargets(contract)) {
      counts.set(supplier, (counts.get(supplier) ?? 0) + 1);
    }
  }
  return counts;
}

function supplierTargets(contract) {
  if (contract.supplier_normalized_names?.length) {
    return contract.supplier_normalized_names;
  }
  if (contract.supplier_normalized) {
    return contract.supplier_normalized.split(";").map((name) => name.trim()).filter(Boolean);
  }
  return [];
}

function lowBidSupplierBreakdown(contracts) {
  const stats = new Map();

  for (const contract of contracts) {
    const allocations = supplierAllocations(contract);
    if (allocations.length === 0) {
      const unknown = ensureStats(stats, "Unknown", () => ({
        supplier: "Unknown",
        zero_bid_count: 0,
        one_bid_count: 0,
        low_bid_count: 0,
        awarded_count: 0,
        allocated_awarded_value_eur: 0
      }));
      addLowBidSupplierStats(unknown, contract, { allocatedValue: 0 });
      continue;
    }

    for (const allocation of allocations) {
      const supplier = ensureStats(stats, allocation.supplier, () => ({
        supplier: allocation.supplier,
        zero_bid_count: 0,
        one_bid_count: 0,
        low_bid_count: 0,
        awarded_count: 0,
        allocated_awarded_value_eur: 0
      }));
      addLowBidSupplierStats(supplier, contract, allocation);
    }
  }

  return [...stats.values()]
    .sort(compareBy("low_bid_count", "allocated_awarded_value_eur", "supplier"));
}

function addLowBidSupplierStats(stats, contract, allocation) {
  if (contract.no_of_bids_received === 0) {
    stats.zero_bid_count += 1;
  }
  if (contract.no_of_bids_received === 1) {
    stats.one_bid_count += 1;
  }
  stats.low_bid_count += 1;
  if (contract.has_award) {
    stats.awarded_count += 1;
  }
  stats.allocated_awarded_value_eur += allocation.allocatedValue;
}

function bidStats(rows) {
  const bids = rows
    .map((row) => row.no_of_bids_received)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const zeroBidCount = bids.filter((value) => value === 0).length;
  const oneBidCount = bids.filter((value) => value === 1).length;
  const twoBidCount = bids.filter((value) => value === 2).length;
  const singleBidOrLessCount = zeroBidCount + oneBidCount;
  const knownBidCount = bids.length;
  const totalBids = bids.reduce((total, value) => total + value, 0);

  return {
    total_tenders: rows.length,
    known_bid_count: knownBidCount,
    missing_bid_count: rows.length - knownBidCount,
    zero_bid_count: zeroBidCount,
    one_bid_count: oneBidCount,
    two_bid_count: twoBidCount,
    single_bid_or_less_count: singleBidOrLessCount,
    zero_bid_rate: percent(zeroBidCount, knownBidCount),
    one_bid_rate: percent(oneBidCount, knownBidCount),
    single_bid_or_less_rate: percent(singleBidOrLessCount, knownBidCount),
    median_bids: median(bids),
    average_bids: average(totalBids, knownBidCount),
    max_bids: bids.at(-1) ?? null
  };
}

function budgetCaptureStats(rows) {
  const ratios = rows
    .map((row) => row.award_to_estimate_percent)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const estimatedValue = sumBy(rows, (row) => row.estimated_value_eur);
  const awardedValue = sumBy(rows, (row) => row.awarded_value_eur);

  return {
    award_to_estimate_count: ratios.length,
    median_award_to_estimate_percent: median(ratios),
    p10_award_to_estimate_percent: percentile(ratios, 0.1),
    p90_award_to_estimate_percent: percentile(ratios, 0.9),
    average_award_to_estimate_percent: average(ratios.reduce((total, value) => total + value, 0), ratios.length),
    weighted_award_to_estimate_percent: percent(awardedValue, estimatedValue)
  };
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
  const allocatedEstimatedValue = numberOrZero(contract.estimated_value_eur) / suppliers.length;

  return suppliers.map((supplier, index) => ({
    supplier,
    displayName: displayNames[index] ?? supplier,
    allocatedValue,
    allocatedEstimatedValue,
    hasBudgetCapture: Number.isFinite(contract.awarded_value_eur)
      && Number.isFinite(contract.estimated_value_eur)
      && contract.estimated_value_eur > 0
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
    award_to_estimate_percent: contract.award_to_estimate_percent,
    contract_value_eur: contract.contract_value_eur,
    no_of_bids_received: contract.no_of_bids_received,
    main_cpv: contract.main_cpv,
    procedure_type: contract.procedure_type,
    contract_type: contract.contract_type,
    notice_url: contract.notice_url,
    ted_notice_url: contract.ted_notice_url,
    ted_award_url: contract.ted_award_url,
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

function histogram(values, bins) {
  const finiteValues = values.filter(Number.isFinite);
  return bins.map((bin) => {
    const count = finiteValues.filter((value) => value >= bin.min && value <= bin.max).length;
    return {
      label: bin.label,
      min: bin.min,
      max: bin.max === Number.POSITIVE_INFINITY ? null : bin.max,
      count,
      percent: percent(count, finiteValues.length)
    };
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

function compareSortNumber(a, b) {
  return numberOrZero(b) - numberOrZero(a);
}

function average(total, count) {
  return count > 0 ? total / count : null;
}

function percent(value, total) {
  return total > 0 ? (value / total) * 100 : 0;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function median(values) {
  if (values.length === 0) {
    return null;
  }

  const middle = Math.floor(values.length / 2);
  if (values.length % 2 === 1) {
    return values[middle];
  }

  return (values[middle - 1] + values[middle]) / 2;
}

function percentile(values, fraction) {
  if (values.length === 0) {
    return null;
  }

  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * fraction) - 1));
  return values[index];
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
