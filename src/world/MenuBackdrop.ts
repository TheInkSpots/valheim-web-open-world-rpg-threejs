// Live 3D Nordic Shoreline Campfire Diorama for Main Menu (matches Godot main_menu_backdrop.gd)
import * as THREE from "three/webgpu";
import { AnimatedCharacterRig, cloneStaticGlb } from "../engine/AssetLibrary";

export class MenuBackdrop {
  public group = new THREE.Group();
  private vikingRig: AnimatedCharacterRig | null = null;
  private fireLight: THREE.PointLight;
  private embers: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number; speed: number }> = [];
  private mouseOffset = { x: 0, y: 0 };
  private time = 0;

  constructor(private scene: THREE.Scene) {
    this.group.name = "MainMenuBackdrop";
    this.scene.add(this.group);

    // Shoreline meadow hill + distant snowy mountain backdrop
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x45583a, roughness: 0.92 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90, 24, 24), groundMat);
    ground.rotation.x = -Math.PI / 2;
    const posAttr = ground.geometry.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i); // maps to -z after rotation
      const z = -y;
      let h = 0.2 * Math.sin(x * 0.15) * Math.cos(z * 0.14);
      if (z < -6) h -= Math.min(2.6, (-z - 6) * 0.25); // fjord shoreline slope
      if (z < -20) h += Math.max(0, (-z - 20) * 0.55) + Math.sin(x * 0.14) * 2.5; // distant snow hill ridge
      posAttr.setZ(i, h);
    }
    ground.geometry.computeVertexNormals();
    ground.receiveShadow = true;
    this.group.add(ground);

    // Distant snow ridge cap
    const ridge = new THREE.Mesh(
      new THREE.ConeGeometry(16, 12, 7),
      new THREE.MeshStandardMaterial({ color: 0xb8cad8, roughness: 0.88 })
    );
    ridge.position.set(-10, 4.5, -34);
    this.group.add(ridge);

    const ridge2 = new THREE.Mesh(
      new THREE.ConeGeometry(20, 14, 7),
      new THREE.MeshStandardMaterial({ color: 0xc8d8e6, roughness: 0.88 })
    );
    ridge2.position.set(14, 5.2, -38);
    this.group.add(ridge2);

    // Fjord water plane
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(110, 32),
      new THREE.MeshStandardMaterial({ color: 0x2a5473, roughness: 0.25, metalness: 0.15 })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, -0.65, -16);
    this.group.add(water);

    // Campfire stones & warm flickering firelight
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x5c6066, roughness: 0.88 });
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), stoneMat);
      st.position.set(Math.cos(ang) * 0.72, 0.12, Math.sin(ang) * 0.72);
      st.castShadow = true;
      this.group.add(st);
    }
    const flameCore = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 0.75, 6),
      new THREE.MeshBasicMaterial({ color: 0xff8b24 })
    );
    flameCore.position.set(0, 0.36, 0);
    this.group.add(flameCore);

    this.fireLight = new THREE.PointLight(0xff8e32, 8.5, 22);
    this.fireLight.position.set(0, 1.15, 0);
    this.group.add(this.fireLight);

    // Rising glowing ember sparks
    const emberGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
    const emberMat = new THREE.MeshBasicMaterial({ color: 0xffc34d });
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(emberGeo, emberMat);
      const bx = (Math.random() - 0.5) * 0.5;
      const bz = (Math.random() - 0.5) * 0.5;
      m.position.set(bx, 0.4 + Math.random() * 2.5, bz);
      this.group.add(m);
      this.embers.push({ mesh: m, baseX: bx, baseZ: bz, phase: Math.random() * Math.PI * 2, speed: 0.55 + Math.random() * 0.5 });
    }

    // Hero Viking standing beside the campfire (viking.glb)
    const fallback = new THREE.Group();
    const rig = new AnimatedCharacterRig("./assets/models/characters/viking.glb", fallback);
    rig.root.position.set(-1.7, 0.05, 0.4);
    rig.root.rotation.y = Math.PI * 0.65;
    void rig.equipSocket("rightHand", "./assets/models/weapons/weapon_axe.glb");
    void rig.equipSocket("leftHand", "./assets/models/weapons/shield_round.glb");
    this.group.add(rig.root);
    this.vikingRig = rig;

    // Pine trees framing the vista + beached Karve ship on shoreline
    const treePositions: Array<[number, number, number]> = [
      [-6.5, 0, -4.5],
      [-9.0, 0, -1.5],
      [6.8, 0, -5.0],
      [9.5, 0, -1.0],
      [-3.5, 0, -8.2],
    ];
    for (const [tx, ty, tz] of treePositions) {
      void cloneStaticGlb("./assets/models/world/trees/pine_tree.glb").then((glb) => {
        if (!glb || !this.group.parent) return;
        glb.position.set(tx, ty, tz);
        glb.rotation.y = (tx * 1.7) % 6.28;
        glb.scale.setScalar(0.95 + (Math.abs(tx) % 3) * 0.15);
        this.group.add(glb);
      });
    }

    void cloneStaticGlb("./assets/models/world/ships/ship_karve.glb").then((glb) => {
      if (!glb || !this.group.parent) return;
      glb.position.set(4.5, -0.35, -7.2);
      glb.rotation.set(0.06, -0.85, 0.08);
      this.group.add(glb);
    });
  }

  public setMouseOffset(nx: number, ny: number): void {
    this.mouseOffset.x = nx;
    this.mouseOffset.y = ny;
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): void {
    this.time += dt;
    this.vikingRig?.update(dt, 0);
    this.fireLight.intensity = 7.5 + Math.sin(this.time * 9.3) * 1.3 + Math.sin(this.time * 17.1) * 0.6;

    for (const e of this.embers) {
      const y = ((this.time * e.speed + e.phase) % 2.8) + 0.35;
      e.mesh.position.set(
        e.baseX + Math.sin(this.time * 2.1 + e.phase) * 0.25,
        y,
        e.baseZ + Math.cos(this.time * 1.8 + e.phase) * 0.25
      );
    }

    // Subtle Nordic cinematic mouse parallax around the campfire
    const targetX = 0.2 + this.mouseOffset.x * 0.85;
    const targetY = 2.45 - this.mouseOffset.y * 0.35;
    const targetZ = 6.2;
    camera.position.lerp(new THREE.Vector3(targetX, targetY, targetZ), Math.min(1, dt * 4));
    camera.lookAt(0.0, 1.15, -2.5);
  }

  public dispose(): void {
    this.vikingRig?.dispose();
    this.vikingRig = null;
    this.scene.remove(this.group);
  }
}
