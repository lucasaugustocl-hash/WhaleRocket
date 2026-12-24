import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Cable,
  CheckCircle2,
  FileDown,
  Gauge,
  Globe,
  History,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { LiveNetworkChart } from "../components/LiveNetworkChart";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { WhaleLoader } from "../components/WhaleLoader";
import { useTelemetry } from "../context/TelemetryContext";
import {
  exportPingHistoryPdf,
  exportSpeedHistoryPdf,
} from "../lib/network-pdf";
import type { ActiveConnectionItem } from "../types/diagnostics";
import type {
  NetworkOverview,
  PingHistoryEntry,
  PingTargetResult,
  SpeedHistoryEntry,
  SpeedTestResult,
} from "../types/network";

interface NetworkProps {
  theme: AppTheme;
}

type SpeedEngineId = "speedtest" | "cloudflare" | "google";

const SPEED_HISTORY_KEY = "whalerocket_speed_history_v1";
const PING_HISTORY_KEY = "whalerocket_ping_history_v1";
const MAX_HISTORY = 10;

let networkCache: NetworkOverview | null = null;
let pingCache: PingTargetResult[] = [];

function loadSpeedHistory(): SpeedHistoryEntry[] {
  try {
    const raw = localStorage.getItem(SPEED_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function loadPingHistory(): PingHistoryEntry[] {
  try {
    const raw = localStorage.getItem(PING_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

const SPEED_ENGINES: {
  id: SpeedEngineId;
  title: string;
  subtitle: string;
  badge: string;
}[] = [
  {
    id: "speedtest",
    title: "Speedtest",
    subtitle:
      "8 conexões simultâneas com detecção do servidor local mais próximo e medição sustentada.",
    badge: "Recomendado",
  },
  {
    id: "cloudflare",
    title: "Cloudflare Speed",
    subtitle:
      "6 conexões paralelas na borda global da Cloudflare com latência direta para 1.1.1.1.",
    badge: "Alta Precisão",
  },
  {
    id: "google",
    title: "Google / M-Lab",
    subtitle:
      "Medição multi-conexão com servidor M-Lab mais próximo e latência no Google (8.8.8.8).",
    badge: "Global",
  },
];

const DNS_PRESETS: {
  id: "google" | "cloudflare" | "quad9" | "auto";
  title: string;
  servers: string;
  description: string;
}[] = [
  {
    id: "google",
    title: "Google DNS",
    servers: "8.8.8.8 • 8.8.4.4",
    description: "Estável, rápido e amplamente utilizado no mundo todo.",
  },
  {
    id: "cloudflare",
    title: "Cloudflare DNS",
    servers: "1.1.1.1 • 1.0.0.1",
    description: "Focado em baixíssima latência e privacidade.",
  },
  {
    id: "quad9",
    title: "Quad9 Segurança",
    servers: "9.9.9.9 • 149.112.112.112",
    description: "Bloqueia domínios maliciosos e phishing automaticamente.",
  },
  {
    id: "auto",
    title: "Automático (Provedor)",
    servers: "DHCP / Roteador",
    description: "Restaura o servidor DNS padrão fornecido pela sua operadora.",
  },
];

function SignalBars({ percent }: { percent: number }) {
  const activeBars =
    percent >= 75 ? 4 : percent >= 50 ? 3 : percent >= 25 ? 2 : 1;
  return (
    <div className="flex h-5 items-end gap-1" aria-label={`Sinal ${percent}%`}>
      {[1, 2, 3, 4].map((level) => {
        const active = level <= activeBars;
        const heightClass =
          level === 1
            ? "h-2"
            : level === 2
            ? "h-3"
            : level === 3
            ? "h-4"
            : "h-5";
        return (
          <span
            key={level}
            className={`w-1.5 rounded-full transition-colors ${heightClass} ${
              active ? "bg-[#22c55e]" : "bg-[var(--bg-subtle)]"
            }`}
          />
        );
      })}
    </div>
  );
}

function getPingQuality(ms: number): { label: string; badgeClass: string } {
  if (ms < 30) {
    return {
      label: "Excelente",
      badgeClass: "bg-[#22c55e]/15 text-[var(--accent-green-text)]",
    };
  }
  if (ms < 75) {
    return {
      label: "Bom",
      badgeClass: "bg-amber-500/15 text-[var(--status-warning)]",
    };
  }
  return {
    label: "Alto",
    badgeClass: "bg-rose-500/15 text-[var(--status-danger)]",
  };
}

export async function prefetchNetworkOverview(): Promise<void> {
  if (networkCache) return;
  try {
    const data = await invoke<NetworkOverview>("get_network_overview");
    networkCache = data;
  } catch {
    // ignore prefetch errors
  }
}

export function Network({ theme }: NetworkProps) {
  const { usageHistory } = useTelemetry();
  const [info, setInfo] = useState<NetworkOverview | null>(() => networkCache);
  const [loadingInfo, setLoadingInfo] = useState(!networkCache);

  const [speedModalOpen, setSpeedModalOpen] = useState(false);
  const [speedHistoryOpen, setSpeedHistoryOpen] = useState(false);
  const [selectedEngine, setSelectedEngine] =
    useState<SpeedEngineId>("speedtest");
  const [testingSpeed, setTestingSpeed] = useState(false);
  const [speedHistory, setSpeedHistory] = useState<SpeedHistoryEntry[]>(
    loadSpeedHistory
  );

  const [dnsModalOpen, setDnsModalOpen] = useState(false);
  const [busyDns, setBusyDns] = useState<string | null>(null);

  const [pings, setPings] = useState<PingTargetResult[]>(() => pingCache);
  const [pingHistory, setPingHistory] = useState<PingHistoryEntry[]>(
    loadPingHistory
  );
  const [pingHistoryOpen, setPingHistoryOpen] = useState(false);
  const [pingModalOpen, setPingModalOpen] = useState(false);
  const [loadingPing, setLoadingPing] = useState(false);

  const [exportingPdf, setExportingPdf] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [connections, setConnections] = useState<ActiveConnectionItem[]>([]);
  const [loadingConns, setLoadingConns] = useState(false);
  const [connsLoaded, setConnsLoaded] = useState(false);
  const [connQuery, setConnQuery] = useState("");
  const [killingPid, setKillingPid] = useState<number | null>(null);

  const loadActiveConnections = useCallback(async () => {
    setLoadingConns(true);
    try {
      const list = await invoke<ActiveConnectionItem[]>("list_active_connections");
      setConnections(list);
      setConnsLoaded(true);
    } catch {
      setConnections([]);
    } finally {
      setLoadingConns(false);
    }
  }, []);

  const handleKillConnectionProcess = async (pid: number, name: string) => {
    setKillingPid(pid);
    try {
      await invoke("kill_process", { pid });
      setFeedback(`Processo ${name} (PID ${pid}) encerrado.`);
      await loadActiveConnections();
    } catch {
      setFeedback(`Não foi possível encerrar ${name} (PID ${pid}).`);
    } finally {
      setKillingPid(null);
    }
  };
  const [error, setError] = useState<string | null>(null);

  const loadInfo = useCallback(async (force = false) => {
    if (!force && networkCache) {
      setInfo(networkCache);
      setLoadingInfo(false);
      return;
    }
    setLoadingInfo(true);
    setError(null);
    try {
      const data = await invoke<NetworkOverview>("get_network_overview");
      networkCache = data;
      setInfo(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível ler os dados da rede."
      );
    } finally {
      setLoadingInfo(false);
    }
  }, []);

  useEffect(() => {
    if (!networkCache) {
      loadInfo(false);
    }
  }, [loadInfo]);

  const handleRunSpeedTest = async (engine: SpeedEngineId) => {
    setSelectedEngine(engine);
    setTestingSpeed(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await invoke<SpeedTestResult>("run_speed_test", { engine });
      const entry: SpeedHistoryEntry = {
        ...res,
        dateTime: new Date().toLocaleString("pt-BR", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      };
      setSpeedHistory((prev) => {
        const next = [entry, ...prev].slice(0, MAX_HISTORY);
        localStorage.setItem(SPEED_HISTORY_KEY, JSON.stringify(next));
        return next;
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível completar o teste de velocidade."
      );
    } finally {
      setTestingSpeed(false);
    }
  };

  const handlePingCheck = async () => {
    setLoadingPing(true);
    setError(null);
    try {
      const res = await invoke<PingTargetResult[]>("run_ping_check");
      pingCache = res;
      setPings(res);
      const entry: PingHistoryEntry = {
        dateTime: new Date().toLocaleString("pt-BR", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        targets: res,
      };
      setPingHistory((prev) => {
        const next = [entry, ...prev].slice(0, MAX_HISTORY);
        localStorage.setItem(PING_HISTORY_KEY, JSON.stringify(next));
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao medir latência.");
    } finally {
      setLoadingPing(false);
    }
  };

  const handleExportSpeedPdf = async () => {
    if (speedHistory.length === 0) return;
    setExportingPdf(true);
    setError(null);
    try {
      const savedPath = await exportSpeedHistoryPdf(speedHistory, info);
      setFeedback(`PDF salvo em: ${savedPath}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao exportar PDF.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportPingPdf = async () => {
    if (pingHistory.length === 0) return;
    setExportingPdf(true);
    setError(null);
    try {
      const savedPath = await exportPingHistoryPdf(pingHistory, info);
      setFeedback(`PDF salvo em: ${savedPath}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao exportar PDF.");
    } finally {
      setExportingPdf(false);
    }
  };

  const clearSpeedHistory = () => {
    localStorage.removeItem(SPEED_HISTORY_KEY);
    setSpeedHistory([]);
  };

  const clearPingHistory = () => {
    localStorage.removeItem(PING_HISTORY_KEY);
    setPingHistory([]);
  };

  const handleDnsPreset = async (
    preset: "auto" | "google" | "cloudflare" | "quad9"
  ) => {
    if (!info?.adapterName) return;
    setBusyDns(preset);
    setError(null);
    setFeedback(null);
    try {
      const msg = await invoke<string>("set_dns_preset", {
        adapterName: info.adapterName,
        preset,
      });
      setFeedback(msg);
      setDnsModalOpen(false);
      await loadInfo(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao alterar DNS.");
    } finally {
      setBusyDns(null);
    }
  };

  const handleFlushDns = async () => {
    setBusyDns("flush");
    setError(null);
    setFeedback(null);
    try {
      const msg = await invoke<string>("flush_dns_cache");
      setFeedback(msg);
      setDnsModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao limpar DNS.");
    } finally {
      setBusyDns(null);
    }
  };

  const latestSpeed = speedHistory[0] ?? null;

  const securityBadgeClass =
    info?.securityStatus === "Segura"
      ? "bg-[#22c55e]/15 text-[var(--accent-green-text)] ring-[#22c55e]/30"
      : info?.securityStatus === "Insegura"
      ? "bg-rose-500/15 text-[var(--status-danger)] ring-rose-500/30"
      : "bg-amber-500/15 text-[var(--status-warning)] ring-amber-500/30";

  return (
    <div className="space-y-6 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <ModuleWhaleEmblem module="network" theme={theme} />
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              Rede & Velocidade
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Veja a qualidade do Wi-Fi, segurança da conexão e teste a
              velocidade da sua internet.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => loadInfo(true)}
          disabled={loadingInfo}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loadingInfo ? "animate-spin" : ""}`}
          />
          Atualizar
        </button>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-[var(--status-danger)]">
          {error}
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs text-[var(--status-success)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span className="truncate">{feedback}</span>
        </div>
      )}

      {loadingInfo && !info && (
        <div className="wr-glass-card rounded-2xl p-6">
          <WhaleLoader
            label="Analisando sua conexão..."
            sublabel="Identificando rede, segurança, provedor e sinal Wi-Fi."
          />
        </div>
      )}

      {info && (
        <>
          {/* Compact Top Action Bar: 3 Big Launch Buttons (Speed Test, DNS, Ping) */}
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              type="button"
              disabled={!info.connected}
              onClick={() => setSpeedModalOpen(true)}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[#22c55e] px-4 py-3.5 text-left text-slate-950 transition-all hover:bg-[#4ade80] active:scale-[0.99] disabled:opacity-45"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">
                  Teste de Velocidade
                </p>
                <p className="mt-0.5 truncate text-[11px] font-medium text-slate-900/80">
                  {latestSpeed
                    ? `↓ ${latestSpeed.downloadMbps.toFixed(1)} • ↑ ${latestSpeed.uploadMbps.toFixed(1)} Mbps`
                    : "Medir download e upload"}
                </p>
              </div>
              <Gauge className="h-5 w-5 shrink-0" />
            </button>

            <button
              type="button"
              disabled={!info.adapterName}
              onClick={() => setDnsModalOpen(true)}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[#22c55e] px-4 py-3.5 text-left text-slate-950 transition-all hover:bg-[#4ade80] active:scale-[0.99] disabled:opacity-45"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">Servidor DNS</p>
                <p className="mt-0.5 truncate text-[11px] font-medium text-slate-900/80">
                  {info.dnsServers.length > 0
                    ? info.dnsServers[0]
                    : "Automático (Provedor)"}
                </p>
              </div>
              <Globe className="h-5 w-5 shrink-0" />
            </button>

            <button
              type="button"
              disabled={!info.connected}
              onClick={() => {
                setPingModalOpen(true);
                if (pings.length === 0 && !loadingPing) {
                  void handlePingCheck();
                }
              }}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[#22c55e] px-4 py-3.5 text-left text-slate-950 transition-all hover:bg-[#4ade80] active:scale-[0.99] disabled:opacity-45"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">
                  Teste de Ping
                </p>
                <p className="mt-0.5 truncate text-[11px] font-medium text-slate-900/80">
                  {pings.length > 0 && pings[0]?.avgMs !== null
                    ? `${pings[0].label}: ${pings[0].avgMs.toFixed(0)} ms`
                    : "Latência, jitter e perda"}
                </p>
              </div>
              <Activity className="h-5 w-5 shrink-0" />
            </button>
          </section>

          {/* Connection, Security & Wi-Fi Signal */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="wr-glass-card min-w-0 overflow-hidden rounded-2xl p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  Conexão & Local
                </span>
                {info.connectionType === "Wi-Fi" ? (
                  <Wifi className="h-4 w-4 shrink-0 text-[var(--accent-green-text)]" />
                ) : (
                  <Cable className="h-4 w-4 shrink-0 text-[var(--accent-purple-text)]" />
                )}
              </div>

              <p
                className="mt-3 break-words text-lg font-semibold leading-snug text-[var(--text-primary)]"
                title={info.networkName}
              >
                {info.networkName || "Sem rede"}
              </p>
              <p
                className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-muted)]"
                title={info.location}
              >
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span className="break-words">{info.location}</span>
              </p>

              <div className="mt-4 divide-y divide-[var(--border-subtle)] text-xs">
                <div className="flex items-center justify-between gap-3 py-1.5">
                  <span className="shrink-0 text-[var(--text-muted)]">
                    Provedor
                  </span>
                  <span
                    className="min-w-0 break-words text-right font-medium text-[var(--text-primary)]"
                    title={info.isp}
                  >
                    {info.isp}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 py-1.5">
                  <span className="shrink-0 text-[var(--text-muted)]">
                    IP Público
                  </span>
                  <span
                    className="min-w-0 break-words text-right font-medium text-[var(--text-primary)]"
                    title={info.publicIp}
                  >
                    {info.publicIp}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 py-1.5">
                  <span className="shrink-0 text-[var(--text-muted)]">
                    IP Local
                  </span>
                  <span
                    className="min-w-0 break-words text-right font-medium text-[var(--text-primary)]"
                    title={info.localIp}
                  >
                    {info.localIp}
                  </span>
                </div>
              </div>
            </div>

            <div className="wr-glass-card min-w-0 overflow-hidden rounded-2xl p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  Segurança da Rede
                </span>
                {info.securityStatus === "Segura" ? (
                  <ShieldCheck className="h-4 w-4 text-[var(--accent-green-text)]" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-[var(--status-warning)]" />
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 text-sm font-semibold ring-1 ${securityBadgeClass}`}
                >
                  {info.securityStatus}
                </span>
                <span className="rounded-lg bg-[var(--bg-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
                  Perfil {info.profileCategory}
                </span>
              </div>

              <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
                {info.securityReason}
              </p>

              <div className="mt-4 divide-y divide-[var(--border-subtle)] text-xs">
                <div className="flex items-center justify-between gap-3 py-1.5">
                  <span className="shrink-0 text-[var(--text-muted)]">
                    Adaptador
                  </span>
                  <span className="min-w-0 break-words text-right font-medium text-[var(--text-primary)]">
                    {info.adapterName || "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 py-1.5">
                  <span className="shrink-0 text-[var(--text-muted)]">
                    Gateway
                  </span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {info.gateway}
                  </span>
                </div>
              </div>
            </div>

            <div className="wr-glass-card min-w-0 overflow-hidden rounded-2xl p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  {info.connectionType === "Wi-Fi"
                    ? "Sinal Wi-Fi"
                    : "Link Ethernet"}
                </span>
                <Globe className="h-4 w-4 text-[var(--accent-purple-text)]" />
              </div>

              {info.connectionType === "Wi-Fi" &&
              info.wifiSignalPercent !== null ? (
                <>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-3xl font-bold text-[var(--text-primary)]">
                      {info.wifiSignalPercent}%
                    </span>
                    <SignalBars percent={info.wifiSignalPercent} />
                  </div>
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className="h-full rounded-full bg-[#22c55e] transition-all duration-500"
                      style={{ width: `${info.wifiSignalPercent}%` }}
                    />
                  </div>
                  <div className="mt-4 divide-y divide-[var(--border-subtle)] text-xs">
                    <div className="flex justify-between py-1.5">
                      <span className="text-[var(--text-muted)]">
                        Banda / Canal
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {info.wifiBand || "—"}
                        {info.wifiChannel ? ` • Canal ${info.wifiChannel}` : ""}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <span className="text-[var(--text-muted)]">
                        Velocidade Link
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {info.linkSpeedMbps > 0
                          ? `${info.linkSpeedMbps} Mbps`
                          : "—"}
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-3 text-3xl font-bold text-[var(--text-primary)]">
                    {info.linkSpeedMbps > 0
                      ? `${info.linkSpeedMbps} Mbps`
                      : "Cabo"}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Conexão via cabo de rede estável e sem interferência de
                    sinal.
                  </p>
                </>
              )}
            </div>
          </section>

          {/* Real-Time Network Traffic Monitor (Unified LiveUsageChart Model) */}
          <LiveNetworkChart history={usageHistory} />

          {/* Active Network Connections per Program */}
          <section className="wr-glass-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[var(--accent-purple-text)]" />
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Conexões Ativas por Programa
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Veja quais aplicativos estão conectados à internet agora e
                    encerre processos suspeitos se precisar.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {connsLoaded && (
                  <input
                    type="text"
                    value={connQuery}
                    onChange={(e) => setConnQuery(e.target.value)}
                    placeholder="Filtrar programa ou IP..."
                    className="w-44 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-purple-500/50 focus:outline-none"
                  />
                )}
                <button
                  type="button"
                  onClick={loadActiveConnections}
                  disabled={loadingConns}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${loadingConns ? "animate-spin" : ""}`}
                  />
                  {connsLoaded ? "Atualizar" : "Ver Conexões"}
                </button>
              </div>
            </div>

            {connsLoaded && (
              <div className="mt-4 max-h-64 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
                {connections
                  .filter((c) => {
                    const q = connQuery.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      c.processName.toLowerCase().includes(q) ||
                      c.remoteAddress.toLowerCase().includes(q) ||
                      String(c.remotePort).includes(q)
                    );
                  })
                  .slice(0, 40)
                  .map((c, idx) => (
                    <div
                      key={`${c.pid}-${c.localPort}-${c.remoteAddress}-${c.remotePort}-${idx}`}
                      className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-3.5 py-2 text-xs last:border-b-0"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-semibold leading-snug text-[var(--text-primary)]">
                          {c.processName}{" "}
                          <span className="font-normal text-[var(--text-muted)]">
                            (PID {c.pid})
                          </span>
                        </p>
                        <p className="truncate text-[11px] text-[var(--text-muted)] tabular-nums">
                          {c.remoteAddress}:{c.remotePort} • Porta local {c.localPort}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="rounded-full bg-[#22c55e]/12 px-2 py-0.5 text-[10px] font-medium text-[var(--accent-green-text)]">
                          {c.state}
                        </span>
                        <button
                          type="button"
                          disabled={killingPid === c.pid}
                          onClick={() =>
                            handleKillConnectionProcess(c.pid, c.processName)
                          }
                          title="Encerrar este processo"
                          className="cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] font-semibold text-[var(--status-danger)] hover:bg-rose-500/20 disabled:opacity-40"
                        >
                          Encerrar
                        </button>
                      </div>
                    </div>
                  ))}
                {connections.length === 0 && (
                  <p className="p-4 text-center text-xs text-[var(--text-muted)]">
                    Nenhuma conexão externa ativa encontrada neste momento.
                  </p>
                )}
              </div>
            )}
          </section>
        </>
      )}

      {/* Ping & Stability Pop-up */}
      {pingModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
          onClick={() => setPingModalOpen(false)}
        >
          <div
            className="wr-glass-card w-full max-w-3xl rounded-2xl border border-[var(--border-strong)] p-5 sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[var(--accent-green-text)]" />
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    Diagnóstico de Ping & Estabilidade
                  </h3>
                </div>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Mede latência média, mínima/máxima, jitter e perda de pacotes
                  nos principais servidores.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPingModalOpen(false)}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setPingModalOpen(false);
                  setPingHistoryOpen(true);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
              >
                <History className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                Histórico ({pingHistory.length})
              </button>

              <button
                type="button"
                disabled={loadingPing || !info?.connected}
                onClick={handlePingCheck}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#22c55e] px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50"
              >
                {loadingPing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Zap className="h-3.5 w-3.5" />
                )}
                {loadingPing ? "Testando..." : "Testar Ping Novamente"}
              </button>
            </div>

            {pings.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
                {loadingPing
                  ? "Enviando pacotes para Google DNS, Cloudflare, Google, YouTube e GitHub..."
                  : "Clique em Testar Ping Novamente para iniciar a análise."}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {pings.map((p) => {
                  const quality =
                    p.online && p.avgMs !== null
                      ? getPingQuality(p.avgMs)
                      : null;
                  return (
                    <div
                      key={p.host}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="break-words text-xs font-semibold leading-snug text-[var(--text-primary)]">
                          {p.label}
                        </span>
                        {quality ? (
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${quality.badgeClass}`}
                          >
                            {quality.label}
                          </span>
                        ) : (
                          <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-danger)]">
                            Offline
                          </span>
                        )}
                      </div>

                      <p className="mt-2 text-xl font-bold text-[var(--text-primary)]">
                        {p.online && p.avgMs !== null
                          ? `${p.avgMs.toFixed(0)} ms`
                          : "—"}
                      </p>

                      <div className="mt-2 space-y-0.5 text-[10px] text-[var(--text-muted)]">
                        <p>
                          Mín/Máx:{" "}
                          {p.minMs !== null && p.maxMs !== null
                            ? `${p.minMs} / ${p.maxMs} ms`
                            : "—"}
                        </p>
                        <p>
                          Jitter:{" "}
                          {p.jitterMs !== null ? `${p.jitterMs} ms` : "—"} •
                          Perda: {p.lossPercent}%
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Speed Test Engine Selection Pop-up */}
      {speedModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
          onClick={() => !testingSpeed && setSpeedModalOpen(false)}
        >
          <div
            className="wr-glass-card w-full max-w-lg rounded-2xl p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                  Teste de Velocidade
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Selecione o motor de medição desejado.
                </p>
              </div>
              {!testingSpeed && (
                <button
                  type="button"
                  onClick={() => setSpeedModalOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {testingSpeed ? (
              <div className="mt-4">
                <WhaleLoader
                  label="Medindo velocidade da internet..."
                  sublabel={`Executando motor ${
                    SPEED_ENGINES.find((e) => e.id === selectedEngine)?.title ??
                    "Speedtest"
                  } (Download, Upload e Ping).`}
                />
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div className="space-y-2">
                  {SPEED_ENGINES.map((eng) => (
                    <button
                      key={eng.id}
                      type="button"
                      onClick={() => handleRunSpeedTest(eng.id)}
                      className="wr-nav-btn flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 text-left hover:border-[#22c55e]/50 hover:bg-[var(--bg-card-hover)] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--text-primary)]">
                            {eng.title}
                          </span>
                          <span className="rounded-md bg-[#22c55e]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-green-text)]">
                            {eng.badge}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          {eng.subtitle}
                        </p>
                      </div>
                      <Gauge className="h-4 w-4 shrink-0 text-[var(--accent-green-text)]" />
                    </button>
                  ))}
                </div>

                {latestSpeed && (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Último Resultado ({latestSpeed.engineLabel} •{" "}
                      {latestSpeed.testedAt})
                    </p>
                    <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-[var(--bg-card)] p-2.5">
                        <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                          <ArrowDown className="h-3 w-3 text-[var(--accent-green-text)]" />
                          Download
                        </span>
                        <p className="mt-0.5 text-base font-bold text-[var(--text-primary)]">
                          {latestSpeed.downloadMbps.toFixed(1)}
                          <span className="ml-0.5 text-[10px] font-normal text-[var(--text-muted)]">
                            Mbps
                          </span>
                        </p>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-card)] p-2.5">
                        <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                          <ArrowUp className="h-3 w-3 text-[var(--accent-purple-text)]" />
                          Upload
                        </span>
                        <p className="mt-0.5 text-base font-bold text-[var(--text-primary)]">
                          {latestSpeed.uploadMbps.toFixed(1)}
                          <span className="ml-0.5 text-[10px] font-normal text-[var(--text-muted)]">
                            Mbps
                          </span>
                        </p>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-card)] p-2.5">
                        <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                          <Activity className="h-3 w-3 text-[var(--accent-green-text)]" />
                          Ping
                        </span>
                        <p className="mt-0.5 text-base font-bold text-[var(--text-primary)]">
                          {latestSpeed.pingMs.toFixed(0)}
                          <span className="ml-0.5 text-[10px] font-normal text-[var(--text-muted)]">
                            ms
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Speed History Pop-up (Last 10 + PDF Export) */}
      {speedHistoryOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
          onClick={() => setSpeedHistoryOpen(false)}
        >
          <div
            className="wr-glass-card w-full max-w-2xl rounded-2xl p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                  Histórico de Velocidade (Últimos {MAX_HISTORY})
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Registros salvos automaticamente a cada medição realizada.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSpeedHistoryOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 max-h-80 space-y-2 overflow-y-auto pr-1">
              {speedHistory.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
                  Nenhum teste de velocidade registrado ainda.
                </div>
              ) : (
                speedHistory.map((item, idx) => (
                  <div
                    key={`${item.dateTime}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-[var(--text-primary)]">
                        {item.engineLabel}{" "}
                        <span className="font-normal text-[var(--text-muted)]">
                          • {item.serverLocation}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {item.dateTime}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 font-semibold">
                      <span className="text-[var(--accent-green-text)]">
                        ↓ {item.downloadMbps.toFixed(1)} Mbps
                      </span>
                      <span className="text-[var(--accent-purple-text)]">
                        ↑ {item.uploadMbps.toFixed(1)} Mbps
                      </span>
                      <span className="text-[var(--text-primary)]">
                        {item.pingMs.toFixed(0)} ms
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4">
              <button
                type="button"
                disabled={speedHistory.length === 0}
                onClick={clearSpeedHistory}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-[var(--status-danger)] hover:bg-rose-500/20 disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Limpar Histórico
              </button>

              <button
                type="button"
                disabled={speedHistory.length === 0 || exportingPdf}
                onClick={handleExportSpeedPdf}
                className="inline-flex items-center gap-2 rounded-xl bg-[#22c55e] px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-40 cursor-pointer"
              >
                {exportingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileDown className="h-3.5 w-3.5" />
                )}
                Exportar em PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ping History Pop-up (Last 10 + PDF Export) */}
      {pingHistoryOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
          onClick={() => setPingHistoryOpen(false)}
        >
          <div
            className="wr-glass-card w-full max-w-2xl rounded-2xl p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                  Histórico de Ping (Últimos {MAX_HISTORY})
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Registros de latência média, jitter e perda de pacotes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPingHistoryOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 max-h-80 space-y-3 overflow-y-auto pr-1">
              {pingHistory.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
                  Nenhum diagnóstico de ping registrado ainda.
                </div>
              ) : (
                pingHistory.map((entry, idx) => (
                  <div
                    key={`${entry.dateTime}-${idx}`}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 text-xs"
                  >
                    <p className="mb-2 text-[11px] font-semibold text-[var(--accent-purple-text)]">
                      {entry.dateTime}
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                      {entry.targets.map((t) => (
                        <div
                          key={t.host}
                          className="rounded-lg bg-[var(--bg-subtle)] p-2"
                        >
                          <p className="truncate text-[10px] font-medium text-[var(--text-muted)]">
                            {t.label}
                          </p>
                          <p className="mt-0.5 text-xs font-bold text-[var(--text-primary)]">
                            {t.online && t.avgMs !== null
                              ? `${t.avgMs.toFixed(0)} ms`
                              : "Offline"}
                          </p>
                          <p className="text-[9px] text-[var(--text-muted)]">
                            J:{t.jitterMs ?? "—"} • P:{t.lossPercent}%
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4">
              <button
                type="button"
                disabled={pingHistory.length === 0}
                onClick={clearPingHistory}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-[var(--status-danger)] hover:bg-rose-500/20 disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Limpar Histórico
              </button>

              <button
                type="button"
                disabled={pingHistory.length === 0 || exportingPdf}
                onClick={handleExportPingPdf}
                className="inline-flex items-center gap-2 rounded-xl bg-[#22c55e] px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-40 cursor-pointer"
              >
                {exportingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileDown className="h-3.5 w-3.5" />
                )}
                Exportar em PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DNS Selection Pop-up */}
      {dnsModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
          onClick={() => !busyDns && setDnsModalOpen(false)}
        >
          <div
            className="wr-glass-card w-full max-w-md rounded-2xl p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                  Configurar Servidor DNS
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Escolha um provedor DNS ou limpe o cache local.
                </p>
              </div>
              {!busyDns && (
                <button
                  type="button"
                  onClick={() => setDnsModalOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="mt-5 space-y-2">
              {DNS_PRESETS.map((dns) => (
                <button
                  key={dns.id}
                  type="button"
                  disabled={busyDns !== null}
                  onClick={() => handleDnsPreset(dns.id)}
                  className="wr-nav-btn flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 text-left hover:border-purple-500/50 hover:bg-[var(--bg-card-hover)] disabled:opacity-50 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {dns.title}
                    </p>
                    <p className="text-[11px] font-medium text-[var(--accent-green-text)]">
                      {dns.servers}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {dns.description}
                    </p>
                  </div>
                  {busyDns === dns.id && (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-green-text)]" />
                  )}
                </button>
              ))}

              <button
                type="button"
                disabled={busyDns !== null}
                onClick={handleFlushDns}
                className="wr-nav-btn flex w-full items-center justify-between rounded-xl border border-purple-500/30 bg-purple-500/10 px-4 py-3 text-left hover:bg-purple-500/20 disabled:opacity-50 cursor-pointer"
              >
                <div>
                  <p className="text-sm font-semibold text-[var(--accent-purple-text)]">
                    Limpar Cache DNS
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Executa ipconfig /flushdns imediatamente
                  </p>
                </div>
                {busyDns === "flush" && (
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-purple-text)]" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
