import {
  Clock,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  ShieldAlert,
  Thermometer,
} from "lucide-react";
import { LiveUsageChart } from "../components/LiveUsageChart";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import { RadialGaugeCard } from "../components/RadialGaugeCard";
import type { AppTheme } from "../components/Sidebar";
import { WhaleLoader } from "../components/WhaleLoader";
import { useTelemetry } from "../context/TelemetryContext";
import { formatBytes, formatRate, formatUptime } from "../types/system";
import type { ThermalSnapshot } from "../types/temperatures";

interface DashboardProps {
  theme: AppTheme;
  pollIntervalMs?: number;
  embedded?: boolean;
}

function getCpuTemp(thermal: ThermalSnapshot | null): number | null {
  if (!thermal) return null;
  if (thermal.cpuPackageC !== null) return thermal.cpuPackageC;
  if (thermal.cpuCores.length > 0) {
    return Math.max(...thermal.cpuCores.map((c) => c.valueC));
  }
  return null;
}

function getGpuTemp(thermal: ThermalSnapshot | null): number | null {
  if (!thermal || thermal.gpus.length === 0) return null;
  const active =
    thermal.gpus.find((g) => g.coreTempC !== null) ?? thermal.gpus[0];
  return active?.coreTempC ?? null;
}

function getDiskTemp(
  thermal: ThermalSnapshot | null,
  diskIndex: number,
  mountPoint?: string
): number | null {
  if (!thermal || thermal.disks.length === 0) return null;
  if (mountPoint) {
    const cleanLetter = mountPoint.replace(/[^A-Za-z]/g, "").toUpperCase();
    if (cleanLetter) {
      const matched = thermal.disks.find((d) =>
        d.name.toUpperCase().includes(`${cleanLetter}:`)
      );
      if (matched) return matched.valueC;
    }
  }
  if (thermal.disks[diskIndex]) {
    return thermal.disks[diskIndex].valueC;
  }
  return diskIndex === 0 ? thermal.disks[0].valueC : null;
}

export function Dashboard({
  theme,
  pollIntervalMs = 2000,
  embedded = false,
}: DashboardProps) {
  const {
    overview: data,
    usageHistory: history,
    overviewError: error,
    thermal,
  } = useTelemetry();

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-500/20 bg-rose-500/10 p-6 text-sm text-[var(--status-danger)]">
        Erro ao carregar telemetria: {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="wr-glass-card flex min-h-[320px] items-center justify-center rounded-2xl p-8">
        <WhaleLoader
          label="Carregando Painel Geral..."
          sublabel="Lendo telemetria de CPU, GPU, memória RAM e unidades de disco."
        />
      </div>
    );
  }

  const primaryDisk = data.disks[0];
  const cpuTempC = getCpuTemp(thermal);
  const gpuTempC = getGpuTemp(thermal);
  const primaryDiskTempC = getDiskTemp(thermal, 0, primaryDisk?.mountPoint);
  const cpuClockMhz = thermal?.cpuClockMhz ?? data.cpuClockMhz ?? null;
  const gpuClockMhz =
    thermal?.gpus?.find((g) => g.clockMhz && g.clockMhz > 0)?.clockMhz ??
    data.gpuClockMhz ??
    null;
  const cpuClockLabel =
    cpuClockMhz && cpuClockMhz > 0
      ? `${(cpuClockMhz / 1000).toFixed(2)} GHz`
      : null;
  const gpuClockLabel =
    gpuClockMhz && gpuClockMhz > 0 ? `${Math.round(gpuClockMhz)} MHz` : null;
  const thermalWarning =
    (cpuTempC !== null && cpuTempC >= 85) ||
    (gpuTempC !== null && gpuTempC >= 85);

  return (
    <div className="space-y-5">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-0.5 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex items-center gap-1.5">
              <Monitor className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              {data.hostname} • {data.osName} {data.osVersion}
            </span>
            <span className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              Ligado há {formatUptime(data.uptimeSeconds)}
            </span>
          </div>
          {thermalWarning && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-[var(--status-warning)] ring-1 ring-amber-400/30">
              <ShieldAlert className="h-3.5 w-3.5" />
              Atenção Térmica
            </span>
          )}
        </div>
      ) : (
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <ModuleWhaleEmblem module="dashboard" theme={theme} />
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                  Visão Geral do Sistema
                </h2>
                {thermalWarning && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-[var(--status-warning)] ring-1 ring-amber-400/30">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Atenção Térmica
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-[var(--text-muted)]">
                <span className="flex items-center gap-1.5">
                  <Monitor className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  {data.hostname} • {data.osName} {data.osVersion}
                </span>
                <span className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  Ligado há {formatUptime(data.uptimeSeconds)}
                </span>
              </div>
            </div>
          </div>
        </header>
      )}

      {/* 4 Telemetry Meter Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <RadialGaugeCard
          title="Processador (CPU)"
          valueLabel={`${data.cpuUsagePercent.toFixed(1)}%`}
          detail={
            cpuClockLabel
              ? `${cpuClockLabel} • ${data.cpuCores} threads`
              : `${data.cpuCores} threads`
          }
          subtitle={data.cpuBrand}
          percent={data.cpuUsagePercent}
          icon={Cpu}
          accent="purple"
          sparkline={history.map((p) => p.cpu)}
          temperatureC={cpuTempC}
        />

        <RadialGaugeCard
          title="Placa de Vídeo (GPU)"
          valueLabel={
            data.gpuUsagePercent !== null
              ? `${data.gpuUsagePercent.toFixed(0)}%`
              : "—"
          }
          detail={(() => {
            const vramStr =
              data.gpuMemoryUsedMb !== null && data.gpuMemoryTotalMb !== null
                ? `${(data.gpuMemoryUsedMb / 1024).toFixed(1)} / ${(
                    data.gpuMemoryTotalMb / 1024
                  ).toFixed(0)} GB VRAM`
                : null;
            if (gpuClockLabel && vramStr) return `${gpuClockLabel} • ${vramStr}`;
            if (gpuClockLabel) return gpuClockLabel;
            return vramStr || "Sem telemetria";
          })()}
          subtitle={data.gpuName || "GPU não detectada"}
          percent={data.gpuUsagePercent ?? 0}
          icon={Monitor}
          accent="green"
          sparkline={
            data.gpuUsagePercent !== null
              ? history.map((p) => p.gpu ?? 0)
              : undefined
          }
          temperatureC={gpuTempC}
        />

        <RadialGaugeCard
          title="Memória RAM"
          valueLabel={`${data.memoryUsagePercent.toFixed(0)}%`}
          detail={formatBytes(data.usedMemoryBytes)}
          subtitle={`Total disponível: ${formatBytes(data.totalMemoryBytes)}`}
          percent={data.memoryUsagePercent}
          icon={MemoryStick}
          accent="purple"
          sparkline={history.map((p) => p.ram)}
        />

        <RadialGaugeCard
          title="Disco Principal"
          valueLabel={
            primaryDisk ? `${primaryDisk.usagePercent.toFixed(0)}%` : "—"
          }
          detail={
            primaryDisk
              ? data.diskActivePercent !== null
                ? `Uso ${data.diskActivePercent.toFixed(0)}% • ${formatBytes(
                    primaryDisk.availableBytes
                  )} livres`
                : `${formatBytes(primaryDisk.availableBytes)} livres`
              : ""
          }
          subtitle={
            primaryDisk
              ? `${primaryDisk.mountPoint} • ${formatBytes(
                  primaryDisk.usedBytes
                )} / ${formatBytes(primaryDisk.totalBytes)}`
              : "Nenhum disco detectado"
          }
          percent={primaryDisk ? primaryDisk.usagePercent : 0}
          icon={HardDrive}
          accent="green"
          sparkline={
            data.diskActivePercent !== null
              ? history.map((p) => p.disk ?? 0)
              : undefined
          }
          temperatureC={primaryDiskTempC}
        />
      </section>

      {/* Live Interactive Chart (CPU + GPU + RAM + Disk + Global Temperatures) */}
      <LiveUsageChart history={history} pollIntervalMs={pollIntervalMs} />

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="wr-glass-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-[var(--text-primary)]">
              Unidades de Armazenamento
            </h3>
            {data.diskActivePercent !== null && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                <span className="rounded-md bg-teal-500/12 px-2 py-0.5 font-semibold text-teal-400">
                  Uso {data.diskActivePercent.toFixed(0)}%
                </span>
                <span>L: {formatRate(data.diskReadBytesPerSec)}</span>
                <span>E: {formatRate(data.diskWriteBytesPerSec)}</span>
              </div>
            )}
          </div>
          <div className="mt-4 space-y-3.5">
            {data.disks.map((disk, idx) => {
              const dTemp = getDiskTemp(thermal, idx, disk.mountPoint);
              return (
                <div key={disk.mountPoint} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                      <span>
                        {disk.mountPoint}{" "}
                        <span className="text-[var(--text-muted)]">
                          ({disk.fileSystem || "Local"})
                        </span>
                      </span>
                      {dTemp !== null && dTemp > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-sky-400 tabular-nums">
                          <Thermometer className="h-2.5 w-2.5" />
                          {dTemp.toFixed(0)}°C
                        </span>
                      )}
                    </span>
                    <span className="text-[var(--text-muted)]">
                      {formatBytes(disk.usedBytes)} /{" "}
                      {formatBytes(disk.totalBytes)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className="h-full rounded-full bg-[#22c55e] transition-all duration-500"
                      style={{ width: `${Math.min(100, disk.usagePercent)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="wr-glass-card rounded-2xl p-5">
          <h3 className="text-sm font-medium text-[var(--text-primary)]">
            Maiores Consumidores de Memória
          </h3>
          <div className="mt-4 divide-y divide-[var(--border-subtle)]">
            {data.topProcesses.map((proc) => (
              <div
                key={proc.pid}
                className="flex items-center justify-between py-2.5 text-xs first:pt-0 last:pb-0"
              >
                <div className="min-w-0 pr-3">
                  <p className="truncate font-medium text-[var(--text-primary)]">
                    {proc.name}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    PID {proc.pid}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-medium text-[var(--text-primary)]">
                    {formatBytes(proc.memoryBytes)}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    CPU {proc.cpuPercent.toFixed(1)}%
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
