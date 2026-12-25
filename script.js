/* Axi.aep (@_vs1a) — 120fps Single-RAF Engine, Zero-Reflow Pointer FX & Axi Quality Tool */
(() => {
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");

  let prefersReducedMotion = reducedMotionQuery.matches;
  let hasFinePointer = finePointerQuery.matches;
  let activeView = "hub"; // "hub" | "quality"
  let pushedQualityHash = false;
  let viewTransitionTimer = null;

  const hubView = document.getElementById("hubView");
  const qualityView = document.getElementById("qualityView");
  const openQualityBtn = document.getElementById("openQualityView");
  const backToHubBtn = document.getElementById("backToHubBtn");
  const cards = Array.from(document.querySelectorAll(".card"));

  /* ---------- Tactile Non-Blocking Card Press Feedback ---------- */
  cards.forEach((card) => {
    let releaseTimer = null;

    const triggerPress = () => {
      window.clearTimeout(releaseTimer);
      card.classList.add("is-pressed");
    };

    const scheduleRelease = () => {
      window.clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => {
        card.classList.remove("is-pressed");
      }, 140);
    };

    card.addEventListener("pointerdown", triggerPress, { passive: true });
    card.addEventListener("pointerup", scheduleRelease, { passive: true });
    card.addEventListener("pointercancel", scheduleRelease, { passive: true });
    card.addEventListener("pointerleave", scheduleRelease, { passive: true });
    card.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter" || event.key === " ") triggerPress();
      },
      { passive: true }
    );
    card.addEventListener("keyup", scheduleRelease, { passive: true });
  });

  /* ---------- Cached Geometry (NEVER call getBoundingClientRect in pointermove/RAF) ---------- */
  const MAX_TILT_DEG = 2;
  const cardStates = cards.map((el) => ({
    el,
    spotEl: el.querySelector(".card-spotlight"),
    rect: { left: 0, top: 0, width: 1, height: 1 },
    rx: 0,
    ry: 0,
    targetRx: 0,
    targetRy: 0,
    spotX: 0,
    spotY: 0,
    targetSpotX: 0,
    targetSpotY: 0,
    active: false,
    dirty: false,
  }));

  let rectsDirty = true;

  function cacheCardRects() {
    if (activeView !== "hub") return;
    for (let i = 0; i < cardStates.length; i += 1) {
      const r = cardStates[i].el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cardStates[i].rect.left = r.left;
        cardStates[i].rect.top = r.top;
        cardStates[i].rect.width = r.width;
        cardStates[i].rect.height = r.height;
      }
    }
    rectsDirty = false;
  }

  /* ---------- Cursor Follower State ---------- */
  const cursorLayer = document.getElementById("cursorLayer");
  const cursorRingPos = document.getElementById("cursorRingPos");
  const cursorDotPos = document.getElementById("cursorDotPos");

  let cursorX = 0;
  let cursorY = 0;
  let dotX = 0;
  let dotY = 0;
  let ringX = 0;
  let ringY = 0;
  let cursorInitialized = false;

  /* ---------- Particle Field State (hub-view only, DPR capped at 1.5 for mobile speed) ---------- */
  const canvas = document.getElementById("particles");
  const ctx = canvas ? canvas.getContext("2d", { alpha: true }) : null;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

  let width = 0;
  let height = 0;
  let blueParticles = [];
  let whiteParticles = [];

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function createParticle(initial) {
    const isDust = Math.random() < 0.72;
    const baseAlpha = isDust ? randomBetween(0.12, 0.36) : randomBetween(0.22, 0.54);
    return {
      x: Math.random() * width,
      y: initial ? Math.random() * height : height + randomBetween(4, 24),
      radius: isDust ? randomBetween(0.6, 1.4) : randomBetween(1.35, 2.1),
      alpha: baseAlpha,
      baseAlpha,
      speedY: randomBetween(0.06, 0.22),
      driftX: randomBetween(-0.08, 0.08),
      twinkleSpeed: randomBetween(0.008, 0.022),
      twinklePhase: Math.random() * Math.PI * 2,
    };
  }

  function resizeCanvas() {
    if (!canvas || !ctx) return;
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const targetCount = Math.min(Math.max(Math.floor((width * height) / 20000), 24), 60);
    blueParticles = [];
    whiteParticles = [];
    for (let i = 0; i < targetCount; i += 1) {
      if (Math.random() < 0.34) {
        blueParticles.push(createParticle(true));
      } else {
        whiteParticles.push(createParticle(true));
      }
    }
  }

  function updateAndDrawGroup(group, rgb, dt) {
    for (let i = 0; i < group.length; i += 1) {
      const p = group[i];
      if (dt > 0) {
        p.y -= p.speedY * dt;
        p.x += p.driftX * dt;
        p.twinklePhase += p.twinkleSpeed * dt;
        p.alpha = p.baseAlpha * (0.65 + 0.35 * Math.sin(p.twinklePhase));

        if (p.y < -16 || p.x < -16 || p.x > width + 16) {
          group[i] = createParticle(false);
          continue;
        }
      }

      ctx.globalAlpha = p.alpha;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fillStyle = rgb;
      ctx.fill();
    }
  }

  function renderParticles(dt) {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    updateAndDrawGroup(whiteParticles, "#e2ecff", dt);
    updateAndDrawGroup(blueParticles, "#60b9ff", dt);
    ctx.globalAlpha = 1;
  }

  /* ---------- SINGLE SHARED 120fps requestAnimationFrame LOOP ---------- */
  let mainRafId = null;
  let lastFrameTime = 0;

  function canRunHubLoop() {
    return activeView === "hub" && !document.hidden && !prefersReducedMotion;
  }

  function canRunPointerFx() {
    return hasFinePointer && canRunHubLoop();
  }

  function damp(current, target, rate, dt) {
    return current + (target - current) * (1 - Math.exp(-rate * dt));
  }

  function mainTick(now) {
    if (!canRunHubLoop()) {
      mainRafId = null;
      lastFrameTime = 0;
      return;
    }

    // Frame-rate independent delta normalized to 16.667ms (identical speed on 60/120/144Hz)
    const dt = lastFrameTime ? Math.min(Math.max((now - lastFrameTime) / 16.6667, 0.1), 2.5) : 1;
    lastFrameTime = now;

    // 1. Particles
    if (ctx) renderParticles(dt);

    // 2. Cursor follower + Card tilt/spotlight (pure translate3d / rotate / opacity)
    if (hasFinePointer) {
      if (cursorInitialized && cursorRingPos && cursorDotPos) {
        dotX = damp(dotX, cursorX, 0.36, dt);
        dotY = damp(dotY, cursorY, 0.36, dt);
        ringX = damp(ringX, cursorX, 0.14, dt);
        ringY = damp(ringY, cursorY, 0.14, dt);

        cursorDotPos.style.transform = `translate3d(${dotX.toFixed(1)}px, ${dotY.toFixed(1)}px, 0)`;
        cursorRingPos.style.transform = `translate3d(${ringX.toFixed(1)}px, ${ringY.toFixed(1)}px, 0)`;
      }

      for (let i = 0; i < cardStates.length; i += 1) {
        const s = cardStates[i];
        if (!s.dirty) continue;

        s.rx = damp(s.rx, s.targetRx, 0.18, dt);
        s.ry = damp(s.ry, s.targetRy, 0.18, dt);
        s.spotX = damp(s.spotX, s.targetSpotX, 0.24, dt);
        s.spotY = damp(s.spotY, s.targetSpotY, 0.24, dt);

        s.el.style.setProperty("--rx", `${s.rx.toFixed(2)}deg`);
        s.el.style.setProperty("--ry", `${s.ry.toFixed(2)}deg`);
        if (s.spotEl) {
          s.spotEl.style.transform = `translate3d(${s.spotX.toFixed(1)}px, ${s.spotY.toFixed(1)}px, 0)`;
        }

        const settled =
          !s.active &&
          Math.abs(s.targetRx - s.rx) < 0.02 &&
          Math.abs(s.targetRy - s.ry) < 0.02 &&
          Math.abs(s.targetSpotX - s.spotX) < 0.5 &&
          Math.abs(s.targetSpotY - s.spotY) < 0.5;

        if (settled) {
          s.rx = 0;
          s.ry = 0;
          s.dirty = false;
          s.el.style.setProperty("--rx", "0deg");
          s.el.style.setProperty("--ry", "0deg");
          s.el.classList.remove("is-tilting");
        }
      }
    }

    mainRafId = window.requestAnimationFrame(mainTick);
  }

  function startMainLoop() {
    if (!canRunHubLoop() || mainRafId !== null) return;
    lastFrameTime = 0;
    mainRafId = window.requestAnimationFrame(mainTick);
  }

  function stopMainLoop() {
    if (mainRafId !== null) {
      window.cancelAnimationFrame(mainRafId);
      mainRafId = null;
    }
    lastFrameTime = 0;
  }

  function resetAllTilts() {
    for (let i = 0; i < cardStates.length; i += 1) {
      const s = cardStates[i];
      s.active = false;
      s.dirty = false;
      s.rx = 0;
      s.ry = 0;
      s.targetRx = 0;
      s.targetRy = 0;
      s.el.style.setProperty("--rx", "0deg");
      s.el.style.setProperty("--ry", "0deg");
      s.el.classList.remove("is-tilting");
    }
  }

  /* ---------- Passive Pointer Listeners (ZERO layout reads!) ---------- */
  window.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch" || !canRunPointerFx()) return;

      cursorX = event.clientX;
      cursorY = event.clientY;

      if (!cursorInitialized) {
        dotX = cursorX;
        dotY = cursorY;
        ringX = cursorX;
        ringY = cursorY;
        cursorInitialized = true;
      }

      if (cursorLayer) cursorLayer.classList.add("is-visible");
    },
    { passive: true }
  );

  window.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "touch" || !cursorLayer || !canRunPointerFx()) return;
      cursorLayer.classList.add("is-down");
    },
    { passive: true }
  );

  window.addEventListener(
    "pointerup",
    () => {
      if (cursorLayer) cursorLayer.classList.remove("is-down");
    },
    { passive: true }
  );

  document.documentElement.addEventListener(
    "pointerleave",
    () => {
      if (cursorLayer) cursorLayer.classList.remove("is-visible", "is-hover", "is-down");
    },
    { passive: true }
  );

  window.addEventListener(
    "blur",
    () => {
      if (cursorLayer) cursorLayer.classList.remove("is-visible", "is-hover", "is-down");
      resetAllTilts();
    },
    { passive: true }
  );

  cardStates.forEach((state) => {
    const { el } = state;

    const updateFromCache = (event) => {
      if (event.pointerType === "touch" || !canRunPointerFx()) return;
      if (rectsDirty) cacheCardRects();

      const r = state.rect;
      const localX = event.clientX - r.left;
      const localY = event.clientY - r.top;
      const normX = Math.max(-1, Math.min(1, (localX / r.width) * 2 - 1));
      const normY = Math.max(-1, Math.min(1, (localY / r.height) * 2 - 1));

      state.targetSpotX = localX;
      state.targetSpotY = localY;
      state.targetRx = -normY * MAX_TILT_DEG;
      state.targetRy = normX * MAX_TILT_DEG;

      if (!state.dirty) {
        state.spotX = localX;
        state.spotY = localY;
        state.dirty = true;
      }

      state.active = true;
      el.classList.add("is-tilting");
    };

    el.addEventListener(
      "pointerenter",
      (event) => {
        if (event.pointerType === "touch" || !canRunPointerFx()) return;
        if (cursorLayer) cursorLayer.classList.add("is-hover");
        updateFromCache(event);
      },
      { passive: true }
    );

    el.addEventListener("pointermove", updateFromCache, { passive: true });

    el.addEventListener(
      "pointerleave",
      () => {
        if (cursorLayer) cursorLayer.classList.remove("is-hover");
        state.active = false;
        state.targetRx = 0;
        state.targetRy = 0;
        el.classList.remove("is-tilting");
      },
      { passive: true }
    );
  });

  /* ---------- Two-View SPA Switch (double-rAF, zero forced reflow, 320ms) ---------- */
  function setViewImmediate(target) {
    activeView = target;
    window.clearTimeout(viewTransitionTimer);
    if (!hubView || !qualityView) return;

    const showQuality = target === "quality";

    hubView.classList.remove("is-exiting", "is-entering", "is-entering-from");
    qualityView.classList.remove("is-exiting", "is-entering", "is-entering-from");

    hubView.classList.toggle("is-active", !showQuality);
    hubView.setAttribute("aria-hidden", String(showQuality));

    qualityView.classList.toggle("is-active", showQuality);
    qualityView.setAttribute("aria-hidden", String(!showQuality));

    document.documentElement.classList.toggle("in-quality-view", showQuality);

    if (showQuality) {
      stopMainLoop();
      resetAllTilts();
      if (cursorLayer) cursorLayer.classList.remove("is-visible", "is-hover", "is-down");
    } else {
      rectsDirty = true;
      if (prefersReducedMotion) {
        renderParticles(0);
      } else {
        startMainLoop();
      }
    }
  }

  function switchToView(target) {
    if (!hubView || !qualityView || target === activeView) return;

    const fromEl = target === "quality" ? hubView : qualityView;
    const toEl = target === "quality" ? qualityView : hubView;
    const enteringQuality = target === "quality";

    activeView = target;
    window.clearTimeout(viewTransitionTimer);

    if (cursorLayer) cursorLayer.classList.remove("is-hover");

    if (enteringQuality) {
      document.documentElement.classList.add("in-quality-view");
      stopMainLoop();
      resetAllTilts();
      if (cursorLayer) cursorLayer.classList.remove("is-visible", "is-down");
    } else {
      document.documentElement.classList.remove("in-quality-view");
      if (videoPreview) {
        try { videoPreview.pause(); } catch { /* ignore */ }
      }
      rectsDirty = true;
    }

    if (prefersReducedMotion) {
      setViewImmediate(target);
      window.scrollTo({ top: 0, behavior: "auto" });
      if (enteringQuality && backToHubBtn) backToHubBtn.focus({ preventScroll: true });
      if (!enteringQuality && openQualityBtn) openQualityBtn.focus({ preventScroll: true });
      return;
    }

    fromEl.classList.remove("is-active", "is-entering", "is-entering-from");
    fromEl.classList.add("is-exiting");
    fromEl.setAttribute("aria-hidden", "true");

    toEl.classList.remove("is-exiting", "is-active");
    toEl.classList.add("is-entering", "is-entering-from");
    toEl.setAttribute("aria-hidden", "false");

    window.scrollTo({ top: 0, behavior: "auto" });

    // Double-rAF triggers translate3d/opacity transition cleanly without forced reflow
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        toEl.classList.remove("is-entering-from");
        toEl.classList.add("is-active");
      });
    });

    viewTransitionTimer = window.setTimeout(() => {
      fromEl.classList.remove("is-exiting");
      toEl.classList.remove("is-entering");

      if (!enteringQuality) {
        cacheCardRects();
        startMainLoop();
        if (openQualityBtn) openQualityBtn.focus({ preventScroll: true });
      } else if (backToHubBtn) {
        backToHubBtn.focus({ preventScroll: true });
      }
    }, 360);
  }

  function openQualityRoute() {
    if (window.location.hash !== "#quality") {
      pushedQualityHash = true;
      window.history.pushState({ view: "quality" }, "", "#quality");
    }
    switchToView("quality");
  }

  function closeQualityRoute() {
    if (window.location.hash === "#quality") {
      if (pushedQualityHash) {
        pushedQualityHash = false;
        window.history.back();
        return;
      }
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    switchToView("hub");
  }

  if (openQualityBtn) openQualityBtn.addEventListener("click", openQualityRoute);
  if (backToHubBtn) backToHubBtn.addEventListener("click", closeQualityRoute);

  window.addEventListener("hashchange", () => {
    switchToView(window.location.hash === "#quality" ? "quality" : "hub");
  });

  window.addEventListener("popstate", () => {
    switchToView(window.location.hash === "#quality" ? "quality" : "hub");
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && activeView === "quality") closeQualityRoute();
  });

  /* ---------- Axi Quality Tool Logic (Dual-Engine Client-Side Enhancer) ---------- */
  const MAX_FILE_BYTES = 400 * 1024 * 1024;
  const WARN_FILE_BYTES = 150 * 1024 * 1024;
  const WARN_DURATION_SEC = 120;
  const ALLOWED_EXT_RE = /\.(mp4|mov|webm)$/i;
  const ALLOWED_MIME_SET = new Set(["video/mp4", "video/quicktime", "video/webm"]);

  const PRESETS = {
    crisp: { sharpness: 35, contrast: 110, vibrance: 118 },
    hdr: { sharpness: 50, contrast: 122, vibrance: 136 },
    clean: { sharpness: 15, contrast: 104, vibrance: 106 },
    reset: { sharpness: 0, contrast: 100, vibrance: 100 },
  };

  const fileProtocolBanner = document.getElementById("fileProtocolBanner");
  const fileWarning = document.getElementById("fileWarning");
  const fileCaution = document.getElementById("fileCaution");
  const videoDropzone = document.getElementById("videoDropzone");
  const videoFileInput = document.getElementById("videoFileInput");
  const videoMeta = document.getElementById("videoMeta");
  const videoPreviewWrap = document.getElementById("videoPreviewWrap");
  const videoPreview = document.getElementById("videoPreview");
  const videoPreviewAfter = document.getElementById("videoPreviewAfter");
  const previewStage = document.getElementById("previewStage");
  const previewStatusBadge = document.getElementById("previewStatusBadge");
  const splitSliderRow = document.getElementById("splitSliderRow");
  const splitRange = document.getElementById("splitRange");
  const previewModeButtons = Array.from(document.querySelectorAll(".mode-btn"));
  const presetChips = Array.from(document.querySelectorAll(".preset-chip"));
  const sharpnessRange = document.getElementById("sharpnessRange");
  const contrastRange = document.getElementById("contrastRange");
  const vibranceRange = document.getElementById("vibranceRange");
  const sharpnessVal = document.getElementById("sharpnessVal");
  const contrastVal = document.getElementById("contrastVal");
  const vibranceVal = document.getElementById("vibranceVal");
  const aspectSelect = document.getElementById("aspectSelect");
  const bitrateSelect = document.getElementById("bitrateSelect");
  const engineSelect = document.getElementById("engineSelect");
  const metaName = document.getElementById("metaName");
  const metaRes = document.getElementById("metaRes");
  const metaDuration = document.getElementById("metaDuration");
  const metaSize = document.getElementById("metaSize");
  const fpsButtons = Array.from(document.querySelectorAll(".fps-btn"));
  const advancedToggleBtn = document.getElementById("advancedToggleBtn");
  const advancedPanel = document.getElementById("advancedPanel");
  const ffmpegCommandEl = document.getElementById("ffmpegCommand");
  const copyFfmpegBtn = document.getElementById("copyFfmpegBtn");
  const copyFfmpegLabel = document.getElementById("copyFfmpegLabel");
  const convertBtn = document.getElementById("convertBtn");
  const convertBtnLabel = document.getElementById("convertBtnLabel");
  const cancelBtn = document.getElementById("cancelBtn");
  const saveActions = document.getElementById("saveActions");
  const downloadBtn = document.getElementById("downloadBtn");
  const shareSaveBtn = document.getElementById("shareSaveBtn");
  const convertStatus = document.getElementById("convertStatus");
  const convertStatusText = document.getElementById("convertStatusText");
  const convertPercent = document.getElementById("convertPercent");
  const convertProgressFill = document.getElementById("convertProgressFill");

  let selectedFile = null;
  let targetFps = 60;
  let previewObjectUrl = null;
  let outputObjectUrl = null;
  let outputFileObj = null;
  let copyTimer = null;
  let ffmpegInstance = null;
  let currentProgress = 0;
  let isConverting = false;
  let cancelRequested = false;
  let activeRecorder = null;
  let activeRenderVideo = null;
  let activeRenderRaf = null;
  let activeRenderTracks = [];
  let hasRenderedOutput = false;
  let previewMode = "split";

  if (fileProtocolBanner && window.location.protocol === "file:") {
    fileProtocolBanner.hidden = false;
  }

  if (advancedToggleBtn && advancedPanel) {
    advancedToggleBtn.addEventListener("click", () => {
      const expanded = advancedToggleBtn.getAttribute("aria-expanded") === "true";
      advancedToggleBtn.setAttribute("aria-expanded", String(!expanded));
      advancedPanel.hidden = expanded;
    });
  }

  function getSettings() {
    const sharpness = sharpnessRange ? Number(sharpnessRange.value) : 35;
    const contrast = contrastRange ? Number(contrastRange.value) : 110;
    const vibrance = vibranceRange ? Number(vibranceRange.value) : 118;
    const aspect = aspectSelect ? aspectSelect.value : "9x16";
    const bitrate = bitrateSelect ? Number(bitrateSelect.value) : 14000000;
    const engine = engineSelect ? engineSelect.value : "fast";
    return { sharpness, contrast, vibrance, aspect, bitrate, engine, fps: targetFps };
  }

  function sanitizeBaseName(fileName) {
    const withoutExt = fileName.replace(/\.[^.]+$/, "");
    return withoutExt.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "video";
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "—";
    const total = Math.round(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
  }

  function buildFilterGraph(s) {
    const parts = [];
    if (s.aspect === "9x16") {
      parts.push(
        "scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos",
        "pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black"
      );
    } else {
      parts.push("scale=-2:'min(1080,ih)':flags=lanczos");
    }
    if (s.sharpness > 0) {
      const amount = (s.sharpness / 100 * 1.4).toFixed(2);
      parts.push(`unsharp=5:5:${amount}:5:5:0.0`);
    }
    if (s.contrast !== 100 || s.vibrance !== 100) {
      const c = (s.contrast / 100).toFixed(2);
      const sat = (s.vibrance / 100).toFixed(2);
      parts.push(`eq=contrast=${c}:saturation=${sat}`);
    }
    parts.push("setsar=1", "format=yuv420p");
    return parts.join(",");
  }

  function buildCliCommand(fileName) {
    const s = getSettings();
    const inputName = (fileName || "input.mp4").replace(/"/g, '\\"');
    const outputName = `${sanitizeBaseName(fileName || "input.mp4")}_AxiQuality_1080p.mp4`;
    const maxRateM = Math.max(8, Math.round(s.bitrate / 1000000));
    const bufM = maxRateM * 2;
    return (
      `ffmpeg -i "${inputName}" ` +
      `-vf "${buildFilterGraph(s)}" ` +
      `-r ${s.fps} -vsync cfr ` +
      `-c:v libx264 -preset veryfast -crf 17 -maxrate ${maxRateM}M -bufsize ${bufM}M ` +
      `-pix_fmt yuv420p -movflags +faststart ` +
      `-c:a aac -b:a 192k -ar 48000 "${outputName}"`
    );
  }

  function updateCommandDisplay() {
    if (!ffmpegCommandEl) return;
    ffmpegCommandEl.textContent = buildCliCommand(selectedFile ? selectedFile.name : "input.mp4");
  }

  function applyLivePreviewFilter() {
    const s = getSettings();
    if (sharpnessVal) sharpnessVal.textContent = `${s.sharpness}%`;
    if (contrastVal) contrastVal.textContent = `${s.contrast}%`;
    if (vibranceVal) vibranceVal.textContent = `${s.vibrance}%`;

    // When showing the live preview (before rendering), mirror sliders with CSS filters.
    // Once the final processed video is loaded in "after", show it raw without double-filtering!
    if (videoPreviewAfter) {
      if (hasRenderedOutput) {
        videoPreviewAfter.style.filter = "none";
      } else {
        const extraContrast = s.contrast + Math.round(s.sharpness * 0.14);
        const bright = 100 + Math.round(s.sharpness * 0.04);
        videoPreviewAfter.style.filter = `contrast(${extraContrast}%) saturate(${s.vibrance}%) brightness(${bright}%)`;
      }
    }
    updateCommandDisplay();
  }

  function setPreviewMode(mode) {
    previewMode = mode;
    if (previewStage) previewStage.setAttribute("data-mode", mode);
    if (splitSliderRow) splitSliderRow.hidden = mode !== "split";
    previewModeButtons.forEach((btn) => {
      const active = btn.dataset.preview === mode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  previewModeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.preview) setPreviewMode(btn.dataset.preview);
    });
  });

  if (splitRange && previewStage) {
    splitRange.addEventListener(
      "input",
      () => {
        previewStage.style.setProperty("--split", `${splitRange.value}%`);
      },
      { passive: true }
    );
  }

  // Keep After preview video synced cleanly with Before preview controls
  if (videoPreview && videoPreviewAfter) {
    const syncAfterTime = () => {
      if (Math.abs(videoPreviewAfter.currentTime - videoPreview.currentTime) > 0.08) {
        try {
          videoPreviewAfter.currentTime = videoPreview.currentTime;
        } catch {
          // Ignore seek errors before metadata is ready
        }
      }
    };
    videoPreview.addEventListener("play", () => {
      syncAfterTime();
      videoPreviewAfter.play().catch(() => {});
    });
    videoPreview.addEventListener("pause", () => {
      videoPreviewAfter.pause();
    });
    videoPreview.addEventListener("seeked", syncAfterTime);
    videoPreview.addEventListener("ratechange", () => {
      videoPreviewAfter.playbackRate = videoPreview.playbackRate;
    });
  }

  function applyPreset(name) {
    const p = PRESETS[name];
    if (!p) return;
    if (sharpnessRange) sharpnessRange.value = String(p.sharpness);
    if (contrastRange) contrastRange.value = String(p.contrast);
    if (vibranceRange) vibranceRange.value = String(p.vibrance);
    presetChips.forEach((c) => c.classList.toggle("is-active", c.dataset.preset === name));
    applyLivePreviewFilter();
  }

  presetChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      if (chip.dataset.preset) applyPreset(chip.dataset.preset);
    });
  });

  [sharpnessRange, contrastRange, vibranceRange].forEach((input) => {
    if (!input) return;
    input.addEventListener(
      "input",
      () => {
        presetChips.forEach((c) => c.classList.remove("is-active"));
        applyLivePreviewFilter();
      },
      { passive: true }
    );
  });

  [aspectSelect, bitrateSelect, engineSelect].forEach((sel) => {
    if (!sel) return;
    sel.addEventListener("change", updateCommandDisplay);
  });

  function setWarning(message) {
    if (!fileWarning) return;
    fileWarning.textContent = message || "";
    fileWarning.hidden = !message;
  }

  function setCaution(message) {
    if (!fileCaution) return;
    fileCaution.textContent = message || "";
    fileCaution.hidden = !message;
  }

  function setProgress(ratio, label, allowDecrease = false) {
    const clamped = Math.max(0, Math.min(1, ratio));
    currentProgress = allowDecrease ? clamped : Math.max(currentProgress, clamped);
    const pct = Math.round(currentProgress * 100);
    if (convertStatus) convertStatus.hidden = false;
    if (convertStatusText && label) convertStatusText.textContent = label;
    if (convertPercent) convertPercent.textContent = `${pct}%`;
    if (convertProgressFill) {
      convertProgressFill.style.transform = `scaleX(${currentProgress.toFixed(4)})`;
    }
  }

  function clearOutput() {
    hasRenderedOutput = false;
    if (outputObjectUrl) {
      URL.revokeObjectURL(outputObjectUrl);
      outputObjectUrl = null;
    }
    outputFileObj = null;
    if (saveActions) saveActions.hidden = true;
    if (downloadBtn) {
      downloadBtn.setAttribute("href", "#");
      downloadBtn.setAttribute("download", "");
    }
    if (shareSaveBtn) shareSaveBtn.hidden = true;
    if (previewStatusBadge) previewStatusBadge.textContent = "Live Enhanced Preview";
    if (videoPreviewAfter && previewObjectUrl) {
      videoPreviewAfter.src = previewObjectUrl;
    }
    applyLivePreviewFilter();
  }

  function pauseAndClearPreview() {
    [videoPreview, videoPreviewAfter].forEach((vid) => {
      if (!vid) return;
      try {
        vid.pause();
      } catch {
        // Ignore
      }
      vid.removeAttribute("src");
      vid.load();
    });
    if (videoPreviewWrap) videoPreviewWrap.hidden = true;
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
  }

  function resetSelection() {
    pauseAndClearPreview();
    selectedFile = null;
    clearOutput();
    setCaution("");
    if (videoMeta) videoMeta.classList.add("is-empty");
    if (metaName) metaName.textContent = "—";
    if (metaRes) metaRes.textContent = "—";
    if (metaDuration) metaDuration.textContent = "—";
    if (metaSize) metaSize.textContent = "—";
    if (convertBtn) convertBtn.disabled = true;
    if (convertStatus) convertStatus.hidden = true;
    if (videoFileInput) videoFileInput.value = "";
    updateCommandDisplay();
  }

  function canShareFile(file) {
    if (!file || typeof navigator.share !== "function" || typeof navigator.canShare !== "function") {
      return false;
    }
    try {
      return navigator.canShare({ files: [file] });
    } catch {
      return false;
    }
  }

  function updateSafetyCaution(file, widthPx, heightPx, durationSec) {
    const notes = [];
    if (file.size > WARN_FILE_BYTES) {
      notes.push(`large file (${formatBytes(file.size)})`);
    }
    if (Number.isFinite(durationSec) && durationSec > WARN_DURATION_SEC) {
      notes.push(`long duration (${formatDuration(durationSec)})`);
    }
    if (widthPx * heightPx > 2560 * 1440) {
      notes.push(`high source resolution (${widthPx}×${heightPx})`);
    }
    if (notes.length > 0) {
      setCaution(
        `Memory notice: ${notes.join(", ")}. On older phones or low-RAM tabs, trim the clip or use the bundled Windows tool below for faster encoding.`
      );
    } else {
      setCaution("");
    }
  }

  function isSupportedVideo(file) {
    if (!file) return false;
    if (file.type && ALLOWED_MIME_SET.has(file.type.toLowerCase())) return true;
    return ALLOWED_EXT_RE.test(file.name);
  }

  function readLocalVideoMetadata(file) {
    if (!isSupportedVideo(file)) {
      resetSelection();
      setWarning(
        `Unsupported file "${file.name}". Please choose an MP4, MOV, or WebM video.`
      );
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      resetSelection();
      setWarning(
        `File too large (${formatBytes(file.size)}). Maximum allowed size is 400 MB to prevent browser crashes.`
      );
      return;
    }

    setWarning("");
    setCaution("");
    pauseAndClearPreview();

    selectedFile = file;
    clearOutput();
    updateCommandDisplay();

    if (convertBtn) convertBtn.disabled = false;
    if (convertStatus) convertStatus.hidden = true;
    if (videoMeta) videoMeta.classList.remove("is-empty");
    if (metaName) metaName.textContent = file.name;
    if (metaSize) metaSize.textContent = formatBytes(file.size);
    if (metaRes) metaRes.textContent = "Reading…";
    if (metaDuration) metaDuration.textContent = "Reading…";

    const url = URL.createObjectURL(file);
    previewObjectUrl = url;

    if (videoPreview && videoPreviewWrap) {
      videoPreview.onloadedmetadata = () => {
        if (previewObjectUrl !== url) return;
        const w = videoPreview.videoWidth || 0;
        const h = videoPreview.videoHeight || 0;
        if (metaRes) metaRes.textContent = w && h ? `${w}×${h}` : "Unknown";
        if (metaDuration) metaDuration.textContent = formatDuration(videoPreview.duration);
        updateSafetyCaution(file, w, h, videoPreview.duration);
        videoPreviewWrap.hidden = false;
        setPreviewMode("split");
        applyLivePreviewFilter();
      };

      videoPreview.onerror = () => {
        if (previewObjectUrl !== url) return;
        setWarning(
          "This browser cannot decode that video codec (common with HEVC/H.265 MOV files). Try MP4 (H.264), or use the bundled Windows .bat tool below."
        );
        if (metaRes) metaRes.textContent = "Decode error";
        if (metaDuration) metaDuration.textContent = "—";
        videoPreviewWrap.hidden = true;
      };

      videoPreview.src = url;
      if (videoPreviewAfter) {
        videoPreviewAfter.src = url;
        applyLivePreviewFilter();
      }
    }
  }

  if (videoFileInput) {
    videoFileInput.addEventListener("change", () => {
      const file = videoFileInput.files && videoFileInput.files[0];
      if (file) readLocalVideoMetadata(file);
    });
  }

  if (videoDropzone) {
    ["dragenter", "dragover"].forEach((evt) => {
      videoDropzone.addEventListener(evt, (event) => {
        event.preventDefault();
        videoDropzone.classList.add("is-dragover");
      });
    });

    ["dragleave", "drop"].forEach((evt) => {
      videoDropzone.addEventListener(evt, (event) => {
        event.preventDefault();
        videoDropzone.classList.remove("is-dragover");
      });
    });

    videoDropzone.addEventListener("drop", (event) => {
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) readLocalVideoMetadata(file);
    });
  }

  fpsButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextFps = Number(btn.dataset.fps);
      if (!nextFps) return;
      targetFps = nextFps;
      fpsButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      updateCommandDisplay();
    });
  });

  /* ---------- Shared Clipboard Copy Helper (works on https://, http://, and file://) ---------- */
  async function copyTextToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback below
      }
    }

    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    document.body.removeChild(area);
    return copied;
  }

  /* ---------- Quick Copy Button for Permanent Discord Invite ---------- */
  const copyDiscordBtn = document.getElementById("copyDiscordBtn");
  const copyDiscordLabel = document.getElementById("copyDiscordLabel");
  let discordCopyTimer = null;

  if (copyDiscordBtn) {
    copyDiscordBtn.addEventListener("click", async () => {
      const inviteUrl = copyDiscordBtn.getAttribute("data-copy-url") || "https://discord.gg/9BvQz5Gq2E";
      const copied = await copyTextToClipboard(inviteUrl);

      if (copyDiscordLabel) copyDiscordLabel.textContent = copied ? "Copied!" : "Failed";
      copyDiscordBtn.classList.toggle("is-copied", copied);
      window.clearTimeout(discordCopyTimer);
      discordCopyTimer = window.setTimeout(() => {
        if (copyDiscordLabel) copyDiscordLabel.textContent = "Copy";
        copyDiscordBtn.classList.remove("is-copied");
      }, 2000);
    });
  }

  if (copyFfmpegBtn) {
    copyFfmpegBtn.addEventListener("click", async () => {
      const cmd = ffmpegCommandEl ? ffmpegCommandEl.textContent || "" : "";
      const copied = await copyTextToClipboard(cmd);

      if (copyFfmpegLabel) copyFfmpegLabel.textContent = copied ? "Copied" : "Copy failed";
      copyFfmpegBtn.classList.toggle("is-copied", copied);
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => {
        if (copyFfmpegLabel) copyFfmpegLabel.textContent = "Copy";
        copyFfmpegBtn.classList.remove("is-copied");
      }, 1800);
    });
  }

  if (shareSaveBtn) {
    shareSaveBtn.addEventListener("click", async () => {
      if (!outputFileObj) return;
      try {
        await navigator.share({
          files: [outputFileObj],
          title: outputFileObj.name,
        });
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    });
  }

  /* ---------- Fast Unsharp-Mask Sharpening Helper (Canvas 3x3 Convolution) ---------- */
  function applySharpenCanvas(ctx2d, w, h, strength) {
    if (strength <= 0) return;
    const amt = (strength / 100) * 0.72; // Tasteful crispness without haloing
    const imgData = ctx2d.getImageData(0, 0, w, h);
    const src = imgData.data;
    const out = new Uint8ClampedArray(src);
    const row = w * 4;

    for (let y = 1; y < h - 1; y += 1) {
      const yOff = y * row;
      for (let x = 1; x < w - 1; x += 1) {
        const i = yOff + x * 4;
        for (let c = 0; c < 3; c += 1) {
          const center = src[i + c];
          const blur =
            (src[i - row + c] + src[i + row + c] + src[i - 4 + c] + src[i + 4 + c]) * 0.25;
          out[i + c] = center + (center - blur) * amt;
        }
      }
    }
    imgData.data.set(out);
    ctx2d.putImageData(imgData, 0, 0);
  }

  function pickRecorderMimeType() {
    const candidates = [
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4",
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ];
    if (typeof MediaRecorder === "undefined") return "";
    for (let i = 0; i < candidates.length; i += 1) {
      if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return "";
  }

  function cleanupFastRender() {
    if (activeRenderRaf !== null) {
      window.cancelAnimationFrame(activeRenderRaf);
      activeRenderRaf = null;
    }
    if (activeRenderVideo) {
      try {
        activeRenderVideo.pause();
        activeRenderVideo.removeAttribute("src");
        activeRenderVideo.load();
      } catch {
        // Ignore
      }
      activeRenderVideo = null;
    }
    if (activeRenderTracks.length > 0) {
      activeRenderTracks.forEach((t) => {
        try { t.stop(); } catch { /* ignore */ }
      });
      activeRenderTracks = [];
    }
    activeRecorder = null;
  }

  /* ---------- Engine 1: Fast Zero-Setup Canvas + MediaRecorder ---------- */
  async function enhanceWithCanvasEngine(file, settings) {
    if (typeof MediaRecorder === "undefined") {
      throw new Error("MediaRecorder is not supported in this browser. Switch Engine to FFmpeg.wasm.");
    }

    const mimeType = pickRecorderMimeType();
    if (!mimeType) {
      throw new Error("No supported video recording codec found. Switch Engine to FFmpeg.wasm.");
    }
    const isMp4 = mimeType.startsWith("video/mp4");
    const ext = isMp4 ? "mp4" : "webm";

    setProgress(0.05, "Preparing canvas engine...", true);

    const srcUrl = URL.createObjectURL(file);
    const vid = document.createElement("video");
    vid.muted = false;
    vid.playsInline = true;
    vid.preload = "auto";
    vid.src = srcUrl;
    activeRenderVideo = vid;

    await new Promise((resolve, reject) => {
      vid.onloadedmetadata = resolve;
      vid.onerror = () => reject(new Error("Could not decode this video in browser."));
    });

    if (cancelRequested) {
      URL.revokeObjectURL(srcUrl);
      throw new Error("CANCELLED");
    }

    const srcW = vid.videoWidth || 1080;
    const srcH = vid.videoHeight || 1920;
    let outW;
    let outH;

    if (settings.aspect === "9x16") {
      outW = 1080;
      outH = 1920;
    } else {
      const scale = Math.min(1, 1080 / Math.max(srcH, 1));
      outW = Math.max(2, Math.round((srcW * scale) / 2) * 2);
      outH = Math.max(2, Math.round((srcH * scale) / 2) * 2);
    }

    const offCanvas = document.createElement("canvas");
    offCanvas.width = outW;
    offCanvas.height = outH;
    const offCtx = offCanvas.getContext("2d", { willReadFrequently: settings.sharpness > 0 });
    offCtx.imageSmoothingEnabled = true;
    offCtx.imageSmoothingQuality = "high";

    // Fit preserving aspect ratio (no cropping)
    const fitScale = Math.min(outW / srcW, outH / srcH);
    const drawW = Math.round(srcW * fitScale);
    const drawH = Math.round(srcH * fitScale);
    const drawX = Math.floor((outW - drawW) / 2);
    const drawY = Math.floor((outH - drawH) / 2);

    const filterCss = `contrast(${settings.contrast}%) saturate(${settings.vibrance}%)`;
    const canvasStream = offCanvas.captureStream(settings.fps);
    activeRenderTracks = canvasStream.getTracks();

    // Preserve audio track when browser supports captureStream on <video>
    try {
      const vidStream =
        typeof vid.captureStream === "function"
          ? vid.captureStream()
          : typeof vid.mozCaptureStream === "function"
            ? vid.mozCaptureStream()
            : null;
      if (vidStream) {
        vidStream.getAudioTracks().forEach((track) => {
          canvasStream.addTrack(track);
          activeRenderTracks.push(track);
        });
      }
    } catch {
      // Proceed video-only if audio capture is unavailable
    }

    // Mute speaker output during rendering while preserving stream track
    vid.volume = 0;

    const chunks = [];
    const recorder = new MediaRecorder(canvasStream, {
      mimeType,
      videoBitsPerSecond: settings.bitrate,
    });
    activeRecorder = recorder;

    const donePromise = new Promise((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = (ev) => reject(ev.error || new Error("Recording error."));
      recorder.onstop = () => {
        if (cancelRequested) {
          reject(new Error("CANCELLED"));
          return;
        }
        resolve(new Blob(chunks, { type: isMp4 ? "video/mp4" : "video/webm" }));
      };
    });

    const duration = Math.max(vid.duration || 0.1, 0.1);
    setProgress(0.1, "Enhancing frames...");

    const drawFrame = () => {
      if (cancelRequested) {
        try { recorder.stop(); } catch { /* ignore */ }
        return;
      }

      offCtx.filter = "none";
      offCtx.fillStyle = "#000000";
      offCtx.fillRect(0, 0, outW, outH);

      offCtx.filter = filterCss;
      offCtx.drawImage(vid, drawX, drawY, drawW, drawH);
      offCtx.filter = "none";

      if (settings.sharpness > 0) {
        applySharpenCanvas(offCtx, outW, outH, settings.sharpness);
      }

      const ratio = 0.1 + Math.min(1, vid.currentTime / duration) * 0.85;
      setProgress(ratio, `Enhancing frames (${outW}×${outH})...`);

      if (!vid.ended && !vid.paused) {
        activeRenderRaf = window.requestAnimationFrame(drawFrame);
      }
    };

    vid.onended = () => {
      drawFrame();
      window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop();
      }, 80);
    };

    recorder.start(250);
    await vid.play();
    activeRenderRaf = window.requestAnimationFrame(drawFrame);

    let blob;
    try {
      blob = await donePromise;
    } finally {
      cleanupFastRender();
      URL.revokeObjectURL(srcUrl);
    }

    const outName = `${sanitizeBaseName(file.name)}_AxiQuality_1080p.${ext}`;
    return { blob, outName, mime: isMp4 ? "video/mp4" : "video/webm" };
  }

  /* ---------- Engine 2: Optional Lazy-Loaded FFmpeg.wasm (Exact MP4) ---------- */
  async function loadFfmpegWasm() {
    if (ffmpegInstance) return ffmpegInstance;

    const ffmpegBase = "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm";
    const utilBase = "https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.1/dist/esm";
    const stCoreBase = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd";
    const mtCoreBase = "https://cdn.jsdelivr.net/npm/@ffmpeg/core-mt@0.12.6/dist/umd";

    const [{ FFmpeg }, { fetchFile, toBlobURL }] = await Promise.all([
      import(`${ffmpegBase}/index.js`),
      import(`${utilBase}/index.js`),
    ]);

    const useMultiThread =
      window.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";

    const initCore = async (multi) => {
      const ffmpeg = new FFmpeg();
      ffmpeg.on("progress", ({ progress }) => {
        if (typeof progress === "number" && Number.isFinite(progress)) {
          const mapped = 0.18 + Math.max(0, Math.min(1, progress)) * 0.76;
          setProgress(mapped, "Encoding exact MP4...");
        }
      });

      const workerShim = URL.createObjectURL(
        new Blob([`import "${ffmpegBase}/worker.js";`], { type: "text/javascript" })
      );

      try {
        const config = {
          classWorkerURL: workerShim,
          coreURL: await toBlobURL(
            `${multi ? mtCoreBase : stCoreBase}/ffmpeg-core.js`,
            "text/javascript"
          ),
          wasmURL: await toBlobURL(
            `${multi ? mtCoreBase : stCoreBase}/ffmpeg-core.wasm`,
            "application/wasm"
          ),
        };
        if (multi) {
          config.workerURL = await toBlobURL(
            `${mtCoreBase}/ffmpeg-core.worker.js`,
            "text/javascript"
          );
        }
        await ffmpeg.load(config);
      } finally {
        URL.revokeObjectURL(workerShim);
      }

      return ffmpeg;
    };

    let ffmpeg;
    if (useMultiThread) {
      try {
        ffmpeg = await initCore(true);
      } catch {
        ffmpeg = await initCore(false);
      }
    } else {
      ffmpeg = await initCore(false);
    }

    ffmpegInstance = { ffmpeg, fetchFile };
    return ffmpegInstance;
  }

  async function enhanceWithWasmEngine(file, settings) {
    if (window.location.protocol === "file:") {
      throw new Error(
        "FFmpeg.wasm requires http:// or https://. Switch Engine to Fast Browser (Canvas) for instant offline use."
      );
    }

    setProgress(0.05, "Loading FFmpeg.wasm...", true);
    const { ffmpeg, fetchFile } = await loadFfmpegWasm();
    if (cancelRequested) throw new Error("CANCELLED");

    const extMatch = file.name.match(/\.[a-zA-Z0-9]+$/);
    const inputExt = extMatch ? extMatch[0].toLowerCase() : ".mp4";
    const inName = `input${inputExt}`;
    const outName = `${sanitizeBaseName(file.name)}_AxiQuality_1080p.mp4`;
    const maxRateM = Math.max(8, Math.round(settings.bitrate / 1000000));

    setProgress(0.16, "Reading video into memory...");
    await ffmpeg.writeFile(inName, await fetchFile(file));
    if (cancelRequested) throw new Error("CANCELLED");

    setProgress(0.18, "Encoding exact MP4...");
    await ffmpeg.exec([
      "-i", inName,
      "-vf", buildFilterGraph(settings),
      "-r", String(settings.fps),
      "-vsync", "cfr",
      "-c:v", "libx264",
      "-preset", "veryfast",
      "-crf", "17",
      "-maxrate", `${maxRateM}M`,
      "-bufsize", `${maxRateM * 2}M`,
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      "-c:a", "aac",
      "-b:a", "192k",
      "-ar", "48000",
      outName,
    ]);

    if (cancelRequested) throw new Error("CANCELLED");

    setProgress(0.95, "Finalizing...");
    const data = await ffmpeg.readFile(outName);
    const safeBytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data);
    const blob = new Blob([safeBytes], { type: "video/mp4" });

    await ffmpeg.deleteFile(inName).catch(() => {});
    await ffmpeg.deleteFile(outName).catch(() => {});

    return { blob, outName, mime: "video/mp4" };
  }

  /* ---------- Cancel Button ---------- */
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      if (!isConverting) return;
      cancelRequested = true;
      cancelBtn.disabled = true;
      setProgress(currentProgress, "Cancelling...", true);

      // Stop Canvas/MediaRecorder engine immediately
      if (activeRecorder && activeRecorder.state !== "inactive") {
        try { activeRecorder.stop(); } catch { /* ignore */ }
      }
      cleanupFastRender();

      // Terminate FFmpeg.wasm worker immediately if running
      if (ffmpegInstance && ffmpegInstance.ffmpeg) {
        try { ffmpegInstance.ffmpeg.terminate(); } catch { /* ignore */ }
        ffmpegInstance = null;
      }
    });
  }

  /* ---------- Optimize Action ---------- */
  if (convertBtn) {
    convertBtn.addEventListener("click", async () => {
      if (isConverting || !selectedFile) return;

      if (selectedFile.size > MAX_FILE_BYTES) {
        setWarning(
          `File too large (${formatBytes(selectedFile.size)}). Maximum allowed size is 400 MB.`
        );
        return;
      }

      const settings = getSettings();
      isConverting = true;
      cancelRequested = false;
      setWarning("");
      clearOutput();

      if (videoPreview) videoPreview.pause();
      if (videoPreviewAfter) videoPreviewAfter.pause();

      convertBtn.disabled = true;
      if (convertBtnLabel) convertBtnLabel.textContent = "Processing...";
      if (cancelBtn) {
        cancelBtn.hidden = false;
        cancelBtn.disabled = false;
      }

      try {
        const result =
          settings.engine === "wasm"
            ? await enhanceWithWasmEngine(selectedFile, settings)
            : await enhanceWithCanvasEngine(selectedFile, settings);

        outputObjectUrl = URL.createObjectURL(result.blob);
        outputFileObj = new File([result.blob], result.outName, { type: result.mime });
        hasRenderedOutput = true;

        if (videoPreviewAfter) {
          videoPreviewAfter.src = outputObjectUrl;
          videoPreviewAfter.style.filter = "none";
        }
        if (previewStatusBadge) {
          previewStatusBadge.textContent = "Showing Actual Processed Output";
        }
        setPreviewMode("split");

        if (downloadBtn) {
          downloadBtn.setAttribute("href", outputObjectUrl);
          downloadBtn.setAttribute("download", result.outName);
          downloadBtn.textContent = `Download ${result.mime === "video/mp4" ? "MP4" : "WebM"}`;
        }
        if (shareSaveBtn) shareSaveBtn.hidden = !canShareFile(outputFileObj);
        if (saveActions) saveActions.hidden = false;

        setProgress(1, `Done — ready (${formatBytes(result.blob.size)})`);
      } catch (err) {
        if (cancelRequested || (err && err.message === "CANCELLED")) {
          setProgress(0, "Cancelled.", true);
        } else {
          const message =
            err && err.message
              ? err.message
              : "Processing failed. Try the Fast Browser engine or copy the FFmpeg command.";
          setProgress(0, message, true);
        }
      } finally {
        isConverting = false;
        cancelRequested = false;
        if (cancelBtn) {
          cancelBtn.hidden = true;
          cancelBtn.disabled = false;
        }
        convertBtn.disabled = !selectedFile || selectedFile.size > MAX_FILE_BYTES;
        if (convertBtnLabel) convertBtnLabel.textContent = "Optimize";
      }
    });
  }

  /* ---------- Lifecycle, Scroll/Resize Rect Caching & Visibility Sync ---------- */
  function syncVisibilityState() {
    document.documentElement.classList.toggle("is-hidden", document.hidden);
    if (document.hidden || activeView !== "hub") {
      stopMainLoop();
    } else if (prefersReducedMotion) {
      renderParticles(0);
    } else {
      startMainLoop();
    }
  }

  let resizeTimer = null;
  window.addEventListener(
    "resize",
    () => {
      rectsDirty = true;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeCanvas();
        cacheCardRects();
        if (prefersReducedMotion || document.hidden || activeView !== "hub") {
          renderParticles(0);
        }
      }, 120);
    },
    { passive: true }
  );

  // Passive scroll marks cached card rects dirty (recomputed once on next hover, zero scroll jank)
  window.addEventListener(
    "scroll",
    () => {
      rectsDirty = true;
    },
    { passive: true }
  );

  document.addEventListener("visibilitychange", syncVisibilityState);

  window.addEventListener("beforeunload", () => {
    stopMainLoop();
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    if (outputObjectUrl) URL.revokeObjectURL(outputObjectUrl);
  });

  function addMediaListener(mq, handler) {
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", handler);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(handler);
    }
  }

  addMediaListener(reducedMotionQuery, (event) => {
    prefersReducedMotion = event.matches;
    if (prefersReducedMotion) {
      stopMainLoop();
      resetAllTilts();
      if (cursorLayer) cursorLayer.classList.remove("is-visible", "is-hover", "is-down");
      renderParticles(0);
    } else {
      syncVisibilityState();
    }
  });

  addMediaListener(finePointerQuery, (event) => {
    hasFinePointer = event.matches;
    if (!hasFinePointer) {
      resetAllTilts();
      if (cursorLayer) cursorLayer.classList.remove("is-visible", "is-hover", "is-down");
    }
  });

  /* ---------- Avoid Stale Service-Worker Caches from Prior Deployments ---------- */
  if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        registrations.forEach((reg) => {
          reg.unregister().catch(() => {});
        });
      })
      .catch(() => {});
  }

  /* ---------- Initialize & Snappy Intro Splash ("A" -> "x" -> "i") ---------- */
  const introSplash = document.getElementById("introSplash");
  const startsInQuality = window.location.hash === "#quality";

  function dismissIntroSplash(immediate = false) {
    if (!introSplash) return;
    if (immediate) {
      introSplash.remove();
      return;
    }
    if (typeof window.__axiDismissSplash === "function") {
      window.__axiDismissSplash();
    } else {
      introSplash.classList.add("is-done");
      window.setTimeout(() => introSplash.remove(), 360);
    }
    window.setTimeout(cacheCardRects, 380);
  }

  updateCommandDisplay();
  resizeCanvas();

  if (startsInQuality) {
    dismissIntroSplash(true);
    setViewImmediate("quality");
  } else {
    setViewImmediate("hub");
    window.requestAnimationFrame(cacheCardRects);
    if (prefersReducedMotion) {
      dismissIntroSplash(true);
      renderParticles(0);
    } else {
      syncVisibilityState();
      // Hold briefly after "i" lands (~0.76s), then smoothly fade/slide out (~0.34s)
      window.setTimeout(() => dismissIntroSplash(false), 760);
    }
  }
})();
