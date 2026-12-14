// HTTP server for Railway and "Run it yourself". Vercel uses api/photon/webhook.js instead.
import { createServer } from "node:http";
import { handleEvent } from "./assistant.js";
import { verifyEvent } from "./webhook.js";

const WEBHOOK_PATH = "/api/photon/webhook";
const MAX_BODY_BYTES = 1024 * 1024;
const seen = new Set();

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  const path = (req.url || "").split("?")[0];
  if (req.method === "GET" && path === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
    return;
  }
  if (req.method !== "POST" || path !== WEBHOOK_PATH) {
    res.writeHead(404).end();
    return;
  }

  let event;
  try {
    const raw = await readBody(req);
    event = verifyEvent(raw, (name) => req.headers[name]);
  } catch {
    res.writeHead(400).end();
    return;
  }

  // Answer Photon at once, then do the slow work.
  res.writeHead(204).end();

  const id = req.headers["webhook-id"] || event.id;
  if (seen.has(id)) return;
  seen.add(id);
  if (seen.size > 5000) seen.delete(seen.values().next().value);

  handleEvent(event).catch((err) => console.error(`event ${id} failed:`, err));
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
server.listen(port, host, () => console.log(`listening on ${host}:${port}${WEBHOOK_PATH}`));
