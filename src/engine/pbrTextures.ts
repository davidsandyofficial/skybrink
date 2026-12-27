import * as THREE from 'three';

export interface SkybrinkPbrLibrary {
  limestoneMat: THREE.MeshStandardMaterial;
  slateRockMat: THREE.MeshStandardMaterial;
  crumbleStoneMat: THREE.MeshStandardMaterial;
  mossTrimMat: THREE.MeshStandardMaterial;
  brassMat: THREE.MeshStandardMaterial;
  fretInlayMat: THREE.MeshStandardMaterial;
  bannerMat: THREE.MeshStandardMaterial;
  skyEnvMap: THREE.Texture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable for PBR texture synthesis');
  return [c, ctx];
}

function deterministicNoise(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Generates cracked sandstone & weathered limestone flagstone diffuse + bump + roughness maps.
 */
function buildLimestoneTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [diffC, diff] = makeCanvas(size, size);
  const [bumpC, bump] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);

  // Base warm sandstone-limestone with subtle cobalt-weathered undertone
  diff.fillStyle = '#9b968d';
  diff.fillRect(0, 0, size, size);
  bump.fillStyle = '#a8a8a8';
  bump.fillRect(0, 0, size, size);
  rough.fillStyle = '#c8c8c8';
  rough.fillRect(0, 0, size, size);

  // Flagstone ashlar masonry blocks
  const rows = 4;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    const cols = 4;
    const colW = size / cols;
    const offset = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const bx = c * colW + offset;
      const by = r * rowH;
      const shade = Math.floor(deterministicNoise(c, r, 1) * 28 - 14);
      const warm = Math.floor(deterministicNoise(c, r, 2) * 18);

      diff.fillStyle = `rgb(${156 + shade + warm}, ${149 + shade + Math.floor(warm * 0.6)}, ${138 + shade})`;
      diff.fillRect(bx + 4, by + 4, colW - 8, rowH - 8);

      // Subtle bevel highlight on stone top edge
      diff.fillStyle = 'rgba(255, 240, 210, 0.14)';
      diff.fillRect(bx + 4, by + 4, colW - 8, 5);

      // Carved stone relief in bump map
      const bVal = 175 + Math.floor(shade * 0.8);
      bump.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bump.fillRect(bx + 4, by + 4, colW - 8, rowH - 8);

      // Mortar groove (dark + low bump + high roughness)
      diff.strokeStyle = '#38465d';
      diff.lineWidth = 5;
      diff.strokeRect(bx + 2, by + 2, colW - 4, rowH - 4);
      bump.strokeStyle = '#242424';
      bump.lineWidth = 6;
      bump.strokeRect(bx + 2, by + 2, colW - 4, rowH - 4);
      rough.strokeStyle = '#f0f0f0';
      rough.lineWidth = 6;
      rough.strokeRect(bx + 2, by + 2, colW - 4, rowH - 4);

      // Organic micro-cracks across flagstones
      if (deterministicNoise(c, r, 9) > 0.35) {
        const sx = bx + 18 + deterministicNoise(c, r, 10) * (colW - 36);
        const sy = by + 16 + deterministicNoise(c, r, 11) * (rowH - 32);
        diff.strokeStyle = 'rgba(38, 48, 66, 0.45)';
        diff.lineWidth = 1.6;
        bump.strokeStyle = '#3a3a3a';
        bump.lineWidth = 2.2;
        for (const ctx of [diff, bump]) {
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + 16, sy + 12);
          ctx.lineTo(sx + 28, sy + 6);
          ctx.stroke();
        }
      }
    }
  }

  // Fine mineral grain speckles
  for (let i = 0; i < 3600; i++) {
    const x = Math.floor(deterministicNoise(i, 1, 33) * size);
    const y = Math.floor(deterministicNoise(i, 2, 33) * size);
    const v = deterministicNoise(i, 3, 33);
    diff.fillStyle = v > 0.5 ? 'rgba(255, 245, 224, 0.08)' : 'rgba(22, 36, 58, 0.1)';
    diff.fillRect(x, y, 2, 2);
    const rShade = Math.floor(170 + v * 70);
    rough.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
    rough.fillRect(x, y, 3, 3);
  }

  // Weathered moss tufts near mortar seams
  for (let i = 0; i < 42; i++) {
    const mx = deterministicNoise(i, 4, 71) * size;
    const my = Math.floor(deterministicNoise(i, 5, 71) * rows) * rowH;
    diff.fillStyle = 'rgba(72, 112, 82, 0.34)';
    diff.beginPath();
    diff.arc(mx, my, 6 + deterministicNoise(i, 6, 71) * 10, 0, Math.PI * 2);
    diff.fill();
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 1);
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  return {
    map: configure(diffC, true),
    bumpMap: configure(bumpC, false),
    roughnessMap: configure(roughC, false),
  };
}

/**
 * Generates weathered cobalt-slate cliff rock textures for floating island undersides & cathedral arches.
 */
function buildSlateRockTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const [diffC, diff] = makeCanvas(size, size);
  const [bumpC, bump] = makeCanvas(size, size);

  const grad = diff.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#3a5173');
  grad.addColorStop(0.5, '#253959');
  grad.addColorStop(1, '#14223b');
  diff.fillStyle = grad;
  diff.fillRect(0, 0, size, size);

  bump.fillStyle = '#808080';
  bump.fillRect(0, 0, size, size);

  // Stratified cliff strata ridges
  for (let i = 0; i < 38; i++) {
    const y = deterministicNoise(i, 1, 91) * size;
    const h = 4 + deterministicNoise(i, 2, 91) * 14;
    diff.fillStyle = i % 2 === 0 ? 'rgba(130, 165, 212, 0.14)' : 'rgba(8, 17, 34, 0.28)';
    diff.fillRect(0, y, size, h);
    bump.fillStyle = i % 2 === 0 ? '#bcbcbc' : '#424242';
    bump.fillRect(0, y, size, h);
  }

  const map = new THREE.CanvasTexture(diffC);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(bumpC);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

/**
 * Generates brushed ancient brass & weathered patina roughness map.
 */
function buildBrassTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const [diffC, diff] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);

  const g = diff.createLinearGradient(0, 0, size, size);
  g.addColorStop(0, '#f7cd6d');
  g.addColorStop(0.5, '#d4982a');
  g.addColorStop(1, '#b67818');
  diff.fillStyle = g;
  diff.fillRect(0, 0, size, size);

  rough.fillStyle = '#4c4c4c';
  rough.fillRect(0, 0, size, size);

  // Fine brushed anisotropic horizontal streaks
  for (let i = 0; i < 480; i++) {
    const y = deterministicNoise(i, 1, 55) * size;
    diff.fillStyle = i % 2 === 0 ? 'rgba(255, 245, 210, 0.14)' : 'rgba(90, 52, 6, 0.12)';
    diff.fillRect(0, y, size, 1.5);
    const rv = 55 + Math.floor(deterministicNoise(i, 2, 55) * 60);
    rough.fillStyle = `rgb(${rv},${rv},${rv})`;
    rough.fillRect(0, y, size, 2);
  }

  const map = new THREE.CanvasTexture(diffC);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;

  const roughnessMap = new THREE.CanvasTexture(roughC);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  return { map, roughnessMap };
}

/**
 * Generates woven golden shrine banner cloth with geometric gold crest motif.
 */
function buildBannerTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#e3a228');
  g.addColorStop(0.65, '#c47b16');
  g.addColorStop(1, '#7c3f0b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);

  // Woven horizontal linen threads
  ctx.fillStyle = 'rgba(255, 235, 185, 0.12)';
  for (let y = 0; y < 256; y += 4) ctx.fillRect(0, y, 128, 1);

  // Skybrink diamond crest emblem
  ctx.strokeStyle = '#fff2c9';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(64, 42);
  ctx.lineTo(96, 92);
  ctx.lineTo(64, 152);
  ctx.lineTo(32, 92);
  ctx.closePath();
  ctx.stroke();

  // Border trim
  ctx.fillStyle = '#0c2246';
  ctx.fillRect(0, 0, 10, 256);
  ctx.fillRect(118, 0, 10, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds a warm golden-hour cobalt sky PMREM environment map for real-time PBR metallic reflections.
 */
function buildGoldenHourEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(40, 24, 16);
  const [skyC, skyCtx] = makeCanvas(256, 128);
  const g = skyCtx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#071c40');
  g.addColorStop(0.45, '#194580');
  g.addColorStop(0.68, '#d98f46');
  g.addColorStop(0.82, '#ffd796');
  g.addColorStop(1, '#263a5c');
  skyCtx.fillStyle = g;
  skyCtx.fillRect(0, 0, 256, 128);

  // Bright golden sun disc on upper-right
  const sun = skyCtx.createRadialGradient(195, 58, 2, 195, 58, 28);
  sun.addColorStop(0, '#ffffff');
  sun.addColorStop(0.3, '#ffe4a8');
  sun.addColorStop(1, 'rgba(255, 210, 122, 0)');
  skyCtx.fillStyle = sun;
  skyCtx.fillRect(0, 0, 256, 128);

  const skyTex = new THREE.CanvasTexture(skyC);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const domeMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  const envRT = pmrem.fromScene(envScene, 0.04);
  domeGeo.dispose();
  domeMat.dispose();
  skyTex.dispose();
  pmrem.dispose();

  return envRT.texture;
}

export function createPbrLibrary(renderer: THREE.WebGLRenderer): SkybrinkPbrLibrary {
  const lime = buildLimestoneTextures();
  const slate = buildSlateRockTextures();
  const brass = buildBrassTextures();
  const bannerTex = buildBannerTexture();
  const skyEnvMap = buildGoldenHourEnvMap(renderer);

  const limestoneMat = new THREE.MeshStandardMaterial({
    map: lime.map,
    bumpMap: lime.bumpMap,
    bumpScale: 0.08,
    roughnessMap: lime.roughnessMap,
    roughness: 0.86,
    metalness: 0.05,
  });

  const slateRockMat = new THREE.MeshStandardMaterial({
    map: slate.map,
    bumpMap: slate.bumpMap,
    bumpScale: 0.14,
    roughness: 0.9,
    metalness: 0.08,
  });

  const crumbleStoneMat = new THREE.MeshStandardMaterial({
    map: lime.map,
    bumpMap: lime.bumpMap,
    bumpScale: 0.11,
    color: new THREE.Color('#c8b099'),
    roughness: 0.88,
    metalness: 0.06,
  });

  const mossTrimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#4a7a5c'),
    roughness: 0.92,
    metalness: 0.02,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    map: brass.map,
    roughnessMap: brass.roughnessMap,
    roughness: 0.3,
    metalness: 0.88,
  });

  const fretInlayMat = new THREE.MeshStandardMaterial({
    map: brass.map,
    roughness: 0.25,
    metalness: 0.9,
    emissive: new THREE.Color('#f5b335'),
    emissiveIntensity: 0.28,
  });

  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex,
    roughness: 0.78,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });

  return {
    limestoneMat,
    slateRockMat,
    crumbleStoneMat,
    mossTrimMat,
    brassMat,
    fretInlayMat,
    bannerMat,
    skyEnvMap,
    dispose: () => {
      lime.map.dispose();
      lime.bumpMap.dispose();
      lime.roughnessMap.dispose();
      slate.map.dispose();
      slate.bumpMap.dispose();
      brass.map.dispose();
      brass.roughnessMap.dispose();
      bannerTex.dispose();
      skyEnvMap.dispose();
      limestoneMat.dispose();
      slateRockMat.dispose();
      crumbleStoneMat.dispose();
      mossTrimMat.dispose();
      brassMat.dispose();
      fretInlayMat.dispose();
      bannerMat.dispose();
    },
  };
}
