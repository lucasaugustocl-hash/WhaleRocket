export interface CpuDetails {
  name: string;
  manufacturer: string;
  cores: number;
  logicalProcessors: number;
  baseClockMhz: number;
  maxClockMhz: number;
  socket: string;
  architecture: string;
  l2CacheKb: number;
  l3CacheKb: number;
  virtualization: boolean;
}

export interface GpuDetails {
  name: string;
  manufacturer: string;
  vramBytes: number;
  driverVersion: string;
  driverDate: string;
  resolution: string;
  refreshRateHz: number;
  videoProcessor: string;
}

export interface RamModuleDetails {
  slot: string;
  manufacturer: string;
  capacityBytes: number;
  speedMhz: number;
  memoryType: string;
  partNumber: string;
}

export interface MotherboardDetails {
  manufacturer: string;
  product: string;
  version: string;
  serialNumber: string;
  biosVendor: string;
  biosVersion: string;
  biosDate: string;
  osCaption: string;
  osBuild: string;
}

export interface PhysicalDiskDetails {
  model: string;
  mediaType: string;
  busType: string;
  sizeBytes: number;
  healthStatus: string;
  serialNumber: string;
}

export interface NetworkAdapterDetails {
  name: string;
  macAddress: string;
  speedMbps: number;
  status: string;
}

export interface ConnectedDeviceDetails {
  name: string;
  category: string;
  manufacturer: string;
  status: string;
}

export interface MonitorDetails {
  name: string;
  manufacturer: string;
  resolution: string;
  maxResolution: string;
  refreshRateHz: number;
  maxRefreshRateHz: number;
  isPrimary: boolean;
}

export interface AudioDeviceDetails {
  name: string;
  manufacturer: string;
  deviceType: string;
  status: string;
}

export interface BatteryDetails {
  name: string;
  chargePercent: number;
  status: string;
  designCapacityMwh: number;
  fullChargeCapacityMwh: number;
  healthPercent: number | null;
  cycleCount: number | null;
}

export interface HardwareSpecs {
  cpu: CpuDetails;
  gpus: GpuDetails[];
  ramModules: RamModuleDetails[];
  motherboard: MotherboardDetails;
  disks: PhysicalDiskDetails[];
  network: NetworkAdapterDetails[];
  connectedDevices: ConnectedDeviceDetails[];
  monitors: MonitorDetails[];
  audioDevices: AudioDeviceDetails[];
  battery: BatteryDetails | null;
}
