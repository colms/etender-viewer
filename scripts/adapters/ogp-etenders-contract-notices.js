import { parseCsvFile } from "./generic-csv.js";

export async function parseSource({ sourceConfig, rawFilePath }) {
  const rows = await parseCsvFile(rawFilePath);
  return rows.map((row) => ({
    source: sourceConfig.id,
    source_url: sourceConfig.url,
    notice_url: row["TED CAN Link"] || row["TED Notice Link"] || "",
    raw: row
  }));
}
