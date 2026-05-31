import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsvFile, toCsv } from "./adapters/generic-csv.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = process.env.ETENDER_ROOT_DIR
  ? path.resolve(process.env.ETENDER_ROOT_DIR)
  : path.resolve(__dirname, "..");
const sourcesPath = path.join(rootDir, "config", "sources.json");
const rawDir = path.join(rootDir, "data", "raw");
const cacheDir = path.join(rootDir, "data", "cache");
const manifestPath = path.join(cacheDir, "download-manifest.json");

const args = new Set(process.argv.slice(2).filter((arg) => arg !== "--"));
const force = args.has("--force");

async function main() {
  await mkdir(rawDir, { recursive: true });
  await mkdir(cacheDir, { recursive: true });

  const sources = await readJson(sourcesPath, []);
  const manifest = await readJson(manifestPath, { sources: {} });
  manifest.sources ??= {};

  const enabledSources = sources.filter((source) => source.enabled !== false);
  if (enabledSources.length === 0) {
    console.log("No enabled sources configured.");
    return;
  }

  let failed = 0;

  for (const source of enabledSources) {
    try {
      await downloadSource(source, manifest);
    } catch (error) {
      const recovered = await canUseLocalCopy(source, manifest);
      if (recovered) {
        console.warn(`[offline] ${source.id}: ${error.message}; using existing local file`);
      } else {
        failed += 1;
        console.error(`[failed] ${source.id}: ${error.message}`);
      }
    }
  }

  manifest.updated_at = new Date().toISOString();
  await writeJson(manifestPath, manifest);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

async function canUseLocalCopy(source, manifest) {
  const previous = manifest.sources?.[source.id];
  const localFilename = previous?.local_filename ?? source.filename ?? `${source.id}.${getExtension(source)}`;
  const localPath = path.join(rawDir, localFilename);

  if (!(await exists(localPath))) {
    return false;
  }

  const fileInfo = await stat(localPath);
  if (fileInfo.size === 0) {
    return false;
  }

  const mergeResult = await ensureCanonicalSource(source, localPath, previous);
  manifest.sources[source.id] = {
    ...previous,
    source_url: source.url,
    local_filename: localFilename,
    ...mergeResult,
    checked_at: new Date().toISOString(),
    file_size: fileInfo.size,
    status: "using-local-after-download-failure"
  };

  return true;
}

async function downloadSource(source, manifest) {
  validateSource(source);

  const previous = manifest.sources[source.id];
  const extension = getExtension(source);
  const localFilename = source.filename ?? `${source.id}.${extension}`;
  const localPath = path.join(rawDir, localFilename);
  const localExists = await exists(localPath);
  const downloadUrl = downloadUrlForSource(source, previous);
  const headers = {};

  if (!force && localExists && previous?.etag) {
    headers["if-none-match"] = previous.etag;
  }

  if (!force && localExists && previous?.last_modified) {
    headers["if-modified-since"] = previous.last_modified;
  }

  const response = await fetch(downloadUrl, { headers });

  if (response.status === 304 && previous && localExists) {
    const fileInfo = await stat(localPath);
    const mergeResult = await ensureCanonicalSource(source, localPath, previous);
    manifest.sources[source.id] = {
      ...previous,
      source_url: downloadUrl,
      local_filename: localFilename,
      ...mergeResult,
      checked_at: new Date().toISOString(),
      file_size: fileInfo.size,
      status: undefined
    };
    console.log(`[skipped] ${source.id}: remote reports unchanged`);
    return;
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }

  const body = Buffer.from(await response.arrayBuffer());
  const sha256 = hashBuffer(body);
  const oldHash = previous?.sha256;
  const downloadedAt = new Date().toISOString();
  const etag = response.headers.get("etag") ?? undefined;
  const lastModified = response.headers.get("last-modified") ?? undefined;

  if (!force && localExists && oldHash === sha256) {
    const mergeResult = await ensureCanonicalSource(source, localPath, previous);
    manifest.sources[source.id] = {
      ...previous,
      source_url: downloadUrl,
      local_filename: localFilename,
      ...mergeResult,
      downloaded_at: previous.downloaded_at,
      checked_at: downloadedAt,
      etag,
      last_modified: lastModified,
      sha256,
      file_size: body.length,
      status: undefined
    };
    console.log(`[unchanged] ${source.id}: fetched content hash matches local file`);
    return;
  }

  await writeFile(localPath, body);
  const mergeResult = await mergeSourceRows(source, localPath, previous);

  manifest.sources[source.id] = {
    source_url: downloadUrl,
    local_filename: localFilename,
    ...mergeResult,
    downloaded_at: downloadedAt,
    etag,
    last_modified: lastModified,
    sha256,
    file_size: body.length
  };

  const action = oldHash && oldHash !== sha256 ? "changed" : "downloaded";
  const forceLabel = force ? " forced" : "";
  console.log(`[${action}] ${source.id}:${forceLabel} ${localFilename} (${body.length} bytes)`);
}

async function ensureCanonicalSource(source, localPath, previous) {
  const canonicalFilename = canonicalSourceFilename(source);
  const canonicalPath = path.join(rawDir, canonicalFilename);
  if (await exists(canonicalPath)) {
    return {
      canonical_filename: canonicalFilename,
      sync_state: previous?.sync_state
    };
  }
  return mergeSourceRows(source, localPath, previous);
}

async function mergeSourceRows(source, deltaPath, previous) {
  if (source.type !== "csv") {
    return {};
  }

  const canonicalFilename = canonicalSourceFilename(source);
  const canonicalPath = path.join(rawDir, canonicalFilename);
  const previousRows = await readCsvIfExists(canonicalPath);
  const incomingRows = await parseCsvFile(deltaPath);
  const rowsByKey = new Map();
  const rowHashes = new Map();
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;

  for (const row of previousRows) {
    const key = rowKey(source, row);
    rowsByKey.set(key, row);
    rowHashes.set(key, hashRow(row));
  }

  for (const row of incomingRows) {
    const key = rowKey(source, row);
    const nextHash = hashRow(row);
    const oldHash = rowHashes.get(key);
    if (!rowsByKey.has(key)) {
      inserted += 1;
    } else if (oldHash !== nextHash) {
      updated += 1;
    } else {
      unchanged += 1;
    }
    rowsByKey.set(key, row);
    rowHashes.set(key, nextHash);
  }

  const mergedRows = [...rowsByKey.values()];
  const columns = mergedColumns(previousRows, incomingRows);
  await writeFile(canonicalPath, toCsv(mergedRows, columns.map((header) => ({
    header,
    value: (row) => row[header] ?? ""
  }))));

  const syncState = {
    mode: source.delta?.enabled ? "delta-upsert" : "snapshot-upsert",
    merge_key: source.merge_key ?? "Tender ID",
    checked_at: new Date().toISOString(),
    rows_seen: incomingRows.length,
    canonical_rows: mergedRows.length,
    inserted,
    updated,
    unchanged,
    max_publication_date: maxDate(mergedRows, "Notice Published Date/Contract Created Date"),
    max_award_date: maxDate(mergedRows, "Award Published")
  };

  console.log(`[merged] ${source.id}: ${inserted} inserted, ${updated} updated, ${unchanged} unchanged, ${mergedRows.length} canonical rows`);

  return {
    canonical_filename: canonicalFilename,
    sync_state: syncState
  };
}

async function readCsvIfExists(filePath) {
  if (!(await exists(filePath))) {
    return [];
  }
  return parseCsvFile(filePath);
}

function canonicalSourceFilename(source) {
  return source.canonical_filename ?? `${source.id}.canonical.csv`;
}

function rowKey(source, row) {
  const configuredKeys = Array.isArray(source.merge_key)
    ? source.merge_key
    : [source.merge_key ?? "Tender ID"];
  const values = configuredKeys.map((key) => cleanCell(row[key]));
  if (values.some(Boolean)) {
    return values.join("|");
  }
  return hashRow(row);
}

function hashRow(row) {
  return hashBuffer(Buffer.from(JSON.stringify(stableRow(row))));
}

function stableRow(row) {
  return Object.fromEntries(Object.keys(row).sort().map((key) => [key, row[key]]));
}

function mergedColumns(...rowSets) {
  const seen = new Set();
  const columns = [];
  for (const rows of rowSets) {
    for (const row of rows) {
      for (const key of Object.keys(row)) {
        if (!seen.has(key)) {
          seen.add(key);
          columns.push(key);
        }
      }
    }
  }
  return columns;
}

function maxDate(rows, field) {
  return rows
    .map((row) => cleanCell(row[field]))
    .filter((value) => /^\d{2}\/\d{2}\/\d{4}$/.test(value))
    .map((value) => {
      const [day, month, year] = value.split("/");
      return `${year}-${month}-${day}`;
    })
    .sort()
    .at(-1) ?? "";
}

function cleanCell(value) {
  return String(value ?? "").trim();
}

function validateSource(source) {
  if (!source.id || !/^[a-z0-9][a-z0-9._-]*$/i.test(source.id)) {
    throw new Error("source id is required and must be filename-safe");
  }

  if (!source.url) {
    throw new Error("source url is required");
  }

  try {
    new URL(source.url);
  } catch {
    throw new Error(`invalid source url: ${source.url}`);
  }
}

function downloadUrlForSource(source, previous) {
  const template = source.delta?.enabled && previous?.sync_state && source.delta?.url_template
    ? source.delta.url_template
    : source.url;
  const syncState = previous?.sync_state ?? {};
  return template
    .replaceAll("{since}", encodeURIComponent(syncState.checked_at ?? ""))
    .replaceAll("{max_publication_date}", encodeURIComponent(syncState.max_publication_date ?? ""))
    .replaceAll("{max_award_date}", encodeURIComponent(syncState.max_award_date ?? ""));
}

function getExtension(source) {
  if (source.extension) {
    return sanitizeExtension(source.extension);
  }

  if (source.type) {
    return sanitizeExtension(source.type);
  }

  const pathname = new URL(source.url).pathname;
  const ext = path.extname(pathname).replace(/^\./, "");
  return sanitizeExtension(ext || "dat");
}

function sanitizeExtension(extension) {
  const clean = String(extension).toLowerCase().replace(/^\./, "");
  return /^[a-z0-9]+$/.test(clean) ? clean : "dat";
}

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      return fallback;
    }
    throw error;
  }
}

async function writeJson(filePath, value) {
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(value, null, 2)}\n`);
  await rename(tmpPath, filePath);
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

function hashBuffer(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

await main();
