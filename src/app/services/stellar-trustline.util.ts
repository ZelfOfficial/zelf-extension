import { Asset, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";

/**
 * Stellar trustlines (#147). To hold any asset other than XLM, an account needs a trustline
 * (`changeTrust`) for that asset. Each trustline is a sub-entry and locks one base reserve
 * (0.5 XLM today) until it is removed (limit "0", only possible with a zero balance).
 */

export interface CuratedStellarAsset {
    code: string;
    issuer: string;
    name: string;
    /** Organisation that issues the asset (shown next to the code). */
    issuerName: string;
}

/**
 * Issuers checked against Circle's official stellar.toml (https://www.circle.com/.well-known/stellar.toml).
 */
export const CURATED_STELLAR_ASSETS: readonly CuratedStellarAsset[] = [
    {
        code: "USDC",
        issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
        name: "USD Coin",
        issuerName: "Circle",
    },
    {
        code: "EURC",
        issuer: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
        name: "Euro Coin",
        issuerName: "Circle",
    },
];

export type TrustlineAction = "add" | "remove";

export interface StellarTrustline {
    code: string;
    issuer: string;
    balance: string;
    limit: string;
    buyingLiabilities: string;
}

/** Horizon balance line (only the fields used here). */
export interface HorizonBalanceLine {
    asset_type?: string;
    asset_code?: string;
    asset_issuer?: string;
    balance?: string;
    limit?: string;
    buying_liabilities?: string;
}

/** Asset codes: 1–12 letters or digits (alphanum4 / alphanum12). */
const ASSET_CODE_RE = /^[A-Za-z0-9]{1,12}$/;

/** Validates and normalises a code + issuer pair. Throws a user-facing i18n key. */
export function validateTrustlineAsset(code: string, issuer: string, ownAddress?: string): { code: string; issuer: string } {
    const cleanCode = (code || "").trim().toUpperCase();
    const cleanIssuer = (issuer || "").trim().toUpperCase();

    if (!ASSET_CODE_RE.test(cleanCode) || cleanCode === "XLM") {
        throw new Error("errors.stellar_trustline_invalid_code");
    }

    if (!StrKey.isValidEd25519PublicKey(cleanIssuer)) {
        throw new Error("errors.stellar_trustline_invalid_issuer");
    }

    if (ownAddress && cleanIssuer === ownAddress.trim().toUpperCase()) {
        throw new Error("errors.stellar_trustline_invalid_issuer");
    }

    return { code: cleanCode, issuer: cleanIssuer };
}

export function trustlineKey(code: string, issuer: string): string {
    return `${(code || "").trim().toUpperCase()}:${(issuer || "").trim().toUpperCase()}`;
}

/** Classic credit trustlines of an account (no native XLM, no liquidity-pool shares). */
export function readTrustlines(account: { balances?: HorizonBalanceLine[] } | null | undefined): StellarTrustline[] {
    return (account?.balances || [])
        .filter((b) => (b.asset_type === "credit_alphanum4" || b.asset_type === "credit_alphanum12") && !!b.asset_code && !!b.asset_issuer)
        .map((b) => ({
            code: b.asset_code as string,
            issuer: b.asset_issuer as string,
            balance: b.balance || "0",
            limit: b.limit || "0",
            buyingLiabilities: b.buying_liabilities || "0",
        }));
}

export function findTrustline(lines: StellarTrustline[], code: string, issuer: string): StellarTrustline | undefined {
    const key = trustlineKey(code, issuer);

    return lines.find((l) => trustlineKey(l.code, l.issuer) === key);
}

/** A trustline can only be removed (limit 0) when it holds nothing and has no open buy offers. */
export function trustlineCanBeRemoved(line: StellarTrustline | undefined): boolean {
    if (!line) return false;

    const balance = parseFloat(line.balance || "0") || 0;
    const buying = parseFloat(line.buyingLiabilities || "0") || 0;

    return balance <= 0 && buying <= 0;
}

/**
 * Whether the account can lock one more base reserve for a new trustline and still pay the fee.
 * `minReserveXlm` is the account's current minimum balance (see minimumAccountReserveXlm).
 */
export function canAffordNewTrustline(nativeBalanceXlm: number, minReserveXlm: number, baseReserveXlm: number, feeXlm: number): boolean {
    return nativeBalanceXlm + 1e-8 >= minReserveXlm + baseReserveXlm + feeXlm;
}

/**
 * Builder for a single `changeTrust` operation. `add` uses the protocol's maximum limit,
 * `remove` sets the limit to "0", which deletes the trustline.
 */
export function buildChangeTrustTransaction(params: {
    account: ConstructorParameters<typeof TransactionBuilder>[0];
    code: string;
    issuer: string;
    action: TrustlineAction;
    feeStroops: number | string;
    networkPassphrase: string;
}): TransactionBuilder {
    const asset = new Asset(params.code, params.issuer);
    const operation = params.action === "remove" ? Operation.changeTrust({ asset, limit: "0" }) : Operation.changeTrust({ asset });

    return new TransactionBuilder(params.account, {
        fee: String(params.feeStroops),
        networkPassphrase: params.networkPassphrase,
    }).addOperation(operation);
}

/** Short form of a Stellar key for lists: GA5Z…KZVN. */
export function shortStellarKey(key: string): string {
    const k = (key || "").trim();

    return k.length > 12 ? `${k.slice(0, 4)}…${k.slice(-4)}` : k;
}
