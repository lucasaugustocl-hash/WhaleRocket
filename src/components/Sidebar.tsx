import {
  Cpu,
  Gamepad2,
  HeartPulse,
  PackageCheck,
  Palette,
  Radar,
  Settings,
  Thermometer,
  Smartphone,
  Vault,
  Wifi,
  Zap,
} from "lucide-react";
import whaleLogoIconDark from "../assets/whale-logo-dark.png";
import whaleLogoIconLight from "../assets/whale-logo-light.png";
import type { NavSection } from "../types/system";

export type AppTheme =
  | "dark"
  | "purple"
  | "light"
  | "ocean"
  | "professional"
  | "futuristic"
  | "carbon"
  | "emerald"
  | "sunset"
  | "aurora";

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  theme: AppTheme;
}

const NAV_ITEMS: {
  id: Exclude<NavSection, "settings" | "dashboard">;
  label: string;
  icon: typeof Radar;
}[] = [
  { id: "sonar", label: "WR Sonar", icon: Radar },
  { id: "hardware", label: "Hardware", icon: Cpu },
  { id: "temperatures", label: "Temperaturas", icon: Thermometer },
  { id: "network", label: "Rede", icon: Wifi },
  { id: "startup", label: "Inicialização", icon: Zap },
  { id: "programs", label: "WR Update", icon: PackageCheck },
  { id: "cleanup", label: "WR Health", icon: HeartPulse },
  { id: "cofre", label: "WR Cofre", icon: Vault },
  { id: "connect", label: "WR Connect", icon: Smartphone },
  { id: "wrskin", label: "WR Skin", icon: Palette },
  { id: "gaming", label: "WR Gaming", icon: Gamepad2 },
];

export function Sidebar({ active, onSelect, theme }: SidebarProps) {
  const activeWhaleIcon =
    theme === "light" ? whaleLogoIconLight : whaleLogoIconDark;

  const effectiveActive = active === "dashboard" ? "sonar" : active;
  const activeIndex = NAV_ITEMS.findIndex((item) => item.id === effectiveActive);
  const hasMainActive = activeIndex >= 0;
  // h-10 (40px) + gap-1 (4px) = 44px per item
  const pillOffsetY = Math.max(0, activeIndex) * 44;
  const isSettingsActive = active === "settings";

  const activePillBorder =
    theme === "futuristic"
      ? "border-white/35"
      : theme === "ocean"
        ? "border-sky-400/35"
        : theme === "light"
          ? "border-emerald-600/25"
          : "border-white/12";

  return (
    <div className="flex h-full w-[232px] shrink-0 flex-col p-3 pr-0 select-none">
      {/* Unified Floating Glass Island (Conceito B) */}
      <aside className="wr-rail flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] shadow-[0_12px_36px_rgba(0,0,0,0.28)]">
        {/* Official Whale Logo with crisp, minimalist & legible typography */}
        <button
          type="button"
          onClick={() => onSelect("sonar")}
          className="group flex shrink-0 cursor-pointer items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3.5 text-left focus:outline-none"
        >
          <img
            src={activeWhaleIcon}
            alt="Whale Rocket"
            className="h-9 w-9 shrink-0 object-contain transition-transform duration-200 group-hover:scale-105"
          />
          <div className="min-w-0 leading-none">
            <div className="flex items-baseline gap-1 text-[14px] font-extrabold tracking-tight">
              <span className="text-[var(--text-primary)]">WHALE</span>
              <span className="text-[#76c043]">ROCKET</span>
            </div>
            <div className="mt-1 flex items-center gap-1.5 leading-none">
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.28em] text-[var(--text-secondary)] opacity-85">
                SUITE
              </span>
              <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-[0.12em] text-[var(--accent-green-text)]">
                BETA
              </span>
            </div>
          </div>
        </button>

        {/* Minimalist Single-Line Navigation */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">
          <nav className="relative flex w-full flex-col gap-1">
            <div
              aria-hidden="true"
              style={{ transform: `translateY(${pillOffsetY}px)` }}
              className={`wr-sliding-pill pointer-events-none absolute left-0 right-0 top-0 z-0 h-10 rounded-xl border ${activePillBorder} bg-[var(--bg-card-hover)] shadow-sm ${
                hasMainActive ? "opacity-100" : "opacity-0"
              }`}
            />

            {NAV_ITEMS.map((item) => {
              const isActive = effectiveActive === item.id;
              const Icon = item.icon;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.id)}
                  className={`wr-nav-btn group relative z-10 flex h-10 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left transition-colors ${
                    isActive
                      ? "font-semibold text-[var(--text-primary)]"
                      : "font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon
                    className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                      isActive
                        ? "text-[var(--accent-green-text)]"
                        : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
                    }`}
                    strokeWidth={isActive ? 2.2 : 1.85}
                  />
                  <span className="truncate py-0.5 text-[13px] leading-normal">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Minimalist Bottom Settings Button inside the same island */}
        <div className="shrink-0 border-t border-[var(--border-subtle)] p-2.5">
          <button
            type="button"
            onClick={() => onSelect("settings")}
            className={`wr-nav-btn group flex h-10 w-full cursor-pointer items-center gap-3 rounded-xl border px-3 text-left transition-colors ${
              isSettingsActive
                ? `${activePillBorder} bg-[var(--bg-card-hover)] font-semibold text-[var(--text-primary)] shadow-sm`
                : "border-transparent font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Settings
              className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                isSettingsActive
                  ? "text-[var(--accent-green-text)]"
                  : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
              }`}
              strokeWidth={isSettingsActive ? 2.2 : 1.85}
            />
            <span className="truncate py-0.5 text-[13px] leading-normal">
              Configurações
            </span>
          </button>
        </div>
      </aside>
    </div>
  );
}
