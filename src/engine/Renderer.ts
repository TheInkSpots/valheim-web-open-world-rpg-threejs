// WebGPU / WebGL2 Fallback Renderer, Sun/Shadow Rig, Sky Dome & Timer Loop (threejs-scene-setup & threejs-materials-lighting)
import * as THREE from "three/webgpu";
import { BiomeId } from "../shared/gameData";

export interface WeatherVisualState {
  timeOfDay01: number; // 0.0 = midnight, 0.25 = dawn, 0.5 = noon, 0.75 = dusk
  stormIntensity: number; // 0.15..1.0
  biome: BiomeId;
  inMistlands: boolean;
  hasWisplight: boolean;
}

export class GameRenderer {
  public renderer!: THREE.WebGPURenderer;
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public timer: THREE.Timer;
  public sunLight: THREE.DirectionalLight;
  public hemiLight: THREE.HemisphereLight;
  public fog: THREE.FogExp2;
  private skyMat: THREE.MeshBasicMaterial;
  private skyMesh: THREE.Mesh;
  private sunDisc: THREE.Mesh;
  private mistShell: THREE.Mesh;
  private shadowFrameCounter = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x8bb6d4);

    this.fog = new THREE.FogExp2(0x9abfd6, 0.0028);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(
      62,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.15,
      900
    );
    this.camera.position.set(0, 14, 18);

    this.timer = new THREE.Timer();
    this.timer.connect(document);

    this.hemiLight = new THREE.HemisphereLight(0xc9e4ff, 0x453b2c, 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.8);
    this.sunLight.position.set(35, 55, 25);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    const cam = this.sunLight.shadow.camera;
    cam.near = 2;
    cam.far = 160;
    cam.left = -45;
    cam.right = 45;
    cam.top = 45;
    cam.bottom = -45;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Sky dome & sun disc
    this.skyMat = new THREE.MeshBasicMaterial({
      color: 0x8bb6d4,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(720, 20, 12), this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.scene.add(this.skyMesh);

    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(18, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe49c, fog: false })
    );
    this.scene.add(this.sunDisc);

    // Mistlands atmospheric mist shell pushed outward when Wisplight is equipped
    this.mistShell = new THREE.Mesh(
      new THREE.SphereGeometry(18, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0x6f6894,
        transparent: true,
        opacity: 0.0,
        side: THREE.BackSide,
        depthWrite: false,
      })
    );
    this.scene.add(this.mistShell);

    window.addEventListener("resize", this.handleResize);
  }

  public async init(pixelRatioCap = 1.5): Promise<void> {
    this.renderer = new THREE.WebGPURenderer({
      canvas: this.canvas,
      antialias: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatioCap));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sunLight.shadow.autoUpdate = false;
    this.sunLight.shadow.needsUpdate = true;

    await this.renderer.init();

    // Expose renderer & scene for diagnostics / playtest probes
    Object.assign(window, { renderer: this.renderer, scene: this.scene });
  }

  public setPixelRatioCap(cap: number): void {
    if (!this.renderer) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.renderer) {
      this.renderer.setSize(w, h, false);
    }
  };

  public updateAtmosphere(
    playerPos: { x: number; y: number; z: number },
    vis: WeatherVisualState
  ): void {
    const angle = (vis.timeOfDay01 - 0.25) * Math.PI * 2;
    const sunY = Math.sin(angle);
    const sunX = Math.cos(angle);
    const sunZ = 0.35;

    const dirLen = Math.hypot(sunX, Math.max(0.18, sunY), sunZ);
    const lx = (sunX / dirLen) * 58;
    const ly = (Math.max(0.18, Math.abs(sunY) * 0.9) / dirLen) * 58;
    const lz = (sunZ / dirLen) * 58;

    // Snap shadow camera anchor to 2m grid to avoid sub-texel shimmer & cut shadow updates to 30Hz
    const snapX = Math.round(playerPos.x * 0.5) * 2;
    const snapY = Math.round(playerPos.y * 0.5) * 2;
    const snapZ = Math.round(playerPos.z * 0.5) * 2;
    this.sunLight.position.set(snapX + lx, snapY + ly, snapZ + lz);
    this.sunLight.target.position.set(snapX, snapY, snapZ);
    this.sunLight.target.updateMatrixWorld();
    if ((this.shadowFrameCounter++ & 1) === 0) {
      this.sunLight.shadow.needsUpdate = true;
    }

    this.skyMesh.position.set(playerPos.x, playerPos.y, playerPos.z);
    this.sunDisc.position.set(
      playerPos.x + sunX * 520,
      playerPos.y + sunY * 520,
      playerPos.z + 180
    );
    this.sunDisc.visible = sunY > -0.1;

    const dayFactor = Math.max(0, Math.min(1, (sunY + 0.15) / 0.55));
    const isNight = dayFactor < 0.25;

    let skyHex = isNight ? 0x162238 : 0x8bb6d4;
    let fogDensity = 0.0024 + vis.stormIntensity * 0.0018;

    if (vis.biome === BiomeId.Swamp) {
      skyHex = isNight ? 0x162119 : 0x4b5c48;
      fogDensity = 0.0085;
    } else if (vis.biome === BiomeId.Mountain || vis.biome === BiomeId.DeepNorth) {
      skyHex = isNight ? 0x1d2b3b : 0xb8cfdf;
      fogDensity = vis.biome === BiomeId.DeepNorth ? 0.0065 : 0.0038;
    } else if (vis.biome === BiomeId.Ashlands) {
      skyHex = 0x4a2118;
      fogDensity = 0.0062;
    } else if (vis.biome === BiomeId.Mistlands) {
      skyHex = 0x494266;
      fogDensity = vis.hasWisplight ? 0.0045 : 0.015;
    }

    this.skyMat.color.setHex(skyHex);
    (this.scene.background as THREE.Color).setHex(skyHex);
    this.fog.color.setHex(skyHex);
    this.fog.density = fogDensity;

    // Keep moonlit visibility playable at night while shifting warmth
    this.sunLight.intensity = isNight ? 0.85 : 2.85 - vis.stormIntensity * 0.9;
    this.sunLight.color.setHex(isNight ? 0x8cb3eb : sunY < 0.22 ? 0xffb370 : 0xfff1d6);
    this.hemiLight.intensity = isNight ? 0.72 : 1.15;

    this.mistShell.position.set(playerPos.x, playerPos.y + 1.5, playerPos.z);
    const mistScale = vis.hasWisplight ? 1.85 : 0.52;
    this.mistShell.scale.setScalar(mistScale);
    (this.mistShell.material as THREE.MeshBasicMaterial).opacity = vis.inMistlands
      ? vis.hasWisplight
        ? 0.14
        : 0.55
      : 0.0;
  }

  public startLoop(onFrame: (dt: number) => void): void {
    this.renderer.setAnimationLoop(() => {
      this.timer.update();
      const dt = Math.min(Math.max(this.timer.getDelta(), 0), 0.1);
      onFrame(dt);
      this.renderer.render(this.scene, this.camera);
    });
  }

  public stop(): void {
    this.renderer?.setAnimationLoop(null);
    this.timer.dispose();
    window.removeEventListener("resize", this.handleResize);
  }
}
