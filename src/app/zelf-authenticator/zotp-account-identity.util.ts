import { zotpAccountKey } from "./transfer/zotp-import-review.util";

/**
 * A 2FA account is the same only when the issuer and the account name match
 * (case-insensitive, trimmed). The same email on Vercel and on Notion is not a duplicate.
 * A deleted account is not in `existing`, so that email can be saved again for the same issuer.
 */
export function zotpIdentityConflict(
    existing: { issuer?: string | null; name?: string | null }[],
    candidate: { issuer?: string | null; name?: string | null }
): boolean {
    const key = zotpAccountKey(candidate.issuer, candidate.name);

    return existing.some((row) => zotpAccountKey(row.issuer, row.name) === key);
}
