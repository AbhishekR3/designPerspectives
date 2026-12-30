/** True in the static export build (ui/vite.export.config.ts), false in the normal build. */
declare const __DP_EXPORT_BUILD__: boolean;

interface ImportMetaEnv {
  /** True under `npm run dev`, false in both production builds. */
  readonly DEV: boolean;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** A font file: its address in the app, its bytes as a data: address in a static export (Vite puts every file into the script there). */
declare module "*.woff2" {
  const file: string;
  export default file;
}

/** The text of a file, put into the script by the build. */
declare module "*.txt?raw" {
  const text: string;
  export default text;
}
