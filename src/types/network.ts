export interface NetworkOverview {
  connected: boolean;
  connectionType: string;
  adapterName: string;
  networkName: string;
  profileCategory: string;
  localIp: string;
  gateway: string;
  dnsServers: string[];
  linkSpeedMbps: number;
  wifiSignalPercent: number | null;
  wifiAuth: string | null;
  wifiBand: string | null;
  wifiChannel: string | null;
  securityStatus: "Segura" | "Atenção" | "Insegura" | string;
  securityReason: string;
  publicIp: string;
  isp: string;
  location: string;
}

export interface SpeedTestResult {
  engineLabel: string;
  serverName: string;
  serverLocation: string;
  pingMs: number;
  downloadMbps: number;
  uploadMbps: number;
  testedAt: string;
}

export interface SpeedHistoryEntry extends SpeedTestResult {
  dateTime: string;
}

export interface PingTargetResult {
  label: string;
  host: string;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  lossPercent: number;
  online: boolean;
}

export interface PingHistoryEntry {
  dateTime: string;
  targets: PingTargetResult[];
}
