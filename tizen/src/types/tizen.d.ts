export {};

declare global {
  interface Window {
    tizen?: TizenGlobal;
    webapis?: WebApisGlobal;
    /** Set only by scripts/serve.mjs; routes API calls through the local preview proxy. */
    __CCLOUD_PREVIEW__?: boolean;
  }

  /**
   * Minimal, deliberately loose declarations for the Samsung/Tizen surfaces used by the app.
   * Every access is feature-detected at runtime; these types only keep the compiler honest.
   */
  interface TizenGlobal {
    tvinputdevice?: {
      registerKey(keyName: string): void;
      unregisterKey?(keyName: string): void;
      getSupportedKeys?(): Array<{ name: string; code: number }>;
    };
    application?: {
      getCurrentApplication(): {
        exit(): void;
        getAppInfo?(): { id?: string; version?: string; name?: string };
      };
    };
    systeminfo?: {
      getPropertyValue(
        type: string,
        callback: (value: unknown) => void,
        error?: (err: unknown) => void
      ): void;
    };
    preferences?: {
      get(key: string): string | null;
      set(key: string, value: string): void;
      remove(key: string): void;
      exists(key: string): boolean;
    };
  }

  interface WebApisGlobal {
    avplay?: unknown;
    productinfo?: {
      getModel?(): string;
      getVersion?(): string;
      getFirmware?(): string;
      is8KPanel?(): boolean;
    };
  }
}
