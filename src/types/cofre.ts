export type CofreKind = "login" | "note" | "card" | "code";

export interface CofreStatus {
  exists: boolean;
  unlocked: boolean;
  hasRecovery: boolean;
  bioEnabled: boolean;
  itemCount: number;
  autolockMinutes: number;
}

export interface CofreField {
  label: string;
  value: string;
  secret: boolean;
}

export interface CofreItem {
  id: string;
  kind: CofreKind;
  title: string;
  username: string;
  password: string;
  url: string;
  note: string;
  folder: string;
  fields: CofreField[];
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CofreItemSummary {
  id: string;
  kind: CofreKind;
  title: string;
  username: string;
  url: string;
  folder: string;
  favorite: boolean;
  updatedAt: number;
  hasPassword: boolean;
}

export interface CofreCreateResult {
  recoveryKey: string | null;
}

export interface CofreImportResult {
  imported: number;
  skipped: number;
}

export interface CofreBackupInfo {
  fileName: string;
  path: string;
  sizeBytes: number;
  createdAtMs: number;
}

export interface CofreHealthItem {
  id: string;
  title: string;
  reason: string;
}

export interface CofreHealthReport {
  totalLogins: number;
  score: number;
  weakCount: number;
  reusedCount: number;
  oldCount: number;
  emptyCount: number;
  issues: CofreHealthItem[];
}

export const AUTOLOCK_OPTIONS = [1, 5, 15, 30, 60] as const;

export function emptyItem(kind: CofreKind): CofreItem {
  const base: CofreItem = {
    id: "",
    kind,
    title: "",
    username: "",
    password: "",
    url: "",
    note: "",
    folder: "",
    fields: [],
    favorite: false,
    createdAt: 0,
    updatedAt: 0,
  };
  if (kind === "card") {
    base.fields = [
      { label: "Titular", value: "", secret: false },
      { label: "Número", value: "", secret: true },
      { label: "Validade", value: "", secret: false },
      { label: "Código de segurança (CVV)", value: "", secret: true },
    ];
  }
  if (kind === "code") {
    base.fields = [{ label: "Código", value: "", secret: true }];
  }
  return base;
}

/** Mensagens de erro do backend chegam como texto simples. */
export function errorText(err: unknown, fallback: string): string {
  if (typeof err === "string" && err.trim()) return err;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
