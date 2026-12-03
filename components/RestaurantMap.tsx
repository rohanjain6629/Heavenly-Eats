"use client";
// MapLibre map (§8): clustered GeoJSON points colored by coverage, refetched on a debounced moveend.
import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { COVERAGE_COLOR, COVERAGE_TEXT } from "@/lib/display";
import type { MapPoint } from "@/lib/data/queries";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
// Served from public/ (scripts/copy-map-worker.mjs); the default URL breaks under the bundler.
maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
const MAX_SPAN = 0.5; // the API rejects larger boxes (§7)

type Bbox = { s: number; w: number; n: number; e: number };

function clampedBbox(map: maplibregl.Map) {
  const b = map.getBounds();
  const c = b.getCenter();
  const half = MAX_SPAN / 2 - 1e-6;
  return {
    swLat: Math.max(b.getSouth(), c.lat - half),
    swLng: Math.max(b.getWest(), c.lng - half),
    neLat: Math.min(b.getNorth(), c.lat + half),
    neLng: Math.min(b.getEast(), c.lng + half),
  };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export default function RestaurantMap({ region, bbox }: { region: string; bbox: Bbox }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: STYLE_URL,
      bounds: [
        [bbox.w, bbox.s],
        [bbox.e, bbox.n],
      ],
      attributionControl: { compact: false, customAttribution: "Restaurant data © OpenStreetMap contributors (ODbL), © Overture Maps Foundation" },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    async function load() {
      controller?.abort();
      controller = new AbortController();
      const q = new URLSearchParams({ region, ...Object.fromEntries(Object.entries(clampedBbox(map)).map(([k, v]) => [k, v.toFixed(5)])) });
      try {
        const res = await fetch(`/api/map?${q}`, { signal: controller.signal });
        if (!res.ok) return;
        const points = (await res.json()) as MapPoint[];
        const source = map.getSource("places") as maplibregl.GeoJSONSource | undefined;
        source?.setData({
          type: "FeatureCollection",
          features: points.map((p) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [p.lng, p.lat] },
            properties: { slug: p.slug, name: p.name, coverage: p.coverage },
          })),
        });
      } catch {
        // aborted by a newer request, or offline
      }
    }
    const scheduleLoad = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 250);
    };

    map.on("load", () => {
      map.addSource("places", { type: "geojson", data: { type: "FeatureCollection", features: [] }, cluster: true, clusterRadius: 40, clusterMaxZoom: 15 });
      map.addLayer({
        id: "clusters",
        type: "circle",
        source: "places",
        filter: ["has", "point_count"],
        paint: { "circle-color": "#52525b", "circle-opacity": 0.85, "circle-radius": ["step", ["get", "point_count"], 14, 20, 18, 100, 24] },
      });
      map.addLayer({
        id: "cluster-count",
        type: "symbol",
        source: "places",
        filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-font": ["Noto Sans Regular"] },
        paint: { "text-color": "#ffffff" },
      });
      map.addLayer({
        id: "points",
        type: "circle",
        source: "places",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-radius": 6,
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#ffffff",
          "circle-color": ["match", ["get", "coverage"], "evidence", COVERAGE_COLOR.evidence, "thin", COVERAGE_COLOR.thin, COVERAGE_COLOR.no_evidence],
        },
      });

      map.on("click", "clusters", async (e: maplibregl.MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f) return;
        const zoom = await (map.getSource("places") as maplibregl.GeoJSONSource).getClusterExpansionZoom(f.properties.cluster_id);
        map.easeTo({ center: (f.geometry as unknown as { coordinates: [number, number] }).coordinates, zoom });
      });
      map.on("click", "points", (e: maplibregl.MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f) return;
        const { slug, name, coverage } = f.properties as { slug: string; name: string; coverage: keyof typeof COVERAGE_TEXT };
        new maplibregl.Popup({ offset: 8 })
          .setLngLat((f.geometry as unknown as { coordinates: [number, number] }).coordinates)
          .setHTML(
            `<a href="/restaurant/${encodeURIComponent(slug)}" style="font-weight:600;text-decoration:underline">${escapeHtml(name)}</a><br><span style="font-size:12px">${COVERAGE_TEXT[coverage] ?? ""}</span>`,
          )
          .addTo(map);
      });
      for (const layer of ["clusters", "points"]) {
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }
      load();
    });
    map.on("moveend", scheduleLoad);

    return () => {
      clearTimeout(timer);
      controller?.abort();
      map.remove();
    };
  }, [region, bbox]);

  return <div ref={container} className="h-full w-full" />;
}
