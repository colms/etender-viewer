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
const port = Number(process.env.PORT ?? process.argv.find((arg) => arg.startsWith("--port="))?.split("=")[1] ?? 4173);
const host = process.env.HOST ?? "127.0.0.1";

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

server.listen(port, host, () => {
  console.log(`eTender Viewer running at http://${host}:${port}/`);
});

function resolveRequestPath(rawUrl) {
  const url = new URL(rawUrl, `http://${host}:${port}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === "/" || pathname === "/index.html") {
    return path.join(srcDir, "index.html");
  }

  if (pathname.startsWith("/data/")) {
    return safeJoin(rootDir, pathname.slice(1));
  }

  return safeJoin(srcDir, pathname.slice(1));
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
