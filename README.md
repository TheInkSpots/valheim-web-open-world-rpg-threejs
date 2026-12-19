# valheim-web-open-world-rpg-threejs
# Game Design Document: Valheim Web Edition
Demo: https://theinkspots.github.io/valheim-web-open-world-rpg-threejs

**Document Version:** 2.0 (Custom WebGPU Stack Revision)

**Genre:** Third-Person Open-World Survival / Action-RPG

**Target Platform:** Web Browser (Desktop HTML5 / WebAssembly / WebGPU with WebGL 2 Fallback)

**Core Tech Stack:** Three.js (`WebGPURenderer` & TSL), Rapier3D (`@dimforge/rapier3d-simd`), WebRTC DataChannels, Node.js Signaling Server

**Player Count:** 1–10 Players (Co-op PVE with Optional PVP Toggle)

---

## 1. Executive Summary & Design Pillars

**High Concept:** Players take on the role of battle-slain Vikings transported to Valheim, the tenth Norse world—a brutal, procedurally generated purgatory. Starting with nothing, up to ten players must forage, hunt, build fortified settlements, sail across treacherous seas, and defeat eight ancient Forsaken bosses to prove their worth to Odin.

### Core Design Pillars

1. **Brutal yet Fair Survival:** Players do not starve to death; instead, nutrition empowers them. Preparation (food, rested buffs, proper gear) determines survival in harsher biomes.
2. **Tactile Action Combat:** Deliberate stamina management, directional blocking, timed parries, and damage-type weaknesses reward skill over button-mashing.
3. **Expressive, Physics-Driven Building:** Structural integrity mechanics force players to engineer realistic timber, stone, and marble structures while managing indoor smoke ventilation.
4. **Zero-Install, High-FPS Web Multiplayer:** Instant browser-based entry via shareable room links powered by a lightweight Node.js signaling server and direct WebRTC peer connections, pairing low-resolution stylized art with WebGPU compute pipelines for native-grade frame rates.

### Core Gameplay Loop

1. **Explore & Gather:** Venture into the current tier's biome to harvest wood, ore, hides, and food ingredients.
2. **Build & Craft:** Return to base (by foot or boat) to smelt metals, cook higher-tier meals, upgrade workbenches, and fortify shelters.
3. **Prepare & Summon:** Locate the biome's Vegvisir (runestone) to reveal the boss altar, gather summoning offerings, and challenge the biome's Forsaken boss.
4. **Ascend:** Hang the boss trophy at the central Sacrificial Stones to unlock a new Forsaken Power and use the boss's key drop to unlock progression into the next biome.

---

## 2. World Generation & Biomes

### Procedural World Architecture

Upon world creation, the host inputs or generates an alphanumeric **World Seed** (64-bit integer hash). The world is a circular disc (~10,000m radius) surrounded by an endless waterfall edge.

* **Deterministic Noise Stacking:** Generated off the main thread in a **Web Worker** using deterministic Simplex/Perlin noise octaves layered with radial distance gradients from the world center `(0, 0)`. Terrain heightmaps are passed back via `Transferable` `Float32Array` buffers to simultaneously build Three.js chunk meshes and Rapier3D heightfield colliders.
* **Radial Difficulty Scaling:** The center always spawns the **Meadows** and the central **Sacrificial Stones**. Difficulty radiates outward—early biomes cluster near the center, while late-game biomes (Mistlands, Ashlands, Deep North) generate at the outer edges and polar caps.
* **Day/Night & Weather Cycle:** A full day lasts **30 real-time minutes** (21 minutes day, 9 minutes night). Nighttime drops ambient temperature (inflicting the *Cold* debuff without fire/frost resistance) and spawns stronger, starred enemy variants. Weather states (Clear, Rain, Thunderstorm, Fog, Snowstorm, Ash Rain) dynamically affect visibility, fire extinguishing, and ocean wave height.

### Biome Progression Matrix

| Tier | Biome | Primary Resources | Signature Threats | Environmental Hazards | Boss |
| --- | --- | --- | --- | --- | --- |
| **1** | **Meadows** | Wood, Flint, Leather, Berries, Honey | Greylings, Boars, Necks | Rain (Wet debuff) | **Eikthyr** |
| **2** | **Black Forest** | Core Wood, Copper, Tin, Thistle | Greydwarves, Trolls, Skeletons | Dense canopy, Burial Chambers | **The Elder** |
| **3** | **Swamps** | Iron (Sunken Crypts), Ancient Bark, Entrails | Draugr, Blobs, Wraiths, Abominations | Perpetual Rain, Deep Water, Poison | **Bonemass** |
| **4** | **Mountains** | Silver, Obsidian, Wolf Pelts, Freeze Glands | Wolves, Drakes, Stone Golems, Fenrings | Freezing Cold (requires Frost resist) | **Moder** |
| **5** | **Plains** | Black Metal, Barley, Flax, Tar, Cloudberries | Fulings, Deathsquitos, Lox, Growths | High damage output, Tar pits | **Yagluth** |
| **—** | **Oceans** | Chitin (Leviathans), Serpent Meat/Scales | Sea Serpents | High waves, Storm winds, Drowning | *None* |
| **6** | **Mistlands** | Black Marble, Yggdrasil Wood, Soft Tissue, Sap | Seekers, Gjalls, Ticks, Dvergr (Neutral) | Dense impenetrable Mist (requires Wisplight) | **The Queen** |
| **7** | **Ashlands** | Flametal, Ashwood, Grausten, Gemstones | Charred, Morgen, Asksvin, Valkyries | Boiling water, Lava lakes, Cinder rain | **Fader** |
| **8** | **Deep North** | Frost-forged Alloys, Ancient Ice, Polar Pelts | Frost Giants, Ice Wraiths, Polar Beasts | Extreme Blizzard, Blinding Whiteouts | **The Frost Sovereign** |

---

## 3. Core Gameplay Mechanics

### 3.1 Character & Survival Resources

Players manage three primary dynamic pools, all governed by the **Nutrition System**:

* **Health (Red Bar):** Base 25 HP. Depleted by enemy attacks, status effects (Poison, Burning), and fall damage (scales exponentially past 4 meters). Reaching 0 HP results in death, dropping a Gravestone containing all inventory items.
* **Stamina (Yellow Bar):** Base 50 Stamina. Consumed by sprinting, jumping, swimming, dodging, blocking, swinging weapons, mining, and chopping. Regenerates rapidly when resting; pauses during active exertion.
* **Eitr (Purple Bar):** Base 0 Eitr. Unlocked in the Mistlands via specialized Eitr-infused foods and armor. Consumed exclusively by magic staves (Elemental and Blood magic).

#### The 3-Slot Food System

* Players can have up to **three different foods** active simultaneously (duplicate foods cannot be stacked).
* Each food grants a flat bonus to **Max Health**, **Max Stamina**, and/or **Max Eitr**, plus a flat **HP/sec regeneration rate** and a duration (10 to 30 minutes).
* As a food's timer decays below 50%, its maximum stat bonuses gradually diminish until the player eats again.
* **Food Archetypes:**
* *Health-focused* (Meats, Stews) for front-line tanks.
* *Stamina-focused* (Breads, Pies, Jams, Salads) for archers, builders, and gatherers.
* *Eitr-focused* (Seeker Aspic, Stuffed Mushrooms, Marinated Greens) for mages.



#### Status Effects & Comfort

* **Rested Buff:** Gained by sitting near a fire under shelter. Duration scales with the shelter's **Comfort Level** (increased by beds, rugs, banners, tables, and hearths). Grants +50% Health Regen, +100% Stamina Regen, +100% Eitr Regen, and +50% Skill XP gain.
* **Wet / Cold / Freezing:** Severely penalize stamina and health regeneration; Freezing deals continuous damage over time.

---

### 3.2 Skill Progression System

Valheim uses an organic "learn by doing" system. Every skill scales from **Level 0 to Level 100**.

* **Weapon Skills:** Swords, Axes, Clubs, Knives, Polearms, Spears, Bows, Crossbows, Unarmed, Elemental Magic, Blood Magic.
* *Scaling:* Higher levels increase damage output (up to ~130% at level 100) and reduce stamina/Eitr cost per attack (up to -33%). Bows also draw significantly faster.


* **Utility & Movement Skills:**
* **Running:** Reduces sprint stamina drain and increases sprint speed.
* **Jumping:** Increases jump height and reduces stamina cost.
* **Sneaking:** Reduces detection radius and crouch-walk stamina drain.
* **Swimming:** Reduces swim stamina drain.
* **Blocking:** Increases block armor value (up to +50% at level 100).
* **Wood Cutting & Pickaxes:** Increases damage to trees/rocks and reduces stamina cost.


* **Death Penalty:** Upon death, the player loses **5% of their current level** across all skills. A 10-minute *No Skill Drain* buff is applied upon respawn to prevent death-spiral cascades during corpse runs.

---

### 3.3 Combat System & PvP

Combat is third-person, stamina-driven, and physics-collided using Rapier3D shape-casts and sensor colliders along weapon swing arcs.

* **Weapon Classes & Attacks:**
* **One-Handed (Swords, Axes, Maces, Knives, Spears):** Paired with shields. Feature a 3-hit primary combo (3rd hit deals 2x damage) and a specialized secondary attack (e.g., Spear throw, Sword thrust, Knife leap).
* **Two-Handed (Battleaxes, Atgeirs, Sledges, Greatswords):** High cleave, wide knockback, and AoE ground slams, at the cost of slower wind-ups.
* **Ranged (Bows, Crossbows):** Bows use projectile gravity arcs and charge-to-aim stamina drain; Crossbows have flat trajectories, high pierce/knockback, and fixed reload times.
* **Magic (Elemental & Blood Staves):** Fireball AoE, Frost bolts, Protective Bubbles (Blood Magic shields), and Skeleton Summoning.


* **Defense & Stagger Mechanics:**
* **Blocking:** Holds a shield/weapon up. Absorbs damage up to the item's *Block Armor*. Excess damage fills the player's Stagger meter.
* **Parrying:** Raising a buckler or round shield within a **0.25-second window** before impact deflects the blow, multiplies Block Armor by the shield's *Parry Bonus* (1.5x–2.5x), and **Staggers** the attacker, causing them to take **2x critical damage** for 1.5 seconds.
* **Dodge Roll:** Consumes stamina to grant brief invulnerability frames (i-frames) against melee and projectile hits.


* **Damage Types & Resistances:** Physical (Blunt, Slash, Pierce) and Elemental (Fire, Frost, Lightning, Poison, Spirit). Enemies have distinct weaknesses (e.g., Skeletons/Blobs are weak to Blunt; Trolls are weak to Pierce).
* **Optional PvP:** Disabled by default. Players can toggle a **Crossed Swords (PvP) flag** in their inventory screen. Damage between players is only registered if **both** the attacker and the target have PvP enabled, preventing griefing while allowing consensual duels and arena tournaments.

---

### 3.4 Building & Structural Integrity

* **Piece-Based Snapping:** Players equip a Hammer to place walls, floors, roofs, beams, and furniture. Pieces snap to contextual edge/corner sockets with 16-step rotation (22.5° increments) using Rapier3D raycasts against snap-point volumes.
* **Crafting Station Radius:** Building requires an active Workbench, Stonecutter, or Black Forge within a 20m radius.
* **Structural Support Graph:** Every placed piece calculates its distance (in connected pieces) from a **Grounded Foundation** (Blue).
* Color-coded feedback on hover: **Blue** (Grounded) $\rightarrow$ **Green** (Strong) $\rightarrow$ **Yellow** $\rightarrow$ **Orange** $\rightarrow$ **Dark Red** (Critical; placing another piece causes structural collapse).
* Material tiers determine max reach: Wood is weakest, scaling up through Core Wood, Stone, Wood-Iron Beams, and Black Marble / Grausten.


* **Smoke Simulation:** Campfires and hearths emit rising low-cost buoyant spheres tracked in Rapier3D (with lightweight collision layers). If trapped indoors without a chimney or roof vent, smoke accumulates, suffocating players and extinguishing the fire.

---

### 3.5 Sailing & Naval Navigation

Oceans separate continents, making shipbuilding essential for transporting heavy ores (which cannot be carried through standard Portals).

* **Wind Mechanics:** A HUD compass displays wind direction.
* *Full Sail (3 Chevrons):* Maximum speed when sailing with or perpendicular to the wind.
* *Tacking / Paddling (1 Chevron):* Required when sailing directly into a dead-zone headwind (within 45° of wind origin).


* **Buoyancy Physics:** Each vessel uses multi-point buoyancy probes querying the shared Gerstner wave height function (synced between CPU physics in Rapier3D and the GPU ocean shader in TSL), applying upward impulses and hydrodynamic drag directly to the ship's Rapier `RigidBody`.
* **Vessel Progression:**
1. **Raft:** Early-game emergency transport; slow, low HP, no storage.
2. **Karve:** Agile Bronze-Age exploration vessel; 4 cargo slots, responsive turning.
3. **Longship:** Iron-Age heavy transport; high speed, high HP, 18 cargo slots, seats up to 10 Vikings.
4. **Drakkar:** Ashlands-tier war vessel; massive hull integrity, resistant to boiling waters, 32 cargo slots.



---

## 4. Progression & Boss Encounters

### Summoning & Forsaken Powers

Each of the eight bosses resides at a unique procedural **Forsaken Altar** within its respective biome. Players must place specific tribute items on the altar to summon the boss.

* **Trophy & Central Altar Loop:** Defeating a boss drops a unique progression item (unlocking the next biome's tech) and a **Boss Trophy**. Players bring the Trophy back to the **Sacrificial Stones** at the world origin and hang it on its corresponding hook.
* **Forsaken Powers:** Interacting with a hung trophy equips that boss's active power.
* **Activation:** Press `F` to trigger a 5-minute buff affecting the caster and all nearby allies within 10 meters.
* **Cooldown:** 20-minute cooldown (shared across the player).
* **Constraint:** Each player may only carry **one** Forsaken Power at a time. Switching powers requires returning to the Sacrificial Stones.



### The Eight Forsaken Bosses

| # | Boss | Biome | Summoning Offering | Progression Unlock | Forsaken Power (Active Buff) |
| --- | --- | --- | --- | --- | --- |
| 1 | **Eikthyr** | Meadows | 2x Deer Trophy | Hard Antler (Antler Pickaxe) | -60% Sprint & Jump stamina cost |
| 2 | **The Elder** | Black Forest | 3x Ancient Seed | Swamp Key (Opens Sunken Crypts) | +60% Wood-chopping speed |
| 3 | **Bonemass** | Swamps | 10x Withered Bone | Wishbone (Detects buried Silver) | Resistance to Blunt, Slash, and Pierce damage |
| 4 | **Moder** | Mountains | 3x Dragon Egg | Dragon Tears (Artisan Table) | Guaranteed tailwind while sailing |
| 5 | **Yagluth** | Plains | 5x Fuling Totem | Torn Spirit (Wisplight for Mistlands) | Resistance to Fire, Frost, and Lightning |
| 6 | **The Queen** | Mistlands | Sealbreaker (Dungeon Key) | Queen Drop (Ashlands Ship Prep) | Faster mining speed & +100% Eitr regen |
| 7 | **Fader** | Ashlands | 3x Fader's Bell | Ashlands Relic (Deep North Prep) | +300 Carry Weight & +10% Movement Speed |
| 8 | **The Frost Sovereign** | Deep North | 3x Jotunn Heart | Crown of Valheim (Endgame Prestige) | Immunity to Freezing & +25% Melee/Magic Damage |

---

## 5. Art Direction & Audio Design (WebGPU-Optimized)

### Visual Identity: Low-Res Stylized 3D + Modern Lighting

Valheim's signature aesthetic—low-poly geometry paired with crisp, unfiltered pixel-art textures and rich atmospheric lighting—pairs exceptionally well with **Three.js `WebGPURenderer`** and **TSL (Three.js Shading Language)**.

* **Texture Pipeline:** All diffuse/albedo textures are capped at **128x128 or 256x256** using Nearest-Neighbor filtering (`THREE.NearestFilter`, mipmaps disabled or sharply biased) compressed via **KTX2 / Basis Universal** for instant GPU upload and minimal VRAM footprint.
* **TSL Node Materials & Shaders:** All custom shaders (animated wind-swaying foliage, Gerstner ocean waves with foam, biome terrain splatting, Mistlands volumetric fog shells, and Ashlands embers) are authored in **TSL (`three/tsl`)** using `MeshStandardNodeMaterial`, automatically compiling to **WGSL** on WebGPU browsers and **GLSL** on the WebGL 2 fallback.
* **Single-Pass Post-Processing (`RenderPipeline`):** Uses Three.js's node-based `RenderPipeline` with **Multiple Render Targets (MRT)** to output scene color, normals, and depth in a single geometry pass—driving stylized bloom, atmospheric height fog, sun shafts, and ACES filmic tone mapping without the multi-pass overhead of legacy `EffectComposer`.

### Audio Design

* **Web Audio API Engine:** Built on Three.js `AudioListener` and `PositionalAudio` (HRTF panning model) for 3D spatial cues (wind howling, trees creaking before falling, distant Troll footsteps, ocean waves).
* **Dynamic Music & Compression:** Seamless gain-node crossfading between biome exploration tracks, sailing shanties, and boss themes. Assets are encoded in **Opus / Ogg Vorbis** (mono for 3D SFX, stereo for music) and streamed on demand.

---

## 6. Technical Architecture: Three.js, WebGPU, Rapier & WebRTC

### 6.1 Rendering & GPU Compute (`Three.js` + `WebGPU`)

* **Renderer Initialization:** Imports exclusively from `three/webgpu` and initializes `THREE.WebGPURenderer` asynchronously (`await renderer.init()`). Automatically falls back to the built-in WebGL 2 backend on unsupported browsers while sharing the exact same scene graph and TSL materials.
* **Draw Call Reduction:**
* **`THREE.BatchedMesh` & `THREE.InstancedMesh`:** All static environment props (trees, rocks, bushes, grass blades) and player-built modular pieces are grouped into `BatchedMesh` / `InstancedMesh` containers, keeping total draw calls under 150 per frame.
* **WebGPU Compute Shaders:** Leverages WebGPU compute pipelines via TSL to perform **GPU-driven frustum culling**, grass blade wind simulation, weather particles (rain, snow, ash), and campfire/torch particle systems directly on the GPU without CPU readback overhead.



### 6.2 Physics Engine (`Rapier3D` WASM + SIMD)

* **Package & Threading:** Uses **`@dimforge/rapier3d-simd`** (SIMD-accelerated WebAssembly build) running at a fixed **60Hz physics tick** decoupled from the render loop. Falls back to standard `@dimforge/rapier3d-compat` if WASM SIMD is unavailable.
* **Key Physics Features Utilized:**
* **Dynamic BVH & Persistent Islands:** Takes advantage of Rapier's unified dynamic BVH (broad-phase + ray/shape queries) and persistent simulation islands to maintain high performance across large worlds with hundreds of player-built structures and falling logs.
* **Character Movement:** Uses Rapier's built-in `KinematicCharacterController` with auto-stepping, slope limits, and ground snapping for responsive Viking traversal across uneven terrain and stairs.
* **Terrain & Destruction:** Terrain chunks use `ColliderDesc.heightfield()`, while destructible ore veins (Copper, Silver, Black Marble) and diggable terrain pits leverage Rapier's native **`Voxels` collider** (`ColliderDesc.voxels`) for low-memory, ghost-collision-free excavation.
* **Falling Trees:** Chopped trees swap from fixed colliders to dynamic `RigidBody` logs with impulse physics, enabling Valheim's iconic chain-reaction tree-felling hazards.



### 6.3 Multiplayer Architecture (`WebRTC` + `Node.js` Signaling Server)

To deliver a zero-server-hosting-cost, low-latency 10-player experience in the browser, multiplayer uses a **Host-Authoritative Star Topology** over **WebRTC DataChannels**.

```
[Peer 2..10 Browsers] <==== WebRTC DataChannels (UDP/SCTP) ====> [Host Browser (Authoritative Sim)]
          \                                                                /
           \--------- WebSocket (WSS) SDP/ICE Signaling -----------------/
                                         |
                           [Node.js Signaling Server]

```

* **Node.js Signaling Server:**
* Built with **Node.js + TypeScript + `ws` (or `uWebSockets.js`)** behind TLS (WSS).
* **Responsibilities:** Room creation & 6-character join codes (e.g., `play.valheimweb.gg/join/ODIN-742`), peer discovery, relaying **SDP Offers/Answers** and **ICE Candidates**, and issuing time-limited **STUN/TURN credentials** (e.g., Cloudflare Calls / Coturn) for players behind symmetric NATs or strict corporate firewalls.
* **Zero Game-State Load:** Once WebRTC connections are established, gameplay traffic flows directly peer-to-host; the Node.js server only maintains lightweight heartbeats and handles host-migration handoffs if the host disconnects.


* **Dual `RTCDataChannel` Transport:**
1. **`state-unreliable` (`ordered: false, maxRetransmits: 0`):** Transmits high-frequency (20Hz) binary-packed `ArrayBuffer` snapshots (player transforms, animations, ship velocity, projectiles) using delta compression and quantization. Prevents head-of-line blocking.
2. **`events-reliable` (`ordered: true`):** Transmits critical state changes (building piece placement/destruction, chest inventory transactions, boss summoning, crafting, chat, PvP flag toggles).


* **Zone-Based Relevance (ZDO Pattern):**
* The world is divided into **64m x 64m Zones**. The Host only streams entity updates within a 3x3 zone grid around each connected peer.
* **Client-Side Prediction & Reconciliation:** Local players simulate movement and Rapier character collisions immediately, reconciling against Host snapshots to mask WebRTC round-trip latency.



### 6.4 Persistence & Asset Streaming

* **Memory Budget:** Target **less than 750 MB RAM** in the browser tab to avoid WASM heap fragmentation and OOM crashes.
* **Delta-Only World Saves:** Because terrain and base flora are deterministically generated from the World Seed, saves only store **world deltas** (terrain edits, chopped trees, placed building pieces, chest inventories, boss trophies).
* **Client Storage (`IndexedDB` + OPFS):** Host world saves and local Viking character profiles are stored in the browser's **Origin Private File System (OPFS)** / **IndexedDB** as compressed binary chunks, with one-click `.vweb` file export/import for manual backups or transferring host ownership.
* **Progressive Asset Streaming:**
* **Initial Boot Bundle:** Core JS/TypeScript bundle + Rapier WASM + UI + Meadows glTF/Draco/KTX2 assets kept under **30 MB** (Brotli-compressed) for a sub-8-second load.
* **Lazy Biome Bundles:** Assets for Swamps, Mountains, Plains, Mistlands, Ashlands, and Deep North are hosted on a CDN as discrete glTF/KTX2 asset manifests and fetched asynchronously via `fetch()` + `Cache API` when a player nears a biome boundary.



---

## 7. UI/UX & Web Controls

### HUD Layout (Minimalist & Diegetic)

Rendered via a lightweight DOM/CSS overlay (e.g., Preact/SolidJS or Vanilla HTML/CSS) decoupled from the Three.js canvas for crisp typography and zero canvas text-rendering overhead.

* **Bottom-Left:** Health bar (dynamic width scaling with max HP), Stamina bar (fades when full), Eitr bar (hidden until Eitr is greater than 0), and the 3 active Food slot timers.
* **Top-Left:** 8-slot Hotbar (`1`–`8`) for quick-swapping weapons, tools, and shields.
* **Top-Right:** Circular Minimap (fog-of-war canvas, wind direction arrow, active status effect icons, and Forsaken Power cooldown radial).
* **Center-Screen:** Contextual interaction prompt (`[E] Open Chest`, `[E] Pick Raspberries`), reticle/bow draw tension circle, and enemy floating HP/stagger bars.

### Browser-Specific UX Handling

* **Pointer Lock API:** Clicking the canvas engages HTML5 Pointer Lock for third-person mouse-look. Pressing `Tab` (Inventory) or `Esc` (Pause) cleanly releases the cursor. Includes a clean reconnect overlay if the browser forcibly breaks Pointer Lock.
* **Default Controls:**
* `WASD`: Move | `Shift`: Sprint | `Space`: Jump | `Ctrl`: Sneak
* `Left-Click`: Primary Attack / Place Piece | `Right-Click`: Block / Parry / Dismantle (with Hammer)
* `Middle-Click`: Secondary Weapon Attack | `Block + Space`: Dodge Roll
* `E`: Interact | `F`: Activate Forsaken Power | `M`: World Map | `Tab`: Inventory & Crafting



---

## 8. Production Roadmap & Milestones

| Phase | Milestone | Key Deliverables |
| --- | --- | --- |
| **Phase 1** | **WebGPU, Rapier & WebRTC Core** | Three.js `WebGPURenderer` + TSL setup, Web Worker seed terrain + Rapier3D heightfields, Node.js signaling server, WebRTC 10-player star-topology sync, Pointer Lock `KinematicCharacterController`. |
| **Phase 2** | **Vertical Slice (Meadows)** | Gathering, falling-tree Rapier physics, 3-slot food system, wood building with structural integrity graph, melee/bow combat, Eikthyr boss fight, OPFS/IndexedDB delta save/load. |
| **Phase 3** | **Early Progression & Sailing** | Black Forest & Swamps biomes, smelting/forging, Raft/Karve/Longship Rapier buoyancy + TSL Gerstner ocean waves, Portal mechanics, Rapier `Voxels` ore-vein mining. |
| **Phase 4** | **Mid-to-Late Biomes & Magic** | Mountains, Plains, and Mistlands biomes; stone/marble building; Eitr & Magic system; GPU compute foliage/weather particles; CDN lazy-loading of biome glTF/KTX2 packs. |
| **Phase 5** | **Endgame, Polish & Launch** | Ashlands & Deep North biomes, Fader & Frost Sovereign encounters, WebGL 2 fallback parity audit, TURN/host-migration stress testing, WASM memory profiling, and public web launch. |
