/**
 * Web origins that may talk to the extension.
 * `externally_connectable` in configurations/manifest.json must list the same ones.
 */
export const SUPERAPP_ORIGINS: readonly string[] = ["https://zelf.world", "https://dashboard.zelf.world", "https://app.zelf.world"];

/** Local web app, for development builds only. */
export const SUPERAPP_DEV_ORIGINS: readonly string[] = ["http://localhost:3001", "http://127.0.0.1:3001"];

export function isSuperappOrigin(origin: string | undefined, isProduction: boolean): boolean {
    if (!origin) return false;

    return SUPERAPP_ORIGINS.includes(origin) || (!isProduction && SUPERAPP_DEV_ORIGINS.includes(origin));
}
