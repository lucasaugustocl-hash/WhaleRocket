export interface DiskHealthItem {
  friendlyName: string;
  mediaType: string;
  busType: string;
  healthStatus: string;
  wearPercent: number | null;
  lifeRemainingPercent: number | null;
  temperatureC: number | null;
  powerOnHours: number | null;
  sizeGb: number;
}

export interface BatteryHealthInfo {
  name: string;
  status: string;
  chargePercent: number;
  designCapacityMwh: number | null;
  fullChargeCapacityMwh: number | null;
  healthPercent: number | null;
  cycleCount: number | null;
}

export interface StorageAndBatteryHealth {
  disks: DiskHealthItem[];
  battery: BatteryHealthInfo | null;
}

export interface DiskBenchmarkResult {
  drive: string;
  writeMbS: number;
  readMbS: number;
  sampleMb: number;
  rating: string;
}

export interface ActiveConnectionItem {
  processName: string;
  pid: number;
  localAddress: string;
  localPort: number;
  remoteAddress: string;
  remotePort: number;
  state: string;
}

export interface ScheduledTaskItem {
  taskName: string;
  taskPath: string;
  author: string;
  state: string;
  enabled: boolean;
  command: string;
}

export interface BackgroundServiceItem {
  name: string;
  displayName: string;
  state: string;
  startMode: string;
  pathName: string;
}

export interface BackgroundAuditSnapshot {
  tasks: ScheduledTaskItem[];
  services: BackgroundServiceItem[];
}
