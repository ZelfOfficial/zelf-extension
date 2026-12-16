import { Injectable } from "@angular/core";

import type { TagModel } from "app/tags.service";

import { SigningAuthorizationService } from "./signing-authorization.service";

/**
 * #179: one-shot permission to show the recovery words right after the face step that was started to see them.
 *
 * Same rules as {@link SigningAuthorizationService} (in memory only, short-lived, single use), but with its own
 * state: a face step started to see the words never approves a signature, and the other way round.
 *
 * Flow:
 *   mnemonic    -> requestAuthorization(scope)   (the user pressed "show words" and a face check is needed)
 *   biometrics  -> approvePending()              (only after the face decrypt succeeded)
 *   mnemonic    -> consume(scope)                (shows the words of that same wallet, once)
 * Cancel / leaving the face screen / lock -> revoke().
 */
@Injectable({ providedIn: "root" })
export class SeedRevealAuthorizationService extends SigningAuthorizationService {
    /** Screens that show the words, so a face step that returns to them may approve the request. */
    private static readonly _RETURN_ROUTES = ["/wallet-manage", "/welcome/complete", "/welcome-zelfid/complete"];

    static isSeedReturn(returnState: string | null | undefined): boolean {
        return SeedRevealAuthorizationService._RETURN_ROUTES.includes((returnState || "").split("?")[0]);
    }

    /** Binds the permission to one wallet. Empty (never authorized) when the wallet has no name. */
    static scopeForWallet(wallet: Partial<TagModel> | null | undefined): string {
        const name = wallet?.fullTagName || wallet?.publicData?.tagName || wallet?.name || "";

        return name ? `seed|${name.toLowerCase()}` : "";
    }
}
