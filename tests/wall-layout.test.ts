import { expect, it } from "vitest";
import { restoreWallOrder, wallSlots, type WallPoster } from "../src/lib/wall-posters";

const posters: WallPoster[] = ["a", "b", "c", "d"].map(id => ({ id, title: id, description: "", kind: "track" }));
const ids = (wall: readonly WallPoster[]) => wall.map(poster => poster.id);

it("seats an older free placement and fills every other slot in saved order", () => {
  const [x, y] = wallSlots(posters)[2];
  expect(ids(restoreWallOrder(posters, ["d", "gone", "b", "b"], { a: { x, y } })))
    .toEqual(["d", "b", "a", "c"]);
});

it("seats colliding saved positions only once and preserves the rest of the playlist", () => {
  const playlist = Array.from({ length: 18 }, (_, i) => ({ ...posters[0], id: String(i) }));
  const [x, y] = wallSlots(playlist)[0];
  const restored = ids(restoreWallOrder(playlist, [], { "5": { x, y }, "7": { x, y } }));
  expect(restored[0]).toBe("5");
  expect(restored.slice(16)).toEqual(["16", "17"]);
  expect(new Set(restored)).toEqual(new Set(ids(playlist)));
  expect(restored).toHaveLength(playlist.length);
});
