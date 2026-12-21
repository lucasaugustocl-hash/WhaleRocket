import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CofreHealthPanel } from "./CofreHealthPanel";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Fingerprint,
  Hash,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Star,
  StickyNote,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_PASSWORD_OPTIONS,
  generatePassword,
  type PasswordOptions,
} from "../../lib/password";
import {
  AUTOLOCK_OPTIONS,
  emptyItem,
  errorText,
  type CofreImportResult,
  type CofreItem,
  type CofreItemSummary,
  type CofreKind,
  type CofreStatus,
} from "../../types/cofre";
import { WrToggleSwitch } from "../WrToggleSwitch";
import { CofreBrowserTab } from "./CofreBrowserTab";
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  GeneratorControls,
  INPUT,
  LABEL,
  StrengthMeter,
} from "./cofreUi";

export type CofreTab = "items" | "generator" | "browser" | "settings";

interface CofreVaultProps {
  status: CofreStatus;
  tab: CofreTab;
  onLock: () => void;
  onStatus: () => void;
}

const KINDS: { id: CofreKind; label: string; icon: typeof KeyRound }[] = [
  { id: "login", label: "Senha", icon: KeyRound },
  { id: "note", label: "Nota segura", icon: StickyNote },
  { id: "card", label: "Cartão", icon: CreditCard },
  { id: "code", label: "Código ou PIN", icon: Hash },
];

function kindIcon(kind: CofreKind) {
  return KINDS.find((k) => k.id === kind)?.icon ?? KeyRound;
}

function formatDate(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* ============================================================================
 * Cofre aberto
 * ========================================================================== */

export function CofreVault({ status, tab, onLock, onStatus }: CofreVaultProps) {
  const [items, setItems] = useState<CofreItemSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<CofreItem | null>(null);
  const [draft, setDraft] = useState<CofreItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState<string>("");
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const noticeTimer = useRef<number | null>(null);

  const showNotice = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    setNotice({ text, tone });
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), tone === "ok" ? 4000 : 6000);
  }, []);

  /** Chama o backend; se ele disser que o cofre está bloqueado, volta para a tela de senha. */
  const call = useCallback(
    async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
      try {
        return await invoke<T>(command, args);
      } catch (err) {
        if (errorText(err, "").toLowerCase().includes("bloqueado")) onLock();
        throw err;
      }
    },
    [onLock]
  );

  const loadList = useCallback(async () => {
    try {
      const list = await call<CofreItemSummary[]>("cofre_list");
      setItems(list);
    } catch (err) {
      showNotice(errorText(err, "Não foi possível carregar os itens."), "error");
    } finally {
      setLoading(false);
    }
  }, [call, showNotice]);

  useEffect(() => {
    void loadList();
    const unChanged = listen("wr-cofre-changed", () => {
      void loadList();
    });
    return () => {
      unChanged.then((f) => f()).catch(() => {});
    };
  }, [loadList]);

  // Avisa o backend que há atividade (zera o contador do bloqueio automático).
  useEffect(() => {
    let last = 0;
    const ping = () => {
      const now = Date.now();
      if (now - last < 15000) return;
      last = now;
      invoke("cofre_touch").catch(() => {});
    };
    window.addEventListener("pointerdown", ping);
    window.addEventListener("keydown", ping);
    window.addEventListener("wheel", ping, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", ping);
      window.removeEventListener("keydown", ping);
      window.removeEventListener("wheel", ping);
    };
  }, []);

  useEffect(
    () => () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    },
    []
  );

  const openItem = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setDraft(null);
      setConfirmDelete(false);
      try {
        setSelected(await call<CofreItem>("cofre_get_item", { id }));
      } catch (err) {
        setSelected(null);
        showNotice(errorText(err, "Não foi possível abrir o item."), "error");
      }
    },
    [call, showNotice]
  );

  const folders = useMemo(
    () => Array.from(new Set(items.map((i) => i.folder.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [items]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((i) => (folder ? i.folder === folder : true))
      .filter(
        (i) =>
          !q ||
          i.title.toLowerCase().includes(q) ||
          i.username.toLowerCase().includes(q) ||
          i.url.toLowerCase().includes(q) ||
          i.folder.toLowerCase().includes(q)
      )
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title));
  }, [items, query, folder]);

  const copyField = async (id: string, field: string, label: string) => {
    try {
      const secs = await call<number>("cofre_copy_field", { id, field });
      showNotice(`${label} copiado. A área de transferência é limpa em ${secs} segundos.`);
    } catch (err) {
      showNotice(errorText(err, "Não foi possível copiar."), "error");
    }
  };

  const startNew = (kind: CofreKind) => {
    setNewMenuOpen(false);
    setSelectedId(null);
    setSelected(null);
    setConfirmDelete(false);
    setDraft(emptyItem(kind));
  };

  const saveDraft = async () => {
    if (!draft) return;
    if (!draft.title.trim()) {
      showNotice("Dê um nome ao item para salvar.", "error");
      return;
    }
    setSaving(true);
    try {
      const summary = await call<CofreItemSummary>("cofre_save_item", { item: draft });
      await loadList();
      onStatus();
      setDraft(null);
      await openItem(summary.id);
      showNotice("Item salvo no cofre.");
    } catch (err) {
      showNotice(errorText(err, "Não foi possível salvar."), "error");
    } finally {
      setSaving(false);
    }
  };

  const deleteSelected = async () => {
    if (!selected) return;
    try {
      await call("cofre_delete_item", { id: selected.id });
      setSelected(null);
      setSelectedId(null);
      setConfirmDelete(false);
      await loadList();
      onStatus();
      showNotice("Item excluído.");
    } catch (err) {
      showNotice(errorText(err, "Não foi possível excluir."), "error");
    }
  };

  const toggleFavorite = async () => {
    if (!selected) return;
    try {
      const next = { ...selected, favorite: !selected.favorite };
      await call("cofre_save_item", { item: next });
      setSelected(next);
      await loadList();
    } catch (err) {
      showNotice(errorText(err, "Não foi possível atualizar."), "error");
    }
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            notice.tone === "ok"
              ? "border-[#22c55e]/30 bg-[#22c55e]/12 text-[var(--accent-green-text)]"
              : "border-rose-400/35 bg-rose-500/12 text-rose-300"
          }`}
        >
          {notice.tone === "ok" ? <Check className="h-4 w-4 shrink-0" /> : <ShieldAlert className="h-4 w-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {tab === "items" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* Lista */}
          <section className="wr-glass-card flex min-h-[420px] flex-col rounded-2xl p-3">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar no cofre"
                  className={`${INPUT} pl-8`}
                />
              </div>
              <div className="relative">
                <button type="button" onClick={() => setNewMenuOpen((v) => !v)} className={BTN_PRIMARY} title="Novo item">
                  <Plus className="h-3.5 w-3.5" />
                  Novo
                </button>
                {newMenuOpen && (
                  <div className="absolute right-0 z-20 mt-1.5 w-44 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app-unfocused)] p-1 shadow-xl">
                    {KINDS.map((k) => {
                      const Icon = k.icon;
                      return (
                        <button
                          key={k.id}
                          type="button"
                          onClick={() => startNew(k.id)}
                          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                        >
                          <Icon className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                          {k.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {folders.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {["", ...folders].map((f) => (
                  <button
                    key={f || "todas"}
                    type="button"
                    onClick={() => setFolder(f)}
                    className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      folder === f
                        ? "bg-[#22c55e] text-slate-950"
                        : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {f || "Todas"}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-3 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {loading && (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--text-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Carregando…
                </div>
              )}
              {!loading && visible.length === 0 && (
                <div className="px-3 py-10 text-center text-xs leading-relaxed text-[var(--text-muted)]">
                  {items.length === 0
                    ? "Seu cofre está vazio. Use “Novo” para guardar a primeira senha ou nota."
                    : "Nenhum item encontrado."}
                </div>
              )}
              {visible.map((it) => {
                const Icon = kindIcon(it.kind);
                const active = it.id === selectedId;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => void openItem(it.id)}
                    className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? "border-[#22c55e]/40 bg-[var(--bg-card-hover)]"
                        : "border-transparent hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)]">
                      <Icon className="h-4 w-4 text-[var(--accent-green-text)]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-[var(--text-primary)]">{it.title}</span>
                      <span className="block truncate text-[11px] text-[var(--text-muted)]">
                        {it.username || it.folder || it.url || "—"}
                      </span>
                    </span>
                    {it.favorite && <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 border-t border-[var(--border-subtle)] pt-2 text-[11px] text-[var(--text-muted)]">
              {items.length} {items.length === 1 ? "item" : "itens"} no cofre
            </div>
          </section>

          {/* Detalhe / editor */}
          <section className="wr-glass-card min-h-[420px] rounded-2xl p-5">
            {draft ? (
              <ItemEditor
                draft={draft}
                setDraft={setDraft}
                folders={folders}
                saving={saving}
                onSave={() => void saveDraft()}
                onCancel={() => {
                  setDraft(null);
                  if (selectedId) void openItem(selectedId);
                }}
              />
            ) : selected ? (
              <ItemDetail
                item={selected}
                confirmDelete={confirmDelete}
                onCopy={(field, label) => void copyField(selected.id, field, label)}
                onEdit={() => setDraft({ ...selected, fields: selected.fields.map((f) => ({ ...f })) })}
                onFavorite={() => void toggleFavorite()}
                onAskDelete={() => setConfirmDelete(true)}
                onCancelDelete={() => setConfirmDelete(false)}
                onConfirmDelete={() => void deleteSelected()}
              />
            ) : (
              <div className="flex h-full min-h-[360px] flex-col items-center justify-center gap-2 text-center">
                <KeyRound className="h-8 w-8 text-[var(--text-muted)]" />
                <p className="max-w-xs text-xs leading-relaxed text-[var(--text-muted)]">
                  Escolha um item da lista para ver os detalhes, ou crie um novo.
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "generator" && <GeneratorTab call={call} showNotice={showNotice} />}

      {tab === "browser" && <CofreBrowserTab showNotice={showNotice} />}

      {tab === "settings" && (
        <SettingsTab
          status={status}
          call={call}
          showNotice={showNotice}
          onStatus={onStatus}
          onLock={onLock}
          onImported={() => {
            void loadList();
            onStatus();
          }}
        />
      )}
    </div>
  );
}

/* ============================================================================
 * Detalhe de um item
 * ========================================================================== */

function ValueRow({
  label,
  value,
  secret,
  onCopy,
  link,
}: {
  label: string;
  value: string;
  secret?: boolean;
  onCopy: () => void;
  link?: boolean;
}) {
  const [reveal, setReveal] = useState(false);
  // Esconde de novo sozinho depois de 15 segundos.
  useEffect(() => {
    if (!reveal) return;
    const t = window.setTimeout(() => setReveal(false), 15000);
    return () => window.clearTimeout(t);
  }, [reveal]);
  if (!value) return null;
  return (
    <div className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2.5">
      <div className="text-[11px] font-semibold text-[var(--text-muted)]">{label}</div>
      <div className="mt-0.5 flex items-center gap-2">
        <div
          className={`min-w-0 flex-1 break-all text-sm text-[var(--text-primary)] ${secret && !reveal ? "tracking-widest" : ""}`}
        >
          {secret && !reveal ? "••••••••••••" : value}
        </div>
        {secret && (
          <button
            type="button"
            onClick={() => setReveal((v) => !v)}
            className="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
            title={reveal ? "Esconder" : "Mostrar"}
          >
            {reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
        {link && (
          <button
            type="button"
            onClick={() => void openUrl(value.startsWith("http") ? value : `https://${value}`).catch(() => {})}
            className="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
            title="Abrir no navegador"
          >
            <ExternalLink className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onCopy}
          className="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
          title="Copiar"
        >
          <Copy className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function ItemDetail({
  item,
  confirmDelete,
  onCopy,
  onEdit,
  onFavorite,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  item: CofreItem;
  confirmDelete: boolean;
  onCopy: (field: string, label: string) => void;
  onEdit: () => void;
  onFavorite: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const Icon = kindIcon(item.kind);
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-subtle)]">
            <Icon className="h-5 w-5 text-[var(--accent-green-text)]" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-[var(--text-primary)]">{item.title}</h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              {KINDS.find((k) => k.id === item.kind)?.label}
              {item.folder ? ` • ${item.folder}` : ""}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button type="button" onClick={onFavorite} className={BTN_SECONDARY} title="Favorito">
            <Star className={`h-3.5 w-3.5 ${item.favorite ? "fill-amber-400 text-amber-400" : ""}`} />
          </button>
          <button type="button" onClick={onEdit} className={BTN_SECONDARY}>
            <Pencil className="h-3.5 w-3.5" />
            Editar
          </button>
        </div>
      </div>

      {item.kind === "login" && (
        <>
          <ValueRow label="Usuário" value={item.username} onCopy={() => onCopy("username", "Usuário")} />
          <ValueRow label="Senha" value={item.password} secret onCopy={() => onCopy("password", "Senha")} />
          <ValueRow label="Endereço" value={item.url} link onCopy={() => onCopy("url", "Endereço")} />
        </>
      )}

      {item.fields.map((f, idx) => (
        <ValueRow
          key={`${f.label}-${idx}`}
          label={f.label || "Campo"}
          value={f.value}
          secret={f.secret}
          onCopy={() => onCopy(`field:${idx}`, f.label || "Campo")}
        />
      ))}

      {item.note && (
        <div className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">Nota</span>
            <button
              type="button"
              onClick={() => onCopy("note", "Nota")}
              className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              title="Copiar nota"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">{item.note}</p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-muted)]">
        <span>
          Criado em {formatDate(item.createdAt)} • Alterado em {formatDate(item.updatedAt)}
        </span>
        {confirmDelete ? (
          <span className="flex items-center gap-2">
            <span className="font-semibold text-rose-300">Excluir de vez?</span>
            <button type="button" onClick={onConfirmDelete} className={BTN_DANGER}>
              <Trash2 className="h-3.5 w-3.5" />
              Sim, excluir
            </button>
            <button type="button" onClick={onCancelDelete} className={BTN_SECONDARY}>
              Cancelar
            </button>
          </span>
        ) : (
          <button type="button" onClick={onAskDelete} className={BTN_DANGER}>
            <Trash2 className="h-3.5 w-3.5" />
            Excluir
          </button>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * Editor
 * ========================================================================== */

function ItemEditor({
  draft,
  setDraft,
  folders,
  saving,
  onSave,
  onCancel,
}: {
  draft: CofreItem;
  setDraft: (next: CofreItem) => void;
  folders: string[];
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [showPass, setShowPass] = useState(false);
  const [showGen, setShowGen] = useState(false);
  const [genOpts, setGenOpts] = useState<PasswordOptions>(DEFAULT_PASSWORD_OPTIONS);
  const set = (patch: Partial<CofreItem>) => setDraft({ ...draft, ...patch });
  const isNew = !draft.id;
  const kindLabel = KINDS.find((k) => k.id === draft.kind)?.label ?? "Item";

  const setField = (idx: number, patch: Partial<CofreItem["fields"][number]>) =>
    set({ fields: draft.fields.map((f, i) => (i === idx ? { ...f, ...patch } : f)) });

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-[var(--text-primary)]">
          {isNew ? `Novo item: ${kindLabel}` : "Editar item"}
        </h3>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onCancel} className={BTN_SECONDARY} disabled={saving}>
            <X className="h-3.5 w-3.5" />
            Cancelar
          </button>
          <button type="button" onClick={onSave} className={BTN_PRIMARY} disabled={saving}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar
          </button>
        </div>
      </div>

      <div>
        <label className={LABEL}>Nome</label>
        <input
          value={draft.title}
          onChange={(e) => set({ title: e.target.value })}
          placeholder={draft.kind === "login" ? "Ex.: Banco, E-mail, Netflix" : "Ex.: Cartão do banco"}
          className={INPUT}
          autoFocus
        />
      </div>

      {draft.kind === "login" && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL}>Usuário ou e-mail</label>
              <input
                value={draft.username}
                onChange={(e) => set({ username: e.target.value })}
                className={INPUT}
                autoComplete="off"
              />
            </div>
            <div>
              <label className={LABEL}>Endereço do site (opcional)</label>
              <input
                value={draft.url}
                onChange={(e) => set({ url: e.target.value })}
                placeholder="https://"
                className={INPUT}
                autoComplete="off"
              />
            </div>
          </div>
          <div>
            <label className={LABEL}>Senha</label>
            <div className="flex items-center gap-2">
              <input
                value={draft.password}
                onChange={(e) => set({ password: e.target.value })}
                type={showPass ? "text" : "password"}
                className={INPUT}
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className={BTN_SECONDARY}
                title={showPass ? "Esconder" : "Mostrar"}
              >
                {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowGen(true);
                  set({ password: generatePassword(genOpts) });
                }}
                className={BTN_SECONDARY}
                title="Gerar senha forte"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Gerar
              </button>
            </div>
            <StrengthMeter password={draft.password} />
            {showGen && (
              <div className="mt-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                <GeneratorControls
                  opts={genOpts}
                  onChange={(next) => {
                    setGenOpts(next);
                    set({ password: generatePassword(next) });
                  }}
                />
              </div>
            )}
          </div>
        </>
      )}

      {draft.fields.length > 0 || draft.kind === "card" || draft.kind === "code" ? (
        <div className="space-y-2">
          <label className={LABEL}>{draft.kind === "card" ? "Dados do cartão" : "Campos"}</label>
          {draft.fields.map((f, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                value={f.label}
                onChange={(e) => setField(idx, { label: e.target.value })}
                placeholder="Nome do campo"
                className={`${INPUT} max-w-[190px]`}
              />
              <input
                value={f.value}
                onChange={(e) => setField(idx, { value: e.target.value })}
                type={f.secret ? "password" : "text"}
                placeholder="Valor"
                className={INPUT}
                autoComplete="off"
              />
              <WrToggleSwitch size="sm" checked={f.secret} onChange={(v) => setField(idx, { secret: v })} title="Esconder valor" />
              <button
                type="button"
                onClick={() => set({ fields: draft.fields.filter((_, i) => i !== idx) })}
                className="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] hover:text-rose-300"
                title="Remover campo"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => set({ fields: [...draft.fields, { label: "", value: "", secret: false }] })}
        className={BTN_SECONDARY}
      >
        <Plus className="h-3.5 w-3.5" />
        Adicionar campo
      </button>

      <div>
        <label className={LABEL}>{draft.kind === "note" ? "Texto da nota" : "Anotações (opcional)"}</label>
        <textarea
          value={draft.note}
          onChange={(e) => set({ note: e.target.value })}
          rows={draft.kind === "note" ? 9 : 3}
          className={`${INPUT} resize-y`}
        />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-[200px] flex-1">
          <label className={LABEL}>Pasta (opcional)</label>
          <input
            value={draft.folder}
            onChange={(e) => set({ folder: e.target.value })}
            list="cofre-folders"
            placeholder="Ex.: Trabalho, Bancos"
            className={INPUT}
          />
          <datalist id="cofre-folders">
            {folders.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </div>
        <WrToggleSwitch checked={draft.favorite} onChange={(v) => set({ favorite: v })} label="Favorito" />
      </div>
    </div>
  );
}

/* ============================================================================
 * Gerador de senhas
 * ========================================================================== */

type CallFn = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

function GeneratorTab({
  call,
  showNotice,
}: {
  call: CallFn;
  showNotice: (text: string, tone?: "ok" | "error") => void;
}) {
  const [opts, setOpts] = useState<PasswordOptions>(DEFAULT_PASSWORD_OPTIONS);
  const [password, setPassword] = useState(() => generatePassword(DEFAULT_PASSWORD_OPTIONS));

  const regenerate = (next = opts) => setPassword(generatePassword(next));

  const copy = async () => {
    try {
      const secs = await call<number>("cofre_copy_text", { text: password });
      showNotice(`Senha copiada. A área de transferência é limpa em ${secs} segundos.`);
    } catch (err) {
      showNotice(errorText(err, "Não foi possível copiar."), "error");
    }
  };

  return (
    <section className="wr-glass-card mx-auto max-w-2xl space-y-4 rounded-2xl p-5">
      <div>
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Gerador de senhas</h3>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Cria senhas aleatórias e fortes. Nada do que você gera aqui é guardado: salve a senha em um item do cofre.
        </p>
      </div>
      <div className="rounded-xl bg-[var(--bg-subtle)] px-4 py-3">
        <div className="break-all font-mono text-lg font-semibold tracking-wide text-[var(--text-primary)]">{password}</div>
        <StrengthMeter password={password} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => regenerate()} className={BTN_SECONDARY}>
          <RefreshCw className="h-3.5 w-3.5" />
          Gerar outra
        </button>
        <button type="button" onClick={() => void copy()} className={BTN_PRIMARY}>
          <Copy className="h-3.5 w-3.5" />
          Copiar
        </button>
      </div>
      <GeneratorControls
        opts={opts}
        onChange={(next) => {
          setOpts(next);
          regenerate(next);
        }}
      />
    </section>
  );
}

/* ============================================================================
 * Ajustes
 * ========================================================================== */

function SettingsTab({
  status,
  call,
  showNotice,
  onStatus,
  onLock,
  onImported,
}: {
  status: CofreStatus;
  call: CallFn;
  showNotice: (text: string, tone?: "ok" | "error") => void;
  onStatus: () => void;
  onLock: () => void;
  onImported: () => void;
}) {
  const [oldMaster, setOldMaster] = useState("");
  const [newMaster, setNewMaster] = useState("");
  const [confirmMaster, setConfirmMaster] = useState("");
  const [changing, setChanging] = useState(false);
  const [deleteCsv, setDeleteCsv] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [backupPath, setBackupPath] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);
  const [bioAvailable, setBioAvailable] = useState<boolean | null>(null);
  const [bioBusy, setBioBusy] = useState(false);

  useEffect(() => {
    invoke<boolean>("cofre_bio_available")
      .then(setBioAvailable)
      .catch(() => setBioAvailable(false));
  }, []);

  const toggleBio = async (enabled: boolean) => {
    setBioBusy(true);
    try {
      if (enabled) {
        await call("cofre_enable_bio");
        showNotice("Abertura com biometria (Windows Hello) ativada!");
      } else {
        await call("cofre_disable_bio");
        showNotice("Abertura com biometria desativada.");
      }
      onStatus();
    } catch (err) {
      showNotice(errorText(err, "Não foi possível alterar a biometria."), "error");
    } finally {
      setBioBusy(false);
    }
  };

  const setAutolock = async (minutes: number) => {
    try {
      await call("cofre_set_autolock", { minutes });
      onStatus();
      showNotice(`O cofre fecha sozinho após ${minutes} ${minutes === 1 ? "minuto" : "minutos"} sem uso.`);
    } catch (err) {
      showNotice(errorText(err, "Não foi possível salvar."), "error");
    }
  };

  const changeMaster = async () => {
    if (newMaster !== confirmMaster) {
      showNotice("A confirmação da nova senha não confere.", "error");
      return;
    }
    setChanging(true);
    try {
      await call("cofre_change_master", { oldMaster, newMaster });
      setOldMaster("");
      setNewMaster("");
      setConfirmMaster("");
      showNotice("Senha mestra alterada.");
    } catch (err) {
      showNotice(errorText(err, "Não foi possível alterar a senha mestra."), "error");
    } finally {
      setChanging(false);
    }
  };

  const importCsv = async () => {
    setBusy("csv");
    try {
      const path = await call<string | null>("cofre_pick_file", { kind: "csv" });
      if (!path) return;
      const res = await call<CofreImportResult>("cofre_import_csv", { path, deleteAfter: deleteCsv });
      showNotice(
        `${res.imported} ${res.imported === 1 ? "senha importada" : "senhas importadas"}` +
          (res.skipped ? ` (${res.skipped} repetidas ignoradas)` : "") +
          (deleteCsv ? ". O arquivo CSV foi enviado para a Lixeira — esvazie a Lixeira para apagá-lo de vez." : ".")
      );
      onImported();
    } catch (err) {
      showNotice(errorText(err, "Não foi possível importar."), "error");
    } finally {
      setBusy(null);
    }
  };

  const exportBackup = async () => {
    setBusy("export");
    try {
      const path = await call<string>("cofre_export_backup");
      setBackupPath(path);
      showNotice("Backup criado. Ele só abre com a sua senha mestra.");
    } catch (err) {
      showNotice(errorText(err, "Não foi possível criar o backup."), "error");
    } finally {
      setBusy(null);
    }
  };

  const pickRestore = async () => {
    setBusy("restore");
    try {
      const path = await call<string | null>("cofre_pick_file", { kind: "vault" });
      if (path) setConfirmRestore(path);
    } catch (err) {
      showNotice(errorText(err, "Não foi possível escolher o arquivo."), "error");
    } finally {
      setBusy(null);
    }
  };

  const doRestore = async () => {
    if (!confirmRestore) return;
    try {
      await call("cofre_import_backup", { path: confirmRestore });
      setConfirmRestore(null);
      onLock();
    } catch (err) {
      showNotice(errorText(err, "Não foi possível restaurar."), "error");
      setConfirmRestore(null);
    }
  };

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4">
      <section className="wr-glass-card space-y-3 rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Fingerprint className="h-4 w-4 text-[var(--accent-green-text)]" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Abertura com biometria (Windows Hello)
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Abra o cofre usando sua digital, reconhecimento facial ou PIN do Windows. A chave de abertura fica protegida pelo próprio Windows
              (DPAPI) e vinculada apenas à sua conta. A senha mestra continua sendo a chave principal para backups e recuperação.
            </p>
            {bioAvailable === false && !status.bioEnabled && (
              <p className="text-[11px] font-medium text-amber-300">
                Windows Hello não encontrado ou não configurado neste computador.
              </p>
            )}
          </div>
          <WrToggleSwitch
            checked={status.bioEnabled}
            disabled={bioBusy || (!status.bioEnabled && bioAvailable === false)}
            onChange={(next) => void toggleBio(next)}
          />
        </div>
      </section>

      <section className="wr-glass-card space-y-3 rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Bloqueio automático</h3>
        <p className="text-xs text-[var(--text-muted)]">
          O cofre fecha sozinho quando você fica um tempo sem usar. Ele também fecha ao minimizar o Whale Rocket ou enviá-lo para a bandeja.
        </p>
        <div className="flex flex-wrap gap-1.5">
          {AUTOLOCK_OPTIONS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => void setAutolock(m)}
              className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                status.autolockMinutes === m
                  ? "bg-[#22c55e] text-slate-950"
                  : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {m} {m === 1 ? "minuto" : "minutos"}
            </button>
          ))}
        </div>
      </section>

      <section className="wr-glass-card space-y-3 rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Trocar a senha mestra</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className={LABEL}>Senha atual</label>
            <input type="password" value={oldMaster} onChange={(e) => setOldMaster(e.target.value)} className={INPUT} autoComplete="off" />
          </div>
          <div>
            <label className={LABEL}>Nova senha (mín. 8 caracteres)</label>
            <input type="password" value={newMaster} onChange={(e) => setNewMaster(e.target.value)} className={INPUT} autoComplete="new-password" />
          </div>
          <div>
            <label className={LABEL}>Repita a nova senha</label>
            <input type="password" value={confirmMaster} onChange={(e) => setConfirmMaster(e.target.value)} className={INPUT} autoComplete="new-password" />
          </div>
        </div>
        <StrengthMeter password={newMaster} />
        <button
          type="button"
          onClick={() => void changeMaster()}
          disabled={changing || !oldMaster || !newMaster}
          className={BTN_PRIMARY}
        >
          {changing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
          Trocar senha mestra
        </button>
      </section>

      <section className="wr-glass-card space-y-3 rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Importar senhas de um arquivo CSV</h3>
        <p className="text-xs leading-relaxed text-[var(--text-muted)]">
          Aceita o arquivo exportado pelo Chrome e pelo Edge (Configurações → Senhas → Exportar). Atenção: esse arquivo guarda as senhas em
          texto aberto, sem proteção.
        </p>
        <WrToggleSwitch checked={deleteCsv} onChange={setDeleteCsv} label="Enviar o CSV para a Lixeira ao terminar" />
        <button type="button" onClick={() => void importCsv()} disabled={busy !== null} className={BTN_SECONDARY}>
          {busy === "csv" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
          Escolher arquivo CSV
        </button>
      </section>

      <CofreHealthPanel onRestored={onLock} />

      <section className="wr-glass-card space-y-3 rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Backup do cofre</h3>
        <p className="text-xs leading-relaxed text-[var(--text-muted)]">
          O backup é uma cópia do arquivo já criptografado, salva em Documentos → WR Cofre Backups. Ele só abre com a sua senha mestra
          {status.hasRecovery ? " ou com a chave de recuperação" : ""}.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void exportBackup()} disabled={busy !== null} className={BTN_SECONDARY}>
            {busy === "export" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Criar backup
          </button>
          <button type="button" onClick={() => void pickRestore()} disabled={busy !== null} className={BTN_SECONDARY}>
            {busy === "restore" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            Restaurar de um backup
          </button>
        </div>
        {backupPath && <p className="break-all text-[11px] text-[var(--accent-green-text)]">Salvo em: {backupPath}</p>}
        {confirmRestore && (
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-200">
            <p className="break-all">
              Restaurar o backup <strong>{confirmRestore}</strong>? O cofre atual será trocado (uma cópia dele fica guardada ao lado) e o cofre
              será bloqueado.
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => void doRestore()} className={BTN_DANGER}>
                Sim, restaurar
              </button>
              <button type="button" onClick={() => setConfirmRestore(null)} className={BTN_SECONDARY}>
                Cancelar
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="wr-glass-card space-y-2 rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Como o cofre protege você</h3>
        <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-[var(--text-muted)]">
          <li>Tudo fica só neste computador, em um arquivo criptografado. Nada é enviado para a internet.</li>
          <li>Senhas copiadas somem da área de transferência em 20 segundos e não entram no histórico do Windows.</li>
          <li>Sem a senha mestra ninguém consegue abrir o cofre, nem o Whale Rocket.</li>
          <li>O cofre protege o arquivo no disco. Ele não protege contra vírus já instalados no computador.</li>
        </ul>
      </section>
    </div>
  );
}
