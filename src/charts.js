import { clearElement } from "./utils.js";

export function renderBarList(container, rows, options = {}) {
  clearElement(container);
  const limit = options.limit ?? 10;
  const data = rows
    .filter((row) => Number(row.value) > 0)
    .slice(0, limit);

  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  const max = Math.max(...data.map((row) => Number(row.value)));
  const list = document.createElement("div");
  list.className = "bar-list";

  for (const row of data) {
    const item = document.createElement("div");
    item.className = "bar-row";

    const label = options.onClickLabel
      ? document.createElement("button")
      : document.createElement("div");
    label.className = "bar-label";
    label.title = row.label;
    label.textContent = row.label;
    if (options.onClickLabel) {
      label.type = "button";
      label.addEventListener("click", () => options.onClickLabel(row));
    }

    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.width = `${Math.max(2, (Number(row.value) / max) * 100)}%`;
    if (row.color) {
      fill.style.background = row.color;
    }
    track.append(fill);

    const value = document.createElement("div");
    value.className = "bar-value";
    value.textContent = options.formatValue ? options.formatValue(row.value, row) : String(row.value);

    item.append(label, track, value);
    list.append(item);
  }

  container.append(list);
}

export function renderHistogram(container, bins, options = {}) {
  clearElement(container);
  const data = (bins ?? []).filter((bin) => Number(bin.count) > 0);

  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  const total = data.reduce((sum, bin) => sum + Number(bin.count), 0);
  const max = Math.max(...data.map((bin) => Number(bin.count)));
  const list = document.createElement("div");
  list.className = "histogram";

  for (const bin of data) {
    const row = document.createElement("div");
    row.className = "histogram-row";

    const label = document.createElement("div");
    label.className = "histogram-label";
    label.textContent = bin.label;
    label.title = bin.label;

    const track = document.createElement("div");
    track.className = "histogram-track";
    const fill = document.createElement("div");
    fill.className = "histogram-fill";
    fill.style.width = `${Math.max(2, (Number(bin.count) / max) * 100)}%`;
    track.append(fill);

    const value = document.createElement("div");
    value.className = "histogram-value";
    value.textContent = options.formatCount
      ? options.formatCount(bin.count, bin)
      : `${new Intl.NumberFormat("en-IE").format(bin.count)} (${percentOf(bin.count, total)})`;

    row.append(label, track, value);
    list.append(row);
  }

  container.append(list);
}

export function makeHistogram(values, bins) {
  const finiteValues = values.filter(Number.isFinite);
  return bins.map((bin) => {
    const count = finiteValues.filter((value) => value >= bin.min && value <= bin.max).length;
    return {
      label: bin.label,
      count,
      min: bin.min,
      max: bin.max
    };
  });
}

export function renderHeatmap(container, heatmap, options = {}) {
  clearElement(container);
  if (!heatmap?.buyers?.length || !heatmap?.years?.length) {
    container.append(emptyState());
    return;
  }

  const max = Math.max(1, ...heatmap.cells.map((cell) => Number(cell.tender_count)));
  const grid = document.createElement("div");
  grid.className = "heatmap";
  grid.style.setProperty("--heatmap-years", String(heatmap.years.length));

  grid.append(heatmapCorner());
  for (const year of heatmap.years) {
    const header = document.createElement("div");
    header.className = "heatmap-head";
    header.textContent = year;
    grid.append(header);
  }

  for (const buyer of heatmap.buyers) {
    const label = document.createElement("div");
    label.className = "heatmap-label";
    label.textContent = buyer;
    label.title = buyer;
    grid.append(label);
    for (const year of heatmap.years) {
      const cell = heatmap.cells.find((entry) => entry.buyer === buyer && entry.year === year) ?? { tender_count: 0 };
      const node = document.createElement("div");
      node.className = "heatmap-cell";
      node.style.opacity = String(0.18 + (Number(cell.tender_count) / max) * 0.82);
      node.textContent = cell.tender_count ? String(cell.tender_count) : "";
      node.title = `${buyer}, ${year}: ${cell.tender_count ?? 0} tenders`;
      if (options.onClickCell) {
        node.tabIndex = 0;
        node.addEventListener("click", () => options.onClickCell(cell));
      }
      grid.append(node);
    }
  }

  container.append(grid);
}

export function renderScatter(container, rows, options = {}) {
  clearElement(container);
  const data = (rows ?? []).filter((row) => Number.isFinite(row.x) && Number.isFinite(row.y));
  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  const plot = document.createElement("div");
  plot.className = "scatter";
  const xAxis = document.createElement("div");
  xAxis.className = "scatter-axis scatter-axis-x";
  xAxis.textContent = options.xLabel ?? "";
  const yAxis = document.createElement("div");
  yAxis.className = "scatter-axis scatter-axis-y";
  yAxis.textContent = options.yLabel ?? "";
  plot.append(xAxis, yAxis);

  const maxSize = Math.max(1, ...data.map((row) => Number(row.size ?? 1)));
  for (const row of data) {
    const point = options.onClickPoint ? document.createElement("button") : document.createElement("div");
    point.className = "scatter-point";
    point.style.left = `${clamp(row.x, 0, 100)}%`;
    point.style.bottom = `${clamp(row.y, 0, 100)}%`;
    point.style.width = `${8 + (Number(row.size ?? 1) / maxSize) * 18}px`;
    point.style.height = point.style.width;
    point.title = `${row.label}: ${formatPercent(row.x)} low competition, ${formatPercent(row.y)} SME-sized`;
    if (options.onClickPoint) {
      point.type = "button";
      point.addEventListener("click", () => options.onClickPoint(row));
    }
    plot.append(point);
  }

  container.append(plot);
}

export function renderFunnel(container, rows, options = {}) {
  clearElement(container);
  const data = (rows ?? []).filter((row) => Number(row.value) >= 0);
  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  const max = Math.max(1, Number(data[0].value));
  const funnel = document.createElement("div");
  funnel.className = "funnel";
  for (const row of data) {
    const step = document.createElement("div");
    step.className = "funnel-step";
    const bar = document.createElement("div");
    bar.className = "funnel-bar";
    bar.style.width = `${Math.max(6, (Number(row.value) / max) * 100)}%`;
    bar.textContent = row.label;
    const value = document.createElement("div");
    value.className = "funnel-value";
    value.textContent = options.formatValue ? options.formatValue(row.value, row) : new Intl.NumberFormat("en-IE").format(row.value);
    step.append(bar, value);
    funnel.append(step);
  }
  container.append(funnel);
}

export function emptyState() {
  const node = document.createElement("div");
  node.className = "empty-state";
  node.textContent = "No matching data.";
  return node;
}

function heatmapCorner() {
  const node = document.createElement("div");
  node.className = "heatmap-head";
  return node;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value)));
}

function formatPercent(value) {
  return new Intl.NumberFormat("en-IE", { maximumFractionDigits: 1 }).format(value) + "%";
}

function percentOf(value, total) {
  if (!total) {
    return "0.0%";
  }
  return new Intl.NumberFormat("en-IE", { maximumFractionDigits: 1 }).format((value / total) * 100) + "%";
}
