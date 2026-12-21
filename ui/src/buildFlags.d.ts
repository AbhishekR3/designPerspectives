/** True in the static export build (ui/vite.export.config.ts), false in the normal build. */
declare const __DP_EXPORT_BUILD__: boolean;

interface ImportMetaEnv {
  /** True under `npm run dev`, false in both production builds. */
  readonly DEV: boolean;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
