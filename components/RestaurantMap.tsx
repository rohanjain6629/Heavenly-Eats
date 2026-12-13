"use client";
// MapLibre map (§8): clustered GeoJSON points colored by label, refetched on a debounced moveend.
// Shows only places scoring 65+ until "Show all" is on, with a count of what's hidden.
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { LABEL_COLOR, UNRATED_LABEL, UNVERIFIED_COLOR } from "@/lib/display";
import type { MapPoint } from "@/lib/data/queries";

const MIN_SCORE_DEFAULT = 65;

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
  const [showAll, setShowAll] = useState(false);
  const [count, setCount] = useState<{ shown: number; inView: number } | null>(null);
  const showAllRef = useRef(showAll);
  const reload = useRef<() => void>(() => {});

  useEffect(() => {
    showAllRef.current = showAll;
    reload.current();
  }, [showAll]);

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
      const q = new URLSearchParams({
        region,
        min_score: String(showAllRef.current ? 0 : MIN_SCORE_DEFAULT),
        ...Object.fromEntries(Object.entries(clampedBbox(map)).map(([k, v]) => [k, v.toFixed(5)])),
      });
      try {
        const res = await fetch(`/api/map?${q}`, { signal: controller.signal });
        if (!res.ok) return;
        const { points, inView } = (await res.json()) as { points: MapPoint[]; inView: number };
        setCount({ shown: points.length, inView });
        const source = map.getSource("places") as maplibregl.GeoJSONSource | undefined;
        source?.setData({
          type: "FeatureCollection",
          features: points.map((p) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [p.lng, p.lat] },
            properties: {
              slug: p.slug,
              name: p.name,
              score: p.score ?? 0,
              color: p.coverage === "no_evidence" || !p.label ? UNVERIFIED_COLOR : LABEL_COLOR[p.label],
              caption: p.coverage === "no_evidence" ? `${UNRATED_LABEL} · est. ${p.score}` : `${p.score} · ${p.label}`,
            },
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
          "circle-color": ["get", "color"],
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
        const { slug, name, caption } = f.properties as { slug: string; name: string; caption: string };
        new maplibregl.Popup({ offset: 8 })
          .setLngLat((f.geometry as unknown as { coordinates: [number, number] }).coordinates)
          .setHTML(
            `<a href="/restaurant/${encodeURIComponent(slug)}" style="font-weight:600;text-decoration:underline">${escapeHtml(name)}</a><br><span style="font-size:12px">${escapeHtml(caption)}</span>`,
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
    reload.current = () => {
      if (map.isStyleLoaded()) load();
    };

    return () => {
      clearTimeout(timer);
      controller?.abort();
      map.remove();
    };
  }, [region, bbox]);

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" />
      <div className="absolute left-3 top-3 flex flex-wrap items-center gap-2">
        {count && (
          <span className="rounded-md border border-black/10 bg-white/95 px-3 py-1.5 text-xs text-zinc-700 shadow-sm">
            {showAll
              ? `Showing all ${count.shown} places here`
              : `Showing ${count.shown} of ${count.inView}: places below ${MIN_SCORE_DEFAULT} hidden`}
          </span>
        )}
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="rounded-md border border-black/10 bg-white/95 px-3 py-1.5 text-xs font-medium text-zinc-900 shadow-sm hover:bg-white"
        >
          {showAll ? `Only ${MIN_SCORE_DEFAULT}+` : "Show all"}
        </button>
      </div>
    </div>
  );
}
