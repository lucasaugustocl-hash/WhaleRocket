import { useEffect, useState } from "react";
import whaleLogoLight from "../assets/whale-logo-light.png";
import whaleNewLogo from "../assets/whale-rocket-logo.png";

interface WhaleLoaderProps {
  label?: string;
  sublabel?: string;
}

export function WhaleLoader({
  label = "Executando limpeza...",
  sublabel = "Aguarde enquanto o Whale Rocket otimiza seu sistema.",
}: WhaleLoaderProps) {
  const [isLightTheme, setIsLightTheme] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.getAttribute("data-theme") === "light"
  );

  useEffect(() => {
    const sync = () => {
      setIsLightTheme(
        document.documentElement.getAttribute("data-theme") === "light"
      );
    };
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => obs.disconnect();
  }, []);

  return (
    <div className="flex flex-col items-center justify-center py-6 text-center">
      <div className="relative flex h-28 w-28 items-center justify-center">
        {/* Outer purple orbit */}
        <svg
          viewBox="0 0 100 100"
          className="absolute inset-0 h-full w-full animate-spin"
          style={{ animationDuration: "2.2s" }}
        >
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth="3"
            opacity="0.35"
          />
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="none"
            stroke="#a855f7"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeDasharray="70 210"
          />
        </svg>

        {/* Inner counter-rotating green orbit */}
        <svg
          viewBox="0 0 100 100"
          className="absolute inset-2 h-[calc(100%-16px)] w-[calc(100%-16px)] animate-spin"
          style={{ animationDuration: "1.6s", animationDirection: "reverse" }}
        >
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="#22c55e"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="55 210"
          />
        </svg>

        {/* Theme-aware official whale logo without background */}
        <img
          src={isLightTheme ? whaleLogoLight : whaleNewLogo}
          alt="Whale Rocket"
          className="relative z-10 h-14 w-14 object-contain animate-pulse"
        />
      </div>

      <p className="mt-5 text-base font-semibold text-[var(--text-primary)]">
        {label}
      </p>
      <p className="mt-1 max-w-xs text-xs text-[var(--text-muted)]">
        {sublabel}
      </p>
    </div>
  );
}
