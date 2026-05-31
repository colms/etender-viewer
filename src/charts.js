import { clearElement } from "./utils.js";

const plotConfig = {
  displayModeBar: false,
  responsive: true
};

const baseLayout = {
  autosize: true,
  margin: { l: 8, r: 8, t: 8, b: 32 },
  paper_bgcolor: "rgba(0,0,0,0)",
  plot_bgcolor: "rgba(0,0,0,0)",
  font: { family: "Inter, Segoe UI, Roboto, Arial, sans-serif", size: 12, color: "#1b1f24" }
};

export function renderBarList(container, rows, options = {}) {
  clearElement(container);
  const data = (rows ?? [])
    .filter((row) => Number(row.value) > 0)
    .slice(0, options.limit ?? 10);

  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  const labels = data.map((row) => row.label).reverse();
  const values = data.map((row) => Number(row.value)).reverse();
  const customdata = data.map((row) => row).reverse();
  const height = options.height ?? Math.max(320, labels.length * 30 + 44);
  plot(container, [{
    type: "bar",
    orientation: "h",
    x: values,
    y: labels,
    customdata,
    marker: { color: "#0f7d8a" },
    hovertemplate: "%{y}<br>%{x}<extra></extra>"
  }], {
    ...baseLayout,
    height,
    margin: { l: options.leftMargin ?? 160, r: 24, t: 8, b: 38 },
    xaxis: { fixedrange: true, rangemode: "tozero" },
    yaxis: { fixedrange: true, automargin: true }
  }, options.onClickLabel ? (event) => options.onClickLabel(event.points[0].customdata) : null);
  linkPlotText(container, data, (row) => row.label, options.onClickLabel);
}

export function renderHistogram(container, bins, options = {}) {
  clearElement(container);
  const data = (bins ?? []).filter((bin) => Number(bin.count) > 0);

  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  plot(container, [{
    type: "bar",
    x: data.map((bin) => bin.label),
    y: data.map((bin) => bin.count),
    marker: { color: "#c75f43" },
    text: data.map((bin) => options.formatCount ? options.formatCount(bin.count, bin) : formatInteger(bin.count)),
    hovertemplate: "%{x}<br>%{y} rows<extra></extra>"
  }], {
    ...baseLayout,
    height: options.height ?? 340,
    margin: { l: 44, r: 12, t: 8, b: 72 },
    xaxis: { fixedrange: true, tickangle: -30 },
    yaxis: { fixedrange: true, rangemode: "tozero" }
  });
}

export function renderHeatmap(container, heatmap, options = {}) {
  clearElement(container);
  if (!heatmap?.buyers?.length || !heatmap?.years?.length) {
    container.append(emptyState());
    return;
  }

  const z = heatmap.buyers.map((buyer) => (
    heatmap.years.map((year) => heatmap.cells.find((cell) => cell.buyer === buyer && cell.year === year)?.tender_count ?? 0)
  ));

  plot(container, [{
    type: "heatmap",
    x: heatmap.years,
    y: heatmap.buyers,
    z,
    colorscale: [[0, "#edf0eb"], [0.35, "#83b8ad"], [1, "#0f7d8a"]],
    hovertemplate: "%{y}<br>%{x}: %{z} tenders<extra></extra>",
    colorbar: { thickness: 10, title: "Tenders" }
  }], {
    ...baseLayout,
    height: options.height ?? Math.max(360, heatmap.buyers.length * 32 + 84),
    margin: { l: 180, r: 32, t: 8, b: 48 },
    xaxis: { fixedrange: true },
    yaxis: { fixedrange: true, automargin: true }
  }, options.onClickCell ? (event) => {
    const point = event.points[0];
    options.onClickCell({ buyer: point.y, year: point.x, tender_count: point.z });
  } : null);
  linkPlotText(
    container,
    heatmap.buyers.map((buyer) => ({ buyer })),
    (row) => row.buyer,
    options.onClickCell ? (row) => options.onClickCell({ buyer: row.buyer }) : null
  );
}

export function renderScatter(container, rows, options = {}) {
  clearElement(container);
  const data = (rows ?? []).filter((row) => Number.isFinite(row.x) && Number.isFinite(row.y));
  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  plot(container, [{
    type: "scatter",
    mode: "markers",
    x: data.map((row) => row.x),
    y: data.map((row) => row.y),
    text: data.map((row) => row.label),
    customdata: data,
    marker: {
      color: data.map((row) => row.size ?? 1),
      colorscale: "Teal",
      size: data.map((row) => clamp(8 + Math.log10((row.size ?? 1) + 1) * 8, 8, 34)),
      opacity: 0.82,
      line: { color: "#ffffff", width: 1 }
    },
    hovertemplate: "%{text}<br>Low competition: %{x:.1f}%<br>SME-sized: %{y:.1f}%<extra></extra>"
  }], {
    ...baseLayout,
    height: options.height ?? 380,
    margin: { l: 54, r: 16, t: 8, b: 52 },
    xaxis: { title: options.xLabel ?? "", fixedrange: true, rangemode: "tozero", ticksuffix: "%" },
    yaxis: { title: options.yLabel ?? "", fixedrange: true, rangemode: "tozero", ticksuffix: "%" },
    shapes: [
      { type: "line", x0: 50, x1: 50, y0: 0, y1: 100, line: { color: "#dfe4dc", width: 1 } },
      { type: "line", x0: 0, x1: 100, y0: 50, y1: 50, line: { color: "#dfe4dc", width: 1 } }
    ]
  }, options.onClickPoint ? (event) => options.onClickPoint(event.points[0].customdata) : null);
}

export function renderFunnel(container, rows, options = {}) {
  clearElement(container);
  const data = (rows ?? []).filter((row) => Number(row.value) >= 0);
  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  plot(container, [{
    type: "funnel",
    y: data.map((row) => row.label),
    x: data.map((row) => row.value),
    marker: { color: ["#22735f", "#0f7d8a", "#a47724", "#c75f43", "#5f6865"] },
    textinfo: "value+percent initial",
    hovertemplate: "%{y}<br>%{x}<extra></extra>"
  }], {
    ...baseLayout,
    height: options.height ?? 360,
    margin: { l: 150, r: 12, t: 8, b: 24 }
  });
}

export function renderTreemap(container, rows, options = {}) {
  clearElement(container);
  const data = (rows ?? []).filter((row) => Number(row.value) > 0);
  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  plot(container, [{
    type: "treemap",
    ids: data.map((row) => row.id ?? row.label),
    labels: data.map((row) => row.label),
    parents: data.map((row) => row.parent ?? ""),
    values: data.map((row) => row.value),
    customdata: data,
    branchvalues: "total",
    domain: { x: [0, 1], y: [0, 1] },
    tiling: { packing: "squarify", pad: 1 },
    pathbar: { visible: false },
    marker: { colorscale: "Teal", line: { color: "#ffffff", width: 1 } },
    textinfo: "label+value",
    hovertemplate: "%{label}<br>%{value}<extra></extra>"
  }], {
    ...baseLayout,
    height: options.height ?? 400,
    margin: { l: 0, r: 0, t: 0, b: 0 },
    uniformtext: { minsize: 10, mode: "hide" }
  }, options.onClickNode ? (event) => options.onClickNode(event.points[0].customdata) : null);
  linkPlotText(container, data, (row) => row.label, options.onClickNode);
}

export function renderSankey(container, graph, options = {}) {
  clearElement(container);
  if (!graph?.labels?.length || !graph?.links?.length) {
    container.append(emptyState());
    return;
  }

  plot(container, [{
    type: "sankey",
    arrangement: "snap",
    node: {
      label: graph.labels,
      customdata: graph.nodes ?? graph.labels.map((label) => ({ label })),
      pad: 12,
      thickness: 14,
      color: graph.labels.map((_, index) => index === 0 ? "#22735f" : index < 8 ? "#0f7d8a" : "#c75f43")
    },
    link: {
      source: graph.links.map((link) => link.source),
      target: graph.links.map((link) => link.target),
      value: graph.links.map((link) => link.value),
      color: "rgba(15, 125, 138, 0.22)"
    },
    hovertemplate: "%{value}<extra></extra>"
  }], {
    ...baseLayout,
    height: graph.height ?? 440,
    margin: { l: 8, r: 8, t: 8, b: 8 }
  }, options.onClickNode ? (event) => {
    const point = event.points?.[0];
    const node = point?.pointNumber !== undefined
      ? graph.nodes?.[point.pointNumber]
      : graph.nodes?.find((candidate) => candidate.label === point?.label);
    if (node) {
      options.onClickNode(node);
    }
  } : null);
  linkPlotText(container, graph.nodes ?? [], (row) => row.label, options.onClickNode);
}

export function renderBoxPlot(container, series, options = {}) {
  clearElement(container);
  const data = (series ?? []).filter((row) => row.values?.some(Number.isFinite));
  if (data.length === 0) {
    container.append(emptyState());
    return;
  }

  plot(container, data.map((row) => ({
    type: "box",
    name: row.label,
    y: row.values,
    customdata: row.values.map(() => row),
    boxpoints: false,
    marker: { color: "#0f7d8a" },
    hovertemplate: `${row.label}<br>%{y}<extra></extra>`
  })), {
    ...baseLayout,
    height: options.height ?? 400,
    margin: { l: 56, r: 8, t: 8, b: 96 },
    yaxis: { title: options.yLabel ?? "", fixedrange: true, rangemode: "tozero" },
    xaxis: { fixedrange: true, tickangle: -30 },
    showlegend: false
  }, options.onClickSeries ? (event) => {
    const point = event.points?.[0];
    options.onClickSeries(point?.customdata ?? data.find((row) => row.label === point?.data?.name));
  } : null);
  linkPlotText(container, data, (row) => row.label, options.onClickSeries);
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

export function emptyState() {
  const node = document.createElement("div");
  node.className = "empty-state";
  node.textContent = "No matching data.";
  return node;
}

function plot(container, traces, layout, onClick = null) {
  if (!window.Plotly) {
    container.append(emptyState());
    return;
  }
  container.classList.add("plotly-chart");
  container.style.cursor = onClick ? "pointer" : "";
  window.Plotly.react(container, traces, layout, plotConfig);
  if (container._plotlyResizeObserver) {
    container._plotlyResizeObserver.disconnect();
  }
  if (window.ResizeObserver) {
    container._plotlyResizeObserver = new ResizeObserver(() => window.Plotly.Plots.resize(container));
    container._plotlyResizeObserver.observe(container);
  }
  if (typeof container.removeAllListeners === "function") {
    container.removeAllListeners("plotly_click");
  }
  if (onClick) {
    container.on("plotly_click", onClick);
  }
}

function formatInteger(value) {
  return new Intl.NumberFormat("en-IE").format(value);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value)));
}

function linkPlotText(container, rows, labelGetter, onClick) {
  if (!onClick || !rows?.length) {
    return;
  }
  const labels = new Map(rows.map((row) => [String(labelGetter(row)), row]));
  requestAnimationFrame(() => {
    const textNodes = container.querySelectorAll(".yaxislayer-above text, .xaxislayer-above text, .sankey-node text, .slice text");
    for (const node of textNodes) {
      const row = labels.get(node.textContent.trim());
      if (!row) {
        continue;
      }
      node.style.cursor = "pointer";
      node.style.fill = "#0f7d8a";
      node.style.fontWeight = "700";
      node.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick(row);
      });
    }
  });
}
