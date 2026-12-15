import { storage } from 'wxt/utils/storage';

export type PdfSource = 'selected' | 'table' | 'period';
export type ToolTab = 'pdf' | 'raw';

/** User preferences remembered between visits. Contains no tax data. */
export interface Settings {
  tab: ToolTab;
  pdfSource: PdfSource;
  pdfZip: boolean;
  rawFormat: 'json' | 'csv' | 'xlsx';
  rawDetails: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  tab: 'pdf',
  pdfSource: 'selected',
  pdfZip: true,
  rawFormat: 'xlsx',
  rawDetails: false,
};

const settingsItem = storage.defineItem<Settings>('local:settings', {
  fallback: DEFAULT_SETTINGS,
});

export async function loadSettings(): Promise<Settings> {
  try {
    return { ...DEFAULT_SETTINGS, ...(await settingsItem.getValue()) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings: Settings): Promise<void> {
  try {
    await settingsItem.setValue(settings);
  } catch {
    /* preferences are best-effort */
  }
}

/** Pause between consecutive requests to the DJP servers. */
export const REQUEST_DELAY_MS = {
  pdf: 1000,
  detail: 300,
} as const;
