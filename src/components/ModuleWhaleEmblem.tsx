import {
  Cpu,
  Gamepad2,
  Gauge,
  HeartPulse,
  LayoutDashboard,
  PackageCheck,
  Palette,
  Radar,
  Settings,
  Thermometer,
  Smartphone,
  Vault,
  Video,
  Wifi,
  Zap,
} from "lucide-react";
import type { NavSection } from "../types/system";
import type { AppTheme } from "./Sidebar";

interface ModuleWhaleEmblemProps {
  module: NavSection;
  theme: AppTheme;
  spinning?: boolean;
  size?: "md" | "lg";
}

const MODULE_ICON_MAP: Record<
  NavSection,
  { icon: typeof LayoutDashboard; solidClass: string }
> = {
  sonar: {
    icon: Radar,
    solidClass: "bg-purple-600 text-white",
  },
  dashboard: {
    icon: LayoutDashboard,
    solidClass: "bg-[#22c55e] text-slate-950",
  },
  hardware: {
    icon: Cpu,
    solidClass: "bg-purple-600 text-white",
  },
  temperatures: {
    icon: Thermometer,
    solidClass: "bg-[#22c55e] text-slate-950",
  },
  network: {
    icon: Wifi,
    solidClass: "bg-purple-600 text-white",
  },
  cleanup: {
    icon: HeartPulse,
    solidClass: "bg-[#22c55e] text-slate-950",
  },
  startup: {
    icon: Zap,
    solidClass: "bg-purple-600 text-white",
  },
  programs: {
    icon: PackageCheck,
    solidClass: "bg-[#22c55e] text-slate-950",
  },
  live: {
    icon: Video,
    solidClass: "bg-purple-600 text-white",
  },
  wrskin: {
    icon: Palette,
    solidClass: "bg-[#22c55e] text-slate-950",
  },
  gaming: {
    icon: Gamepad2,
    solidClass: "bg-purple-600 text-white",
  },
  connect: {
    icon: Smartphone,
    solidClass: "bg-purple-600 text-white",
  },
  cofre: {
    icon: Vault,
    solidClass: "bg-[#22c55e] text-slate-950",
  },
  optimize: {
    icon: Gauge,
    solidClass: "bg-purple-600 text-white",
  },
  settings: {
    icon: Settings,
    solidClass: "bg-[#22c55e] text-slate-950",
  },
};

export function ModuleWhaleEmblem({
  module,
  spinning = false,
  size = "md",
}: ModuleWhaleEmblemProps) {
  const isLarge = size === "lg";
  const boxDims = isLarge ? "h-16 w-16 rounded-2xl" : "h-10 w-10 rounded-xl";
  const iconDims = isLarge ? "h-8 w-8" : "h-5 w-5";

  const { icon: Icon, solidClass } = MODULE_ICON_MAP[module];

  return (
    <div
      className={`wr-module-emblem relative flex shrink-0 items-center justify-center ${solidClass} ${boxDims}`}
    >
      <Icon
        className={`wr-module-emblem-icon ${iconDims} ${spinning ? "animate-spin" : ""}`}
        strokeWidth={2.2}
      />
    </div>
  );
}
