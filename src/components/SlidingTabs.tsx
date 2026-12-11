import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type MutableRefObject,
  type ReactNode,
} from "react";

export interface SlidingTabsProps extends HTMLAttributes<HTMLElement> {
  /** Current active value; triggers smooth spring slide whenever it changes. */
  activeKey: string | number | boolean;
  /** Optional layout/count key; re-aligns slider silently when button widths change. */
  syncKey?: string | number;
  /** Semantic element tag for the track container. */
  as?: "div" | "nav";
  /** Optional external ref to receive the underlying track DOM node. */
  containerRef?: MutableRefObject<HTMLElement | null>;
  /** CSS selector matching the active child button inside the track. */
  activeSelector?: string;
  /** Optional variant override for slider surface ("blue" | "white" | "embed"). */
  sliderVariant?: "auto" | "blue" | "white" | "embed";
  children: ReactNode;
}

interface SliderMetrics {
  left: number;
  top: number;
  width: number;
  height: number;
  tone: "blue" | "white" | "embed";
  ready: boolean;
  animate: boolean;
}

const DEFAULT_ACTIVE_SELECTOR = ".active-blue, .active-white, .active";

export function SlidingTabs({
  activeKey,
  syncKey,
  as = "div",
  containerRef,
  activeSelector = DEFAULT_ACTIVE_SELECTOR,
  sliderVariant = "auto",
  className = "seg-tabs",
  children,
  ...rest
}: SlidingTabsProps) {
  const trackRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(false);
  const [slider, setSlider] = useState<SliderMetrics>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    tone: sliderVariant === "auto" ? "blue" : sliderVariant,
    ready: false,
    animate: false,
  });

  const setTrackNode = (el: HTMLElement | null) => {
    trackRef.current = el;
    if (containerRef) {
      containerRef.current = el;
    }
  };

  const measureActive = () => {
    const track = trackRef.current;
    if (!track) return null;
    const activeEl = track.querySelector<HTMLElement>(activeSelector);
    if (!activeEl) return null;
    const tone: "blue" | "white" | "embed" =
      sliderVariant !== "auto"
        ? sliderVariant
        : activeEl.classList.contains("active-white")
          ? "white"
          : activeEl.classList.contains("embed-tab-btn")
            ? "embed"
            : "blue";
    return {
      left: activeEl.offsetLeft,
      top: activeEl.offsetTop,
      width: activeEl.offsetWidth,
      height: activeEl.offsetHeight,
      tone,
    };
  };

  // Trigger spring slide when activeKey changes (no fly-in on initial cold mount)
  useLayoutEffect(() => {
    const next = measureActive();
    if (!next) {
      setSlider((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const shouldAnimate = mountedRef.current;
    mountedRef.current = true;
    setSlider({ ...next, ready: true, animate: shouldAnimate });
  }, [activeKey, activeSelector, sliderVariant]);

  // Silently re-align if dynamic label/counter widths shift without changing activeKey
  useLayoutEffect(() => {
    if (syncKey === undefined || !mountedRef.current) return;
    const next = measureActive();
    if (!next) return;
    setSlider((prev) =>
      prev.ready &&
      prev.left === next.left &&
      prev.top === next.top &&
      prev.width === next.width &&
      prev.height === next.height &&
      prev.tone === next.tone
        ? prev
        : { ...prev, ...next, ready: true }
    );
  }, [syncKey]);

  // Keep slider aligned when container resizes (without resetting animate)
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver !== "function") return;
    const sync = () => {
      const next = measureActive();
      if (!next) return;
      setSlider((prev) =>
        prev.ready &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.width === next.width &&
        prev.height === next.height &&
        prev.tone === next.tone
          ? prev
          : { ...prev, ...next, ready: true }
      );
    };
    const ro = new ResizeObserver(sync);
    ro.observe(track);
    return () => ro.disconnect();
  }, [activeSelector, sliderVariant]);

  const combinedClass = `${className}${slider.ready ? " has-slider" : ""}`;
  const sliderNode = slider.ready ? (
    <span
      className={`seg-slider seg-slider-${slider.tone}${slider.animate ? " animated" : ""}`}
      style={{
        transform: `translate3d(${slider.left}px, ${slider.top}px, 0)`,
        width: slider.width,
        height: slider.height,
      }}
      aria-hidden="true"
    />
  ) : null;

  if (as === "nav") {
    return (
      <nav ref={setTrackNode} className={combinedClass} {...rest}>
        {sliderNode}
        {children}
      </nav>
    );
  }

  return (
    <div ref={setTrackNode} className={combinedClass} {...rest}>
      {sliderNode}
      {children}
    </div>
  );
}
