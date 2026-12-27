import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SoundEngine } from '../audio/SoundEngine';
import { ARENA_HEIGHT, ARENA_WIDTH, type GameEngine } from './gameEngine';
import { createPbrLibrary, type SkybrinkPbrLibrary } from './pbrTextures';
import type { EnemyEntity, FighterState, Platform } from './types';

// Bridge 1280x720 simulation coordinates cleanly into 3D world space (Y-up, centered at origin)
const PX_PER_UNIT = 40;
function toWorldX(px: number): number {
  return (px - ARENA_WIDTH * 0.5) / PX_PER_UNIT;
}
function toWorldY(py: number): number {
  return (ARENA_HEIGHT * 0.5 - py) / PX_PER_UNIT;
}

interface BannerInstance {
  mesh: THREE.Mesh;
  basePositions: Float32Array;
  phase: number;
}

interface SkyBird {
  group: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  home: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  state: 'perched' | 'flying';
  flightTimer: number;
  flapPhase: number;
}

interface BellVisual {
  id: string;
  pivot: THREE.Group;
  ringMesh: THREE.Mesh;
  angle: number;
  angVel: number;
  lastPulse: number;
}

interface PlatformVisual {
  id: string;
  group: THREE.Group;
  kind: Platform['kind'];
  baseX: number;
  baseY: number;
}

interface EnemyVisual {
  id: number;
  kind: EnemyEntity['kind'];
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  extraA?: THREE.Object3D;
  extraB?: THREE.Object3D;
  armorMeshes?: THREE.Mesh[];
}

export class ThreeGameRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private pbr: SkybrinkPbrLibrary;
  private hudCtx: CanvasRenderingContext2D;

  // Dynamic Scene Groups
  private stageGroup = new THREE.Group();
  private worldDecorGroup = new THREE.Group();
  private entityGroup = new THREE.Group();
  private fxGroup = new THREE.Group();

  // Stage caches
  private currentStageSignature = '';
  private platformVisuals: PlatformVisual[] = [];
  private bellVisuals: BellVisual[] = [];
  private windMeshes: THREE.Mesh[] = [];

  // Living World elements
  private banners: BannerInstance[] = [];
  private birds: SkyBird[] = [];
  private cloudSea: THREE.Mesh | null = null;
  private cloudBaseZ: Float32Array | null = null;
  private dustPoints: THREE.Points | null = null;
  private sunLight: THREE.DirectionalLight;

  // Player 3D Rig
  private playerRoot = new THREE.Group();
  private playerBody = new THREE.Group();
  private playerLegL = new THREE.Mesh();
  private playerLegR = new THREE.Mesh();
  private playerSwordPivot = new THREE.Group();
  private playerSwordSmear = new THREE.Mesh();
  private playerShieldMesh = new THREE.Mesh();
  private playerScarfSegments: THREE.Mesh[] = [];
  private playerArmorMat!: THREE.MeshStandardMaterial;
  private playerTrimMat!: THREE.MeshStandardMaterial;
  private playerScarfMat!: THREE.MeshStandardMaterial;
  private playerBladeMat!: THREE.MeshStandardMaterial;
  private currentSkin = '';

  // Hookshot 3D Line & Claw
  private grappleLine!: THREE.Line;
  private grappleClaw!: THREE.Mesh;

  // Ghost 3D Silhouette
  private ghostGroup = new THREE.Group();

  // Dynamic Pooled Meshes
  private enemyVisuals = new Map<number, EnemyVisual>();
  private bombMeshes = new Map<number, THREE.Group>();
  private projMeshes = new Map<number, THREE.Mesh>();
  private sparkInstanced!: THREE.InstancedMesh;
  private ringPool: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  private blastBeam!: THREE.Mesh;
  private blastBeamMat!: THREE.MeshBasicMaterial;
  private blastBeamLife = 0;

  // Camera & Event State
  private smoothCamX = 0;
  private smoothCamY = 0.5;
  private smoothCamZ = 24;
  private koZoomFrames = 0;
  private lastRingOutCount = 0;
  private cssWidth = 1280;
  private cssHeight = 720;

  constructor(
    webglCanvas: HTMLCanvasElement,
    private hudCanvas: HTMLCanvasElement,
  ) {
    const hudContext = hudCanvas.getContext('2d');
    if (!hudContext) throw new Error('Could not create 2D HUD overlay context');
    this.hudCtx = hudContext;

    this.renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#071a38');
    this.scene.fog = new THREE.FogExp2('#0d2247', 0.0135);

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.5, 180);
    this.camera.position.set(0, 1.5, 25);

    // PBR Materials + Golden-Hour Environment Probe
    this.pbr = createPbrLibrary(this.renderer);
    this.scene.environment = this.pbr.skyEnvMap;

    // Late-Afternoon Golden-Hour Lighting Rig (balanced so flagstones never clip white)
    const hemi = new THREE.HemisphereLight('#5ca4f2', '#192a47', 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight('#ffcf87', 1.75);
    this.sunLight.position.set(22, 24, 18);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 75;
    this.sunLight.shadow.camera.left = -22;
    this.sunLight.shadow.camera.right = 22;
    this.sunLight.shadow.camera.top = 18;
    this.sunLight.shadow.camera.bottom = -14;
    this.sunLight.shadow.bias = -0.0008;
    this.scene.add(this.sunLight);

    // Warm golden rim backlight from upper-right sky
    const rimLight = new THREE.DirectionalLight('#f5a638', 0.9);
    rimLight.position.set(18, 12, -16);
    this.scene.add(rimLight);

    // Subtle cobalt uplight from abyss updrafts
    const abyssBounce = new THREE.DirectionalLight('#3b9bff', 0.52);
    abyssBounce.position.set(-8, -16, 6);
    this.scene.add(abyssBounce);

    this.scene.add(this.worldDecorGroup);
    this.scene.add(this.stageGroup);
    this.scene.add(this.entityGroup);
    this.scene.add(this.fxGroup);

    // Post-processing: Disciplined Warm Filmic Bloom (only true emissive sparks/smears glow)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(640, 360),
      0.22, // subtle warm glow strength (zero white washout)
      0.38, // tight halo radius
      0.94, // high threshold so sunlit stone keeps crisp contrast
    );
    this.composer.addPass(this.bloomPass);

    this.buildSkyAndCathedralBackdrop();
    this.buildPlayerRig();
    this.buildGhostRig();
    this.buildFxPools();
  }

  resize(cssWidth: number, cssHeight: number): void {
    this.cssWidth = Math.max(320, Math.floor(cssWidth));
    this.cssHeight = Math.max(240, Math.floor(cssHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    this.camera.aspect = this.cssWidth / this.cssHeight;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.cssWidth, this.cssHeight, false);
    this.composer.setSize(this.cssWidth, this.cssHeight);
    this.bloomPass.setSize(
      Math.max(160, Math.floor(this.cssWidth * 0.5)),
      Math.max(120, Math.floor(this.cssHeight * 0.5)),
    );

    this.hudCanvas.width = Math.floor(this.cssWidth * dpr);
    this.hudCanvas.height = Math.floor(this.cssHeight * dpr);
  }

  private buildSkyAndCathedralBackdrop(): void {
    // 1. Golden-hour Cobalt-to-Amber Sky Gradient Sphere (soft, non-blinding sun glow)
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 512;
    skyCanvas.height = 256;
    const ctx = skyCanvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0.0, '#040d21');
      grad.addColorStop(0.36, '#0a2047');
      grad.addColorStop(0.64, '#1a4278');
      grad.addColorStop(0.80, '#8a5d3b');
      grad.addColorStop(0.92, '#c88c4b');
      grad.addColorStop(1.0, '#223352');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 256);

      // Soft late-afternoon amber sun glow high in upper right (never clips white)
      const sunGrad = ctx.createRadialGradient(382, 92, 6, 382, 92, 74);
      sunGrad.addColorStop(0, 'rgba(255, 226, 162, 0.72)');
      sunGrad.addColorStop(0.32, 'rgba(245, 179, 82, 0.36)');
      sunGrad.addColorStop(0.7, 'rgba(217, 132, 54, 0.12)');
      sunGrad.addColorStop(1, 'rgba(217, 132, 54, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(0, 0, 512, 256);
    }
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(125, 32, 20),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false }),
    );
    this.worldDecorGroup.add(skyDome);

    // 2. Sunlit Sea of Clouds below the floating arena
    const cloudGeo = new THREE.PlaneGeometry(160, 100, 36, 24);
    cloudGeo.rotateX(-Math.PI / 2);
    const posAttr = cloudGeo.attributes.position as THREE.BufferAttribute;
    this.cloudBaseZ = new Float32Array(posAttr.count);
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const mound = Math.sin(x * 0.14) * Math.cos(z * 0.16) * 1.4 + Math.sin(x * 0.35 + z * 0.2) * 0.45;
      posAttr.setY(i, mound);
      this.cloudBaseZ[i] = mound;
    }
    cloudGeo.computeVertexNormals();
    const cloudMat = new THREE.MeshStandardMaterial({
      color: '#c9daf2',
      emissive: '#3d2b1c',
      emissiveIntensity: 0.22,
      roughness: 0.94,
      metalness: 0.02,
      transparent: true,
      opacity: 0.84,
    });
    this.cloudSea = new THREE.Mesh(cloudGeo, cloudMat);
    this.cloudSea.position.set(0, -12.2, -16);
    this.worldDecorGroup.add(this.cloudSea);

    // 3. Varied Distant Floating Cathedral Ruins (pushed deep into Z so they never pierce foreground platforms)
    const ruins: Array<{ x: number; y: number; z: number; scale: number; variant: number; banner: boolean }> = [
      { x: -24, y: 4.5, z: -26, scale: 1.25, variant: 0, banner: true },  // Broken Cathedral Spire
      { x: 25, y: 5.5, z: -28, scale: 1.3, variant: 1, banner: true },    // Shattered Colonnade
      { x: -9, y: 9.2, z: -38, scale: 1.65, variant: 2, banner: false },  // Sunken Bell Obelisk
      { x: 11, y: 8.0, z: -34, scale: 1.4, variant: 3, banner: true },    // Floating Aqueduct Arch
    ];

    for (let idx = 0; idx < ruins.length; idx++) {
      const r = ruins[idx];
      const g = new THREE.Group();
      g.position.set(r.x, r.y, r.z);
      g.scale.setScalar(r.scale);

      // Sculpted organic multi-crag floating rock cluster (not a uniform cone)
      const rockMain = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), this.pbr.slateRockMat);
      rockMain.scale.set(1.25, 1.5, 0.9);
      rockMain.position.y = -2.2;
      const rockSub = new THREE.Mesh(new THREE.DodecahedronGeometry(1.5, 0), this.pbr.slateRockMat);
      rockSub.position.set(1.4, -3.5, 0.3);
      g.add(rockMain, rockSub);

      if (r.variant === 0) {
        // Broken Gothic Cathedral Nave + Tall Spire
        const pL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6.2, 1.1), this.pbr.limestoneMat);
        pL.position.set(-1.9, 3.0, 0);
        const pR = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.6, 1.1), this.pbr.limestoneMat);
        pR.position.set(1.9, 1.7, 0);
        const spire = new THREE.Mesh(new THREE.ConeGeometry(0.85, 3.4, 4), this.pbr.brassMat);
        spire.position.set(-1.9, 7.6, 0);
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.75, 1.1), this.pbr.limestoneMat);
        lintel.position.set(0, 3.8, 0);
        lintel.rotation.z = -0.11;
        g.add(pL, pR, spire, lintel);
      } else if (r.variant === 1) {
        // Shattered 3-Column Colonnade
        const heights = [5.4, 3.9, 2.5];
        heights.forEach((h, ci) => {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, h, 8), this.pbr.limestoneMat);
          col.position.set(-2.0 + ci * 2.0, h * 0.5, 0);
          g.add(col);
        });
        const topBeam = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.65, 1.0), this.pbr.limestoneMat);
        topBeam.position.set(-1.0, 5.5, 0);
        topBeam.rotation.z = -0.05;
        g.add(topBeam);
      } else if (r.variant === 2) {
        // Ancient Bell-Tower Obelisk with Brass Halo
        const tower = new THREE.Mesh(new THREE.BoxGeometry(2.0, 7.2, 1.6), this.pbr.limestoneMat);
        tower.position.set(0, 3.4, 0);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.14, 8, 24), this.pbr.brassMat);
        ring.position.set(0, 7.8, 0);
        g.add(tower, ring);
      } else {
        // Floating Sky-Viaduct Twin Arch
        const deck = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.8, 1.2), this.pbr.limestoneMat);
        deck.position.set(0, 4.2, 0);
        for (const px of [-2.4, 0, 2.4]) {
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.8, 4.2, 1.0), this.pbr.limestoneMat);
          pier.position.set(px, 2.0, 0);
          g.add(pier);
        }
        g.add(deck);
      }

      // Wind-torn animated Golden Banner hanging from arch
      if (r.banner) {
        const bGeo = new THREE.PlaneGeometry(1.15, 3.8, 4, 12);
        const basePos = new Float32Array((bGeo.attributes.position as THREE.BufferAttribute).array);
        const bMesh = new THREE.Mesh(bGeo, this.pbr.bannerMat);
        bMesh.position.set(idx % 2 === 0 ? -0.3 : 0.4, 2.1, 0.55);
        g.add(bMesh);
        this.banners.push({ mesh: bMesh, basePositions: basePos, phase: idx * 1.9 });
      }

      this.worldDecorGroup.add(g);
    }

    // 4. Flock of 14 White Sky-Birds perched on background ruin arches
    const birdMat = new THREE.MeshStandardMaterial({
      color: '#fff8ec',
      emissive: '#ffd27a',
      emissiveIntensity: 0.16,
      roughness: 0.6,
    });
    const wingGeo = new THREE.BoxGeometry(0.38, 0.05, 0.18);
    const bodyGeo = new THREE.ConeGeometry(0.09, 0.34, 5);
    bodyGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < 14; i++) {
      const perchLeft = i < 7;
      const hx = (perchLeft ? -22.5 : 23.0) + (i % 7) * 0.52 - 1.5;
      const hy = (perchLeft ? 9.8 : 11.4) + (i % 2) * 0.15;
      const hz = perchLeft ? -25.0 : -27.0;

      const bg = new THREE.Group();
      const bMesh = new THREE.Mesh(bodyGeo, birdMat);
      const wingL = new THREE.Mesh(wingGeo, birdMat);
      wingL.position.set(-0.18, 0.02, 0);
      const wingR = new THREE.Mesh(wingGeo, birdMat);
      wingR.position.set(0.18, 0.02, 0);
      bg.add(bMesh, wingL, wingR);
      bg.position.set(hx, hy, hz);
      this.worldDecorGroup.add(bg);

      this.birds.push({
        group: bg,
        wingL,
        wingR,
        home: new THREE.Vector3(hx, hy, hz),
        pos: new THREE.Vector3(hx, hy, hz),
        vel: new THREE.Vector3(),
        state: 'perched',
        flightTimer: 0,
        flapPhase: i * 0.7,
      });
    }

    // 5. Rising Golden Dust Motes & Dandelion Embers from the cloud sea
    const count = 200;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 44;
      positions[i * 3 + 1] = -10 + Math.random() * 24;
      positions[i * 3 + 2] = -14 + Math.random() * 18;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: '#ffd98a',
      size: 0.16,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.worldDecorGroup.add(this.dustPoints);
  }

  private buildPlayerRig(): void {
    this.playerArmorMat = new THREE.MeshStandardMaterial({
      color: '#f2f5fb',
      roughness: 0.34,
      metalness: 0.48,
    });
    this.playerTrimMat = new THREE.MeshStandardMaterial({
      color: '#f5b335',
      roughness: 0.24,
      metalness: 0.88,
      emissive: '#b8770b',
      emissiveIntensity: 0.25,
    });
    this.playerScarfMat = new THREE.MeshStandardMaterial({
      color: '#007efc',
      roughness: 0.75,
      metalness: 0.05,
    });
    this.playerBladeMat = new THREE.MeshStandardMaterial({
      color: '#fff4cf',
      emissive: '#f5b335',
      emissiveIntensity: 0.65,
      roughness: 0.18,
      metalness: 0.9,
    });

    const darkMetal = new THREE.MeshStandardMaterial({
      color: '#11254a',
      roughness: 0.45,
      metalness: 0.65,
    });

    // Legs
    const legGeo = new THREE.CapsuleGeometry(0.11, 0.26, 4, 8);
    this.playerLegL = new THREE.Mesh(legGeo, darkMetal);
    this.playerLegL.position.set(-0.14, 0.24, 0);
    this.playerLegL.castShadow = true;
    this.playerLegR = new THREE.Mesh(legGeo, darkMetal);
    this.playerLegR.position.set(0.14, 0.24, 0);
    this.playerLegR.castShadow = true;

    // Tapered Armored Breastplate + Pauldrons + Gold Diamond Crest
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.22, 0.7, 6), this.playerArmorMat);
    torso.position.set(0, 0.72, 0);
    torso.castShadow = true;

    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.36), this.playerTrimMat);
    belt.position.set(0, 0.42, 0);

    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.15, 0), this.playerTrimMat);
    crest.scale.set(0.7, 1.15, 0.35);
    crest.position.set(0, 0.78, 0.22);

    const pauldronL = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), this.playerArmorMat);
    pauldronL.position.set(-0.34, 0.96, 0);
    const pauldronR = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), this.playerArmorMat);
    pauldronR.position.set(0.34, 0.96, 0);

    // Visored Knight Helm + Flowing Golden Crest Plume + Glowing Cobalt Visor
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 12), this.playerArmorMat);
    helm.position.set(0, 1.24, 0);
    helm.castShadow = true;

    const helmPlume = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.44, 5), this.playerTrimMat);
    helmPlume.position.set(-0.14, 1.46, 0);
    helmPlume.rotation.z = 0.65;

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.08, 0.16),
      new THREE.MeshStandardMaterial({
        color: '#7dd3fc',
        emissive: '#5aaeff',
        emissiveIntensity: 1.4,
      }),
    );
    visor.position.set(0.14, 1.24, 0.16);

    // Forearm Brass Hookshot Gauntlet
    const hookGauntlet = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.26, 8), this.pbr.brassMat);
    hookGauntlet.rotation.z = Math.PI / 2;
    hookGauntlet.position.set(0.28, 0.66, 0.18);

    // Broad Resonant Tuning Blade (forged with dual-prong tuning-fork fuller!)
    this.playerSwordPivot.position.set(0.22, 0.76, 0.14);
    const bladeMain = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.14, 0.05), this.playerBladeMat);
    bladeMain.position.set(0.62, 0, 0);
    const crossguard = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.42, 0.14), this.playerTrimMat);
    crossguard.position.set(0.06, 0, 0);
    this.playerSwordPivot.add(bladeMain, crossguard);

    // 3D Curved Weapon Smear Arc (shown during active swings)
    const smearGeo = new THREE.RingGeometry(0.85, 1.65, 22, 1, -0.95, 1.9);
    const smearMat = new THREE.MeshBasicMaterial({
      color: '#ffd27a',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.playerSwordSmear = new THREE.Mesh(smearGeo, smearMat);
    this.playerSwordSmear.position.set(0.35, 0.76, 0.15);

    // Translucent Aegis Rune Shield Sphere
    const shieldMat = new THREE.MeshStandardMaterial({
      color: '#5aaeff',
      emissive: '#3b9bff',
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.34,
      roughness: 0.1,
      metalness: 0.2,
    });
    this.playerShieldMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 2), shieldMat);
    this.playerShieldMesh.position.set(0, 0.76, 0);
    this.playerShieldMesh.visible = false;

    this.playerBody.add(
      this.playerLegL,
      this.playerLegR,
      torso,
      belt,
      crest,
      pauldronL,
      pauldronR,
      helm,
      helmPlume,
      visor,
      hookGauntlet,
      this.playerSwordPivot,
      this.playerSwordSmear,
    );
    this.playerRoot.add(this.playerBody, this.playerShieldMesh);
    this.entityGroup.add(this.playerRoot);

    // Flowing Royal-Blue Scarf Physics Ribbon (6 articulated cloth links in world space)
    for (let i = 0; i < 6; i++) {
      const seg = new THREE.Mesh(
        new THREE.BoxGeometry(0.24 - i * 0.022, 0.15 - i * 0.012, 0.12),
        this.playerScarfMat,
      );
      this.entityGroup.add(seg);
      this.playerScarfSegments.push(seg);
    }

    // Hookshot Brass Chain + Claw
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    this.grappleLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: '#ffd27a', linewidth: 2 }),
    );
    this.grappleLine.visible = false;
    this.grappleClaw = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), this.pbr.brassMat);
    this.grappleClaw.visible = false;
    this.fxGroup.add(this.grappleLine, this.grappleClaw);
  }

  private buildGhostRig(): void {
    const mat = new THREE.MeshBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.36,
      wireframe: false,
    });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.65, 4, 8), mat);
    body.position.y = 0.65;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), mat);
    head.position.y = 1.2;
    this.ghostGroup.add(body, head);
    this.ghostGroup.visible = false;
    this.entityGroup.add(this.ghostGroup);
  }

  private buildFxPools(): void {
    // High-performance InstancedMesh for sparks & debris chips
    const sparkGeo = new THREE.OctahedronGeometry(0.11, 0);
    const sparkMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.sparkInstanced = new THREE.InstancedMesh(sparkGeo, sparkMat, 140);
    this.sparkInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkInstanced.count = 0;
    this.fxGroup.add(this.sparkInstanced);

    // Expanding Resonance Shockwave Rings pool
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffd27a',
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.RingGeometry(0.82, 1.0, 32), mat);
      mesh.visible = false;
      this.fxGroup.add(mesh);
      this.ringPool.push({ mesh, mat });
    }

    // Dramatic Smash Blast-Zone Beam on Ring-Out KOs
    const beamGeo = new THREE.ConeGeometry(2.4, 14, 16, 1, true);
    beamGeo.rotateZ(-Math.PI / 2);
    beamGeo.translate(7, 0, 0);
    this.blastBeamMat = new THREE.MeshBasicMaterial({
      color: '#ffd27a',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.blastBeam = new THREE.Mesh(beamGeo, this.blastBeamMat);
    this.blastBeam.visible = false;
    this.fxGroup.add(this.blastBeam);
  }

  private rebuildStageGeometry(engine: GameEngine): void {
    // Clear previous chamber stage geometry
    while (this.stageGroup.children.length > 0) {
      this.stageGroup.remove(this.stageGroup.children[0]);
    }
    this.platformVisuals = [];
    this.bellVisuals = [];
    this.windMeshes = [];

    for (const plat of engine.stage.platforms) {
      const w = plat.w / PX_PER_UNIT;
      const h = plat.h / PX_PER_UNIT;
      const cx = toWorldX(plat.x + plat.w * 0.5);
      const topY = toWorldY(plat.y);

      const group = new THREE.Group();
      group.position.set(cx, topY, 0);

      if (plat.kind === 'solid') {
        // Cracked Limestone Flagstone Top Deck (receives real-time shadows!)
        const deck = new THREE.Mesh(
          new THREE.BoxGeometry(w, 0.42, 3.0),
          this.pbr.limestoneMat,
        );
        deck.position.y = -0.21;
        deck.receiveShadow = true;
        deck.castShadow = true;
        group.add(deck);

        // Tapered Weathered Cobalt-Slate Floating Island Underside
        const under = new THREE.Mesh(
          new THREE.CylinderGeometry(w * 0.48, w * 0.14, 2.6, 8),
          this.pbr.slateRockMat,
        );
        under.scale.set(1, 1, 0.36);
        under.position.y = -1.68;
        group.add(under);

        // Inlaid Brass Fret Lines across the stage (guitar-inspired + beat-pulsing!)
        const fretCount = Math.max(4, Math.floor(w / 2.2));
        for (let i = 1; i < fretCount; i++) {
          const fx = -w * 0.5 + (w / fretCount) * i;
          const fret = new THREE.Mesh(
            new THREE.BoxGeometry(0.08, 0.05, 3.04),
            this.pbr.fretInlayMat,
          );
          fret.position.set(fx, 0.01, 0);
          group.add(fret);
        }

        // Front-edge continuous brass trim inlay
        const frontTrim = new THREE.Mesh(
          new THREE.BoxGeometry(w - 0.5, 0.1, 0.08),
          this.pbr.fretInlayMat,
        );
        frontTrim.position.set(0, -0.32, 1.52);
        group.add(frontTrim);

        // Chipped Gold Ledge-Grab Corner Markers + Mossy Ledge Accents
        for (const side of [-1, 1]) {
          const cap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 3.08), this.pbr.brassMat);
          cap.position.set(side * (w * 0.5 - 0.2), -0.21, 0);
          group.add(cap);

          const moss = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.12, 0.35), this.pbr.mossTrimMat);
          moss.position.set(side * (w * 0.5 - 0.8), 0.02, 1.38);
          group.add(moss);

          // Carved Brass Tuning Fork jutting proudly from the cliff edge!
          const forkGroup = new THREE.Group();
          forkGroup.position.set(side * (w * 0.5 + 0.15), -0.8, -0.8);
          forkGroup.rotation.z = side * -0.45;
          const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 6), this.pbr.brassMat);
          const prongL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.25, 6), this.pbr.brassMat);
          prongL.position.set(-0.22, 0.95, 0);
          const prongR = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.25, 6), this.pbr.brassMat);
          prongR.position.set(0.22, 0.95, 0);
          const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.12), this.pbr.brassMat);
          bridge.position.set(0, 0.36, 0);
          forkGroup.add(stem, prongL, prongR, bridge);
          group.add(forkGroup);
        }
      } else if (plat.kind === 'pass') {
        // Floating Sandstone Cloud-Walk Platform with glowing cobalt underside
        const slab = new THREE.Mesh(new THREE.BoxGeometry(w, h + 0.16, 2.0), this.pbr.limestoneMat);
        slab.position.y = -(h + 0.16) * 0.5;
        slab.receiveShadow = true;
        const glowRail = new THREE.Mesh(new THREE.BoxGeometry(w - 0.2, 0.08, 2.06), this.pbr.fretInlayMat);
        glowRail.position.y = -0.02;
        group.add(slab, glowRail);
      } else {
        // Crumbling Stone Bridge
        const slab = new THREE.Mesh(new THREE.BoxGeometry(w, h + 0.12, 2.1), this.pbr.crumbleStoneMat);
        slab.position.y = -(h + 0.12) * 0.5;
        slab.receiveShadow = true;
        group.add(slab);
      }

      this.stageGroup.add(group);
      this.platformVisuals.push({ id: plat.id, group, kind: plat.kind, baseX: cx, baseY: topY });
    }

    // Hanging Bronze Shrine Bells & Sky Pylons
    for (const a of engine.stage.anchors) {
      const ax = toWorldX(a.x);
      const ay = toWorldY(a.y);

      if (a.kind === 'bell') {
        const mount = new THREE.Group();
        mount.position.set(ax, ay + 0.65, 0);

        // Stone arch bracket above bell
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.32), this.pbr.slateRockMat);
        mount.add(bar);

        const pivot = new THREE.Group();
        const bellBody = new THREE.Mesh(
          new THREE.CylinderGeometry(0.24, 0.46, 0.68, 14),
          this.pbr.brassMat,
        );
        bellBody.position.y = -0.58;
        bellBody.castShadow = true;
        const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), this.pbr.fretInlayMat);
        clapper.position.y = -0.94;
        pivot.add(bellBody, clapper);
        mount.add(pivot);

        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.62, 0.72, 24),
          new THREE.MeshBasicMaterial({
            color: '#ffd27a',
            transparent: true,
            opacity: 0.4,
            side: THREE.DoubleSide,
          }),
        );
        ring.position.y = -0.65;
        mount.add(ring);

        this.stageGroup.add(mount);
        this.bellVisuals.push({ id: a.id, pivot, ringMesh: ring, angle: 0, angVel: 0, lastPulse: 0 });
      } else {
        // Diamond Brass-Framed Sky Pylon (Hookshot anchor)
        const py = new THREE.Group();
        py.position.set(ax, ay, 0);
        const outer = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), this.pbr.brassMat);
        const core = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.26, 0),
          new THREE.MeshStandardMaterial({
            color: '#7dd3fc',
            emissive: '#3b9bff',
            emissiveIntensity: 1.5,
          }),
        );
        py.add(outer, core);
        this.stageGroup.add(py);
      }
    }

    // Shimmering Wind Updraft Currents
    for (const wz of engine.stage.windZones) {
      const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(wz.w / PX_PER_UNIT * 0.48, wz.w / PX_PER_UNIT * 0.35, wz.h / PX_PER_UNIT, 12, 1, true),
        new THREE.MeshBasicMaterial({
          color: '#5aaeff',
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      mesh.position.set(toWorldX(wz.x + wz.w * 0.5), toWorldY(wz.y + wz.h * 0.5), -0.4);
      this.stageGroup.add(mesh);
      this.windMeshes.push(mesh);
    }
  }

  private getOrCreateEnemyVisual(e: EnemyEntity): EnemyVisual {
    const existing = this.enemyVisuals.get(e.id);
    if (existing) return existing;

    const group = new THREE.Group();
    let bodyMat = new THREE.MeshStandardMaterial({ color: '#334e7b', roughness: 0.45, metalness: 0.5 });
    let extraA: THREE.Object3D | undefined;
    let extraB: THREE.Object3D | undefined;
    let armorMeshes: THREE.Mesh[] | undefined;

    if (e.kind === 'boss') {
      // METRONOME COLOSSUS — towering obsidian diamond monolith + counter-rotating brass astrolabe rings + swinging pendulum!
      bodyMat = new THREE.MeshStandardMaterial({
        color: '#172c54',
        roughness: 0.35,
        metalness: 0.72,
      });
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(1.55, 0), bodyMat);
      core.scale.set(0.85, 1.25, 0.85);
      core.castShadow = true;

      const ringOuter = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.11, 10, 36), this.pbr.brassMat);
      const ringInner = new THREE.Mesh(new THREE.TorusGeometry(1.68, 0.08, 10, 32), this.pbr.fretInlayMat);

      const pendulumPivot = new THREE.Group();
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 8), this.pbr.brassMat);
      rod.position.y = -0.35;
      const weight = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.38, 0),
        new THREE.MeshStandardMaterial({ color: '#5aaeff', emissive: '#3b9bff', emissiveIntensity: 1.6 }),
      );
      weight.position.y = -1.2;
      pendulumPivot.add(rod, weight);

      group.add(core, ringOuter, ringInner, pendulumPivot);
      extraA = ringOuter;
      extraB = pendulumPivot;
    } else if (e.kind === 'golem') {
      bodyMat = new THREE.MeshStandardMaterial({ color: '#273a5c', roughness: 0.72, metalness: 0.34 });
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.46, 1.25, 6), bodyMat);
      torso.position.y = 0.85;
      torso.castShadow = true;
      const shL = new THREE.Mesh(new THREE.DodecahedronGeometry(0.38, 0), bodyMat);
      shL.position.set(-0.74, 1.24, 0);
      const shR = new THREE.Mesh(new THREE.DodecahedronGeometry(0.38, 0), bodyMat);
      shR.position.set(0.74, 1.24, 0);
      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.24, 0),
        new THREE.MeshStandardMaterial({ color: '#ff6b6b', emissive: '#ef4444', emissiveIntensity: 1.5 }),
      );
      core.position.set(0.18, 1.02, 0.46);
      group.add(torso, shL, shR, core);

      armorMeshes = [];
      for (let i = 0; i < 3; i++) {
        const plate = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.52, 0.16), this.pbr.brassMat);
        plate.position.set(Math.cos((i / 3) * Math.PI * 2) * 0.92, 0.9, Math.sin((i / 3) * Math.PI * 2) * 0.72);
        group.add(plate);
        armorMeshes.push(plate);
      }
    } else if (e.kind === 'imp') {
      bodyMat = new THREE.MeshStandardMaterial({
        color: '#e11d48',
        emissive: '#881337',
        emissiveIntensity: 0.4,
        roughness: 0.4,
      });
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), bodyMat);
      core.position.y = 0.48;
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.1, 0.25), this.pbr.brassMat);
      wingL.position.set(-0.48, 0.55, 0);
      const wingR = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.1, 0.25), this.pbr.brassMat);
      wingR.position.set(0.48, 0.55, 0);
      group.add(core, wingL, wingR);
      extraA = wingL;
      extraB = wingR;
    } else if (e.kind === 'archer') {
      bodyMat = new THREE.MeshStandardMaterial({ color: '#1d4ed8', roughness: 0.35, metalness: 0.55 });
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), bodyMat);
      body.scale.set(0.75, 1.2, 0.75);
      body.position.y = 0.65;
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.05, 8, 20), this.pbr.fretInlayMat);
      halo.position.y = 0.65;
      group.add(body, halo);
      extraA = halo;
    } else {
      // Sentinel Knight: tapered cuirass, horned helm, kite shield, and spear
      bodyMat = new THREE.MeshStandardMaterial({ color: '#2b4570', roughness: 0.38, metalness: 0.68 });
      const cuirass = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.24, 0.82, 6), bodyMat);
      cuirass.position.y = 0.66;
      cuirass.castShadow = true;
      const helm = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), bodyMat);
      helm.position.y = 1.18;
      const crest = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 4), this.pbr.brassMat);
      crest.position.set(-0.04, 1.44, 0);
      crest.rotation.z = 0.25;
      const visor = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.08, 0.12),
        new THREE.MeshStandardMaterial({ color: '#fb7185', emissive: '#f43f5e', emissiveIntensity: 1.5 }),
      );
      visor.position.set(0.14, 1.18, 0.16);
      const spear = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.35, 6), this.pbr.brassMat);
      spear.position.set(0.4, 0.8, 0.15);
      spear.rotation.z = -0.35;
      group.add(cuirass, helm, crest, visor, spear);
    }

    this.entityGroup.add(group);
    const vis: EnemyVisual = { id: e.id, kind: e.kind, group, bodyMat, extraA, extraB, armorMeshes };
    this.enemyVisuals.set(e.id, vis);
    return vis;
  }

  private triggerBirdFlockBurst(): void {
    for (const b of this.birds) {
      b.state = 'flying';
      b.flightTimer = 210 + Math.floor(Math.random() * 140);
      b.vel.set(
        (b.home.x < 0 ? 1 : -1) * (0.09 + Math.random() * 0.09),
        0.06 + Math.random() * 0.07,
        0.04 + Math.random() * 0.05,
      );
    }
  }

  render(engine: GameEngine, sound: SoundEngine): void {
    const t = engine.tick * 0.0167;
    const isBossPhase2 = engine.enemies.some((e) => e.kind === 'boss' && e.bossPhase === 2);

    // 1. Rebuild chamber stage geometry when chamber changes
    const sig = `${engine.mode}-${engine.seed}-${engine.chamber}-${engine.stage.platforms.length}`;
    if (sig !== this.currentStageSignature) {
      this.currentStageSignature = sig;
      this.rebuildStageGeometry(engine);
      this.lastRingOutCount = engine.ringOuts;
    }

    // 2. Detect new Ring-Out KO -> burst white sky-birds + brief dramatic slow-mo zoom + blast beam!
    if (engine.ringOuts > this.lastRingOutCount) {
      this.lastRingOutCount = engine.ringOuts;
      this.koZoomFrames = 26;
      this.triggerBirdFlockBurst();
      const blastPt = engine.particles.find((p) => p.kind === 'blast');
      if (blastPt) {
        this.blastBeam.position.set(toWorldX(blastPt.x), toWorldY(blastPt.y), 0.3);
        this.blastBeam.rotation.z = -(blastPt.angle ?? 0);
        this.blastBeam.visible = true;
        this.blastBeamLife = 24;
      }
    }

    // 3. Beat-reactive brass fret inlay glow
    this.pbr.fretInlayMat.emissiveIntensity = 0.25 + engine.beatPulse * 0.95;

    // 4. Animate Living World (Cloud Sea, Banners, Sky-Birds, Rising Dust Motes)
    this.animateLivingWorld(t, isBossPhase2, engine.beatPulse);

    // 5. Sync Platforms & Crumble Shake + Swinging Bronze Bells
    this.syncStageAnimations(engine);

    // 6. Sync Vale Knight 3D Rig & Cosmetic Skin
    this.syncPlayerRig(engine);

    // 7. Sync Enemies, Bombs, Projectiles, Ghost, Sparks & Shockwave Rings
    this.syncEntitiesAndFx(engine, t);

    // 8. Mobile-First Dynamic Perspective Camera
    this.updateCamera(engine);

    // 9. Render PBR Three.js Scene + Warm Filmic Bloom
    this.composer.render();

    // 10. Render Razor-Sharp Screen-Space HUD Overlay (Enemy %, Callouts, Beat Pocket Prism)
    this.renderHudOverlay(engine, sound);
  }

  private animateLivingWorld(t: number, isPhase2: boolean, beatPulse: number): void {
    // Undulating sunlit cloud sea
    if (this.cloudSea && this.cloudBaseZ) {
      const pos = this.cloudSea.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        pos.setY(i, this.cloudBaseZ[i] + Math.sin(t * 0.55 + x * 0.12) * 0.35);
      }
      pos.needsUpdate = true;
    }

    // Wind-torn golden banners snapping harder in Boss Phase 2
    const windSpeed = isPhase2 ? 7.2 : 3.4;
    const windAmp = isPhase2 ? 0.34 : 0.18;
    for (const b of this.banners) {
      const pos = b.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const bx = b.basePositions[i * 3];
        const by = b.basePositions[i * 3 + 1];
        // Pin top edge (y ~ +1.9), ripple downward toward bottom edge
        const pinFactor = Math.max(0, (1.9 - by) / 3.8);
        const wave = Math.sin(t * windSpeed + by * 1.8 + b.phase) * windAmp * pinFactor;
        pos.setZ(i, wave);
        pos.setX(i, bx + wave * 0.45);
      }
      pos.needsUpdate = true;
    }

    // Flocking White Sky-Birds
    for (const bird of this.birds) {
      if (bird.state === 'flying') {
        bird.flightTimer -= 1;
        bird.flapPhase += 0.38;
        bird.pos.add(bird.vel);
        bird.vel.y += Math.sin(t * 2 + bird.flapPhase) * 0.0012;

        // Gently wheel back toward ruin perches after bursting across the sky
        if (bird.flightTimer < 90) {
          bird.vel.lerp(
            new THREE.Vector3().subVectors(bird.home, bird.pos).multiplyScalar(0.025),
            0.06,
          );
        }
        if (bird.flightTimer <= 0 && bird.pos.distanceTo(bird.home) < 0.8) {
          bird.state = 'perched';
          bird.pos.copy(bird.home);
          bird.vel.set(0, 0, 0);
        }
        bird.group.position.copy(bird.pos);
        const flap = Math.sin(bird.flapPhase) * 0.65;
        bird.wingL.rotation.z = flap;
        bird.wingR.rotation.z = -flap;
        bird.group.rotation.y = Math.atan2(bird.vel.x, bird.vel.z);
      } else {
        bird.wingL.rotation.z = 0.15;
        bird.wingR.rotation.z = -0.15;
      }
    }

    // Rising golden dust motes & dandelion embers
    if (this.dustPoints) {
      const pos = this.dustPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) + 0.022 + beatPulse * 0.015;
        const x = pos.getX(i) + Math.sin(t + i) * 0.006;
        if (y > 14) y = -10;
        pos.setX(i, x);
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    }

    // Spin wind ribbons softly
    for (const wm of this.windMeshes) {
      wm.rotation.y += 0.04;
    }
  }

  private syncStageAnimations(engine: GameEngine): void {
    for (const pv of this.platformVisuals) {
      const plat = engine.stage.platforms.find((p) => p.id === pv.id);
      if (!plat) continue;
      if (plat.kind === 'crumble') {
        pv.group.visible = plat.crumbleTimer >= 0;
        if (plat.crumbleTimer > 0) {
          pv.group.position.x = pv.baseX + Math.sin(engine.tick * 1.5) * 0.09;
          pv.group.position.y = pv.baseY + Math.cos(engine.tick * 1.9) * 0.04;
        } else {
          pv.group.position.x = pv.baseX;
          pv.group.position.y = pv.baseY;
        }
      }
    }

    // Damped pendulum swing on hanging Bronze Shrine Bells!
    for (const bv of this.bellVisuals) {
      const anc = engine.stage.anchors.find((a) => a.id === bv.id);
      if (!anc) continue;
      if (anc.ringPulse > bv.lastPulse + 0.15) {
        bv.angVel += (Math.random() > 0.5 ? 1 : -1) * (0.09 + anc.ringPulse * 0.12);
      }
      bv.lastPulse = anc.ringPulse;
      bv.angVel += -bv.angle * 0.085;
      bv.angVel *= 0.94;
      bv.angle += bv.angVel;
      bv.pivot.rotation.z = bv.angle;
      const s = 1 + anc.ringPulse * 0.55;
      bv.ringMesh.scale.set(s, s, 1);
    }
  }

  private syncPlayerRig(engine: GameEngine): void {
    const p: FighterState = engine.player;

    // Apply cosmetic Armory skin palette dynamically
    if (this.currentSkin !== engine.equippedSkin) {
      this.currentSkin = engine.equippedSkin;
      if (this.currentSkin === 'skin_solar') {
        this.playerArmorMat.color.set('#ffd27a');
        this.playerTrimMat.color.set('#f97316');
        this.playerScarfMat.color.set('#ef4444');
        this.playerBladeMat.color.set('#fff7d6');
      } else if (this.currentSkin === 'skin_cobalt') {
        this.playerArmorMat.color.set('#8ad4ff');
        this.playerTrimMat.color.set('#007efc');
        this.playerScarfMat.color.set('#38bdf8');
        this.playerBladeMat.color.set('#e0f2fe');
      } else {
        this.playerArmorMat.color.set('#f2f5fb');
        this.playerTrimMat.color.set('#f5b335');
        this.playerScarfMat.color.set('#007efc');
        this.playerBladeMat.color.set('#fff4cf');
      }
    }

    const wx = toWorldX(p.x + p.w * 0.5);
    const wy = toWorldY(p.y + p.h);
    this.playerRoot.position.set(wx, wy, 0);

    // Facing + Squash/Stretch + Lean-in Sprint anticipation!
    this.playerBody.scale.set(p.squashX * p.facing, p.squashY, 1);
    const sprintLean = p.grounded ? Math.max(-0.22, Math.min(0.22, -p.vx * 0.0005)) : 0;
    this.playerBody.rotation.z = sprintLean * p.facing;

    // Animated stride legs
    const stride = p.grounded && Math.abs(p.vx) > 25 ? Math.sin(engine.tick * 0.42) * 0.55 : 0;
    this.playerLegL.rotation.z = stride;
    this.playerLegR.rotation.z = -stride;

    // Sword swing & 3D luminous smear arc
    const smearMat = this.playerSwordSmear.material as THREE.MeshBasicMaterial;
    if (p.attackTimer > 0) {
      const progress = 1 - p.attackTimer / 14;
      this.playerSwordPivot.rotation.z =
        p.attackKind === 'pogo_spike'
          ? -1.55
          : p.attackKind === 'up_air'
            ? 1.45
            : 1.05 - progress * 2.5;
      smearMat.opacity = Math.min(0.9, p.attackTimer / 10);
      this.playerSwordSmear.rotation.z =
        p.attackKind === 'pogo_spike' ? -Math.PI / 2 : p.attackKind === 'up_air' ? Math.PI / 2 : 0;
    } else {
      this.playerSwordPivot.rotation.z = 0.48 + Math.sin(engine.tick * 0.1) * 0.05;
      smearMat.opacity = 0;
    }

    // Invulnerability flicker
    this.playerBody.visible = !(p.invulnFrames > 0 && Math.floor(engine.tick / 3) % 2 === 0);

    // Aegis Rune Shield bubble
    const shieldOn = p.shieldActive || p.parryWindowFrames > 0;
    this.playerShieldMesh.visible = shieldOn;
    if (shieldOn) {
      const s = 0.55 + (p.shieldHp / 100) * 0.55;
      this.playerShieldMesh.scale.setScalar(s);
      const sm = this.playerShieldMesh.material as THREE.MeshStandardMaterial;
      const isParry = p.parryWindowFrames > 0;
      sm.color.set(isParry ? '#ffd27a' : '#5aaeff');
      sm.emissive.set(isParry ? '#f5b335' : '#007efc');
      sm.emissiveIntensity = isParry ? 1.8 : 0.7;
    }

    // Multi-segment wind-physics royal-blue scarf
    for (let i = 0; i < this.playerScarfSegments.length; i++) {
      const pt = p.scarfTrail[i];
      if (!pt) continue;
      this.playerScarfSegments[i].position.set(toWorldX(pt.x), toWorldY(pt.y), -0.14 - i * 0.02);
    }

    // Hookshot Grapple Chain
    if (p.grapple.active) {
      const posAttr = this.grappleLine.geometry.attributes.position as THREE.BufferAttribute;
      posAttr.setXYZ(0, wx, wy + 0.75, 0.18);
      const gx = toWorldX(p.grapple.x);
      const gy = toWorldY(p.grapple.y);
      posAttr.setXYZ(1, gx, gy, 0.18);
      posAttr.needsUpdate = true;
      this.grappleLine.visible = true;
      this.grappleClaw.position.set(gx, gy, 0.18);
      this.grappleClaw.visible = true;
    } else {
      this.grappleLine.visible = false;
      this.grappleClaw.visible = false;
    }
  }

  private syncEntitiesAndFx(engine: GameEngine, t: number): void {
    // 1. Live Rival Ghost
    if (engine.currentGhostPose) {
      this.ghostGroup.visible = true;
      this.ghostGroup.position.set(
        toWorldX(engine.currentGhostPose.x + 17),
        toWorldY(engine.currentGhostPose.y + 54),
        -0.35,
      );
      this.ghostGroup.scale.x = engine.currentGhostPose.f;
    } else {
      this.ghostGroup.visible = false;
    }

    // 2. Enemies & Boss
    const aliveEnemyIds = new Set<number>();
    for (const e of engine.enemies) {
      aliveEnemyIds.add(e.id);
      const vis = this.getOrCreateEnemyVisual(e);
      vis.group.position.set(toWorldX(e.x + e.w * 0.5), toWorldY(e.y + e.h), 0);
      if (e.kind !== 'boss') {
        vis.group.scale.x = e.facing;
      }

      // Flash white on hit, glow ember on attack telegraph
      if (e.flashFrames > 0) {
        vis.bodyMat.emissive.set('#ffffff');
        vis.bodyMat.emissiveIntensity = 1.6;
      } else if (e.aiState === 'telegraph') {
        vis.bodyMat.emissive.set('#f97316');
        vis.bodyMat.emissiveIntensity = 1.25;
      } else {
        vis.bodyMat.emissive.set('#000000');
        vis.bodyMat.emissiveIntensity = 0;
      }

      if (e.kind === 'boss') {
        vis.group.position.y = toWorldY(e.y + e.h * 0.5);
        if (vis.extraA) {
          vis.extraA.rotation.z = t * (e.bossPhase === 2 ? 1.8 : 0.8);
          vis.extraA.rotation.x = Math.sin(t) * 0.35;
        }
        if (vis.extraB) {
          vis.extraB.rotation.z = Math.sin(engine.tick * (e.bossPhase === 2 ? 0.16 : 0.1)) * 0.72;
        }
      } else if (e.kind === 'imp' && vis.extraA && vis.extraB) {
        const flap = Math.sin(engine.tick * 0.5) * 0.6;
        vis.extraA.rotation.z = flap;
        vis.extraB.rotation.z = -flap;
      } else if (e.kind === 'archer' && vis.extraA) {
        vis.extraA.rotation.y = t * 2.5;
      } else if (e.kind === 'golem' && vis.armorMeshes) {
        vis.armorMeshes.forEach((m, idx) => {
          m.visible = idx < e.armor;
        });
      }
    }
    for (const [id, vis] of this.enemyVisuals) {
      if (!aliveEnemyIds.has(id)) {
        this.entityGroup.remove(vis.group);
        this.enemyVisuals.delete(id);
      }
    }

    // 3. Rune Bombs
    const aliveBombs = new Set<number>();
    for (const b of engine.bombs) {
      aliveBombs.add(b.id);
      let bg = this.bombMeshes.get(b.id);
      if (!bg) {
        bg = new THREE.Group();
        const orb = new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.36, 1),
          new THREE.MeshStandardMaterial({
            color: '#007efc',
            emissive: '#3b9bff',
            emissiveIntensity: 1.2,
            roughness: 0.2,
          }),
        );
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.05, 6, 16), this.pbr.brassMat);
        bg.add(orb, band);
        this.fxGroup.add(bg);
        this.bombMeshes.set(b.id, bg);
      }
      bg.position.set(toWorldX(b.x), toWorldY(b.y), 0.1);
      bg.rotation.y = t * 3;
      bg.rotation.x = t * 2;
    }
    for (const [id, bg] of this.bombMeshes) {
      if (!aliveBombs.has(id)) {
        this.fxGroup.remove(bg);
        this.bombMeshes.delete(id);
      }
    }

    // 4. Projectiles
    const aliveProj = new Set<number>();
    for (const pr of engine.projectiles) {
      aliveProj.add(pr.id);
      let pm = this.projMeshes.get(pr.id);
      if (!pm) {
        pm = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 10, 8),
          new THREE.MeshBasicMaterial({ color: pr.color }),
        );
        this.fxGroup.add(pm);
        this.projMeshes.set(pr.id, pm);
      }
      (pm.material as THREE.MeshBasicMaterial).color.set(pr.reflected ? '#ffd27a' : pr.color);
      pm.position.set(toWorldX(pr.x), toWorldY(pr.y), 0.15);
    }
    for (const [id, pm] of this.projMeshes) {
      if (!aliveProj.has(id)) {
        this.fxGroup.remove(pm);
        this.projMeshes.delete(id);
      }
    }

    // 5. Instanced 3D Sparks & Shockwave Rings
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let sparkIdx = 0;
    let ringIdx = 0;

    for (const rp of this.ringPool) rp.mesh.visible = false;

    for (const pt of engine.particles) {
      if (pt.kind === 'ring' && pt.radius && ringIdx < this.ringPool.length) {
        const slot = this.ringPool[ringIdx++];
        slot.mesh.visible = true;
        slot.mesh.position.set(toWorldX(pt.x), toWorldY(pt.y), 0.25);
        const s = Math.max(0.2, pt.radius / PX_PER_UNIT);
        slot.mesh.scale.set(s, s, 1);
        slot.mat.color.set(pt.color);
        slot.mat.opacity = pt.alpha * 0.85;
      } else if (pt.kind === 'spark' && sparkIdx < 140) {
        dummy.position.set(toWorldX(pt.x), toWorldY(pt.y), 0.2);
        const sc = Math.max(0.2, (pt.size / 4) * pt.alpha);
        dummy.scale.setScalar(sc);
        dummy.rotation.set(t * 5 + sparkIdx, t * 3, 0);
        dummy.updateMatrix();
        this.sparkInstanced.setMatrixAt(sparkIdx, dummy.matrix);
        this.sparkInstanced.setColorAt(sparkIdx, color.set(pt.color));
        sparkIdx++;
      }
    }
    this.sparkInstanced.count = sparkIdx;
    this.sparkInstanced.instanceMatrix.needsUpdate = true;
    if (this.sparkInstanced.instanceColor) this.sparkInstanced.instanceColor.needsUpdate = true;

    // 6. Blast-Zone Beam decay
    if (this.blastBeamLife > 0) {
      this.blastBeamLife -= 1;
      this.blastBeamMat.opacity = (this.blastBeamLife / 24) * 0.9;
      if (this.blastBeamLife === 0) this.blastBeam.visible = false;
    }
  }

  private updateCamera(engine: GameEngine): void {
    const isPortrait = this.cssHeight > this.cssWidth * 1.05;
    const px = toWorldX(engine.player.x + engine.player.w * 0.5);
    const py = toWorldY(engine.player.y + engine.player.h * 0.5);

    let targetX = toWorldX(engine.camX);
    let targetY = toWorldY(engine.camY) + 0.6;
    let targetZ = 24.5 / engine.camZoom;

    if (isPortrait) {
      // Mobile-first portrait framing: stay tight & readable on the knight and nearest threat,
      // lifted cleanly above the bottom thumbstick & action cluster!
      targetX = Math.max(-7.5, Math.min(7.5, px * 0.72 + targetX * 0.28));
      targetY = Math.max(-3.2, Math.min(3.5, py * 0.5 + 0.2)) - 1.3;
      targetZ = 18.2;
    }

    // Brief dramatic zoom-in on Ring-Out KO!
    if (this.koZoomFrames > 0) {
      this.koZoomFrames -= 1;
      targetZ *= 0.88;
    }

    this.smoothCamX += (targetX - this.smoothCamX) * 0.1;
    this.smoothCamY += (targetY - this.smoothCamY) * 0.1;
    this.smoothCamZ += (targetZ - this.smoothCamZ) * 0.09;

    const shake = engine.screenShake * engine.shakeScale * 0.055;
    const sx = shake > 0 ? (Math.random() - 0.5) * shake * 2 : 0;
    const sy = shake > 0 ? (Math.random() - 0.5) * shake * 2 : 0;

    this.camera.position.set(this.smoothCamX + sx, this.smoothCamY + 1.45 + sy, this.smoothCamZ);
    this.camera.lookAt(this.smoothCamX, this.smoothCamY - 0.1, 0);
  }

  private projectToHud(wx: number, wy: number, wz = 0): { x: number; y: number } {
    const v = new THREE.Vector3(wx, wy, wz).project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * this.hudCanvas.width,
      y: (-v.y * 0.5 + 0.5) * this.hudCanvas.height,
    };
  }

  private renderHudOverlay(engine: GameEngine, sound: SoundEngine): void {
    const ctx = this.hudCtx;
    const cw = this.hudCanvas.width;
    const ch = this.hudCanvas.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const isPortrait = this.cssHeight > this.cssWidth * 1.05;

    ctx.clearRect(0, 0, cw, ch);
    if (!engine.running) return;

    // 1. Enemy Fracture % & Tempo-Break Stun Tags with automatic screen-space de-overlapping
    ctx.textAlign = 'center';
    const placedLabels: Array<{ x: number; y: number }> = [];
    for (const e of engine.enemies) {
      if (e.kind === 'boss') continue;
      const p = this.projectToHud(toWorldX(e.x + e.w * 0.5), toWorldY(e.y - 20), 0);
      let ly = p.y;
      for (const prev of placedLabels) {
        if (Math.abs(prev.x - p.x) < 42 * dpr && Math.abs(prev.y - ly) < 18 * dpr) {
          ly -= 20 * dpr;
        }
      }
      placedLabels.push({ x: p.x, y: ly });

      const pct = Math.round(e.fracture);
      ctx.font = `800 ${Math.round(13 * dpr)}px "JetBrains Mono", monospace`;
      ctx.fillStyle = 'rgba(4, 13, 29, 0.85)';
      ctx.fillText(`${pct}%`, p.x + 1.5 * dpr, ly + 1.5 * dpr);
      ctx.fillStyle = pct >= 90 ? '#ef4444' : pct >= 45 ? '#ffd27a' : '#eef4ff';
      ctx.fillText(`${pct}%`, p.x, ly);

      if (e.armor > 0) {
        ctx.fillStyle = '#5aaeff';
        ctx.fillText('◆'.repeat(e.armor), p.x, ly - 15 * dpr);
      }
      if (e.stunnedFrames > 0) {
        ctx.fillStyle = '#ffd27a';
        ctx.fillText('STUNNED', p.x, ly - 28 * dpr);
      }
    }

    // 2. Floating Combat Callouts lifted cleanly above fighter silhouettes
    for (const c of engine.callouts) {
      const p = this.projectToHud(toWorldX(c.x), toWorldY(c.y - 34), 0.3);
      ctx.save();
      ctx.globalAlpha = Math.min(1, (c.life / c.maxLife) * 1.4);
      ctx.font = `800 ${Math.round(15 * c.scale * dpr)}px "JetBrains Mono", monospace`;
      ctx.fillStyle = 'rgba(4, 13, 29, 0.9)';
      ctx.fillText(c.text, p.x + 2 * dpr, p.y + 2 * dpr);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, p.x, p.y);
      ctx.restore();
    }

    // 3. Training Dojo Hitbox Overlay projected onto 3D space
    if (engine.showHitboxes) {
      ctx.save();
      for (const hb of engine.hitboxes) {
        const tl = this.projectToHud(toWorldX(hb.x), toWorldY(hb.y), 0);
        const br = this.projectToHud(toWorldX(hb.x + hb.w), toWorldY(hb.y + hb.h), 0);
        ctx.fillStyle = hb.isOnBeat ? 'rgba(245, 179, 53, 0.25)' : 'rgba(90, 174, 255, 0.22)';
        ctx.strokeStyle = hb.isOnBeat ? '#ffd27a' : '#5aaeff';
        ctx.lineWidth = 2 * dpr;
        ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
        ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      }
      ctx.restore();
    }

    // 4. Converging Golden Beat Pocket Prism Indicator
    const beatClock = sound.getBeatClock();
    const cx = cw * 0.5;
    const y = isPortrait ? ch * 0.21 : ch - 84 * dpr;
    const trackHalf = (isPortrait ? 82 : 112) * dpr;

    ctx.save();
    ctx.strokeStyle = 'rgba(166, 198, 245, 0.28)';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(cx - trackHalf, y);
    ctx.lineTo(cx + trackHalf, y);
    ctx.stroke();

    const dist = (1 - beatClock.beatPhase) * trackHalf;
    ctx.fillStyle = `rgba(255, 210, 122, ${0.3 + beatClock.beatPhase * 0.7})`;
    ctx.fillRect(cx - dist - 2 * dpr, y - 7 * dpr, 4 * dpr, 14 * dpr);
    ctx.fillRect(cx + dist - 2 * dpr, y - 7 * dpr, 4 * dpr, 14 * dpr);

    const dSize = (8 + engine.beatPulse * 4) * dpr;
    ctx.translate(cx, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle =
      engine.styleRank === 'S' || engine.styleRank === 'SS' || engine.styleRank === 'SSS'
        ? '#ffd27a'
        : '#5aaeff';
    ctx.shadowColor = '#ffd27a';
    ctx.shadowBlur = (10 + engine.beatPulse * 14) * dpr;
    ctx.fillRect(-dSize / 2, -dSize / 2, dSize, dSize);
    ctx.restore();
  }

  dispose(): void {
    this.pbr.dispose();
    this.renderer.dispose();
  }
}
