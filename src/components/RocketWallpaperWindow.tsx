import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";
import {
  buildMediaUrl,
  type WallpaperRuntimeStatus,
  type WallpaperStoreConfig,
} from "../types/wallpaper";
import type { WidgetTelemetryPayload } from "../types/widgets";

const THEME_ACCENT_RGB: Record<string, [string, string, string]> = {
  dark: ["#22c55e", "#a855f7", "#090a10"],
  purple: ["#c084fc", "#22c55e", "#120720"],
  light: ["#16a34a", "#38bdf8", "#0f172a"],
  ocean: ["#38bdf8", "#34d399", "#020b1c"],
  professional: ["#64748b", "#38bdf8", "#0c1017"],
  futuristic: ["#22d3ee", "#a855f7", "#070a10"],
  carbon: ["#f59e0b", "#22c55e", "#0d0b09"],
  emerald: ["#10b981", "#2dd4bf", "#03120f"],
  sunset: ["#f43f5e", "#a855f7", "#14071c"],
  aurora: ["#2dd4bf", "#38bdf8", "#05131e"],
};

function readAppTheme(): string {
  try {
    return localStorage.getItem("whalerocket_theme") || "dark";
  } catch {
    return "dark";
  }
}

export function RocketWallpaperWindow() {
  const [config, setConfig] = useState<WallpaperStoreConfig | null>(null);
  const [runtime, setRuntime] = useState<WallpaperRuntimeStatus>({
    autoPaused: false,
    pauseReason: null,
    mediaServerPort: 0,
  });
  const [appTheme, setAppTheme] = useState<string>(readAppTheme);
  const telemetryRef = useRef<{ load: number; temp: number }>({
    load: 18,
    temp: 46,
  });
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    invoke<WallpaperStoreConfig>("get_wallpaper_config")
      .then((c) => setConfig(c))
      .catch(() => {});

    invoke<WallpaperRuntimeStatus>("get_wallpaper_runtime_status")
      .then((r) => setRuntime(r))
      .catch(() => {});

    const uCfg = listen<WallpaperStoreConfig>(
      "wr-wallpaper-config-updated",
      (ev) => {
        if (ev.payload) setConfig(ev.payload);
      }
    );
    const uRun = listen<WallpaperRuntimeStatus>(
      "wr-wallpaper-runtime",
      (ev) => {
        if (ev.payload) setRuntime(ev.payload);
      }
    );
    const uTheme = listen<{ theme?: string }>("wr-theme-changed", (ev) => {
      if (ev.payload?.theme) setAppTheme(ev.payload.theme);
    });
    const uTel = listen<WidgetTelemetryPayload>("wr-widget-telemetry", (ev) => {
      if (!ev.payload) return;
      const load = Math.max(ev.payload.cpuUsage, ev.payload.gpuUsage ?? 0);
      const temp = Math.max(ev.payload.cpuTemp ?? 45, ev.payload.gpuTemp ?? 45);
      telemetryRef.current = { load, temp };
    });

    return () => {
      uCfg.then((f) => f()).catch(() => {});
      uRun.then((f) => f()).catch(() => {});
      uTheme.then((f) => f()).catch(() => {});
      uTel.then((f) => f()).catch(() => {});
    };
  }, []);

  const currentLabel = (() => {
    try {
      return getCurrentWindow().label;
    } catch {
      return "rocket-wallpaper";
    }
  })();
  const isSecondaryMonitor = currentLabel.startsWith("rocket-wallpaper-");
  const monitorIndex = isSecondaryMonitor
    ? Number(currentLabel.slice("rocket-wallpaper-".length)) || 1
    : 0;
  const pausedThisMonitor = Boolean(
    runtime.pausedMonitors?.includes(currentLabel)
  );

  const isPaused = Boolean(
    config?.pausedManually || runtime.autoPaused || pausedThisMonitor
  );
  const perMonitorPick =
    config?.monitorTarget === "per-monitor"
      ? config.perMonitorItems?.[`monitor-${monitorIndex}`]
      : undefined;
  const activeId = perMonitorPick || config?.activeItemId || null;
  const activeSceneKey = activeId?.startsWith("scene:")
    ? activeId.slice("scene:".length)
    : null;
  const activeFileItem =
    activeId && !activeSceneKey
      ? config?.items.find((it) => it.id === activeId) ?? null
      : null;

  // Listen to loop sync broadcast from primary monitor when duplicating videos
  useEffect(() => {
    if (!isSecondaryMonitor) return;
    const uSync = listen("wr-wallpaper-sync-loop", () => {
      const v = videoRef.current;
      if (v && config?.monitorTarget === "all") {
        try {
          v.currentTime = 0;
        } catch {
          // ignore
        }
      }
    });
    return () => {
      uSync.then((f) => f()).catch(() => {});
    };
  }, [isSecondaryMonitor, config?.monitorTarget]);

  // Sync HTML5 Video playback, speed, mute/volume & zero-CPU pause
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !config || activeFileItem?.kind !== "video") return;
    v.muted = config.visual.muted || isSecondaryMonitor;
    v.volume = Math.max(0, Math.min(1, config.visual.volume));
    v.playbackRate = Math.max(0.25, Math.min(2, config.visual.speed || 1));

    if (isPaused) {
      v.pause();
    } else {
      v.play().catch(() => {});
    }
  }, [
    isPaused,
    activeFileItem?.id,
    activeFileItem?.kind,
    config?.visual.muted,
    config?.visual.volume,
    config?.visual.speed,
  ]);

  // Lightweight Canvas 2D renderer for built-in scenes with strict FPS cap & full stop when paused
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeSceneKey || !config) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      // Full native resolution up to 5K wide (multi-monitor) for razor-sharp abstract scenes
      const dpr = Math.max(1.25, Math.min(2.5, window.devicePixelRatio || 1));
      canvas.width = Math.min(5120, Math.max(1920, Math.floor(window.innerWidth * dpr)));
      canvas.height = Math.min(2160, Math.max(1080, Math.floor(window.innerHeight * dpr)));
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
    };
    resize();
    window.addEventListener("resize", resize);

    const stars = Array.from({ length: 110 }, () => ({
      x: Math.random(),
      y: Math.random(),
      z: Math.random() * 0.9 + 0.1,
    }));
    const drops = Array.from({ length: 75 }, () => ({
      x: Math.random(),
      y: Math.random(),
      len: 18 + Math.random() * 42,
      spd: 0.004 + Math.random() * 0.009,
    }));
    const nodes = Array.from({ length: 46 }, () => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.0012,
      vy: (Math.random() - 0.5) * 0.0012,
    }));
    const clouds = Array.from({ length: 9 }, (_, i) => ({
      x: (i / 9) * 1.3 - 0.15,
      y: 0.14 + (i % 4) * 0.14,
      scale: 0.75 + (i % 3) * 0.32,
      spd: 0.006 + (i % 4) * 0.0025,
    }));
    const bubbles = Array.from({ length: 42 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 2 + Math.random() * 6,
      spd: 0.018 + Math.random() * 0.032,
    }));
    const fireflies = Array.from({ length: 38 }, () => ({
      x: Math.random(),
      y: 0.25 + Math.random() * 0.7,
      phase: Math.random() * Math.PI * 2,
      vx: (Math.random() - 0.5) * 0.015,
      vy: (Math.random() - 0.5) * 0.012,
    }));
    const petals = Array.from({ length: 36 }, () => ({
      x: Math.random(),
      y: Math.random(),
      sz: 4 + Math.random() * 6,
      rot: Math.random() * Math.PI * 2,
      spdY: 0.025 + Math.random() * 0.03,
      spdX: 0.018 + Math.random() * 0.02,
    }));

    const fpsCap = config.visual.fpsLimit >= 60 ? 60 : 30;
    const minFrameMs = 1000 / fpsCap;
    const speed = Math.max(0.4, Math.min(1.8, config.visual.speed || 1));
    const palette = config.visual.syncThemeColors
      ? (THEME_ACCENT_RGB[appTheme] ?? THEME_ACCENT_RGB.dark)
      : THEME_ACCENT_RGB.dark;

    let rafId = 0;
    let lastDraw = 0;
    let t = 0;

    const drawFrame = (now: number) => {
      if (!isPaused) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
      if (now - lastDraw < minFrameMs) return;
      const dt = Math.min(0.08, (now - lastDraw) / 1000 || 0.033);
      lastDraw = now;
      t += dt * speed;

      const w = canvas.width;
      const h = canvas.height;
      const [c1, c2, bg] = palette;

      if (activeSceneKey === "reactive") {
        const { load, temp } = telemetryRef.current;
        const hot = temp >= 76 || load >= 78;
        const warm = !hot && (temp >= 62 || load >= 45);
        const primary = hot ? "#f43f5e" : warm ? "#a855f7" : c1;
        const secondary = hot ? "#f59e0b" : warm ? "#38bdf8" : c2;
        const pulseSpeed = 1 + (load / 100) * 2.2;

        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        for (let i = 0; i < 3; i++) {
          const cx = w * (0.28 + 0.22 * i + Math.sin(t * 0.45 * pulseSpeed + i * 2.1) * 0.14);
          const cy = h * (0.5 + Math.cos(t * 0.35 * pulseSpeed + i * 1.7) * 0.22);
          const r = Math.max(w, h) * (0.38 + (load / 100) * 0.12);
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          g.addColorStop(0, i % 2 === 0 ? `${primary}55` : `${secondary}48`);
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
      } else if (activeSceneKey === "aurora") {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        for (let band = 0; band < 4; band++) {
          ctx.beginPath();
          const baseY = h * (0.3 + band * 0.14);
          ctx.moveTo(0, h);
          for (let x = 0; x <= w; x += 28) {
            const wave =
              Math.sin(x * 0.003 + t * (0.5 + band * 0.12) + band) * 58 +
              Math.cos(x * 0.0018 - t * 0.35 + band * 2) * 36;
            ctx.lineTo(x, baseY + wave);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          const g = ctx.createLinearGradient(0, baseY - 90, 0, h);
          g.addColorStop(0, band % 2 === 0 ? `${c1}44` : `${c2}3a`);
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.fill();
        }
      } else if (activeSceneKey === "stars") {
        ctx.fillStyle = "#04060d";
        ctx.fillRect(0, 0, w, h);
        for (const s of stars) {
          s.y += dt * speed * 0.03 * s.z;
          if (s.y > 1) {
            s.y = 0;
            s.x = Math.random();
          }
          const alpha = 0.25 + s.z * 0.75;
          ctx.fillStyle = `rgba(226, 232, 240, ${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(s.x * w, s.y * h, s.z * 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (activeSceneKey === "neon-rain") {
        ctx.fillStyle = "rgba(8, 6, 18, 0.28)";
        ctx.fillRect(0, 0, w, h);
        ctx.lineWidth = 1.8;
        for (let i = 0; i < drops.length; i++) {
          const d = drops[i];
          d.y += d.spd * speed;
          if (d.y > 1.1) {
            d.y = -0.1;
            d.x = Math.random();
          }
          ctx.strokeStyle = i % 2 === 0 ? `${c1}aa` : `${c2}aa`;
          ctx.beginPath();
          ctx.moveTo(d.x * w, d.y * h);
          ctx.lineTo(d.x * w, d.y * h + d.len);
          ctx.stroke();
        }
      } else if (activeSceneKey === "liquid") {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 4; i++) {
          const cx = w * (0.2 + 0.2 * i + Math.sin(t * 0.35 + i * 1.6) * 0.16);
          const cy = h * (0.45 + Math.cos(t * 0.28 + i * 2.1) * 0.24);
          const rad = Math.max(w, h) * 0.42;
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
          g.addColorStop(0, i % 2 === 0 ? `${c2}50` : `${c1}44`);
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
      } else if (activeSceneKey === "planets") {
        // Deep Space + Ringed Planet + Orbiting Moon
        const bgGrad = ctx.createRadialGradient(w * 0.65, h * 0.38, 10, w * 0.5, h * 0.5, w * 0.85);
        bgGrad.addColorStop(0, "#1b143b");
        bgGrad.addColorStop(0.55, "#090b18");
        bgGrad.addColorStop(1, "#03040a");
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        for (const s of stars) {
          const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(t * 0.8 + s.x * 20));
          ctx.fillStyle = `rgba(226,232,240,${(twinkle * s.z).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(s.x * w, s.y * h, s.z * 1.8, 0, Math.PI * 2);
          ctx.fill();
        }

        const px = w * 0.62;
        const py = h * 0.44;
        const pr = Math.min(w, h) * 0.18;

        // Back ring
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(-0.28);
        ctx.strokeStyle = `${c2}66`;
        ctx.lineWidth = pr * 0.14;
        ctx.beginPath();
        ctx.ellipse(0, 0, pr * 1.85, pr * 0.42, 0, Math.PI, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Planet body
        const pGrad = ctx.createRadialGradient(px - pr * 0.35, py - pr * 0.35, pr * 0.1, px, py, pr);
        pGrad.addColorStop(0, c2);
        pGrad.addColorStop(0.55, "#312e81");
        pGrad.addColorStop(1, "#090b1a");
        ctx.fillStyle = pGrad;
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();

        // Front ring
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(-0.28);
        ctx.strokeStyle = `${c1}88`;
        ctx.lineWidth = pr * 0.11;
        ctx.beginPath();
        ctx.ellipse(0, 0, pr * 1.85, pr * 0.42, 0, 0, Math.PI);
        ctx.stroke();
        ctx.restore();

        // Orbiting moon
        const mx = px + Math.cos(t * 0.32) * pr * 2.3;
        const my = py + Math.sin(t * 0.32) * pr * 0.72;
        ctx.fillStyle = "#e2e8f0";
        ctx.beginPath();
        ctx.arc(mx, my, pr * 0.14, 0, Math.PI * 2);
        ctx.fill();
      } else if (activeSceneKey === "blue-sky") {
        // Vibrant Blue Sky + Drifting Soft Clouds
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, "#0369a1");
        sky.addColorStop(0.55, "#38bdf8");
        sky.addColorStop(1, "#bae6fd");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        // Warm sun glow
        const sun = ctx.createRadialGradient(w * 0.82, h * 0.18, 8, w * 0.82, h * 0.18, w * 0.28);
        sun.addColorStop(0, "rgba(254, 249, 195, 0.92)");
        sun.addColorStop(0.35, "rgba(254, 240, 138, 0.35)");
        sun.addColorStop(1, "transparent");
        ctx.fillStyle = sun;
        ctx.fillRect(0, 0, w, h);

        for (const cl of clouds) {
          cl.x += cl.spd * dt * speed;
          if (cl.x > 1.2) cl.x = -0.25;
          const cx = cl.x * w;
          const cy = cl.y * h;
          const r = 44 * cl.scale;
          ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.arc(cx + r * 0.85, cy - r * 0.15, r * 0.85, 0, Math.PI * 2);
          ctx.arc(cx + r * 1.6, cy + r * 0.08, r * 0.72, 0, Math.PI * 2);
          ctx.arc(cx - r * 0.75, cy + r * 0.12, r * 0.68, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (activeSceneKey === "abstract-mountains") {
        // Layered Minimalist Abstract Mountains + Glowing Sun
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, "#1e1b4b");
        sky.addColorStop(0.45, "#9333ea");
        sky.addColorStop(0.75, "#f97316");
        sky.addColorStop(1, "#0f172a");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        const sunY = h * (0.42 + Math.sin(t * 0.15) * 0.03);
        const sunG = ctx.createRadialGradient(w * 0.5, sunY, 10, w * 0.5, sunY, h * 0.25);
        sunG.addColorStop(0, "#fef08a");
        sunG.addColorStop(0.5, "rgba(251, 146, 60, 0.55)");
        sunG.addColorStop(1, "transparent");
        ctx.fillStyle = sunG;
        ctx.fillRect(0, 0, w, h);

        const layers = [
          { y: 0.58, amp: 52, freq: 0.0024, color: "#3b175c" },
          { y: 0.68, amp: 44, freq: 0.0032, color: "#1e163d" },
          { y: 0.79, amp: 34, freq: 0.0042, color: "#0b0f1e" },
        ];
        layers.forEach((l, idx) => {
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let x = 0; x <= w; x += 24) {
            const yVal =
              h * l.y -
              Math.abs(Math.sin(x * l.freq + idx * 1.9 + t * 0.04 * (idx + 1))) * l.amp -
              Math.cos(x * l.freq * 0.5 + idx) * (l.amp * 0.45);
            ctx.lineTo(x, yVal);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle = l.color;
          ctx.fill();
        });
      } else if (activeSceneKey === "synthwave") {
        // Retro Synthwave Sun + Perspective Neon Grid
        const sky = ctx.createLinearGradient(0, 0, 0, h * 0.6);
        sky.addColorStop(0, "#0c041c");
        sky.addColorStop(0.65, "#3b0764");
        sky.addColorStop(1, "#db2777");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        const horizon = h * 0.58;
        const sr = Math.min(w, h) * 0.19;
        const sunGrad = ctx.createLinearGradient(0, horizon - sr * 1.6, 0, horizon);
        sunGrad.addColorStop(0, "#fde047");
        sunGrad.addColorStop(0.55, "#fb7185");
        sunGrad.addColorStop(1, "#a21caf");
        ctx.fillStyle = sunGrad;
        ctx.beginPath();
        ctx.arc(w * 0.5, horizon - sr * 0.3, sr, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#090414";
        ctx.fillRect(0, horizon, w, h - horizon);

        ctx.strokeStyle = "rgba(244, 114, 182, 0.45)";
        ctx.lineWidth = 1.4;
        for (let i = -8; i <= 8; i++) {
          ctx.beginPath();
          ctx.moveTo(w * 0.5 + i * 26, horizon);
          ctx.lineTo(w * 0.5 + i * 180, h);
          ctx.stroke();
        }
        const offset = (t * 0.45) % 1;
        for (let row = 0; row < 10; row++) {
          const prog = ((row + offset) / 10) ** 2;
          const y = horizon + prog * (h - horizon);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      } else if (activeSceneKey === "deep-ocean") {
        // Deep Ocean + Light Rays + Rising Bubbles
        const sea = ctx.createLinearGradient(0, 0, 0, h);
        sea.addColorStop(0, "#0e7490");
        sea.addColorStop(0.45, "#0c4a6e");
        sea.addColorStop(1, "#02111d");
        ctx.fillStyle = sea;
        ctx.fillRect(0, 0, w, h);

        for (let i = 0; i < 5; i++) {
          const rx = w * (0.12 + i * 0.2) + Math.sin(t * 0.4 + i) * 32;
          const ray = ctx.createLinearGradient(rx, 0, rx + 40, h * 0.8);
          ray.addColorStop(0, "rgba(165, 243, 252, 0.16)");
          ray.addColorStop(1, "transparent");
          ctx.fillStyle = ray;
          ctx.beginPath();
          ctx.moveTo(rx - 30, 0);
          ctx.lineTo(rx + 40, 0);
          ctx.lineTo(rx + 120, h * 0.85);
          ctx.lineTo(rx - 10, h * 0.85);
          ctx.closePath();
          ctx.fill();
        }

        ctx.strokeStyle = "rgba(186, 230, 253, 0.45)";
        ctx.lineWidth = 1.2;
        for (const b of bubbles) {
          b.y -= b.spd * dt * speed;
          if (b.y < -0.05) {
            b.y = 1.05;
            b.x = Math.random();
          }
          const bx = b.x * w + Math.sin(t * 1.4 + b.r) * 6;
          ctx.beginPath();
          ctx.arc(bx, b.y * h, b.r, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (activeSceneKey === "fireflies") {
        // Night Forest Glow + Floating Fireflies
        const night = ctx.createLinearGradient(0, 0, 0, h);
        night.addColorStop(0, "#03120e");
        night.addColorStop(0.65, "#062c24");
        night.addColorStop(1, "#020a08");
        ctx.fillStyle = night;
        ctx.fillRect(0, 0, w, h);

        for (const f of fireflies) {
          f.x += f.vx * dt * speed;
          f.y += f.vy * dt * speed;
          if (f.x < 0 || f.x > 1) f.vx *= -1;
          if (f.y < 0.15 || f.y > 0.95) f.vy *= -1;
          const glow = 0.25 + 0.75 * Math.abs(Math.sin(t * 1.3 + f.phase));
          const rad = 14 * glow + 4;
          const g = ctx.createRadialGradient(f.x * w, f.y * h, 0, f.x * w, f.y * h, rad);
          g.addColorStop(0, `rgba(163, 230, 53, ${glow.toFixed(2)})`);
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(f.x * w, f.y * h, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (activeSceneKey === "nebula") {
        // Cosmic Multicolor Nebula
        ctx.fillStyle = "#04050c";
        ctx.fillRect(0, 0, w, h);
        const cloudsNeb = [
          { x: 0.3, y: 0.4, col: "#ec4899" },
          { x: 0.68, y: 0.52, col: "#6366f1" },
          { x: 0.48, y: 0.62, col: "#06b6d4" },
        ];
        cloudsNeb.forEach((nc, i) => {
          const cx = w * (nc.x + Math.sin(t * 0.22 + i * 2) * 0.08);
          const cy = h * (nc.y + Math.cos(t * 0.18 + i) * 0.08);
          const rad = Math.max(w, h) * 0.44;
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
          g.addColorStop(0, `${nc.col}48`);
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        });
        for (const s of stars) {
          ctx.fillStyle = `rgba(255,255,255,${(0.3 + s.z * 0.6).toFixed(2)})`;
          ctx.fillRect(s.x * w, s.y * h, 1.8, 1.8);
        }
      } else if (activeSceneKey === "sakura") {
        // Twilight Sky + Drifting Petals
        const sky = ctx.createLinearGradient(0, 0, w, h);
        sky.addColorStop(0, "#1e1138");
        sky.addColorStop(0.55, "#4c1d4f");
        sky.addColorStop(1, "#130b24");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        ctx.fillStyle = "rgba(249, 168, 212, 0.78)";
        for (const p of petals) {
          p.y += p.spdY * dt * speed;
          p.x += p.spdX * dt * speed;
          p.rot += dt * 0.9 * speed;
          if (p.y > 1.05) {
            p.y = -0.05;
            p.x = Math.random();
          }
          if (p.x > 1.05) p.x = -0.05;
          ctx.save();
          ctx.translate(p.x * w, p.y * h);
          ctx.rotate(p.rot);
          ctx.beginPath();
          ctx.ellipse(0, 0, p.sz, p.sz * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      } else if (activeSceneKey === "topo-waves") {
        // Minimalist Geometric Waves
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        ctx.lineWidth = 1.5;
        for (let line = 0; line < 14; line++) {
          ctx.beginPath();
          const yBase = (line / 13) * h;
          for (let x = 0; x <= w; x += 22) {
            const dy =
              Math.sin(x * 0.0045 + t * 0.7 + line * 0.45) * 26 +
              Math.cos(x * 0.002 - t * 0.4 + line) * 14;
            if (x === 0) ctx.moveTo(x, yBase + dy);
            else ctx.lineTo(x, yBase + dy);
          }
          ctx.strokeStyle = line % 2 === 0 ? `${c1}44` : `${c2}38`;
          ctx.stroke();
        }
      } else if (activeSceneKey === "eclipse") {
        // Solar Eclipse Corona
        ctx.fillStyle = "#040408";
        ctx.fillRect(0, 0, w, h);
        const cx = w * 0.5;
        const cy = h * 0.48;
        const r = Math.min(w, h) * 0.16;
        const pulse = 1 + Math.sin(t * 1.1) * 0.04;

        const corona = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 2.5 * pulse);
        corona.addColorStop(0, "rgba(251, 191, 36, 0.92)");
        corona.addColorStop(0.28, "rgba(249, 115, 22, 0.45)");
        corona.addColorStop(1, "transparent");
        ctx.fillStyle = corona;
        ctx.fillRect(0, 0, w, h);

        ctx.fillStyle = "#040408";
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // constellation
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        for (const n of nodes) {
          n.x += n.vx * speed;
          n.y += n.vy * speed;
          if (n.x < 0 || n.x > 1) n.vx *= -1;
          if (n.y < 0 || n.y > 1) n.vy *= -1;
        }
        ctx.lineWidth = 1;
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const dx = (nodes[i].x - nodes[j].x) * w;
            const dy = (nodes[i].y - nodes[j].y) * h;
            const dist = Math.hypot(dx, dy);
            if (dist < 150) {
              ctx.strokeStyle = `${c1}${Math.round((1 - dist / 150) * 70)
                .toString(16)
                .padStart(2, "0")}`;
              ctx.beginPath();
              ctx.moveTo(nodes[i].x * w, nodes[i].y * h);
              ctx.lineTo(nodes[j].x * w, nodes[j].y * h);
              ctx.stroke();
            }
          }
        }
        ctx.fillStyle = c1;
        for (const n of nodes) {
          ctx.beginPath();
          ctx.arc(n.x * w, n.y * h, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    // Draw at least 1 frame even if paused so the desktop never turns black
    drawFrame(performance.now());

    return () => {
      window.removeEventListener("resize", resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    activeSceneKey,
    isPaused,
    appTheme,
    config?.visual.fpsLimit,
    config?.visual.speed,
    config?.visual.syncThemeColors,
  ]);

  if (!config || !activeId) {
    return <div className="h-screen w-screen bg-[#08090f]" />;
  }

  const fitClass =
    config.visual.fitMode === "contain"
      ? "object-contain"
      : config.visual.fitMode === "fill"
        ? "object-fill"
        : "object-cover";

  const filterCss = `brightness(${config.visual.brightness}%) saturate(${config.visual.saturation}%)${
    config.visual.blurPx > 0 ? ` blur(${config.visual.blurPx}px)` : ""
  }`;

  const mediaUrl =
    activeFileItem && runtime.mediaServerPort
      ? buildMediaUrl(runtime.mediaServerPort, activeFileItem.id)
      : "";

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black select-none">
      {activeSceneKey ? (
        <canvas
          ref={canvasRef}
          style={{ filter: filterCss }}
          className="h-full w-full"
        />
      ) : activeFileItem?.kind === "video" && mediaUrl ? (
        <video
          key={activeFileItem.id}
          ref={videoRef}
          src={mediaUrl}
          autoPlay={!isPaused}
          loop={config.monitorTarget !== "all"}
          onEnded={() => {
            if (!isSecondaryMonitor && config.monitorTarget === "all") {
              invoke("broadcast_wallpaper_loop_sync").catch(() => {});
            }
            const v = videoRef.current;
            if (v) {
              v.currentTime = 0;
              v.play().catch(() => {});
            }
          }}
          muted={config.visual.muted || isSecondaryMonitor}
          playsInline
          style={{ filter: filterCss }}
          className={`h-full w-full ${fitClass}`}
        />
      ) : mediaUrl ? (
        <img
          src={mediaUrl}
          alt={activeFileItem?.name || "Wallpaper"}
          draggable={false}
          style={{ filter: filterCss }}
          className={`h-full w-full ${fitClass}`}
        />
      ) : null}

      {/* Whale Rocket signature (whale icon only + name) cleanly embedded on the wallpaper */}
      <div className="pointer-events-none absolute bottom-16 right-7 flex items-center gap-2.5 opacity-80 drop-shadow-[0_2px_12px_rgba(0,0,0,0.85)]">
        <img
          src={whaleRocketLogo}
          alt="Whale Rocket"
          draggable={false}
          className="h-8 w-8 object-contain"
        />
        <span className="text-sm font-bold tracking-tight text-white/95">
          Whale Rocket
        </span>
      </div>
    </div>
  );
}
