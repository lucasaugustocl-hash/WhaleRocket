export interface TempSensor {
  name: string;
  valueC: number;
  minC: number;
  maxC: number;
}

export interface GpuThermal {
  name: string;
  coreTempC: number | null;
  hotspotTempC: number | null;
  powerWatts: number | null;
  loadPercent: number | null;
  clockMhz?: number | null;
}

export interface ThermalSnapshot {
  isElevated: boolean;
  cpuName: string;
  cpuSource?: "sensor-cpu" | "placa-mae" | "zona-termica" | "acpi" | null;
  notes?: string[];
  cpuPackageC: number | null;
  cpuClockMhz?: number | null;
  cpuCores: TempSensor[];
  gpus: GpuThermal[];
  disks: TempSensor[];
}
