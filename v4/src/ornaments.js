import * as T from 'three';
import { CUE, smooth } from './config.js';

function studioReflection(renderer) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const base = ctx.createLinearGradient(0, 0, 0, 256);
  base.addColorStop(0, '#70849b');
  base.addColorStop(.34, '#39465a');
  base.addColorStop(.56, '#152131');
  base.addColorStop(.81, '#0b101a');
  base.addColorStop(1, '#242b35');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 256);
  const softbox = (x, y, rx, ry, color, angle = 0) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(rx, ry);
    const glow = ctx.createRadialGradient(0, 0, .1, 0, 0, 1);
    glow.addColorStop(0, color);
    glow.addColorStop(.21, color);
    glow.addColorStop(1, '#0000');
    ctx.fillStyle = glow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  };
  softbox(87, 94, 53, 44, '#fff9f1', -.22);
  softbox(72, 86, 20, 32, '#feffff', -.25);
  softbox(304, 89, 78, 39, '#ecf4ff', .37);
  softbox(456, 124, 28, 67, '#85b9dd', .13);
  softbox(217, 161, 102, 16, '#7f9fb4', -.09);
  const source = new T.CanvasTexture(canvas);
  source.mapping = T.EquirectangularReflectionMapping;
  source.colorSpace = T.SRGBColorSpace;
  const pmrem = new T.PMREMGenerator(renderer);
  const target = pmrem.fromEquirectangular(source);
  source.dispose();
  pmrem.dispose();
  return target;
}

function engravedFinish() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#303030';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#8b8b8b';
  ctx.lineWidth = 1;
  for (const y of [39, 42, 64, 86, 89]) {
    ctx.beginPath();
    for (let x = 0; x <= 256; x++) ctx.lineTo(x, y + Math.sin(x / 256 * Math.PI * 16) * (y === 64 ? 7 : 0));
    ctx.stroke();
  }
  return new T.CanvasTexture(canvas);
}

export function buildOrnaments(group, scene, renderer, ornaments) {
  const reflection = studioReflection(renderer);
  scene.environment = reflection.texture;
  scene.environmentIntensity = 1.58;
  const blue = new T.DirectionalLight(0x9bd6ff, 1.4);
  blue.position.set(-4, 6, 6);
  const rim = new T.DirectionalLight(0xc9eaff, 2.65);
  rim.position.set(4, 9, -7);
  const fill = new T.PointLight(0x91baff, 6, 7, 2);
  fill.position.set(1, .64, 2.1);
  scene.add(blue, rim, fill, new T.HemisphereLight(0xd6edff, 0x183151, .75));
  const flash = new T.PointLight(0x8ad8ff, 0, 3, 2);
  group.add(flash);

  const materials = [
    new T.MeshPhysicalMaterial({ metalness: .82, roughness: .30, clearcoat: .26, clearcoatRoughness: .25 }),
    new T.MeshPhysicalMaterial({ metalness: .78, roughness: .37, roughnessMap: engravedFinish(), clearcoat: .24, clearcoatRoughness: .20 }),
  ];
  const palette = [0xffa927, 0xcbe3fa, 0xefba5d, 0x49abd4].map((color) => new T.Color(color));
  const sphere = new T.SphereGeometry(1, 32, 24);
  const cases = [ornaments.filter(o => o.seed < .65), ornaments.filter(o => o.seed >= .65)];
  const balls = cases.map((items, i) => {
    const mesh = new T.InstancedMesh(sphere, materials[i], items.length);
    items.forEach((ornament, j) => {
      ornament.mesh = mesh;
      ornament.index = j;
      mesh.setColorAt(j, palette[ornament.color]);
    });
    return mesh;
  });
  const capMat = new T.MeshStandardMaterial({ color: 0xbb9f70, metalness: .86, roughness: .33 });
  const caps = new T.InstancedMesh(new T.CylinderGeometry(.38, .44, .30, 12), capMat, ornaments.length);
  const strings = new T.InstancedMesh(new T.CylinderGeometry(.007, .007, 1, 5), capMat, ornaments.length);
  const instances = [...balls, caps, strings];
  for (const mesh of instances) {
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  const object = new T.Object3D();
  let lastTime = -100;

  function update(t, beam, intensity) {
    flash.position.copy(beam);
    flash.intensity = intensity;
    const stable = CUE.drawEnd + 3.15;
    if (t === lastTime || (t > stable && lastTime > stable)) return;
    lastTime = t;
    ornaments.forEach(({ anchor, radius, birth, seed, mesh, index }, i) => {
      const age = t - birth;
      const present = smooth(0, .62, age);
      const pop = present * (1 + .14 * Math.sin(Math.PI * smooth(.24, 1.1, age)) * (1 - smooth(.8, 1.45, age)));
      const r = Math.max(.00001, radius * pop);
      const hang = .085 + radius * .72;
      object.position.copy(anchor);
      object.position.y -= hang + radius * .72;
      object.rotation.set(seed * .33, seed * 6.28, seed * .18);
      object.scale.setScalar(r);
      object.updateMatrix();
      mesh.setMatrixAt(index, object.matrix);
      object.rotation.set(0, 0, 0);
      object.position.y += r * .96;
      object.updateMatrix();
      caps.setMatrixAt(i, object.matrix);
      object.position.y = anchor.y - hang * .5;
      object.scale.set(present, Math.max(.00001, hang * present), present);
      object.updateMatrix();
      strings.setMatrixAt(i, object.matrix);
    });
    for (const mesh of instances) mesh.instanceMatrix.needsUpdate = true;
  }
  return { update, count: ornaments.length };
}
