import { isSupportedByZelfAuth, normalizeZotpSecret, ZOTP_UNKNOWN_ISSUER, ZotpImportAccount, ZotpImportParsed } from "./zotp-import-parser.util";

/**
 * What is already in 2FA, so an import does not save an account twice (#190, Android
 * ZotpImportReview): the issuer + account of every row and, for codes that are open, the SHA-256
 * of the secret. No secrets leave the list: only these keys and fingerprints.
 */
export interface ZotpExistingTokens {
    secretFingerprints: string[];
    accountKeys: string[];
}

export const EMPTY_ZOTP_EXISTING_TOKENS: ZotpExistingTokens = { secretFingerprints: [], accountKeys: [] };

/** Issuer and account as store/zotp keeps them ("Unknown" without issuer), case-insensitive. */
export function zotpAccountKey(issuer: string | null | undefined, account: string | null | undefined): string {
    return `${(String(issuer ?? "").trim() || ZOTP_UNKNOWN_ISSUER).toLowerCase()}\u0000${String(account ?? "").trim().toLowerCase()}`;
}

/** SHA-256 hex of the normalized secret. */
export async function zotpSecretFingerprint(secret: string): Promise<string> {
    const normalized = normalizeZotpSecret(secret) ?? secret.trim().toUpperCase();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized)));

    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `rows`: issuer, account and the secret when the code is open. */
export async function zotpExistingTokens(rows: { issuer?: string | null; account: string; secret?: string | null }[]): Promise<ZotpExistingTokens> {
    const accountKeys = new Set<string>();
    const fingerprints = new Set<string>();

    for (const row of rows) {
        accountKeys.add(zotpAccountKey(row.issuer, row.account));
        if (row.secret) fingerprints.add(await zotpSecretFingerprint(row.secret));
    }

    return { secretFingerprints: [...fingerprints], accountKeys: [...accountKeys] };
}

export interface ZotpImportReview {
    toImport: ZotpImportAccount[];
    /** Accounts 2FA cannot store (HOTP, SHA256, 8 digits…) plus unreadable entries. */
    unsupported: number;
    alreadyInZelf: number;
    /** Same secret twice in the file: dropped silently, as on Android and iOS. */
    repeatedInFile: number;
}

/** Only supported accounts that are not already in 2FA and did not appear earlier in the file. */
export async function reviewZotpImport(
    parsed: Pick<ZotpImportParsed, "accounts" | "invalid">,
    existing: ZotpExistingTokens = EMPTY_ZOTP_EXISTING_TOKENS
): Promise<ZotpImportReview> {
    const supported = parsed.accounts.filter(isSupportedByZelfAuth);
    const fingerprints = new Set(existing.secretFingerprints);
    const accountKeys = new Set(existing.accountKeys);
    const seen = new Set<string>();
    const toImport: ZotpImportAccount[] = [];
    let alreadyInZelf = 0;
    let repeatedInFile = 0;

    for (const account of supported) {
        const isExisting =
            fingerprints.has(await zotpSecretFingerprint(account.secret)) || accountKeys.has(zotpAccountKey(account.issuer, account.name));

        if (seen.has(account.secret)) repeatedInFile++;
        else if (isExisting) {
            seen.add(account.secret);
            alreadyInZelf++;
        } else {
            seen.add(account.secret);
            toImport.push(account);
        }
    }

    return {
        toImport,
        unsupported: parsed.accounts.length - supported.length + parsed.invalid,
        alreadyInZelf,
        repeatedInFile,
    };
}

/** The file only has accounts 2FA cannot store. */
export function zotpImportNoneSupported(review: ZotpImportReview): boolean {
    return review.toImport.length === 0 && review.alreadyInZelf === 0 && review.repeatedInFile === 0 && review.unsupported > 0;
}
