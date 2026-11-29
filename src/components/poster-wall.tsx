"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { posterReflowDelay, posterStaggerMs, type WallPoster } from "@/lib/wall-posters";

export function useMusicPosters(active: boolean) {
  const [posters, setPosters] = useState<WallPoster[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let checking = false;
    async function refresh() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const result = await fetch("/api/tv/artwork", { signal: controller.signal, cache: "no-store" });
        if (!result.ok) throw new Error("Playlist unavailable");
        const data: { posters: WallPoster[] } = await result.json();
        if (controller.signal.aborted) return;
        setPosters(data.posters);
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted) setStatus("unavailable");
      } finally {
        checking = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active]);
  return { posters, status };
}

const types: Record<WallPoster["kind"], string> = {
  project: "Project screenshot", technology: "Tech stack", portrait: "Portrait", track: "Track", playlist: "Playlist",
};

export function PosterInfo({ poster }: { poster?: WallPoster }) {
  // Keep the outgoing artwork on the glass until its opacity transition finishes.
  const [previous, setPrevious] = useState(poster);
  if (poster && poster !== previous) setPrevious(poster);
  const item = poster ?? previous;
  if (!item) return null;
  const artwork = item.image ? `url("${encodeURI(item.image).replaceAll('"', '%22')}")` : undefined;
  return <div className="tv-poster-info" data-kind={item.kind} data-active={Boolean(poster)}
    onTransitionEnd={event => {
      if (event.target === event.currentTarget && !poster) setPrevious(undefined);
    }}>
    {artwork && <div className="tv-preview-art" style={{ backgroundImage: artwork }} />}
    <div className="tv-preview-caption">
      <span>{item.source ?? types[item.kind]}</span>
      <strong>{item.title}</strong>
      {item.kind !== "project" && item.description && <p>{item.description}</p>}
    </div>
  </div>;
}

function WallPrint({ poster }: { poster: WallPoster }) {
  return <span className="wall-print" data-kind={poster.kind}>
    {poster.image ? <span className="wall-print-image" style={{ backgroundImage: `url("${encodeURI(poster.image).replaceAll('"', '%22')}")` }} />
      : <span className="wall-print-initials" aria-hidden="true">{poster.title.split(/\s+/).slice(0, 2).map(word => word[0]).join("")}</span>}
    <span className="wall-print-title">{poster.title}</span>
  </span>;
}

type GalleryProps = {
  channel: string;
  posters: readonly WallPoster[];
  selected: string | null;
  emptyMessage: string;
  closeRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onPreview: (id: string | null) => void;
  onOpen: (id: string, opener: HTMLButtonElement) => void;
  onReorder: (id: string, targetId: string) => void;
  onReset: () => void;
  customized: boolean;
};

type Drag = {
  id: string;
  pointerId: number;
  handle: HTMLButtonElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  frame: number;
  offsetX: number;
  offsetY: number;
};

type LiftedPrint = { poster: WallPoster; width: number; x: number; y: number };
type PrintPosition = { left: number; top: number };
type ReorderPreview = { targetIndex: number; slots: number[] };
type ReorderCommit = {
  id: string;
  destinationIndex: number;
  starts: Map<string, { position: PrintPosition; delay: number }>;
};

function wallCards(grid: HTMLUListElement) {
  return Array.from(grid.children, tile => ({
    id: (tile as HTMLLIElement).dataset.wallPoster!,
    tile,
    card: tile.firstElementChild as HTMLElement,
  }));
}

function shiftedSlot(index: number, from: number, to: number) {
  if (index > from && index <= to) return index - 1;
  if (index < from && index >= to) return index + 1;
  return index;
}

function moveCard(card: HTMLElement, animation: Animation | undefined, x: number, y: number, endX: number, endY: number, delay: number) {
  animation?.cancel();
  const end = `${endX}px ${endY}px`;
  card.style.translate = endX || endY ? end : "";
  if (Math.abs(x - endX) < .5 && Math.abs(y - endY) < .5) return;
  return card.animate([{ translate: `${x}px ${y}px` }, { translate: end }], {
    duration: 200, delay, easing: "cubic-bezier(.16, 1, .3, 1)", fill: "backwards",
  });
}

export function PosterWall({
  channel, posters, selected, emptyMessage, closeRef, onClose, onPreview, onOpen, onReorder, onReset, customized,
}: GalleryProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const [lifted, setLifted] = useState<LiftedPrint | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const liftedElement = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const focusAfterMove = useRef<HTMLButtonElement | null>(null);
  const preview = useRef<ReorderPreview | null>(null);
  const commit = useRef<ReorderCommit | null>(null);
  const animations = useRef(new Map<HTMLElement, Animation>());
  const moving = lifted?.poster.id ?? (posters.some(poster => poster.id === picked) ? picked : null);

  const clearReflow = useCallback(() => {
    preview.current = null;
    for (const animation of animations.current.values()) animation.cancel();
    animations.current.clear();
    if (grid.current) {
      for (const { card } of wallCards(grid.current)) card.style.removeProperty("translate");
    }
  }, []);

  const stopDrag = useCallback((preservePreview = false) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    cancelAnimationFrame(current.frame);
    if (current.handle.hasPointerCapture(current.pointerId)) current.handle.releasePointerCapture(current.pointerId);
    setLifted(null);
    setTarget(null);
    if (!preservePreview && current.active) clearReflow();
  }, [clearReflow]);

  useLayoutEffect(() => {
    stopDrag();
    const pending = commit.current;
    commit.current = null;
    clearReflow();
    if (pending && grid.current && posters[pending.destinationIndex]?.id === pending.id &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const { id, card } of wallCards(grid.current)) {
        const start = pending.starts.get(id);
        if (!start) continue;
        const end = card.getBoundingClientRect();
        const animation = moveCard(card, undefined, start.position.left - end.left, start.position.top - end.top, 0, 0, start.delay);
        if (animation) animations.current.set(card, animation);
      }
    }
    focusAfterMove.current?.focus({ preventScroll: true });
    focusAfterMove.current = null;
  }, [clearReflow, posters, stopDrag]);

  useLayoutEffect(() => {
    if (!lifted || drag.current?.id !== lifted.poster.id || !grid.current) return;
    const from = posters.findIndex(poster => poster.id === lifted.poster.id);
    const to = target === null ? from : posters.findIndex(poster => poster.id === target);
    if (from < 0 || to < 0) return;
    const cards = wallCards(grid.current);
    const offsets = cards.map(({ tile }) => tile.getBoundingClientRect());
    const previous = preview.current;
    const slots = cards.map((_, index) => shiftedSlot(index, from, to));
    const changed = cards.flatMap(({ card }, index) => {
      const slot = slots[index];
      if (slot === (previous?.slots[index] ?? index)) return [];
      return [{ card, index, slot, start: card.getBoundingClientRect() }];
    });
    const gap = previous?.targetIndex ?? from;
    changed.sort((a, b) => Math.abs(a.index - gap) - Math.abs(b.index - gap));
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    changed.forEach(({ card, index, slot, start }, distance) => {
      const base = offsets[index];
      const x = offsets[slot].left - base.left;
      const y = offsets[slot].top - base.top;
      const previousAnimation = animations.current.get(card);
      const animation = moveCard(card, previousAnimation,
        reducedMotion ? x : start.left - base.left,
        reducedMotion ? y : start.top - base.top, x, y, posterReflowDelay(distance));
      if (animation) animations.current.set(card, animation);
      else animations.current.delete(card);
    });
    preview.current = { targetIndex: to, slots };
  }, [lifted, posters, target]);

  useEffect(() => {
    function stopHiddenDrag() {
      if (document.hidden) stopDrag();
    }
    function stopLostCapture(event: globalThis.PointerEvent) {
      if (event.pointerId === drag.current?.pointerId) stopDrag();
    }
    function stopReflow() {
      stopDrag();
      clearReflow();
    }
    window.addEventListener("blur", stopReflow);
    window.addEventListener("resize", stopReflow);
    document.addEventListener("visibilitychange", stopHiddenDrag);
    document.addEventListener("lostpointercapture", stopLostCapture);
    return () => {
      window.removeEventListener("blur", stopReflow);
      window.removeEventListener("resize", stopReflow);
      document.removeEventListener("visibilitychange", stopHiddenDrag);
      document.removeEventListener("lostpointercapture", stopLostCapture);
      if (drag.current) cancelAnimationFrame(drag.current.frame);
      clearReflow();
    };
  }, [clearReflow, stopDrag]);

  function getTarget(current: Drag) {
    const wall = grid.current;
    const hit = document.elementFromPoint(current.x, current.y);
    if (!wall || !hit || !wall.contains(hit)) return null;

    let tile = hit.closest<HTMLElement>("[data-wall-poster]");
    if (!tile) {
      // The grid receives hits in its gutters and in the open end of the final row.
      let nearest = Infinity;
      for (const candidate of wall.children as HTMLCollectionOf<HTMLElement>) {
        const { left, right, top, bottom } = candidate.getBoundingClientRect();
        const dx = Math.max(left - current.x, 0, current.x - right);
        const dy = Math.max(top - current.y, 0, current.y - bottom);
        const distance = dx * dx + dy * dy;
        if (distance < nearest) {
          nearest = distance;
          tile = candidate;
        }
      }
    }
    const id = tile?.dataset.wallPoster;
    return id && id !== current.id ? id : null;
  }

  function updateDrag() {
    const current = drag.current;
    const scroll = scroller.current;
    if (!current || !scroll) return;
    if (!current.handle.isConnected) {
      stopDrag();
      return;
    }
    liftedElement.current?.style.setProperty("transform", `translate3d(${current.x - current.offsetX}px, ${current.y - current.offsetY}px, 0)`);
    const { top, bottom, left, right } = scroll.getBoundingClientRect();
    if (current.x >= left && current.x <= right && current.y >= top && current.y <= bottom) {
      const edge = Math.min(44, scroll.clientHeight / 4);
      if (current.y < top + edge) scroll.scrollTop -= Math.ceil((top + edge - current.y) / 4);
      if (current.y > bottom - edge) scroll.scrollTop += Math.ceil((current.y - bottom + edge) / 4);
    }
    setTarget(getTarget(current));
    current.frame = requestAnimationFrame(updateDrag);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    suppressClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id, pointerId: event.pointerId, handle: event.currentTarget, startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY, active: false, frame: 0, offsetX: 0, offsetY: 0,
    };
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    if (current.active || Math.hypot(current.x - current.startX, current.y - current.startY) < 6) return;
    const poster = posters.find(item => item.id === current.id);
    const bounds = current.handle.closest("li")?.querySelector(".wall-print-button")?.getBoundingClientRect();
    if (!poster || !bounds || bounds.width <= 0) return;
    clearReflow();
    const width = Math.min(bounds.width, 184);
    const scale = width / bounds.width;
    current.offsetX = (current.startX - bounds.left) * scale;
    current.offsetY = (current.startY - bounds.top) * scale;
    current.active = true;
    suppressClick.current = true;
    setPicked(null);
    onPreview(null);
    setLifted({ poster, width, x: current.x - current.offsetX, y: current.y - current.offsetY });
    updateDrag();
  }

  function reorder(id: string, targetId: string, handle?: HTMLButtonElement) {
    const from = posters.findIndex(item => item.id === id);
    const poster = posters[from];
    const index = posters.findIndex(item => item.id === targetId);
    if (!poster || index < 0 || id === targetId) return;
    if (grid.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const starts: ReorderCommit["starts"] = new Map();
      wallCards(grid.current).forEach(({ id: cardId, card }, slot) => {
        const animation = preview.current ? animations.current.get(card) : undefined;
        const previewSlot = preview.current?.slots[slot] ?? slot;
        const alreadyPreviewed = previewSlot !== slot || (animation && animation.playState !== "finished");
        if (!alreadyPreviewed && (slot < Math.min(from, index) || slot > Math.max(from, index))) return;
        if (handle && cardId === id) return;
        // An early release keeps the remaining preview delay for cards still heading to the same slot.
        const sameSlot = previewSlot === shiftedSlot(slot, from, index);
        const remainingDelay = animation && sameSlot
          ? Math.max(0, (animation.effect?.getTiming().delay ?? 0) - Number(animation.currentTime ?? 0))
          : 0;
        starts.set(cardId, {
          position: card.getBoundingClientRect(),
          delay: alreadyPreviewed ? remainingDelay : posterReflowDelay(Math.max(0, Math.abs(slot - from) - 1)),
        });
      });
      commit.current = { id, destinationIndex: index, starts };
    }
    focusAfterMove.current = handle ?? scroller.current?.querySelector<HTMLButtonElement>("[data-moving] .wall-move-button") ?? null;
    onReorder(id, targetId);
    setAnnouncement(`${poster.title} moved to position ${index + 1} of ${posters.length}.`);
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    const destination = current.active ? getTarget(current) : null;
    if (destination) reorder(current.id, destination, current.handle);
    stopDrag(Boolean(destination));
  }

  return <section className="poster-gallery" aria-label={channel + " poster wall"} data-lenis-prevent
    onKeyDown={event => {
      if (event.key !== "Escape" || !moving) return;
      event.preventDefault();
      event.stopPropagation();
      stopDrag();
      setPicked(null);
      setAnnouncement("Move canceled.");
    }}>
    <header>
      <h2>{channel} <span>poster wall</span></h2>
      <button ref={closeRef} type="button" onClick={onClose}>Back to TV</button>
    </header>
    {posters.length > 0 && !selected && <p className="poster-wall-hint">Select a poster to open it full screen.</p>}
    <div className="poster-wall-scroll" ref={scroller} data-lenis-prevent>
      {posters.length ? <ul ref={grid} className="poster-wall-grid" data-inspecting={Boolean(selected)} data-dragging={Boolean(lifted)}>
        {posters.map((poster, index) => <li key={poster.id} data-wall-poster={poster.id}
          data-moving={moving === poster.id || undefined} data-drop-target={target === poster.id || undefined}
          style={{ animationDelay: `${index * posterStaggerMs}ms` }}>
          <div className="wall-card">
            <button type="button" aria-label={poster.title} aria-pressed={poster.id === selected}
              className="wall-print-button"
              onPointerEnter={e => { if (!moving && e.pointerType === "mouse") onPreview(poster.id); }}
              onPointerLeave={e => { if (e.pointerType === "mouse" && !e.currentTarget.matches(":focus-visible")) onPreview(null); }}
              onPointerDown={event => {
                if (event.pointerType === "mouse" && posters.length > 1) startDrag(event, poster.id);
                else if (!drag.current) suppressClick.current = false;
              }}
              onPointerMove={moveDrag} onPointerUp={finishDrag}
              onPointerCancel={event => { if (drag.current?.pointerId === event.pointerId) stopDrag(); }}
              onFocus={e => { if (!moving && e.currentTarget.matches(":focus-visible")) onPreview(poster.id); }}
              onBlur={() => onPreview(null)}
              onClick={e => {
                if (e.detail > 0 && suppressClick.current) return;
                if (!moving) {
                  onOpen(poster.id, e.currentTarget);
                  return;
                }
                if (!lifted) reorder(moving, poster.id);
                setPicked(null);
              }}>
              <WallPrint poster={poster} />
            </button>
            {posters.length > 1 && <button type="button" className="wall-move-button"
              aria-label={`Move ${poster.title}`} aria-pressed={picked === poster.id}
              onPointerDown={event => startDrag(event, poster.id)} onPointerMove={moveDrag} onPointerUp={finishDrag}
              onPointerCancel={event => { if (drag.current?.pointerId === event.pointerId) stopDrag(); }}
              onClick={event => {
                if (event.detail > 0 && suppressClick.current) return;
                const next = picked === poster.id ? null : poster.id;
                onPreview(null);
                setPicked(next);
                setAnnouncement(next ? `${poster.title} selected. Choose a destination poster.` : "Move canceled.");
              }}>
              <span aria-hidden="true" className="wall-move-grip" />
            </button>}
          </div>
        </li>)}
      </ul> : <p className="poster-wall-empty">{emptyMessage}</p>}
    </div>
    {(posters.length > 1 || customized) && <footer className="poster-wall-tools">
      {posters.length > 1 && <p>Drag a poster by its handle, or select a handle and then a destination.</p>}
      {customized && <button type="button" onClick={() => {
        setPicked(null);
        onPreview(null);
        onReset();
        closeRef.current?.focus({ preventScroll: true });
        setAnnouncement("Default layout restored.");
      }}>Reset layout</button>}
    </footer>}
    {lifted && <div ref={liftedElement} className="wall-print-lifted" aria-hidden="true"
      style={{ width: lifted.width, transform: `translate3d(${lifted.x}px, ${lifted.y}px, 0)` }}>
      <WallPrint poster={lifted.poster} />
    </div>}
    <div className="sr-only" aria-live="polite">{announcement}</div>
  </section>;
}
