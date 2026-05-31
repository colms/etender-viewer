const cache = new Map();

export async function loadJson(path) {
  if (!cache.has(path)) {
    cache.set(path, fetchJson(path));
  }
  return cache.get(path);
}

export async function loadInitialData() {
  const [summary, byCategory, contractInsights] = await Promise.all([
    loadJson("/data/processed/summary.json"),
    loadJson("/data/processed/by-category.json"),
    loadJson("/data/processed/contract-insights.json")
  ]);
  return { summary, byCategory, contractInsights };
}

export function loadCompanies() {
  return loadJson("/data/processed/by-company.json");
}

export function loadBuyers() {
  return loadJson("/data/processed/by-buyer.json");
}

export function loadContracts() {
  return loadJson("/data/processed/contracts.json");
}

export async function resolveTenderDocumentLinks(contract) {
  const source = contract.ted_notice_url || contract.notice_url || contract.ted_award_url;
  if (!source) {
    return { links: [] };
  }

  const response = await fetch(`/api/resolve-resource-id?url=${encodeURIComponent(source)}`);
  if (!response.ok) {
    throw new Error(`Could not resolve tender documents: ${response.status}`);
  }
  return response.json();
}

async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Could not load ${path}: ${response.status}`);
  }
  return response.json();
}
