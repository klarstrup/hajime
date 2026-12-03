"use client";
import { useEffect, useRef } from "react";
import PostnummerMapSVG from "../postnumre.svg";

export default function ZipMap({
  zipCode,
  zipRange,
}: {
  zipCode: number | null;
  zipRange: number;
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
          if (postalCode === zipCode) {
            path.setAttribute("fill", "white");
          }
        }
      }
    }
  }, [zipCode, rangeEnd, rangeStart, zipRange]);

  return (
    <PostnummerMapSVG
      ref={svgRef}
      style={{ width: "100%", height: "auto", aspectRatio: "1000 / 1200" }}
    />
  );
}
