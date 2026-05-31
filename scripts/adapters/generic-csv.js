import { readFile } from "node:fs/promises";

export async function parseCsvFile(filePath) {
  const text = await readFile(filePath, "utf8");
  return parseCsv(text);
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        value += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(value);
      value = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") {
        index += 1;
      }
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
      continue;
    }

    value += char;
  }

  if (value.length > 0 || row.length > 0) {
    row.push(value);
    rows.push(row);
  }

  const [headers, ...records] = rows.filter((csvRow) => csvRow.some((cell) => cell !== ""));
  if (!headers) {
    return [];
  }

  const cleanHeaders = headers.map((header) => header.replace(/^\uFEFF/, "").trim());

  return records.map((record) => {
    const object = {};
    cleanHeaders.forEach((header, index) => {
      object[header] = normalizeCell(record[index]);
    });
    return object;
  });
}

function normalizeCell(value) {
  if (value === undefined) {
    return "";
  }

  const trimmed = value.trim();
  return trimmed === "NULL" ? "" : trimmed;
}

export function toCsv(rows, columns) {
  const header = columns.map((column) => escapeCsv(column.header)).join(",");
  const body = rows.map((row) => (
    columns.map((column) => escapeCsv(column.value(row))).join(",")
  ));
  return `${[header, ...body].join("\n")}\n`;
}

function escapeCsv(value) {
  if (value === null || value === undefined) {
    return "";
  }

  const text = Array.isArray(value) ? value.join(";") : String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }

  return text;
}
