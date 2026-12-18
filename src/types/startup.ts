export interface StartupItem {
  id: string;
  name: string;
  command: string;
  source: string;
  scope: string;
  enabled: boolean;
  impact: "Alto" | "Médio" | "Baixo" | string;
}
