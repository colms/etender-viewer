import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

  manifest.sources[source.id] = {
    ...previous,
    source_url: source.url,
    local_filename: localFilename,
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
  const headers = {};

  if (!force && localExists && previous?.etag) {
    headers["if-none-match"] = previous.etag;
  }

  if (!force && localExists && previous?.last_modified) {
    headers["if-modified-since"] = previous.last_modified;
  }

  const response = await fetch(source.url, { headers });

  if (response.status === 304 && previous && localExists) {
    const fileInfo = await stat(localPath);
    manifest.sources[source.id] = {
      ...previous,
      source_url: source.url,
      local_filename: localFilename,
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
    manifest.sources[source.id] = {
      ...previous,
      source_url: source.url,
      local_filename: localFilename,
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

  manifest.sources[source.id] = {
    source_url: source.url,
    local_filename: localFilename,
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
