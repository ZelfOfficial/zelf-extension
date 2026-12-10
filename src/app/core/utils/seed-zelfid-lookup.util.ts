import { Wallet } from "ethers";

import { isV4Record } from "app/onboarding-stack";

import { bareOnboardingName } from "./seed-import-name.util";

/**
 * Seed-phrase import looks up the Zelf ID that already registered this seed (#179), so a user
 * who forgot the name is not asked to invent one. The lookup never blocks the import: on a
 * timeout or error it answers "not found" and the name screen opens as before.
 */
export const SEED_ZELFID_LOOKUP_TIMEOUT_MS = 15_000;

export interface SeedZelfIdMatch {
    /** Search response, as the find-by-address screen stores it. */
    data: any;
    /** Name with domain, for display: `sample.zelf`. */
    fullName: string;
    /** v4 Zelf IDs open in the /welcome-zelfid stack; older tags in /welcome. */
    isV4: boolean;
    inGrace: boolean;
}

export type SeedAddressSearch = {
    searchTag(request: { key: string; value: string; domain: string; os: "DESKTOP" }): Promise<{ data: any }>;
};

/** ETH address of the seed, derived like the backend does (ethers default path m/44'/60'/0'/0/0). */
export function seedEthAddress(mnemonic: string): string {
    return Wallet.fromPhrase(mnemonic.trim().replace(/\s+/g, " ")).address;
}

/** A registered record in a search response, or null when the address has no Zelf ID. */
export function seedMatchFromSearch(data: any): SeedZelfIdMatch | null {
    if (!data || data.available) return null;

    const record = data.tagObject || data.zelfIDObject;
    const publicData = record?.publicData;

    if (!publicData) return null;

    const name = bareOnboardingName(publicData.tagName || record.name || data.tagName);

    if (!name) return null;

    const domain = String(publicData.domain || data.domain || "zelf").toLowerCase();

    return {
        data,
        fullName: `${name}.${domain}`,
        isV4: isV4Record(data),
        inGrace: Boolean(publicData.isInGracePeriod || publicData.isExpired),
    };
}

/** Searches the Zelf ID index by the seed's ETH address, like Find by address does. */
export async function findSeedZelfId(
    mnemonic: string,
    search: SeedAddressSearch,
    timeoutMs: number = SEED_ZELFID_LOOKUP_TIMEOUT_MS
): Promise<SeedZelfIdMatch | null> {
    let value: string;

    try {
        value = seedEthAddress(mnemonic);
    } catch {
        return null;
    }

    const lookup = search
        .searchTag({ key: "ethAddress", value, domain: "zelf", os: "DESKTOP" })
        .then((response) => seedMatchFromSearch(response?.data))
        .catch(() => null);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
    });

    try {
        return await Promise.race([lookup, timeout]);
    } finally {
        clearTimeout(timer);
    }
}

/** Where a found Zelf ID opens. Grace and expired names keep their renewal screen. */
export function seedMatchRoute(match: SeedZelfIdMatch): string[] {
    return [match.isV4 ? "/welcome-zelfid" : "/welcome", match.inGrace ? "grace" : "registered"];
}
