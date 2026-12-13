/*
 * WP-GPX-Maps frontend: Google Maps track rendering plus Highcharts charts.
 * Vanilla ES2017, no dependencies besides Highcharts and the Google Maps JS API.
 */
(function () {
  "use strict";

  const SETTINGS = window.WPGPXMAPS_SETTINGS || {};
  const I18N = SETTINGS.i18n || {};
  const IMAGE_CONCURRENCY = 3;

  let googlePromise = null;
  let infoWindow = null;
  let ImageOverlay = null;

  // ------------------------------------------------------------------ helpers

  const byId = (id) => document.getElementById(id);

  const fmt = (value, dec) =>
    Number(value).toLocaleString(undefined, {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });

  const isNumber = (value) =>
    typeof value === "number" && Number.isFinite(value);

  const clear = (el) => {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  };

  /** Reads a CSS custom property of an element, with a fallback. */
  const cssVar = (el, name, fallback) => {
    const value = el
      ? window.getComputedStyle(el).getPropertyValue(name).trim()
      : "";
    return value || fallback;
  };

  const pad2 = (n) => String(n).padStart(2, "0");

  /** Decimal minutes (5.5) as m:ss (5:30). */
  function fmtPace(minutes) {
    const total = Math.round(minutes * 60);
    return `${Math.floor(total / 60)}:${pad2(total % 60)}`;
  }

  /** Seconds as hh:mm:ss. */
  function fmtDuration(seconds) {
    const s = Math.max(0, Math.round(seconds));
    return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
  }

  /** Approximate (equirectangular) squared distance; `cosLat` is cos(latitude) of the reference point. */
  function distance2(a, lat, lng, cosLat) {
    const dLat = a.lat - lat;
    const dLng = (a.lng - lng) * cosLat;
    return dLat * dLat + dLng * dLng;
  }

  function throttle(fn, wait) {
    let last = 0;
    return (...args) => {
      const now = Date.now();
      if (now - last >= wait) {
        last = now;
        fn(...args);
      }
    };
  }

  let colorContext = null;

  /** Resolves any CSS color to [r, g, b]. */
  function toRgb(color) {
    if (!colorContext) {
      colorContext = document.createElement("canvas").getContext("2d");
    }
    colorContext.fillStyle = "#3366cc";
    colorContext.fillStyle = String(color);
    const value = colorContext.fillStyle;
    if (value.startsWith("#")) {
      const n = parseInt(value.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const match = value.match(/\d+(\.\d+)?/g);
    return match ? match.slice(0, 3).map(Number) : [51, 102, 204];
  }

  function withAlpha(color, alpha) {
    const [r, g, b] = toRgb(color);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  /** Blends `from` towards red; alpha 0 keeps the base color. */
  function blendToRed(from, alpha) {
    const [r, g, b] = toRgb(from);
    const mix = (c, target) => Math.round(c + (target - c) * alpha);
    return `rgb(${mix(r, 255)},${mix(g, 0)},${mix(b, 0)})`;
  }

  // ------------------------------------------------------------ color scheme

  const STYLE_KEY = "wpgpxmaps_style";
  const styleListeners = new Set();
  const darkQuery = window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
  let manualStyle = "";
  let mediaBound = false;

  // Google's "night mode" sample style; only used without a Map ID.
  const DARK_MAP_STYLES = [
    { elementType: "geometry", stylers: [{ color: "#242f3e" }] },
    { elementType: "labels.text.stroke", stylers: [{ color: "#242f3e" }] },
    { elementType: "labels.text.fill", stylers: [{ color: "#746855" }] },
    {
      featureType: "administrative.locality",
      elementType: "labels.text.fill",
      stylers: [{ color: "#d59563" }],
    },
    {
      featureType: "poi",
      elementType: "labels.text.fill",
      stylers: [{ color: "#d59563" }],
    },
    {
      featureType: "poi.park",
      elementType: "geometry",
      stylers: [{ color: "#263c3f" }],
    },
    {
      featureType: "poi.park",
      elementType: "labels.text.fill",
      stylers: [{ color: "#6b9a76" }],
    },
    {
      featureType: "road",
      elementType: "geometry",
      stylers: [{ color: "#38414e" }],
    },
    {
      featureType: "road",
      elementType: "geometry.stroke",
      stylers: [{ color: "#212a37" }],
    },
    {
      featureType: "road",
      elementType: "labels.text.fill",
      stylers: [{ color: "#9ca5b3" }],
    },
    {
      featureType: "road.highway",
      elementType: "geometry",
      stylers: [{ color: "#746855" }],
    },
    {
      featureType: "road.highway",
      elementType: "geometry.stroke",
      stylers: [{ color: "#1f2835" }],
    },
    {
      featureType: "road.highway",
      elementType: "labels.text.fill",
      stylers: [{ color: "#f3d19c" }],
    },
    {
      featureType: "transit",
      elementType: "geometry",
      stylers: [{ color: "#2f3948" }],
    },
    {
      featureType: "transit.station",
      elementType: "labels.text.fill",
      stylers: [{ color: "#d59563" }],
    },
    {
      featureType: "water",
      elementType: "geometry",
      stylers: [{ color: "#17263c" }],
    },
    {
      featureType: "water",
      elementType: "labels.text.fill",
      stylers: [{ color: "#515c6d" }],
    },
    {
      featureType: "water",
      elementType: "labels.text.stroke",
      stylers: [{ color: "#17263c" }],
    },
  ];

  /** The visitor's last manual choice ("light", "dark" or ""). */
  function readManualStyle() {
    if (!manualStyle) {
      try {
        const value = window.localStorage.getItem(STYLE_KEY);
        manualStyle = value === "light" || value === "dark" ? value : "";
      } catch (e) {
        manualStyle = "";
      }
    }
    return manualStyle;
  }

  function storeManualStyle(value) {
    manualStyle = value;
    try {
      window.localStorage.setItem(STYLE_KEY, value);
    } catch (e) {
      // Storage can be blocked; the choice then only lasts for this page view.
    }
  }

  const notifyStyle = () => styleListeners.forEach((update) => update());

  /** Visitor choice (only while the switch is shown), then shortcode/setting, then the OS preference. */
  function resolveDark(cfg, toggleable) {
    const mode = (toggleable && readManualStyle()) || cfg.mapStyle || "light";
    return (
      mode === "dark" ||
      (mode === "auto" && Boolean(darkQuery && darkQuery.matches))
    );
  }

  function setThemeClass(root, cfg, dark) {
    [root, byId(`wpgpxmaps_summary_${cfg.id}`)].forEach((el) => {
      if (el) {
        el.classList.toggle("wpgpxmaps-dark", dark);
      }
    });
  }

  // ------------------------------------------------------------- Google Maps

  function loadGoogle() {
    if (googlePromise) {
      return googlePromise;
    }

    const apiReady = () =>
      window.google &&
      google.maps &&
      typeof google.maps.importLibrary === "function";

    googlePromise = new Promise((resolve, reject) => {
      if (apiReady()) {
        resolve();
        return;
      }

      if (SETTINGS.loadMaps === false) {
        // Another script is expected to load the API; wait for it.
        let tries = 0;
        const timer = setInterval(() => {
          if (apiReady()) {
            clearInterval(timer);
            resolve();
          } else if (++tries > 100) {
            clearInterval(timer);
            reject(new Error("Google Maps API not available"));
          }
        }, 100);
        return;
      }

      const params = new URLSearchParams({
        loading: "async",
        libraries: "marker",
        v: SETTINGS.channel || "quarterly",
        callback: "__wpgpxmapsGoogleReady",
      });
      if (SETTINGS.apiKey) {
        params.set("key", SETTINGS.apiKey);
      }
      if (SETTINGS.language) {
        params.set("language", SETTINGS.language);
      }

      window.__wpgpxmapsGoogleReady = () => {
        delete window.__wpgpxmapsGoogleReady;
        resolve();
      };

      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
      script.async = true;
      script.onerror = () =>
        reject(new Error("Google Maps API failed to load"));
      document.head.appendChild(script);
    }).then(() =>
      Promise.all([
        google.maps.importLibrary("core"),
        google.maps.importLibrary("maps"),
        google.maps.importLibrary("marker"),
      ]),
    );

    googlePromise.catch(() => {
      googlePromise = null;
    });
    return googlePromise;
  }

  const useAdvancedMarkers = () =>
    Boolean(
      SETTINGS.mapId &&
      google.maps.marker &&
      google.maps.marker.AdvancedMarkerElement,
    );

  // Flat square pins with a pointer, in the colours of the chart palette. The glyphs are 24x24 white
  // shapes; the pin is one SVG image, so Advanced and classic markers look the same.
  const PIN_GLYPHS = {
    altitude:
      '<path d="M1 21 8 5l4.5 8.5L16 8.5 23 21z"/>',
    speed: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    start: '<path d="M7 4l13 8-13 8z"/>',
    end: '<path d="M5 3h2v18H5z"/><path d="M7 4h4v3H7zM15 4h4v3h-4zM11 7h4v3h-4zM7 10h4v3H7zM15 10h4v3h-4z"/>',
    waypoint: '<path d="M12 7l5 5-5 5-5-5z"/>',
    gps: '<path d="M12 7l5 5-5 5-5-5z"/>',
  };
  const PINS = {
    altitude: { glyph: "altitude", background: "#0099cc", border: "#006e91" },
    speed: { glyph: "speed", background: "#f26b1d", border: "#b84d0f" },
    start: { glyph: "start", background: "#2f9e6e", border: "#1f7350" },
    end: { glyph: "end", background: "#1d1d1d", border: "#000000" },
    waypoint: { glyph: "waypoint", background: "#2f9e6e", border: "#1f7350" },
    gps: { glyph: "gps", background: "#25ceff", border: "#0099cc" },
  };
  const PIN_WIDTH = 32;
  const PIN_HEIGHT = 40;

  /** Data URL of a pin image; only built from the constants above. */
  function pinUrl(pin) {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_WIDTH}" height="${PIN_HEIGHT}" viewBox="0 0 32 40">` +
      `<path d="M1.5 1.5H30.5V29.5H19.5L16 38L12.5 29.5H1.5Z" fill="${pin.background}" stroke="${pin.border}" stroke-width="1.5"/>` +
      `<g transform="translate(8 7.5) scale(0.667)" fill="#fff">${PIN_GLYPHS[pin.glyph] || ""}</g></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  /**
   * Creates a marker (AdvancedMarkerElement when a Map ID is set, classic Marker otherwise).
   * Options: map, position, title, zIndex, iconUrl (image), dot (current position dot) or pin
   * (one of PINS).
   */
  function createMarker(map, o) {
    if (useAdvancedMarkers()) {
      let content;
      if (o.pin) {
        content = document.createElement("img");
        content.src = pinUrl(o.pin);
        content.alt = "";
        content.width = PIN_WIDTH;
        content.height = PIN_HEIGHT;
        content.style.display = "block";
      } else if (o.dot && !o.iconUrl) {
        content = document.createElement("div");
        content.className = "wpgpxmaps_dot";
        content.style.transform = "translateY(50%)";
      } else if (o.iconUrl) {
        content = document.createElement("img");
        content.src = o.iconUrl;
        content.alt = "";
        content.style.width = "32px";
        content.style.height = "32px";
      }
      const m = new google.maps.marker.AdvancedMarkerElement({
        map,
        position: o.position,
        title: o.title || "",
        zIndex: o.zIndex,
        content,
      });
      if (o.passive) {
        m.style.pointerEvents = "none";
      }
      return {
        raw: m,
        setPosition: (p) => {
          m.position = p;
        },
        setTitle: (t) => {
          m.title = t;
        },
        onClick: (fn) => m.addEventListener("gmp-click", fn),
        onHover: (enter, leave) => {
          const el = m.content || m;
          el.addEventListener("mouseenter", enter);
          el.addEventListener("mouseleave", leave);
        },
      };
    }

    const options = {
      map,
      position: o.position,
      title: o.title || "",
      zIndex: o.zIndex,
      clickable: !o.passive,
    };
    if (o.pin) {
      options.icon = {
        url: pinUrl(o.pin),
        scaledSize: new google.maps.Size(PIN_WIDTH, PIN_HEIGHT),
        anchor: new google.maps.Point(PIN_WIDTH / 2, PIN_HEIGHT),
      };
    } else if (o.dot && !o.iconUrl) {
      options.icon = {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 8,
        fillColor: "#0099cc",
        fillOpacity: 1,
        strokeColor: "#ffffff",
        strokeWeight: 3,
      };
    } else if (o.iconUrl) {
      options.icon = o.iconUrl;
    }
    const m = new google.maps.Marker(options);
    return {
      raw: m,
      setPosition: (p) => m.setPosition(p),
      setTitle: (t) => m.setTitle(t),
      onClick: (fn) => m.addListener("click", fn),
      onHover: (enter, leave) => {
        m.addListener("mouseover", enter);
        m.addListener("mouseout", leave);
      },
    };
  }

  /** `compact` is the small hover variant: no close button and no map panning. */
  function openInfo(map, marker, content, compact) {
    if (infoWindow) {
      infoWindow.close();
    }
    infoWindow = new google.maps.InfoWindow({
      content,
      maxWidth: 220,
      shouldFocus: false,
      headerDisabled: Boolean(compact),
      disableAutoPan: Boolean(compact),
    });
    infoWindow.open({ map, anchor: marker.raw });
  }

  /** Date and time of a Unix timestamp in the site's time zone (browser zone as fallback). */
  function fmtDateTime(seconds) {
    const options = { dateStyle: "medium", timeStyle: "short" };
    const date = new Date(seconds * 1000);
    try {
      return new Intl.DateTimeFormat(
        undefined,
        SETTINGS.timezone
          ? { ...options, timeZone: SETTINGS.timezone }
          : options,
      ).format(date);
    } catch (e) {
      return new Intl.DateTimeFormat(undefined, options).format(date);
    }
  }

  function closeInfo() {
    if (infoWindow) {
      infoWindow.close();
      infoWindow = null;
    }
  }

  /** Builds <div>lines…</div> from plain strings (bold first line optional). */
  function infoContent(title, lines) {
    const box = document.createElement("div");
    if (title) {
      const b = document.createElement("b");
      b.textContent = title;
      box.appendChild(b);
    }
    lines.forEach((line) => {
      if (box.firstChild) {
        box.appendChild(document.createElement("br"));
      }
      box.appendChild(document.createTextNode(line));
    });
    return box;
  }

  function waypointContent(w) {
    const box = document.createElement("div");
    if (w.name) {
      const b = document.createElement("b");
      b.textContent = w.name;
      box.appendChild(b);
    }
    if (w.desc) {
      const d = document.createElement("div");
      d.style.whiteSpace = "pre-line";
      d.textContent = w.desc;
      box.appendChild(d);
    }
    const p = document.createElement("p");
    const a = document.createElement("a");
    a.href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${w.lat},${w.lon}`)}`;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = I18N.directions || "Directions";
    p.appendChild(a);
    box.appendChild(p);
    return box;
  }

  // ------------------------------------------------------------- tile layers

  const TILE_SOURCES = {
    OSM1: {
      name: "OSM",
      url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
      maxZoom: 19,
    },
    OSM2: {
      name: "OSM Cycle",
      key: "tfKey",
      url: (z, x, y, k) =>
        `https://tile.thunderforest.com/cycle/${z}/${x}/${y}.png?apikey=${encodeURIComponent(k)}`,
      credit: ["Thunderforest", "https://www.thunderforest.com/"],
    },
    OSM4: {
      name: "OSM Transport",
      key: "tfKey",
      url: (z, x, y, k) =>
        `https://tile.thunderforest.com/transport/${z}/${x}/${y}.png?apikey=${encodeURIComponent(k)}`,
      darkUrl: (z, x, y, k) =>
        `https://tile.thunderforest.com/transport-dark/${z}/${x}/${y}.png?apikey=${encodeURIComponent(k)}`,
      credit: ["Thunderforest", "https://www.thunderforest.com/"],
    },
    OSM5: {
      name: "OSM Landscape",
      key: "tfKey",
      url: (z, x, y, k) =>
        `https://tile.thunderforest.com/landscape/${z}/${x}/${y}.png?apikey=${encodeURIComponent(k)}`,
      credit: ["Thunderforest", "https://www.thunderforest.com/"],
    },
    OSM6: {
      name: "MapTiler Outdoor",
      key: "mtKey",
      url: (z, x, y, k) =>
        `https://api.maptiler.com/maps/outdoor-v2/256/${z}/${x}/${y}.png?key=${encodeURIComponent(k)}`,
      darkUrl: (z, x, y, k) =>
        `https://api.maptiler.com/maps/outdoor-v2-dark/256/${z}/${x}/${y}.png?key=${encodeURIComponent(k)}`,
      credit: ["MapTiler", "https://www.maptiler.com/copyright/"],
    },
    OSM7: {
      name: "MapTiler Topo",
      key: "mtKey",
      url: (z, x, y, k) =>
        `https://api.maptiler.com/maps/topo-v2/256/${z}/${x}/${y}.png?key=${encodeURIComponent(k)}`,
      darkUrl: (z, x, y, k) =>
        `https://api.maptiler.com/maps/topo-v2-dark/256/${z}/${x}/${y}.png?key=${encodeURIComponent(k)}`,
      credit: ["MapTiler", "https://www.maptiler.com/copyright/"],
    },
    OSM8: {
      name: "MapTiler Landscape",
      key: "mtKey",
      url: (z, x, y, k) =>
        `https://api.maptiler.com/maps/landscape/256/${z}/${x}/${y}.png?key=${encodeURIComponent(k)}`,
      credit: ["MapTiler", "https://www.maptiler.com/copyright/"],
    },
  };

  function tileMapType(source, key, dark) {
    const url = (dark && source.darkUrl) || source.url;
    return new google.maps.ImageMapType({
      name: source.name,
      alt: source.name,
      tileSize: new google.maps.Size(256, 256),
      maxZoom: source.maxZoom || 18,
      getTileUrl: (coord, zoom) => {
        const tiles = 2 ** zoom;
        if (coord.y < 0 || coord.y >= tiles) {
          return "";
        }
        const x = ((coord.x % tiles) + tiles) % tiles;
        return url(zoom, x, coord.y, key);
      },
    });
  }

  /** Registers the tile layers that are usable with the configured keys; returns their ids. */
  function registerTileLayers(map, dark) {
    const available = [];
    Object.keys(TILE_SOURCES).forEach((id) => {
      const source = TILE_SOURCES[id];
      const key = source.key ? SETTINGS[source.key] : "";
      if (source.key && !key) {
        return;
      }
      map.mapTypes.set(id, tileMapType(source, key, dark));
      available.push(id);
    });
    return available;
  }

  /** Swaps tile layers that have a dark variant; the visible one is reloaded. */
  function refreshTileLayers(map, tileIds, dark) {
    const current = map.getMapTypeId();
    let reload = false;
    tileIds.forEach((id) => {
      const source = TILE_SOURCES[id];
      if (!source.darkUrl) {
        return;
      }
      map.mapTypes.set(
        id,
        tileMapType(source, source.key ? SETTINGS[source.key] : "", dark),
      );
      reload = reload || id === current;
    });
    if (reload) {
      map.setMapTypeId("roadmap");
      map.setMapTypeId(current);
    }
  }

  function setupOsmFooter(map, id, tileIds) {
    const footer = byId(`wpgpxmaps_${id}_osm_footer`);
    if (!footer) {
      return;
    }
    const span = footer.querySelector("span");
    let creditNode = null;
    const update = () => {
      const current = map.getMapTypeId();
      const isTile = tileIds.includes(current);
      footer.style.display = isTile ? "" : "none";
      if (creditNode && creditNode.parentNode) {
        creditNode.parentNode.removeChild(creditNode);
        creditNode = null;
      }
      const credit =
        isTile && TILE_SOURCES[current] && TILE_SOURCES[current].credit;
      if (credit && span) {
        creditNode = document.createElement("span");
        creditNode.style.cssText = "position:static;padding:0";
        const link = document.createElement("a");
        link.href = credit[1];
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = credit[0];
        creditNode.append(" | \u00A9 ", link);
        span.appendChild(creditNode);
      }
    };
    map.addListener("maptypeid_changed", update);
    update();
  }

  // ---------------------------------------------------------- image overlays

  const PHOTO_GAP = 16; // length of a speech bubble's tail in px
  const PHOTO_CELL = 12; // grid size in px used to find the track under a bubble
  const PHOTO_KEY = 67108864; // 2^26, combines two grid coordinates into one number

  /** A photo bubble beside the track: thumbnail, tail and a marker on the exact position. */
  function createImageOverlayClass() {
    return class WpgpxImageOverlay extends google.maps.OverlayView {
      constructor(map, position, item, handlers) {
        super();
        this._latlng = new google.maps.LatLng(position.lat, position.lng);
        this._item = item;
        this._handlers = handlers;
        this._wrap = null;
        this._img = null;
        this._badge = null;
        this._visible = true;
        this._stacked = false;
        this._members = [];
        this._spot = { dx: 0, dy: -PHOTO_GAP, angle: -90 };
        this.setMap(map);
      }

      get latlng() {
        return this._latlng;
      }

      get item() {
        return this._item;
      }

      /** The photos that share this bubble. */
      get members() {
        return this._members;
      }

      get spot() {
        return this._spot;
      }

      /** Adds an element (the expanded grid) to the bubble, positioned relative to the photo. */
      mount(el) {
        if (this._wrap) {
          this._wrap.appendChild(el);
        }
      }

      focus() {
        if (this._img) {
          this._img.focus();
        }
      }

      onAdd() {
        const wrap = document.createElement("div");
        wrap.className = "wpgpxmaps_photo";
        const tail = document.createElement("span");
        tail.className = "wpgpxmaps_photo_tail";
        const dot = document.createElement("span");
        dot.className = "wpgpxmaps_photo_dot";
        const img = document.createElement("img");
        img.className = "myngimages";
        img.src = this._item.src;
        img.alt = "";
        img.setAttribute("role", "button");
        img.tabIndex = 0;
        img.title = this._item.label;
        img.setAttribute("aria-label", this._item.label);
        img.addEventListener("click", () => this._handlers.activate(this));
        img.addEventListener("mouseenter", () => this._handlers.enter(this));
        img.addEventListener("mouseleave", () => this._handlers.leave(this));
        img.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            this._handlers.activate(this, true);
          }
        });
        const badge = document.createElement("span");
        badge.className = "wpgpxmaps_photo_badge";
        badge.setAttribute("aria-hidden", "true");
        wrap.append(tail, dot, img, badge);
        this.getPanes().overlayMouseTarget.appendChild(wrap);
        this._wrap = wrap;
        this._img = img;
        this._badge = badge;
        this._place();
        this._apply();
      }

      draw() {
        const point = this.getProjection().fromLatLngToDivPixel(this._latlng);
        if (point && this._wrap) {
          this._wrap.style.left = `${point.x}px`;
          this._wrap.style.top = `${point.y}px`;
        }
      }

      onRemove() {
        if (this._wrap && this._wrap.parentNode) {
          this._wrap.parentNode.removeChild(this._wrap);
        }
        this._wrap = null;
        this._img = null;
        this._badge = null;
      }

      _place() {
        if (!this._wrap) {
          return;
        }
        const style = this._wrap.style;
        style.setProperty("--wpgpxmaps-dx", `${this._spot.dx}px`);
        style.setProperty("--wpgpxmaps-dy", `${this._spot.dy}px`);
        style.setProperty("--wpgpxmaps-ang", `${this._spot.angle}deg`);
        style.setProperty("--wpgpxmaps-tail", `${PHOTO_GAP + 2}px`);
      }

      _apply() {
        if (!this._wrap) {
          return;
        }
        this._wrap.style.display = this._visible && !this._stacked ? "" : "none";
        const count = this._members.length;
        this._wrap.classList.toggle("is-group", count > 0);
        this._badge.style.display = count > 0 ? "" : "none";
        this._badge.textContent = `+${count}`;
        if (count > 0) {
          this._img.setAttribute("aria-haspopup", "dialog");
        } else {
          this._img.removeAttribute("aria-haspopup");
        }
      }

      /** Offset of the bubble's centre from the photo position and the tail angle (degrees). */
      setSpot(spot) {
        this._spot = spot;
        this._place();
      }

      /** Centre of the bubble in map container pixels. */
      bubblePoint() {
        const projection = this.getProjection();
        const point = projection
          ? projection.fromLatLngToContainerPixel(this._latlng)
          : null;
        return point
          ? { x: point.x + this._spot.dx, y: point.y + this._spot.dy }
          : null;
      }

      setVisible(visible) {
        this._visible = visible;
        this._apply();
      }

      /** `stacked` hides this photo inside another bubble; `members` are the photos it holds. */
      setStack(stacked, members) {
        this._stacked = stacked;
        this._members = members;
        this._apply();
      }
    };
  }

  /** Adds the grid cells the segment a-b covers inside `view` to `cells` (Liang-Barsky clipping). */
  function markSegment(cells, a, b, view) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let t0 = 0;
    let t1 = 1;
    const edges = [
      [-dx, a.x - view.x0],
      [dx, view.x1 - a.x],
      [-dy, a.y - view.y0],
      [dy, view.y1 - a.y],
    ];
    for (const [p, q] of edges) {
      if (p === 0) {
        if (q < 0) {
          return;
        }
      } else if (p < 0) {
        if (q / p > t1) {
          return;
        }
        t0 = Math.max(t0, q / p);
      } else {
        if (q / p < t0) {
          return;
        }
        t1 = Math.min(t1, q / p);
      }
    }
    const length = Math.hypot(dx, dy) * (t1 - t0);
    const steps = Math.min(4000, Math.max(1, Math.ceil(length / (PHOTO_CELL / 2))));
    for (let i = 0; i <= steps; i++) {
      const t = t0 + ((t1 - t0) * i) / steps;
      cells.add(
        Math.floor((a.x + dx * t) / PHOTO_CELL) * PHOTO_KEY +
          Math.floor((a.y + dy * t) / PHOTO_CELL),
      );
    }
  }

  /** Lets the site's lightbox plugin handle the original link; opens a new tab if none does. */
  function openImageLink(anchor) {
    let handled = false;
    const probe = (event) => {
      handled = event.defaultPrevented;
      event.preventDefault();
    };
    window.addEventListener("click", probe);
    anchor.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        view: window,
      }),
    );
    window.removeEventListener("click", probe);
    if (!handled && /^https?:/i.test(anchor.href)) {
      window.open(anchor.href, "_blank", "noopener");
    }
  }

  /** Picks the smallest usable source of a (possibly lazy-loaded) thumbnail. */
  function thumbnailUrl(img) {
    const attrs = ["src", "data-src", "data-lazy-src", "data-original"];
    for (const attr of attrs) {
      const value = img.getAttribute(attr);
      if (value && !value.startsWith("data:")) {
        return value;
      }
    }
    const srcset =
      img.getAttribute("srcset") ||
      img.getAttribute("data-srcset") ||
      img.getAttribute("data-lazy-srcset");
    if (srcset) {
      const first = srcset.split(",")[0].trim().split(/\s+/)[0];
      if (first) {
        return first;
      }
    }
    return "";
  }

  function setupImages(ctx) {
    const container = byId(`ngimages_${ctx.cfg.id}`);
    if (!container) {
      return;
    }
    const items = [];
    container.querySelectorAll("span[data-lat]").forEach((span) => {
      const lat = parseFloat(span.getAttribute("data-lat"));
      const lng = parseFloat(span.getAttribute("data-lon"));
      const img = span.querySelector("img");
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !img) {
        return;
      }
      const src = thumbnailUrl(img);
      if (!src) {
        return;
      }
      const anchor = span.querySelector("a");
      items.push({
        position: { lat, lng },
        src,
        anchor: anchor && /^https?:/i.test(anchor.href) ? anchor : null,
        label: img.getAttribute("alt") || I18N.openImage || "Open image",
      });
    });
    if (!items.length) {
      return;
    }

    ImageOverlay = ImageOverlay || createImageOverlayClass();
    const overlays = [];
    let visible = true;
    let next = 0;
    let pending = 0;
    const root = byId(`wpgpxmaps_${ctx.cfg.id}`);
    const size = parseFloat(cssVar(root, "--wpgpxmaps-img-size", "44")) || 44;
    const half = size / 2;
    const mapBox = byId(`map_${ctx.cfg.id}_cont`) || ctx.map.getDiv();

    // Where a bubble may sit relative to its photo position, in order of preference. The tail is
    // always perpendicular to the bubble's edge and ends exactly on the photo position.
    const side = half + PHOTO_GAP;
    const spots = [
      { dx: half * 0.55, dy: -side, angle: -90 },
      { dx: -half * 0.55, dy: -side, angle: -90 },
      { dx: half * 0.55, dy: side, angle: 90 },
      { dx: -half * 0.55, dy: side, angle: 90 },
      { dx: 0, dy: -side, angle: -90 },
      { dx: 0, dy: side, angle: 90 },
      { dx: side, dy: 0, angle: 0 },
      { dx: -side, dy: 0, angle: 180 },
    ];

    // ---- grid with all photos of a bubble, opened by hovering for a while or by a click
    let grid = null;
    let gridHost = null;
    let dwellTimer = 0;
    let leaveTimer = 0;

    const clearTimers = () => {
      window.clearTimeout(dwellTimer);
      window.clearTimeout(leaveTimer);
    };
    const closeGrid = () => {
      clearTimers();
      if (grid) {
        grid.remove();
      }
      grid = null;
      gridHost = null;
    };
    const scheduleClose = () => {
      window.clearTimeout(leaveTimer);
      leaveTimer = window.setTimeout(closeGrid, 400);
    };
    const pick = (item) => {
      closeGrid();
      if (item.anchor) {
        openImageLink(item.anchor);
      } else {
        ctx.map.panTo(item.position);
        ctx.map.setZoom(Math.max(ctx.map.getZoom() || 0, 17));
      }
    };
    // The bubble grows into a grid with all its photos: the host's thumbnail stays where it is and
    // the others are added next to it, away from the tail and inside the map.
    const frame = parseFloat(cssVar(root, "--wpgpxmaps-img-border-width", "2")) || 2;
    const gridSize = parseFloat(cssVar(root, "--wpgpxmaps-grid-size", "76")) || 76;
    const openGrid = (host, focus) => {
      closeGrid();
      const group = [host, ...host.members];
      const spot = host.spot;
      const point = host.bubblePoint();
      const boxW = mapBox.clientWidth;
      const boxH = mapBox.clientHeight;
      // Bigger than the bubble, but never larger than the map.
      const cell = Math.max(
        size - frame * 2,
        Math.min(gridSize, boxW - 16 - frame * 2, boxH - 16 - frame * 2),
      );
      const maxCols = Math.max(
        1,
        Math.floor((boxW - 8 - frame * 2 + frame) / (cell + frame)),
      );
      const cols = Math.min(group.length, 5, maxCols);
      const rows = Math.ceil(group.length / cols);
      const width = cols * cell + (cols - 1) * frame + frame * 2;
      const height = Math.min(
        rows * cell + (rows - 1) * frame + frame * 2,
        Math.max(size, boxH - 8),
      );

      let right = spot.dx >= 0;
      let down = spot.angle !== -90;
      if (point) {
        const fitsRight = point.x - half + width <= boxW - 4;
        const fitsLeft = point.x + half - width >= 4;
        if (right && !fitsRight && fitsLeft) {
          right = false;
        } else if (!right && !fitsLeft && fitsRight) {
          right = true;
        }
        const fitsDown = point.y - half + height <= boxH - 4;
        const fitsUp = point.y + half - height >= 4;
        if (down && !fitsDown && fitsUp) {
          down = false;
        } else if (!down && !fitsUp && fitsDown) {
          down = true;
        }
      }

      const el = document.createElement("div");
      el.className = "wpgpxmaps_photo_grid";
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-label", I18N.photos || "Photos");
      let left = right ? spot.dx - half : spot.dx + half - width;
      let top = down ? spot.dy - half : spot.dy + half - height;
      if (point) {
        // Neither side fits: slide the grid back into the map.
        const x = point.x - spot.dx + left;
        const y = point.y - spot.dy + top;
        left += Math.min(Math.max(x, 4), Math.max(4, boxW - 4 - width)) - x;
        top += Math.min(Math.max(y, 4), Math.max(4, boxH - 4 - height)) - y;
      }
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      el.style.gridTemplateColumns = `repeat(${cols}, ${cell}px)`;
      el.style.gridAutoRows = `${cell}px`;
      el.style.transformOrigin = `${right ? "0" : "100%"} ${down ? "0" : "100%"}`;
      group.forEach((overlay, k) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "wpgpxmaps_photo_cell";
        button.title = overlay.item.label;
        button.setAttribute("aria-label", overlay.item.label);
        // The host (k = 0) takes the corner its thumbnail is in; the rest fills in from there.
        const col = k % cols;
        const row = Math.floor(k / cols);
        button.style.gridColumn = String((right ? col : cols - 1 - col) + 1);
        button.style.gridRow = String((down ? row : rows - 1 - row) + 1);
        const thumb = document.createElement("img");
        thumb.src = overlay.item.src;
        thumb.alt = "";
        button.appendChild(thumb);
        button.addEventListener("click", () => pick(overlay.item));
        el.appendChild(button);
      });
      el.addEventListener("mouseenter", clearTimers);
      el.addEventListener("mouseleave", scheduleClose);
      el.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          closeGrid();
          host.focus();
        }
      });
      host.mount(el);
      grid = el;
      gridHost = host;
      if (focus && el.firstChild) {
        el.firstChild.focus();
      }
    };

    const handlers = {
      activate: (overlay, byKeyboard) => {
        if (overlay.members.length) {
          if (gridHost === overlay) {
            closeGrid();
          } else {
            openGrid(overlay, Boolean(byKeyboard));
          }
        } else if (overlay.item.anchor) {
          openImageLink(overlay.item.anchor);
        }
      },
      enter: (overlay) => {
        window.clearTimeout(leaveTimer);
        if (overlay.members.length && gridHost !== overlay) {
          window.clearTimeout(dwellTimer);
          dwellTimer = window.setTimeout(() => openGrid(overlay, false), 500);
        }
      },
      leave: () => {
        window.clearTimeout(dwellTimer);
        if (grid) {
          scheduleClose();
        }
      },
    };
    ctx.map.addListener("dragstart", closeGrid);
    ctx.map.addListener("click", closeGrid);
    ctx.map.addListener("zoom_changed", closeGrid);

    // ---- placement: every photo gets a bubble beside the track; photos that find no room, or sit
    // on practically the same spot, share the bubble of a neighbour (shown as "+n" and a grid).
    const declutter = () => {
      pending = 0;
      const projection = ctx.map.getProjection();
      const zoom = ctx.map.getZoom();
      const bounds = ctx.map.getBounds();
      if (!projection || !isNumber(zoom) || !bounds || !overlays.length) {
        return;
      }
      const scale = 2 ** zoom;
      const toWorld = (latlng) => {
        const point = projection.fromLatLngToPoint(latlng);
        return { x: point.x * scale, y: point.y * scale };
      };
      const ne = toWorld(bounds.getNorthEast());
      const sw = toWorld(bounds.getSouthWest());
      const pad = size * 3;
      const view = {
        x0: Math.min(ne.x, sw.x) - pad,
        x1: Math.max(ne.x, sw.x) + pad,
        y0: Math.min(ne.y, sw.y) - pad,
        y1: Math.max(ne.y, sw.y) + pad,
      };

      // Grid cells covered by the visible part of the track.
      const trackCells = new Set();
      let previous = null;
      ctx.pts.forEach((point) => {
        if (!point) {
          previous = null;
          return;
        }
        const current = toWorld(point);
        if (previous) {
          markSegment(trackCells, previous, current, view);
        }
        previous = current;
      });
      const trackHits = (rect) => {
        let hits = 0;
        const x1 = Math.floor(rect.x1 / PHOTO_CELL);
        const y1 = Math.floor(rect.y1 / PHOTO_CELL);
        for (let cx = Math.floor(rect.x0 / PHOTO_CELL); cx <= x1; cx++) {
          for (let cy = Math.floor(rect.y0 / PHOTO_CELL); cy <= y1; cy++) {
            if (trackCells.has(cx * PHOTO_KEY + cy)) {
              hits++;
            }
          }
        }
        return hits;
      };
      const overlap = (a, b) =>
        a.x0 < b.x1 + 4 && a.x1 > b.x0 - 4 && a.y0 < b.y1 + 4 && a.y1 > b.y0 - 4;

      const placed = [];
      overlays.forEach((overlay) => {
        const w = toWorld(overlay.latlng);
        if (w.x < view.x0 || w.x > view.x1 || w.y < view.y0 || w.y > view.y1) {
          overlay.setStack(false, []);
          overlay.setSpot(spots[0]);
          return;
        }
        const same = placed.find(
          (p) =>
            Math.abs(p.x - w.x) < size * 0.4 && Math.abs(p.y - w.y) < size * 0.4,
        );
        if (same) {
          same.members.push(overlay);
          overlay.setStack(true, []);
          return;
        }
        let best = null;
        spots.forEach((spot, i) => {
          const rect = {
            x0: w.x + spot.dx - half,
            x1: w.x + spot.dx + half,
            y0: w.y + spot.dy - half,
            y1: w.y + spot.dy + half,
          };
          if (placed.some((p) => overlap(p.rect, rect))) {
            return;
          }
          const score = trackHits(rect) * 10 + i;
          if (!best || score < best.score) {
            best = { spot, rect, score };
          }
        });
        if (best) {
          placed.push({
            overlay,
            x: w.x,
            y: w.y,
            rect: best.rect,
            spot: best.spot,
            members: [],
          });
          return;
        }
        let host = null;
        let hostDistance = Infinity;
        placed.forEach((p) => {
          const d = Math.hypot(p.x - w.x, p.y - w.y);
          if (d < hostDistance) {
            host = p;
            hostDistance = d;
          }
        });
        if (host) {
          host.members.push(overlay);
        }
        overlay.setStack(true, []);
      });
      placed.forEach((p) => {
        p.overlay.setSpot(p.spot);
        p.overlay.setStack(false, p.members);
      });
      if (gridHost && !gridHost.members.length) {
        closeGrid();
      }
    };
    const scheduleDeclutter = () => {
      if (!pending) {
        pending = window.requestAnimationFrame(declutter);
      }
    };
    ctx.map.addListener("zoom_changed", scheduleDeclutter);
    ctx.map.addListener("idle", scheduleDeclutter);

    const loadNext = () => {
      if (next >= items.length) {
        return;
      }
      const item = items[next++];
      const probe = new Image();
      probe.onload = () => {
        const overlay = new ImageOverlay(ctx.map, item.position, item, handlers);
        overlay.setSpot(spots[0]);
        overlays.push(overlay);
        if (!visible) {
          overlay.setVisible(false);
        }
        scheduleDeclutter();
        loadNext();
      };
      probe.onerror = loadNext;
      probe.src = item.src;
    };
    for (let i = 0; i < IMAGE_CONCURRENCY; i++) {
      loadNext();
    }

    const button = makeControlButton(
      "imagesOff",
      I18N.hideImages || "Hide Images",
    );
    button.addEventListener("click", () => {
      visible = !visible;
      closeGrid();
      overlays.forEach((o) => o.setVisible(visible));
      const label = visible
        ? I18N.hideImages || "Hide Images"
        : I18N.showImages || "Show Images";
      setControlIcon(button, visible ? "imagesOff" : "images");
      button.title = label;
      button.setAttribute("aria-label", label);
    });
    ctx.map.controls[google.maps.ControlPosition.RIGHT_CENTER].push(button);
  }

  // Line icons (24x24); drawn with the button's text colour so they are always visible.
  const CONTROL_ICONS = {
    images: [
      ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
      ["circle", { cx: 9, cy: 10, r: 1.5 }],
      ["path", { d: "M21 16l-5-5-8 8" }],
    ],
    imagesOff: [
      ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
      ["circle", { cx: 9, cy: 10, r: 1.5 }],
      ["path", { d: "M21 16l-5-5-8 8" }],
      ["path", { d: "M3 3l18 18" }],
    ],
    center: [
      ["circle", { cx: 12, cy: 12, r: 4 }],
      ["path", { d: "M12 2v4M12 18v4M2 12h4M18 12h4" }],
    ],
    moon: [["path", { d: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" }]],
    sun: [
      ["circle", { cx: 12, cy: 12, r: 4 }],
      [
        "path",
        {
          d: "M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
        },
      ],
    ],
  };

  function setControlIcon(button, name) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "22");
    svg.setAttribute("height", "22");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.style.display = "block";
    (CONTROL_ICONS[name] || []).forEach(([tag, attrs]) => {
      const node = document.createElementNS(NS, tag);
      Object.keys(attrs).forEach((key) => node.setAttribute(key, attrs[key]));
      svg.appendChild(node);
    });
    clear(button);
    button.appendChild(svg);
  }

  /** Flat square map control (styled by .wpgpxmaps_ctl in the stylesheet). */
  function makeControlButton(icon, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "wpgpxmaps_ctl";
    button.title = label;
    button.setAttribute("aria-label", label);
    setControlIcon(button, icon);
    return button;
  }

  // ------------------------------------------------------------------- track

  /** Moving average of the grade values used to colour the track. */
  function smoothGrades(values, window3) {
    return values.map((value, i) => {
      if (!isNumber(value)) {
        return null;
      }
      let sum = 0;
      let count = 0;
      for (
        let j = Math.max(0, i - window3);
        j <= Math.min(values.length - 1, i + window3);
        j++
      ) {
        if (isNumber(values[j])) {
          sum += values[j];
          count++;
        }
      }
      return count ? sum / count : null;
    });
  }

  /** Great-circle distance in meters. */
  function haversine(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  const MAX_ARROWS_PER_BLOCK = 150;
  const casingColor = (dark) => (dark ? "#1d1d1d" : "#ffffff");
  const ARROW_DIRECTION_SPAN = 25; // meters of track used to get a stable heading

  /**
   * Draws a direction arrow every `spacing` meters along `path`. Each arrow is a single symbol on a
   * short invisible line, so the spacing does not depend on how the map renders repeated symbols.
   */
  function drawArrows(map, path, color, spacing) {
    if (!(spacing > 0) || path.length < 2) {
      return;
    }
    const cumulative = [0];
    for (let i = 1; i < path.length; i++) {
      cumulative.push(cumulative[i - 1] + haversine(path[i - 1], path[i]));
    }
    const total = cumulative[cumulative.length - 1];
    if (total <= 0) {
      return;
    }
    const step = Math.max(spacing, total / MAX_ARROWS_PER_BLOCK);
    const icon = {
      path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
      scale: 2,
      strokeColor: color,
      strokeOpacity: 1,
      strokeWeight: 2,
    };

    let segment = 1;
    for (let at = step / 2; at < total; at += step) {
      while (segment < path.length - 1 && cumulative[segment] < at) {
        segment++;
      }
      let from = segment - 1;
      let to = segment;
      while (
        from > 0 &&
        cumulative[to] - cumulative[from] < ARROW_DIRECTION_SPAN
      ) {
        from--;
      }
      while (
        to < path.length - 1 &&
        cumulative[to] - cumulative[from] < ARROW_DIRECTION_SPAN
      ) {
        to++;
      }
      const span = cumulative[to] - cumulative[from];
      if (span <= 0) {
        continue;
      }
      const offset = ((at - cumulative[from]) / span) * 100;
      new google.maps.Polyline({
        map,
        path: [path[from], path[to]],
        strokeOpacity: 0,
        clickable: false,
        icons: [{ icon, offset: `${Math.max(0, Math.min(100, offset))}%` }],
      });
    }
  }

  function drawTrack(ctx) {
    const { cfg, map, pts } = ctx;
    const colors =
      Array.isArray(cfg.colors) && cfg.colors.length ? cfg.colors : ["#3366cc"];
    const grades =
      cfg.elevColor &&
      cfg.elevColor.enabled &&
      cfg.mapGrade &&
      cfg.mapGrade.length === pts.length
        ? smoothGrades(cfg.mapGrade, 2)
        : null;
    const threshold = cfg.elevColor ? Number(cfg.elevColor.threshold) || 0 : 0;
    const maxGrade = cfg.elevColor ? Number(cfg.elevColor.max) || 12 : 12;
    const onHover = throttle((event) => {
      if (event && event.latLng) {
        ctx.moveToLatLng(event.latLng.lat(), event.latLng.lng());
      }
    }, 60);

    const addPolyline = (path, color, icons) => {
      const poly = new google.maps.Polyline({
        map,
        path,
        strokeColor: color,
        strokeOpacity: 0.95,
        strokeWeight: 4,
        zIndex: 2,
        icons: icons || undefined,
      });
      poly.addListener("mouseover", onHover);
      poly.addListener("mousemove", onHover);
      return poly;
    };

    // A light (dark) under-stroke keeps the track readable on satellite and busy maps.
    const addCasing = (path) => {
      ctx.casings.push(
        new google.maps.Polyline({
          map,
          path,
          clickable: false,
          strokeColor: casingColor(ctx.dark),
          strokeOpacity: 0.85,
          strokeWeight: 7,
          zIndex: 1,
        }),
      );
    };

    const arrowSpacing =
      Number(cfg.arrowKm) > 0 ? Number(cfg.arrowKm) * 1000 : 0;

    const drawBlock = (indices, blockNumber) => {
      if (indices.length < 2) {
        return;
      }
      const base = colors[blockNumber % colors.length];
      const blockPath = indices.map((i) => pts[i]);
      addCasing(blockPath);
      if (!grades) {
        addPolyline(blockPath, base, null);
        drawArrows(map, blockPath, base, arrowSpacing);
        return;
      }

      let path = [];
      let bucket = null;
      const flush = () => {
        if (path.length > 1) {
          addPolyline(path, bucket > 0 ? blendToRed(base, bucket) : base, null);
        }
      };
      indices.forEach((i) => {
        const grade = grades[i];
        let alpha = 0;
        if (isNumber(grade) && grade > threshold) {
          alpha = Math.min(
            1,
            (grade - threshold) / Math.max(0.1, maxGrade - threshold),
          );
        }
        const quantised = Math.round(alpha * 5) / 5;
        if (bucket === null) {
          bucket = quantised;
        } else if (quantised !== bucket) {
          path.push(pts[i]);
          flush();
          path = [pts[i]];
          bucket = quantised;
          return;
        }
        path.push(pts[i]);
      });
      flush();
      drawArrows(map, blockPath, base, arrowSpacing);
    };

    let block = [];
    let blockNumber = 0;
    pts.forEach((p, i) => {
      if (p) {
        block.push(i);
      } else if (block.length) {
        drawBlock(block, blockNumber++);
        block = [];
      }
    });
    if (block.length) {
      drawBlock(block, blockNumber);
    }
  }

  function drawMarkers(ctx) {
    const { cfg, map, pts } = ctx;
    const icons = cfg.icons || {};
    const first = pts.find(Boolean);
    const last = [...pts].reverse().find(Boolean);

    const times = cfg.times || {};
    const addTimeInfo = (marker, title, seconds) => {
      if (!isNumber(seconds)) {
        return;
      }
      const content = () => infoContent(title, [fmtDateTime(seconds)]);
      marker.onHover(() => openInfo(map, marker, content(), true), closeInfo);
      marker.onClick(() => openInfo(map, marker, content()));
    };
    if (first) {
      const title = I18N.start || "Start";
      addTimeInfo(
        createMarker(map, {
          position: first,
          title,
          iconUrl: icons.start || "",
          pin: icons.start ? null : PINS.start,
          zIndex: 2,
        }),
        title,
        times.start,
      );
    }
    if (last && last !== first) {
      const title = I18N.end || "End";
      addTimeInfo(
        createMarker(map, {
          position: last,
          title,
          iconUrl: icons.end || "",
          pin: icons.end ? null : PINS.end,
          zIndex: 3,
        }),
        title,
        times.end,
      );
    }
    if (first) {
      ctx.current = createMarker(map, {
        position: first,
        title: I18N.currentPosition || "",
        iconUrl: icons.current || "",
        dot: true,
        passive: true,
        zIndex: 1,
      });
    }

    const extremes = cfg.extremes || {};
    const series = cfg.chart || {};
    const eleText = (index, own) => {
      const v = isNumber(own) ? own : (series.ele || [])[index];
      return isNumber(v) ? `${fmt(v, 0)} ${cfg.units.elevation}` : "-";
    };
    const speedText = (index, own) => {
      const v = isNumber(own) ? own : (series.speed || [])[index];
      return isNumber(v)
        ? `${fmt(v, speedDecimals(cfg))} ${cfg.units.speed}`
        : "-";
    };
    const addExtreme = (extreme, title, pin, isElevation) => {
      if (!extreme || !pts[extreme.index]) {
        return;
      }
      const marker = createMarker(map, {
        position: pts[extreme.index],
        title,
        pin,
        zIndex: 3,
      });
      const content = () =>
        infoContent(title, [
          `${I18N.altitude || "Altitude"}: ${eleText(extreme.index, isElevation ? extreme.value : null)}`,
          `${I18N.speed || "Speed"}: ${speedText(extreme.index, isElevation ? null : extreme.value)}`,
        ]);
      marker.onHover(() => openInfo(map, marker, content(), true), closeInfo);
      marker.onClick(() => openInfo(map, marker, content()));
    };
    addExtreme(
      extremes.maxEle,
      I18N.maxAltitude || "Max altitude",
      PINS.altitude,
      true,
    );
    addExtreme(
      extremes.maxSpeed,
      I18N.maxSpeed || "Max speed",
      PINS.speed,
      false,
    );

    (cfg.waypoints || []).forEach((w) => {
      if (!isNumber(w.lat) || !isNumber(w.lon)) {
        return;
      }
      const position = { lat: w.lat, lng: w.lon };
      ctx.bounds.extend(position);
      const marker = createMarker(map, {
        position,
        title: w.name || "",
        iconUrl: w.img || "",
        pin: w.img ? null : PINS.waypoint,
        zIndex: 5,
      });
      marker.onClick(() => openInfo(map, marker, waypointContent(w)));
    });
  }

  function speedDecimals(cfg) {
    return cfg.units.paceSpeed || cfg.units.speed === "knots" ? 2 : 0;
  }

  function setupControls(ctx) {
    const { map, bounds } = ctx;
    const button = makeControlButton(
      "center",
      I18N.backToCenter || "Back to center",
    );
    button.style.display = "none";
    let fitting = true; // the initial fit also moves the center

    button.addEventListener("click", () => {
      fitting = true;
      button.style.display = "none";
      fitToBounds(map, bounds);
    });
    map.controls[google.maps.ControlPosition.RIGHT_CENTER].push(button);

    map.addListener("idle", () => {
      fitting = false;
    });
    map.addListener("center_changed", () => {
      if (!fitting) {
        button.style.display = "flex";
      }
    });
  }

  function fitToBounds(map, bounds) {
    if (bounds.isEmpty()) {
      map.setCenter({ lat: 0, lng: 0 });
      map.setZoom(2);
      return;
    }
    map.fitBounds(bounds);
    google.maps.event.addListenerOnce(map, "idle", () => {
      if (map.getZoom() > 17) {
        map.setZoom(17);
      }
    });
  }

  function setupGps(ctx) {
    if (!ctx.cfg.usePosition || !navigator.geolocation) {
      return;
    }
    let marker = null;
    navigator.geolocation.watchPosition(
      (position) => {
        const point = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        if (marker) {
          marker.setPosition(point);
          return;
        }
        marker = createMarker(ctx.map, {
          position: point,
          title: I18N.currentPosition || "",
          iconUrl: (ctx.cfg.icons && ctx.cfg.icons.gps) || "",
          pin: ctx.cfg.icons && ctx.cfg.icons.gps ? null : PINS.gps,
          zIndex: 6,
        });
        ctx.bounds.extend(point);
        fitToBounds(ctx.map, ctx.bounds);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    );
  }

  // ------------------------------------------------------------------- chart

  const SERIES = [
    { key: "ele", label: "altitude", color: "ele", opposite: false },
    { key: "speed", label: "speed", color: "speed", opposite: true },
    {
      key: "hr",
      label: "heartRate",
      color: "hr",
      opposite: true,
      suffix: "",
      dec: 0,
    },
    {
      key: "atemp",
      label: "atemp",
      color: "atemp",
      opposite: true,
      suffix: "\u00B0C",
      dec: 1,
    },
    {
      key: "cad",
      label: "cadence",
      color: "cad",
      opposite: true,
      suffix: "",
      dec: 0,
    },
    {
      key: "grade",
      label: "grade",
      color: "grade",
      opposite: true,
      suffix: "%",
      dec: 1,
    },
  ];

  // The chart draws at most this many points per series; the zoom statistics use the full data.
  const MAX_CHART_POINTS = 2000;
  // Segments slower than this (m/s) do not count as moving; same limit as the PHP summary.
  const MOVING_SPEED = 0.5;

  /** Index of the first element of the ascending `values` that is >= `target` (or > when `strict`). */
  function bound(values, target, strict) {
    let lo = 0;
    let hi = values.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (strict ? values[mid] <= target : values[mid] < target) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  /** Speed in m/s to the chosen unit; mirrors wpgpxmaps_convert_speed() (paces are decimal minutes). */
  function convertSpeed(mps, code) {
    switch (String(code)) {
      case "1":
        return mps * 3.6;
      case "2":
        return mps * 2.2369362920544025;
      case "5":
        return mps * 1.94384449;
      case "3":
      case "4":
      case "6": {
        if (!(mps > 0)) {
          return null;
        }
        const meters = { 3: 1000, 4: 1609.344, 6: 100 }[String(code)];
        const minutes = meters / mps / 60;
        return minutes > 60 ? null : minutes;
      }
      default:
        return mps;
    }
  }

  /** Formats a value of a chart series (null becomes a dash). */
  function fmtValue(def, value) {
    if (!isNumber(value)) {
      return "-";
    }
    return (def.pace ? fmtPace(value) : fmt(value, def.dec)) + def.suffix;
  }

  /**
   * Statistics of the distance range [minX, maxX] from the full (undecimated) data. `rows` holds the
   * data indices that have a distance. Returns tiles as [cssClass, label, text].
   */
  function zoomStats(cfg, data, rows, fullDist, minX, maxX) {
    const lo = bound(fullDist, minX, false);
    const hi = bound(fullDist, maxX, true) - 1;
    if (hi <= lo) {
      return [];
    }
    const units = cfg.units;
    const tiles = [];
    const distDec = units.distance === "m" ? 0 : 2;
    tiles.push([
      "totlen",
      I18N.distance || "Distance",
      `${fmt(fullDist[hi] - fullDist[lo], distDec)} ${units.distance}`,
    ]);

    const time = Array.isArray(data.time) ? data.time : [];
    const t0 = time[rows[lo]];
    const t1 = time[rows[hi]];
    if (isNumber(t0) && isNumber(t1) && t1 > t0) {
      tiles.push([
        "totaltime",
        I18N.duration || "Duration",
        fmtDuration(t1 - t0),
      ]);
      let movingTime = 0;
      let movingDist = 0;
      for (let j = lo; j < hi; j++) {
        const a = rows[j];
        const b = rows[j + 1];
        const dt = isNumber(time[a]) && isNumber(time[b]) ? time[b] - time[a] : 0;
        const dm = (data.dist[b] - data.dist[a]) / (units.distFactor || 1);
        if (dt > 0 && dm / dt > MOVING_SPEED) {
          movingTime += dt;
          movingDist += dm;
        }
      }
      if (movingTime > 0) {
        const value = convertSpeed(movingDist / movingTime, units.speedCode);
        let text = "-";
        if (value !== null) {
          text = `${units.paceSpeed ? fmtPace(value) : fmt(value, 1)} ${units.speed}`;
        }
        tiles.push(["avgspeed", I18N.averageSpeed || "Average speed", text]);
      }
    }

    const ele = Array.isArray(data.ele) ? data.ele : [];
    if (ele.length) {
      // Same hysteresis as the PHP totals: only changes of at least the noise threshold count.
      const threshold = (Number(cfg.eleThreshold) || 0) * (units.eleFactor || 1);
      let ref = null;
      let up = 0;
      let down = 0;
      let min = Infinity;
      let max = -Infinity;
      for (let j = lo; j <= hi; j++) {
        const value = ele[rows[j]];
        if (!isNumber(value)) {
          continue;
        }
        min = Math.min(min, value);
        max = Math.max(max, value);
        if (ref === null) {
          ref = value;
        } else if (value !== ref && Math.abs(value - ref) >= threshold) {
          if (value > ref) {
            up += value - ref;
          } else {
            down += ref - value;
          }
          ref = value;
        }
      }
      if (min <= max) {
        const eleText = (v) => `${fmt(v, 0)} ${units.elevation}`;
        tiles.push(["totaleleup", I18N.ascent || "Ascent", eleText(up)]);
        tiles.push(["totaleledown", I18N.descent || "Descent", eleText(down)]);
        tiles.push(["minele", I18N.minAltitude || "Min altitude", eleText(min)]);
        tiles.push(["maxele", I18N.maxAltitude || "Max altitude", eleText(max)]);
      }
    }

    [
      ["hr", "heartRate", 0, ""],
      ["cad", "cadence", 0, ""],
      ["atemp", "atemp", 1, "\u00B0C"],
    ].forEach(([key, label, dec, suffix]) => {
      const values = Array.isArray(data[key]) ? data[key] : [];
      let sum = 0;
      let count = 0;
      for (let j = lo; j <= hi; j++) {
        const value = values[rows[j]];
        if (isNumber(value)) {
          sum += value;
          count++;
        }
      }
      if (count) {
        tiles.push([
          `avg${key}`,
          `${I18N[label] || label} ${I18N.avgLabel || "avg"}`,
          fmt(sum / count, dec) + suffix,
        ]);
      }
    });
    return tiles;
  }

  /** Columns for `count` tiles on rows of at most `max`, so the rows are filled evenly. */
  function tileColumns(count, max) {
    const rows = Math.ceil(count / max);
    return Math.max(1, Math.ceil(count / rows));
  }

  function setTileColumns(grid, count) {
    grid.style.setProperty("--wpgpxmaps-cols", String(tileColumns(count, 6)));
    grid.style.setProperty("--wpgpxmaps-cols-md", String(tileColumns(count, 4)));
    grid.style.setProperty("--wpgpxmaps-cols-sm", String(tileColumns(count, 2)));
  }

  function renderSelection(box, cfg, tiles, minX, maxX) {
    clear(box);
    if (!tiles.length) {
      box.hidden = true;
      return;
    }
    const dec = cfg.units.distance === "m" ? 0 : 2;
    const head = document.createElement("div");
    head.className = "wpgpxmaps_zoomhead";
    const title = document.createElement("span");
    title.textContent = I18N.zoom || "Zoom";
    const range = document.createElement("b");
    range.textContent = `${fmt(minX, dec)} \u2013 ${fmt(maxX, dec)} ${cfg.units.distance}`;
    head.append(title, range);

    const grid = document.createElement("div");
    grid.className = "wpgpxmaps_stats";
    setTileColumns(grid, tiles.length);
    tiles.forEach(([cls, label, text]) => {
      const tile = document.createElement("span");
      tile.className = cls;
      const l = document.createElement("span");
      l.className = "summarylabel";
      l.textContent = label;
      const v = document.createElement("span");
      v.className = "summaryvalue";
      v.textContent = text;
      tile.append(l, v);
      grid.appendChild(tile);
    });
    box.append(head, grid);
    box.hidden = false;
  }

  function setupChart(ctx) {
    const { cfg } = ctx;
    const container = byId(`hchart_${cfg.id}`);
    const data = cfg.chart;
    if (
      !container ||
      !data ||
      !Array.isArray(data.dist) ||
      !data.dist.length ||
      typeof window.Highcharts === "undefined"
    ) {
      if (container) {
        container.style.display = "none";
      }
      return;
    }

    const units = cfg.units;
    const distDec = units.distance === "m" ? 0 : 1;
    const range = cfg.range || {};

    // Rows are the data indices that have a distance; the chart draws an evenly spaced subset of
    // them (rowToIndex) while the statistics read every row.
    const rows = [];
    data.dist.forEach((d, i) => {
      if (isNumber(d)) {
        rows.push(i);
      }
    });
    if (!rows.length) {
      container.style.display = "none";
      return;
    }
    const fullDist = rows.map((i) => data.dist[i]);
    const rowToIndex = [];
    const drawn = rows.length > MAX_CHART_POINTS ? MAX_CHART_POINTS : rows.length;
    for (let k = 0; k < drawn; k++) {
      rowToIndex.push(
        rows[drawn === 1 ? 0 : Math.round((k * (rows.length - 1)) / (drawn - 1))],
      );
    }

    /** Nearest drawn row of a map point index (the chart may draw fewer points than the map has). */
    ctx.rowForIndex = (index) => {
      const at = bound(rowToIndex, index, false);
      if (at <= 0) {
        return 0;
      }
      if (at >= rowToIndex.length) {
        return rowToIndex.length - 1;
      }
      return index - rowToIndex[at - 1] <= rowToIndex[at] - index ? at - 1 : at;
    };

    const yAxis = [];
    const axisMeta = [];
    const series = [];
    SERIES.forEach((def) => {
      const values = data[def.key];
      if (!Array.isArray(values) || !values.length) {
        return;
      }
      let fmtDef;
      if (def.key === "ele") {
        fmtDef = { suffix: ` ${units.elevation}`, dec: 0 };
      } else if (def.key === "speed") {
        fmtDef = {
          suffix: ` ${units.speed}`,
          dec: speedDecimals(cfg),
          pace: Boolean(units.paceSpeed),
        };
      } else {
        fmtDef = { suffix: def.suffix, dec: def.dec };
      }
      const color = cfg.colorsChart[def.color];
      const unit = fmtDef.suffix.trim();
      const label = I18N[def.label] || def.label;
      const first = yAxis.length === 0;

      const axis = {
        title: { text: null },
        opposite: def.opposite,
        lineWidth: 0,
        gridLineWidth: first ? 1 : 0,
        // The same tick count on every axis keeps the horizontal lines aligned with all of them.
        tickAmount: 5,
        minPadding: 0.04,
        maxPadding: 0.04,
        labels: {
          formatter() {
            return fmtDef.pace
              ? fmtPace(this.value)
              : fmt(this.value, Math.min(fmtDef.dec, 1));
          },
        },
      };
      if (!def.opposite) {
        axis.labels.align = "right";
        axis.labels.x = -8;
      }

      const from =
        def.key === "ele"
          ? range.ele && range.ele[0]
          : def.key === "speed"
            ? range.speed && range.speed[0]
            : null;
      const to =
        def.key === "ele"
          ? range.ele && range.ele[1]
          : def.key === "speed"
            ? range.speed && range.speed[1]
            : null;
      if (isNumber(from)) {
        axis.min = from;
        axis.startOnTick = false;
      }
      if (isNumber(to)) {
        axis.max = to;
        axis.endOnTick = false;
      }

      yAxis.push(axis);
      axisMeta.push({ color, first });
      const point = rowToIndex.map((i) => [
        data.dist[i],
        isNumber(values[i]) ? values[i] : null,
      ]);
      const entry = {
        type: first && def.key === "ele" ? "area" : "line",
        name: unit ? `${label} (${unit})` : label,
        lineWidth: first ? 2 : 1.5,
        connectNulls: true,
        marker: {
          enabled: false,
          states: {
            hover: {
              enabled: true,
              radius: 4,
              lineWidth: 2,
              lineColor: "#ffffff",
              fillColor: color,
            },
          },
        },
        states: { hover: { lineWidthPlus: 0 } },
        data: point,
        color,
        yAxis: yAxis.length - 1,
        custom: { fmt: fmtDef, label },
      };
      if (entry.type === "area") {
        entry.threshold = null;
        entry.fillColor = {
          linearGradient: { x1: 0, y1: 0, x2: 0, y2: 1 },
          stops: [
            [0, withAlpha(color, 0.28)],
            [1, withAlpha(color, 0)],
          ],
        };
      }
      series.push(entry);
    });

    if (!series.length) {
      container.style.display = "none";
      return;
    }

    const report = byId(`report_${cfg.id}`);
    let selectionBox = null;
    if (report) {
      // Only the live zoom selection lives here; whole-track values belong to the summary.
      selectionBox = document.createElement("div");
      selectionBox.className = "wpgpxmaps_selection";
      selectionBox.hidden = true;
      report.appendChild(selectionBox);
    }

    const onSelection = (event) => {
      if (!selectionBox) {
        return undefined;
      }
      const axis = event && event.xAxis && event.xAxis[0];
      if (!axis || event.resetSelection) {
        clear(selectionBox);
        selectionBox.hidden = true;
        return undefined;
      }
      const minX = Math.max(axis.min, fullDist[0]);
      const maxX = Math.min(axis.max, fullDist[fullDist.length - 1]);
      renderSelection(
        selectionBox,
        cfg,
        zoomStats(cfg, data, rows, fullDist, minX, maxX),
        minX,
        maxX,
      );
      return undefined;
    };

    const readTheme = () => ({
      ink: cssVar(ctx.root, "--wpgpxmaps-ink", "#484848"),
      strong: cssVar(ctx.root, "--wpgpxmaps-ink-strong", "#1d1d1d"),
      muted: cssVar(ctx.root, "--wpgpxmaps-muted", "#6b6b6b"),
      line: cssVar(ctx.root, "--wpgpxmaps-line", "#e6e6e6"),
      surface: cssVar(ctx.root, "--wpgpxmaps-surface", "#ffffff"),
      accent: cssVar(ctx.root, "--wpgpxmaps-accent", "#25ceff"),
      accentStrong: cssVar(ctx.root, "--wpgpxmaps-accent-strong", "#0099cc"),
    });

    // Everything that depends on the page theme; applied at creation and after a light/dark switch.
    const themeOptions = (t) => ({
      chart: {
        selectionMarkerFill: withAlpha(t.accent, 0.15),
        zooming: {
          resetButton: {
            theme: {
              fill: t.surface,
              stroke: t.line,
              "stroke-width": 1,
              r: 4,
              padding: 6,
              style: { color: t.ink, fontSize: "11px", fontWeight: "600" },
              states: {
                hover: {
                  fill: t.accentStrong,
                  stroke: t.accentStrong,
                  style: { color: "#ffffff" },
                },
              },
            },
          },
        },
      },
      xAxis: {
        lineColor: t.line,
        tickColor: t.line,
        crosshair: { width: 1, color: t.muted, dashStyle: "ShortDash" },
        labels: { style: { color: t.muted, fontSize: "11px" } },
      },
      yAxis: axisMeta.map((meta) => ({
        gridLineColor: "rgba(128, 128, 128, 0.28)",
        labels: {
          style: { color: meta.first ? t.muted : meta.color, fontSize: "11px" },
        },
      })),
      legend: {
        itemStyle: { color: t.ink, fontSize: "11px", fontWeight: "600" },
        itemHoverStyle: { color: t.strong },
        itemHiddenStyle: { color: t.muted },
      },
    });

    const options = {
      chart: {
        type: "line",
        backgroundColor: "transparent",
        spacing: [12, 16, 8, 8],
        style: { fontFamily: "inherit" },
        zooming: {
          type: "x",
          resetButton: { position: { align: "right", x: -8, y: 8 } },
        },
        events: { selection: onSelection },
      },
      title: { text: null },
      lang: { resetZoom: I18N.resetZoom || "Reset zoom" },
      xAxis: {
        tickLength: 4,
        labels: {
          formatter() {
            return fmt(this.value, distDec) + units.distance;
          },
        },
      },
      yAxis,
      legend: {
        align: "left",
        verticalAlign: "top",
        floating: false,
        itemDistance: 20,
        margin: 12,
        symbolHeight: 8,
        symbolWidth: 8,
        symbolRadius: 0,
      },
      tooltip: {
        shared: true,
        useHTML: true,
        backgroundColor: "rgba(29, 29, 29, 0.94)",
        borderWidth: 0,
        borderRadius: 4,
        shadow: false,
        padding: 10,
        style: { color: "#ffffff" },
        formatter() {
          const points = this.points || [];
          const box = document.createElement("div");
          box.className = "wpgpxmaps_tt";
          const head = document.createElement("div");
          head.className = "wpgpxmaps_tt_head";
          head.textContent = fmt(this.x, distDec) + units.distance;
          const index = points.length ? rowToIndex[points[0].point.index] : -1;
          const seconds = Array.isArray(data.time) ? data.time[index] : null;
          if (isNumber(seconds)) {
            const when = document.createElement("span");
            when.textContent = fmtDuration(seconds);
            head.appendChild(when);
          }
          box.appendChild(head);
          points.forEach((p) => {
            const custom = p.series.userOptions.custom;
            const row = document.createElement("div");
            row.className = "wpgpxmaps_tt_row";
            const swatch = document.createElement("i");
            swatch.className = "wpgpxmaps_tt_sw";
            swatch.style.background = p.series.color;
            const value = document.createElement("b");
            value.textContent = fmtValue(custom.fmt, p.y);
            row.append(swatch, document.createTextNode(custom.label), value);
            box.appendChild(row);
          });
          return box.outerHTML;
        },
      },
      plotOptions: {
        series: {
          point: {
            events: {
              mouseOver() {
                const index = rowToIndex[this.index];
                if (index !== undefined && ctx.pts[index]) {
                  ctx.setMarker(ctx.pts[index]);
                }
              },
            },
          },
        },
      },
      credits: { enabled: false },
      series,
    };

    ctx.chart = window.Highcharts.chart(container, options);

    // Re-read the (possibly changed) theme colours, e.g. after a light/dark switch.
    ctx.themeChart = () => {
      ctx.chart.update(themeOptions(readTheme()), true);
    };
    ctx.themeChart();
  }

  /**
   * Light/dark theming. A Map ID fixes the Google color scheme at map creation, so such maps get
   * no switch and no live change; other maps switch the style and tile layers live.
   */
  function setupStyle(ctx, root, toggleable) {
    const { cfg, map } = ctx;
    if (SETTINGS.mapId || (!toggleable && cfg.mapStyle !== "auto")) {
      return;
    }

    let button = null;
    const syncButton = () => {
      if (!button) {
        return;
      }
      const label = ctx.dark
        ? I18N.switchToLight || "Switch to light map"
        : I18N.switchToDark || "Switch to dark map";
      setControlIcon(button, ctx.dark ? "sun" : "moon");
      button.title = label;
      button.setAttribute("aria-label", label);
    };

    if (toggleable) {
      button = makeControlButton("moon", "");
      button.addEventListener("click", () => {
        storeManualStyle(ctx.dark ? "light" : "dark");
        notifyStyle();
      });
      map.controls[google.maps.ControlPosition.RIGHT_CENTER].push(button);
      syncButton();
    }

    styleListeners.add(() => {
      const dark = resolveDark(cfg, toggleable);
      if (dark === ctx.dark) {
        return;
      }
      ctx.dark = dark;
      setThemeClass(root, cfg, dark);
      map.setOptions({ styles: dark ? DARK_MAP_STYLES : null });
      ctx.casings.forEach((line) =>
        line.setOptions({ strokeColor: casingColor(dark) }),
      );
      refreshTileLayers(map, ctx.tileIds, dark);
      if (ctx.themeChart) {
        ctx.themeChart();
      }
      syncButton();
    });

    if (!mediaBound && darkQuery && darkQuery.addEventListener) {
      mediaBound = true;
      darkQuery.addEventListener("change", notifyStyle);
    }
  }

  // ----------------------------------------------------------------- instance

  function showError(id) {
    const spinner = byId(`spinner_${id}`);
    if (spinner) {
      spinner.style.display = "none";
    }
    const mapEl = byId(`map_${id}`);
    if (mapEl) {
      clear(mapEl);
      const p = document.createElement("p");
      p.className = "wpgpxmaps_error";
      p.textContent = I18N.mapError || "The map could not be loaded.";
      mapEl.appendChild(p);
    }
  }

  async function initInstance(root) {
    const script = root.querySelector("script.wpgpxmaps-config");
    let cfg;
    try {
      cfg = JSON.parse(script ? script.textContent : "");
    } catch (e) {
      return;
    }
    if (!cfg || cfg.id === undefined) {
      return;
    }

    // A Map ID fixes the Google color scheme at load, so only other maps get a switch.
    const toggleable = Boolean(cfg.styleToggle) && !SETTINGS.mapId;
    const dark = resolveDark(cfg, toggleable);
    setThemeClass(root, cfg, dark);

    try {
      await loadGoogle();

      const mapEl = byId(`map_${cfg.id}`);
      if (!mapEl) {
        return;
      }

      const pts = (cfg.map || []).map((p) =>
        Array.isArray(p) && isNumber(p[0]) && isNumber(p[1])
          ? { lat: p[0], lng: p[1] }
          : null,
      );
      const bounds = new google.maps.LatLngBounds();
      pts.forEach((p) => p && bounds.extend(p));

      const mapOptions = {
        center: pts.find(Boolean) || { lat: 0, lng: 0 },
        zoom: 8,
        streetViewControl: false,
        gestureHandling: cfg.scrollWheel ? "greedy" : "cooperative",
      };
      if (SETTINGS.mapId) {
        mapOptions.mapId = SETTINGS.mapId;
        mapOptions.colorScheme = dark ? "DARK" : "LIGHT";
      } else if (dark) {
        mapOptions.styles = DARK_MAP_STYLES;
        mapOptions.backgroundColor = "#242f3e";
      }
      const map = new google.maps.Map(mapEl, mapOptions);

      const tileIds = registerTileLayers(map, dark);
      const googleTypes = ["roadmap", "satellite", "hybrid", "terrain"];
      map.setOptions({
        mapTypeControlOptions: {
          style: google.maps.MapTypeControlStyle.DROPDOWN_MENU,
          mapTypeIds: googleTypes.concat(tileIds),
        },
      });
      const wanted = String(cfg.mapType || "HYBRID");
      map.setMapTypeId(
        tileIds.includes(wanted)
          ? wanted
          : googleTypes.includes(wanted.toLowerCase())
            ? wanted.toLowerCase()
            : "hybrid",
      );
      setupOsmFooter(map, cfg.id, tileIds);

      const ctx = {
        cfg,
        map,
        pts,
        bounds,
        dark,
        tileIds,
        chart: null,
        current: null,
        root,
        casings: [],
        rowForIndex: null,
      };
      ctx.setMarker = (point) => {
        if (ctx.current) {
          ctx.current.setPosition(point);
        }
      };
      ctx.moveToLatLng = (lat, lng) => {
        let best = -1;
        let bestDistance = Infinity;
        const cosLat = Math.cos((lat * Math.PI) / 180);
        for (let i = 0; i < pts.length; i++) {
          if (!pts[i]) {
            continue;
          }
          const d = distance2(pts[i], lat, lng, cosLat);
          if (d < bestDistance) {
            bestDistance = d;
            best = i;
          }
        }
        if (best < 0) {
          return;
        }
        ctx.setMarker(pts[best]);
        const row = ctx.rowForIndex ? ctx.rowForIndex(best) : undefined;
        if (ctx.chart && row !== undefined) {
          const points = ctx.chart.series
            .map((s) => s.data[row])
            .filter((p) => p && typeof p.plotX === "number");
          if (points.length) {
            ctx.chart.tooltip.refresh(points);
          }
        }
      };

      drawTrack(ctx);
      drawMarkers(ctx);
      fitToBounds(map, bounds);
      setupControls(ctx);
      setupStyle(ctx, root, toggleable);
      setupImages(ctx);
      setupGps(ctx);
      setupChart(ctx);
      mapEl.addEventListener("mouseleave", () => {
        if (ctx.chart && ctx.chart.tooltip) {
          ctx.chart.tooltip.hide(0);
        }
      });

      const spinner = byId(`spinner_${cfg.id}`);
      if (spinner) {
        spinner.style.display = "none";
      }
    } catch (e) {
      showError(cfg.id);
    }
  }

  // -------------------------------------------------------------------- init

  let observer = null;

  function observe(root) {
    if (root.dataset.wpgpxmapsInit) {
      return;
    }
    root.dataset.wpgpxmapsInit = "1";
    if (!("IntersectionObserver" in window)) {
      initInstance(root);
      return;
    }
    if (!observer) {
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              observer.unobserve(entry.target);
              initInstance(entry.target);
            }
          });
        },
        { rootMargin: "300px" },
      );
    }
    observer.observe(root);
  }

  function init(scope) {
    (scope || document).querySelectorAll(".wpgpxmaps").forEach(observe);
  }

  window.WPGPXMaps = { init };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => init());
  } else {
    init();
  }
})();
