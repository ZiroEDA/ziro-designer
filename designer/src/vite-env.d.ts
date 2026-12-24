/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Base URL of the hosted 3D-model library (R2); falls back to /models3d. */
  readonly VITE_MODELS3D_URL?: string;
  /** Hosted demo-corpus base URL (R2); falls back to the bundled /demos. */
  readonly VITE_DEMOS_URL?: string;
  /** Full hosted symbol-library base URL (R2); falls back to bundled /symbols. */
  readonly VITE_SYMBOLS_URL?: string;
  /** ZIRO Components: the remote symbol provider's URL (its metadata is discovered from it). */
  readonly VITE_ZIRO_COMPONENTS_URL?: string;
  /** Full hosted footprint-library base URL (R2); falls back to bundled /footprints. */
  readonly VITE_FOOTPRINTS_URL?: string;
  /** The community chat (Discord invite) the account menu offers; absent, no row - a self-hoster's choice. */
  readonly VITE_COMMUNITY_CHAT_URL?: string;
  /** The service the board editor's Order PCB window asks for prices; absent, no button. */
  readonly VITE_FAB_QUOTE_URL?: string;
  /** Origins the workspace bridge answers, comma-separated (src/workspace_bridge/protocol.ts). */
  readonly VITE_WORKSPACE_ORIGINS?: string;
  /** Where the account workspace lives; the account menu's Workspace row opens it. */
  readonly VITE_WORKSPACE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Build stamp (git SHA + UTC time) injected by vite.config.ts `define`. */
declare const __BUILD_STAMP__: string;
