import type { RefObject } from "react";
import { useLayoutEffect, useState } from "react";

/**
 * Measures the width an element can take in its parent, and measures again
 * when the parent is resized. A chart is laid out at this width, so that its
 * text keeps its size instead of growing with the chart.
 *
 * @param ref the element, whose parent is measured.
 * @param initial the width used until the parent is measured.
 * @returns the width in pixels.
 */
export default function useAvailableWidth(
  ref: RefObject<Element | null>,
  initial: number
): number {
  const [width, setWidth] = useState(initial);

  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) {
      return;
    }
    const measure = () => {
      const style = window.getComputedStyle(parent);
      const next = Math.floor(
        parent.clientWidth -
          (parseFloat(style.paddingLeft) || 0) -
          (parseFloat(style.paddingRight) || 0)
      );
      if (next > 0) {
        setWidth(next);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}
