export const posterStaggerMs = 28;

// Keep long moves responsive even when an entire wall changes slots.
export function posterReflowDelay(distanceFromGap: number) {
  return Math.min(distanceFromGap, 4) * posterStaggerMs;
}

export type WallPoster = {
  id: string;
  title: string;
  description: string;
  source?: string;
  image?: string;
  listenUrl?: string;
  demo?: { src: string; poster: string; description: string };
  kind: "project" | "technology" | "portrait" | "track" | "playlist";
};

export type WallPosterCatalog = Record<"work", WallPoster[]>;

export type WallPosition = { x: number; y: number };

// Positions are in sleeve widths, measured up from the floor.
const sleeves = [
  [-0.70, 2.63, -2], [0.42, 2.61, 1],
  [-1.71, 2.58, 3], [1.44, 2.66, -2],
  [-2.74, 2.55, 1], [2.52, 2.58, -3],
  [-1.30, 1.62, -2], [1.54, 1.59, 2],
  [-2.35, 1.54, 1], [2.58, 1.56, -1],
  [-3.36, 1.58, -3], [3.60, 1.59, 2],
  [-1.88, 0.54, 2], [1.44, 0.54, -2],
  [-2.92, 0.57, -1], [2.48, 0.53, 1],
] as const;

const workPositions = [
  [-0.93, 2.69, -2], [0.86, 2.63, 1],
  [-2.42, 2.54, 2], [2.32, 2.59, -1],
  [-1.63, 1.55, -1], [1.68, 1.51, 2],
  [-2.74, 1.55, 1], [2.81, 1.51, -1],
  ...sleeves.slice(10, 12),
  [-3.62, 2.63, 2], [3.48, 2.61, 1],
  ...sleeves.slice(12),
] as const;

export const wallSlotLimit = sleeves.length;
type WallSlot = readonly [number, number, number];

export function wallSlots(posters: readonly WallPoster[]): readonly WallSlot[] {
  if (posters.length === 1 && posters[0].kind === "portrait") return [[-1.12, 2.63, -3]];
  const music = posters.slice(0, wallSlotLimit).every(poster => poster.kind === "track" || poster.kind === "playlist");
  return (music ? sleeves : workPositions).slice(0, posters.length);
}

function orderedPosters(source: readonly WallPoster[], order: readonly string[]) {
  if (!order.length) return source;
  const remaining = new Map(source.map(poster => [poster.id, poster]));
  const sorted: WallPoster[] = [];
  for (const id of order) {
    const poster = remaining.get(id);
    if (poster) {
      sorted.push(poster);
      remaining.delete(id);
    }
  }
  return [...sorted, ...remaining.values()];
}

export function restoreWallOrder(
  source: readonly WallPoster[], order: readonly string[], positions: Readonly<Record<string, WallPosition>>,
): readonly WallPoster[] {
  const ordered = orderedPosters(source, order);
  if (ordered.length < 2 || !Object.keys(positions).length) return ordered;

  // Older layouts saved free coordinates. Seat those prints in their nearest
  // available slots, then fill the remaining slots in the visitor's saved order.
  const slots = wallSlots(ordered);
  const seated = new Map<number, WallPoster>();
  const remaining: WallPoster[] = [];
  for (const poster of ordered.slice(0, slots.length)) {
    if (!Object.hasOwn(positions, poster.id)) {
      remaining.push(poster);
      continue;
    }
    const position = positions[poster.id];
    let nearest = -1;
    let best = Infinity;
    slots.forEach(([x, y], index) => {
      if (seated.has(index)) return;
      const distance = Math.hypot(x - position.x, y - position.y);
      if (nearest < 0 || distance < best) {
        nearest = index;
        best = distance;
      }
    });
    seated.set(nearest, poster);
  }
  let next = 0;
  return [...slots.map((_, index) => seated.get(index) ?? remaining[next++]), ...ordered.slice(slots.length)];
}
