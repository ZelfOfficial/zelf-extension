import { ZotpImportAccount } from "./zotp-import-parser.util";

/**
 * Saving an import (#190, Android ZotpBatchImporter): one face capture, then store/zotp for each
 * account in order. A full plan or a Zelf ID password the backend refuses would fail every account
 * that follows, so the loop stops there and the rest are reported as not sent.
 */

export type ZotpImportStopReason = "plan-limit" | "password";

export interface ZotpImportBatchResult {
    saved: ZotpImportAccount[];
    /** Sent and refused: a retry sends only these, so nothing is saved twice. */
    failed: ZotpImportAccount[];
    /** Not sent because the batch stopped (the account that hit the stop is the first one). */
    notSent: ZotpImportAccount[];
    stop: { reason: ZotpImportStopReason; error: unknown } | null;
}

export async function runZotpImportBatch(
    accounts: ZotpImportAccount[],
    store: (account: ZotpImportAccount) => Promise<void>,
    options: {
        stopReason: (error: unknown) => ZotpImportStopReason | null;
        onProgress?: (done: number, total: number) => void;
    }
): Promise<ZotpImportBatchResult> {
    const saved: ZotpImportAccount[] = [];
    const failed: ZotpImportAccount[] = [];

    for (const [index, account] of accounts.entries()) {
        try {
            await store(account);
            saved.push(account);
        } catch (error) {
            const reason = options.stopReason(error);

            if (reason) {
                return { saved, failed, notSent: accounts.slice(index), stop: { reason, error } };
            }

            failed.push(account);
        }

        options.onProgress?.(index + 1, accounts.length);
    }

    return { saved, failed, notSent: [], stop: null };
}

/** "• Issuer (account)" per line, as the Android and Google Authenticator dialogs list them. */
export function zotpImportAccountLine(account: Pick<ZotpImportAccount, "issuer" | "name">): string {
    const issuer = account.issuer.trim();

    return issuer ? `${issuer} (${account.name})` : account.name;
}
