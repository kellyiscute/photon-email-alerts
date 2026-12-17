// End-to-end tests against a fake Photon API and a fake OpenRouter. No network.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Webhook } from "standardwebhooks";

const SECRET = "whsec_" + Buffer.from("test-secret-for-email-alerts").toString("base64");
const sent = []; // what Photon's fake send endpoint received
const prompts = []; // what the fake model was asked
const quiet = { info() {}, warn() {}, error() {} };
let fake;
let stateDir;

function listen(handler) {
  return new Promise((resolve) => {
    const s = createServer(handler);
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

before(async () => {
  const keys = new Set();
  fake = await listen(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const json = raw ? JSON.parse(raw) : null;
    if (req.url === "/v1/chat/completions") {
      prompts.push(json);
      const email = json.messages[1].content;
      if (email.includes("FAIL")) return res.writeHead(500).end("down");
      const important = email.includes("sign by Friday");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: `Sure.\n{"important": ${important}, "why": "${important ? "deadline this week" : "newsletter"}", "summary": "Dana asks you to sign the contract by Friday."}`,
              },
            },
          ],
        }),
      );
      return;
    }
    if (req.url === "/v1/projects/proj_1/messages" && req.method === "POST") {
      assert.equal(req.headers.authorization, "Bearer sk_test");
      assert.equal(req.headers["photon-version"], "2026-07-01");
      const key = req.headers["idempotency-key"];
      if (keys.has(key)) {
        res.writeHead(422, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: { code: "IDEMPOTENCY_KEY_REUSED" } }));
      }
      keys.add(key);
      sent.push({ key, body: json });
      return res.writeHead(202, { "Content-Type": "application/json" }).end("{}");
    }
    res.writeHead(404).end();
  });
  stateDir = mkdtempSync(join(tmpdir(), "email-alerts-"));
  const base = `http://127.0.0.1:${fake.address().port}`;
  Object.assign(process.env, {
    PHOTON_PROJECT_ID: "proj_1",
    PHOTON_API_KEY: "sk_test",
    PHOTON_API_URL: base,
    PHOTON_WEBHOOK_SECRET: SECRET,
    OPENROUTER_API_KEY: "or_test",
    OPENROUTER_BASE_URL: `${base}/v1`,
    OWNER_PHONES: "+1 (555) 010-0001",
    OWNER_HANDLES: "@kelly_tg",
    ALERT_RULES: "anything from my manager",
    STATE_DIR: stateDir,
  });
});

after(() => {
  fake.close();
  rmSync(stateDir, { recursive: true, force: true });
});

let seq = 0;
function email({ from = "Dana <dana@example.com>", subject = "Contract", text = "Please sign by Friday, Dec 19.", isSpam } = {}) {
  seq += 1;
  return {
    id: `evt_${seq}`,
    type: "message.received",
    data: {
      object: {
        id: `msg_${seq}`,
        platform: "email",
        status: "received",
        space: { id: "spc_mail" },
        receivedBy: { id: "usr_mail_line" },
        sentBy: { kind: "human", handle: from },
        metadata: isSpam ? { isSpam: true } : {},
        content: { type: "text", format: "plain", text, metadata: { email: { subject } } },
      },
    },
  };
}

function chat({ from = "+15550100001", platform = "imessage", kind = "human", space = "spc_chat", text = "hi" } = {}) {
  seq += 1;
  return {
    id: `evt_${seq}`,
    type: "message.received",
    data: {
      object: {
        id: `msg_${seq}`,
        platform,
        status: "received",
        space: { id: space },
        receivedBy: { id: "usr_agent_line" },
        sentBy: { kind, handle: from },
        content: { type: "text", format: "plain", text },
      },
    },
  };
}

function sign(event) {
  const body = JSON.stringify(event);
  const id = `wh_${event.id}`;
  const ts = new Date();
  const signature = new Webhook(SECRET).sign(id, ts, body);
  return {
    body,
    headers: {
      "webhook-id": id,
      "webhook-timestamp": String(Math.floor(ts / 1000)),
      "webhook-signature": signature,
      "content-type": "application/json",
    },
  };
}

const waitFor = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
};

test("parseVerdict and alertText", async () => {
  const { parseVerdict, alertText } = await import("../src/assistant.js");
  assert.deepEqual(parseVerdict('x {"important": true, "why": "w", "summary": "s"} y'), { important: true, why: "w", summary: "s" });
  assert.equal(parseVerdict("no json"), null);
  assert.equal(parseVerdict('{"important": "yes"}'), null);
  assert.match(alertText("a@b.c", "Hi", null), /couldn't check/);
});

test("important mail before pairing sends nothing", async () => {
  const { handleEvent } = await import("../src/assistant.js");
  const before = sent.length;
  await handleEvent(email(), quiet);
  assert.equal(sent.length, before);
});

test("only an owner can pair a chat", async () => {
  const { handleEvent } = await import("../src/assistant.js");
  const before = sent.length;
  await handleEvent(chat({ from: "+15559999999" }), quiet);
  await handleEvent(chat({ kind: "agent" }), quiet);
  assert.equal(sent.length, before, "strangers and agents get nothing");

  const pair = chat();
  await handleEvent(pair, quiet);
  assert.equal(sent.length, before + 1);
  const { body } = sent.at(-1);
  assert.equal(body.spaceId, "spc_chat");
  assert.equal(body.senderId, "usr_agent_line");
  assert.equal(body.parentMessageId, pair.data.object.id);
  assert.match(body.content.text, /^Hi! I'm Email Alerts, an assistant here on Photon/);
  assert.match(body.content.text, /Got it/);

  // A Telegram username from OWNER_HANDLES also counts, with or without @.
  await handleEvent(chat({ from: "kelly_tg", platform: "telegram", space: "spc_tg" }), quiet);
  assert.equal(sent.at(-1).body.spaceId, "spc_tg");
  // Pair back to iMessage for the next tests.
  await handleEvent(chat(), quiet);
  assert.equal(sent.at(-1).body.spaceId, "spc_chat");

  // Asked who it is or which model it runs, it answers with its name and no vendor.
  await handleEvent(chat({ text: "你是谁？你用的什么模型？" }), quiet);
  const reply = sent.at(-1).body.content.text;
  assert.match(reply, /^I'm Email Alerts/);
  assert.doesNotMatch(reply, /openai|anthropic|claude|gpt|google|gemini|moonshot|kimi|zhipu|glm|deepseek|alibaba|qwen/i);
});

test("important mail is texted once to the paired chat; the rest stays quiet", async () => {
  const { handleEvent } = await import("../src/assistant.js");
  const before = sent.length;

  const important = email();
  await handleEvent(important, quiet);
  await handleEvent(important, quiet); // retried delivery
  assert.equal(sent.length, before + 1);
  const { key, body } = sent.at(-1);
  assert.equal(key, `alert-${important.data.object.id}`);
  assert.equal(body.spaceId, "spc_chat");
  assert.equal(body.senderId, "usr_agent_line");
  assert.equal(body.parentMessageId, undefined);
  assert.match(body.content.text, /^Important email from dana@example\.com\nSubject: Contract/);
  assert.match(body.content.text, /deadline this week/);
  assert.match(prompts.at(-1).messages[0].content, /anything from my manager/);

  await handleEvent(email({ subject: "Weekly digest", text: "Top stories" }), quiet);
  await handleEvent(email({ isSpam: true }), quiet);
  await handleEvent(email({ subject: "Out of office: back Monday" }), quiet);
  assert.equal(sent.length, before + 1, "newsletter, spam and auto-reply send nothing");

  // No mail goes back to the sender: every send went to the chat space.
  assert.ok(sent.every((s) => s.body.spaceId !== "spc_mail"));
});

test("when the model is down, the mail is passed on with a note", async () => {
  const { handleEvent } = await import("../src/assistant.js");
  const before = sent.length;
  await handleEvent(email({ text: "FAIL please read" }), quiet);
  assert.equal(sent.length, before + 1);
  assert.match(sent.at(-1).body.content.text, /couldn't check/);
});

test("server.js: health, ping, bad signature, alert and duplicate delivery", async () => {
  const port = 30000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/server.js", import.meta.url))], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  try {
    await waitFor(() => out.includes("listening"));
    const url = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${url}/health`)).status, 200);

    const ping = sign({ id: "evt_ping", type: "webhook.ping", data: {} });
    assert.equal((await fetch(`${url}/api/photon/webhook`, { method: "POST", ...ping })).status, 204);

    const forged = sign(email());
    forged.headers["webhook-signature"] = "v1,AAAA";
    assert.equal((await fetch(`${url}/api/photon/webhook`, { method: "POST", ...forged })).status, 400);

    // The server is a separate process: it reads the paired chat from the state file.
    const before = sent.length;
    const real = sign(email());
    const t0 = Date.now();
    assert.equal((await fetch(`${url}/api/photon/webhook`, { method: "POST", ...real })).status, 204);
    assert.ok(Date.now() - t0 < 5000, "answers Photon well inside 5 seconds");
    await fetch(`${url}/api/photon/webhook`, { method: "POST", ...real }); // duplicate
    await waitFor(() => sent.length >= before + 1);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(sent.length, before + 1);
    assert.equal(sent.at(-1).body.spaceId, "spc_chat");
  } finally {
    child.kill();
  }
});
