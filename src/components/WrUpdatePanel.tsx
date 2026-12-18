import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  Cpu,
  ExternalLink,
  HardDrive,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Volume2,
  Wifi,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { WrToggleSwitch } from "./WrToggleSwitch";

export interface CriticalDriverInfo {
  category: string;
  deviceName: string;
  provider: string;
  version: string;
  driverDate: string;
  ageDays: number;
  status: "ok" | "attention" | "outdated" | string;
  vendorUrl: string | null;
}

export interface PendingDriverUpdate {
  updateId: string;
  title: string;
  driverClass: string;
  manufacturer: string;
  version: string;
  sizeMb: number;
  source: string;
  installKind: "wua" | "vendor_exe" | string;
  downloadUrl: string | null;
  isOptional: boolean;
}

export interface DriverUpdatesScanResult {
  updates: PendingDriverUpdate[];
  detectedBrands: string[];
}

export interface DriverInstallResult {
  installedCount: number;
  failedCount: number;
  rebootRequired: boolean;
  message: string;
}

let cachedDrivers: CriticalDriverInfo[] | null = null;
let cachedPendingScan: DriverUpdatesScanResult | null = null;

function categoryIcon(cat: string) {
  switch (cat) {
    case "GPU":
      return Monitor;
    case "Rede":
      return Wifi;
    case "Áudio":
      return Volume2;
    case "Armazenamento":
      return HardDrive;
    default:
      return Cpu;
  }
}

function statusMeta(status: string) {
  if (status === "outdated") {
    return {
      label: "Antigo",
      cls: "border-rose-500/35 bg-rose-500/15 text-rose-300",
    };
  }
  if (status === "attention") {
    return {
      label: "Verificar",
      cls: "border-amber-400/35 bg-amber-500/15 text-amber-300",
    };
  }
  return {
    label: "Atualizado",
    cls: "border-[#22c55e]/35 bg-[#22c55e]/15 text-[#4ade80]",
  };
}

export function WrDriversPanel() {
  const [drivers, setDrivers] = useState<CriticalDriverInfo[]>(
    () => cachedDrivers ?? []
  );
  const [loadingDrivers, setLoadingDrivers] = useState(!cachedDrivers);
  const [driverFilter, setDriverFilter] = useState<string>("Todos");

  const [pendingScan, setPendingScan] = useState<DriverUpdatesScanResult>(
    () => cachedPendingScan ?? { updates: [], detectedBrands: [] }
  );
  const [scanningUpdates, setScanningUpdates] = useState(!cachedPendingScan);
  const [autoRestorePoint, setAutoRestorePoint] = useState(true);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [installingAll, setInstallingAll] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    kind: "ok" | "warn" | "err";
    text: string;
    reboot?: boolean;
  } | null>(null);

  const scanInstalledDrivers = useCallback(async (force = false) => {
    if (!force && cachedDrivers) {
      setDrivers(cachedDrivers);
      setLoadingDrivers(false);
      return;
    }
    setLoadingDrivers(true);
    try {
      const list = await invoke<CriticalDriverInfo[]>("list_critical_drivers");
      cachedDrivers = list;
      setDrivers(list);
    } catch {
      // ignore
    } finally {
      setLoadingDrivers(false);
    }
  }, []);

  const scanOnlineUpdates = useCallback(async (force = false) => {
    if (!force && cachedPendingScan) {
      setPendingScan(cachedPendingScan);
      setScanningUpdates(false);
      return;
    }
    setScanningUpdates(true);
    try {
      const res = await invoke<DriverUpdatesScanResult>("scan_driver_updates");
      cachedPendingScan = res;
      setPendingScan(res);
    } catch (err) {
      setStatusBanner({
        kind: "err",
        text:
          err instanceof Error
            ? err.message
            : "Não foi possível consultar atualizações de drivers no momento.",
      });
    } finally {
      setScanningUpdates(false);
    }
  }, []);

  useEffect(() => {
    void scanInstalledDrivers(false);
    void scanOnlineUpdates(false);
  }, [scanInstalledDrivers, scanOnlineUpdates]);

  const openVendorSite = async (url: string) => {
    try {
      await openUrl(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleInstallSingle = async (item: PendingDriverUpdate) => {
    setInstallingId(item.updateId);
    setStatusBanner(null);
    try {
      if (item.installKind === "vendor_exe" && item.downloadUrl) {
        const msg = await invoke<string>("download_and_run_official_driver", {
          url: item.downloadUrl,
          createRestorePoint: autoRestorePoint,
        });
        setStatusBanner({ kind: "ok", text: msg });
      } else {
        const res = await invoke<DriverInstallResult>(
          "install_windows_driver_updates",
          {
            updateIds: [item.updateId],
            createRestorePoint: autoRestorePoint,
          }
        );
        setStatusBanner({
          kind: res.installedCount > 0 ? "ok" : "warn",
          text: res.message,
          reboot: res.rebootRequired,
        });
        if (res.installedCount > 0) {
          const nextUpdates = pendingScan.updates.filter(
            (u) => u.updateId !== item.updateId
          );
          const next = { ...pendingScan, updates: nextUpdates };
          cachedPendingScan = next;
          setPendingScan(next);
          void scanInstalledDrivers(true);
        }
      }
    } catch (err) {
      setStatusBanner({
        kind: "err",
        text:
          err instanceof Error
            ? err.message
            : "Erro ao instalar o driver selecionado.",
      });
    } finally {
      setInstallingId(null);
    }
  };

  const wuaUpdates = pendingScan.updates.filter((u) => u.installKind === "wua");

  const handleInstallAllWua = async () => {
    if (wuaUpdates.length === 0) return;
    setInstallingAll(true);
    setStatusBanner(null);
    try {
      const res = await invoke<DriverInstallResult>(
        "install_windows_driver_updates",
        {
          updateIds: wuaUpdates.map((u) => u.updateId),
          createRestorePoint: autoRestorePoint,
        }
      );
      setStatusBanner({
        kind: res.installedCount > 0 ? "ok" : "warn",
        text: res.message,
        reboot: res.rebootRequired,
      });
      void scanOnlineUpdates(true);
      void scanInstalledDrivers(true);
    } catch (err) {
      setStatusBanner({
        kind: "err",
        text:
          err instanceof Error
            ? err.message
            : "Erro ao instalar drivers via Windows Update.",
      });
    } finally {
      setInstallingAll(false);
    }
  };

  const categories = ["Todos", "GPU", "Rede", "Áudio", "Armazenamento", "Chipset"];
  const visibleDrivers =
    driverFilter === "Todos"
      ? drivers
      : drivers.filter((d) => d.category === driverFilter);

  return (
    <div className="space-y-5">
      {/* Top Status Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="wr-glass-card flex flex-col justify-between gap-2 rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Atualizações Oficiais
            </span>
            <ArrowDownToLine className="h-4 w-4 text-amber-400" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold text-[var(--text-primary)] tabular-nums">
              {scanningUpdates ? "…" : pendingScan.updates.length}
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              {scanningUpdates
                ? "Consultando catálogos WHQL..."
                : pendingScan.updates.length > 0
                  ? "prontos para download"
                  : "Tudo atualizado"}
            </span>
          </div>
        </div>

        <div className="wr-glass-card flex flex-col justify-between gap-2 rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Drivers Assinados
            </span>
            <Cpu className="h-4 w-4 text-sky-400" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold text-[var(--text-primary)] tabular-nums">
              {loadingDrivers ? "…" : drivers.length}
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              verificados no sistema
            </span>
          </div>
        </div>

        <div className="wr-glass-card flex flex-col justify-between gap-2 rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Windows Update
            </span>
            <ShieldCheck className="h-4 w-4 text-[#4ade80]" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--text-muted)]">
              Drivers WHQL e firmware
            </span>
            <button
              type="button"
              onClick={() => void invoke("open_windows_update")}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-[#4ade80]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Abrir
            </button>
          </div>
        </div>
      </section>

      {statusBanner && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            statusBanner.kind === "ok"
              ? "border-[#22c55e]/35 bg-[#22c55e]/12 text-[var(--accent-green-text)]"
              : statusBanner.kind === "warn"
                ? "border-amber-400/35 bg-amber-500/12 text-amber-300"
                : "border-rose-500/35 bg-rose-500/12 text-rose-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {statusBanner.kind === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>
              {statusBanner.text}
              {statusBanner.reboot
                ? " Reinicie o computador para concluir a ativação do driver."
                : ""}
            </span>
          </div>
          {statusBanner.reboot && (
            <button
              type="button"
              onClick={() =>
                void invoke("run_windows_power_action", { action: "restart" })
              }
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-300"
            >
              <RotateCcw className="h-3 w-3" />
              Reiniciar Agora
            </button>
          )}
        </div>
      )}

      {/* SECTION 1: Pending Automatic Driver Updates */}
      <section className="wr-glass-card rounded-2xl p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Atualizações de Drivers Disponíveis
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Download e instalação direta de drivers oficiais assinados (WHQL).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <WrToggleSwitch
              checked={autoRestorePoint}
              onChange={setAutoRestorePoint}
              size="sm"
              label="Ponto de Restauração"
              title="Criar ponto de restauração do Windows automaticamente antes de instalar drivers"
            />
            <button
              type="button"
              disabled={scanningUpdates || installingAll}
              onClick={() => void scanOnlineUpdates(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${scanningUpdates ? "animate-spin" : ""}`}
              />
              Buscar Atualizações
            </button>
            {wuaUpdates.length > 0 && (
              <button
                type="button"
                disabled={installingAll || Boolean(installingId)}
                onClick={() => void handleInstallAllWua()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#22c55e] px-3.5 py-1.5 text-xs font-bold text-slate-950 transition-colors hover:bg-[#4ade80] disabled:opacity-50"
              >
                {installingAll ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Baixando e Instalando...
                  </>
                ) : (
                  <>
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                    Instalar Todos WHQL ({wuaUpdates.length})
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {scanningUpdates ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin text-[#4ade80]" />
            Consultando Windows Update (WHQL) e servidores oficiais do fabricante…
          </div>
        ) : pendingScan.updates.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-[#22c55e]/25 bg-[#22c55e]/8 px-4 py-4">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#4ade80]" />
            <div>
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                Nenhum driver pendente nos catálogos oficiais!
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Todos os seus drivers críticos estão alinhados com as versões estáveis WHQL disponíveis.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {pendingScan.updates.map((item) => {
              const busy = installingId === item.updateId || installingAll;
              return (
                <div
                  key={item.updateId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {item.title}
                      </p>
                      <span className="rounded-md border border-[#22c55e]/30 bg-[#22c55e]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#4ade80]">
                        {item.source}
                      </span>
                      {item.isOptional && (
                        <span className="rounded-md bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                          Opcional
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {item.driverClass} • {item.manufacturer} • {item.version}
                      {item.sizeMb > 0 ? ` • ${item.sizeMb.toFixed(1)} MB` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInstallSingle(item)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#22c55e] px-3 py-1.5 text-xs font-bold text-slate-950 transition-colors hover:bg-[#4ade80] disabled:opacity-50"
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ArrowDownToLine className="h-3.5 w-3.5" />
                    )}
                    {busy
                      ? "Baixando..."
                      : item.installKind === "vendor_exe"
                        ? "Baixar e Instalar"
                        : "Instalar Agora"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 2: Installed Critical Hardware Drivers Inventory */}
      <section className="wr-glass-card rounded-2xl p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Drivers Críticos Instalados
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Inventário dos drivers assinados de vídeo (GPU), rede, áudio, armazenamento e chipset.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingDrivers}
            onClick={() => void scanInstalledDrivers(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingDrivers ? "animate-spin" : ""}`}
            />
            Reescanear
          </button>
        </div>

        {/* Category Filter Pills */}
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setDriverFilter(cat)}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                driverFilter === cat
                  ? "bg-purple-600 text-white"
                  : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {loadingDrivers ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
            Analisando drivers críticos assinados no Windows…
          </div>
        ) : visibleDrivers.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--text-muted)]">
            Nenhum driver encontrado nesta categoria.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {visibleDrivers.map((drv, idx) => {
              const Icon = categoryIcon(drv.category);
              const meta = statusMeta(drv.status);
              return (
                <div
                  key={`${drv.category}-${drv.deviceName}-${idx}`}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-sky-400">
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p
                          className="truncate text-xs font-semibold text-[var(--text-primary)]"
                          title={drv.deviceName}
                        >
                          {drv.deviceName}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                          {drv.category} • {drv.provider}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${meta.cls}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2 text-[11px]">
                    <span className="font-mono text-[var(--text-muted)]">
                      v{drv.version} • {drv.driverDate}
                    </span>
                    {drv.vendorUrl ? (
                      <button
                        type="button"
                        onClick={() => void openVendorSite(drv.vendorUrl!)}
                        className="inline-flex cursor-pointer items-center gap-1 font-semibold text-sky-400 hover:underline"
                      >
                        Site Oficial
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void invoke("open_windows_update")}
                        className="inline-flex cursor-pointer items-center gap-1 font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        Windows Update
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
