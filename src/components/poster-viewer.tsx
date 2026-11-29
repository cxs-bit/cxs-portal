"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { siYoutubemusic } from "simple-icons";
import { TvArrowButton } from "./tv-arrow-button";
import { buttonVariants } from "./ui/button";
import type { WallPoster } from "@/lib/wall-posters";

function Artwork({ poster }: { poster: WallPoster }) {
  const [failed, setFailed] = useState<string>();
  if (poster.image && poster.image !== failed) {
    // Wall artwork includes remote playlist thumbnails and local SVG marks.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={poster.image} alt={poster.title} draggable={false} onError={() => setFailed(poster.image)} />;
  }
  return <span className="viewer-initials" aria-hidden="true">
    {poster.title.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("")}
  </span>;
}

type ViewerProps = {
  channel: string;
  posters: readonly WallPoster[];
  index: number;
  onSelect: (id: string) => void;
  onClose: () => void;
};

export function PosterViewer({ channel, posters, index, onSelect, onClose }: ViewerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const count = posters.length;
  const active = posters[index];
  const [showDemo, setShowDemo] = useState(Boolean(active.demo));
  const demo = showDemo ? active.demo : undefined;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  const playOnOpen = !connection?.saveData && window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
  function browse(id: string) {
    setShowDemo(false);
    onSelect(id);
  }
  const previous = count > 2 || index > 0 ? posters[(index - 1 + count) % count] : undefined;
  const next = count > 2 || index < count - 1 ? posters[(index + 1) % count] : undefined;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => element.close();
  }, []);

  async function dismiss() {
    const element = dialog.current;
    if (!element || closing.current) return;
    closing.current = true;
    if (window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
      const exit = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-out", fill: "forwards" });
      await exit.finished.catch(() => {});
    }
    if (element.isConnected) {
      element.close();
      onClose();
    }
  }

  return <dialog ref={dialog} className="poster-viewer" aria-label="Poster viewer" data-lenis-prevent
    onCancel={event => { event.preventDefault(); void dismiss(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (!(event.target instanceof HTMLVideoElement) && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        const target = event.key === "ArrowLeft" ? previous : next;
        if (target && !closing.current) browse(target.id);
      }
    }}>
    <header className="viewer-toolbar">
      <span><strong>{channel}</strong> poster wall</span>
      <button ref={closeButton} type="button" aria-label="Close poster viewer" onClick={() => void dismiss()}>
        <HugeiconsIcon icon={Cancel01Icon} size={20} aria-hidden="true" />
      </button>
    </header>
    <div className="viewer-scroll">
      <figure className="viewer-spread" data-single={count === 1}>
        {demo && <video className="viewer-demo" controls playsInline muted autoPlay={playOnOpen} preload="none" src={demo.src} poster={demo.poster}
          aria-label={`${active.source ?? active.title} project demo`} onError={() => setShowDemo(false)} />}
        <div className="viewer-panels" data-kind={active.kind} hidden={Boolean(demo)}>
          {[previous, active, next].map((poster, slot) => poster && <div
            key={poster.id} className="viewer-panel" data-slot={slot} data-kind={poster.kind} aria-hidden={slot !== 1}>
            <div className="viewer-print"><Artwork poster={poster} /></div>
          </div>)}
          {([previous, next] as const).map((target, side) => target && <TvArrowButton direction={side ? "next" : "previous"}
            className="viewer-step" key={count === 2 ? "other" : side} data-side={side} aria-label={side ? "Next poster" : "Previous poster"}
            title={target.title} onClick={() => { if (!closing.current) browse(target.id); }} />)}
        </div>
        <figcaption aria-live="polite" aria-atomic="true">
          <div className="viewer-caption-heading"><h2>{demo ? `${active.source ?? active.title} demo` : active.title}</h2>{!demo && <span>{index + 1} / {count}</span>}</div>
          {demo ? <p>{demo.description}</p> : active.description && <p>{active.description}</p>}
          {active.listenUrl && <a href={active.listenUrl} target="_blank" rel="noopener noreferrer"
            className={buttonVariants({ className: "mt-3" })}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d={siYoutubemusic.path} />
            </svg>
            Listen on YouTube Music<span className="sr-only"> (opens in a new tab)</span>
          </a>}
          {active.demo && <button type="button" className="viewer-media-toggle" onClick={() => setShowDemo(!showDemo)}>
            {demo ? `View screenshot · ${active.title}` : "Watch project demo"}
          </button>}
        </figcaption>
      </figure>
    </div>
  </dialog>;
}
