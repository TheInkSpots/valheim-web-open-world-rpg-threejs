// Shared GLB Model Cache, SkeletonUtils Cloner, Bone Sockets & AnimationMixer Driver
// Follows threejs-gltf-loading & threejs-materials-lighting skills (r187)
import * as THREE from "three/webgpu";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";

export interface CachedAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

const loader = new GLTFLoader();
const assetCache = new Map<string, Promise<CachedAsset | null>>();
let sharedHumanoidClipsPromise: Promise<THREE.AnimationClip[]> | null = null;
let sharedQuadrupedClipsPromise: Promise<THREE.AnimationClip[]> | null = null;

function canFetchInEnv(): boolean {
  return typeof window !== "undefined" && typeof fetch === "function";
}

function tuneLoadedScene(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        const std = m as THREE.MeshStandardMaterial;
        // Preserve Valheim crisp stylized look while keeping PBR lighting valid
        if (std.map) {
          std.map.colorSpace = THREE.SRGBColorSpace;
          std.map.magFilter = THREE.NearestFilter;
          std.map.minFilter = THREE.LinearMipmapLinearFilter;
          std.map.needsUpdate = true;
        }
      }
    }
  });
}

export function loadGlbAsset(url: string): Promise<CachedAsset | null> {
  if (!url || !canFetchInEnv()) return Promise.resolve(null);
  let p = assetCache.get(url);
  if (!p) {
    p = loader
      .loadAsync(url)
      .then((gltf: GLTF) => {
        tuneLoadedScene(gltf.scene);
        return { scene: gltf.scene, animations: gltf.animations || [] };
      })
      .catch(() => null);
    assetCache.set(url, p);
  }
  return p;
}

export async function cloneStaticGlb(url: string): Promise<THREE.Object3D | null> {
  const asset = await loadGlbAsset(url);
  if (!asset) return null;
  const clone = asset.scene.clone(true);
  clone.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return clone;
}

export function getSharedHumanoidClips(): Promise<THREE.AnimationClip[]> {
  if (!sharedHumanoidClipsPromise) {
    sharedHumanoidClipsPromise = loadGlbAsset("./assets/models/characters/viking.glb").then(
      (a) => a?.animations ?? []
    );
  }
  return sharedHumanoidClipsPromise;
}

export function getSharedQuadrupedClips(): Promise<THREE.AnimationClip[]> {
  if (!sharedQuadrupedClipsPromise) {
    sharedQuadrupedClipsPromise = loadGlbAsset("./assets/models/creatures/boar.glb").then(
      (a) => a?.animations ?? []
    );
  }
  return sharedQuadrupedClipsPromise;
}

export type SocketName = "rightHand" | "leftHand" | "head";

const SOCKET_BONE_CANDIDATES: Record<SocketName, string[]> = {
  rightHand: ["Hand.R", "Hand_R", "handslot.r", "hand.r", "RightHand"],
  leftHand: ["Hand.L", "Hand_L", "handslot.l", "hand.l", "LeftHand"],
  head: ["Head", "head"],
};

function findBone(root: THREE.Object3D, candidates: string[]): THREE.Object3D | null {
  for (const name of candidates) {
    const found = root.getObjectByName(name);
    if (found) return found;
  }
  const lower = candidates.map((c) => c.toLowerCase());
  let match: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (!match && lower.includes(obj.name.toLowerCase())) match = obj;
  });
  return match;
}

export class AnimatedCharacterRig {
  public root = new THREE.Group();
  public loaded = false;
  public mixer: THREE.AnimationMixer | null = null;

  private glbRoot: THREE.Object3D | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private currentLoco = "";
  private activeOneShot: THREE.AnimationAction | null = null;
  private oneShotRemaining = 0;
  private sockets = new Map<SocketName, THREE.Group>();
  private equippedPaths = new Map<SocketName, string>();
  private pendingEquip = new Map<SocketName, string>();
  private procPhase = Math.random() * Math.PI * 2;
  private procActionTimer = 0;
  private procActionKind: "none" | "attack" | "hit" | "death" = "none";
  private useGltfMode = true;
  private disposed = false;

  constructor(
    url: string,
    private fallbackGroup: THREE.Object3D | null,
    private options: {
      scale?: number;
      tintHex?: number;
      reuseHumanoidClips?: boolean;
    } = {}
  ) {
    void this.init(url);
  }

  private async init(url: string): Promise<void> {
    const asset = await loadGlbAsset(url);
    if (!asset || this.disposed) return;

    // SkeletonUtils.clone ensures every player/creature clone owns its own skeleton
    const cloned = SkeletonUtils.clone(asset.scene);
    const scale = this.options.scale ?? 1;
    if (scale !== 1) cloned.scale.setScalar(scale);

    if (this.options.tintHex !== undefined) {
      const tint = new THREE.Color(this.options.tintHex);
      cloned.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.material && !Array.isArray(mesh.material)) {
            const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
            if (mat.color) mat.color.lerp(tint, 0.28);
            mesh.material = mat;
          }
        }
      });
    }

    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    this.glbRoot = cloned;
    this.root.add(cloned);
    if (this.fallbackGroup) this.fallbackGroup.visible = false;

    // Bind bone sockets
    for (const sockName of ["rightHand", "leftHand", "head"] as SocketName[]) {
      const bone = findBone(cloned, SOCKET_BONE_CANDIDATES[sockName]);
      if (bone) {
        const g = new THREE.Group();
        g.name = `Socket_${sockName}`;
        bone.add(g);
        this.sockets.set(sockName, g);
      }
    }

    // Bind animations (native clips, or shared humanoid/quadruped clips if skeleton matches)
    let clips = asset.animations;
    if (clips.length === 0 && this.options.reuseHumanoidClips) {
      if (this.sockets.has("rightHand")) {
        clips = await getSharedHumanoidClips();
      } else {
        // Quadruped GLBs (deer, neck, eikthyr) share boar.glb bone naming where applicable
        const qClips = await getSharedQuadrupedClips();
        const boneNames = new Set<string>();
        cloned.traverse((o) => {
          if (o.name) boneNames.add(o.name);
        });
        if (qClips.some((c) => c.tracks.some((t) => boneNames.has(t.name.split(".")[0])))) {
          clips = qClips;
        }
      }
    }
    if (clips.length > 0 && !this.disposed) {
      this.mixer = new THREE.AnimationMixer(cloned);
      for (const clip of clips) {
        const action = this.mixer.clipAction(clip);
        this.actions.set(clip.name, action);
      }
      this.playLocomotion("Idle", 0.01);
    }

    this.loaded = true;
    this.setUseGltf(this.useGltfMode);

    // Apply any equipment requested before GLB finished loading
    for (const [sock, path] of this.pendingEquip.entries()) {
      void this.equipSocket(sock, path);
    }
    this.pendingEquip.clear();
  }

  public getSocket(socketName: SocketName): THREE.Group | undefined {
    return this.sockets.get(socketName);
  }

  public async equipSocket(socketName: SocketName, glbPath: string): Promise<void> {
    if (!this.loaded) {
      this.pendingEquip.set(socketName, glbPath);
      return;
    }
    if (this.equippedPaths.get(socketName) === glbPath) return;
    this.equippedPaths.set(socketName, glbPath);

    const sock = this.sockets.get(socketName);
    if (!sock) return;
    while (sock.children.length > 0) {
      sock.remove(sock.children[0]);
    }
    if (!glbPath) return;
    if (glbPath === "__torch__") {
      const torchGrp = new THREE.Group();
      const handle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.045, 0.72, 6),
        new THREE.MeshStandardMaterial({ color: 0x5c3c20, roughness: 0.9 })
      );
      handle.position.y = 0.28;
      torchGrp.add(handle);
      const wrap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.065, 0.055, 0.16, 6),
        new THREE.MeshStandardMaterial({ color: 0x2b1d14, roughness: 0.95 })
      );
      wrap.position.y = 0.62;
      torchGrp.add(wrap);
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.09, 0.24, 6),
        new THREE.MeshBasicMaterial({ color: 0xffa436 })
      );
      flame.position.y = 0.78;
      torchGrp.add(flame);
      const glow = new THREE.PointLight(0xff9638, 9.5, 16);
      glow.position.y = 0.85;
      torchGrp.add(glow);
      sock.add(torchGrp);
      return;
    }
    const mesh = await cloneStaticGlb(glbPath);
    if (!mesh || this.disposed) return;
    if (this.equippedPaths.get(socketName) !== glbPath) return;
    sock.add(mesh);
  }

  public playLocomotion(clipName: string, fadeSec = 0.16): void {
    if (!this.mixer) return;
    const resolved = this.actions.has(clipName)
      ? clipName
      : this.actions.has("Run") && clipName === "Sprint"
        ? "Run"
        : this.actions.has("Walk") && (clipName === "Run" || clipName === "Swim_Move")
          ? "Walk"
          : this.actions.has("Idle")
            ? "Idle"
            : "";
    if (!resolved || resolved === this.currentLoco) return;

    const next = this.actions.get(resolved)!;
    const prev = this.currentLoco ? this.actions.get(this.currentLoco) : undefined;
    next.enabled = true;
    next.setLoop(THREE.LoopRepeat, Infinity);
    next.reset().play();
    if (prev && prev !== next) {
      prev.crossFadeTo(next, fadeSec, false);
    }
    this.currentLoco = resolved;
  }

  public setUseGltf(useGltf: boolean): void {
    this.useGltfMode = useGltf;
    if (this.glbRoot) this.glbRoot.visible = useGltf;
    if (this.fallbackGroup) this.fallbackGroup.visible = !useGltf || !this.loaded;
  }

  public playOneShot(clipName: string, fadeSec = 0.08): void {
    const fallbackName =
      clipName === "Attack_Heavy" && !this.actions.has(clipName) ? "Attack_1" : clipName;
    const action = this.mixer ? this.actions.get(fallbackName) : undefined;
    if (!action) {
      // Procedural motion fallback for creatures/bosses lacking this clip
      if (clipName.startsWith("Attack")) {
        this.procActionKind = "attack";
        this.procActionTimer = 0.42;
      } else if (clipName.startsWith("Hit")) {
        this.procActionKind = "hit";
        this.procActionTimer = 0.38;
      } else if (clipName === "Death") {
        this.procActionKind = "death";
        this.procActionTimer = 1.2;
      }
      return;
    }
    action.reset();
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = clipName === "Death";
    action.enabled = true;
    action.setEffectiveWeight(1);
    action.play();
    if (this.activeOneShot && this.activeOneShot !== action) {
      this.activeOneShot.fadeOut(fadeSec);
    }
    const curLoco = this.currentLoco ? this.actions.get(this.currentLoco) : undefined;
    if (curLoco) {
      curLoco.crossFadeTo(action, fadeSec, false);
    }
    this.activeOneShot = action;
    this.oneShotRemaining = Math.max(0.18, action.getClip().duration - fadeSec);
  }

  public update(dt: number, speed: number, opts: {
    swimming?: boolean;
    sprinting?: boolean;
    sneaking?: boolean;
    blocking?: boolean;
    bowAiming?: boolean;
  } = {}): void {
    this.procPhase += dt * (speed > 0.35 ? 6.5 + Math.min(4.5, speed * 0.7) : 2.1);

    if (this.mixer) {
      if (this.activeOneShot) {
        this.oneShotRemaining -= dt;
        if (this.oneShotRemaining <= 0) {
          const curLoco = this.currentLoco ? this.actions.get(this.currentLoco) : undefined;
          if (curLoco) {
            curLoco.reset().play();
            this.activeOneShot.crossFadeTo(curLoco, 0.14, false);
          } else {
            this.activeOneShot.fadeOut(0.14);
          }
          this.activeOneShot = null;
        }
      } else {
        let desired = "Idle";
        if (opts.swimming) {
          desired = speed > 0.35 ? "Swim_Move" : "Swim_Idle";
        } else if (opts.bowAiming && this.actions.has("Bow_Draw")) {
          desired = "Bow_Draw";
        } else if (opts.blocking && this.actions.has("Block_Hold") && speed < 0.5) {
          desired = "Block_Hold";
        } else if (speed > 0.35) {
          if (opts.sneaking && this.actions.has("Sneak_Walk")) desired = "Sneak_Walk";
          else if (opts.sprinting || speed > 6.6) desired = "Sprint";
          else if (speed > 3.2) desired = "Run";
          else desired = "Walk";
        } else if (opts.sneaking && this.actions.has("Sneak_Idle")) {
          desired = "Sneak_Idle";
        }
        this.playLocomotion(desired, 0.16);
      }

      this.mixer.update(dt);
    }

    // Procedural locomotion & action accent for 0-clip / 2-clip rigs (matches Godot procedural_motion.gd)
    const hasWalkClip = this.actions.has("Walk") || this.actions.has("Run");
    if (this.procActionTimer > 0) {
      this.procActionTimer = Math.max(0, this.procActionTimer - dt);
      const t = this.procActionTimer;
      if (this.procActionKind === "attack") {
        const lunge = Math.sin((1 - t / 0.42) * Math.PI);
        this.root.position.set(0, lunge * 0.12, -lunge * 0.38);
        this.root.rotation.set(-lunge * 0.35, 0, 0);
      } else if (this.procActionKind === "hit") {
        this.root.position.set(0, 0, 0);
        this.root.rotation.set(0.24 * (t / 0.38), 0, Math.sin(t * 48) * 0.2);
      } else if (this.procActionKind === "death") {
        const p = 1 - t / 1.2;
        this.root.rotation.set(0, 0, Math.min(1, p * 1.4) * (Math.PI * 0.48));
        this.root.position.set(0, 0.25 * Math.min(1, p * 1.4), 0);
      }
      if (this.procActionTimer === 0 && this.procActionKind !== "death") {
        this.procActionKind = "none";
        this.root.position.set(0, 0, 0);
        this.root.rotation.set(0, 0, 0);
      }
    } else if (!hasWalkClip) {
      if (speed > 0.35) {
        const bob = Math.abs(Math.sin(this.procPhase)) * 0.11;
        const tilt = Math.sin(this.procPhase) * 0.08;
        this.root.position.set(0, bob, 0);
        this.root.rotation.set(0.05, 0, tilt);
      } else {
        this.root.position.set(0, Math.sin(this.procPhase) * 0.025, 0);
        this.root.rotation.set(0, 0, 0);
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.mixer?.stopAllAction();
    this.mixer = null;
    if (this.glbRoot) {
      this.root.remove(this.glbRoot);
      this.glbRoot = null;
    }
  }
}
