import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";

export interface RocketBootConfig {
  enabled: boolean;
  preset: string;
  welcomeText: string;
  subtitleText: string;
  durationSec: number;
  customMediaPath: string | null;
  quietWindowsBoot: boolean;
}

const DEFAULT_BOOT_CFG: RocketBootConfig = {
  enabled: false,
  preset: "whale-launch",
  welcomeText: "Bem-vindo ao seu PC",
  subtitleText: "Whale Rocket Suite",
  durationSec: 3,
  customMediaPath: null,
  quietWindowsBoot: false,
};

function HyperdriveCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    const w = (canvas.width = window.innerWidth);
    const h = (canvas.height = window.innerHeight);
    const cx = w / 2;
    const cy = h / 2;

    const stars = Array.from({ length: 160 }, () => ({
      x: (Math.random() - 0.5) * w,
      y: (Math.random() - 0.5) * h,
      z: Math.random() * w,
      hue: Math.random() > 0.5 ? 145 : 275,
    }));

    const render = () => {
      ctx.fillStyle = "rgba(5, 7, 14, 0.28)";
      ctx.fillRect(0, 0, w, h);

      for (const s of stars) {
        const prevZ = s.z;
        s.z -= 26;
        if (s.z <= 2) {
          s.x = (Math.random() - 0.5) * w;
          s.y = (Math.random() - 0.5) * h;
          s.z = w;
          continue;
        }
        const sx = cx + (s.x / s.z) * 420;
        const sy = cy + (s.y / s.z) * 420;
        const px = cx + (s.x / prevZ) * 420;
        const py = cy + (s.y / prevZ) * 420;

        ctx.strokeStyle = `hsla(${s.hue}, 95%, 65%, ${Math.min(1, (1 - s.z / w) * 1.4)})`;
        ctx.lineWidth = Math.max(1, (1 - s.z / w) * 3.2);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      }
      raf = requestAnimationFrame(render);
    };
    ctx.fillStyle = "#05070e";
    ctx.fillRect(0, 0, w, h);
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />;
}

export function RocketBootWindow() {
  const [cfg, setCfg] = useState<RocketBootConfig>(DEFAULT_BOOT_CFG);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [progress, setProgress] = useState(0);
  const [fadingOut, setFadingOut] = useState(false);

  const closeNow = () => {
    invoke("close_rocket_boot_window").catch(() => {});
  };

  useEffect(() => {
    let mounted = true;
    invoke<RocketBootConfig>("get_rocket_boot_config")
      .then((c) => {
        if (!mounted || !c) return;
        setCfg(c);
        if (c.preset === "custom-media" && c.customMediaPath) {
          invoke<string | null>("get_rocket_boot_media_url")
            .then((u) => mounted && setMediaUrl(u))
            .catch(() => {});
        }
      })
      .catch(() => {});

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === " " || e.key === "Enter") {
        closeNow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      mounted = false;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    const totalMs = Math.max(2, cfg.durationSec || 3) * 1000;
    const start = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, (elapsed / totalMs) * 100);
      setProgress(pct);
      if (elapsed >= totalMs - 450) {
        setFadingOut(true);
      }
      if (elapsed >= totalMs) {
        closeNow();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cfg.durationSec]);

  // Sem arquivo ou formato que o Windows não toca: volta ao logo em vez de tela vazia.
  const showMedia = cfg.preset === "custom-media" && mediaUrl !== null && !mediaFailed;

  const isVideo = Boolean(
    mediaUrl && /\.(mp4|webm|m4v)(\?|$)/i.test(mediaUrl)
  );

  return (
    <div
      onClick={closeNow}
      className={`relative flex h-screen w-screen cursor-pointer flex-col items-center justify-center overflow-hidden text-white select-none transition-opacity duration-500 ${
        fadingOut ? "opacity-0" : "opacity-100"
      }`}
      style={{
        background:
          cfg.preset === "minimal-oled"
            ? "#000000"
            : cfg.preset === "liquid-aurora"
              ? "radial-gradient(circle at 20% 25%, #0ea5e9 0%, #0f172a 45%, #1e1b4b 100%)"
              : cfg.preset === "cyber-sonar"
                ? "radial-gradient(circle at 50% 50%, #0b2434 0%, #040914 70%)"
                : "#060811",
      }}
    >
      {/* Background Animations per Preset */}
      {cfg.preset === "gamer-hyperdrive" && <HyperdriveCanvas />}

      {cfg.preset === "whale-launch" && (
        <>
          <div className="pointer-events-none absolute -top-24 left-1/2 h-[420px] w-[420px] -translate-x-1/2 rounded-full bg-[#22c55e]/20 blur-[120px] animate-pulse" />
          <div className="pointer-events-none absolute -bottom-24 left-1/2 h-[380px] w-[520px] -translate-x-1/2 rounded-full bg-purple-600/25 blur-[130px] animate-pulse" />
        </>
      )}

      {cfg.preset === "cyber-sonar" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-[240px] w-[240px] rounded-full border border-cyan-400/35 animate-ping" />
          <div className="absolute h-[420px] w-[420px] rounded-full border border-cyan-400/20" />
          <div className="absolute h-[620px] w-[620px] rounded-full border border-[#22c55e]/15" />
        </div>
      )}

      {cfg.preset === "liquid-aurora" && (
        <>
          <div className="pointer-events-none absolute left-1/4 top-1/4 h-[360px] w-[360px] rounded-full bg-emerald-400/25 blur-[110px] animate-pulse" />
          <div className="pointer-events-none absolute right-1/4 bottom-1/4 h-[360px] w-[360px] rounded-full bg-violet-500/30 blur-[110px] animate-pulse" />
        </>
      )}

      {showMedia && (
        <div className="absolute inset-0">
          {isVideo ? (
            <video
              src={mediaUrl}
              autoPlay
              muted
              loop
              playsInline
              onError={() => setMediaFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <img
              src={mediaUrl}
              alt="Rocket Boot"
              onError={() => setMediaFailed(true)}
              className="h-full w-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-black/35" />
        </div>
      )}

      {/* Center Content */}
      <div className="relative z-10 flex flex-col items-center px-6 text-center">
        {!showMedia && (
          <div
            className={`mb-6 flex h-24 w-24 items-center justify-center rounded-3xl ${
              cfg.preset === "minimal-oled"
                ? "bg-white/5 ring-1 ring-white/10"
                : "bg-white/10 ring-1 ring-white/20 shadow-[0_0_50px_rgba(34,197,94,0.3)]"
            }`}
          >
            <img
              src={whaleRocketLogo}
              alt="Whale Rocket"
              className="h-16 w-16 object-contain drop-shadow-[0_0_18px_rgba(34,197,94,0.45)]"
            />
          </div>
        )}

        <h1
          className={`font-bold tracking-tight ${
            cfg.preset === "minimal-oled"
              ? "text-2xl text-white/95"
              : "text-3xl text-white drop-shadow-lg sm:text-4xl"
          }`}
        >
          {cfg.welcomeText || "Bem-vindo ao seu PC"}
        </h1>

        {cfg.subtitleText && (
          <p className="mt-2 text-xs font-semibold tracking-[0.26em] text-white/60 uppercase">
            {cfg.subtitleText}
          </p>
        )}

        {/* Smooth Progress Bar */}
        <div className="mt-8 h-1 w-64 overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full rounded-full transition-all duration-75"
            style={{
              width: `${progress}%`,
              background:
                cfg.preset === "minimal-oled"
                  ? "#ffffff"
                  : cfg.preset === "cyber-sonar"
                    ? "linear-gradient(90deg, #06b6d4, #22c55e)"
                    : "linear-gradient(90deg, #22c55e, #a855f7)",
            }}
          />
        </div>
      </div>

      {/* Subtle Skip Hint */}
      <div className="absolute bottom-6 text-[11px] font-medium text-white/35">
        Pressione Esc ou clique para pular
      </div>
    </div>
  );
}
