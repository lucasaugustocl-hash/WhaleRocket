export interface PowerPlan {
  guid: string;
  name: string;
  active: boolean;
}

export interface HeavyProcess {
  pid: number;
  name: string;
  memoryBytes: number;
  cpuPercent: number;
}

export interface SsdTrimResult {
  drives: string[];
  message: string;
}

export interface WindowsTweaks {
  gameMode: boolean;
  visualPerformance: boolean;
  fastStartup: boolean;
}
