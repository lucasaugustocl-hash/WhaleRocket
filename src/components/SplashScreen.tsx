import { invoke } from "@tauri-apps/api/core";
import whaleLogoFull from "../assets/whale-logo-full.png";

interface SplashScreenProps {
  progress: number;
  message: string;
}

const SEGMENTS = 24;

export function SplashScreen({ progress, message }: SplashScreenProps) {
  const safeProgress = Math.min(100, Math.max(0, Math.round(progress)));
  const activeSegments = Math.round((safeProgress / 100) * SEGMENTS);

  return (
    <div
      onMouseDown={(e) => {
        if (e.button === 0) {
          e.preventDefault();
          invoke("start_window_drag").catch(() => {});
        }
      }}
      className="flex h-screen w-screen cursor-grab flex-col items-center justify-between border border-white/15 bg-[#0d0c12]/40 px-9 py-8 text-white select-none active:cursor-grabbing"
    >
      <div className="h-1" />

      {/* Official Whale Rocket Suite Logo */}
      <img
        src={whaleLogoFull}
        alt="Whale Rocket Suite"
        draggable={false}
        className="h-24 w-auto object-contain"
      />

      {/* Segmented Dotted Precision Progress Bar (matching Painel Geral) */}
      <div className="w-full space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
          <span className="truncate">{message}</span>
          <span className="shrink-0 font-semibold text-slate-200 tabular-nums">
            {safeProgress}%
          </span>
        </div>

        <div
          className="flex h-3.5 items-center gap-[3px]"
          role="progressbar"
          aria-valuenow={safeProgress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          {Array.from({ length: SEGMENTS }).map((_, idx) => {
            const isFilled = idx < activeSegments;
            const isTip = idx === activeSegments - 1 && activeSegments > 0;
            const colorClass = !isFilled
              ? "bg-white/12"
              : idx >= SEGMENTS - 6
                ? "bg-[#22c55e] shadow-[0_0_8px_rgba(34,197,94,0.45)]"
                : "bg-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.35)]";

            return (
              <span
                key={idx}
                className={`flex-1 rounded-full transition-all duration-300 ${
                  isTip ? "h-3.5" : isFilled ? "h-2.5" : "h-2 opacity-60"
                } ${colorClass}`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
