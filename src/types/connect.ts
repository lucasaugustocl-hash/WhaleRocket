/** O que cada celular pode fazer neste PC (o PC confere a cada pedido). */
export type ConnectLevel = "read" | "basic" | "full";

export const CONNECT_LEVELS: { id: ConnectLevel; label: string; hint: string }[] = [
  { id: "read", label: "Só leitura", hint: "Vê o desempenho e não mexe em nada." },
  { id: "basic", label: "Básico", hint: "Também controla volume, mídia, bloqueio, plano de energia e Modo Gamer." },
  { id: "full", label: "Completo", hint: "Tudo do Básico e ainda suspende, reinicia, desliga, limpa e encerra programas." },
];

export interface ConnectAction {
  ts: number;
  device: string;
  action: string;
  detail: string;
  status: string;
  count: number;
}

const ACTION_LABELS: Record<string, string> = {
  "volume.up": "Aumentar volume",
  "volume.down": "Diminuir volume",
  "volume.mute": "Mudo",
  "media.play": "Tocar / pausar",
  "media.next": "Próxima faixa",
  "media.prev": "Faixa anterior",
  lock: "Bloquear a tela",
  "gamer.on": "Ligar Modo Gamer",
  "gamer.off": "Desligar Modo Gamer",
  "power.plan": "Trocar plano de energia",
  sleep: "Suspender",
  restart: "Reiniciar",
  shutdown: "Desligar",
  "clean.run": "Limpeza Rocket",
  "process.kill": "Encerrar programa",
};

export const actionLabel = (action: string) => ACTION_LABELS[action] ?? "Ação desconhecida";

const STATUS_LABELS: Record<string, string> = { ok: "Feito", denied: "Negado", cancelled: "Cancelado", pending: "Iniciado" };

export const statusLabel = (status: string) => STATUS_LABELS[status] ?? "Falhou";
