import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toCsv } from "./adapters/generic-csv.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = process.env.ETENDER_ROOT_DIR
  ? path.resolve(process.env.ETENDER_ROOT_DIR)
  : path.resolve(__dirname, "..");
const sourcesPath = path.join(rootDir, "config", "sources.json");
const categoryMapPath = path.join(rootDir, "config", "category-map.json");
const supplierAliasesPath = path.join(rootDir, "config", "supplier-aliases.json");
const manifestPath = path.join(rootDir, "data", "cache", "download-manifest.json");
const rawDir = path.join(rootDir, "data", "raw");
const processedDir = path.join(rootDir, "data", "processed");

async function main() {
  await mkdir(processedDir, { recursive: true });

  const sources = await readJson(sourcesPath, []);
  const categoryMap = await readJson(categoryMapPath, []);
  const supplierAliases = await readJson(supplierAliasesPath, {});
  const manifest = await readJson(manifestPath, { sources: {} });
  const enabledSources = sources.filter((source) => source.enabled !== false);

  const contractsByTenderKey = new Map();

  for (const source of enabledSources) {
    const rawFilePath = await resolveRawFilePath(source, manifest);
    if (!rawFilePath) {
      throw new Error(`No local raw file found for enabled source ${source.id}. Run npm run download first.`);
    }

    const adapter = await loadAdapter(source.adapter);
    const records = await adapter.parseSource({ sourceConfig: source, rawFilePath });

    for (const record of records) {
      const normalized = normalizeOgpEtendersRecord(record, {
        sourceConfig: source,
        categoryMap,
        supplierAliases
      });

      const existing = contractsByTenderKey.get(normalized.tender_key);
      contractsByTenderKey.set(normalized.tender_key, existing ? mergeTenderRecords(existing, normalized) : normalized);
    }
  }

  const contracts = [...contractsByTenderKey.values()];
  contracts.sort(compareContracts);

  await writeJson(path.join(processedDir, "contracts.json"), contracts);
  await writeFile(path.join(processedDir, "contracts.csv"), contractsToCsv(contracts));

  const awardedCount = contracts.filter((contract) => contract.has_award).length;
  const awardedWithSupplierCount = contracts.filter((contract) => contract.supplier_name).length;
  const estimatedBudget = sumBy(contracts, (contract) => contract.estimated_value_eur);
  const awardedValue = sumBy(contracts, (contract) => contract.awarded_value_eur);

  console.log(`Normalized ${contracts.length} tenders.`);
  console.log(`Awards marked published: ${awardedCount}.`);
  console.log(`Rows with awarded suppliers: ${awardedWithSupplierCount}.`);
  console.log(`Total estimated value: ${formatNumber(estimatedBudget)} EUR.`);
  console.log(`Total awarded value: ${formatNumber(awardedValue)} EUR.`);
}

function normalizeOgpEtendersRecord(record, context) {
  const raw = record.raw;
  const tenderId = cleanText(raw["Tender ID"]);
  const title = cleanText(raw["Tender/Contract Name"]);
  const buyerName = cleanText(raw["Contracting Authority"]);
  const clientBuyerName = cleanText(raw["Name of Client Contracting Authority"]);
  const agreementOwner = cleanText(raw["Agreement Owner"]);
  const supplierNames = parseSupplierNames(raw["Awarded Suppliers"]);
  const supplierName = supplierNames.join("; ");
  const supplierNormalizedNames = supplierNames.map((name) => normalizeSupplierName(name, context.supplierAliases));
  const publicationDate = parseDate(raw["Notice Published Date/Contract Created Date"]);
  const awardPublishedDate = parseDate(raw["Award Published"]);
  const tenderSubmissionDeadline = parseDate(raw["Tender Submission Deadline"]);
  const cancelledDate = parseDate(raw["Cancelled Date"]);
  const awardPublished = Boolean(awardPublishedDate || parseBoolean(raw["Award Published"]));
  const estimatedValue = parseEuro(raw["Notice Estimated Value (€)"]);
  const awardedValue = parseEuro(raw["Awarded Value (€)"]);
  const cpvCodes = parseCpvCodes(raw["Main Cpv Code"], raw["Additional CPV Codes on CFT"]);
  const mainCpv = cpvCodes[0] ?? "";
  const categoryMatch = categorize({
    cpvCodes,
    title,
    spendCategory: raw["Spend Category"],
    categoryMap: context.categoryMap
  });
  const tedNoticeUrl = cleanText(raw["TED Notice Link"]);
  const tedAwardUrl = cleanText(raw["TED CAN Link"]);
  const sourceNoticeUrl = cleanText(record.notice_url);
  const hasAward = awardPublished || awardedValue !== null || supplierName !== "";
  const valueChoice = awardedValue ?? estimatedValue;
  const awardToEstimateRatio = calculateAwardToEstimateRatio(awardedValue, estimatedValue);
  const valueConfidence = awardedValue !== null
    ? "exact"
    : estimatedValue !== null
      ? "estimated"
      : "missing";

  return {
    id: buildStableId({
      source: record.source,
      tenderId,
      sourceNoticeUrl,
      title,
      buyerName,
      supplierName,
      publicationDate,
      value: valueChoice
    }),
    tender_key: buildTenderKey({
      tenderId,
      sourceNoticeUrl,
      tedNoticeUrl,
      tedAwardUrl,
      title,
      buyerName,
      supplierName,
      publicationDate,
      value: valueChoice
    }),
    source: record.source,
    sources: [record.source],
    source_kind: sourceKind(context.sourceConfig),
    source_priority: sourcePriority(context.sourceConfig, hasAward),
    source_url: record.source_url,
    notice_url: sourceNoticeUrl,
    ted_notice_url: tedNoticeUrl,
    ted_award_url: tedAwardUrl,
    title,
    buyer_name: buyerName,
    client_buyer_name: clientBuyerName,
    agreement_owner: agreementOwner,
    supplier_name: supplierName,
    supplier_names: supplierNames,
    supplier_normalized: supplierNormalizedNames.join("; "),
    supplier_normalized_names: supplierNormalizedNames,
    publication_date: publicationDate,
    award_date: awardPublishedDate || (hasAward ? publicationDate : ""),
    award_published_date: awardPublishedDate,
    tender_submission_deadline: tenderSubmissionDeadline,
    cancelled_date: cancelledDate,
    tender_status: deriveTenderStatus({ cancelledDate, hasAward, tenderSubmissionDeadline }),
    has_award: hasAward,
    award_published: awardPublished,
    estimated_value_eur: estimatedValue,
    awarded_value_eur: awardedValue,
    award_to_estimate_ratio: awardToEstimateRatio,
    award_to_estimate_percent: awardToEstimateRatio === null ? null : awardToEstimateRatio * 100,
    contract_value_eur: valueChoice,
    budget_value_eur: estimatedValue,
    value_confidence: valueConfidence,
    currency: "EUR",
    cpv_codes: cpvCodes,
    main_cpv: mainCpv,
    main_cpv_description: cleanText(raw["Main Cpv Code Description"]),
    spend_category: cleanText(raw["Spend Category"]),
    category: categoryMatch.category,
    category_confidence: categoryMatch.confidence,
    procedure_type: cleanText(raw["Procedure"]),
    contract_type: normalizeContractType(raw["Contract Type"]),
    directive: cleanText(raw["Directive"]),
    competition_type: cleanText(raw["Competition Type"]),
    threshold_level: cleanText(raw["Threshold Level"]),
    evaluation_type: cleanText(raw["Evaluation Type"]),
    duration_months: parseInteger(raw["Contract Duration (Months)"]),
    no_of_bids_received: parseInteger(raw["No of Bids Received"]),
    no_of_sme_bids_received: parseInteger(raw["No of SMEs Bids Received"]),
    no_of_awarded_smes: parseInteger(raw["No of Awarded SMEs"]),
    platform: cleanText(raw["Platform"]),
    framework: Boolean(cleanText(raw["Parent Agreement ID"]) || agreementOwner),
    parent_agreement_id: cleanText(raw["Parent Agreement ID"]),
    nuts_region: "",
    lots: [],
    raw
  };
}

async function loadAdapter(adapterName) {
  return import(`./adapters/${adapterName}.js`);
}

async function resolveRawFilePath(source, manifest) {
  const manifestEntry = manifest.sources?.[source.id];
  const candidates = [
    manifestEntry?.canonical_filename,
    source.canonical_filename,
    manifestEntry?.local_filename,
    source.filename,
    `${source.id}.${source.type ?? "csv"}`
  ].filter(Boolean);

  for (const filename of candidates) {
    const filePath = path.join(rawDir, filename);
    if (await fileExists(filePath)) {
      return filePath;
    }
  }

  return "";
}

function buildStableId(fields) {
  if (fields.tenderId) {
    return `${fields.source}:${fields.tenderId}`;
  }

  if (fields.sourceNoticeUrl) {
    return `${fields.source}:${hash(fields.sourceNoticeUrl)}`;
  }

  return `${fields.source}:${hash([
    fields.title,
    fields.buyerName,
    fields.supplierName,
    fields.publicationDate,
    fields.value ?? ""
  ].join("|"))}`;
}

function buildTenderKey(fields) {
  if (fields.tenderId) {
    return `tender:${fields.tenderId}`;
  }

  for (const url of [fields.sourceNoticeUrl, fields.tedNoticeUrl, fields.tedAwardUrl]) {
    if (!url) {
      continue;
    }
    const resourceId = extractResourceId(url);
    if (resourceId) {
      return `resource:${resourceId}`;
    }
  }

  if (fields.sourceNoticeUrl) {
    return `notice:${hash(fields.sourceNoticeUrl)}`;
  }

  return `fingerprint:${hash([
    fields.title,
    fields.buyerName,
    fields.supplierName,
    fields.publicationDate,
    fields.value ?? ""
  ].join("|"))}`;
}

function extractResourceId(value) {
  const match = cleanText(value).match(/[?&]resourceId=(\d+)/i);
  return match?.[1] ?? "";
}

function sourceKind(sourceConfig) {
  return sourceConfig.source_kind ?? sourceConfig.record_kind ?? (sourceConfig.open_tenders ? "open" : "award-history");
}

function sourcePriority(sourceConfig, hasAward) {
  if (Number.isFinite(sourceConfig.source_priority)) {
    return sourceConfig.source_priority;
  }
  if (hasAward) {
    return 100;
  }
  if (sourceKind(sourceConfig) === "open") {
    return 10;
  }
  return 50;
}

function mergeTenderRecords(existing, incoming) {
  const primary = incoming.source_priority >= existing.source_priority ? incoming : existing;
  const secondary = primary === incoming ? existing : incoming;
  const merged = { ...secondary, ...primary };

  for (const key of Object.keys({ ...secondary, ...primary })) {
    if (isBlankValue(merged[key]) && !isBlankValue(secondary[key])) {
      merged[key] = secondary[key];
    }
  }

  merged.sources = mergeSources(existing, incoming);
  merged.source_kind = incoming.has_award || existing.has_award ? "award-history" : primary.source_kind;
  merged.source_priority = Math.max(existing.source_priority, incoming.source_priority);
  merged.has_award = Boolean(existing.has_award || incoming.has_award);
  merged.award_published = Boolean(existing.award_published || incoming.award_published);
  merged.tender_status = deriveMergedTenderStatus(existing, incoming, merged);
  merged.value_confidence = merged.awarded_value_eur !== null
    ? "exact"
    : merged.estimated_value_eur !== null
      ? "estimated"
      : "missing";
  merged.contract_value_eur = merged.awarded_value_eur ?? merged.estimated_value_eur;
  merged.budget_value_eur = merged.estimated_value_eur;
  merged.award_to_estimate_ratio = calculateAwardToEstimateRatio(merged.awarded_value_eur, merged.estimated_value_eur);
  merged.award_to_estimate_percent = merged.award_to_estimate_ratio === null ? null : merged.award_to_estimate_ratio * 100;

  return merged;
}

function isBlankValue(value) {
  return value === "" || value === null || value === undefined || (Array.isArray(value) && value.length === 0);
}

function mergeSources(...records) {
  const sources = new Set();
  for (const record of records) {
    for (const source of record.sources ?? [record.source]) {
      if (source) {
        sources.add(source);
      }
    }
  }
  return [...sources].sort();
}

function deriveMergedTenderStatus(existing, incoming, merged) {
  if (existing.tender_status === "cancelled" || incoming.tender_status === "cancelled") {
    return "cancelled";
  }
  if (merged.has_award) {
    return "awarded";
  }
  if ([existing.tender_status, incoming.tender_status].includes("open")) {
    return "open";
  }
  return merged.tender_status || "unknown";
}

function categorize({ cpvCodes, title, spendCategory, categoryMap }) {
  for (const code of cpvCodes) {
    const match = categoryMap.find((entry) => (
      entry.category !== "Other"
      && entry.cpv_prefixes?.some((prefix) => code.startsWith(prefix))
    ));
    if (match) {
      return { category: match.category, confidence: "cpv" };
    }
  }

  const sourceCategory = cleanText(spendCategory);
  if (sourceCategory) {
    const lowerSourceCategory = sourceCategory.toLowerCase();
    const sourceMatch = categoryMap.find((entry) => (
      entry.category !== "Other"
      && (
        lowerSourceCategory.includes(entry.category.toLowerCase())
        || entry.keywords?.some((keyword) => lowerSourceCategory.includes(keyword.toLowerCase()))
      )
    ));

    if (sourceMatch) {
      return { category: sourceMatch.category, confidence: "source-category" };
    }
  }

  const lowerTitle = cleanText(title).toLowerCase();
  const keywordMatch = categoryMap.find((entry) => (
    entry.category !== "Other"
    && entry.keywords?.some((keyword) => lowerTitle.includes(keyword.toLowerCase()))
  ));

  if (keywordMatch) {
    return { category: keywordMatch.category, confidence: "keyword" };
  }

  return { category: "Other", confidence: "missing" };
}

function parseCpvCodes(mainCpv, additionalCpvs) {
  const codes = [
    cleanText(mainCpv),
    ...cleanText(additionalCpvs).split(";")
  ]
    .map((code) => code.replace(/\D/g, ""))
    .filter(Boolean);

  return [...new Set(codes)];
}

function normalizeSupplierName(value, aliases) {
  const original = cleanText(value);
  if (!original) {
    return "";
  }

  const normalized = original
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((part) => !["ltd", "limited", "teoranta", "dac", "plc", "company", "inc", "llc"].includes(part))
    .join(" ")
    .trim();

  return aliases[original.toLowerCase()] ?? aliases[normalized] ?? titleCase(normalized);
}

function parseSupplierNames(value) {
  const clean = cleanText(value);
  if (!clean) {
    return [];
  }

  return clean
    .split(/\s*[|;]\s*/g)
    .map((part) => cleanText(part))
    .filter(Boolean);
}

function deriveTenderStatus({ cancelledDate, hasAward, tenderSubmissionDeadline }) {
  if (cancelledDate) {
    return "cancelled";
  }

  if (hasAward) {
    return "awarded";
  }

  if (tenderSubmissionDeadline && tenderSubmissionDeadline >= todayIsoDate()) {
    return "open";
  }

  if (tenderSubmissionDeadline) {
    return "published";
  }

  return "unknown";
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function parseBoolean(value) {
  const clean = cleanText(value).toLowerCase();
  return ["yes", "y", "true", "1", "published"].includes(clean);
}

function parseEuro(value) {
  const clean = cleanText(value);
  if (!clean) {
    return null;
  }

  const normalized = clean
    .replace(/€|eur/gi, "")
    .replace(/,/g, "")
    .replace(/\s/g, "");

  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseInteger(value) {
  const clean = cleanText(value);
  if (!clean) {
    return null;
  }

  const parsed = Number.parseInt(clean.replace(/,/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseDate(value) {
  const clean = cleanText(value);
  if (!clean) {
    return "";
  }

  const match = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) {
    return "";
  }

  const [, day, month, year] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function normalizeContractType(value) {
  const clean = cleanText(value);
  if (!clean) {
    return "Unknown";
  }

  const lower = clean.toLowerCase();
  if (lower.includes("works")) return "Works";
  if (lower.includes("supplies")) return "Supplies";
  if (lower.includes("services")) return "Services";
  return clean;
}

function cleanText(value) {
  if (value === null || value === undefined) {
    return "";
  }

  const text = String(value).trim();
  return text === "NULL" ? "" : text;
}

function titleCase(value) {
  return value.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
}

function compareContracts(a, b) {
  return (
    a.publication_date.localeCompare(b.publication_date)
    || a.buyer_name.localeCompare(b.buyer_name)
    || a.title.localeCompare(b.title)
    || a.id.localeCompare(b.id)
  );
}

function contractsToCsv(contracts) {
  const columns = [
    ["id", (row) => row.id],
    ["tender_key", (row) => row.tender_key],
    ["sources", (row) => row.sources],
    ["source_kind", (row) => row.source_kind],
    ["tender_status", (row) => row.tender_status],
    ["has_award", (row) => row.has_award],
    ["title", (row) => row.title],
    ["buyer_name", (row) => row.buyer_name],
    ["supplier_name", (row) => row.supplier_name],
    ["supplier_normalized", (row) => row.supplier_normalized],
    ["publication_date", (row) => row.publication_date],
    ["tender_submission_deadline", (row) => row.tender_submission_deadline],
    ["estimated_value_eur", (row) => row.estimated_value_eur],
    ["awarded_value_eur", (row) => row.awarded_value_eur],
    ["award_to_estimate_percent", (row) => row.award_to_estimate_percent],
    ["contract_value_eur", (row) => row.contract_value_eur],
    ["value_confidence", (row) => row.value_confidence],
    ["category", (row) => row.category],
    ["category_confidence", (row) => row.category_confidence],
    ["spend_category", (row) => row.spend_category],
    ["main_cpv", (row) => row.main_cpv],
    ["cpv_codes", (row) => row.cpv_codes],
    ["procedure_type", (row) => row.procedure_type],
    ["contract_type", (row) => row.contract_type],
    ["no_of_bids_received", (row) => row.no_of_bids_received],
    ["notice_url", (row) => row.notice_url],
    ["ted_notice_url", (row) => row.ted_notice_url],
    ["ted_award_url", (row) => row.ted_award_url]
  ].map(([header, value]) => ({ header, value }));

  return toCsv(contracts, columns);
}

function calculateAwardToEstimateRatio(awardedValue, estimatedValue) {
  if (!Number.isFinite(awardedValue) || !Number.isFinite(estimatedValue) || estimatedValue <= 0) {
    return null;
  }

  return awardedValue / estimatedValue;
}

function sumBy(rows, getter) {
  return rows.reduce((total, row) => total + (getter(row) ?? 0), 0);
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-IE", { maximumFractionDigits: 2 }).format(value);
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      return fallback;
    }
    throw error;
  }
}

async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function fileExists(filePath) {
  try {
    const fileInfo = await stat(filePath);
    return fileInfo.size > 0;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

await main();
