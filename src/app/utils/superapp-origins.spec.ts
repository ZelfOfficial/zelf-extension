import { isSuperappOrigin, SUPERAPP_ORIGINS } from "@shared/utils/superapp-origins";
import manifest from "../../../configurations/manifest.json";

describe("isSuperappOrigin", () => {
    it("accepts the listed sites", () => {
        for (const origin of SUPERAPP_ORIGINS) expect(isSuperappOrigin(origin, true)).toBeTrue();
    });

    it("rejects any other site", () => {
        const others = [
            "https://other.zelf.world",
            "http://zelf.world",
            "https://zelf.world:8443",
            "https://zelf.world.example.com",
            "https://example.com",
            "null",
            "",
            undefined,
        ];

        for (const origin of others) expect(isSuperappOrigin(origin, true)).withContext(String(origin)).toBeFalse();
    });

    it("accepts the local web app only in development", () => {
        expect(isSuperappOrigin("http://localhost:3001", false)).toBeTrue();
        expect(isSuperappOrigin("http://localhost:3001", true)).toBeFalse();
        expect(isSuperappOrigin("http://127.0.0.1:3001", true)).toBeFalse();
        expect(isSuperappOrigin("http://localhost:9999", false)).toBeFalse();
    });

    it("lists the same sites as the manifest", () => {
        expect(manifest.externally_connectable.matches).toEqual(SUPERAPP_ORIGINS.map((origin) => `${origin}/*`));
    });
});
