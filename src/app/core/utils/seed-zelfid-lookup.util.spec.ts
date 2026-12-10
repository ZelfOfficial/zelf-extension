import { findSeedZelfId, seedEthAddress, seedMatchFromSearch, seedMatchRoute } from "./seed-zelfid-lookup.util";

/** BIP-39 test vector ("abandon" x11 + "about"). Public, holds no funds. */
const TEST_SEED = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const TEST_SEED_ETH = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";

function registered(v: number | undefined, publicData: Record<string, unknown> = {}) {
    return {
        available: false,
        tagObject: { name: "sample.zelf", publicData: { tagName: "sample.zelf", domain: "zelf", ...(v ? { v } : {}), ...publicData } },
    };
}

describe("seed Zelf ID lookup (#179)", () => {
    it("derives the same ETH address the backend stores for the seed", () => {
        expect(seedEthAddress(TEST_SEED)).toBe(TEST_SEED_ETH);
        expect(seedEthAddress(`  ${TEST_SEED.replace(/ /g, "   ")}  `)).toBe(TEST_SEED_ETH);
    });

    it("searches by ETH address and returns the registered Zelf ID", async () => {
        const searchTag = jasmine.createSpy("searchTag").and.resolveTo({ data: registered(4) });

        const match = await findSeedZelfId(TEST_SEED, { searchTag });

        expect(searchTag).toHaveBeenCalledOnceWith({ key: "ethAddress", value: TEST_SEED_ETH, domain: "zelf", os: "DESKTOP" });
        expect(match?.fullName).toBe("sample.zelf");
        expect(match?.isV4).toBeTrue();
        expect(match && seedMatchRoute(match)).toEqual(["/welcome-zelfid", "registered"]);
    });

    it("sends older tags to the /welcome stack and grace names to their renewal screen", () => {
        const legacy = seedMatchFromSearch(registered(undefined))!;
        const grace = seedMatchFromSearch(registered(4, { isInGracePeriod: true }))!;

        expect(legacy.isV4).toBeFalse();
        expect(seedMatchRoute(legacy)).toEqual(["/welcome", "registered"]);
        expect(seedMatchRoute(grace)).toEqual(["/welcome-zelfid", "grace"]);
    });

    it("answers not found for a free address, a failed search or a slow one", async () => {
        expect(await findSeedZelfId(TEST_SEED, { searchTag: async () => ({ data: { available: true } }) })).toBeNull();
        expect(await findSeedZelfId(TEST_SEED, { searchTag: () => Promise.reject(new Error("offline")) })).toBeNull();
        expect(await findSeedZelfId(TEST_SEED, { searchTag: () => new Promise(() => undefined) }, 20)).toBeNull();
        expect(await findSeedZelfId("not a seed phrase", { searchTag: async () => ({ data: registered(4) }) })).toBeNull();
    });
});
