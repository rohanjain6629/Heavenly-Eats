"use client";
// MapLibre touches window, so the map only renders in the browser (§2).
import dynamic from "next/dynamic";

const RestaurantMap = dynamic(() => import("./RestaurantMap"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-zinc-500">Loading map…</div>,
});

export default RestaurantMap;
