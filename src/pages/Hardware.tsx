import { invoke } from "@tauri-apps/api/core";
import {
  BatteryCharging,
  Bluetooth,
  Camera,
  Check,
  ChevronDown,
  CircuitBoard,
  Copy,
  Cpu,
  HardDrive,
  Keyboard,
  MemoryStick,
  Mic,
  Monitor,
  Network,
  Plug,
  RefreshCw,
  Usb,
  Volume2,
} from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { WhaleLoader } from "../components/WhaleLoader";
import type { HardwareSpecs } from "../types/hardware";
import { formatBytes } from "../types/system";

type SectionId =
  | "cpu"
  | "gpu"
  | "ram"
  | "board"
  | "storage"
  | "devices"
  | "monitors"
  | "audio"
  | "battery";

const ALL_SECTIONS: SectionId[] = [
  "cpu",
  "gpu",
  "ram",
  "board",
  "storage",
  "devices",
  "monitors",
  "audio",
  "battery",
];

// Session-level in-memory cache so switching tabs never reloads hardware specs
let hardwareCache: HardwareSpecs | null = null;
let hardwareCacheTime: string | null = null;
let hardwareInFlight: Promise<HardwareSpecs> | null = null;

export function prefetchHardwareSpecs(): Promise<HardwareSpecs | null> {
  if (hardwareCache) return Promise.resolve(hardwareCache);
  if (hardwareInFlight) return hardwareInFlight.catch(() => null);
  hardwareInFlight = invoke<HardwareSpecs>("get_hardware_specs")
    .then((data) => {
      hardwareCache = data;
      hardwareCacheTime = new Date().toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
      });
      return data;
    })
    .finally(() => {
      hardwareInFlight = null;
    });
  return hardwareInFlight.catch(() => null);
}

function SpecRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 text-xs">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className="text-right font-medium text-[var(--text-primary)]">
        {value || "—"}
      </span>
    </div>
  );
}

function formatCache(kb: number): string {
  if (!kb) return "—";
  if (kb >= 1024) return `${(kb / 1024).toFixed(kb % 1024 === 0 ? 0 : 1)} MB`;
  return `${kb} KB`;
}

interface AccordionItemProps {
  title: string;
  summary: string;
  badge?: string;
  accent: "green" | "purple";
  icon: typeof Cpu;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function AccordionItem({
  title,
  summary,
  badge,
  accent,
  icon: Icon,
  isOpen,
  onToggle,
  children,
}: AccordionItemProps) {
  const iconBox =
    accent === "green"
      ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
      : "bg-purple-500/15 text-[var(--accent-purple-text)]";

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-[var(--bg-subtle)] cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconBox}`}
          >
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {title}
              </span>
              {badge && (
                <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                  {badge}
                </span>
              )}
            </div>
            <p className="mt-0.5 break-words text-xs leading-snug text-[var(--text-muted)]">
              {summary}
            </p>
          </div>
        </div>

        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-200 ${
            isOpen ? "rotate-180 text-[var(--accent-green-text)]" : ""
          }`}
        />
      </button>

      {isOpen && (
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 px-5 py-4">
          {children}
        </div>
      )}
    </div>
  );
}

interface HardwareProps {
  theme: AppTheme;
}

export function Hardware({ theme }: HardwareProps) {
  const [specs, setSpecs] = useState<HardwareSpecs | null>(() => hardwareCache);
  const [deviceFilter, setDeviceFilter] = useState<string>("Todos");
  const [lastReadAt, setLastReadAt] = useState<string | null>(
    () => hardwareCacheTime
  );
  const [loading, setLoading] = useState(!hardwareCache);
  const [openSections, setOpenSections] = useState<Set<SectionId>>(
    () => new Set(["cpu"])
  );
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSpecs = useCallback(async (force = false) => {
    if (!force && hardwareCache) {
      setSpecs(hardwareCache);
      setLastReadAt(hardwareCacheTime);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const request =
        !force && hardwareInFlight
          ? hardwareInFlight
          : invoke<HardwareSpecs>("get_hardware_specs");
      if (!hardwareInFlight) {
        hardwareInFlight = request;
      }
      const data = await request;
      hardwareCache = data;
      hardwareCacheTime = new Date().toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
      });
      setSpecs(data);
      setLastReadAt(hardwareCacheTime);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível ler as informações de hardware."
      );
    } finally {
      hardwareInFlight = null;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!hardwareCache) {
      loadSpecs(false);
    }
  }, [loadSpecs]);

  const toggleSection = (id: SectionId) => {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allExpanded = openSections.size === ALL_SECTIONS.length;

  const toggleAll = () => {
    if (allExpanded) {
      setOpenSections(new Set());
    } else {
      setOpenSections(new Set(ALL_SECTIONS));
    }
  };

  const handleCopySummary = async () => {
    if (!specs) return;
    const totalRam = specs.ramModules.reduce(
      (acc, m) => acc + m.capacityBytes,
      0
    );
    const gpuLines = specs.gpus
      .map(
        (g) =>
          `  - ${g.name} (${formatBytes(g.vramBytes)} VRAM, Driver ${g.driverVersion})`
      )
      .join("\n");
    const diskLines = specs.disks
      .map(
        (d) =>
          `  - ${d.model} (${formatBytes(d.sizeBytes)}, ${d.busType}/${d.mediaType})`
      )
      .join("\n");

    const text = [
      "=== Whale Rocket — Relatório de Hardware ===",
      `Sistema: ${specs.motherboard.osCaption} (Build ${specs.motherboard.osBuild})`,
      `CPU: ${specs.cpu.name} (${specs.cpu.cores}C / ${specs.cpu.logicalProcessors}T • Base ${specs.cpu.baseClockMhz} MHz / Turbo ${specs.cpu.maxClockMhz} MHz)`,
      `Placa-Mãe: ${specs.motherboard.manufacturer} ${specs.motherboard.product} (BIOS ${specs.motherboard.biosVersion})`,
      `Memória RAM: ${formatBytes(totalRam)} (${specs.ramModules.length} módulo(s))`,
      `GPUs:\n${gpuLines || "  - Nenhuma detectada"}`,
      `Armazenamento:\n${diskLines || "  - Nenhum detectado"}`,
    ].join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const totalRamBytes =
    specs?.ramModules.reduce((sum, m) => sum + m.capacityBytes, 0) ?? 0;
  const totalDiskBytes =
    specs?.disks.reduce((sum, d) => sum + d.sizeBytes, 0) ?? 0;

  const primaryGpu = specs?.gpus[0];
  const primaryRam = specs?.ramModules[0];
  const connectedNet = specs?.network.find((n) => n.status === "Conectado");

  return (
    <div className="space-y-5 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <ModuleWhaleEmblem module="hardware" theme={theme} />
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              Hardware & Componentes
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Clique em qualquer item para ver as peças e dispositivos do seu PC
              {lastReadAt ? ` • Atualizado às ${lastReadAt}` : ""}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleAll}
            disabled={!specs}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
          >
            {allExpanded ? "Recolher tudo" : "Expandir tudo"}
          </button>

          <button
            type="button"
            onClick={handleCopySummary}
            disabled={!specs}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50 cursor-pointer"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copied ? "Copiado!" : "Copiar Resumo"}
          </button>

          <button
            type="button"
            onClick={() => loadSpecs(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#22c55e] px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Atualizar
          </button>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-[var(--status-danger)]">
          {error}
        </div>
      )}

      {loading && !specs && (
        <div className="wr-glass-card rounded-2xl p-6">
          <WhaleLoader
            label="Lendo componentes de hardware..."
            sublabel="Coletando dados de CPU, GPU, módulos de RAM, placa-mãe e discos."
          />
        </div>
      )}

      {specs && (
        <>
          {/* Hero Spec Summary Cards — Layout V3 com ícones em destaque e zero corte */}
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setOpenSections(new Set(["cpu"]))}
              className="wr-glass-card flex cursor-pointer items-start gap-3.5 rounded-2xl p-3.5 text-left transition-colors hover:bg-[var(--bg-card-hover)]"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-500/15 text-[var(--accent-purple-text)]">
                <Cpu className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] text-[var(--text-muted)]">
                  Processador (CPU)
                </span>
                <p className="mt-0.5 break-words text-[13.5px] font-bold leading-snug text-[var(--text-primary)]">
                  {specs.cpu.name}
                </p>
                <p className="mt-1 text-[11.5px] leading-snug text-[var(--text-muted)] tabular-nums">
                  {specs.cpu.cores}C / {specs.cpu.logicalProcessors}T • até{" "}
                  {(specs.cpu.maxClockMhz / 1000).toFixed(2)} GHz
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setOpenSections(new Set(["gpu"]))}
              className="wr-glass-card flex cursor-pointer items-start gap-3.5 rounded-2xl p-3.5 text-left transition-colors hover:bg-[var(--bg-card-hover)]"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                <Monitor className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] text-[var(--text-muted)]">
                  Placa de Vídeo (GPU)
                </span>
                <p className="mt-0.5 break-words text-[13.5px] font-bold leading-snug text-[var(--text-primary)]">
                  {primaryGpu?.name || "Não detectada"}
                </p>
                <p className="mt-1 text-[11.5px] leading-snug text-[var(--text-muted)] tabular-nums">
                  {primaryGpu && primaryGpu.vramBytes > 0
                    ? `${formatBytes(primaryGpu.vramBytes)} VRAM`
                    : "Memória compartilhada"}
                  {primaryGpu?.driverVersion
                    ? ` • Driver ${primaryGpu.driverVersion}`
                    : ""}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setOpenSections(new Set(["ram"]))}
              className="wr-glass-card flex cursor-pointer items-start gap-3.5 rounded-2xl p-3.5 text-left transition-colors hover:bg-[var(--bg-card-hover)]"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#22c55e]/15 text-[var(--accent-green-text)]">
                <MemoryStick className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] text-[var(--text-muted)]">
                  Memória RAM
                </span>
                <p className="mt-0.5 text-[13.5px] font-bold leading-snug text-[var(--text-primary)] tabular-nums">
                  {formatBytes(totalRamBytes)}
                </p>
                <p className="mt-1 text-[11.5px] leading-snug text-[var(--text-muted)] tabular-nums">
                  {specs.ramModules.length} módulo(s)
                  {primaryRam?.speedMhz ? ` • ${primaryRam.speedMhz} MHz` : ""}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setOpenSections(new Set(["storage"]))}
              className="wr-glass-card flex cursor-pointer items-start gap-3.5 rounded-2xl p-3.5 text-left transition-colors hover:bg-[var(--bg-card-hover)]"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <HardDrive className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] text-[var(--text-muted)]">
                  Armazenamento
                </span>
                <p className="mt-0.5 text-[13.5px] font-bold leading-snug text-[var(--text-primary)] tabular-nums">
                  {formatBytes(totalDiskBytes)}
                </p>
                <p className="mt-1 text-[11.5px] leading-snug text-[var(--text-muted)] tabular-nums">
                  {specs.disks.length} disco(s) físico(s)
                </p>
              </div>
            </button>
          </section>

          {/* Compact System Strip with Icons */}
          <div className="wr-glass-card flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl px-4 py-2.5 text-[11.5px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <CircuitBoard className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
              <strong className="text-[var(--text-secondary)]">SO:</strong>{" "}
              {specs.motherboard.osCaption || "Windows"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Plug className="h-3.5 w-3.5 text-amber-400" />
              <strong className="text-[var(--text-secondary)]">Placa-Mãe:</strong>{" "}
              {specs.motherboard.manufacturer} {specs.motherboard.product}
            </span>
            {connectedNet && (
              <span className="inline-flex items-center gap-1.5">
                <Network className="h-3.5 w-3.5 text-sky-400" />
                <strong className="text-[var(--text-secondary)]">Rede:</strong>{" "}
                {connectedNet.name}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <Monitor className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
              <strong className="text-[var(--text-secondary)]">Monitores:</strong>{" "}
              {specs.monitors.length}
            </span>
          </div>

        <div className="wr-glass-card divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl">
          {/* 1. CPU */}
          <AccordionItem
            title="Processador (CPU)"
            summary={`${specs.cpu.name} • ${specs.cpu.cores}C / ${specs.cpu.logicalProcessors}T • até ${(
              specs.cpu.maxClockMhz / 1000
            ).toFixed(2)} GHz`}
            badge={specs.cpu.architecture}
            accent="purple"
            icon={Cpu}
            isOpen={openSections.has("cpu")}
            onToggle={() => toggleSection("cpu")}
          >
            <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
              <div className="divide-y divide-[var(--border-subtle)]">
                <SpecRow label="Modelo" value={specs.cpu.name} />
                <SpecRow label="Fabricante" value={specs.cpu.manufacturer} />
                <SpecRow label="Socket / Encaixe" value={specs.cpu.socket} />
                <SpecRow
                  label="Núcleos / Threads"
                  value={`${specs.cpu.cores} núcleos / ${specs.cpu.logicalProcessors} threads`}
                />
                <SpecRow
                  label="Virtualização (VT-x / AMD-V)"
                  value={specs.cpu.virtualization ? "Ativada" : "Desativada"}
                />
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                <SpecRow
                  label="Clock Base"
                  value={
                    specs.cpu.baseClockMhz
                      ? `${specs.cpu.baseClockMhz} MHz (${(
                          specs.cpu.baseClockMhz / 1000
                        ).toFixed(2)} GHz)`
                      : "—"
                  }
                />
                <SpecRow
                  label="Clock Máximo (Turbo)"
                  value={
                    specs.cpu.maxClockMhz
                      ? `${specs.cpu.maxClockMhz} MHz (${(
                          specs.cpu.maxClockMhz / 1000
                        ).toFixed(2)} GHz)`
                      : "—"
                  }
                />
                <SpecRow
                  label="Cache L2"
                  value={formatCache(specs.cpu.l2CacheKb)}
                />
                <SpecRow
                  label="Cache L3"
                  value={formatCache(specs.cpu.l3CacheKb)}
                />
                <SpecRow label="Arquitetura" value={specs.cpu.architecture} />
              </div>
            </div>
          </AccordionItem>

          {/* 2. GPU */}
          <AccordionItem
            title="Placa de Vídeo (GPU)"
            summary={
              primaryGpu
                ? `${primaryGpu.name}${
                    primaryGpu.vramBytes > 0
                      ? ` • ${formatBytes(primaryGpu.vramBytes)} VRAM`
                      : ""
                  }${
                    specs.gpus.length > 1
                      ? ` (+${specs.gpus.length - 1} outra)`
                      : ""
                  }`
                : "Nenhuma GPU detectada"
            }
            badge={`${specs.gpus.length} GPU(s)`}
            accent="green"
            icon={Monitor}
            isOpen={openSections.has("gpu")}
            onToggle={() => toggleSection("gpu")}
          >
            <div className="space-y-4">
              {specs.gpus.map((gpu, idx) => (
                <div
                  key={`${gpu.name}-${idx}`}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {gpu.name}
                    </span>
                    <span className="rounded-md bg-purple-500/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-purple-text)]">
                      {gpu.vramBytes > 0
                        ? formatBytes(gpu.vramBytes)
                        : "Integrada"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
                    <div className="divide-y divide-[var(--border-subtle)]">
                      <SpecRow label="Fabricante" value={gpu.manufacturer} />
                      <SpecRow
                        label="Processador Gráfico"
                        value={gpu.videoProcessor || gpu.name}
                      />
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)]">
                      <SpecRow
                        label="Driver"
                        value={`${gpu.driverVersion} (${gpu.driverDate})`}
                      />
                      <SpecRow
                        label="Resolução / Taxa"
                        value={
                          gpu.refreshRateHz
                            ? `${gpu.resolution} @ ${gpu.refreshRateHz} Hz`
                            : gpu.resolution
                        }
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </AccordionItem>

          {/* 3. RAM */}
          <AccordionItem
            title="Memória RAM"
            summary={`${formatBytes(totalRamBytes)} • ${
              specs.ramModules.length
            } módulo(s)${
              primaryRam
                ? ` • ${primaryRam.memoryType}${
                    primaryRam.speedMhz ? ` ${primaryRam.speedMhz} MHz` : ""
                  }`
                : ""
            }`}
            badge={formatBytes(totalRamBytes)}
            accent="purple"
            icon={MemoryStick}
            isOpen={openSections.has("ram")}
            onToggle={() => toggleSection("ram")}
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {specs.ramModules.map((mod, idx) => (
                <div
                  key={`${mod.slot}-${idx}`}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      Slot {mod.slot || `#${idx + 1}`}
                    </span>
                    <span className="rounded-md bg-[#22c55e]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-green-text)]">
                      {formatBytes(mod.capacityBytes)} {mod.memoryType}
                    </span>
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)]">
                    <SpecRow label="Fabricante" value={mod.manufacturer} />
                    <SpecRow
                      label="Frequência"
                      value={mod.speedMhz ? `${mod.speedMhz} MHz` : "—"}
                    />
                    <SpecRow label="Part Number" value={mod.partNumber} />
                  </div>
                </div>
              ))}
            </div>
          </AccordionItem>

          {/* 4. Motherboard & BIOS */}
          <AccordionItem
            title="Placa-Mãe & BIOS"
            summary={`${specs.motherboard.manufacturer} ${specs.motherboard.product} • BIOS ${specs.motherboard.biosVersion}`}
            badge={`Build ${specs.motherboard.osBuild}`}
            accent="green"
            icon={CircuitBoard}
            isOpen={openSections.has("board")}
            onToggle={() => toggleSection("board")}
          >
            <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
              <div className="divide-y divide-[var(--border-subtle)]">
                <SpecRow
                  label="Fabricante"
                  value={specs.motherboard.manufacturer}
                />
                <SpecRow label="Modelo" value={specs.motherboard.product} />
                <SpecRow
                  label="Revisão / Versão"
                  value={specs.motherboard.version}
                />
                <SpecRow
                  label="Número de Série"
                  value={specs.motherboard.serialNumber}
                />
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                <SpecRow
                  label="Fabricante BIOS"
                  value={specs.motherboard.biosVendor}
                />
                <SpecRow
                  label="Versão / Data BIOS"
                  value={`${specs.motherboard.biosVersion} (${specs.motherboard.biosDate})`}
                />
                <SpecRow
                  label="Sistema Operacional"
                  value={specs.motherboard.osCaption}
                />
                <SpecRow
                  label="Build Windows"
                  value={specs.motherboard.osBuild}
                />
              </div>
            </div>
          </AccordionItem>

          {/* 5. Storage & Network */}
          <AccordionItem
            title="Armazenamento & Rede"
            summary={`${specs.disks.length} disco(s) (${formatBytes(
              totalDiskBytes
            )})${connectedNet ? ` • ${connectedNet.name}` : ""}`}
            badge={`${specs.disks.length} disco(s)`}
            accent="purple"
            icon={HardDrive}
            isOpen={openSections.has("storage")}
            onToggle={() => toggleSection("storage")}
          >
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <HardDrive className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                  Discos Físicos ({specs.disks.length})
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {specs.disks.map((disk, idx) => (
                    <div
                      key={`${disk.model}-${idx}`}
                      className="py-2.5 first:pt-1 last:pb-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {disk.model}
                        </span>
                        <span className="shrink-0 text-xs font-semibold text-[var(--accent-green-text)]">
                          {formatBytes(disk.sizeBytes)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {disk.busType} • {disk.mediaType} • Saúde:{" "}
                        <span className="font-medium text-[var(--status-success)]">
                          {disk.healthStatus || "OK"}
                        </span>
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <Network className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                  Adaptadores de Rede ({specs.network.length})
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {specs.network.map((net, idx) => (
                    <div
                      key={`${net.macAddress}-${idx}`}
                      className="py-2.5 first:pt-1 last:pb-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {net.name}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            net.status === "Conectado"
                              ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
                              : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                          }`}
                        >
                          {net.status}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        MAC: {net.macAddress}
                        {net.speedMbps > 0 ? ` • ${net.speedMbps} Mbps` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </AccordionItem>

          {/* 6. Connected Devices (USB, Bluetooth & Peripherals) */}
          <AccordionItem
            title="Dispositivos Conectados"
            summary={(() => {
              const list = specs.connectedDevices ?? [];
              if (list.length === 0) return "Nenhum periférico externo detectado";
              const online = list.filter((d) => d.status === "Conectado").length;
              const offline = list.filter((d) => d.status === "Desconectado").length;
              return offline > 0
                ? `${online} conectado(s) agora • ${offline} pareado(s) desconectado(s)`
                : `${online} dispositivo(s) conectado(s) agora`;
            })()}
            badge={`${(specs.connectedDevices ?? []).filter((d) => d.status === "Conectado").length} ativos`}
            accent="green"
            icon={Usb}
            isOpen={openSections.has("devices")}
            onToggle={() => toggleSection("devices")}
          >
            {(() => {
              const list = specs.connectedDevices ?? [];
              const categories = [
                "Todos",
                ...Array.from(new Set(list.map((d) => d.category))),
              ];
              const filtered =
                deviceFilter === "Todos"
                  ? list
                  : list.filter((d) => d.category === deviceFilter);

              const getCatIcon = (cat: string) => {
                if (cat === "Bluetooth") return Bluetooth;
                if (cat === "Teclado & Mouse") return Keyboard;
                if (cat === "Câmera") return Camera;
                if (cat === "USB") return Usb;
                return Plug;
              };

              if (list.length === 0) {
                return (
                  <p className="text-xs text-[var(--text-muted)]">
                    Nenhum dispositivo externo conectado no momento.
                  </p>
                );
              }

              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {categories.map((cat) => {
                      const active = deviceFilter === cat;
                      const count =
                        cat === "Todos"
                          ? list.length
                          : list.filter((d) => d.category === cat).length;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setDeviceFilter(cat)}
                          className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? "bg-[#22c55e] text-slate-950"
                              : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
                          }`}
                        >
                          {cat} ({count})
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {filtered.map((dev, idx) => {
                      const CatIcon = getCatIcon(dev.category);
                      return (
                        <div
                          key={`${dev.category}-${dev.name}-${idx}`}
                          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-purple-500/15 text-[var(--accent-purple-text)]">
                              <CatIcon className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <p
                                className="truncate text-xs font-medium text-[var(--text-primary)]"
                                title={dev.name}
                              >
                                {dev.name}
                              </p>
                              <p className="truncate text-[11px] text-[var(--text-muted)]">
                                {dev.category} • {dev.manufacturer}
                              </p>
                            </div>
                          </div>

                          <span
                            className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                              dev.status === "Conectado"
                                ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
                                : dev.status === "Desconectado"
                                  ? "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                                  : "bg-amber-500/15 text-[var(--status-warning)]"
                            }`}
                          >
                            {dev.status}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </AccordionItem>

          {/* 7. Monitors & Displays */}
          <AccordionItem
            title="Monitores & Telas"
            summary={
              specs.monitors && specs.monitors.length > 0
                ? specs.monitors
                    .map((m) => `${m.name} (${m.resolution})`)
                    .join(" • ")
                : "Nenhuma tela detectada"
            }
            badge={`${specs.monitors?.length ?? 0} tela(s)`}
            accent="purple"
            icon={Monitor}
            isOpen={openSections.has("monitors")}
            onToggle={() => toggleSection("monitors")}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(specs.monitors ?? []).map((mon, idx) => (
                <div
                  key={`${mon.name}-${idx}`}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span
                      className="truncate text-xs font-semibold text-[var(--text-primary)]"
                      title={mon.name}
                    >
                      {mon.name}
                    </span>
                    {mon.isPrimary && (
                      <span className="shrink-0 rounded-md bg-[#22c55e]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-green-text)]">
                        Principal
                      </span>
                    )}
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)]">
                    <SpecRow label="Fabricante" value={mon.manufacturer} />
                    <SpecRow label="Resolução Atual" value={mon.resolution} />
                    <SpecRow
                      label="Resolução Máxima"
                      value={mon.maxResolution || mon.resolution}
                    />
                    <SpecRow
                      label="Taxa Atual"
                      value={
                        mon.refreshRateHz > 0 ? `${mon.refreshRateHz} Hz` : "—"
                      }
                    />
                    <SpecRow
                      label="Taxa Máxima"
                      value={
                        mon.maxRefreshRateHz > 0
                          ? `${mon.maxRefreshRateHz} Hz`
                          : mon.refreshRateHz > 0
                            ? `${mon.refreshRateHz} Hz`
                            : "—"
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </AccordionItem>

          {/* 8. Audio Devices */}
          <AccordionItem
            title="Dispositivos de Áudio"
            summary={
              specs.audioDevices && specs.audioDevices.length > 0
                ? `${specs.audioDevices.length} dispositivo(s) de saída, entrada e controladores`
                : "Nenhum dispositivo de áudio detectado"
            }
            badge={`${specs.audioDevices?.length ?? 0} áudio`}
            accent="green"
            icon={Volume2}
            isOpen={openSections.has("audio")}
            onToggle={() => toggleSection("audio")}
          >
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {(specs.audioDevices ?? []).map((aud, idx) => {
                const isMic = aud.deviceType === "Entrada";
                const AudioIcon = isMic ? Mic : Volume2;
                return (
                  <div
                    key={`${aud.name}-${idx}`}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                          isMic
                            ? "bg-purple-500/15 text-[var(--accent-purple-text)]"
                            : "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
                        }`}
                      >
                        <AudioIcon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p
                          className="truncate text-xs font-medium text-[var(--text-primary)]"
                          title={aud.name}
                        >
                          {aud.name}
                        </p>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">
                          {aud.deviceType} • {aud.manufacturer}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        aud.status === "Ativo"
                          ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
                          : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                      }`}
                    >
                      {aud.status}
                    </span>
                  </div>
                );
              })}
            </div>
          </AccordionItem>

          {/* 9. Battery & Health (Auto-shown on laptops) */}
          {specs.battery && (
            <AccordionItem
              title="Bateria & Saúde"
              summary={`${specs.battery.chargePercent}% • ${specs.battery.status}${
                specs.battery.healthPercent !== null
                  ? ` • Saúde ${specs.battery.healthPercent}%`
                  : ""
              }`}
              badge={`${specs.battery.chargePercent}%`}
              accent="purple"
              icon={BatteryCharging}
              isOpen={openSections.has("battery")}
              onToggle={() => toggleSection("battery")}
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Nível de Carga
                    </span>
                    <span className="font-bold text-[var(--accent-green-text)] tabular-nums">
                      {specs.battery.chargePercent}%
                    </span>
                  </div>
                  <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className="h-full rounded-full bg-[#22c55e] transition-all duration-500"
                      style={{
                        width: `${Math.min(100, specs.battery.chargePercent)}%`,
                      }}
                    />
                  </div>
                  <div className="mt-3 divide-y divide-[var(--border-subtle)]">
                    <SpecRow label="Status" value={specs.battery.status} />
                    <SpecRow label="Modelo" value={specs.battery.name} />
                    {specs.battery.cycleCount !== null && (
                      <SpecRow
                        label="Ciclos de Carga"
                        value={`${specs.battery.cycleCount} ciclos`}
                      />
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Saúde da Bateria
                    </span>
                    <span className="font-bold text-[var(--accent-purple-text)] tabular-nums">
                      {specs.battery.healthPercent !== null
                        ? `${specs.battery.healthPercent}%`
                        : "—"}
                    </span>
                  </div>
                  {specs.battery.healthPercent !== null && (
                    <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div
                        className="h-full rounded-full bg-purple-500 transition-all duration-500"
                        style={{
                          width: `${Math.min(100, specs.battery.healthPercent)}%`,
                        }}
                      />
                    </div>
                  )}
                  <div className="mt-3 divide-y divide-[var(--border-subtle)]">
                    <SpecRow
                      label="Capacidade de Fábrica"
                      value={
                        specs.battery.designCapacityMwh > 0
                          ? `${specs.battery.designCapacityMwh.toLocaleString("pt-BR")} mWh`
                          : "—"
                      }
                    />
                    <SpecRow
                      label="Capacidade Máxima Atual"
                      value={
                        specs.battery.fullChargeCapacityMwh > 0
                          ? `${specs.battery.fullChargeCapacityMwh.toLocaleString("pt-BR")} mWh`
                          : "—"
                      }
                    />
                    {specs.battery.healthPercent !== null && (
                      <SpecRow
                        label="Desgaste Estimado"
                        value={`${Math.max(0, 100 - specs.battery.healthPercent)}%`}
                      />
                    )}
                  </div>
                </div>
              </div>
            </AccordionItem>
          )}
        </div>
        </>
      )}
    </div>
  );
}
