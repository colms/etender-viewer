export function formatInteger(value) {
  return numberFormatter().format(Number(value) || 0);
}

export function formatEUR(value) {
  if (!Number.isFinite(value)) {
    return "Unknown";
  }

  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0
  }).format(value);
}

export function formatPercent(value) {
  return `${(Number(value) || 0).toFixed(1)}%`;
}

export function formatDate(value) {
  if (!value) {
    return "Unknown";
  }

  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return new Intl.DateTimeFormat("en-IE", {
    year: "numeric",
    month: "short",
    day: "2-digit"
  }).format(date);
}

export function safeText(value) {
  return value === null || value === undefined || value === "" ? "Unknown" : String(value);
}

export function topEntries(object, limit = 10) {
  return Object.entries(object ?? {})
    .sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, value]) => ({ label, value }));
}

export function debounce(fn, wait = 200) {
  let timeoutId = null;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), wait);
  };
}

export function downloadCsv(filename, rows) {
  const csv = rows.map((row) => row.map(escapeCsv).join(",")).join("\n");
  const blob = new Blob([`${csv}\n`], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function clearElement(element) {
  element.replaceChildren();
}

function escapeCsv(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function numberFormatter() {
  return new Intl.NumberFormat("en-IE", { maximumFractionDigits: 0 });
}
