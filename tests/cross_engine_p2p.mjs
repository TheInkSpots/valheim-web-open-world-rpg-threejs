// Live Cross-Engine WebRTC P2P Verification:
// Tests BOTH directions over Godot's REAL server/signaling-server.js:
//   Direction A: Three.js Host (Peer #1) <-> Godot Web Guest (Peer #2)
//   Direction B: Godot Web Host (Peer #1) <-> Three.js Guest (Peer #2)

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const GODOT_DIR = "/Users/momo1971/valheim-2-projects/valheim-web-open-world-rpg-godot";
const GODOT_DOCS = path.join(GODOT_DIR, "docs");
const SIG_SCRIPT = path.join(GODOT_DIR, "server/signaling-server.js");
const OUT_DIR = "/Users/momo1971/.gemini/antigravity-cli/brain/aee533a3-9aea-42cd-888e-66fdc601ce49/scratch/cross-engine";
const SIG_PORT = 18012;
const VITE_PORT = 5181;
const GODOT_HTTP_PORT = 5182;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".pck": "application/octet-stream",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".css": "text/css",
};

function startStaticServer(rootDir, port) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const cleanPath = (req.url || "/").split("?")[0];
      const filePath = path.join(rootDir, cleanPath === "/" ? "index.html" : cleanPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    srv.listen(port, "127.0.0.1", () => resolve(srv));
  });
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function waitForGodotBoot(godotPage, logs) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    if (logs.some((l) => l.includes("Godot Engine"))) {
      await godotPage.waitForTimeout(2500); // wait for MainMenu scene & fade-in
      return;
    }
    await godotPage.waitForTimeout(250);
  }
}

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sigLogs = [];
  const sigProc = spawn("node", [SIG_SCRIPT], {
    env: { ...process.env, PORT: String(SIG_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  sigProc.stdout.on("data", (d) => sigLogs.push(d.toString()));
  sigProc.stderr.on("data", (d) => sigLogs.push(d.toString()));

  const viteProc = spawn(
    "pnpm",
    ["exec", "vite", "--host", "127.0.0.1", "--port", String(VITE_PORT), "--strictPort"],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  const godotHttp = await startStaticServer(GODOT_DOCS, GODOT_HTTP_PORT);

  let browser;
  const threeLogs = [];
  const godotLogsA = [];
  const godotLogsB = [];
  try {
    await waitForHttp(`http://127.0.0.1:${SIG_PORT}/health`);
    await waitForHttp(`http://127.0.0.1:${VITE_PORT}`);
    await waitForHttp(`http://127.0.0.1:${GODOT_HTTP_PORT}/index.html`);

    browser = await chromium.launch({
      channel: process.env.PLAYTEST_CHANNEL || "chrome",
      headless: true,
      args: ["--ignore-gpu-blocklist"],
    });

    const wsUrl = `ws://127.0.0.1:${SIG_PORT}`;
    const threeUrl = `http://127.0.0.1:${VITE_PORT}/?ws=${encodeURIComponent(wsUrl)}`;

    // =========================================================================
    // DIRECTION A: Three.js Host (Peer #1) <-> Godot Web Guest (Peer #2)
    // =========================================================================
    console.log("\n=== DIRECTION A: Three.js Host <-> Godot Web Guest ===");
    const threeCtxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const threePageA = await threeCtxA.newPage();
    const godotCtxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const godotPageA = await godotCtxA.newPage();

    godotPageA.on("console", (m) => godotLogsA.push(m.text()));
    threePageA.on("console", (m) => threeLogs.push("[ThreeA] " + m.text()));
    threePageA.on("pageerror", (e) => threeLogs.push("[ThreeA PAGEERROR] " + e.message));

    await threePageA.goto(threeUrl, { waitUntil: "domcontentloaded" });
    await threePageA.waitForSelector("#btn-host-coop", { state: "visible" });
    await threePageA.fill("#lobby-name", "ThreeHost");
    await threePageA.fill("#lobby-room-code", "CROSS1");
    await threePageA.click("#btn-host-coop");
    await threePageA.waitForFunction(() => JSON.parse(window.render_game_to_text()).roomCode === "CROSS1");

    const godotJoinUrlA = `http://127.0.0.1:${GODOT_HTTP_PORT}/index.html?ws=${encodeURIComponent(wsUrl)}&room=CROSS1`;
    await godotPageA.goto(godotJoinUrlA, { waitUntil: "domcontentloaded" });
    await waitForGodotBoot(godotPageA, godotLogsA);
    await godotPageA.screenshot({ path: path.join(OUT_DIR, "godot-menu.png") });

    // Click Quick Co-op (990, 610) or Join (1222, 610) in Godot's bottom-right Co-op card
    for (const [cx, cy] of [[990, 610], [1222, 610], [990, 600], [1222, 600]]) {
      await godotPageA.mouse.click(cx, cy);
      await godotPageA.waitForTimeout(450);
      if (sigLogs.join("").includes("JOIN") || sigLogs.join("").includes("peer_joined")) break;
    }

    await threePageA.waitForFunction(
      () => {
        const s = JSON.parse(window.render_game_to_text());
        return s.connectedPeers >= 1 && s.onlinePlayers >= 2 && s.remotePeerCount >= 1;
      },
      null,
      { timeout: 25000 }
    );
    // Wait for Godot to finish terrain load & send state!
    await threePageA.waitForTimeout(3000);
    await threePageA.screenshot({ path: path.join(OUT_DIR, "dirA-three-host.png") });
    await godotPageA.screenshot({ path: path.join(OUT_DIR, "dirA-godot-guest.png") });
    const stateA = JSON.parse(await threePageA.evaluate(() => window.render_game_to_text()));
    console.log("DIRECTION A PASSED! Three.js Host state:", JSON.stringify(stateA));
    const rpcErrorsA = godotLogsA.filter((l) => l.includes("ERROR: RPC"));
    console.log("Godot Guest NET logs:\n" + godotLogsA.filter((l) => l.includes("[NET]") || l.includes("ERROR") || l.includes("WARN")).slice(-15).join("\n"));
    if (rpcErrorsA.length > 0) {
      throw new Error(`Godot Guest logged ${rpcErrorsA.length} RPC errors: ${rpcErrorsA[0]}`);
    }

    await threeCtxA.close();
    await godotCtxA.close();

    // =========================================================================
    // DIRECTION B: Godot Web Host (Peer #1) <-> Three.js Guest (Peer #2)
    // =========================================================================
    console.log("\n=== DIRECTION B: Godot Web Host <-> Three.js Guest ===");
    const godotCtxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const godotPageB = await godotCtxB.newPage();
    const threeCtxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const threePageB = await threeCtxB.newPage();

    godotPageB.on("console", (m) => godotLogsB.push(m.text()));
    threePageB.on("console", (m) => threeLogs.push("[ThreeB] " + m.text()));
    threePageB.on("pageerror", (e) => threeLogs.push("[ThreeB PAGEERROR] " + e.message));

    const godotHostUrlB = `http://127.0.0.1:${GODOT_HTTP_PORT}/index.html?ws=${encodeURIComponent(wsUrl)}&room=CROSS2`;
    await godotPageB.goto(godotHostUrlB, { waitUntil: "domcontentloaded" });
    await waitForGodotBoot(godotPageB, godotLogsB);

    // Click Quick Co-op (990, 610) or Host (1174, 610)
    for (const [cx, cy] of [[990, 610], [1174, 610], [990, 600], [1174, 600]]) {
      await godotPageB.mouse.click(cx, cy);
      await godotPageB.waitForTimeout(500);
      if (sigLogs.join("").includes("CROSS2")) break;
    }
    await godotPageB.waitForTimeout(3000);

    await threePageB.goto(threeUrl, { waitUntil: "domcontentloaded" });
    await threePageB.waitForSelector("#btn-join-coop", { state: "visible" });
    await threePageB.fill("#lobby-name", "ThreeGuest");
    await threePageB.fill("#lobby-room-code", "CROSS2");
    await threePageB.click("#btn-join-coop");

    await threePageB.waitForFunction(
      () => {
        const s = JSON.parse(window.render_game_to_text());
        return s.started === true && s.connectedPeers >= 1 && s.onlinePlayers >= 2 && s.remotePeerCount >= 1;
      },
      null,
      { timeout: 25000 }
    );
    // Send a chat message from Three.js Guest -> Godot Host must receive and echo it back!
    await threePageB.fill("#chat-input", "Hello Godot Host from Three.js!");
    await threePageB.click("#chat-send-btn");
    await threePageB.waitForFunction(
      () => document.querySelector("#chat-messages")?.textContent?.includes("Hello Godot Host from Three.js!"),
      null,
      { timeout: 10000 }
    );
    await threePageB.waitForTimeout(1500);
    await threePageB.screenshot({ path: path.join(OUT_DIR, "dirB-three-guest.png") });
    await godotPageB.screenshot({ path: path.join(OUT_DIR, "dirB-godot-host.png") });
    const stateB = JSON.parse(await threePageB.evaluate(() => window.render_game_to_text()));
    console.log("DIRECTION B PASSED! Three.js Guest state:", JSON.stringify(stateB));
    const rpcErrorsB = godotLogsB.filter((l) => l.includes("ERROR: RPC"));
    console.log("Godot Host NET logs:\n" + godotLogsB.filter((l) => l.includes("[NET]") || l.includes("ERROR") || l.includes("WARN")).slice(-15).join("\n"));
    if (rpcErrorsB.length > 0) {
      throw new Error(`Godot Host logged ${rpcErrorsB.length} RPC errors: ${rpcErrorsB[0]}`);
    }

    console.log("\n=== FULL SIGNALING SERVER LOG ===\n" + sigLogs.join("").trim());
    console.log("\nBOTH CROSS-ENGINE WEBRTC P2P DIRECTIONS PASSED 100%!");
    await godotCtxB.close();
    await threeCtxB.close();
  } catch (err) {
    console.error("=== DIAGNOSTICS ON FAILURE ===");
    console.error("--- Signaling logs ---\n" + sigLogs.join("").trim());
    console.error("--- Three logs ---\n" + threeLogs.slice(-30).join("\n"));
    console.error("--- Godot A logs ---\n" + godotLogsA.slice(-30).join("\n"));
    console.error("--- Godot B logs ---\n" + godotLogsB.slice(-30).join("\n"));
    throw err;
  } finally {
    await browser?.close();
    viteProc.kill("SIGTERM");
    sigProc.kill("SIGTERM");
    godotHttp.close();
  }
}

run().catch((err) => {
  console.error("CROSS-ENGINE TEST FAILED:", err);
  process.exit(1);
});
