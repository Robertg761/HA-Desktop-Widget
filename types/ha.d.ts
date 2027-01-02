// Shared contracts for checked JavaScript. Integrations can supply additional attributes.
export interface HaEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed?: string;
  last_updated?: string;
}

export interface WidgetConfig {
  homeAssistant?: {
    url?: string;
    fallbackUrl?: string;
    token?: string;
    authMethod?: string;
    oauthStatus?: string;
    oauthExpiresAt?: number;
  };
  ui?: {
    timeFormat?: string;
    dateFormat?: string;
    use24HourClock?: boolean;
    [key: string]: unknown;
  };
  customEntityNames?: Record<string, string>;
  customEntityIcons?: Record<string, string>;
  customTabs?: { id: string; name: string; entityIds: string[] }[];
  activeTabId?: string;
  favoriteEntities?: string[];
  comparisonGraphs?: object[];
  haProfile?: { activeProfileId: string; revision: number; appliedAt: string };
  [key: string]: unknown;
}

export interface EntityActionDescription {
  domain: string;
  available: boolean;
  click: 'toggle' | 'activate' | 'dialog' | 'hint' | 'none';
  service: string | null;
  confirm: boolean;
  controls: boolean;
  commands: string[];
  hotkeyActions: readonly string[];
  capabilities: { [feature: `can${string}`]: boolean | undefined };
}

export interface QuietHours {
  enabled?: boolean;
  start?: string;
  end?: string;
}

export interface SyncSection {
  updatedAt: string;
  data: object;
  updatedByDeviceId?: string;
}

export interface SyncDocument {
  schemaVersion: number;
  minReaderVersion: number;
  updatedAt: string;
  updatedByDeviceId: string;
  payload:
    | { sections: Record<string, SyncSection> }
    | {
        encrypted: boolean;
        algorithm: string;
        kdf: string;
        salt: string;
        iv: string;
        authTag: string;
        ciphertext: string;
      };
}
