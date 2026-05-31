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

export function emptyState() {
  const node = document.createElement("div");
  node.className = "empty-state";
  node.textContent = "No matching data.";
  return node;
}
