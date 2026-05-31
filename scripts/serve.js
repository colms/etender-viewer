import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = process.env.ETENDER_ROOT_DIR
  ? path.resolve(process.env.ETENDER_ROOT_DIR)
  : path.resolve(__dirname, "..");
const srcDir = process.env.ETENDER_SRC_DIR
  ? path.resolve(process.env.ETENDER_SRC_DIR)
  : path.join(rootDir, "src");
const dataDir = path.join(rootDir, "data");
const nodeModulesDir = process.env.ETENDER_NODE_MODULES_DIR
  ? path.resolve(process.env.ETENDER_NODE_MODULES_DIR)
  : path.resolve(__dirname, "..", "node_modules");
const port = Number(process.env.PORT ?? process.argv.find((arg) => arg.startsWith("--port="))?.split("=")[1] ?? 4173);
const host = process.env.HOST ?? "127.0.0.1";
const TED_SEARCH_URL = "https://api.ted.europa.eu/v3/notices/search";
const resourceCache = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const server = createServer(async (request, response) => {
  try {
    const handledApi = await handleApiRequest(request, response);
    if (handledApi) {
      return;
    }

    const filePath = resolveRequestPath(request.url ?? "/");
    if (!filePath) {
      sendText(response, 404, "Not found");
      return;
    }

    const fileInfo = await stat(filePath);
    if (!fileInfo.isFile()) {
      sendText(response, 404, "Not found");
      return;
    }

    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath)] ?? "application/octet-stream",
      "Content-Length": fileInfo.size,
      "Cache-Control": "no-store"
    });
    createReadStream(filePath).pipe(response);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendText(response, 404, "Not found");
      return;
    }
    console.error(error);
    sendText(response, 500, "Internal server error");
  }
});

if (isMainModule()) {
  server.listen(port, host, () => {
    console.log(`eTender Viewer running at http://${host}:${port}/`);
  });
}

function resolveRequestPath(rawUrl) {
  const url = new URL(rawUrl, `http://${host}:${port}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === "/" || pathname === "/index.html") {
    return path.join(srcDir, "index.html");
  }

  if (pathname.startsWith("/data/")) {
    return safeJoin(rootDir, pathname.slice(1));
  }

  if (pathname === "/vendor/plotly.min.js") {
    return safeJoin(nodeModulesDir, "plotly.js-dist-min/plotly.min.js");
  }

  return safeJoin(srcDir, pathname.slice(1));
}

async function handleApiRequest(request, response) {
  const url = new URL(request.url ?? "/", `http://${host}:${port}`);
  if (url.pathname !== "/api/resolve-resource-id") {
    return false;
  }

  const start = url.searchParams.get("url") || url.searchParams.get("ted") || "";
  if (!start) {
    sendJson(response, 400, { error: "Missing url parameter" });
    return true;
  }

  try {
    const publicationNumber = publicationNumberFromUrlOrValue(start);
    const cacheKey = publicationNumber;
    if (!resourceCache.has(cacheKey)) {
      resourceCache.set(cacheKey, resourceIdsFromTed(publicationNumber));
    }
    const resourceIds = await resourceCache.get(cacheKey);
    sendJson(response, 200, {
      publication_number: publicationNumber,
      resource_ids: resourceIds,
      links: resourceIds.map((resourceId) => etendersDocumentUrl(resourceId))
    });
  } catch (error) {
    const directResourceIds = extractResourceIds(start);
    if (directResourceIds.length > 0) {
      sendJson(response, 200, {
        publication_number: "",
        resource_ids: directResourceIds,
        links: directResourceIds.map((resourceId) => etendersDocumentUrl(resourceId))
      });
      return true;
    }
    sendJson(response, 502, { error: error.message });
  }

  return true;
}

export function publicationNumberFromUrlOrValue(value) {
  const match = String(value).match(/(\d{5,8}-20\d{2})/);
  if (!match) {
    throw new Error(`No TED publication number found in: ${value}`);
  }
  return match[1];
}

async function resourceIdsFromTed(startPublicationNumber) {
  const xml = await tedXml(startPublicationNumber);
  const direct = extractResourceIds(xml);
  if (direct.length > 0) {
    return direct;
  }

  const contractFolderId = extractContractFolderId(xml);
  if (!contractFolderId) {
    return [];
  }

  const relatedPubs = await tedSearchPublicationNumbers(`procedure-identifier = "${contractFolderId}"`);
  const found = new Set();
  for (const publicationNumber of relatedPubs) {
    const relatedXml = await tedXml(publicationNumber);
    extractResourceIds(relatedXml).forEach((resourceId) => found.add(resourceId));
  }
  return [...found].sort();
}

async function tedXml(publicationNumber) {
  const response = await fetch(`https://ted.europa.eu/en/notice/${publicationNumber}/xml`);
  if (!response.ok) {
    throw new Error(`TED XML request failed for ${publicationNumber}: HTTP ${response.status}`);
  }
  return response.text();
}

export function extractResourceIds(text) {
  return [...new Set([...decodeURIComponent(text).matchAll(/resourceId=(\d+)/g)].map((match) => match[1]))].sort();
}

export function extractContractFolderId(xmlText) {
  const match = xmlText.match(/<(?:[^:>]+:)?ContractFolderID(?:\s[^>]*)?>([^<]+)<\/(?:[^:>]+:)?ContractFolderID>/);
  return match?.[1]?.trim() || "";
}

async function tedSearchPublicationNumbers(query) {
  const response = await fetch(TED_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      fields: ["publication-number", "notice-title", "notice-type", "publication-date", "procedure-identifier"],
      limit: "50",
      scope: "ALL",
      checkQuerySyntax: false,
      paginationMode: "ITERATION"
    })
  });
  if (!response.ok) {
    throw new Error(`TED search request failed: HTTP ${response.status}`);
  }

  const data = await response.json();
  return (data.notices || data.results || [])
    .map((notice) => notice["publication-number"])
    .filter(Boolean);
}

export function etendersDocumentUrl(resourceId) {
  return `https://www.etenders.gov.ie/epps/dps/prepareViewCfTDPSWS.do?resourceId=${encodeURIComponent(resourceId)}`;
}

function isMainModule() {
  return process.argv[1] && import.meta.url === pathToFileUrl(process.argv[1]);
}

function pathToFileUrl(filePath) {
  return new URL(`file://${path.resolve(filePath).replace(/\\/g, "/")}`).href;
}

function safeJoin(baseDir, relativePath) {
  const resolved = path.resolve(baseDir, relativePath);
  if (!resolved.startsWith(path.resolve(baseDir))) {
    return "";
  }
  return resolved;
}

function sendText(response, statusCode, text) {
  response.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
  response.end(text);
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(value));
}
