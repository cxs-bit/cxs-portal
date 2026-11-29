import type * as Three from "three";
import { posterReflowDelay, posterStaggerMs, wallSlotLimit, wallSlots, type WallPosition, type WallPoster } from "../lib/wall-posters";

const dimmedPaper = 0.68; // Linear-light multiplier for a subtle reduction on screen.

const paperColors = [
  ["#d8ad67", "#453c38", "#fbebce"],
  ["#99786d", "#47323a", "#f5dfd2"],
  ["#6c8881", "#253a39", "#e7eee1"],
  ["#8692a6", "#303447", "#ebecf4"],
] as const;

type Artwork = { source: CanvasImageSource; width: number; height: number; release: () => void };
type PosterMesh = {
  mesh: Three.Mesh<Three.PlaneGeometry, Three.MeshBasicMaterial>;
  ink: CanvasRenderingContext2D;
  texture: Three.CanvasTexture;
  poster: WallPoster;
  width: number;
  angle: number;
  emphasis: number;
  brightness: number;
  displayedImage?: string;
  request?: { controller: AbortController; signal: AbortSignal; url: string; done: Promise<void> };
};

async function loadArtwork(url: string, signal: AbortSignal): Promise<Artwork> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Poster artwork unavailable");
  const blob = await response.blob();
  signal.throwIfAborted();
  try {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
  } catch {
    // SVG decoding through createImageBitmap varies across browsers.
    signal.throwIfAborted();
    const objectURL = URL.createObjectURL(blob);
    const image = new Image();
    const abort = () => { image.src = ""; };
    signal.addEventListener("abort", abort, { once: true });
    try {
      image.src = objectURL;
      await image.decode();
      return { source: image, width: image.naturalWidth, height: image.naturalHeight, release: () => {} };
    } finally {
      signal.removeEventListener("abort", abort);
      URL.revokeObjectURL(objectURL);
    }
  }
}

function isSleeve(poster: WallPoster) {
  return poster.kind === "track" || poster.kind === "playlist";
}

function frame(ink: CanvasRenderingContext2D, paper: string) {
  const { width, height } = ink.canvas;
  ink.fillStyle = "#2c2625";
  ink.fillRect(0, 0, width, height);
  ink.fillStyle = "#766256";
  ink.fillRect(4, 4, width - 8, height - 8);
  ink.fillStyle = paper;
  ink.fillRect(11, 11, width - 22, height - 22);
}

function drawFallback(ink: CanvasRenderingContext2D, poster: WallPoster) {
  const { width, height } = ink.canvas;
  const hash = Array.from(poster.id).reduce((value, letter) => (value * 31 + letter.codePointAt(0)!) >>> 0, 0);
  const [color, shade, paper] = paperColors[hash % paperColors.length];
  frame(ink, color);
  if (isSleeve(poster)) {
    ink.fillStyle = shade;
    ink.beginPath();
    ink.arc(width * 0.50, height * 0.44, width * 0.34, 0, Math.PI * 2);
    ink.fill();
    ink.strokeStyle = color;
    ink.lineWidth = 2;
    for (const radius of [0.11, 0.17, 0.23, 0.29, 0.32]) {
      ink.beginPath();
      ink.arc(width * 0.50, height * 0.44, width * radius, 0, Math.PI * 2);
      ink.stroke();
    }
    ink.fillStyle = paper;
    ink.beginPath();
    ink.arc(width * 0.50, height * 0.44, width * 0.085, 0, Math.PI * 2);
    ink.fill();
  } else {
    const initials = poster.title.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("");
    ink.fillStyle = shade;
    ink.fillRect(width * 0.12, height * 0.13, width * 0.76, height * 0.56);
    ink.fillStyle = paper;
    ink.font = `bold ${Math.round(height * 0.29)}px Georgia, serif`;
    ink.textAlign = "center";
    ink.textBaseline = "middle";
    ink.fillText(initials.toUpperCase(), width / 2, height * 0.42, width * 0.65);
  }
  ink.fillStyle = shade;
  ink.font = `bold ${Math.round(height * 0.074)}px Georgia, serif`;
  ink.textAlign = "center";
  ink.textBaseline = "middle";
  ink.fillText(poster.title, width / 2, height * 0.866, width * 0.80);
}

function drawArtwork(ink: CanvasRenderingContext2D, poster: WallPoster, image: Artwork) {
  const { width, height } = ink.canvas;
  if (isSleeve(poster)) {
    const side = Math.min(image.width, image.height);
    ink.drawImage(image.source, (image.width - side) / 2, (image.height - side) / 2,
      side, side, 0, 0, width, height);
    return;
  }
  frame(ink, poster.kind === "technology" ? "#e5daca" : "#1c1a1e");
  const margin = poster.kind === "technology" ? width * 0.17 : 15;
  const scale = Math.min((width - margin * 2) / image.width, (height - margin * 2) / image.height);
  const drawnWidth = image.width * scale;
  const drawnHeight = image.height * scale;
  ink.drawImage(image.source, (width - drawnWidth) / 2, (height - drawnHeight) / 2, drawnWidth, drawnHeight);
}

type WallMesh = PosterMesh["mesh"];
type PosterFade = { from: number; to: 0 | 1; delay: number; start?: number };
type Slot = WallPosition & { z: number; angle: number };
type PosterSlide = { from: Slot; to: Slot; delay: number; start?: number };

function sameSlot(a: Slot, b: Slot) {
  return a.x === b.x && a.y === b.y && a.z === b.z && a.angle === b.angle;
}

export function createRecordWall(THREE: typeof Three, motionAllowed: boolean) {
  const wall = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(1, 1);
  const paperTint = new THREE.Color(0xd4cdc5);
  const defaultPositions = new Map<WallMesh, WallPosition>();
  let inspectedId: string | null = null;
  const cache = new Map<string, PosterMesh>();
  const fades = new Map<WallMesh, PosterFade>();
  const slides = new Map<PosterMesh, PosterSlide>();
  let selectable: WallMesh[] = [];
  let entries: PosterMesh[] = [];
  let slots: Slot[] = [];
  let insertion: { id: string; index: number } | undefined;
  let animationFrame: number | undefined;
  let disposed = false;
  let revision = 0;
  let artworkChanged = false;

  function createPoster(poster: WallPoster): PosterMesh {
    const canvas = document.createElement("canvas");
    const squareSize = isSleeve(poster) ? 512 : 256;
    canvas.width = poster.kind === "project" ? 640 : poster.kind === "portrait" ? 408 : squareSize;
    canvas.height = poster.kind === "project" ? 384 : poster.kind === "portrait" ? 512 : squareSize;
    const ink = canvas.getContext("2d")!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map: texture, color: paperTint, toneMapped: false });
    const mesh = new THREE.Mesh(geometry, material);
    drawFallback(ink, poster);
    const width = poster.kind === "project" ? 1.58 : poster.kind === "portrait" ? 1.24 : 1;
    return { mesh, ink, texture, poster, width, angle: 0, emphasis: 0, brightness: 1 };
  }

  function applyPose(entry: PosterMesh) {
    const { mesh, ink, angle, emphasis, brightness } = entry;
    const width = entry.width * (1 + 0.055 * emphasis);
    mesh.scale.set(width, width * ink.canvas.height / ink.canvas.width, 1);
    mesh.rotation.z = angle + Math.sign(angle) * THREE.MathUtils.degToRad(2) * emphasis;
    mesh.material.color.copy(paperTint).multiplyScalar(brightness);
  }

  // The cabinet and posters share the inspection animation's eased progress.
  function inspect(id: string | null) {
    inspectedId = id;
    const changes: Array<(progress: number) => void> = [];
    for (const entry of cache.values()) {
      if (entry.mesh.parent !== wall) continue;
      const active = id !== null && entry.poster.id === id;
      const emphasis = active && motionAllowed ? 1 : 0;
      const brightness = id && !active ? dimmedPaper : 1;
      if (entry.emphasis !== emphasis || entry.brightness !== brightness) {
        const fromEmphasis = entry.emphasis;
        const fromBrightness = entry.brightness;
        changes.push(progress => {
          entry.emphasis = THREE.MathUtils.lerp(fromEmphasis, emphasis, progress);
          entry.brightness = THREE.MathUtils.lerp(fromBrightness, brightness, progress);
          applyPose(entry);
        });
      }
    }
    if (!changes.length) return;
    return (progress: number) => changes.forEach(change => change(progress));
  }

  function loadPoster(entry: PosterMesh, url: string, signal: AbortSignal) {
    if (entry.request?.url === url && !entry.request.signal.aborted) return entry.request.done;
    if (entry.displayedImage === url) return;
    entry.request?.controller.abort();
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    const deadline = AbortSignal.any([active, AbortSignal.timeout(6500)]);
    const done = loadArtwork(url, deadline).then(image => {
      try {
        deadline.throwIfAborted();
        drawArtwork(entry.ink, entry.poster, image);
        entry.texture.needsUpdate = true;
        entry.displayedImage = url;
        artworkChanged = true;
      } finally {
        image.release();
      }
    }).catch(() => {
      if (!active.aborted && entry.displayedImage) {
        drawFallback(entry.ink, entry.poster);
        entry.texture.needsUpdate = true;
        entry.displayedImage = undefined;
        artworkChanged = true;
      }
    }).finally(() => {
      if (entry.request?.controller === controller) {
        entry.request = undefined;
      }
    });
    entry.request = { controller, signal: active, url, done };
    return done;
  }

  function release(entry: PosterMesh) {
    entry.request?.controller.abort();
    entry.mesh.material.dispose();
    entry.texture.dispose();
  }

  function trimCache() {
    for (const [key, entry] of cache) {
      if (cache.size <= wallSlotLimit * 2) break;
      if (!entry.mesh.parent) {
        release(entry);
        cache.delete(key);
      }
    }
  }

  function fade(mesh: WallMesh, to: 0 | 1, index: number) {
    const material = mesh.material;
    if (!motionAllowed || material.opacity === to) {
      fades.delete(mesh);
      material.opacity = to;
      material.transparent = false;
      material.depthWrite = true;
      if (to === 0) wall.remove(mesh);
      return;
    }
    material.transparent = true;
    material.depthWrite = false;
    fades.set(mesh, { from: material.opacity, to, delay: index * posterStaggerMs / (to ? 1 : 2) });
  }

  function moveToSlot(entry: PosterMesh, slot: Slot, animate: boolean, delay = 0) {
    const { x, y, z } = entry.mesh.position;
    const from = { x, y, z, angle: entry.angle };
    if (sameSlot(from, slot)) return slides.delete(entry);
    if (motionAllowed && animate) {
      const current = slides.get(entry);
      if (current && sameSlot(current.to, slot)) return false;
      slides.set(entry, { from, to: slot, delay });
    } else {
      slides.delete(entry);
      entry.mesh.position.set(slot.x, slot.y, slot.z);
      entry.angle = slot.angle;
      applyPose(entry);
    }
    return true;
  }

  function playAnimations(redraw: () => void) {
    if ((!fades.size && !slides.size) || animationFrame !== undefined) return;
    function tick(now: number) {
      animationFrame = undefined;
      for (const [mesh, transition] of fades) {
        transition.start ??= now + transition.delay;
        const progress = THREE.MathUtils.smoothstep(now - transition.start, 0, transition.to ? 300 : 150);
        mesh.material.opacity = THREE.MathUtils.lerp(transition.from, transition.to, progress);
        if (progress === 1) {
          fades.delete(mesh);
          mesh.material.transparent = false;
          mesh.material.depthWrite = true;
          if (transition.to === 0) wall.remove(mesh);
        }
      }
      for (const [entry, transition] of slides) {
        const { from, to } = transition;
        transition.start ??= now + transition.delay;
        if (now < transition.start) continue;
        const progress = THREE.MathUtils.smoothstep(now - transition.start, 0, 220);
        if (progress === 1) {
          moveToSlot(entry, to, false);
          continue;
        }
        const lerp = THREE.MathUtils.lerp;
        entry.mesh.position.set(
          lerp(from.x, to.x, progress),
          lerp(from.y, to.y, progress),
          lerp(from.z, to.z, progress),
        );
        entry.angle = lerp(from.angle, to.angle, progress);
        applyPose(entry);
      }
      redraw();
      if (fades.size || slides.size) animationFrame = requestAnimationFrame(tick);
      else trimCache();
    }
    animationFrame = requestAnimationFrame(tick);
  }

  function settleInsertion(from: number, to: number, dragging: boolean, redraw: () => void) {
    const gap = insertion?.index ?? from;
    const order = entries.slice();
    const [held] = order.splice(from, 1);
    order.splice(to, 0, held);
    order.forEach((entry, index) => {
      if (dragging && entry === held) {
        slides.delete(entry);
        entry.mesh.position.z = slots[slots.length - 1].z + 0.035;
      } else {
        moveToSlot(entry, slots[index], true, entry === held ? 0 : posterReflowDelay(Math.abs(index - gap)));
      }
    });
    playAnimations(redraw);
    redraw();
  }

  function previewInsertion(id: string, x: number, y: number, redraw: () => void) {
    const from = entries.findIndex(entry => entry.poster.id === id);
    if (entries.length < 2 || from < 0) return id;
    // Break ties in favor of the previous preview to keep slot boundaries stable.
    let to = insertion?.id === id ? insertion.index : from;
    const distanceTo = (slot: Slot) => (slot.x - x) ** 2 + (slot.y - y) ** 2;
    let nearest = distanceTo(slots[to]);
    slots.forEach((slot, index) => {
      const distance = distanceTo(slot);
      if (distance < nearest) {
        nearest = distance;
        to = index;
      }
    });
    if (insertion?.id === id && insertion.index === to) {
      redraw();
    } else {
      settleInsertion(from, to, true, redraw);
      insertion = { id, index: to };
    }
    return entries[to].poster.id;
  }

  function endInsertion(id: string, commit: boolean, redraw: () => void) {
    const from = entries.findIndex(entry => entry.poster.id === id);
    if (entries.length < 2 || from < 0 || insertion?.id !== id) return id;
    const to = commit ? insertion.index : from;
    settleInsertion(from, to, false, redraw);
    insertion = undefined;
    return entries[to].poster.id;
  }

  async function setPosters(
    posters: readonly WallPoster[],
    signal: AbortSignal,
    redraw: () => void,
    positions: Readonly<Record<string, WallPosition>> = {},
  ) {
    if (disposed || signal.aborted) return;
    const current = ++revision;
    const visible = posters.slice(0, wallSlotLimit);
    const layout = wallSlots(visible);
    if (!visible.some(poster => poster.id === inspectedId)) inspectedId = null;
    const previous = selectable;
    const mounted = new Set<WallMesh>();
    insertion = undefined;
    slots = [];
    const nextEntries: PosterMesh[] = [];
    defaultPositions.clear();
    let changed = false;
    let moved = 0;
    const loads = visible.map((poster, index) => {
      const key = `${poster.kind}:${poster.id}`;
      const entry = cache.get(key) ?? createPoster(poster);
      cache.delete(key);
      cache.set(key, entry);

      if (entry.poster.image !== poster.image) {
        entry.request?.controller.abort();
      }
      if ((!poster.image && entry.displayedImage) || (!entry.displayedImage && entry.poster.title !== poster.title)) {
        drawFallback(entry.ink, poster);
        entry.texture.needsUpdate = true;
        entry.displayedImage = undefined;
        changed = true;
      }
      entry.poster = poster;

      const { mesh } = entry;
      const [defaultX, defaultY, angle] = layout[index];
      const slot = {
        x: defaultX, y: defaultY, z: index * 0.002, angle: THREE.MathUtils.degToRad(angle),
      };
      const saved = visible.length === 1 && Object.hasOwn(positions, poster.id)
        ? positions[poster.id]
        : undefined;
      slots.push(slot);
      nextEntries.push(entry);
      defaultPositions.set(mesh, { x: defaultX, y: defaultY });
      const wasMounted = mesh.parent === wall;
      if (!wasMounted) {
        entry.emphasis = 0;
        entry.brightness = inspectedId && inspectedId !== poster.id ? dimmedPaper : 1;
        mesh.material.opacity = 0;
        wall.add(mesh);
        fade(mesh, 1, index);
        changed = true;
      }
      if (fades.get(mesh)?.to === 0) fade(mesh, 1, index);
      if (moveToSlot(entry, saved ? { ...slot, ...saved } : slot, wasMounted && !saved, posterReflowDelay(moved))) {
        if (wasMounted) moved++;
        changed = true;
      }
      applyPose(entry);
      mesh.userData.posterId = poster.id;
      mounted.add(mesh);

      if (poster.image) return loadPoster(entry, poster.image, signal);
    });

    selectable = [...mounted];
    entries = nextEntries;
    previous.forEach((mesh, index) => {
      if (!mounted.has(mesh)) {
        fade(mesh, 0, index);
        changed = true;
      }
    });
    for (const entry of cache.values()) {
      if (!mounted.has(entry.mesh)) {
        slides.delete(entry);
        entry.request?.controller.abort();
      }
    }
    trimCache();
    playAnimations(redraw);
    if (changed || artworkChanged) {
      artworkChanged = false;
      redraw();
    }
    await Promise.all(loads);
    if (current === revision && !disposed && !signal.aborted && artworkChanged) {
      artworkChanged = false;
      redraw();
    }
  }

  function movable(id: string) {
    const mesh = selectable.find(item => item.userData.posterId === id);
    if (!mesh) return null;
    const origin = defaultPositions.get(mesh);
    return origin ? { mesh, origin } : null;
  }

  function pick(ray: Three.Raycaster) {
    wall.updateWorldMatrix(true, true);
    const hit = ray.intersectObjects<WallMesh>(selectable, false).find(({object}) => object.material.opacity > 0);
    return hit ? { id: hit.object.userData.posterId as string, distance: hit.distance } : null;
  }

  function dispose() {
    disposed = true;
    if (animationFrame !== undefined) cancelAnimationFrame(animationFrame);
    fades.clear();
    slides.clear();
    entries = [];
    slots = [];
    insertion = undefined;
    selectable = [];
    defaultPositions.clear();
    wall.clear();
    cache.forEach(release);
    cache.clear();
    geometry.dispose();
  }
  return { wall, setPosters, inspect, pick, movable, previewInsertion, endInsertion, dispose };
}
