"use client";

import { useMemo, useState } from "react";
import { channels, type ChannelId } from "@/lib/channel-catalog";
import { restoreWallOrder, type WallPoster, type WallPosition } from "@/lib/wall-posters";

type Layout = { order: string[]; positions: Record<string, WallPosition> };
const defaultLayout: Layout = { order: [], positions: {} };
const legacyPortfolioKey = "cxs-wall-layout:v1:portfolio";
const storageKey = (channel: ChannelId) =>
  channel === "work" ? "cxs-wall-layout:v2:work" : `cxs-wall-layout:v1:${channel}`;

function readLayout(channel: ChannelId): Layout {
  try {
    const saved = localStorage.getItem(storageKey(channel));
    const legacy = saved === null && channel === "work" ? localStorage.getItem(legacyPortfolioKey) : null;
    const stored = JSON.parse(saved ?? legacy ?? "null");
    if (!stored || typeof stored !== "object") return defaultLayout;
    const order = Array.isArray(stored.order) ? stored.order.filter((id: unknown) => typeof id === "string") : [];
    const positions: Record<string, WallPosition> = Object.create(null);
    for (const [id, point] of Object.entries(stored.positions ?? {})) {
      if (point && typeof point === "object" && "x" in point && "y" in point
        && typeof point.x === "number" && Number.isFinite(point.x)
        && typeof point.y === "number" && Number.isFinite(point.y)) {
        positions[id] = { x: point.x, y: point.y };
      }
    }
    return { order, positions };
  } catch {
    return defaultLayout;
  }
}

export function useWallLayout(channel: ChannelId, source: readonly WallPoster[]) {
  const [layouts, setLayouts] = useState<Partial<Record<ChannelId, Layout>>>(() =>
    typeof window === "undefined" ? {} : Object.fromEntries(channels.map(({ id }) => [id, readLayout(id)])));
  const layout = layouts[channel] ?? defaultLayout;
  const posters = useMemo(() => restoreWallOrder(source, layout.order, layout.positions), [source, layout]);

  function save(next: Layout) {
    setLayouts(previous => ({ ...previous, [channel]: next }));
    try {
      if (next === defaultLayout) {
        if (channel === "work") localStorage.removeItem(legacyPortfolioKey);
        localStorage.removeItem(storageKey(channel));
      } else {
        localStorage.setItem(storageKey(channel), JSON.stringify(next));
      }
    } catch { /* Keep the arrangement for this visit if browser storage is unavailable. */ }
  }

  function movePoster(id: string, targetId: string) {
    const ids = posters.map(poster => poster.id);
    const from = ids.indexOf(id);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    const order = ids.every((value, index) => source[index].id === value) ? [] : ids;
    save(order.length ? { order, positions: {} } : defaultLayout);
  }

  function placePoster(id: string, position: WallPosition) {
    if (posters.length === 1 && posters[0].id === id && Number.isFinite(position.x) && Number.isFinite(position.y)) {
      save({ ...layout, positions: { ...layout.positions, [id]: position } });
    }
  }

  const customized = layout.order.length > 0 || Object.keys(layout.positions).length > 0;
  return { posters, positions: posters.length === 1 ? layout.positions : defaultLayout.positions, customized, movePoster, placePoster, reset: () => save(defaultLayout) };
}
