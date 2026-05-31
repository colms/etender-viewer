export function filterContracts(contracts, filters) {
  const search = (filters.search ?? "").trim().toLowerCase();

  return contracts.filter((contract) => {
    if (filters.category && contract.category !== filters.category) {
      return false;
    }
    if (filters.year && !String(contract.publication_date ?? "").startsWith(filters.year)) {
      return false;
    }
    if (filters.status && contract.tender_status !== filters.status) {
      return false;
    }
    if (!search) {
      return true;
    }

    const haystack = [
      contract.title,
      contract.buyer_name,
      contract.supplier_name,
      contract.category,
      contract.main_cpv,
      ...(contract.cpv_codes ?? [])
    ].join(" ").toLowerCase();
    return haystack.includes(search);
  });
}

export function matchingKeys(index, search, limit = 200) {
  const text = search.trim().toLowerCase();
  const keys = Object.keys(index).sort((a, b) => a.localeCompare(b));
  if (!text) {
    return keys.slice(0, limit);
  }
  return keys.filter((key) => key.toLowerCase().includes(text)).slice(0, limit);
}
