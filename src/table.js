import { clearElement } from "./utils.js";

export function renderTable(container, columns, rows, options = {}) {
  const focusState = readFocusState(container);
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
  const filterableColumns = filterableColumnDefinitions(columns, rows);
  const filters = getFilters(container, filterableColumns);
  const filteredRows = options.filters === false ? rows : applyTableFilters(rows, filterableColumns, filters);
  const sortedRows = sortState.index === null ? filteredRows : sortRows(filteredRows, columns, sortState);

  if (filterableColumns.length > 0 && options.filters !== false) {
    container.append(renderTableFilters(container, columns, rows, options, filterableColumns, filters, filteredRows.length, rows.length));
  }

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
  restoreFocus(container, focusState);
}

function getSortState(container, columns, tableKey) {
  if (container.dataset.tableKey !== tableKey) {
    container.dataset.tableKey = tableKey;
    delete container.dataset.sortIndex;
    delete container.dataset.sortDirection;
    delete container.dataset.tableFilters;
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

function filterableColumnDefinitions(columns, rows) {
  return columns
    .map((column, index) => {
      const samples = rows
        .map((row) => sortValue(column, row))
        .filter((value) => value !== null && value !== undefined && value !== "")
        .slice(0, 25);
      if (samples.length === 0) {
        return null;
      }
      return {
        index,
        label: column.header,
        originalColumn: column,
        type: filterType(column, samples)
      };
    })
    .filter(Boolean);
}

function filterType(column, samples) {
  if (column.filterType) {
    return column.filterType;
  }
  if (column.numeric || samples.some((value) => typeof value === "number")) {
    return "number";
  }
  if (samples.every((value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value))) {
    return "date";
  }
  return "text";
}

function renderTableFilters(container, columns, rows, options, filterableColumns, filters, filteredCount, totalCount) {
  const panel = document.createElement("div");
  panel.className = "table-filter-bar";

  const activeFilters = filters.length ? filters : [defaultFilter(filterableColumns)];
  activeFilters.forEach((filter, filterIndex) => {
    const row = document.createElement("div");
    row.className = "table-filter-row";

    const columnSelect = document.createElement("select");
    columnSelect.setAttribute("aria-label", "Filter column");
    for (const column of filterableColumns) {
      const option = document.createElement("option");
      option.value = String(column.index);
      option.textContent = column.label;
      columnSelect.append(option);
    }
    columnSelect.value = String(filter.columnIndex);
    columnSelect.addEventListener("change", () => {
      const nextColumn = filterableColumns.find((column) => column.index === Number(columnSelect.value)) ?? filterableColumns[0];
      const nextFilters = filters.length ? [...filters] : [defaultFilter(filterableColumns)];
      nextFilters[filterIndex] = {
        columnIndex: nextColumn.index,
        operator: defaultOperator(nextColumn.type),
        value: ""
      };
      setFilters(container, nextFilters);
      renderTable(container, columns, rows, options);
    });

    const selectedColumn = filterableColumns.find((column) => column.index === filter.columnIndex) ?? filterableColumns[0];
    const operatorSelect = document.createElement("select");
    operatorSelect.setAttribute("aria-label", "Filter operator");
    for (const operator of filterOperators(selectedColumn.type)) {
      const option = document.createElement("option");
      option.value = operator.value;
      option.textContent = operator.label;
      operatorSelect.append(option);
    }
    operatorSelect.value = filter.operator;
    operatorSelect.addEventListener("change", () => {
      const nextFilters = filters.length ? [...filters] : [defaultFilter(filterableColumns)];
      nextFilters[filterIndex] = { ...nextFilters[filterIndex], operator: operatorSelect.value };
      setFilters(container, nextFilters);
      renderTable(container, columns, rows, options);
    });

    const input = document.createElement("input");
    input.type = selectedColumn.type === "date" ? "date" : selectedColumn.type === "number" ? "number" : "search";
    input.step = selectedColumn.type === "number" ? "any" : "";
    input.placeholder = selectedColumn.type === "number" ? "Value" : selectedColumn.type === "date" ? "" : "Text";
    input.value = filter.value ?? "";
    input.setAttribute("aria-label", "Filter value");
    input.dataset.filterIndex = String(filterIndex);
    input.dataset.filterField = "value";
    input.addEventListener("input", () => {
      const nextFilters = filters.length ? [...filters] : [defaultFilter(filterableColumns)];
      nextFilters[filterIndex] = { ...nextFilters[filterIndex], value: input.value };
      setFilters(container, nextFilters);
      storeFocusState(container, filterIndex, input);
      renderTable(container, columns, rows, options);
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "table-filter-remove";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      const nextFilters = filters.filter((_, index) => index !== filterIndex);
      setFilters(container, nextFilters);
      renderTable(container, columns, rows, options);
    });

    row.append(columnSelect, operatorSelect, input, remove);
    panel.append(row);
  });

  const actions = document.createElement("div");
  actions.className = "table-filter-actions";

  const add = document.createElement("button");
  add.type = "button";
  add.textContent = "Add filter";
  add.addEventListener("click", () => {
    setFilters(container, [...filters, defaultFilter(filterableColumns)]);
    renderTable(container, columns, rows, options);
  });
  actions.append(add);

  if (filters.length > 0) {
    const clear = document.createElement("button");
    clear.type = "button";
    clear.textContent = "Clear filters";
    clear.addEventListener("click", () => {
      setFilters(container, []);
      renderTable(container, columns, rows, options);
    });
    actions.append(clear);
  }

  const summary = document.createElement("div");
  summary.className = "table-filter-summary";
  summary.textContent = filteredCount === totalCount ? `${formatCount(totalCount)} rows` : `${formatCount(filteredCount)} of ${formatCount(totalCount)} rows`;
  actions.append(summary);
  panel.append(actions);

  return panel;
}

function defaultFilter(filterableColumns) {
  const column = filterableColumns[0];
  return {
    columnIndex: column.index,
    operator: defaultOperator(column.type),
    value: ""
  };
}

function readFocusState(container) {
  if (!container.dataset.tableFilterFocus) {
    return null;
  }
  try {
    return JSON.parse(container.dataset.tableFilterFocus);
  } catch {
    return null;
  }
}

function storeFocusState(container, filterIndex, input) {
  container.dataset.tableFilterFocus = JSON.stringify({
    filterIndex,
    field: "value",
    start: input.selectionStart ?? input.value.length,
    end: input.selectionEnd ?? input.value.length
  });
}

function restoreFocus(container, focusState) {
  if (!focusState) {
    return;
  }

  requestAnimationFrame(() => {
    const selector = `[data-filter-index="${focusState.filterIndex}"][data-filter-field="${focusState.field}"]`;
    const input = container.querySelector(selector);
    if (!(input instanceof HTMLInputElement)) {
      return;
    }

    input.focus({ preventScroll: true });
    const start = Number.isFinite(focusState.start) ? focusState.start : input.value.length;
    const end = Number.isFinite(focusState.end) ? focusState.end : start;
    try {
      input.setSelectionRange(start, end);
    } catch {
      // Some input types, such as date, do not support text selection ranges.
    }
  });
}

function getFilters(container, filterableColumns) {
  try {
    const filters = JSON.parse(container.dataset.tableFilters || "[]");
    return Array.isArray(filters)
      ? filters
        .map((filter) => normalizeFilter(filter, filterableColumns))
        .filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function normalizeFilter(filter, filterableColumns) {
  const columnIndex = Number(filter.columnIndex);
  const column = filterableColumns.find((candidate) => candidate.index === columnIndex);
  if (!column) {
    return null;
  }
  const operators = filterOperators(column.type).map((operator) => operator.value);
  return {
    columnIndex,
    operator: operators.includes(filter.operator) ? filter.operator : defaultOperator(column.type),
    value: String(filter.value ?? "")
  };
}

function setFilters(container, filters) {
  if (filters.length === 0) {
    delete container.dataset.tableFilters;
    return;
  }
  container.dataset.tableFilters = JSON.stringify(filters);
}

function applyTableFilters(rows, filterableColumns, filters) {
  if (filters.length === 0) {
    return rows;
  }
  return rows.filter((row) => filters.every((filter) => rowMatchesFilter(row, filterableColumns, filter)));
}

function rowMatchesFilter(row, filterableColumns, filter) {
  const column = filterableColumns.find((candidate) => candidate.index === filter.columnIndex);
  if (!column || filter.value === "") {
    return true;
  }
  const value = sortValue(column.originalColumn ?? {}, row);
  return compareFilterValue(value, filter.value, filter.operator, column.type);
}

export function compareFilterValue(rawValue, rawFilter, operator, type) {
  if (rawValue === null || rawValue === undefined || rawValue === "") {
    return false;
  }

  if (type === "number") {
    const value = Number(rawValue);
    const filter = Number(rawFilter);
    if (!Number.isFinite(value) || !Number.isFinite(filter)) {
      return false;
    }
    if (operator === ">") return value > filter;
    if (operator === ">=") return value >= filter;
    if (operator === "<") return value < filter;
    if (operator === "<=") return value <= filter;
    if (operator === "!=") return value !== filter;
    return value === filter;
  }

  if (type === "date") {
    const value = String(rawValue).slice(0, 10);
    const filter = String(rawFilter).slice(0, 10);
    if (operator === "after") return value > filter;
    if (operator === "on-or-after") return value >= filter;
    if (operator === "before") return value < filter;
    if (operator === "on-or-before") return value <= filter;
    if (operator === "not-on") return value !== filter;
    return value === filter;
  }

  const value = String(rawValue).toLowerCase();
  const filter = String(rawFilter).toLowerCase();
  if (operator === "not-contains") return !value.includes(filter);
  if (operator === "equals") return value === filter;
  if (operator === "not-equals") return value !== filter;
  if (operator === "starts-with") return value.startsWith(filter);
  return value.includes(filter);
}

export function filterOperators(type) {
  if (type === "number") {
    return [
      { value: ">=", label: ">=" },
      { value: "<=", label: "<=" },
      { value: ">", label: ">" },
      { value: "<", label: "<" },
      { value: "=", label: "=" },
      { value: "!=", label: "!=" }
    ];
  }
  if (type === "date") {
    return [
      { value: "on-or-after", label: "on/after" },
      { value: "on-or-before", label: "on/before" },
      { value: "after", label: "after" },
      { value: "before", label: "before" },
      { value: "on", label: "on" },
      { value: "not-on", label: "not on" }
    ];
  }
  return [
    { value: "contains", label: "contains" },
    { value: "not-contains", label: "not contains" },
    { value: "equals", label: "equals" },
    { value: "not-equals", label: "not equals" },
    { value: "starts-with", label: "starts with" }
  ];
}

function defaultOperator(type) {
  if (type === "number") return ">=";
  if (type === "date") return "on-or-after";
  return "contains";
}

function formatCount(value) {
  return new Intl.NumberFormat("en-IE").format(value);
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
