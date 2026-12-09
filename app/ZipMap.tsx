"use client";
import type { MouseEventHandler } from "react";
import { useEffect, useInsertionEffect, useRef } from "react";
import PostnummerMapSVG from "../postnumre-small.svg";

type AnyFunction = (...args: never[]) => unknown;

/**
 * Similar to useCallback, with a few subtle differences:
 * - The returned function is a stable reference, and will always be the same between renders
 * - No dependency lists required
 * - Properties or state accessed within the callback will always be "current"
 */
export function useEvent<TCallback extends AnyFunction>(
  callback: TCallback,
): TCallback {
  // Keep track of the latest callback:
  const latestRef = useRef(
    (process.env.NODE_ENV === "production"
      ? useEvent_shouldNotBeInvokedBeforeMount
      : (undefined as unknown)) as TCallback,
  );
  useInsertionEffect(() => {
    latestRef.current = callback;
  }, [callback]);

  // Create a stable callback that always calls the latest callback:
  // using useRef instead of useCallback avoids creating and empty array on every render
  const stableRef = useRef(null as unknown as TCallback);
  if (!stableRef.current) {
    stableRef.current = function (this: unknown) {
      // @ts-expect-error arguments is of type 'IArguments' which is not directly compatible with the callback signature
      // eslint-disable-next-line prefer-rest-params
      return latestRef.current.apply(this, arguments) as unknown;
    } as TCallback;
  }

  return stableRef.current;
}

/**
 * Render methods should be pure, especially when concurrency is used,
 * so we will throw this error if the callback is called while rendering.
 */
function useEvent_shouldNotBeInvokedBeforeMount() {
  throw new Error(
    "INVALID_USEEVENT_INVOCATION: the callback from useEvent cannot be invoked before the component has mounted.",
  );
}

export default function ZipMap({
  zipCode,
  zipRange,
  onZipClick,
}: {
  zipCode: number | null;
  zipRange: number;
  onZipClick?: (zipCode: number) => void;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const rangeStart = Math.max(0, (zipCode ?? 0) - zipRange);
  const rangeEnd = Math.min(9999, (zipCode ?? 0) + zipRange);

  useEffect(() => {
    if (svgRef.current) {
      const svgElement = svgRef.current;
      // color the SVG elements based on the range
      const paths = svgElement.querySelectorAll("path");
      for (const path of paths) {
        const postalCodes = path
          .getAttribute("data-postal-code")
          ?.split("-")
          .map((s) => Number(s.trim()));
        for (const postalCode of postalCodes ?? []) {
          path.setAttribute(
            "fill",
            (postalCode >= rangeStart && postalCode <= rangeEnd) ||
              zipCode === null
              ? "red"
              : "gray",
          );
          // path.setAttribute("stroke-width", zipCode ? "0" : "1");
          if (postalCode === zipCode) path.setAttribute("fill", "white");
        }
      }
    }
  }, [zipCode, rangeEnd, rangeStart, zipRange]);

  const handleClick = useEvent<MouseEventHandler<SVGSVGElement>>((e) => {
    if (e.target instanceof SVGPathElement) {
      const postalCode = Number(
        e.target.dataset.postalCode?.split("-")[0]?.trim(),
      );
      if (!isNaN(postalCode) && typeof onZipClick === "function") {
        onZipClick(postalCode);
      }
    }
    e.stopPropagation();
  });

  return (
    <PostnummerMapSVG
      ref={svgRef}
      style={{ width: "100%", height: "auto", aspectRatio: "1000 / 1200" }}
      onClick={handleClick}
    />
  );
}
