import { clearElement } from "./utils.js";

export function renderTable(container, columns, rows, options = {}) {
  clearElement(container);

  if (!rows || rows.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No matching data.";
    container.append(empty);
    return;
  }

  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  const tableKey = options.tableKey ?? container.id ?? "table";
  const sortState = getSortState(container, columns, tableKey);
  const sortedRows = sortState.index === null ? rows : sortRows(rows, columns, sortState);

  columns.forEach((column, index) => {
    const th = document.createElement("th");
    if (column.numeric) {
      th.className = "numeric";
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sort-button";
    const isActive = sortState.index === index;
    button.textContent = `${column.header}${isActive ? (sortState.direction === "asc" ? " ▲" : " ▼") : ""}`;
    button.addEventListener("click", () => {
      const nextDirection = isActive && sortState.direction === "asc" ? "desc" : "asc";
      container.dataset.sortIndex = String(index);
      container.dataset.sortDirection = nextDirection;
      renderTable(container, columns, rows, options);
    });
    th.append(button);
    headerRow.append(th);
  });

  thead.append(headerRow);
  table.append(thead);

  const tbody = document.createElement("tbody");
  for (const row of sortedRows.slice(0, options.limit ?? sortedRows.length)) {
    const tr = document.createElement("tr");
    for (const column of columns) {
      const td = document.createElement("td");
      if (column.numeric) {
        td.className = "numeric";
      }
      const value = column.value(row);
      if (value instanceof Node) {
        td.append(value);
      } else {
        td.textContent = value;
      }
      tr.append(td);
    }
    tbody.append(tr);
  }

  table.append(tbody);
  wrap.append(table);
  container.append(wrap);
}

function getSortState(container, columns, tableKey) {
  if (container.dataset.tableKey !== tableKey) {
    container.dataset.tableKey = tableKey;
    delete container.dataset.sortIndex;
    delete container.dataset.sortDirection;
  }

  const hasRequestedSort = container.dataset.sortIndex !== undefined;
  const requestedIndex = Number.parseInt(container.dataset.sortIndex ?? "", 10);
  const defaultIndex = columns.findIndex((column) => column.defaultSort);
  const index = hasRequestedSort && Number.isInteger(requestedIndex) && requestedIndex >= 0 && requestedIndex < columns.length
    ? requestedIndex
    : defaultIndex >= 0
      ? defaultIndex
      : null;
  const direction = container.dataset.sortDirection || (index === null ? "asc" : columns[index]?.defaultDirection) || "asc";
  return { index, direction };
}

function sortRows(rows, columns, sortState) {
  const column = columns[sortState.index];
  if (!column) {
    return rows;
  }

  const direction = sortState.direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => compareSortValues(sortValue(column, a), sortValue(column, b)) * direction);
}

function sortValue(column, row) {
  if (column.sortValue) {
    return column.sortValue(row);
  }

  const value = column.value(row);
  if (value instanceof Node) {
    return value.textContent ?? "";
  }
  return value;
}

function compareSortValues(a, b) {
  const aMissing = a === null || a === undefined || a === "";
  const bMissing = b === null || b === undefined || b === "";
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;

  const aNumber = typeof a === "number" ? a : Number.NaN;
  const bNumber = typeof b === "number" ? b : Number.NaN;
  if (Number.isFinite(aNumber) && Number.isFinite(bNumber)) {
    return aNumber - bNumber;
  }

  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function sourceLink(url) {
  if (!url) {
    return "No link";
  }

  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = "Open";
  return link;
}
