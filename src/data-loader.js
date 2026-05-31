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

async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Could not load ${path}: ${response.status}`);
  }
  return response.json();
}
