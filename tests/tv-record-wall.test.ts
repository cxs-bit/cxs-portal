import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import { createRecordWall } from "../src/components/tv-record-wall";
import type { WallPosition, WallPoster } from "../src/lib/wall-posters";

afterEach(() => vi.unstubAllGlobals());

function setup(motionAllowed = false) {
  const drawImage = vi.fn();
  vi.stubGlobal("document", {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          canvas, drawImage, fillRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(),
          fill: vi.fn(), stroke: vi.fn(), fillText: vi.fn(),
        }),
      };
      return canvas;
    },
  });
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => ({
    source: await blob.text(), width: 1200, height: 600, close,
  }));
  const fetchArtwork = vi.fn(async (url: string) => new Response(url));
  vi.stubGlobal("fetch", fetchArtwork);
  const records = createRecordWall(THREE, motionAllowed);
  const redraw = vi.fn();
  const show = (
    posters: WallPoster[],
    signal = new AbortController().signal,
    positions?: Record<string, WallPosition>,
  ) => records.setPosters(posters, signal, redraw, positions);
  return { records, show, drawImage, fetchArtwork, redraw, close };
}

function poster(id: string, image?: string, kind: WallPoster["kind"] = "track"): WallPoster {
  return { id, title: id, description: "", image, kind };
}

it("reuses unchanged artwork, removes old slots, and restores cached artwork across channel changes", async () => {
  const { records, show, fetchArtwork, drawImage, redraw } = setup();
  const a = poster("a", "/a");
  const b = poster("b", "/b");

  await show([a, b]);
  // Keep the square center of the video thumbnail sharp on the 3D sleeve.
  expect(drawImage.mock.calls[0].slice(1)).toEqual([300, 0, 600, 600, 0, 0, 512, 512]);
  redraw.mockClear();
  drawImage.mockClear();
  await show([{ ...a }, { ...b }]);
  expect(fetchArtwork).toHaveBeenCalledTimes(2);
  expect(drawImage).not.toHaveBeenCalled();
  expect(redraw).not.toHaveBeenCalled();

  await show([a, poster("c", "/c")]);
  expect(drawImage.mock.calls.map(([bitmap]) => bitmap.source)).toEqual(["/c"]);
  expect(records.wall.children.map(mesh => mesh.userData.posterId)).toEqual(["a", "c"]);

  await show([]);
  expect(records.wall.children).toHaveLength(0);
  await show([b]);
  expect(fetchArtwork).toHaveBeenCalledTimes(3);
  expect(records.wall.children.map(mesh => mesh.userData.posterId)).toEqual(["b"]);
  records.dispose();
});

it("retries failed artwork and raycasts only mounted posters", async () => {
  const { records, show, fetchArtwork, drawImage, redraw } = setup();
  await show([poster("work", "/portrait", "portrait")]);
  expect(drawImage.mock.calls[0]).toEqual([
    expect.objectContaining({ source: "/portrait" }), 15, 161.5, 378, 189,
  ]);
  fetchArtwork.mockResolvedValueOnce(new Response(null, { status: 404 }));
  redraw.mockClear();
  await show([poster("work", "/unavailable", "portrait")]);
  expect(fetchArtwork).toHaveBeenCalledTimes(2);
  expect(drawImage).toHaveBeenCalledTimes(1);
  expect(redraw).toHaveBeenCalledOnce();
  await show([poster("work", "/unavailable", "portrait")]);
  expect(fetchArtwork).toHaveBeenCalledTimes(3);
  expect(drawImage).toHaveBeenCalledTimes(2);

  const position = records.wall.children[0].position.clone();
  const ray = new THREE.Raycaster(position.add(new THREE.Vector3(0, 0, 5)), new THREE.Vector3(0, 0, -1));
  expect(records.pick(ray)).toEqual({ id: "work", distance: 5 });

  await show([poster("project", undefined, "project")]);
  expect(records.wall.children.map(mesh => mesh.userData.posterId)).toEqual(["project"]);
  await show([]);
  expect(records.pick(ray)).toBeNull();
  records.dispose();
});

it("ignores an artwork request that resolves after its channel is replaced", async () => {
  const { records, show, fetchArtwork, drawImage } = setup();
  let finish!: (value: Response) => void;
  fetchArtwork.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const old = show([poster("old", "/old")]);
  await show([poster("project", "/project", "project")]);
  finish(new Response("/old"));
  await old;

  expect(drawImage.mock.calls.map(([bitmap]) => bitmap.source)).toEqual(["/project"]);
  expect(records.wall.children.map(mesh => mesh.userData.posterId)).toEqual(["project"]);
  records.dispose();
});

it("loads local technology artwork when the bitmap decoder rejects SVG", async () => {
  const { records, show, drawImage, fetchArtwork } = setup();
  const decode = vi.fn(async () => {});
  vi.stubGlobal("createImageBitmap", async () => { throw new Error("SVG not supported"); });
  vi.stubGlobal("Image", class {
    src = "";
    naturalWidth = 24;
    naturalHeight = 24;
    decode = decode;
  });
  fetchArtwork.mockResolvedValueOnce(new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }));

  await show([poster("react", "/logos/react.svg", "technology")]);
  expect(decode).toHaveBeenCalledOnce();
  expect(drawImage).toHaveBeenCalledOnce();
  records.dispose();
});

it("staggers entry, keeps refreshes steady, and reverses interrupted channel fades", async () => {
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    expect(frame).toBeUndefined();
    frame = callback;
    return 1;
  });
  const cancel = vi.fn(() => { frame = undefined; });
  vi.stubGlobal("cancelAnimationFrame", cancel);
  function advance(now: number) {
    const callback = frame!;
    frame = undefined;
    callback(now);
  }

  const { records, show } = setup(true);
  const tracks = ["one", "two", "three"].map(id => poster(id));
  await show(tracks);
  const [first, second, third] = records.wall.children as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[];
  expect(first.material.opacity).toBe(0);
  advance(0);
  advance(20);
  expect(first.material.opacity).toBeGreaterThan(0);
  expect(second.material.opacity).toBe(0);
  advance(45);
  expect(second.material.opacity).toBeGreaterThan(0);
  expect(third.material.opacity).toBe(0);
  await show(tracks.map(track => ({ ...track })));
  advance(360);
  expect(third.material.opacity).toBe(1);
  expect(frame).toBeUndefined();

  await show([poster("portrait", undefined, "portrait")]);
  const position = first.position.clone().add(new THREE.Vector3(0, 0, 5));
  expect(records.pick(new THREE.Raycaster(position, new THREE.Vector3(0, 0, -1)))).toBeNull();
  advance(400);
  advance(460);
  const halfway = first.material.opacity;
  expect(halfway).toBeGreaterThan(0);
  expect(halfway).toBeLessThan(second.material.opacity);
  await show(tracks);
  advance(470);
  expect(first.material.opacity).toBe(halfway);
  advance(520);
  expect(first.material.opacity).toBeGreaterThan(halfway);
  advance(900);
  expect(records.wall.children).toEqual([first, second, third]);
  expect(frame).toBeUndefined();

  await show([]);
  records.dispose();
  expect(cancel).toHaveBeenCalledOnce();
  expect(frame).toBeUndefined();
});

it("retargets poster emphasis from its current pose without interrupting channel opacity", async () => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const { records, show } = setup(true);
  const posters = [poster("dashboard", undefined, "project"), poster("stack", undefined, "technology")];
  await show(posters);
  const [dashboard, stack] = records.wall.children as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[];
  const width = dashboard.scale.x;
  const rotation = dashboard.rotation.z;
  const tint = stack.material.color.clone();
  records.inspect("dashboard")!(0.5);
  const halfway = dashboard.scale.x;
  expect(halfway).toBeGreaterThan(width);
  expect(dashboard.rotation.z).toBeLessThan(rotation);
  expect(stack.material.color.r).toBeLessThan(tint.r);
  expect(stack.material.opacity).toBe(0);
  await show(posters);
  expect(dashboard.scale.x).toBe(halfway);

  const switchPoster = records.inspect("stack")!;
  switchPoster(0);
  expect(dashboard.scale.x).toBe(halfway);
  switchPoster(1);
  expect(dashboard.scale.x).toBe(width);
  expect(stack.scale.x).toBeGreaterThan(1);
  expect(stack.material.color).toEqual(tint);

  records.inspect(null)!(1);
  expect(dashboard.rotation.z).toBe(rotation);
  expect(dashboard.material.color).toEqual(tint);
  expect(stack.scale.x).toBe(1);
  records.dispose();
});

it("slides intervening prints through canonical slots and keeps a committed slide on gallery refresh", async () => {
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    expect(frame).toBeUndefined();
    frame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  function advance(now: number) {
    const callback = frame!;
    frame = undefined;
    callback(now);
  }

  const { records, show, redraw } = setup(true);
  const tracks = ["one", "two", "three", "four"].map(id => poster(id));
  await show(tracks);
  advance(0);
  advance(500);
  const [first, second, third, fourth] = records.wall.children;
  const origins = records.wall.children.map(mesh => mesh.position.clone());

  first.position.copy(origins[2]).setX(origins[2].x + 0.1);
  expect(records.previewInsertion("one", origins[2].x, origins[2].y, redraw)).toBe("three");
  expect(first.position.z).toBeGreaterThan(fourth.position.z);
  expect(second.position).toEqual(origins[1]);
  advance(600);
  advance(621);
  expect(second.position).not.toEqual(origins[1]);
  expect(third.position).toEqual(origins[2]);
  advance(710);
  const midway = second.position.x;
  expect(midway).toBeCloseTo((origins[0].x + origins[1].x) / 2);
  expect(third.position.x).toBeGreaterThan(origins[2].x);
  expect(third.position.x).toBeLessThan((origins[1].x + origins[2].x) / 2);
  expect(fourth.position).toEqual(origins[3]);

  expect(records.previewInsertion("one", origins[0].x, origins[0].y, redraw)).toBe("one");
  advance(720);
  expect(second.position.x).toBe(midway);
  advance(745);
  expect(second.position.x).toBe(midway);
  advance(775);
  expect(second.position.x).toBeGreaterThan(midway);

  expect(records.previewInsertion("one", origins[2].x, origins[2].y, redraw)).toBe("three");
  advance(780);
  advance(890);
  const beforeRefresh = second.position.x;
  expect(records.previewInsertion("one", origins[2].x, origins[2].y, redraw)).toBe("three");
  expect(records.endInsertion("one", true, redraw)).toBe("three");
  await show([tracks[1], tracks[2], tracks[0], tracks[3]]);
  expect(second.position.x).toBe(beforeRefresh);
  advance(1000);
  expect(second.position).toEqual(origins[0]);
  expect(third.position).not.toEqual(origins[1]);
  advance(1220);
  expect(third.position).toEqual(origins[1]);
  expect(first.position).toEqual(origins[2]);

  redraw.mockClear();
  await show([tracks[1], tracks[2], tracks[0], tracks[3]]);
  expect(frame).toBeUndefined();
  expect(redraw).not.toHaveBeenCalled();
  records.dispose();
});

it("restores multi-poster previews and uses saved coordinates for the lone portrait", async () => {
  const { records, show, redraw } = setup();
  const tracks = ["one", "two", "three"].map(id => poster(id));
  const points = { one: { x: 3, y: 1 } };
  await show(tracks, undefined, points);
  const [first, second, third] = records.wall.children;
  const origins = records.wall.children.map(mesh => mesh.position.clone());
  expect(first.position.x).not.toBe(points.one.x);

  first.position.copy(origins[2]);
  expect(records.previewInsertion("one", first.position.x, first.position.y, redraw)).toBe("three");
  expect(second.position).toEqual(origins[0]);
  expect(third.position).toEqual(origins[1]);
  expect(records.endInsertion("one", false, redraw)).toBe("one");
  expect(records.wall.children.map(mesh => mesh.position)).toEqual(origins);

  first.position.setX(origins[0].x + 0.1);
  expect(records.previewInsertion("one", first.position.x, first.position.y, redraw)).toBe("one");
  expect(records.endInsertion("one", true, redraw)).toBe("one");
  expect(records.wall.children.map(mesh => mesh.position)).toEqual(origins);

  await show([poster("one", undefined, "portrait")], undefined, points);
  const item = records.movable("one")!;
  expect(item.origin).toEqual({ x: -1.12, y: 2.63 });
  expect(item.mesh.position).toMatchObject(points.one);
  expect(records.previewInsertion("one", 1, 2, redraw)).toBe("one");
  expect(records.endInsertion("one", false, redraw)).toBe("one");
  expect(item.mesh.position).toMatchObject(points.one);
  records.dispose();
});
