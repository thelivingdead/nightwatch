(() => {
  const mapScript = document.currentScript;
  const nwDataReady = import(new URL("./nw-data.mjs?v=routes-2", (mapScript && mapScript.src) || `${location.origin}/js/map.js`));
  const el = document.getElementById("leaflet");
  const LD = window.NW_LONDON;
  const OUTLINES = window.NW_BOROUGHS;
  if (!window.maplibregl || !LD || !OUTLINES) {
    el.innerHTML = '<p style="padding:24px;color:#9AA8B8">The map could not load. Check your connection and refresh.</p>';
    return;
  }

  const CATEGORY_META = {
    "violent-crime": ["Violence & sexual offences", 3.0],
    "robbery": ["Robbery", 3.0],
    "possession-of-weapons": ["Possession of weapons", 2.5],
    "theft-from-the-person": ["Theft from the person", 2.0],
    "public-order": ["Public order", 1.5],
    "drugs": ["Drugs", 1.0],
    "anti-social-behaviour": ["Anti-social behaviour", 1.0],
    "criminal-damage-arson": ["Criminal damage & arson", 1.0],
    "other-crime": ["Other crime", 1.0],
    "burglary": ["Burglary", 0.5],
    "other-theft": ["Other theft", 0.5],
    "vehicle-crime": ["Vehicle crime", 0.5],
    "bicycle-theft": ["Bicycle theft", 0.3],
    "shoplifting": ["Shoplifting", 0.2],
  };
  const catLabel = (slug) => (CATEGORY_META[slug] || [slug.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())])[0];
  const catWeight = (slug) => (CATEGORY_META[slug] || [null, 1.0])[1];

  const css = getComputedStyle(document.documentElement);
  const cssVar = (name) => css.getPropertyValue(name).trim();
  const CRIME_TYPES = [
    { id: "violent", label: "Violent & sexual", short: "violent", cats: ["violent-crime"] },
    { id: "robbery", label: "Robbery", short: "robbery", cats: ["robbery"] },
    { id: "burglary", label: "Burglary", short: "burglary", cats: ["burglary"] },
    { id: "vehicle", label: "Vehicle crime", short: "vehicle", cats: ["vehicle-crime"] },
    { id: "drugs", label: "Drugs", short: "drugs", cats: ["drugs"] },
    { id: "theft", label: "Theft", short: "theft", cats: ["theft-from-the-person", "other-theft", "shoplifting", "bicycle-theft"] },
    { id: "asb", label: "Anti-social behaviour", short: "ASB", cats: ["anti-social-behaviour"] },
    { id: "other", label: "Other", short: "other", cats: ["possession-of-weapons", "public-order", "criminal-damage-arson", "other-crime"] },
  ].map((t) => ({ ...t, color: cssVar(`--crime-${t.id}`) }));
  const OTHER = CRIME_TYPES.length - 1;
  const typeIndex = {};
  CRIME_TYPES.forEach((t, i) => t.cats.forEach((c) => { typeIndex[c] = i; }));
  LD.categories.forEach((c) => {
    if (!(c in typeIndex)) { typeIndex[c] = OTHER; CRIME_TYPES[OTHER].cats.push(c); }
  });
  const ACCENT = cssVar("--nights-watch") || "#8FDCFF";
  const DANGER = cssVar("--crime-violent") || "#FF1F4B";

  const BUFFER_M = 40;
  const SCORE_REF = 150;
  const AREA_MAX_ZOOM = 13;
  const BOROUGH_CLICK_MAX_ZOOM = 12;
  const ROUTER = "https://routing.openstreetmap.de/routed-foot/route/v1/foot/";
  const STREETISH = /\b(Street|St|Road|Lane|Place|Square|Row|Court|Avenue|Way|Walk|Gardens|Mews|Yard|Alley|Passage|Circus|Hill|Gate|Terrace|Market|Strand|Haymarket|Mall|Piccadilly|Kingsway|Holborn|Aldwych|Broadway|Embankment|Crescent|Buildings|Green|Common|Park|Rise|Grove|Parade|Drive|Close)$/i;
  const LABEL_ZOOM = 16;
  const HEX_COLORS = ["#2a0009", "#4A0010", "#7a0a1f", "#E8202A", "#FF4D1A", "#FF8A3D", "#FFC07A", "#FFD3A8"];
  const HEX_ALPHA = [0.35, 0.45, 0.55, 0.62, 0.7, 0.78, 0.85, 0.92];
  const PITCH_3D = 61;
  const WALK_PITCH = 60;
  const BEARING_3D = -18;
  const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";

  const PRESETS = [
    { label: "Oxford Circus → Covent Garden", from: [51.5152, -0.1419, "Oxford Circus"], to: [51.5129, -0.1243, "Covent Garden"] },
    { label: "Camden Town → King’s Cross", from: [51.5392, -0.1426, "Camden Town"], to: [51.5308, -0.1238, "King’s Cross"] },
    { label: "Brixton → Clapham Common", from: [51.4627, -0.1145, "Brixton"], to: [51.4618, -0.1384, "Clapham Common"] },
  ];

  const monthLabel = new Date(LD.month + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const fmt = (n) => n.toLocaleString("en-GB");
  const emptyFC = () => ({ type: "FeatureCollection", features: [] });

  const origin = { lat: 51.5072, lng: -0.1276 };
  const kx = 111320 * Math.cos((origin.lat * Math.PI) / 180);
  const ky = 110540;
  const project = (lat, lng) => [(lng - origin.lng) * kx, (lat - origin.lat) * ky];
  const unproject = (x, y) => ({ lat: origin.lat + y / ky, lng: origin.lng + x / kx });

  const locations = (() => {
    const [south, west] = LD.origin;
    const byKey = new Map();
    for (const [dy, dx, ci, n, si] of LD.points) {
      const key = dy + ":" + dx;
      let loc = byKey.get(key);
      if (!loc) {
        const lat = south + dy / 1e5;
        const lng = west + dx / 1e5;
        const [x, y] = project(lat, lng);
        loc = { lat, lng, x, y, street: LD.streets[si], cats: {} };
        byKey.set(key, loc);
      }
      const cat = LD.categories[ci];
      loc.cats[cat] = (loc.cats[cat] || 0) + n;
    }
    return [...byKey.values()];
  })();

  const boroughs = OUTLINES.features.map((f) => {
    const stats = LD.boroughs.find((b) => b.code === f.properties.code);
    const polys = f.geometry.coordinates;
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const poly of polys) {
      for (const [x, y] of poly[0]) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    return { code: f.properties.code, name: f.properties.name, polys, bbox: [minX, minY, maxX, maxY], areaKm2: stats.areaKm2, byCat: stats.byCat, feature: f };
  });

  function inRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function boroughAt(latlng) {
    const x = latlng.lng;
    const y = latlng.lat;
    return boroughs.find((b) => x >= b.bbox[0] && x <= b.bbox[2] && y >= b.bbox[1] && y <= b.bbox[3]
      && b.polys.some((poly) => inRing(x, y, poly[0]) && !poly.slice(1).some((hole) => inRing(x, y, hole)))) || null;
  }

  const state = {
    enabled: new Set(LD.categories),
    points: [],
    hexes: null,
    from: null,
    to: null,
    routes: [],
    selected: -1,
    mode: "safest",
    eps: 60,
    minw: 50,
    request: null,
    rankExpanded: false,
  };
  let reportPick = null;
  let ready = false;
  let view3d = true;
  let pendingFit = false;
  let hoveredBorough = null;
  const checked = (id) => document.getElementById(id).checked;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const NEEDLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="needle-n" d="M12 2.5 15.2 12H8.8z"/><path class="needle-s" d="M12 21.5 8.8 12h6.4z"/><circle class="needle-pin" cx="12" cy="12" r="1.6"/></svg>';

  let west = 180; let south = 90; let east = -180; let north = -90;
  boroughs.forEach((b) => {
    west = Math.min(west, b.bbox[0]);
    south = Math.min(south, b.bbox[1]);
    east = Math.max(east, b.bbox[2]);
    north = Math.max(north, b.bbox[3]);
  });
  const spanX = east - west;
  const spanY = north - south;
  const londonBounds = [[west - spanX * 0.25, south - spanY * 0.25], [east + spanX * 0.25, north + spanY * 0.25]];

  const map = new maplibregl.Map({
    container: el,
    style: STYLE_URL,
    center: [-0.1348, 51.5136],
    zoom: 15.45,
    bearing: BEARING_3D,
    pitch: PITCH_3D,
    minZoom: 9,
    maxZoom: 18.5,
    maxPitch: 67,
    hash: false,
    attributionControl: true,
    dragRotate: true,
    pitchWithRotate: true,
    touchPitch: true,
    boxZoom: false,
    fadeDuration: 80,
    canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true },
    maxBounds: londonBounds,
  });
  window.NW_map = map;
  map.__nwCrimeCount = 0;
  map.__nwRouteCount = 0;
  map.__nwOtherCount = 0;
  map.scrollZoom.disable();
  el.addEventListener("pointerdown", () => map.scrollZoom.enable());
  el.addEventListener("mouseleave", () => map.scrollZoom.disable());

  map.setView = (center, zoom, options = {}) => {
    const lat = Array.isArray(center) ? center[0] : center.lat;
    const lng = Array.isArray(center) ? center[1] : center.lng;
    const camera = {
      center: [lng, lat],
      zoom: zoom == null ? map.getZoom() : zoom,
      bearing: map.getBearing(),
      pitch: view3d ? map.getPitch() : 0,
    };
    if (options.animate === false || reduceMotion) map.jumpTo(camera);
    else map.easeTo({ ...camera, duration: 650, easing: (t) => 1 - (1 - t) ** 3 });
    return map;
  };
  map.invalidateSize = () => {
    map.resize();
    return map;
  };
  map.closePopup = () => { if (popup) popup.remove(); };

  const NAV_HEIGHT = 64;
  const sheet = document.getElementById("sheet");
  function fitTo(bounds, opts = {}) {
    if (!bounds) return;
    const gap = opts.gap ?? 40;
    const floating = getComputedStyle(sheet).position === "absolute";
    const left = floating ? sheet.offsetLeft + sheet.offsetWidth + gap : gap;
    const pitch = view3d ? WALK_PITCH : 0;
    const camera = {
      padding: { top: NAV_HEIGHT + gap, bottom: gap + 24, left, right: gap + 12 },
      pitch,
      bearing: map.getBearing(),
      maxZoom: opts.maxZoom ?? 16.4,
      linear: true,
      duration: opts.animate === false || reduceMotion ? 0 : 850,
    };
    map.fitBounds(bounds, camera);
  }

  const BUILDING_METRES = ["*", 1.22, ["case",
    [">", ["to-number", ["get", "render_height"], 0], 0],
    ["to-number", ["get", "render_height"], 0],
    14,
  ]];
  const BUILDING_HEIGHT = [
    "interpolate", ["linear"], ["zoom"],
    13.3, 0,
    14.35, BUILDING_METRES,
  ];
  const BUILDING_BASE = [
    "interpolate", ["linear"], ["zoom"],
    13.3, 0,
    14.35, ["*", 1.22, ["to-number", ["get", "render_min_height"], 0]],
  ];
  const BUILDING_COLOR = [
    "interpolate", ["linear"],
    ["case",
      [">", ["to-number", ["get", "render_height"], 0], 0],
      ["to-number", ["get", "render_height"], 0],
      14,
    ],
    0, "#262b34",
    16, "#2c3340",
    28, "#343b48",
    48, "#3c4554",
    80, "#464f61",
  ];
  const DOT_RADIUS = [
    "interpolate", ["linear"], ["zoom"],
    10, ["+", 2.2, ["*", 0.45, ["ln", ["+", ["get", "count"], 1]]]],
    16, ["+", 6.5, ["*", 1.7, ["ln", ["+", ["get", "count"], 1]]]],
  ];
  const DOT_RADIUS_QUIET = [
    "interpolate", ["linear"], ["zoom"],
    10, ["+", 1.05, ["*", 0.14, ["ln", ["+", ["get", "count"], 1]]]],
    16, ["+", 2.1, ["*", 0.38, ["ln", ["+", ["get", "count"], 1]]]],
  ];
  const DOT_GLOW = [
    "interpolate", ["linear"], ["zoom"],
    10, ["*", 2.15, ["+", 2.2, ["*", 0.45, ["ln", ["+", ["get", "count"], 1]]]]],
    16, ["*", 2.15, ["+", 6.5, ["*", 1.7, ["ln", ["+", ["get", "count"], 1]]]]],
  ];
  const DOT_GLOW_QUIET = [
    "interpolate", ["linear"], ["zoom"],
    10, ["+", 2.2, ["*", 0.2, ["ln", ["+", ["get", "count"], 1]]]],
    16, ["+", 4.2, ["*", 0.55, ["ln", ["+", ["get", "count"], 1]]]],
  ];
  let flattenTimer = 0;

  function paintOf(id, props) {
    if (!map.getLayer(id)) return;
    for (const [key, value] of Object.entries(props)) {
      try { map.setPaintProperty(id, key, value); } catch (err) { console.warn(id, key, err); }
    }
  }

  function tintBasemap() {
    paintOf("background", { "background-color": "#14161b" });
    paintOf("water", { "fill-color": "#0e1722" });
    paintOf("waterway", { "line-color": "#122033" });
    paintOf("landuse_residential", { "fill-color": "#171a20" });
    paintOf("landcover_wood", { "fill-color": "#15201b" });
    paintOf("landuse_park", { "fill-color": "#18221d" });
    paintOf("landcover_ice_shelf", { "fill-color": "#14161b" });
    paintOf("landcover_glacier", { "fill-color": "#14161b" });
    paintOf("building", { "fill-color": "#1c2129", "fill-outline-color": "#3e4656" });
    paintOf("highway_path", { "line-color": "#1e232c" });
    paintOf("highway_minor", { "line-color": "#242933" });
    paintOf("highway_major_casing", { "line-color": "#3e4656" });
    paintOf("highway_major_inner", { "line-color": "#303644" });
    paintOf("highway_major_subtle", { "line-color": "#303644" });
    paintOf("highway_motorway_casing", { "line-color": "#3e4656" });
    paintOf("highway_motorway_inner", { "line-color": "#3a4250" });
    paintOf("highway_motorway_subtle", { "line-color": "#303644" });
    const layers = map.getStyle().layers || [];
    for (const layer of layers) {
      if (layer.type !== "symbol") continue;
      if (!/^(place_|highway_name|water_name)/.test(layer.id)) continue;
      paintOf(layer.id, {
        "text-color": layer.id.startsWith("water") ? "#9aa8b8" : "#d7dde6",
        "text-halo-color": "rgba(12, 14, 18, 0.92)",
        "text-halo-width": 1.25,
      });
    }
  }

  function applyNightLight() {
    try {
      map.setLight({
        anchor: "viewport",
        color: "#eef4ff",
        intensity: 0.66,
        position: [1.4, 130, 52],
      });
    } catch (err) { console.warn(err); }
    try {
      map.setSky({
        "sky-color": "#0c0e12",
        "horizon-color": "#1c212b",
        "sky-horizon-blend": 0.42,
        "horizon-fog-blend": 0.72,
        "fog-color": "#121418",
        "fog-ground-blend": 0.38,
        "atmosphere-blend": 0.5,
      });
    } catch (err) { console.warn(err); }
  }

  function applyBuildings(on) {
    const id = "nw-buildings";
    if (!map.getLayer(id)) return;
    const ms = reduceMotion ? 0 : 680;
    try {
      map.setPaintProperty(id, "fill-extrusion-height-transition", { duration: ms, delay: 0 });
      map.setPaintProperty(id, "fill-extrusion-base-transition", { duration: ms, delay: 0 });
      map.setPaintProperty(id, "fill-extrusion-opacity-transition", { duration: Math.round(ms * 0.8), delay: 0 });
    } catch (_) { /* transitions are a courtesy; the heights still change */ }
    clearTimeout(flattenTimer);
    if (on) {
      map.setLayoutProperty(id, "visibility", "visible");
      map.setPaintProperty(id, "fill-extrusion-height", BUILDING_HEIGHT);
      map.setPaintProperty(id, "fill-extrusion-base", BUILDING_BASE);
      map.setPaintProperty(id, "fill-extrusion-opacity", 1);
      map.setPaintProperty(id, "fill-extrusion-color", BUILDING_COLOR);
      if (map.getLayer("nw-building-edge")) map.setLayoutProperty("nw-building-edge", "visibility", "visible");
      if (map.getLayer("building")) map.setLayerZoomRange("building", 12, 14.15);
    } else {
      map.setPaintProperty(id, "fill-extrusion-height", 0);
      map.setPaintProperty(id, "fill-extrusion-base", 0);
      map.setPaintProperty(id, "fill-extrusion-opacity", 0);
      if (map.getLayer("nw-building-edge")) map.setLayoutProperty("nw-building-edge", "visibility", "none");
      if (map.getLayer("building")) map.setLayerZoomRange("building", 12, 24);
      flattenTimer = setTimeout(() => {
        if (!view3d && map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
      }, ms + 40);
    }
  }

  function syncDimButton() {
    if (!dimButton) return;
    dimButton.textContent = view3d ? "3D" : "2D";
    dimButton.dataset.dim = view3d ? "3d" : "2d";
    dimButton.setAttribute("aria-pressed", String(view3d));
    const label = view3d ? "3D view. Switch to a flat map" : "Flat map. Switch to 3D";
    dimButton.title = label;
    dimButton.setAttribute("aria-label", label);
    el.dataset.view = view3d ? "3d" : "2d";
  }

  function setDimension(on, animate = true) {
    view3d = on;
    applyBuildings(on);
    const bearing = on && Math.abs(map.getBearing()) < 1 ? BEARING_3D : map.getBearing();
    const camera = {
      pitch: on ? PITCH_3D : 0,
      bearing,
      duration: !animate || reduceMotion ? 0 : 720,
      easing: (t) => 1 - (1 - t) ** 3,
    };
    if (!animate || reduceMotion) map.jumpTo(camera);
    else map.easeTo(camera);
    syncDimButton();
    syncCrimePresence();
  }

  const zoomInBtn = document.createElement("button");
  zoomInBtn.type = "button";
  zoomInBtn.className = "nw-zoom-in";
  zoomInBtn.textContent = "+";
  zoomInBtn.setAttribute("aria-label", "Zoom in");
  const zoomOutBtn = document.createElement("button");
  zoomOutBtn.type = "button";
  zoomOutBtn.className = "nw-zoom-out";
  zoomOutBtn.textContent = "−";
  zoomOutBtn.setAttribute("aria-label", "Zoom out");
  const compassBtn = document.createElement("button");
  compassBtn.type = "button";
  compassBtn.className = "nw-compass";
  compassBtn.innerHTML = `<span class="nw-compass-arrow">${NEEDLE}</span><span class="nw-compass-readout" hidden>0°</span>`;
  const dimButton = document.createElement("button");
  dimButton.type = "button";
  dimButton.className = "nw-dim";
  syncDimButton();

  const bar = document.createElement("div");
  bar.className = "nw-ctrl-bar";
  bar.append(zoomInBtn, zoomOutBtn);
  map.addControl({
    onAdd() {
      const box = document.createElement("div");
      box.className = "maplibregl-ctrl nw-map-controls";
      box.append(bar, compassBtn, dimButton);
      return box;
    },
    onRemove() {},
  }, "top-right");

  zoomInBtn.addEventListener("click", () => map.zoomIn({ duration: reduceMotion ? 0 : 250 }));
  zoomOutBtn.addEventListener("click", () => map.zoomOut({ duration: reduceMotion ? 0 : 250 }));
  dimButton.addEventListener("click", () => setDimension(!view3d));

  function syncCompass() {
    const bearing = map.getBearing();
    const deg = ((Math.round(bearing) % 360) + 360) % 360;
    const arrow = compassBtn.querySelector(".nw-compass-arrow");
    const readout = compassBtn.querySelector(".nw-compass-readout");
    if (arrow) arrow.style.transform = `rotate(${bearing}deg)`;
    const label = deg ? `Map turned ${deg}° from north. Click to face north` : "Map faces north";
    compassBtn.title = label;
    compassBtn.setAttribute("aria-label", label);
    if (readout) {
      readout.textContent = `${deg}°`;
      readout.hidden = !deg;
    }
    zoomInBtn.disabled = map.getZoom() >= map.getMaxZoom() - 0.01;
    zoomOutBtn.disabled = map.getZoom() <= map.getMinZoom() + 0.01;
  }
  map.on("rotate", syncCompass);
  map.on("zoom", syncCompass);
  syncCompass();

  function faceNorth() {
    const from = map.getBearing();
    const delta = ((540 - from) % 360) - 180;
    if (Math.abs(delta) < 0.01 || reduceMotion) {
      map.jumpTo({ bearing: 0, pitch: map.getPitch() });
      return;
    }
    map.easeTo({
      bearing: 0,
      pitch: map.getPitch(),
      duration: 420,
      easing: (t) => 1 - (1 - t) ** 3,
    });
  }
  compassBtn.addEventListener("click", faceNorth);

  const popup = new maplibregl.Popup({ className: "nw-popup", maxWidth: "300px", closeButton: true, focusAfterOpen: false });
  const tip = new maplibregl.Popup({
    className: "nw-tip area-tip",
    closeButton: false,
    closeOnClick: false,
    maxWidth: "280px",
    offset: 14,
    anchor: "bottom",
    focusAfterOpen: false,
  });

  function showTip(lngLat, html) {
    tip.setLngLat(lngLat).setHTML(html);
    if (!tip.isOpen()) tip.addTo(map);
  }
  function hideTip() { if (tip.isOpen()) tip.remove(); }

  function openPopup(lngLat, html) {
    popup.setLngLat(lngLat).setHTML(html).addTo(map);
    const btn = popup.getElement()?.querySelector("[data-zoom]");
    if (!btn) return;
    btn.addEventListener("click", () => {
      const b = boroughs.find((x) => x.code === btn.dataset.zoom);
      popup.remove();
      if (!b) return;
      const point = labelPoint(b);
      const camera = {
        center: [point[1], point[0]],
        zoom: 14,
        pitch: view3d ? PITCH_3D : 0,
        bearing: map.getBearing(),
      };
      if (reduceMotion) map.jumpTo(camera);
      else map.easeTo({ ...camera, duration: 700 });
    });
  }

  function source(id) { return map.getSource(id); }
  function setVis(id, on) {
    if (!map.getLayer(id)) return;
    map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  }

  function addSourcesAndLayers() {
    const style = map.getStyle();
    const sources = style.sources || {};
    const vectorSource = sources.openmaptiles
      ? "openmaptiles"
      : (Object.entries(sources).find(([, spec]) => spec.type === "vector") || ["openmaptiles"])[0];
    const firstSymbol = (style.layers || []).find((layer) => layer.type === "symbol");
    const buildingFilter = ["all",
      ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false],
      ["!=", ["get", "hide_3d"], true],
    ];
    map.addLayer({
      id: "nw-buildings",
      type: "fill-extrusion",
      source: vectorSource,
      "source-layer": "building",
      minzoom: 13.4,
      filter: buildingFilter,
      paint: {
        "fill-extrusion-color": BUILDING_COLOR,
        "fill-extrusion-height": BUILDING_HEIGHT,
        "fill-extrusion-base": BUILDING_BASE,
        "fill-extrusion-opacity": 1,
        "fill-extrusion-vertical-gradient": true,
      },
    }, firstSymbol && firstSymbol.id);
    map.addLayer({
      id: "nw-building-edge",
      type: "line",
      source: vectorSource,
      "source-layer": "building",
      minzoom: 14.2,
      filter: buildingFilter,
      paint: {
        "line-color": "#9aa6ba",
        "line-width": ["interpolate", ["linear"], ["zoom"], 14.2, 0.25, 16.5, 0.7, 18, 1.05],
        "line-opacity": 0.42,
      },
      layout: { "line-cap": "butt", "line-join": "miter" },
    }, firstSymbol && firstSymbol.id);

    map.addSource("nw-boroughs", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: OUTLINES.features.map((f) => ({ ...f, id: f.properties.code })),
      },
    });
    map.addLayer({
      id: "nw-boroughs",
      type: "line",
      source: "nw-boroughs",
      paint: {
        "line-color": ["case", ["boolean", ["feature-state", "hover"], false], ACCENT, "#ffffff"],
        "line-width": ["case", ["boolean", ["feature-state", "hover"], false], 2.2, 1],
        "line-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.9, 0.28],
      },
    });

    map.addSource("nw-areas", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-areas",
      type: "fill",
      source: "nw-areas",
      paint: {
        "fill-color": ["get", "color"],
        "fill-opacity": ["get", "alpha"],
        "fill-outline-color": ["get", "color"],
      },
    });

    map.addSource("nw-crimes", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-heat",
      type: "heatmap",
      source: "nw-crimes",
      paint: {
        "heatmap-weight": ["interpolate", ["linear"], ["get", "count"], 0, 0, 28, 1],
        "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 13, 0.45, 16, 0.95],
        "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 13, 14, 16, 26],
        "heatmap-opacity": 0.72,
        "heatmap-color": [
          "interpolate", ["linear"], ["heatmap-density"],
          0, "rgba(74,0,16,0)",
          0.25, "#4A0010",
          0.45, "#E8202A",
          0.6, "#FF4D1A",
          0.75, "#FF8A3D",
          0.9, "#FFC07A",
          1, "#FFD3A8",
        ],
      },
    });
    map.addLayer({
      id: "nw-dots-glow",
      type: "circle",
      source: "nw-crimes",
      paint: {
        "circle-radius": DOT_GLOW,
        "circle-color": ["get", "color"],
        "circle-opacity": 0.28,
        "circle-blur": 0.85,
        "circle-pitch-alignment": "viewport",
      },
    });
    map.addLayer({
      id: "nw-dots",
      type: "circle",
      source: "nw-crimes",
      layout: { "circle-sort-key": ["-", 20, ["get", "type"]] },
      paint: {
        "circle-radius": DOT_RADIUS,
        "circle-color": ["get", "color"],
        "circle-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.72, 13, 0.92],
        "circle-blur": 0.08,
        "circle-pitch-alignment": "viewport",
        "circle-stroke-width": 0.6,
        "circle-stroke-color": "rgba(255, 244, 232, 0.8)",
        "circle-stroke-opacity": 0.7,
      },
    });
    map.addLayer({
      id: "nw-dot-labels",
      type: "symbol",
      source: "nw-crimes",
      minzoom: LABEL_ZOOM,
      layout: {
        "text-field": ["concat", ["get", "short"], " ×", ["to-string", ["get", "typeCount"]]],
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-offset": [0.9, 0],
        "text-anchor": "left",
        "text-allow-overlap": false,
        "symbol-sort-key": ["-", 20, ["get", "type"]],
      },
      paint: {
        "text-color": ["get", "color"],
        "text-halo-color": "rgba(3, 5, 10, 0.92)",
        "text-halo-width": 1.3,
      },
    });

    map.addSource("nw-borough-labels", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: boroughs.map((b) => {
          const point = labelPoint(b);
          return {
            type: "Feature",
            geometry: { type: "Point", coordinates: [point[1], point[0]] },
            properties: { name: b.name.replace(/ and /g, " & ") },
          };
        }),
      },
    });
    map.addLayer({
      id: "nw-borough-labels",
      type: "symbol",
      source: "nw-borough-labels",
      minzoom: 10.75,
      maxzoom: 12.5,
      layout: {
        "text-field": ["get", "name"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-letter-spacing": 0.08,
        "text-transform": "uppercase",
        "text-allow-overlap": false,
      },
      paint: {
        "text-color": "rgba(229, 235, 242, 0.82)",
        "text-halo-color": "rgba(8, 13, 26, 0.92)",
        "text-halo-width": 1.4,
      },
    });

    map.addSource("nw-raw", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-raw",
      type: "circle",
      source: "nw-raw",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 14, 1.4, 17, 2.3],
        "circle-color": DANGER,
        "circle-opacity": 0.58,
        "circle-pitch-alignment": "viewport",
      },
    });

    map.addSource("nw-hotspots", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-hotspots",
      type: "fill",
      source: "nw-hotspots",
      paint: {
        "fill-color": DANGER,
        "fill-opacity": ["get", "fill"],
      },
    });
    map.addLayer({
      id: "nw-hotspots-line",
      type: "line",
      source: "nw-hotspots",
      paint: {
        "line-color": DANGER,
        "line-width": 1.5,
        "line-opacity": 0.9,
        "line-dasharray": [1.2, 1.1],
      },
    });

    map.addSource("nw-gi", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-gi",
      type: "fill",
      source: "nw-gi",
      paint: { "fill-color": DANGER, "fill-opacity": 0.32, "fill-outline-color": DANGER },
    });
    map.addSource("nw-gi-focus", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-gi-focus",
      type: "fill",
      source: "nw-gi-focus",
      paint: { "fill-color": ACCENT, "fill-opacity": 0.12, "fill-outline-color": ACCENT },
    });
    map.addLayer({
      id: "nw-gi-focus-line",
      type: "line",
      source: "nw-gi-focus",
      paint: { "line-color": ACCENT, "line-width": 2.5, "line-opacity": 1 },
    });

    map.addSource("nw-darkest", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-darkest-halo",
      type: "circle",
      source: "nw-darkest",
      paint: {
        "circle-radius": 18,
        "circle-color": "#FF1F4B",
        "circle-opacity": 0.14,
        "circle-stroke-color": "#FF1F4B",
        "circle-stroke-width": 2,
        "circle-stroke-opacity": 0.9,
        "circle-pitch-alignment": "map",
      },
    });
    map.addLayer({
      id: "nw-darkest",
      type: "circle",
      source: "nw-darkest",
      paint: {
        "circle-radius": 6,
        "circle-color": "#FF1F4B",
        "circle-opacity": 0.9,
        "circle-stroke-color": "#FF1F4B",
        "circle-stroke-width": 2,
        "circle-pitch-alignment": "viewport",
      },
    });

    map.addSource("nw-rings", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-rings",
      type: "circle",
      source: "nw-rings",
      paint: {
        "circle-radius": ["+", 3, ["*", 1.4, ["sqrt", ["max", ["get", "count"], 1]]]],
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": DANGER,
        "circle-stroke-width": 1.5,
        "circle-stroke-opacity": 0.95,
        "circle-pitch-alignment": "viewport",
      },
    });

    map.addSource("nw-routes", { type: "geojson", data: emptyFC() });
    map.addLayer({
      id: "nw-route-hit",
      type: "line",
      source: "nw-routes",
      filter: ["==", ["get", "kind"], "other"],
      paint: { "line-color": "#4F6A8F", "line-width": 16, "line-opacity": 0.01 },
    });
    map.addLayer({
      id: "nw-route-other",
      type: "line",
      source: "nw-routes",
      filter: ["==", ["get", "kind"], "other"],
      paint: { "line-color": "#4F6A8F", "line-width": 5, "line-opacity": 0.88 },
      layout: { "line-cap": "round", "line-join": "round" },
    });
    map.addLayer({
      id: "nw-route-glow",
      type: "line",
      source: "nw-routes",
      filter: ["==", ["get", "kind"], "chosen"],
      paint: {
        "line-color": ACCENT,
        "line-width": 16,
        "line-opacity": 0.38,
        "line-blur": 2.4,
      },
      layout: { "line-cap": "round", "line-join": "round" },
    });
    map.addLayer({
      id: "nw-route-line",
      type: "line",
      source: "nw-routes",
      filter: ["==", ["get", "kind"], "chosen"],
      paint: { "line-color": ACCENT, "line-width": 5.5, "line-opacity": 1 },
      layout: { "line-cap": "round", "line-join": "round" },
    });
    map.addLayer({
      id: "nw-route-core",
      type: "line",
      source: "nw-routes",
      filter: ["==", ["get", "kind"], "chosen"],
      paint: { "line-color": "#E6F7FF", "line-width": 1.6, "line-opacity": 0.95 },
      layout: { "line-cap": "round", "line-join": "round" },
    });

    setVis("nw-heat", false);
    setVis("nw-raw", false);
    setVis("nw-hotspots", false);
    setVis("nw-hotspots-line", false);
    setVis("nw-gi", false);
    applyBuildings(true);
  }

  function labelPoint(b) {
    let best = null;
    let bestArea = 0;
    for (const poly of b.polys) {
      const ring = poly[0];
      let a = 0; let cx = 0; let cy = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
        a += f;
        cx += (ring[j][0] + ring[i][0]) * f;
        cy += (ring[j][1] + ring[i][1]) * f;
      }
      if (Math.abs(a) > bestArea) {
        bestArea = Math.abs(a);
        best = [cy / (3 * a), cx / (3 * a)];
      }
    }
    return best;
  }

  function aggregate() {
    const points = [];
    for (const loc of locations) {
      let count = 0;
      let weight = 0;
      let type = CRIME_TYPES.length;
      let typeCount = 0;
      const cats = {};
      for (const cat in loc.cats) {
        if (!state.enabled.has(cat)) continue;
        const n = loc.cats[cat];
        count += n;
        weight += n * catWeight(cat);
        cats[cat] = n;
        const t = typeIndex[cat];
        if (t < type) { type = t; typeCount = n; } else if (t === type) typeCount += n;
      }
      if (count) points.push({ lat: loc.lat, lng: loc.lng, x: loc.x, y: loc.y, street: loc.street, count, weight, cats, type, typeCount });
    }
    points.sort((a, b) => b.type - a.type);
    state.points = points;
  }

  function boroughTotal(b) {
    return b.byCat.reduce((s, n, i) => s + (state.enabled.has(LD.categories[i]) ? n : 0), 0);
  }

  function breakdown(cats, limit = 4) {
    return Object.entries(cats)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([slug, n]) => `<li>${fmt(n)} × ${catLabel(slug)}</li>`)
      .join("");
  }

  function syncCrimeSource() {
    const fc = {
      type: "FeatureCollection",
      features: state.points.map((p) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        properties: {
          count: p.count,
          weight: p.weight,
          type: p.type,
          typeCount: p.typeCount,
          street: p.street,
          short: CRIME_TYPES[p.type].short,
          label: CRIME_TYPES[p.type].label,
          color: CRIME_TYPES[p.type].color,
          cats: JSON.stringify(p.cats),
        },
      })),
    };
    source("nw-crimes").setData(fc);
    map.__nwCrimeCount = fc.features.length;
  }

  const SQRT3 = Math.sqrt(3);
  const hexSizeForZoom = (z) => (z < 10.5 ? 1100 : z < 11.5 ? 750 : z < 12.5 ? 480 : 320);
  function hexAt(x, y, size) {
    const q = ((SQRT3 / 3) * x - y / 3) / size;
    const r = ((2 / 3) * y) / size;
    const s = -q - r;
    let rq = Math.round(q);
    let rr = Math.round(r);
    const rs = Math.round(s);
    const dq = Math.abs(rq - q);
    const dr = Math.abs(rr - r);
    const ds = Math.abs(rs - s);
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;
    return [rq, rr];
  }
  function hexRing(q, r, size) {
    const cx = size * SQRT3 * (q + r / 2);
    const cy = size * 1.5 * r;
    const out = [];
    for (let i = 0; i <= 6; i++) {
      const a = (Math.PI / 180) * (60 * (i % 6) - 30);
      const ll = unproject(cx + size * Math.cos(a), cy + size * Math.sin(a));
      out.push([ll.lng, ll.lat]);
    }
    return out;
  }

  function drawAreas() {
    if (!ready) return;
    if (!checked("layer-areas") || map.getZoom() > AREA_MAX_ZOOM) {
      source("nw-areas").setData(emptyFC());
      state.hexes = null;
      return;
    }
    const size = hexSizeForZoom(map.getZoom());
    const bins = new Map();
    for (const p of state.points) {
      const [q, r] = hexAt(p.x, p.y, size);
      const key = q + "," + r;
      let bin = bins.get(key);
      if (!bin) { bin = { q, r, count: 0, cats: {} }; bins.set(key, bin); }
      bin.count += p.count;
      for (const cat in p.cats) bin.cats[cat] = (bin.cats[cat] || 0) + p.cats[cat];
    }
    const counts = [...bins.values()].map((b) => b.count).sort((a, b) => a - b);
    const breaks = [0.3, 0.5, 0.65, 0.77, 0.86, 0.93, 0.98].map((q) => counts[Math.floor(q * (counts.length - 1))] || 0);
    const features = [];
    for (const bin of bins.values()) {
      const cls = breaks.filter((v) => bin.count > v).length;
      features.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [hexRing(bin.q, bin.r, size * 0.97)] },
        properties: { color: HEX_COLORS[cls], alpha: HEX_ALPHA[cls] },
      });
    }
    source("nw-areas").setData({ type: "FeatureCollection", features });
    state.hexes = { size, bins, areaKm2: ((3 * SQRT3) / 2) * size * size / 1e6 };
  }

  let rawCrimes = [];
  let rawReady = false;
  let rawCrimeLoadStarted = false;
  async function loadRawCrimes() {
    if (rawCrimeLoadStarted) return;
    rawCrimeLoadStarted = true;
    const run = async () => {
      try {
        const response = await fetch("data/london.json");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        rawCrimes = data.crimes || [];
        rawReady = true;
        if (!ready) return;
        source("nw-raw").setData({
          type: "FeatureCollection",
          features: rawCrimes.map((crime) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [crime.lng, crime.lat] },
            properties: {},
          })),
        });
        syncZoomLayers();
      } catch {
        rawCrimeLoadStarted = false;
      }
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => { run(); }, { timeout: 1800 });
    else setTimeout(run, 400);
  }

  function routeFocus() {
    return view3d && state.routes.length > 0;
  }

  function syncCrimePresence() {
    if (!ready || !map.getLayer("nw-dots")) return;
    const quiet = routeFocus();
    const dotsOn = checked("layer-dots");
    map.setPaintProperty("nw-dots", "circle-radius", quiet ? DOT_RADIUS_QUIET : DOT_RADIUS);
    map.setPaintProperty("nw-dots", "circle-opacity", quiet ? 0.24 : ["interpolate", ["linear"], ["zoom"], 9, 0.72, 13, 0.92]);
    map.setPaintProperty("nw-dots", "circle-blur", quiet ? 0.62 : 0.08);
    map.setPaintProperty("nw-dots", "circle-stroke-width", quiet ? 0 : 0.6);
    map.setPaintProperty("nw-dots-glow", "circle-radius", quiet ? DOT_GLOW_QUIET : DOT_GLOW);
    map.setPaintProperty("nw-dots-glow", "circle-opacity", quiet ? 0.08 : 0.28);
    if (map.getLayer("nw-raw")) map.setPaintProperty("nw-raw", "circle-opacity", quiet ? 0.1 : 0.5);
    setVis("nw-heat", map.getZoom() > AREA_MAX_ZOOM && checked("layer-heat") && !quiet);
    setVis("nw-dot-labels", dotsOn && !quiet);
  }

  function syncZoomLayers() {
    if (!ready) return;
    const z = map.getZoom();
    const detail = z > AREA_MAX_ZOOM;
    const dots = checked("layer-dots");
    drawAreas();
    setVis("nw-dots", dots);
    setVis("nw-dots-glow", dots);
    if (detail) loadRawCrimes();
    setVis("nw-raw", detail && dots && rawReady);
    setVis("nw-boroughs", checked("layer-boroughs"));
    setVis("nw-borough-labels", checked("layer-boroughs"));
    if (!dots) hideTip();
    syncCrimePresence();
    updateHint();
  }

  function dbscan(points, eps, minWeight) {
    const grid = new Map();
    points.forEach((p, i) => {
      const k = Math.floor(p.x / eps) + ":" + Math.floor(p.y / eps);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    });
    const neighbours = (i) => {
      const p = points[i];
      const cx = Math.floor(p.x / eps);
      const cy = Math.floor(p.y / eps);
      const out = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = grid.get(cx + dx + ":" + (cy + dy));
          if (!bucket) continue;
          for (const j of bucket) {
            if (Math.hypot(points[j].x - p.x, points[j].y - p.y) <= eps) out.push(j);
          }
        }
      }
      return out;
    };
    const weightOf = (idx) => idx.reduce((s, j) => s + points[j].count, 0);
    const labels = new Int32Array(points.length).fill(-2);
    let cluster = 0;
    for (let i = 0; i < points.length; i++) {
      if (labels[i] !== -2) continue;
      const n = neighbours(i);
      if (weightOf(n) < minWeight) { labels[i] = -1; continue; }
      labels[i] = cluster;
      const queue = n.slice();
      while (queue.length) {
        const j = queue.pop();
        if (labels[j] === -1) labels[j] = cluster;
        if (labels[j] !== -2) continue;
        labels[j] = cluster;
        const nj = neighbours(j);
        if (weightOf(nj) >= minWeight) queue.push(...nj);
      }
      cluster++;
    }
    const clusters = Array.from({ length: cluster }, () => []);
    labels.forEach((l, i) => { if (l >= 0) clusters[l].push(points[i]); });
    return clusters;
  }

  function convexHull(pts) {
    const p = pts.map((q) => [q.x, q.y]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const q of p) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
      lower.push(q);
    }
    const upper = [];
    for (let i = p.length - 1; i >= 0; i--) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p[i]) <= 0) upper.pop();
      upper.push(p[i]);
    }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }

  function circlePoly(lng, lat, radiusM) {
    const [x, y] = project(lat, lng);
    const out = [];
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const ll = unproject(x + Math.cos(a) * radiusM, y + Math.sin(a) * radiusM);
      out.push([ll.lng, ll.lat]);
    }
    return out;
  }

  function drawHotspots() {
    if (!ready) return;
    const on = checked("layer-hotspots");
    setVis("nw-hotspots", on);
    setVis("nw-hotspots-line", on);
    if (!on) {
      source("nw-hotspots").setData(emptyFC());
      return;
    }
    const clusters = dbscan(state.points, state.eps, state.minw)
      .map((members) => {
        const count = members.reduce((s, m) => s + m.count, 0);
        const cats = {};
        members.forEach((m) => Object.entries(m.cats).forEach(([k, v]) => { cats[k] = (cats[k] || 0) + v; }));
        const cx = members.reduce((s, m) => s + m.x * m.count, 0) / count;
        const cy = members.reduce((s, m) => s + m.y * m.count, 0) / count;
        return { members, count, cats, cx, cy };
      })
      .sort((a, b) => b.count - a.count);
    const maxCount = clusters.length ? clusters[0].count : 1;
    const features = clusters.map((c, i) => {
      const intensity = c.count / maxCount;
      const hull = convexHull(c.members);
      let ring;
      if (hull.length >= 3) {
        ring = hull.map(([x, y]) => {
          const dx = x - c.cx;
          const dy = y - c.cy;
          const d = Math.hypot(dx, dy) || 1;
          const ll = unproject(x + (dx / d) * 18, y + (dy / d) * 18);
          return [ll.lng, ll.lat];
        });
        ring.push(ring[0]);
      } else {
        const centre = unproject(c.cx, c.cy);
        ring = circlePoly(centre.lng, centre.lat, 30);
      }
      const html = `<strong>Hotspot ${i + 1}</strong> · ${fmt(c.count)} incidents<ul style="margin:4px 0 0;padding-left:16px">${breakdown(c.cats, 3)}</ul>`;
      return {
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [ring] },
        properties: { fill: 0.05 + 0.2 * intensity, html },
      };
    });
    source("nw-hotspots").setData({ type: "FeatureCollection", features });
    const clustered = clusters.reduce((s, c) => s + c.count, 0);
    const total = state.points.reduce((s, p) => s + p.count, 0);
    document.getElementById("hotspot-summary").textContent = clusters.length
      ? `${clusters.length} hotspot${clusters.length === 1 ? "" : "s"} across London covering ${fmt(clustered)} of ${fmt(total)} incidents. The rest is treated as noise.`
      : "No hotspots at these settings. Try a larger radius or fewer minimum incidents.";
  }

  function renderRanking() {
    const ranked = boroughs.map((b) => ({ b, total: boroughTotal(b) })).sort((a, b) => b.total - a.total);
    const max = ranked[0]?.total || 1;
    const shown = state.rankExpanded ? ranked : ranked.slice(0, 8);
    document.getElementById("london-total").textContent = fmt(ranked.reduce((s, r) => s + r.total, 0));
    document.getElementById("borough-rank").innerHTML = shown.map(({ b, total }, i) => `
      <li><button data-code="${b.code}">
        <span class="rank-num">${i + 1}</span>
        <span class="rank-name">${b.name}<span class="rank-bar" style="width:${Math.max(3, (total / max) * 100)}%"></span></span>
        <span class="rank-count">${fmt(total)}</span>
      </button></li>`).join("");
    document.getElementById("rank-more").textContent = state.rankExpanded ? "Show top 8" : `Show all ${boroughs.length}`;
  }
  document.getElementById("borough-rank").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-code]");
    if (btn) focusBorough(boroughs.find((b) => b.code === btn.dataset.code));
  });
  document.getElementById("rank-more").addEventListener("click", () => {
    state.rankExpanded = !state.rankExpanded;
    renderRanking();
  });

  function rankOf(b) {
    const totals = boroughs.map(boroughTotal).sort((x, y) => y - x);
    return totals.indexOf(boroughTotal(b)) + 1;
  }

  function boroughCard(b) {
    const total = boroughTotal(b);
    const cats = b.byCat
      .map((n, i) => [LD.categories[i], n])
      .filter(([cat, n]) => n && state.enabled.has(cat))
      .sort((x, y) => y[1] - x[1])
      .slice(0, 3);
    const top = cats[0]?.[1] || 1;
    return `
      <div class="b-card">
        <h4>${b.name}</h4>
        <p class="b-big">${fmt(total)} <span>crimes in ${monthLabel}</span></p>
        <p class="b-meta">#${rankOf(b)} of ${boroughs.length} boroughs · ${fmt(Math.round(total / b.areaKm2))} per km²</p>
        <ul class="b-cats">${cats.map(([cat, n]) => `
          <li><span>${catLabel(cat)}</span><span>${fmt(n)}</span><i style="width:${(n / top) * 100}%"></i></li>`).join("")}
        </ul>
        <button class="b-zoom" data-zoom="${b.code}">Zoom in to plan a walk</button>
      </div>`;
  }

  function focusBorough(b) {
    if (!b) return;
    fitTo([[b.bbox[0], b.bbox[1]], [b.bbox[2], b.bbox[3]]], { gap: 30 });
    const point = labelPoint(b);
    map.once("moveend", () => openPopup([point[1], point[0]], boroughCard(b)));
  }

  function highlightBorough(b) {
    if (!ready) return;
    if (hoveredBorough === b) return;
    if (hoveredBorough) map.setFeatureState({ source: "nw-boroughs", id: hoveredBorough.code }, { hover: false });
    hoveredBorough = b;
    if (b && checked("layer-boroughs")) map.setFeatureState({ source: "nw-boroughs", id: b.code }, { hover: true });
  }

  function dotTip(props) {
    let cats = {};
    try { cats = JSON.parse(props.cats || "{}"); } catch (_) { cats = {}; }
    const rest = Number(props.count) - Number(props.typeCount);
    return `<span class="dot-type" style="--c:${props.color}">${props.label} ×${props.typeCount}</span>
      <strong>${props.street}</strong>${rest ? `<br>${fmt(Number(props.count))} crimes recorded here<ul style="margin:4px 0 0;padding-left:16px">${breakdown(cats, 4)}</ul>` : ""}`;
  }

  let lastMove = 0;
  map.on("mousemove", (e) => {
    if (!ready) return;
    const now = performance.now();
    if (now - lastMove < 40) return;
    lastMove = now;
    const routeLayers = ["nw-route-other", "nw-route-hit"].filter((id) => map.getLayer(id));
    const routeHit = routeLayers.length ? map.queryRenderedFeatures(e.point, { layers: routeLayers }) : [];
    if (routeHit.length) {
      highlightBorough(null);
      showTip(e.lngLat, routeHit[0].properties.label || "Walking route");
      map.getCanvas().style.cursor = "pointer";
      return;
    }
    const ringHit = map.getLayer("nw-rings") ? map.queryRenderedFeatures(e.point, { layers: ["nw-rings"] }) : [];
    if (ringHit.length && ringHit[0].properties.html) {
      showTip(e.lngLat, ringHit[0].properties.html);
      map.getCanvas().style.cursor = "pointer";
      return;
    }
    const hotHit = map.getLayer("nw-hotspots") && checked("layer-hotspots")
      ? map.queryRenderedFeatures(e.point, { layers: ["nw-hotspots"] })
      : [];
    if (hotHit.length && hotHit[0].properties.html) {
      showTip(e.lngLat, hotHit[0].properties.html);
      map.getCanvas().style.cursor = "pointer";
      return;
    }
    map.getCanvas().style.cursor = "";
    if (map.getZoom() > BOROUGH_CLICK_MAX_ZOOM) {
      highlightBorough(null);
      const dotHit = checked("layer-dots") && map.getLayer("nw-dots")
        ? map.queryRenderedFeatures(e.point, { layers: ["nw-dots"] })
        : [];
      if (!dotHit.length) { hideTip(); return; }
      showTip(e.lngLat, dotTip(dotHit[0].properties));
      return;
    }
    const b = boroughAt(e.lngLat);
    highlightBorough(b);
    if (!b) { hideTip(); return; }
    let html = `<strong>${b.name}</strong> · ${fmt(boroughTotal(b))} crimes`;
    if (state.hexes) {
      const [x, y] = project(e.lngLat.lat, e.lngLat.lng);
      const [q, r] = hexAt(x, y, state.hexes.size);
      const bin = state.hexes.bins.get(q + "," + r);
      const area = state.hexes.areaKm2.toFixed(state.hexes.areaKm2 < 1 ? 2 : 1);
      html += bin
        ? `<br>${fmt(bin.count)} in this ${area} km² area, mostly ${catLabel(Object.entries(bin.cats).sort((a, c) => c[1] - a[1])[0][0]).toLowerCase()}`
        : `<br>No recorded crime in this ${area} km² area`;
    }
    showTip(e.lngLat, html);
  });
  el.addEventListener("mouseleave", () => { hideTip(); highlightBorough(null); });

  const twist = { id: null, last: 0, start: 0, sum: 0, moved: false, swallow: false };
  function pointerAngle(e) {
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    return { deg: (Math.atan2(y, x) * 180) / Math.PI, r: Math.hypot(x, y) };
  }
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" || e.button !== 0 || !e.shiftKey) return;
    if (e.target.closest(".nw-map-controls, .maplibregl-ctrl, .maplibregl-popup, .nw-pin, .nw-report")) return;
    map.dragPan.disable();
    Object.assign(twist, { id: e.pointerId, last: pointerAngle(e).deg, start: map.getBearing(), sum: 0, moved: false });
    el.setPointerCapture(e.pointerId);
    el.classList.add("is-rotating");
    hideTip();
    e.preventDefault();
  });
  el.addEventListener("pointermove", (e) => {
    if (e.pointerId !== twist.id) return;
    const a = pointerAngle(e);
    if (a.r < 24) { twist.last = a.deg; return; }
    twist.sum += ((a.deg - twist.last + 540) % 360) - 180;
    twist.last = a.deg;
    if (Math.abs(twist.sum) > 1) twist.moved = true;
    map.setBearing(twist.start + twist.sum);
  });
  const endTwist = (e) => {
    if (e.pointerId !== twist.id) return;
    twist.id = null;
    el.classList.remove("is-rotating");
    map.dragPan.enable();
    if (!twist.moved) return;
    twist.swallow = true;
    setTimeout(() => { twist.swallow = false; });
  };
  el.addEventListener("pointerup", endTwist);
  el.addEventListener("pointercancel", endTwist);
  el.addEventListener("click", (e) => {
    if (!twist.swallow) return;
    twist.swallow = false;
    e.stopPropagation();
  }, true);
  el.addEventListener("contextmenu", (e) => e.preventDefault());

  function refresh() {
    aggregate();
    renderRanking();
    if (!ready) return;
    syncCrimeSource();
    syncZoomLayers();
    drawHotspots();
    if (state.routes.length) {
      state.routes.forEach(scoreRoute);
      state.selected = pickIndex(state.mode);
      renderRoutes(false);
    }
  }
  map.on("zoomend", syncZoomLayers);

  function buildCategoryList() {
    const counts = CRIME_TYPES.map(() => 0);
    for (const loc of locations) for (const cat in loc.cats) counts[typeIndex[cat]] += loc.cats[cat];
    const max = Math.max(...counts);
    document.getElementById("categories").innerHTML = CRIME_TYPES.map((t, i) => `
      <li><label title="Scoring weights: ${t.cats.map((c) => `${catLabel(c)} ${catWeight(c).toFixed(1)}`).join(", ")}">
        <input type="checkbox" value="${t.id}" ${t.cats.some((c) => state.enabled.has(c)) ? "checked" : ""}>
        <span class="cat-name"><span><i class="swatch" style="--c:${t.color}"></i>${t.label}</span><span class="cat-bar" style="--c:${t.color};width:${Math.max(4, (counts[i] / max) * 100)}%"></span></span>
        <span class="cat-count">${fmt(counts[i])}<small>${t.color}</small></span>
      </label></li>`).join("");
    document.getElementById("legend-types").innerHTML = CRIME_TYPES.map((t) => `
      <li><i class="swatch" style="--c:${t.color}"></i><span>${t.label}</span><code>${t.color}</code></li>`).join("");
    updateToggleAll();
  }
  function updateToggleAll() {
    document.getElementById("cat-toggle-all").textContent = state.enabled.size ? "None" : "All";
  }
  document.getElementById("categories").addEventListener("change", (e) => {
    const t = CRIME_TYPES.find((x) => x.id === e.target.value);
    t.cats.forEach((c) => (e.target.checked ? state.enabled.add(c) : state.enabled.delete(c)));
    updateToggleAll();
    refresh();
  });
  document.getElementById("cat-toggle-all").addEventListener("click", () => {
    const all = state.enabled.size === 0;
    state.enabled = new Set(all ? LD.categories : []);
    document.querySelectorAll("#categories input").forEach((i) => { i.checked = all; });
    updateToggleAll();
    refresh();
  });

  ["layer-areas", "layer-boroughs", "layer-heat", "layer-dots"].forEach((id) => {
    document.getElementById(id).addEventListener("change", syncZoomLayers);
  });
  document.getElementById("layer-hotspots").addEventListener("change", (e) => {
    document.getElementById("hotspot-controls").hidden = !e.target.checked;
    drawHotspots();
  });
  const eps = document.getElementById("eps");
  const minw = document.getElementById("minw");
  const onHotspotParams = () => {
    state.eps = +eps.value;
    state.minw = +minw.value;
    document.getElementById("eps-out").textContent = `${state.eps} m`;
    document.getElementById("minw-out").textContent = String(state.minw);
    drawHotspots();
  };
  eps.addEventListener("input", onHotspotParams);
  minw.addEventListener("input", onHotspotParams);

  function makePin(color) {
    const node = document.createElement("div");
    node.className = "nw-pin";
    node.innerHTML = `<span style="--pin:${color}"></span>`;
    return node;
  }
  const markers = {
    from: new maplibregl.Marker({ element: makePin(cssVar("--text") || "#E5EBF2"), draggable: true, anchor: "bottom", offset: [0, 6] }),
    to: new maplibregl.Marker({ element: makePin(ACCENT), draggable: true, anchor: "bottom", offset: [0, 6] }),
  };
  markers.from.on("dragend", () => {
    placeEpoch.from += 1;
    unresolved.from = "";
    clearHint("from");
    const ll = markers.from.getLngLat();
    state.from = { latlng: { lat: ll.lat, lng: ll.lng }, name: null };
    updateFields();
    plan();
  });
  markers.to.on("dragend", () => {
    placeEpoch.to += 1;
    unresolved.to = "";
    clearHint("to");
    const ll = markers.to.getLngLat();
    state.to = { latlng: { lat: ll.lat, lng: ll.lng }, name: null };
    updateFields();
    plan();
  });

  function nearestStreet(latlng) {
    const [x, y] = project(latlng.lat, latlng.lng);
    let best = null;
    let bestD = 150;
    for (const loc of locations) {
      if (Math.abs(loc.x - x) > bestD || Math.abs(loc.y - y) > bestD || !STREETISH.test(loc.street)) continue;
      const d = Math.hypot(loc.x - x, loc.y - y);
      if (d < bestD) { bestD = d; best = loc.street; }
    }
    return best ? `Near ${best}` : `${latlng.lat.toFixed(4)}, ${latlng.lng.toFixed(4)}`;
  }

  function updateHint() {
    const hint = document.getElementById("map-hint");
    const z = map.getZoom();
    if (reportPick) {
      hint.textContent = "Click the map to place an approximate report";
      hint.classList.remove("hidden");
      return;
    }
    if (state.from && state.to) {
      hint.textContent = "Drag the pins to adjust, or click to start again";
    } else if (state.from) {
      hint.textContent = "Now click or search for a destination";
    } else if (state.to) {
      hint.textContent = "Now click or search for a start";
    } else if (z <= BOROUGH_CLICK_MAX_ZOOM) {
      hint.textContent = "Click a borough for its numbers, or search for a place to start";
    } else {
      hint.textContent = "Click the map to set a start point";
    }
    hint.classList.toggle("hidden", Boolean(state.from && state.to && state.routes.length));
  }

  const inputs = { from: document.getElementById("from-input"), to: document.getElementById("to-input") };
  const resolving = { from: false, to: false };
  const unresolved = { from: "", to: "" };
  const placeEpoch = { from: 0, to: 0 };

  function placeMarker(end) {
    const marker = markers[end];
    const point = state[end];
    if (!point) { marker.remove(); return; }
    marker.setLngLat([point.latlng.lng, point.latlng.lat]).addTo(map);
  }

  function updateFields() {
    for (const end of ["from", "to"]) {
      if (document.activeElement === inputs[end]) continue;
      if (resolving[end]) continue;
      if (unresolved[end] && inputs[end].value.trim() === unresolved[end]) continue;
      const point = state[end];
      inputs[end].value = point ? (point.name || nearestStreet(point.latlng)) : "";
    }
    document.getElementById("route-clear").hidden = !state.from && !state.to;
    placeMarker("from");
    placeMarker("to");
    updateHint();
  }

  function clearRouteGraphics() {
    if (!ready) return;
    source("nw-routes").setData(emptyFC());
    source("nw-rings").setData(emptyFC());
    map.__nwRouteCount = 0;
    map.__nwOtherCount = 0;
  }

  function clearRoutes() {
    if (state.request) {
      const pending = state.request;
      state.request = null;
      pending.abort();
    }
    state.routes = [];
    state.selected = -1;
    pendingFit = false;
    clearRouteGraphics();
    document.getElementById("route-results").innerHTML = "";
    const warn = document.getElementById("route-street-warn");
    if (warn) { warn.hidden = true; warn.textContent = ""; }
    document.querySelectorAll("#presets .chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
    syncRouteLegend();
    notifyRoutes();
    syncCrimePresence();
  }

  function clearRoute() {
    placeEpoch.from += 1;
    placeEpoch.to += 1;
    unresolved.from = "";
    unresolved.to = "";
    clearHint("from");
    clearHint("to");
    clearRoutes();
    state.from = null;
    state.to = null;
    updateFields();
  }
  document.getElementById("route-clear").addEventListener("click", clearRoute);

  function setEnd(end, point, { pan = true } = {}) {
    placeEpoch[end] += 1;
    unresolved[end] = "";
    clearHint(end);
    state[end] = point;
    if (state.from && state.to) {
      document.querySelectorAll("#presets .chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
      updateFields();
      plan();
      return;
    }
    clearRoutes();
    updateFields();
    if (point && pan) map.setView(point.latlng, Math.max(map.getZoom(), 15));
  }

  map.on("click", (e) => {
    if (!ready || twist.swallow) return;
    const routeHit = map.getLayer("nw-route-hit") ? map.queryRenderedFeatures(e.point, { layers: ["nw-route-hit", "nw-route-other"] }) : [];
    if (routeHit.length) {
      selectRoute(Number(routeHit[0].properties.index));
      return;
    }
    if (reportPick) {
      const place = reportPick;
      reportPick = null;
      map.getContainer().classList.remove("is-reporting");
      place(e.lngLat);
      updateHint();
      return;
    }
    const halfway = Boolean(state.from) !== Boolean(state.to);
    if (map.getZoom() <= BOROUGH_CLICK_MAX_ZOOM && !halfway) {
      const b = boroughAt(e.lngLat);
      if (b) openPopup(e.lngLat, boroughCard(b));
      return;
    }
    const point = { latlng: { lat: e.lngLat.lat, lng: e.lngLat.lng }, name: null };
    if (state.from && state.to) {
      clearRoute();
      setEnd("from", point, { pan: false });
    } else {
      setEnd(state.from ? "to" : "from", point, { pan: false });
    }
  });

  document.getElementById("swap").addEventListener("click", () => {
    const { from, to } = state;
    state.to = from;
    setEnd("from", to, { pan: false });
  });

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const suggestionsEl = document.getElementById("suggestions");
  const search = {
    end: null,
    query: "",
    results: [],
    active: -1,
    timer: 0,
    controller: null,
    flight: null,
    seq: 0,
    liveSeq: 0,
    unavailable: false,
    picked: null,
    escape: null,
  };
  const MISSING_PLACE = "Couldn’t find that place.";
  const SEARCH_DOWN = "Search isn’t available right now. You can still click the map.";

  function clearHint(end) {
    const hint = document.getElementById(`${end}-hint`);
    if (!hint) return;
    hint.hidden = true;
    hint.textContent = "";
    inputs[end].removeAttribute("aria-describedby");
  }

  function showHint(end, message) {
    const hint = document.getElementById(`${end}-hint`);
    if (!hint) return;
    hint.hidden = false;
    hint.textContent = message;
    inputs[end].setAttribute("aria-describedby", hint.id);
  }

  function fieldLabel(end) {
    const point = state[end];
    if (!point) return "";
    return point.name || nearestStreet(point.latlng) || "";
  }

  function hideSuggestions() {
    suggestionsEl.hidden = true;
    suggestionsEl.innerHTML = "";
    Object.values(inputs).forEach((input) => {
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    });
  }

  function closeSuggestions() {
    clearTimeout(search.timer);
    search.timer = 0;
    search.seq += 1;
    search.liveSeq = search.seq;
    if (search.controller) search.controller.abort();
    search.controller = null;
    search.end = null;
    search.query = "";
    search.results = [];
    search.active = -1;
    hideSuggestions();
  }

  function rememberResults(end, query, results, unavailable) {
    search.end = end;
    search.query = query;
    search.results = results;
    search.active = results.length ? 0 : -1;
    search.unavailable = unavailable;
  }

  function showSuggestions(end, note) {
    const results = search.results;
    suggestionsEl.innerHTML = results.length
      ? results.map((r, i) => `
        <li role="option" id="place-${i}" data-i="${i}" aria-selected="${i === 0}">
          <span class="pin-dot pin-${end}"></span>
          <span><strong>${esc(r.main)}</strong>${r.detail ? `<small>${esc(r.detail)}</small>` : ""}</span>
        </li>`).join("")
      : `<li class="empty">${note}</li>`;
    suggestionsEl.hidden = false;
    inputs[end].setAttribute("aria-expanded", "true");
    if (results.length) inputs[end].setAttribute("aria-activedescendant", "place-0");
    else inputs[end].removeAttribute("aria-activedescendant");
  }

  async function runSearch(end, q) {
    const seq = ++search.seq;
    search.liveSeq = seq;
    clearTimeout(search.timer);
    search.timer = 0;
    if (search.controller) search.controller.abort();
    const controller = new AbortController();
    search.controller = controller;
    let helpers = null;
    try {
      helpers = await nwDataReady;
    } catch (err) {
      helpers = null;
    }
    if (seq !== search.seq) return null;
    if (!helpers || typeof helpers.londonPhotonUrl !== "function" || typeof helpers.placesFromPhoton !== "function") {
      rememberResults(end, q, [], true);
      if (document.activeElement === inputs[end]) showSuggestions(end, SEARCH_DOWN);
      return { results: [], unavailable: true };
    }
    try {
      const res = await fetch(helpers.londonPhotonUrl(q), { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (seq !== search.seq) return null;
      const results = helpers.placesFromPhoton(data).map((place) => ({
        main: place.main,
        detail: place.detail,
        latlng: { lat: place.lat, lng: place.lng },
      }));
      rememberResults(end, q, results, false);
      if (document.activeElement === inputs[end]) showSuggestions(end, "No places found in London");
      return { results, unavailable: false };
    } catch (err) {
      if (seq !== search.seq || controller.signal.aborted) return null;
      rememberResults(end, q, [], true);
      if (document.activeElement === inputs[end]) showSuggestions(end, SEARCH_DOWN);
      return { results: [], unavailable: true };
    } finally {
      if (search.controller === controller) search.controller = null;
    }
  }

  function ensureSearch(end, q) {
    if (search.flight && search.flight.end === end && search.flight.query === q && search.flight.seq === search.liveSeq) {
      return search.flight.promise;
    }
    const promise = runSearch(end, q);
    const flight = { end, query: q, promise, seq: search.liveSeq };
    search.flight = flight;
    promise.finally(() => {
      if (search.flight === flight) search.flight = null;
    });
    return promise;
  }

  function choose(i) {
    const end = search.end;
    const picked = search.results[i];
    if (!picked || !end) return;
    search.picked = end;
    unresolved[end] = "";
    clearHint(end);
    inputs[end].value = picked.main;
    hideSuggestions();
    const current = state[end];
    const same = current
      && current.name === picked.main
      && Math.abs(current.latlng.lat - picked.latlng.lat) < 1e-5
      && Math.abs(current.latlng.lng - picked.latlng.lng) < 1e-5;
    if (document.activeElement === inputs[end]) inputs[end].blur();
    else search.picked = null;
    if (!same) setEnd(end, { latlng: picked.latlng, name: picked.main });
  }

  function missPlace(end, typed, unavailable) {
    unresolved[end] = typed;
    hideSuggestions();
    showHint(end, unavailable ? SEARCH_DOWN : MISSING_PLACE);
  }

  async function acceptPlace(end, reason) {
    const input = inputs[end];
    const typed = input.value.trim();
    const epoch = placeEpoch[end];
    resolving[end] = true;
    try {
      if (!typed) {
        hideSuggestions();
        clearHint(end);
        unresolved[end] = "";
        if (state[end]) setEnd(end, null);
        return;
      }
      if (typed === fieldLabel(end)) {
        closeSuggestions();
        clearHint(end);
        unresolved[end] = "";
        return;
      }
      if (typed.length < 2) {
        if (reason === "blur") missPlace(end, typed, false);
        return;
      }
      const settled = search.end === end && search.query === typed && !search.timer && !search.controller;
      if (settled && search.results.length) {
        if (placeEpoch[end] !== epoch) return;
        choose(reason === "blur" ? 0 : Math.max(0, search.active));
        return;
      }
      clearTimeout(search.timer);
      search.timer = 0;
      const found = await ensureSearch(end, typed);
      if (!found || placeEpoch[end] !== epoch) return;
      if (reason === "blur" && document.activeElement === input) return;
      if (input.value.trim() !== typed) return;
      if (found.results.length) {
        choose(reason === "blur" ? 0 : Math.max(0, search.active));
        return;
      }
      missPlace(end, typed, found.unavailable);
    } finally {
      resolving[end] = false;
    }
  }

  for (const end of ["from", "to"]) {
    const input = inputs[end];
    input.addEventListener("input", () => {
      clearHint(end);
      unresolved[end] = "";
      clearTimeout(search.timer);
      search.timer = 0;
      search.seq += 1;
      search.liveSeq = search.seq;
      if (search.controller) search.controller.abort();
      search.controller = null;
      search.results = [];
      search.active = -1;
      search.end = null;
      search.query = "";
      const q = input.value.trim();
      if (q.length < 2) {
        hideSuggestions();
        return;
      }
      search.timer = setTimeout(() => {
        search.timer = 0;
        ensureSearch(end, q);
      }, 250);
    });
    input.addEventListener("keydown", (e) => {
      const n = search.results.length;
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n && search.end === end) {
        e.preventDefault();
        search.active = (search.active + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        suggestionsEl.querySelectorAll("[data-i]").forEach((li) => li.setAttribute("aria-selected", String(+li.dataset.i === search.active)));
        input.setAttribute("aria-activedescendant", `place-${search.active}`);
      } else if (e.key === "Enter") {
        e.preventDefault();
        acceptPlace(end, "enter");
      } else if (e.key === "Escape") {
        search.escape = end;
        closeSuggestions();
        input.blur();
      }
    });
    input.addEventListener("blur", () => {
      resolving[end] = true;
      setTimeout(() => {
        if (document.activeElement === input) {
          resolving[end] = false;
          return;
        }
        if (search.picked === end) {
          search.picked = null;
          resolving[end] = false;
          return;
        }
        if (search.escape === end) {
          search.escape = null;
          resolving[end] = false;
          unresolved[end] = "";
          clearHint(end);
          updateFields();
          return;
        }
        acceptPlace(end, "blur");
      }, 120);
    });
  }
  suggestionsEl.addEventListener("mousedown", (e) => {
    const li = e.target.closest("[data-i]");
    if (!li) return;
    e.preventDefault();
    choose(+li.dataset.i);
  });

  const presetsEl = document.getElementById("presets");
  presetsEl.innerHTML = PRESETS.map((p, i) => `<button class="chip" data-preset="${i}" aria-pressed="false">${p.label}</button>`).join("");
  presetsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-preset]");
    if (!btn) return;
    const p = PRESETS[+btn.dataset.preset];
    clearRoute();
    btn.setAttribute("aria-pressed", "true");
    state.from = { latlng: { lat: p.from[0], lng: p.from[1] }, name: p.from[2] };
    state.to = { latlng: { lat: p.to[0], lng: p.to[1] }, name: p.to[2] };
    updateFields();
    const lats = [p.from[0], p.to[0]];
    const lngs = [p.from[1], p.to[1]];
    fitTo([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { gap: 80, maxZoom: 16 });
    plan();
  });

  function haversine(a, b) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b[1] - a[1]);
    const dLng = toRad(b[0] - a[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function removeBacktracks(coords) {
    const out = [];
    const seen = new Map();
    for (const c of coords) {
      const key = c[0].toFixed(5) + "," + c[1].toFixed(5);
      if (seen.has(key)) {
        const idx = seen.get(key);
        for (let k = idx + 1; k < out.length; k++) {
          seen.delete(out[k][0].toFixed(5) + "," + out[k][1].toFixed(5));
        }
        out.length = idx + 1;
        continue;
      }
      seen.set(key, out.length);
      out.push(c);
    }
    return out;
  }

  function toRoute(osrm) {
    const coords = removeBacktracks(osrm.geometry.coordinates);
    let distance = 0;
    for (let i = 0; i < coords.length - 1; i++) distance += haversine(coords[i], coords[i + 1]);
    const pace = osrm.duration / Math.max(osrm.distance, 1);
    const stepNames = [];
    for (const leg of osrm.legs || []) {
      for (const step of leg.steps || []) {
        if (step.name) stepNames.push(step.name);
      }
    }
    return { coords, distance, duration: distance * pace, stepNames };
  }

  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }
  function lineDist(px, py, line) {
    let best = Infinity;
    for (let i = 0; i < line.length - 1; i++) {
      const d = segDist(px, py, line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]);
      if (d < best) best = d;
    }
    return best;
  }

  function similarity(a, b) {
    const lineB = b.coords.map(([lng, lat]) => project(lat, lng));
    const sample = a.coords.filter((_, i) => i % 3 === 0);
    const close = sample.filter(([lng, lat]) => {
      const [x, y] = project(lat, lng);
      return lineDist(x, y, lineB) < 15;
    }).length;
    return close / sample.length;
  }

  function sameRoute(a, b) {
    if (Math.abs(a.distance - b.distance) <= 0.03 * Math.max(a.distance, b.distance) && a.incidents === b.incidents) return true;
    return similarity(a, b) > 0.88 && similarity(b, a) > 0.88;
  }

  async function plan() {
    if (!state.from || !state.to) return;
    if (state.request) state.request.abort();
    const controller = new AbortController();
    state.request = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);

    const results = document.getElementById("route-results");
    results.innerHTML = `<p class="route-status">Finding walking routes…</p>`;
    const warn = document.getElementById("route-street-warn");
    if (warn) { warn.hidden = true; warn.textContent = ""; }
    state.routes = [];
    state.selected = -1;
    clearRouteGraphics();
    syncRouteLegend();
    notifyRoutes();
    syncCrimePresence();

    const a = state.from.latlng;
    const b = state.to.latlng;
    const [ax, ay] = project(a.lat, a.lng);
    const [bx, by] = project(b.lat, b.lng);
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    const off = Math.min(600, Math.max(120, len * 0.28));
    const vias = [off, -off].map((o) => unproject((ax + bx) / 2 + nx * o, (ay + by) / 2 + ny * o));

    const q = "?overview=full&geometries=geojson&steps=true";
    const urls = [
      `${ROUTER}${a.lng},${a.lat};${b.lng},${b.lat}${q}&alternatives=3`,
      ...vias.map((v) => `${ROUTER}${a.lng},${a.lat};${v.lng},${v.lat};${b.lng},${b.lat}${q}`),
    ];

    try {
      const settled = await Promise.allSettled(urls.map((u) =>
        fetch(u, { signal: controller.signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))));
      if (state.request !== controller) return;

      const candidates = [];
      settled.forEach((s, i) => {
        if (s.status !== "fulfilled" || s.value.code !== "Ok") return;
        const list = i === 0 ? s.value.routes : s.value.routes.slice(0, 1);
        list.forEach((r) => candidates.push(toRoute(r)));
      });
      if (!candidates.length) throw new Error("No route found");

      const shortest = Math.min(...candidates.map((r) => r.distance));
      const unique = [];
      candidates
        .filter((r) => r.distance <= shortest * 1.6)
        .sort((x, y) => x.duration - y.duration)
        .forEach((r) => {
          scoreRoute(r);
          if (!unique.some((u) => sameRoute(r, u))) unique.push(r);
        });

      const helpers = await nwDataReady.catch(() => null);
      if (state.request !== controller) return;
      const pick = helpers && typeof helpers.pickFastestAndSafest === "function"
        ? helpers.pickFastestAndSafest
        : pickFastestAndSafest;
      let picked = pick(unique);
      if (picked.length === 2 && sameRoute(picked[0], picked[1])) picked = [picked[0]];
      if (!picked.length) throw new Error("No route found");
      state.routes = picked.slice(0, 2);
      nameRoutes();
      state.selected = pickIndex(state.mode);
      renderRoutes(true);
    } catch (err) {
      if (state.request !== controller) return;
      results.innerHTML = `<p class="route-status warn">${controller.signal.aborted ? "The routing service took too long to answer." : "Couldn’t reach the routing service."} Try again in a moment.</p>`;
    } finally {
      clearTimeout(timeout);
      if (state.request === controller) state.request = null;
      updateFields();
    }
  }

  function scoreRoute(route) {
    const line = route.coords.map(([lng, lat]) => project(lat, lng));
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const [x, y] of line) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const near = [];
    let exposure = 0;
    let incidents = 0;
    for (const p of state.points) {
      if (p.x < minX - BUFFER_M || p.x > maxX + BUFFER_M || p.y < minY - BUFFER_M || p.y > maxY + BUFFER_M) continue;
      if (lineDist(p.x, p.y, line) <= BUFFER_M) {
        near.push(p);
        exposure += p.weight;
        incidents += p.count;
      }
    }
    const perKm = exposure / Math.max(route.distance / 1000, 0.1);
    route.near = near;
    route.exposure = exposure;
    route.incidents = incidents;
    route.safety = Math.round(100 * Math.exp(-perKm / SCORE_REF));
  }

  function nameRoutes() {
    const used = new Set();
    state.routes.forEach((r) => {
      const tally = {};
      r.near.forEach((p) => { if (STREETISH.test(p.street)) tally[p.street] = (tally[p.street] || 0) + p.count; });
      const pick = Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([s]) => s).find((s) => !used.has(s));
      if (pick) used.add(pick);
      r.name = pick ? `Via ${pick}` : "Walking route";
    });
  }

  function pickIndex(mode) {
    const rs = state.routes;
    if (!rs.length) return -1;
    const argmin = (f) => rs.reduce((best, r, i) => (f(r) < f(rs[best]) ? i : best), 0);
    if (mode === "fastest") return argmin((r) => r.duration);
    return argmin((r) => r.exposure + r.duration / 1e6);
  }

  function pickFastestAndSafest(routes) {
    if (!Array.isArray(routes) || !routes.length) return [];
    const list = routes.filter((route) => route && Number.isFinite(Number(route.duration)));
    if (!list.length) return [];
    const best = (score) => list.reduce((winner, route, index) => (
      score(route) < score(list[winner]) ? index : winner
    ), 0);
    const fastest = best((route) => Number(route.duration));
    const safest = best((route) => (Number(route.exposure) || 0) + Number(route.duration) / 1e6);
    if (fastest === safest) return [list[fastest]];
    return [list[fastest], list[safest]];
  }

  function roleTags(i) {
    const tags = [];
    if (pickIndex("fastest") === i) tags.push("fastest");
    if (pickIndex("safest") === i) tags.push("safest");
    return tags;
  }

  function roleLabel(i) {
    const names = roleTags(i).map((tag) => (tag === "fastest" ? "Fastest" : "Safest"));
    return names.join(" · ") || "Walking route";
  }

  function syncRouteLegend() {
    const row = document.getElementById("legend-other");
    const label = document.getElementById("legend-other-label");
    if (!row || !label) return;
    if (state.routes.length > 1 && state.selected >= 0) {
      const other = state.routes.findIndex((_, index) => index !== state.selected);
      label.textContent = roleLabel(other);
      row.hidden = false;
      return;
    }
    if (!state.routes.length) {
      label.textContent = "Fastest / Safest";
      row.hidden = false;
      return;
    }
    row.hidden = true;
  }

  function routeBounds(rs) {
    let w = 180; let s = 90; let e = -180; let n = -90;
    for (const r of rs) {
      for (const [lng, lat] of r.coords) {
        if (lng < w) w = lng; if (lng > e) e = lng;
        if (lat < s) s = lat; if (lat > n) n = lat;
      }
    }
    return [[w, s], [e, n]];
  }

  function drawRouteLayers(fit) {
    if (!ready) {
      if (fit) pendingFit = true;
      return;
    }
    const rs = state.routes;
    if (!rs.length) {
      clearRouteGraphics();
      return;
    }
    const features = rs.map((r, i) => ({
      type: "Feature",
      properties: { kind: i === state.selected ? "chosen" : "other", index: i, label: roleLabel(i) },
      geometry: { type: "LineString", coordinates: r.coords },
    }));
    source("nw-routes").setData({ type: "FeatureCollection", features });
    const sel = rs[state.selected];
    source("nw-rings").setData({
      type: "FeatureCollection",
      features: (sel?.near || []).map((p) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        properties: {
          count: p.count,
          html: `<strong>${p.street}</strong><br>${p.count} incident${p.count === 1 ? "" : "s"}<ul style="margin:4px 0 0;padding-left:16px">${breakdown(p.cats, 3)}</ul>`,
        },
      })),
    });
    map.__nwRouteCount = features.length;
    map.__nwOtherCount = features.filter((f) => f.properties.kind === "other").length;
    map.__nwChosenCoords = (features.find((f) => f.properties.kind === "chosen") || features[0]).geometry.coordinates;
    if (fit || pendingFit) {
      pendingFit = false;
      fitTo(routeBounds(rs), { gap: 60, maxZoom: 16.3 });
    }
  }

  function renderRoutes(fit) {
    const rs = state.routes;
    if (!rs.length) {
      syncRouteLegend();
      notifyRoutes();
      drawRouteLayers(false);
      syncCrimePresence();
      return;
    }
    if (fit) pendingFit = true;
    drawRouteLayers(fit);
    const results = document.getElementById("route-results");
    const cards = rs.map((r, i) => `
      <button class="route-card" data-route="${i}" aria-pressed="${i === state.selected}">
        <span class="route-card-top"><span class="route-tags">${roleTags(i).map((t) => `<span class="tag tag-${t}">${t === "fastest" ? "Fastest" : "Safest"}</span>`).join("")}</span><strong>${esc(r.name)}</strong></span>
        <span class="route-stats">
          <span><small>Distance</small><b>${(r.distance / 1000).toFixed(1)}<i>km</i></b></span>
          <span><small>Walk</small><b>${Math.max(1, Math.round(r.duration / 60))}<i>min</i></b></span>
          <span><small>Incidents</small><b>${r.incidents}<i>≤${BUFFER_M} m</i></b></span>
          <span class="route-safety"><small>Safety</small><b>${r.safety}<i>/100</i></b></span>
        </span>
        <span class="score-bar" title="Safety score ${r.safety}/100"><span style="width:${r.safety}%"></span></span>
      </button>`).join("");
    const notes = [];
    if (rs.length === 1) notes.push(`<p class="route-status">Only one sensible walking route here, so every mode picks it.</p>`);
    if (!boroughAt(state.from.latlng) || !boroughAt(state.to.latlng)) {
      notes.push(`<p class="route-status warn">Part of this walk is outside London’s 33 boroughs, so crime there isn’t counted.</p>`);
    }
    if (!state.enabled.size) notes.push(`<p class="route-status warn">Every category is unticked, so nothing is being scored.</p>`);
    results.innerHTML = `<p class="route-status">Route found. We've got your back.</p>` + cards + notes.join("");
    updateRouteStreetWarn(rs[state.selected]);
    syncRouteLegend();
    notifyRoutes();
    syncCrimePresence();
  }

  function selectRoute(i) {
    if (!state.routes[i]) return;
    state.selected = i;
    const fastest = pickIndex("fastest");
    const safest = pickIndex("safest");
    if (fastest !== safest) state.mode = i === fastest ? "fastest" : "safest";
    document.querySelectorAll(".modes [data-mode]").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.mode === state.mode));
    });
    renderRoutes(false);
  }
  document.getElementById("route-results").addEventListener("click", (e) => {
    const card = e.target.closest("[data-route]");
    if (card) selectRoute(+card.dataset.route);
  });

  document.querySelectorAll(".modes [data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mode = btn.dataset.mode === "fastest" ? "fastest" : "safest";
      document.querySelectorAll(".modes [data-mode]").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
      if (state.routes.length) {
        state.selected = pickIndex(state.mode);
        renderRoutes(false);
      }
    });
  });

  const streetKey = (name) => String(name || "").replace(/^On or near\s+/i, "").replace(/\s+/g, " ").trim().toLowerCase();
  const darkest = { streets: [], highlight: null };

  function updateRouteStreetWarn(route) {
    const warn = document.getElementById("route-street-warn");
    if (!warn) return;
    const hit = routeDarkestHit(route);
    if (!hit) {
      warn.hidden = true;
      warn.textContent = "";
      return;
    }
    warn.hidden = false;
    warn.textContent = `This route passes ${hit.name}.`;
  }

  function routeDarkestHit(route) {
    if (!route || !darkest.streets.length) return null;
    const keys = new Set((route.stepNames || []).map(streetKey).filter(Boolean));
    if (keys.size) {
      const named = darkest.streets
        .filter((s) => keys.has(streetKey(s.name)) || keys.has(streetKey(s.nameRaw)))
        .sort((a, b) => b.score - a.score);
      if (named[0]) return named[0];
    }
    const line = route.coords.map(([lng, lat]) => project(lat, lng));
    let best = null;
    let bestD = 100;
    for (const s of darkest.streets) {
      const d = lineDist(...project(s.lat, s.lng), line);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  function applyDarkest() {
    if (!ready) return;
    const street = darkest.highlight;
    source("nw-darkest").setData(!street ? emptyFC() : {
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        geometry: { type: "Point", coordinates: [street.lng, street.lat] },
        properties: {},
      }],
    });
  }

  function highlightDarkest(street) {
    darkest.highlight = street || null;
    applyDarkest();
    renderDarkestList();
    if (!street) return;
    const camera = {
      center: [street.lng, street.lat],
      zoom: 16,
      pitch: view3d ? PITCH_3D : 0,
      bearing: map.getBearing(),
    };
    if (reduceMotion) map.jumpTo(camera);
    else map.flyTo({ ...camera, duration: 750 });
  }

  function filteredDarkest() {
    const borough = document.getElementById("darkest-borough")?.value || "";
    const type = document.getElementById("darkest-type")?.value || "";
    let rows = darkest.streets;
    if (borough) rows = rows.filter((s) => s.borough === borough);
    if (type) rows = rows.filter((s) => (s.categories?.[type] || 0) > 0);
    const ranked = type
      ? [...rows].sort((a, b) => (b.categories[type] || 0) - (a.categories[type] || 0) || b.score - a.score)
      : [...rows].sort((a, b) => b.score - a.score || b.count - a.count);
    return ranked.slice(0, 10);
  }

  function escapeText(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function renderDarkestList() {
    const list = document.getElementById("darkest-list");
    const empty = document.getElementById("darkest-empty");
    if (!list) return;
    const rows = filteredDarkest();
    if (empty) empty.hidden = rows.length > 0;
    list.innerHTML = rows.map((s) => `
      <li>
        <button type="button" data-street="${encodeURIComponent(s.nameRaw)}" class="${darkest.highlight?.nameRaw === s.nameRaw ? "is-active" : ""}">
          <span class="darkest-name">
            <strong>${escapeText(s.name)}</strong>
            <small>${escapeText(s.borough || "London")} · ${escapeText(catLabel(s.topCategory))}</small>
          </span>
          <span class="darkest-count">${fmt(s.count)}</span>
        </button>
      </li>`).join("");
  }

  function bootDarkest(data) {
    const section = document.getElementById("darkest-streets");
    if (!data?.streets?.length) {
      if (section) section.hidden = true;
      return;
    }
    darkest.streets = data.streets;
    const boroughSel = document.getElementById("darkest-borough");
    const typeSel = document.getElementById("darkest-type");
    if (boroughSel) {
      const names = [...new Set(data.streets.map((s) => s.borough).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      boroughSel.innerHTML = `<option value="">All boroughs</option>` + names.map((n) => `<option value="${n}">${n}</option>`).join("");
    }
    if (typeSel) {
      const cats = [...new Set(data.streets.flatMap((s) => Object.keys(s.categories || {})))].sort((a, b) => catLabel(a).localeCompare(catLabel(b)));
      typeSel.innerHTML = `<option value="">All types</option>` + cats.map((c) => `<option value="${c}">${catLabel(c)}</option>`).join("");
    }
    boroughSel?.addEventListener("change", renderDarkestList);
    typeSel?.addEventListener("change", renderDarkestList);
    document.getElementById("darkest-list")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-street]");
      if (!btn) return;
      const raw = decodeURIComponent(btn.dataset.street);
      const street = darkest.streets.find((s) => s.nameRaw === raw);
      if (street) highlightDarkest(street);
    });
    renderDarkestList();
  }

  fetch("data/darkest-streets.json")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(bootDarkest)
    .catch(() => {
      const section = document.getElementById("darkest-streets");
      if (section) section.hidden = true;
    });

  const gi = { rects: [], on: false };
  function rectFeature(s, w, n, e, props = {}) {
    return {
      type: "Feature",
      properties: props,
      geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
    };
  }
  function applyGi() {
    if (!ready) return;
    source("nw-gi").setData(gi.on ? {
      type: "FeatureCollection",
      features: gi.rects.map(([s, w, n, e]) => rectFeature(s, w, n, e)),
    } : emptyFC());
    setVis("nw-gi", Boolean(gi.on && gi.rects.length));
  }
  window.NW_insightsMap = {
    flyToCell(south, westB, northB, eastB) {
      if (ready) source("nw-gi-focus").setData({ type: "FeatureCollection", features: [rectFeature(south, westB, northB, eastB)] });
      const camera = {
        center: [(westB + eastB) / 2, (south + northB) / 2],
        zoom: 16,
        pitch: view3d ? PITCH_3D : 0,
        bearing: map.getBearing(),
      };
      if (reduceMotion) map.jumpTo(camera);
      else map.flyTo({ ...camera, duration: 750 });
    },
    setHotCells(rects, on) {
      gi.rects = rects || [];
      gi.on = Boolean(on);
      applyGi();
    },
  };

  function notifyRoutes() {
    const snap = routeSnapshot();
    routeListeners.forEach((fn) => {
      try { fn(snap); } catch (err) { console.error(err); }
    });
  }

  function routeSnapshot() {
    const route = state.selected >= 0 ? state.routes[state.selected] : null;
    if (!route || !state.from || !state.to) return null;
    return {
      mode: state.mode,
      from: {
        lat: state.from.latlng.lat,
        lng: state.from.latlng.lng,
        name: state.from.name || inputs.from.value || "",
      },
      to: {
        lat: state.to.latlng.lat,
        lng: state.to.latlng.lng,
        name: state.to.name || inputs.to.value || "",
      },
      via: route.name || "",
      distance: route.distance,
      duration: route.duration,
      coords: route.coords,
    };
  }

  function placeLabel(lat, lng) {
    const borough = boroughAt({ lat, lng });
    return borough ? borough.name : "Greater London";
  }

  function showSavedWalk(row) {
    const feature = row?.route_geojson;
    const coords = feature?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) throw new Error("This saved walk has no path to draw.");
    const props = feature.properties || {};
    const from = props.from || {};
    const to = props.to || {};
    const fromLat = Number.isFinite(Number(from.lat)) ? Number(from.lat) : Number(coords[0][1]);
    const fromLng = Number.isFinite(Number(from.lng)) ? Number(from.lng) : Number(coords[0][0]);
    const toLat = Number.isFinite(Number(to.lat)) ? Number(to.lat) : Number(coords[coords.length - 1][1]);
    const toLng = Number.isFinite(Number(to.lng)) ? Number(to.lng) : Number(coords[coords.length - 1][0]);
    if (![fromLat, fromLng, toLat, toLng].every(Number.isFinite)) throw new Error("This saved walk has no path to draw.");
    if (reportPick) {
      reportPick = null;
      map.getContainer().classList.remove("is-reporting");
    }
    clearRoute();
    state.mode = row.route_mode === "fastest" ? "fastest" : "safest";
    document.querySelectorAll(".modes [data-mode]").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.mode === state.mode));
    });
    state.from = { latlng: { lat: fromLat, lng: fromLng }, name: from.name || null };
    state.to = { latlng: { lat: toLat, lng: toLng }, name: to.name || null };
    const route = {
      coords,
      distance: Number(row.distance_m) || 0,
      duration: Number(row.duration_s) || 0,
      stepNames: [],
      name: props.via || row.name || "Saved walk",
    };
    scoreRoute(route);
    state.routes = [route];
    state.selected = 0;
    updateFields();
    renderRoutes(true);
  }

  const routeListeners = new Set();
  window.NW_planner = {
    snapshot: routeSnapshot,
    subscribe(fn) {
      routeListeners.add(fn);
      try { fn(routeSnapshot()); } catch (err) { console.error(err); }
      return () => routeListeners.delete(fn);
    },
    showSavedWalk,
    placeLabel,
    armReportPick(fn) {
      reportPick = fn;
      if (popup) popup.remove();
      map.getContainer().classList.add("is-reporting");
      updateHint();
    },
    cancelReportPick() {
      if (!reportPick) return;
      reportPick = null;
      map.getContainer().classList.remove("is-reporting");
      updateHint();
    },
    isReporting() {
      return Boolean(reportPick);
    },
  };

  document.getElementById("london-month").textContent = monthLabel;
  document.getElementById("data-status").textContent =
    `${fmt(locations.reduce((s, l) => s + Object.values(l.cats).reduce((a, n) => a + n, 0), 0))} crimes recorded across London’s ${boroughs.length} boroughs in ${monthLabel}, from police.uk. Boundaries from the ONS.`;
  buildCategoryList();
  aggregate();
  renderRanking();
  updateFields();

  const startBearing = parseFloat(new URLSearchParams(location.search).get("bearing"));
  if (Number.isFinite(startBearing)) map.jumpTo({ bearing: startBearing, pitch: PITCH_3D });

  map.on("style.load", () => {
    if (ready) return;
    tintBasemap();
    applyNightLight();
    addSourcesAndLayers();
    ready = true;
    refresh();
    if (state.routes.length) renderRoutes(pendingFit);
    applyDarkest();
    applyGi();
    map.__nwReady = true;
    map.resize();
  });
})();
