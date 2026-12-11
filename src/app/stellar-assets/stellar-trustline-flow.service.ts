import { Injectable } from "@angular/core";

import { TrustlineAction } from "app/services/stellar-trustline.util";

/** The trustline change the user is confirming (no secrets). */
export interface PendingTrustlineOperation {
    code: string;
    issuer: string;
    action: TrustlineAction;
    /** Display name for known assets (e.g. "USD Coin"). */
    name?: string;
    /** Organisation behind a known asset (e.g. "Circle"). */
    issuerName?: string;
}

/** Where the Back button of the Stellar assets screen goes. Only these routes are accepted. */
export const STELLAR_ASSETS_BACK_ROUTES: Record<string, string> = {
    asset: "/asset",
    receive: "/receive/qr/stellar",
    wallet: "/wallet",
};

/**
 * #147: keeps the pending trustline change while the user goes through the face step
 * (security/biometrics replaces the screen and comes back to /stellar-assets).
 * Memory only: a reload or a new popup starts empty.
 */
@Injectable({ providedIn: "root" })
export class StellarTrustlineFlowService {
    pending: PendingTrustlineOperation | null = null;
    backTo: string = STELLAR_ASSETS_BACK_ROUTES["wallet"];

    setOrigin(from: string | null | undefined): void {
        const route = from ? STELLAR_ASSETS_BACK_ROUTES[from] : undefined;

        if (route) this.backTo = route;
    }

    clear(): void {
        this.pending = null;
        this.backTo = STELLAR_ASSETS_BACK_ROUTES["wallet"];
    }
}
