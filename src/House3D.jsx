import { useEffect, useRef, useState } from 'react';
import { ACESFilmicToneMapping, AmbientLight, CanvasTexture, Color, CylinderGeometry, DirectionalLight, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator, PerspectiveCamera, PlaneGeometry, Scene, SphereGeometry, Vector2, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { DeviceIcon, describeState } from './device.jsx';

const WALL = 0.9;
const HEIGHT = { light: 1.5, ac: 1.25, tv: 0.9, switch: 1.05, plug: 0.5, usb: 0.5, usbc: 0.5, outlet: 0.5, camera: 1.7 };
const wallHeight = type => HEIGHT[type] ?? 0.5;
const FLOOR_OFF = new Color('#10201c');
const FLOOR_ON = new Color('#c9913f');
const box = new RoundedBoxGeometry(1, 1, 1, 4, 0.18);
const ball = new SphereGeometry(0.12, 20, 16);
const cyl = new CylinderGeometry(1, 1, 1, 16);
const disc = new PlaneGeometry(1, 1);
// Sombra de contato suave (um "blob" com gradiente), gerada uma vez.
const blobTexture = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(0,0,0,0.33)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new CanvasTexture(canvas);
})();
const SHAPES = { ac: [0.9, 0.24, 0.2], tv: [1.1, 0.6, 0.07], switch: [0.22, 0.3, 0.06], plug: [0.16, 0.16, 0.16], usb: [0.16, 0.16, 0.16], usbc: [0.16, 0.16, 0.16], outlet: [0.22, 0.16, 0.22], camera: [0.24, 0.2, 0.26] };

function addBox(group, material, [w, h, d], [x, y, z]) {
  const mesh = new Mesh(box, material);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  group.add(mesh);
}

/** Cena three.js que só desenha quando algo muda: parada, não gasta bateria nem processador do tablet. */
class HouseScene {
  constructor(canvas, onFrame, effects = 'off') {
    this.onFrame = onFrame;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new Scene();
    // Reflexo e luz de ambiente gerados em runtime (sem baixar HDRI): dá material "de verdade".
    const pmrem = new PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.035).texture;
    pmrem.dispose();
    this.scene.add(new AmbientLight('#cfe9df', 0.5));
    const sun = new DirectionalLight('#ffffff', 1.3);
    sun.position.set(-4, 10, 6);
    this.scene.add(sun);
    this.camera = new PerspectiveCamera(32, 1, 0.1, 400);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.maxPolarAngle = 1.3;
    this.controls.addEventListener('change', () => this.invalidate());
    this.controls.addEventListener('start', () => { this.touched = true; });
    this.wall = new MeshStandardMaterial({ color: '#7fa598', roughness: 0.92, metalness: 0 });
    this.gadgetOff = new MeshStandardMaterial({ color: '#cdddd6', roughness: 0.55, metalness: 0.12 });
    this.gadgetOn = new MeshStandardMaterial({ color: '#eafff6', emissive: '#4fd6a4', emissiveIntensity: 0.9, roughness: 0.4, metalness: 0.12 });
    this.bulbOn = new MeshStandardMaterial({ color: '#fff1cf', emissive: '#ffc861', emissiveIntensity: 1.2, roughness: 0.4, metalness: 0 });
    this.screenOff = new MeshStandardMaterial({ color: '#1b2a28', roughness: 0.45, metalness: 0.25 });
    this.screenOn = new MeshStandardMaterial({ color: '#15304a', emissive: '#2f6bff', emissiveIntensity: 0.25, roughness: 0.4, metalness: 0.2 });
    this.detail = new MeshStandardMaterial({ color: '#394a45', roughness: 0.6, metalness: 0.35 });
    this.wood = new MeshStandardMaterial({ color: '#3a2c22', roughness: 0.75, metalness: 0.05 });
    this.fabric = new MeshStandardMaterial({ color: '#3b4a63', roughness: 0.85, metalness: 0 });
    this.ceramic = new MeshStandardMaterial({ color: '#b9c3c3', roughness: 0.4, metalness: 0.1 });
    this.metal = new MeshStandardMaterial({ color: '#2b3136', roughness: 0.5, metalness: 0.5 });
    this.blob = new MeshBasicMaterial({ map: blobTexture, transparent: true, depthWrite: false });
    this.slow = 0;
    this.floors = new Map();
    this.house = new Group();
    this.gadgets = new Group();
    this.scene.add(this.house, this.gadgets);
    // Brilho (bloom) só no que passa do limiar: aparelhos ligados e luzes acesas.
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(1, 1), 0.45, 0.4, 1.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.setEffects(effects);
  }

  setEffects(level) {
    const presets = { off: { on: false }, soft: { on: true, strength: 0.22, radius: 0.3, threshold: 1.05 }, full: { on: true, strength: 0.5, radius: 0.4, threshold: 1.0 } };
    const preset = presets[level] || presets.off;
    this.bloom.enabled = preset.on;
    this.slow = 0;
    if (preset.on) { this.bloom.strength = preset.strength; this.bloom.radius = preset.radius; this.bloom.threshold = preset.threshold; }
    this.invalidate();
  }

  // Móveis estilizados por tipo de cômodo (deduzido do nome), só para dar vida.
  furnish(name, x, y, w, h) {
    const n = (name || '').toLowerCase();
    const cx = x + w / 2, cz = y + h / 2;
    const add = (mat, size, pos) => addBox(this.house, mat, size, pos);
    const has = (...keys) => keys.some(k => n.includes(k));
    if (has('cozinha', 'copa')) {
      add(this.wood, [w * 0.7, 0.44, h * 0.14], [cx, 0.22, y + h * 0.1]);
      add(this.metal, [w * 0.7, 0.05, h * 0.16], [cx, 0.46, y + h * 0.1]);
    } else if (has('banheiro', 'lavabo', 'toalete', 'wc')) {
      add(this.ceramic, [Math.min(w, h) * 0.22, 0.4, Math.min(w, h) * 0.28], [x + w * 0.22, 0.2, y + h * 0.25]);
      add(this.ceramic, [Math.min(w, h) * 0.3, 0.12, Math.min(w, h) * 0.2], [x + w * 0.74, 0.46, y + h * 0.22]);
    } else if (has('suíte', 'suite', 'quarto', 'dorm')) {
      add(this.fabric, [w * 0.46, 0.22, h * 0.5], [cx, 0.11, cz + h * 0.02]);
      add(this.wood, [w * 0.5, 0.34, 0.08], [cx, 0.17, cz - h * 0.24]);
      add(this.ceramic, [w * 0.18, 0.08, h * 0.1], [cx, 0.26, cz - h * 0.12]);
    } else if (has('sala', 'estar', 'living')) {
      add(this.fabric, [w * 0.5, 0.18, h * 0.2], [cx, 0.09, y + h * 0.78]);
      add(this.fabric, [w * 0.5, 0.26, 0.08], [cx, 0.13, y + h * 0.86]);
    } else if (has('escrit', 'office')) {
      add(this.wood, [w * 0.5, 0.05, h * 0.2], [cx, 0.42, y + h * 0.22]);
      add(this.metal, [0.05, 0.42, 0.05], [cx - w * 0.2, 0.21, y + h * 0.17]);
      add(this.metal, [0.05, 0.42, 0.05], [cx + w * 0.2, 0.21, y + h * 0.17]);
      add(this.fabric, [w * 0.18, 0.18, h * 0.14], [cx, 0.09, y + h * 0.42]);
    }
  }

  setRooms(rooms) {
    this.house.clear();
    this.floors.forEach(material => material.dispose());
    this.floors.clear();
    for (const { id, name, x, y, w, h } of rooms) {
      const material = new MeshStandardMaterial({ color: FLOOR_OFF, roughness: 0.95, metalness: 0 });
      this.floors.set(id, material);
      const t = 0.07;
      addBox(this.house, material, [w - 0.02, 0.1, h - 0.02], [x + w / 2, -0.05, y + h / 2]);
      addBox(this.house, this.wall, [w, WALL, t], [x + w / 2, WALL / 2, y + t / 2]);
      addBox(this.house, this.wall, [t, WALL, h - 2 * t], [x + t / 2, WALL / 2, y + h / 2]);
      // As paredes da frente são baixas para não esconder os cômodos.
      addBox(this.house, this.wall, [w, 0.16, t], [x + w / 2, 0.08, y + h - t / 2]);
      addBox(this.house, this.wall, [t, 0.16, h - 2 * t], [x + w - t / 2, 0.08, y + h / 2]);
      this.furnish(name, x, y, w, h);
    }
    this.bounds = rooms.length ? {
      x1: Math.min(...rooms.map(room => room.x)), z1: Math.min(...rooms.map(room => room.y)),
      x2: Math.max(...rooms.map(room => room.x + room.w)), z2: Math.max(...rooms.map(room => room.y + room.h)),
    } : null;
    this.fit();
  }

  // Monta um modelo simples, mas reconhecível, para cada tipo de aparelho.
  buildGadget(type, on) {
    const group = new Group();
    const body = on ? this.gadgetOn : this.gadgetOff;
    const part = (geometry, material, [sx, sy, sz], [px, py, pz] = [0, 0, 0], rx = 0) => {
      const mesh = new Mesh(geometry, material);
      mesh.scale.set(sx, sy, sz);
      mesh.position.set(px, py, pz);
      if (rx) mesh.rotation.x = rx;
      group.add(mesh);
      return mesh;
    };
    if (type === 'light') {
      part(ball, on ? this.bulbOn : this.gadgetOff, [1, 1, 1]);
      part(cyl, this.detail, [0.05, 0.07, 0.05], [0, 0.14, 0]);
      return group;
    }
    const [w, h, d] = SHAPES[type] || SHAPES.plug;
    if (type === 'tv') {
      part(box, body, [w, h, d]);
      part(disc, on ? this.screenOn : this.screenOff, [w * 0.9, h * 0.82, 1], [0, 0, d / 2 + 0.002]);
      part(box, body, [w * 0.28, 0.05, d + 0.14], [0, -h / 2 - 0.03, 0]);
      return group;
    }
    if (type === 'ac') {
      part(box, body, [w, h, d]);
      for (let i = 0; i < 3; i += 1) part(disc, this.detail, [w * 0.82, 0.02, 1], [0, -h * 0.12 - i * 0.05, d / 2 + 0.002]);
      return group;
    }
    if (type === 'switch') {
      part(box, body, [w, h, d]);
      part(box, on ? this.gadgetOn : this.detail, [w * 0.5, h * 0.6, d * 0.7], [0, 0, d / 2]);
      return group;
    }
    if (type === 'camera') {
      part(box, body, [w, h, d]);
      part(cyl, this.detail, [0.07, 0.06, 0.07], [0, 0, d / 2 + 0.01], Math.PI / 2);
      return group;
    }
    // tomada / usb / usb-c / régua
    part(box, body, [w, h, d]);
    for (const dx of [-0.035, 0.035]) part(cyl, this.detail, [0.018, 0.045, 0.018], [dx, 0, d / 2 + 0.004], Math.PI / 2);
    return group;
  }

  setDevices(devices) {
    this.gadgets.clear();
    const lit = new Map();
    for (const { type, roomId, x, y, wall, state } of devices) {
      const on = state.online && state.power;
      const gadget = this.buildGadget(type, on);
      if (type === 'light') {
        gadget.position.set(x, HEIGHT.light - 0.35, y);
        this.gadgets.add(gadget);
        if (on) lit.set(roomId, Math.max(lit.get(roomId) || 0, 0.35 + (state.brightness ?? 100) / 180));
      } else {
        // Aparelho de parede: a face fina encosta na parede (gira o modelo nas paredes laterais).
        if (wall === 'e' || wall === 'w') gadget.rotation.y = Math.PI / 2;
        gadget.position.set(x, wallHeight(type) - 0.35, y);
        this.gadgets.add(gadget);
        if (!wall) {
          const shadow = new Mesh(disc, this.blob);
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.set(x, 0.015, y);
          shadow.scale.setScalar(0.5);
          this.gadgets.add(shadow);
        }
      }
    }
    this.floors.forEach((material, id) => material.color.copy(FLOOR_OFF).lerp(FLOOR_ON, Math.min(1, lit.get(id) || 0)));
    this.invalidate();
  }

  resize(width, height) {
    if (!width || !height) return;
    this.size = { width, height };
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.touched) this.invalidate(); else this.fit();
  }

  fit() {
    if (!this.bounds || !this.size) return this.invalidate();
    const { x1, x2, z1, z2 } = this.bounds;
    const corners = [x1, x2].flatMap(x => [z1, z2].flatMap(z => [0, 1.6].map(y => new Vector3(x, y, z))));
    const target = new Vector3((x1 + x2) / 2, 0.3, (z1 + z2) / 2);
    const direction = new Vector3(0.42, 1.15, 0.9).normalize();
    this.controls.target.copy(target);
    for (let distance = 4; distance < 300; distance *= 1.04) {
      this.camera.position.copy(target).addScaledVector(direction, distance);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld();
      if (corners.every(corner => { const p = corner.clone().project(this.camera); return p.z < 1 && Math.abs(p.x) < 0.9 && Math.abs(p.y) < 0.84; })) break;
    }
    const distance = this.camera.position.distanceTo(target);
    this.controls.minDistance = distance * 0.3;
    this.controls.maxDistance = distance * 1.8;
    this.touched = false;
    this.controls.update();
    this.invalidate();
  }

  invalidate() {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      if (!this.size) return;
      const t0 = performance.now();
      this.composer.render();
      if (this.bloom.enabled && performance.now() - t0 > 34 && ++this.slow >= 3) {
        this.bloom.enabled = false;
        this.renderer.setPixelRatio(1);
        if (this.size) this.composer.setSize(this.size.width, this.size.height);
        this.invalidate();
      }
      this.onFrame((x, y, z) => {
        const point = new Vector3(x, y, z).project(this.camera);
        return [(point.x + 1) / 2 * this.size.width, (1 - point.y) / 2 * this.size.height];
      });
    });
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.controls.dispose();
    this.floors.forEach(material => material.dispose());
    [this.wall, this.gadgetOff, this.gadgetOn, this.bulbOn, this.screenOff, this.screenOn, this.detail, this.wood, this.fabric, this.ceramic, this.metal, this.blob].forEach(material => material.dispose());
    this.composer.dispose();
    this.renderer.dispose();
  }
}

export default function House3D({ rooms, devices, selectedId, onTap }) {
  const stage = useRef(null);
  const canvas = useRef(null);
  const overlay = useRef(null);
  const scene = useRef(null);
  const [failed, setFailed] = useState(false);
  const placed = devices.filter(device => device.roomId && !device.hidden);
  const perRoom = placed.reduce((map, device) => map.set(device.roomId, (map.get(device.roomId) || 0) + 1), new Map());
  const sizeFor = roomId => Math.round(Math.max(30, Math.min(46, 46 * Math.sqrt(6 / (perRoom.get(roomId) || 1)))));
  const [focused, setFocused] = useState(null);
  const collapsed = roomId => (perRoom.get(roomId) || 0) > 6 && focused !== roomId;
  const plan = JSON.stringify(rooms);

  useEffect(() => {
    let house;
    try {
      let level = 'off';
      try { level = localStorage.getItem('ninho-effects') || 'off'; } catch { /* ignore */ }
      house = new HouseScene(canvas.current, project => {
        for (const element of overlay.current?.children || []) {
          const [x, y] = project(...element.dataset.at.split(',').map(Number));
          element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        }
      }, level);
    } catch {
      setFailed(true);
      return undefined;
    }
    scene.current = house;
    const onEffects = event => house.setEffects(event.detail);
    window.addEventListener('ninho-effects', onEffects);
    const observer = new ResizeObserver(([entry]) => house.resize(entry.contentRect.width, entry.contentRect.height));
    observer.observe(stage.current);
    return () => { window.removeEventListener('ninho-effects', onEffects); observer.disconnect(); house.dispose(); scene.current = null; };
  }, []);

  useEffect(() => { scene.current?.setRooms(JSON.parse(plan)); }, [plan]);
  useEffect(() => { scene.current?.setDevices(placed); });

  if (failed) return <div className="notice"><p>Este navegador não abre o mapa 3D. Use a lista de aparelhos.</p></div>;
  return (
    <div className="stage" ref={stage}>
      <canvas ref={canvas} aria-hidden="true" />
      <div className="overlay" ref={overlay}>
        {rooms.filter(room => !collapsed(room.id)).map(room => <span key={room.id} className="room-name" data-at={`${room.x + room.w / 2},0,${room.y + room.h * 0.74}`}>{room.name}</span>)}
        {rooms.filter(room => collapsed(room.id)).map(room => { const here = placed.filter(device => device.roomId === room.id); const on = here.filter(device => device.state.online && device.state.power).length; return (<button key={`chip-${room.id}`} type="button" className="room-chip" aria-label={`Abrir ${room.name}: ${on > 0 ? `${on} ligados` : `${here.length} aparelhos`}`} data-at={`${room.x + room.w / 2},0.7,${room.y + room.h / 2}`} onClick={() => setFocused(room.id)}><b>{room.name}</b><small>{on > 0 ? `${on} ligados` : `${here.length} aparelhos`}</small></button>); })}
        {placed.filter(device => !collapsed(device.roomId)).map(device => (
          <button
            key={device.id} type="button" data-at={`${device.x},${HEIGHT[device.type] ?? 0.5},${device.y}`}
            style={{ width: sizeFor(device.roomId), height: sizeFor(device.roomId) }}
            className={`marker ${device.type}`} data-on={Boolean(device.state.online && device.state.power)} data-offline={!device.state.online}
            data-busy={Boolean(device.busy)} data-selected={device.id === selectedId}
            aria-label={`${device.name}: ${describeState(device)}`} onClick={() => onTap(device)}
          >
            <DeviceIcon type={device.type} size={Math.round(sizeFor(device.roomId) * 0.5)} />
            {device.count > 1 && <small className="count">{device.count}</small>}
          </button>
        ))}
      </div>
      {focused && <button type="button" className="focus-clear" aria-label="Voltar à visão geral" onClick={() => setFocused(null)}>✕ {rooms.find(room => room.id === focused)?.name}</button>}
      <button type="button" className="recenter" onClick={() => scene.current?.fit()}>Centralizar</button>
    </div>
  );
}
