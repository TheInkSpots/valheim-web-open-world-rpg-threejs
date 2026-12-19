# Project Context: Valheim Web Edition

## 1. Overview
Open-world Norse survival RPG in the browser built with **Three.js r187** (`three/webgpu` + `three/tsl` with WebGL2 fallback), **Rapier3D** (`@dimforge/rapier3d-compat` v0.21.0), **Web Workers** for procedural terrain/biome generation, and **WebRTC DataChannels + Node.js (`ws`) signaling server** (with automatic WSS relay fallback) for up to 10-player co-op.

- **Package Manager:** `pnpm`
- **Dev Server:** Vite 6 (`src/main.ts`, `index.html`)
- **Static Production / GitHub Pages Output:** `docs/` (`vite build --outDir docs --base=./`)
- **Signaling Server:** `server/signalingServer.ts` (HTTP `200 OK` health check + WebSocket signaling, room roster, chat broadcast, and WSS state/event relay)

---

## 2. Repository Layout

```text
.
├── index.html                      # Entry HTML
├── package.json                    # Scripts & dependencies (pnpm)
├── tsconfig.json                   # TypeScript config (es2022)
├── vite.config.ts                  # Vite + wasm plugin config
├── docs/                           # Built static bundle for GitHub Pages
├── server/
│   └── signalingServer.ts          # Node.js HTTP + ws signaling, room roster, chat, WSS relay
├── src/
│   ├── main.ts                     # ValheimGameApp simulation loop, remote peer rigs, debug hooks
│   ├── style.css                   # Valheim-themed HUD, modals, chatbox, players board styles
│   ├── engine/
│   │   ├── AudioEngine.ts          # Procedural Web Audio SFX & bus mixer
│   │   ├── CameraRig.ts            # 3rd-person orbit camera, collision raycast, trauma shake, hit-stop
│   │   ├── InputManager.ts         # Pointer lock, unlocked drag orbit, buffered keyboard/mouse
│   │   ├── Renderer.ts             # Three.js WebGPU/WebGL2 renderer, sky/sun/moon/fog atmosphere
│   │   └── TextureFactory.ts       # Procedural PBR textures (wood, stone, terrain, smoke, water)
│   ├── gameplay/
│   │   ├── BossSystem.ts           # 6 Forsaken Bosses, Vegvisirs, altars, Forsaken Powers
│   │   ├── BuildingSystem.ts       # Snap-point building, BFS structural stability, chests, ships
│   │   ├── CombatSystem.ts         # Melee arcs, parry, bows, magic, floating damage numbers
│   │   ├── CreatureAI.ts           # Biome-tiered creatures, patrols, aggro, taming/stars
│   │   ├── InventoryAndCrafting.ts # 32-slot bag, hotbar, atomic crafting, chest transactions
│   │   ├── PlayerController.ts     # Articulated Viking rig, 3-food system, stamina/eitr, rested/wet/cold
│   │   └── StatsAndSkills.ts       # Skill XP curves, modifier stack, carry weight
│   ├── materials/
│   │   ├── FoliageMaterial.ts      # TSL wind-swaying foliage
│   │   ├── OceanMaterial.ts        # TSL Gerstner wave ocean shader
│   │   └── TerrainMaterial.ts      # TSL triplanar/biome terrain shader
│   ├── net/
│   │   ├── NetworkManager.ts       # Star-topology WebRTC + host migration + WSS fallback relay
│   │   ├── PacketCodec.ts          # Binary ArrayBuffer codec (<1200B MTU) for inputs/snapshots/events
│   │   └── SignalingClient.ts      # WebSocket client, ?ws= / localStorage URL resolution, chat/roster types
│   ├── persistence/
│   │   └── SaveManager.ts          # OPFS persistence + .vweb JSON export/import
│   ├── physics/
│   │   ├── CharacterPhysics.ts     # Rapier kinematic/dynamic capsule controller, swimming, slope step
│   │   ├── PhysicsWorld.ts         # Fixed-timestep (60 Hz) Rapier world wrapper
│   │   ├── PhysicsZoneStreamer.ts  # 64m terrain collider zone streaming
│   │   ├── ShipBuoyancy.ts         # 4-point Gerstner buoyancy + wind/sail/rudder propulsion
│   │   ├── SmokeSimulation.ts      # 3D voxel/sphere smoke particles + suffocation raycast
│   │   └── rapier.ts               # Rapier loader using @dimforge/rapier3d-compat
│   ├── shared/
│   │   ├── gameData.ts             # Biomes, items, recipes, build pieces, bosses, skills
│   │   ├── oceanCpu.ts             # CPU Gerstner wave height sampler (matches shader)
│   │   ├── oceanWaves.ts           # Shared Gerstner wave parameters
│   │   ├── prng.ts                 # Deterministic seeded PRNG & string hash
│   │   └── terrainMath.ts          # Deterministic 9-biome heightfield, rivers, Vegvisir/altar coords
│   ├── ui/
│   │   └── HudAndMenus.ts          # Title/co-op lobby, HUD, minimap/world map, Players Board, Chatroom
│   ├── workers/
│   │   └── terrain.worker.ts       # Off-thread terrain mesh & detail generation
│   └── world/
│       ├── TerrainEditor.ts        # Hoe/pickaxe heightmap deformation & ore carving
│       └── ZoneStreamer.ts         # 64m zone chunk lifecycle, LODs, trees, pickups, altars
└── tests/
    ├── e2e_playtest.mjs            # Playwright E2E: singleplayer, persistence, 2-tab co-op, chat, Players Board
    ├── network_codec.test.ts       # Binary codec, MTU splitting, signaling lifecycle, chat & relay tests
    ├── ocean_and_buoyancy.test.ts  # Gerstner wave & ship buoyancy tests
    ├── prng_and_terrain.test.ts    # 200-seed determinism, safe spawn, seam continuity
    ├── save_roundtrip.test.ts      # World/profile save roundtrip
    ├── structural_graph.test.ts    # Valheim BFS structural stability tests
    └── survival_and_rpg.test.ts    # Food, rested, skill XP, atomic crafting tests
```

---

## 3. Key Architecture & Recent Features

### Networking (`server/signalingServer.ts`, `src/net/*`)
- **Signaling URL Resolution:** `defaultSignalingUrl()` checks `?ws=` query parameter → `localStorage("valheim_signaling_url")` → `VITE_SIGNALING_URL` → `ws(s)://<host>/ws`. Automatically normalizes `https://` → `wss://` and `http://` → `ws://`.
- **WebRTC + Automatic WSS Fallback Relay:**
  - Direct WebRTC P2P uses `state-unreliable` (20 Hz binary snapshots/inputs) and `events-reliable` (ordered binary events).
  - When strict NAT/firewalls prevent direct WebRTC DataChannels from opening (common over the internet without a TURN server), `NetworkManager` automatically falls back to `RELAY_STATE` (10 Hz) and `RELAY_EVENT` over the active WSS signaling connection so players still see each other and sync buildings/combat.
- **Room Roster & Join/Leave Events:** Server broadcasts `ROOM_PLAYERS`, `PEER_JOINED`, and `PEER_LEFT` to all peers in the room.
- **Chatroom:** `CHAT_MSG` broadcasts to all peers in the room (`[T]` or `Enter` to focus chat, `Enter` to send, `Esc` to blur).

### Multiplayer UI & Visuals (`src/main.ts`, `src/ui/HudAndMenus.ts`)
- **Remote Viking Rigs:** Articulated horned Viking meshes with unique cape colors per `peerId`, slight spawn offsets around `(0, 4)` so players don't overlap, floating overhead nameplates + HP bars, and cyan dots on the circular Minimap and Full World Map (`M`).
- **Online Players Board (`[P]` or `👥 Online: N [P]` badge):** Lists all connected Vikings, Host badge, HP, coordinates, distance, transport mode (`WebRTC P2P` or `WSS Relay`), and a one-click **Copy Invite Link** (`?ws=...&room=...`).

---

## 4. Common Commands

```bash
# Install dependencies
pnpm i

# Typecheck & production build (dist/)
pnpm run build

# Run unit tests (Vitest, 6 files / 17 tests)
pnpm test

# Run Playwright E2E playtest (singleplayer + 2-tab co-op + chat + Players Board)
pnpm run playtest

# Build static GitHub Pages bundle into docs/
pnpm exec vite build --outDir docs --base=./

# Start local signaling server (bind loopback for Cloudflare Tunnel)
HOST=127.0.0.1 PORT=8080 pnpm run server

# Expose signaling server via Cloudflare Quick Tunnel (ignore local config.yml)
cloudflared tunnel --config /dev/null --url http://127.0.0.1:8080
```

---

## 5. Implementation Notes & Quirks
- **Rapier3D:** Uses `@dimforge/rapier3d-compat` in `src/physics/rapier.ts` because `@dimforge/rapier3d-simd` lacks an `exports` field in `package.json` under Vitest.
- **Cloudflare Quick Tunnel:** Always pass `--config /dev/null` if `~/.cloudflared/config.yml` exists, otherwise `cloudflared` loads the named-tunnel config and returns `404` for quick tunnel hostnames.
- **Tests & Ports:**
  - `tests/network_codec.test.ts` and `tests/e2e_playtest.mjs` bind local loopback sockets (`127.0.0.1`); `e2e_playtest.mjs` uses an ephemeral signaling port (`0`) and Vite port `5179` (`--strictPort`) to avoid colliding with a running dev/signaling server on `5173`/`8080`.
  - When updating `server/signalingServer.ts`, remember to restart `pnpm run server` locally so live tunnels pick up the new handlers.
