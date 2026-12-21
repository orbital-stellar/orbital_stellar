import pulseCorePkg from "../../../packages/pulse-core/package.json";

/**
 * The published Orbital SDK version, read at build time from
 * `packages/pulse-core/package.json` (not `apps/web/package.json`).
 */
export const SITE_SDK_VERSION: string = pulseCorePkg.version;
