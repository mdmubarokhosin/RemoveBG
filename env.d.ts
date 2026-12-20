/**
 * Vite client types + typed environment variables.
 *
 * Set `VITE_CESDK_LICENSE` in a `.env.local` file (never commit it) or in
 * your hosting provider's environment variables to license CE.SDK.
 * Without a license the editor runs in trial mode with a watermark.
 */
/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** IMG.LY CE.SDK license key (optional — trial mode without it). */
  readonly VITE_CESDK_LICENSE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
