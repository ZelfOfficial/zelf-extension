import { Injectable } from "@angular/core";

import { EMPTY_ZOTP_EXISTING_TOKENS, ZotpExistingTokens } from "./zotp-import-review.util";

/**
 * Hands what is already in 2FA from the list to "Importar tokens" (#190) in memory, not in the
 * router state: the fingerprints of open codes should not land in the session history.
 */
@Injectable({ providedIn: "root" })
export class ZotpImportContextService {
    private _existing: ZotpExistingTokens | null = null;

    set(existing: ZotpExistingTokens): void {
        this._existing = existing;
    }

    /** Read once: a later visit to the import screen starts from the list again. */
    take(): ZotpExistingTokens {
        const existing = this._existing ?? EMPTY_ZOTP_EXISTING_TOKENS;

        this._existing = null;

        return existing;
    }
}
