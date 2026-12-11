import { ZelfKeysProtection } from "app/models/zelf-keys-protection";
import { ZOTP } from "app/models/zotp.model";

export const ZOTP_DEFAULT_ALGORITHM = "SHA1";
export const ZOTP_DEFAULT_DIGITS = 6;
export const ZOTP_DEFAULT_PERIOD = 30;

export interface ZotpStoreRequestBody {
    username: string;
    setupKey: string;
    issuer: string;
    folder: string;
    insideFolder: boolean;
    faceBase64: string;
    algorithm: string;
    digits: string;
    period: string;
    masterPassword?: string;
    protection?: ZelfKeysProtection;
    importId?: string;
}

/** Build POST /store/zotp body; TOTP fields are top-level (API persists them in encrypted metadata). */
export function buildZotpStoreRequestBody(
    zotp: Pick<ZOTP, "name" | "secret" | "issuer" | "algorithm" | "digits" | "period">,
    faceBase64: string,
    masterPassword?: string,
    protection?: ZelfKeysProtection,
    importId?: string
): ZotpStoreRequestBody {
    const algorithm = (zotp.algorithm || ZOTP_DEFAULT_ALGORITHM).toUpperCase();
    const digits = zotp.digits ?? ZOTP_DEFAULT_DIGITS;
    const period = zotp.period ?? ZOTP_DEFAULT_PERIOD;

    if (!zotp.secret) {
        throw new Error("Secret is required to store ZOTP");
    }

    return {
        username: zotp.name,
        setupKey: zotp.secret,
        issuer: zotp.issuer || "Unknown",
        folder: "ZOTP",
        insideFolder: false,
        faceBase64,
        algorithm,
        digits: String(digits),
        period: String(period),
        ...(masterPassword ? { masterPassword } : {}),
        ...(protection ? { protection } : {}),
        ...(importId ? { importId } : {}),
    };
}

export function parseTotpParamsFromRetrieveSources(
    metadata?: Record<string, unknown> | null,
    publicData?: Record<string, unknown> | null
): { algorithm: string; digits: number; period: number } {
    const algorithmRaw = metadata?.algorithm ?? publicData?.algorithm;
    const digitsRaw = metadata?.digits ?? publicData?.digits;
    const periodRaw = metadata?.period ?? publicData?.period;

    const algorithm =
        algorithmRaw != null && String(algorithmRaw).trim()
            ? String(algorithmRaw).trim().toUpperCase()
            : ZOTP_DEFAULT_ALGORITHM;

    const digitsParsed = digitsRaw != null && String(digitsRaw).trim() !== "" ? Number(digitsRaw) : ZOTP_DEFAULT_DIGITS;
    const periodParsed = periodRaw != null && String(periodRaw).trim() !== "" ? Number(periodRaw) : ZOTP_DEFAULT_PERIOD;

    return {
        algorithm,
        digits: Number.isFinite(digitsParsed) ? digitsParsed : ZOTP_DEFAULT_DIGITS,
        period: Number.isFinite(periodParsed) && periodParsed > 0 ? periodParsed : ZOTP_DEFAULT_PERIOD,
    };
}

/** True when algorithm, digits, or period are present in IPFS publicData (not encrypted-only placeholders). */
export function zotpHasTotpParamsInPublicData(publicData?: Record<string, unknown> | null): boolean {
    if (!publicData) return false;

    if (publicData.algorithm != null && String(publicData.algorithm).trim()) {
        return true;
    }
    if (publicData.digits != null && String(publicData.digits).trim() !== "") {
        return true;
    }
    if (publicData.period != null && String(publicData.period).trim() !== "") {
        return true;
    }

    return false;
}

/** Whether the UI may show concrete TOTP settings (after decrypt or from publicData). */
export function shouldRevealZotpTotpParams(zotp: ZOTP, hasDecryptedSecret: boolean): boolean {
    if (hasDecryptedSecret) return true;
    return zotpHasTotpParamsInPublicData(zotp.ipfs?.publicData);
}

export function applyTotpParamsToZotp(
    zotp: ZOTP,
    metadata?: Record<string, unknown> | null,
    publicData?: Record<string, unknown> | null
): ZOTP {
    const params = parseTotpParamsFromRetrieveSources(metadata, publicData);

    return {
        ...zotp,
        algorithm: params.algorithm,
        digits: params.digits,
        period: params.period,
        ipfs: publicData
            ? {
                  ...zotp.ipfs,
                  publicData: {
                      ...zotp.ipfs?.publicData,
                      ...publicData,
                      algorithm: params.algorithm,
                      digits: params.digits,
                      period: params.period,
                  },
              }
            : zotp.ipfs,
    };
}
