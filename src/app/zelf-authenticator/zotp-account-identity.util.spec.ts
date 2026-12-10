import { zotpIdentityConflict } from "./zotp-account-identity.util";

describe("zotpIdentityConflict", () => {
    const saved = [
        { issuer: "Notion", name: "johan@verifik.co" },
        { issuer: "Stripe", name: "johan@verifik.co" },
        { issuer: "Mercury", name: " Johan@Verifik.co " },
    ];

    it("allows the same email on a different issuer", () => {
        expect(zotpIdentityConflict(saved, { issuer: "Vercel", name: "johan@verifik.co" })).toBeFalse();
    });

    it("blocks the same email on the same issuer, ignoring case and spaces", () => {
        expect(zotpIdentityConflict(saved, { issuer: " vercel ", name: "johan@verifik.co" })).toBeFalse();
        expect(zotpIdentityConflict(saved, { issuer: "Notion", name: " Johan@Verifik.co " })).toBeTrue();
    });

    it("treats a missing issuer as Unknown, matching store/zotp", () => {
        expect(zotpIdentityConflict([{ issuer: "", name: "qa" }], { issuer: undefined, name: "qa" })).toBeTrue();
        expect(zotpIdentityConflict([{ name: "qa" }], { issuer: "Vercel", name: "qa" })).toBeFalse();
    });
});
