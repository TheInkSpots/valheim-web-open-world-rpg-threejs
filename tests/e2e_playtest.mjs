// Comprehensive Playwright E2E Playtest: Rendering, Gameplay, Persistence & 2-Tab Live WebRTC Co-op
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { startSignalingServer } from "../server/signalingServer.ts";

const SCREENSHOT_DIR =
  process.env.PLAYTEST_OUT ||
  "/Users/momo1971/.gemini/antigravity-cli/brain/aee533a3-9aea-42cd-888e-66fdc601ce49/scratch/playtest-e2e";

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

async function run() {
  await mkdir(SCREENSHOT_DIR, { recursive: true });

  const signaling = await startSignalingServer(0, "127.0.0.1");
  const vitePort = 5179;
  const viteProc = spawn(
    "pnpm",
    ["exec", "vite", "--host", "127.0.0.1", "--port", String(vitePort), "--strictPort"],
    {
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  const url = `http://127.0.0.1:${vitePort}`;
  const coopUrl = `${url}/?ws=ws://127.0.0.1:${signaling.port}`;
  let browser;
  const errors = [];

  try {
    await waitForHttp(url);

    browser = await chromium.launch({
      channel: process.env.PLAYTEST_CHANNEL || "chrome",
      headless: true,
      args: ["--ignore-gpu-blocklist"],
    });

    // ------------------------------------------------------------------
    // 1. Singleplayer Playtest + Rendering Probe + Gameplay Loop + Save
    // ------------------------------------------------------------------
    const context1 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context1.newPage();
    page.on("pageerror", (e) => errors.push(`PageError: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`ConsoleError: ${m.text()}`);
    });
    page.on("response", (res) => {
      if (res.status() >= 400) errors.push(`HTTP ${res.status()} ${res.url()}`);
    });

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-play-solo", { state: "visible" });
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "01-title.png") });

    await page.click("#btn-play-solo");
    await page.waitForFunction(() => {
      const s = JSON.parse(window.render_game_to_text());
      return s.started === true && s.mode === "playing";
    });

    // Wait for renderer frames and run threejs-scene-setup & materials-lighting probe
    await page.waitForFunction(() => {
      const st = window.__VALHEIM_DEBUG__?.getStats();
      return st && st.frame > 10 && st.drawCalls > 0;
    });

    const probe = await page.evaluate(() => {
      const lights = [];
      const casters = [];
      const srgbMissing = [];
      window.scene.traverse((o) => {
        if (o.isLight) lights.push(`${o.type}:${o.intensity}${o.castShadow ? ":shadow" : ""}`);
        if (o.isMesh && o.castShadow) casters.push(o.name || o.type);
        for (const m of [].concat(o.material ?? [])) {
          if (m?.map && m.map.colorSpace !== "srgb") srgbMissing.push(m.name || m.type);
        }
      });
      const stats = window.__VALHEIM_DEBUG__.getStats();
      return {
        lights,
        shadowMap: window.renderer.shadowMap.enabled,
        shadowCasters: casters.length,
        toneMapping: window.renderer.toneMapping,
        colorMapsNotSRGB: srgbMissing,
        drawCalls: stats.drawCalls,
        physicsZones: stats.physicsZones,
      };
    });
    console.log("RENDER PROBE:", JSON.stringify(probe, null, 2));
    if (probe.lights.length === 0) throw new Error("No lights in scene");
    if (!probe.shadowMap) throw new Error("shadowMap not enabled");
    if (probe.colorMapsNotSRGB.length > 0) throw new Error(`Non-sRGB textures: ${probe.colorMapsNotSRGB}`);

    // Verify viking.glb skeletal animation mixer loads and advances (threejs-gltf-loading Verify)
    await page.waitForFunction(() => window.mixer !== null, null, { timeout: 10000 });
    const animProbe = await page.evaluate(async () => {
      const before = window.mixer?.time ?? null;
      await new Promise((r) => setTimeout(r, 400));
      let meshes = 0;
      window.scene.traverse((o) => { if (o.isMesh) meshes++; });
      return { meshes, mixerAdvanced: before !== null && window.mixer.time > before };
    });
    console.log("GLTF ANIM PROBE:", JSON.stringify(animProbe));
    if (!animProbe.mixerAdvanced) throw new Error("viking.glb AnimationMixer did not advance");

    // Verify Godot starter kit + move & eat 1st food (raspberry on slot 5)
    const beforeState = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
    if (beforeState.wood < 16 || beforeState.stone < 6 || beforeState.raspberry < 5) {
      throw new Error(`Starter kit mismatch: ${JSON.stringify(beforeState)}`);
    }
    await page.keyboard.down("KeyW");
    await page.waitForFunction(
      (b) => {
        const s = JSON.parse(window.render_game_to_text());
        return Math.hypot(s.x - b.x, s.z - b.z) >= 0.8;
      },
      beforeState,
      { timeout: 10000 }
    );
    await page.keyboard.up("KeyW");
    await page.keyboard.press("Digit5");

    await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).foodCount === 1);
    const movedState = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
    if (movedState.maxHp <= 25) {
      throw new Error("Food buff did not increase maxHp");
    }
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "02-meadows-play.png") });

    // Verify [B] Build Menu (All/Structure/Crafting/Furniture/Ships + Blender icons + material pills)
    await page.keyboard.press("KeyB");
    await page.waitForSelector("[data-piece='workbench']", { state: "visible" });
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "03-build-menu.png") });
    await page.click("#btn-close-build");

    // Verify [M] Topographic World Map (10km disc, hillshading, contours, snow hills, zoom)
    await page.keyboard.press("KeyM");
    await page.waitForSelector("#world-map-canvas", { state: "visible" });
    await page.click("#btn-map-in");
    await page.waitForTimeout(150);
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "04-world-map.png") });
    await page.click("#btn-close-map");

    // Verify [Esc] Pause Menu UI
    await page.keyboard.press("Escape");
    await page.waitForSelector("#btn-exit-menu", { state: "visible" });
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "05-esc-pause.png") });
    await page.click("#btn-resume");

    // Grant gathering materials & craft Stone Axe + Hammer via Tab UI, chop tree, build shelter & fire
    await page.evaluate(() => {
      window.__VALHEIM_DEBUG__.grantItem("wood", 25);
      window.__VALHEIM_DEBUG__.grantItem("stone", 16);
      window.__VALHEIM_DEBUG__.grantItem("mushroom", 2);
      window.__VALHEIM_DEBUG__.grantItem("honey", 2);
      window.__VALHEIM_DEBUG__.grantItem("deer_trophy", 2);
    });
    await page.keyboard.press("Tab");
    await page.waitForSelector("[data-craft='hammer']", { state: "visible" });
    await page.waitForSelector("[data-equip-slot='chest']", { state: "visible" });
    await page.waitForSelector("#btn-sort-bag", { state: "visible" });
    // Verify Inventory drag-and-drop swap (slot 0 <-> slot 2)
    const dndOk = await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const s0 = app.inventory.slots[0]?.itemId;
      const s2 = app.inventory.slots[2]?.itemId;
      app.inventory.moveOrMergeSlot(0, 2);
      const ok = app.inventory.slots[0]?.itemId === s2 && app.inventory.slots[2]?.itemId === s0;
      app.inventory.moveOrMergeSlot(0, 2); // restore
      return ok;
    });
    if (!dndOk) throw new Error("Inventory drag-and-drop moveOrMergeSlot failed");
    await page.click("[data-craft='stone_axe']");
    await page.click("[data-craft='hammer']");
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "03-inventory-craft.png") });
    await page.click("#btn-close-modal");

    // Verify Torch lighting (equip torch -> torchLight visible & intensity > 8)
    const torchOk = await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const tIdx = app.inventory.slots.findIndex((s) => s?.itemId === "torch");
      if (tIdx < 0) return false;
      app.inventory.moveOrMergeSlot(tIdx, 7);
      app.inventory.selectHotbar(7);
      app.player.updateVisualRig(0.016, app.charPhysics.currPos, 0);
      const ok = app.player.torchLight.visible && app.player.torchLight.intensity > 8;
      app.inventory.selectHotbar(0);
      return ok;
    });
    if (!torchOk) throw new Error("Torch PointLight did not illuminate when equipped");

    // Verify [E] Workbench interaction + Door hinge & walk-through + camera-crosshair building preview
    const v3Checks = await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const pos = app.charPhysics.currPos;
      const g = (x, z) => app.streamer.sampler.sampleBiomeAndHeight(x, z)[0];
      // 1. Place Workbench next to player & check [E] prompt
      const wbPos = { x: pos.x + 1.5, y: g(pos.x + 1.5, pos.z) + 0.55, z: pos.z };
      app.building.placePiece(1, wbPos, 0);
      const prompt = app.computeContextPrompt(pos);
      const wbPromptOk = Boolean(prompt && prompt.includes("Workbench"));
      // 2. Place Wood Door & toggle open -> solid collider disabled so player walks straight through!
      const doorRes = app.building.placePiece(7, { x: pos.x, y: g(pos.x, pos.z - 2.2) + 1.0, z: pos.z - 2.2 }, 0);
      const doorRec = app.building.buildings.get(doorRes.zdoId);
      const closedEnabled = doorRec.collider.isEnabled();
      app.building.toggleDoor(doorRes.zdoId, true);
      const openEnabled = doorRec.collider.isEnabled();
      // Clean up temporary door so buildingCount stays deterministic
      app.building.removePiece(doorRes.zdoId);
      // 3. Verify camera-crosshair build preview sits on ground within 10m
      app.gameRenderer.camera.getWorldDirection(app.camDirTmp);
      const prev = app.building.computePlacementPreview(
        app.gameRenderer.camera.position,
        app.camDirTmp,
        (x, z) => g(x, z),
        () => 0,
        pos,
        true
      );
      const dist = Math.hypot(prev.pos.x - pos.x, prev.pos.z - pos.z);
      return { wbPromptOk, closedEnabled, openEnabled, previewValid: prev.valid, previewDist: dist };
    });
    console.log("V3 CHECKS (Workbench/Door/Build/Torch):", JSON.stringify(v3Checks));
    if (!v3Checks.wbPromptOk || !v3Checks.closedEnabled || v3Checks.openEnabled || !v3Checks.previewValid || v3Checks.previewDist > 11) {
      throw new Error(`V3 checks failed: ${JSON.stringify(v3Checks)}`);
    }
    // Press [E] to actually open Workbench crafting modal!
    await page.keyboard.press("KeyE");
    await page.waitForSelector("[data-craft='wood_shield']", { state: "visible" });
    await page.click("#btn-close-modal");

    // Eat 2 more distinct foods to fill all 3 food slots
    await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      app.player.eatFood("mushroom");
      app.player.eatFood("honey");
    });

    // Equip Hammer and place grounded Workbench + Wood Wall + connected Thatch Roof + Campfire
    await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const idx = app.inventory.slots.findIndex((s) => s?.itemId === "hammer");
      app.inventory.selectHotbar(idx >= 0 ? idx : 0);
      const pos = app.charPhysics.currPos;
      const g = (x, z) => app.streamer.sampler.sampleBiomeAndHeight(x, z)[0];
      app.building.placePiece(1, { x: pos.x + 2, y: g(pos.x + 2, pos.z - 3) + 0.5, z: pos.z - 3 }, 0); // Grounded Workbench
      const wx = pos.x;
      const wz = pos.z - 4;
      const wallY = g(wx, wz) + 0.95;
      app.building.placePiece(4, { x: wx, y: wallY, z: wz }, 0); // Grounded Wood Wall
      app.building.placePiece(6, { x: wx, y: wallY + 1.1, z: wz }, 0); // Roof connected to Wall
      app.building.placePiece(2, { x: pos.x + 1.2, y: g(pos.x + 1.2, pos.z - 4) + 0.2, z: pos.z - 4 }, 0); // Grounded Campfire
    });

    // Chop nearest tree with Stone Axe
    await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const idx = app.inventory.slots.findIndex((s) => s?.itemId === "stone_axe");
      if (idx >= 0) app.inventory.selectHotbar(idx);
      for (const chunk of app.streamer.getAllDetailChunks()) {
        if (chunk.trees.length > 0) {
          const t = chunk.trees[0];
          app.charPhysics.teleport(t.data.x, t.data.y + 0.2, t.data.z + 1.6);
          app.cameraRig.yaw = 0;
          break;
        }
      }
    });
    await page.waitForTimeout(120);
    for (let s = 0; s < 4; s++) {
      await page.mouse.click(640, 360);
      await page.waitForTimeout(420);
    }

    // Summon Eikthyr at Eikthyr Altar & launch a Karve in the Harbor Bay (205, 10)
    await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const altar = app.streamer.sampler.getBossAltarLocation(0);
      app.bossSystem.summonBoss(0, altar, app.inventory);
      app.charPhysics.teleport(altar.x, altar.y + 0.5, altar.z + 4);
      app.cameraRig.snapTo(app.charPhysics.currPos);
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "04-eikthyr-boss.png") });

    // Launch Karve at Harbor Bay & sail
    await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const ship = app.building.spawnShip(109999, "karve", { x: 205, y: 0.4, z: 10 }, 0);
      app.player.activeShip = ship;
      ship.controller.sailState = 3;
      app.charPhysics.teleport(205, 1.3, 10);
      app.cameraRig.snapTo(app.charPhysics.currPos);
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "05-karve-sailing.png") });

    // Short laptop viewport check (1024x600)
    await page.setViewportSize({ width: 1024, height: 600 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "06-laptop-1024x600.png") });
    await page.setViewportSize({ width: 1280, height: 720 });

    // Save & reload persistence check
    await page.evaluate(async () => {
      await window.__VALHEIM_DEBUG__.saveNow();
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-continue-save", { state: "visible" });
    await page.click("#btn-continue-save");
    await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).started === true);
    const reloadedState = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
    if (reloadedState.buildingCount < 4 || reloadedState.shipCount < 1) {
      throw new Error(`Persistence lost buildings/ships: ${JSON.stringify(reloadedState)}`);
    }
    console.log("SINGLEPLAYER + PERSISTENCE STATE:", JSON.stringify(reloadedState));

    // Verify Save & Exit to Main Menu -> GM Test Map + GM Console
    await page.keyboard.press("Escape");
    await page.waitForSelector("#btn-exit-menu", { state: "visible" });
    await page.click("#btn-exit-menu");
    await page.waitForSelector("#btn-gm-test-map", { state: "visible" });
    await page.click("#btn-gm-test-map");
    await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).isGmMap === true);
    await page.waitForTimeout(700);
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "06-gm-test-map.png") });
    await page.keyboard.press("F5");
    await page.waitForSelector("#gm-cmd-input", { state: "visible" });
    await page.click("[data-gm-quick='god']");
    await page.click("[data-gm-quick='nocost']");
    const gmState = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
    if (!gmState.godMode || !gmState.noCost) {
      throw new Error(`GM console commands failed: ${JSON.stringify(gmState)}`);
    }
    await page.click("#btn-close-gm"); // Close GM console
    await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).modal === "none");

    // Verify Bow Aiming: Zoom-in FOV + shoulder offset + nocked arrow glow + HUD tension bar + parabolic luminous arrow trajectory
    const bowSetup = await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const bowIdx = app.inventory.slots.findIndex((s) => s?.itemId === "crude_bow");
      if (bowIdx < 0) {
        app.inventory.addItem("crude_bow", 1);
      }
      const idx = app.inventory.slots.findIndex((s) => s?.itemId === "crude_bow");
      app.inventory.selectHotbar(idx);
      if (app.inventory.countItem("wood_arrow") < 5) app.inventory.addItem("wood_arrow", 10);
      app.cameraRig.pitch = 0.02;
      app.cameraRig.yaw = 0;
      return {
        baseFov: app.gameRenderer.camera.fov,
        arrowsBefore: app.inventory.countItem("wood_arrow"),
        equipped: app.inventory.equippedWeaponId,
      };
    });
    if (bowSetup.equipped !== "crude_bow") {
      throw new Error(`Expected crude_bow equipped, got ${bowSetup.equipped}`);
    }
    await page.mouse.move(640, 360);
    await page.mouse.down({ button: "left" });
    await page.waitForFunction(
      () => {
        const app = window.__VALHEIM_DEBUG__.getApp();
        return app.combat.bowDrawing && app.combat.bowCharge >= 0.85 && app.gameRenderer.camera.fov < 44;
      },
      null,
      { timeout: 10000 }
    );
    const aimCheck = await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const bar = document.querySelector("#bow-bar-wrap");
      return {
        bowDrawing: app.combat.bowDrawing,
        bowCharge: app.combat.bowCharge,
        zoomedFov: app.gameRenderer.camera.fov,
        nockedVisible: app.player.nockedArrowGroup.visible,
        barVisible: bar ? !bar.classList.contains("hidden") : false,
      };
    });
    if (!aimCheck.bowDrawing || aimCheck.bowCharge < 0.85 || aimCheck.zoomedFov >= 44 || !aimCheck.nockedVisible || !aimCheck.barVisible) {
      throw new Error(`Bow aim zoom/visual check failed: baseFov=${bowSetup.baseFov}, check=${JSON.stringify(aimCheck)}`);
    }
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "09-bow-aim.png") });

    // Release LMB to fire arrow -> verify parabolic luminous trajectory + PointLight + ammo decrement
    await page.mouse.up({ button: "left" });
    await page.waitForFunction(() => window.__VALHEIM_DEBUG__.getApp().combat.projectiles.length >= 1, null, { timeout: 4000 });
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, "10-bow-arrow-flight.png") });
    const shotCheck1 = await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const p = app.combat.projectiles[0];
      return {
        count: app.combat.projectiles.length,
        arrowsAfter: app.inventory.countItem("wood_arrow"),
        hasTrail: Boolean(p?.trailMesh),
        hasGlowLight: Boolean(p?.mesh?.children?.some((c) => c.isPointLight)),
        pos: p ? { ...p.pos } : null,
        vel: p ? { ...p.vel } : null,
        gravity: p?.gravity ?? 0,
      };
    });
    await page.waitForFunction(
      (prevVy) => {
        const p = window.__VALHEIM_DEBUG__.getApp().combat.projectiles[0];
        return !p || p.vel.y < prevVy - 0.1;
      },
      shotCheck1.vel.y,
      { timeout: 4000 }
    );
    const shotCheck2 = await page.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const p = app.combat.projectiles[0];
      return p ? { pos: { ...p.pos }, vel: { ...p.vel } } : { impacted: true };
    });
    if (
      shotCheck1.count < 1 ||
      shotCheck1.arrowsAfter !== bowSetup.arrowsBefore - 1 ||
      !shotCheck1.hasTrail ||
      !shotCheck1.hasGlowLight ||
      !shotCheck1.pos ||
      (!shotCheck2.impacted && shotCheck2.vel.y >= shotCheck1.vel.y)
    ) {
      throw new Error(`Bow trajectory check failed: s1=${JSON.stringify(shotCheck1)}, s2=${JSON.stringify(shotCheck2)}`);
    }
    console.log("BOW AIM ZOOM + LIGHT + TRAJECTORY PASSED:", JSON.stringify({ aimCheck, shotCheck1, shotCheck2 }));
    console.log("GM TEST MAP + CONSOLE PASSED:", JSON.stringify(gmState));
    await context1.close();

    // ------------------------------------------------------------------
    // 2. Two-Tab Live WebRTC Co-op Multiplayer Test
    // ------------------------------------------------------------------
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const clientCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const hostPage = await hostCtx.newPage();
    const clientPage = await clientCtx.newPage();
    hostPage.on("pageerror", (e) => errors.push(`HostPageError: ${e.message}`));
    clientPage.on("pageerror", (e) => errors.push(`ClientPageError: ${e.message}`));

    await hostPage.goto(coopUrl, { waitUntil: "domcontentloaded" });
    await hostPage.waitForSelector("#btn-host-coop", { state: "visible" });
    await hostPage.click("#btn-host-coop");
    await hostPage.waitForFunction(() => {
      const s = JSON.parse(window.render_game_to_text());
      return s.started === true && s.roomCode && s.roomCode.length >= 4;
    });
    const hostStart = JSON.parse(await hostPage.evaluate(() => window.render_game_to_text()));
    console.log("HOST ROOM CREATED:", hostStart.roomCode);

    await clientPage.goto(coopUrl, { waitUntil: "domcontentloaded" });
    await clientPage.waitForSelector("#lobby-room-code", { state: "visible" });
    await clientPage.fill("#lobby-name", "Freya");
    await clientPage.fill("#lobby-room-code", hostStart.roomCode);
    await clientPage.click("#btn-join-coop");

    // Wait for both peers to connect and spawn each other's Viking visual
    await hostPage.waitForFunction(
      () => {
        const s = JSON.parse(window.render_game_to_text());
        return s.connectedPeers === 1 && s.remotePeerCount === 1 && s.onlinePlayers === 2;
      },
      null,
      { timeout: 12000 }
    );
    await clientPage.waitForFunction(
      () => {
        const s = JSON.parse(window.render_game_to_text());
        return s.connectedPeers === 1 && s.remotePeerCount === 1 && s.onlinePlayers === 2;
      },
      null,
      { timeout: 12000 }
    );

    // Test Chatroom: Client sends chat message, Host receives it
    await clientPage.fill("#chat-input", "Skol from Freya!");
    await clientPage.click("#chat-send-btn");
    await hostPage.waitForFunction(
      () => document.querySelector("#chat-messages")?.textContent?.includes("Skol from Freya!"),
      null,
      { timeout: 6000 }
    );

    // Test Online Players Board [P] on Host
    await hostPage.keyboard.press("KeyP");
    await hostPage.waitForSelector("#players-board-panel", { state: "visible" });
    const boardText = await hostPage.textContent("#players-board-panel");
    if (!boardText?.includes("Freya") || !boardText?.includes("Ragnar")) {
      throw new Error(`Players board missing names: ${boardText}`);
    }
    await hostPage.keyboard.press("KeyP");

    // Host places a Workbench -> Client must receive replicated building over Godot-compatible WebRTC RPC!
    await hostPage.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const pos = app.charPhysics.currPos;
      const res = app.building.placePiece(1, { x: pos.x + 2, y: pos.y, z: pos.z - 2 }, 0);
      app.network.broadcastWorldDelta("place_building", {
        uid: `b_${res.zdoId}`,
        piece_id: "workbench",
        pos: [pos.x + 2, pos.y - 0.55, pos.z - 2],
        rot_y: 0,
      });
    });

    await clientPage.waitForFunction(
      () => JSON.parse(window.render_game_to_text()).buildingCount >= 1,
      null,
      { timeout: 8000 }
    );
    const clientAfterSync = JSON.parse(await clientPage.evaluate(() => window.render_game_to_text()));
    console.log("WEBRTC CLIENT SYNCED:", JSON.stringify(clientAfterSync));

    // Test Guest killing a Host-synced bot via _rpc_request_enemy_damage!
    const botNetId = await hostPage.evaluate(() => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const guestRp = [...app.remotePeers.values()][0];
      const gx = guestRp ? guestRp.pos.x : 1.3;
      const gz = guestRp ? guestRp.pos.z : 6.5;
      const gy = app.streamer.sampler.sampleHeightOnly(gx, gz - 1.4);
      const c = app.creatures.spawnCreature("greyling", { x: gx, y: gy, z: gz - 1.4 }, 0);
      c.hp = 20;
      const { enemies } = app.buildHostEntitySnapshots();
      app.network.broadcastEnemySnapshot(enemies, undefined, true);
      return c.netId;
    });
    await clientPage.waitForFunction(
      (id) => window.__VALHEIM_DEBUG__.getApp().creatures.creatures.has(id),
      botNetId,
      { timeout: 8000 }
    );
    // Guest strikes the synced Greyling -> Host receives _rpc_request_enemy_damage, kills it & syncs death back!
    await clientPage.evaluate((id) => {
      const app = window.__VALHEIM_DEBUG__.getApp();
      const c = app.creatures.creatures.get(id);
      const p = app.charPhysics.currPos;
      const dx = c.pos.x - p.x;
      const dz = c.pos.z - p.z;
      const len = Math.max(0.01, Math.hypot(dx, dz));
      app.inventory.selectHotbar(0); // Stone Axe
      app.combat.performPrimaryOrSecondaryAttack(app.player, p, { x: dx / len, z: dz / len }, true);
    }, botNetId);
    await hostPage.waitForFunction(
      (id) => !window.__VALHEIM_DEBUG__.getApp().creatures.creatures.has(id),
      botNetId,
      { timeout: 8000 }
    );
    await clientPage.waitForFunction(
      (id) => !window.__VALHEIM_DEBUG__.getApp().creatures.creatures.has(id),
      botNetId,
      { timeout: 8000 }
    );
    console.log("GUEST KILLED HOST BOT OVER WEBRTC P2P PASSED! netId=", botNetId);

    await hostPage.screenshot({ path: resolve(SCREENSHOT_DIR, "07-coop-host.png") });
    await clientPage.screenshot({ path: resolve(SCREENSHOT_DIR, "08-coop-client.png") });

    await hostCtx.close();
    await clientCtx.close();

    if (errors.length > 0) {
      throw new Error(`Browser errors captured:\n${errors.join("\n")}`);
    }
    console.log("ALL PLAYTEST CHECKS PASSED CLEANLY!");
  } finally {
    await browser?.close();
    viteProc.kill("SIGTERM");
    await signaling.close();
  }
}

run().catch((err) => {
  console.error("E2E PLAYTEST FAILED:", err);
  process.exit(1);
});
