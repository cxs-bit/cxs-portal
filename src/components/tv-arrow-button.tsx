import type { ComponentPropsWithoutRef } from "react";
import { ArrowLeft02Icon, ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

type Props = ComponentPropsWithoutRef<"button"> & { direction: "previous" | "next" };

export function TvArrowButton({ direction, className, ...props }: Props) {
  return (
    <button {...props} data-direction={direction} type="button" className={`tv-arrow-button ${className ?? ""}`}
      onTouchStart={event => { event.currentTarget.dataset.pressed = "true"; }}
      onTouchEnd={event => { delete event.currentTarget.dataset.pressed; }}
      onTouchCancel={event => { delete event.currentTarget.dataset.pressed; }}>
      <span className="tv-arrow-face" aria-hidden="true">
        <HugeiconsIcon icon={direction === "previous" ? ArrowLeft02Icon : ArrowRight02Icon} size={36} />
      </span>
    </button>
  );
}
