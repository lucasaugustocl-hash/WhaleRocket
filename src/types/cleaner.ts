export interface CleanupCategory {
  id: string;
  name: string;
  description: string;
  group: string;
  fileCount: number;
  totalBytes: number;
  requiresAdminHint: boolean;
  defaultSelected: boolean;
}

export interface CleanedCategoryDetail {
  id: string;
  name: string;
  bytesFreed: number;
  filesRemoved: number;
}

export interface CleanupResult {
  bytesFreed: number;
  filesRemoved: number;
  skippedInUse: number;
  details: CleanedCategoryDetail[];
  recycleBinEmptied: boolean;
}

export interface RamCleanupResult {
  beforeUsedBytes: number;
  afterUsedBytes: number;
  bytesFreed: number;
  processesTrimmed: number;
}

export interface LargeFileItem {
  name: string;
  path: string;
  extension: string;
  sizeBytes: number;
  modifiedTs: number;
}
