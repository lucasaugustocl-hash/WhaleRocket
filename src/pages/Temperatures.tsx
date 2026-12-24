import {
  Cpu,
  Flame,
  HardDrive,
  Monitor,
  Zap,
} from "lucide-react";
import { LiveThermalChart } from "../components/LiveThermalChart";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { WhaleLoader } from "../components/WhaleLoader";
import { useTelemetry } from "../context/TelemetryContext";

interface TemperaturesProps {
  theme: AppTheme;
  pollIntervalMs?: number;
}

/** Explicações dos códigos de diagnóstico enviados pelo motor de sensores (`worker.ps1`). */
const THERMAL_NOTES: Record<string, string> = {
  "lib-falhou":
    "O motor de sensores não conseguiu carregar a biblioteca de leitura. Reinstale o Whale Rocket Suite ou verifique se o antivírus bloqueou os arquivos da pasta resources\\sensors.",
  "maquina-virtual":
    "Este PC é uma máquina virtual: o processador virtual não expõe sensor de temperatura.",
  "sem-admin":
    "Abra o Whale Rocket Suite como administrador para liberar a leitura exata da temperatura do processador.",
  "pawnio-ausente":
    "O driver PawnIO não está instalado. Ele é necessário para ler a temperatura exata da CPU em Intel e AMD. Reinstale ou atualize o Whale Rocket Suite para instalá-lo.",
  "driver-bloqueado":
    "O driver de sensores está instalado, mas o Windows ou o antivírus impediu a leitura. Verifique o antivírus e a Segurança do Windows (Isolamento do núcleo / Integridade da memória).",
  "estimativa-acpi":
    "Valor aproximado: vem da zona térmica geral do Windows, não do sensor interno da CPU.",
  "sem-sensor-cpu":
    "Este PC não expõe nenhum sensor de temperatura da CPU ao Windows.",
};

const THERMAL_SOURCE_LABEL: Record<string, string> = {
  "sensor-cpu": "Sensor interno da CPU",
  "placa-mae": "Sensor da placa-mãe",
  "zona-termica": "Zona térmica do Windows",
  acpi: "Sensor ACPI",
};

function getTempColor(tempC: number): {
  bar: string;
  badge: string;
  label: string;
} {
  if (tempC >= 80) {
    return {
      bar: "bg-rose-500",
      badge: "bg-rose-500/15 text-[var(--status-danger)]",
      label: "Alta",
    };
  }
  if (tempC >= 60) {
    return {
      bar: "bg-amber-500",
      badge: "bg-amber-500/15 text-[var(--status-warning)]",
      label: "Moderada",
    };
  }
  return {
    bar: "bg-[#22c55e]",
    badge: "bg-[#22c55e]/15 text-[var(--accent-green-text)]",
    label: "Ideal",
  };
}

export function Temperatures({
  theme,
  pollIntervalMs = 2000,
}: TemperaturesProps) {
  const {
    thermal: data,
    thermalHistory: history,
    thermalError: error,
  } = useTelemetry();
  const effectiveInterval = Math.max(1500, pollIntervalMs);

  const primaryGpu =
    data?.gpus.find((g) => g.coreTempC !== null) ?? data?.gpus[0];
  const cpuStatus =
    data?.cpuPackageC !== null && data?.cpuPackageC !== undefined
      ? getTempColor(data.cpuPackageC)
      : null;
  const gpuStatus =
    primaryGpu?.coreTempC !== null && primaryGpu?.coreTempC !== undefined
      ? getTempColor(primaryGpu.coreTempC)
      : null;

  return (
    <div className="space-y-5 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <ModuleWhaleEmblem module="temperatures" theme={theme} />
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              Temperaturas
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Acompanhe em tempo real o aquecimento do processador, placa de
              vídeo e discos.
            </p>
          </div>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-[var(--status-danger)]">
          {error}
        </div>
      )}

      {!data && !error && (
        <div className="wr-glass-card rounded-2xl p-6">
          <WhaleLoader
            label="Inicializando sensores térmicos..."
            sublabel="Conectando ao motor de temperaturas de CPU, GPU e SSDs."
          />
        </div>
      )}

      {data && (data.notes?.length ?? 0) > 0 && (
        <div
          role="status"
          className="space-y-1 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-[var(--status-warning)]"
        >
          {data.notes!.map((code) =>
            THERMAL_NOTES[code] ? <p key={code}>{THERMAL_NOTES[code]}</p> : null,
          )}
        </div>
      )}

      {data && (
        <>
          {/* Main Thermal Cards */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="wr-glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  CPU Package
                </span>
                <Cpu className="h-4 w-4 text-[var(--accent-purple-text)]" />
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-3xl font-bold tracking-tight text-[var(--text-primary)]">
                  {data.cpuPackageC !== null
                    ? `${data.cpuPackageC.toFixed(1)} °C`
                    : "—"}
                </span>
                {cpuStatus && (
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${cpuStatus.badge}`}
                  >
                    {cpuStatus.label}
                  </span>
                )}
              </div>
              <p className="mt-1 break-words text-xs leading-snug text-[var(--text-muted)]">
                {data.cpuName || "Processador"}
              </p>
              {data.cpuSource && THERMAL_SOURCE_LABEL[data.cpuSource] && (
                <p className="mt-0.5 break-words text-[10px] leading-snug text-[var(--text-muted)]">
                  Fonte: {THERMAL_SOURCE_LABEL[data.cpuSource]}
                </p>
              )}
            </div>

            <div className="wr-glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  GPU Dedicada
                </span>
                <Monitor className="h-4 w-4 text-[var(--accent-green-text)]" />
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-3xl font-bold tracking-tight text-[var(--text-primary)]">
                  {primaryGpu?.coreTempC !== null &&
                  primaryGpu?.coreTempC !== undefined
                    ? `${primaryGpu.coreTempC.toFixed(1)} °C`
                    : "—"}
                </span>
                {gpuStatus && (
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${gpuStatus.badge}`}
                  >
                    {gpuStatus.label}
                  </span>
                )}
              </div>
              <p className="mt-1 break-words text-xs leading-snug text-[var(--text-muted)]">
                {primaryGpu ? primaryGpu.name : "Nenhuma GPU com sensor"}
              </p>
              {primaryGpu && (
                <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                  {primaryGpu.hotspotTempC !== null && (
                    <span className="inline-flex items-center gap-1">
                      <Flame className="h-3 w-3 text-amber-400" />
                      Hotspot: <strong>{primaryGpu.hotspotTempC.toFixed(1)} °C</strong>
                    </span>
                  )}
                  {primaryGpu.powerWatts !== null && (
                    <span className="inline-flex items-center gap-1">
                      <Zap className="h-3 w-3 text-[var(--accent-purple-text)]" />
                      <strong>{primaryGpu.powerWatts.toFixed(1)} W</strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="wr-glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  Armazenamento
                </span>
                <HardDrive className="h-4 w-4 text-[var(--accent-purple-text)]" />
              </div>
              <div className="mt-3">
                {data.disks.length === 0 ? (
                  <p className="text-sm font-medium text-[var(--text-muted)]">
                    Nenhum sensor de disco disponível
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data.disks.map((d) => {
                      const st = getTempColor(d.valueC);
                      return (
                        <div
                          key={d.name}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="break-words text-[var(--text-primary)]">
                            {d.name}
                          </span>
                          <span
                            className={`shrink-0 rounded-md px-2 py-0.5 font-semibold ${st.badge}`}
                          >
                            {d.valueC.toFixed(0)} °C
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Interactive Live Thermal Chart */}
          <LiveThermalChart
            history={history}
            pollIntervalMs={effectiveInterval}
          />

          {/* Individual CPU Cores Grid */}
          {data.cpuCores.length > 0 && (
            <section className="wr-glass-card rounded-2xl p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Núcleos Individuais da CPU ({data.cpuCores.length} sensores)
                </h3>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Atual • Mín / Máx da sessão
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.cpuCores.map((core) => {
                  const st = getTempColor(core.valueC);
                  const pct = Math.max(0, Math.min(100, core.valueC));
                  return (
                    <div
                      key={core.name}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="break-words text-xs font-medium text-[var(--text-primary)]">
                          {core.name}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-semibold ${st.badge}`}
                        >
                          {core.valueC.toFixed(1)} °C
                        </span>
                      </div>

                      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${st.bar}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                        <span>Mín {core.minC.toFixed(0)} °C</span>
                        <span>Máx {core.maxC.toFixed(0)} °C</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
