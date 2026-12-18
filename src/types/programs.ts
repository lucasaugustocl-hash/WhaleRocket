export interface InstalledProgram {
  id: string;
  name: string;
  version: string;
  publisher: string;
  installDate: string;
  estimatedSizeKb: number;
  uninstallString: string;
  iconPath: string;
  scope: string;
}

export interface WingetUpdateItem {
  name: string;
  id: string;
  currentVersion: string;
  availableVersion: string;
  source: string;
}
