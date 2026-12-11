import { matchesWebsite } from "@shared/utils/website-match";

describe("matchesWebsite", () => {
    const matches: Array<[string, string]> = [
        ["https://example.com/login", "example.com"],
        ["https://www.example.com", "example.com"],
        ["https://example.com", "www.example.com"],
        ["https://accounts.example.com/signin", "example.com"],
        ["example.com", "example.com"],
        ["EXAMPLE.com/login", "example.com"],
        ["localhost:3000", "localhost"],
        ["My bank example.com", "example.com"],
        ["https://one.com, https://two.com", "two.com"],
    ];

    for (const [saved, site] of matches) {
        it(`offers "${saved}" on ${site}`, () => expect(matchesWebsite(saved, site)).toBeTrue());
    }

    const others: Array<[string, string]> = [
        ["https://example.com", "ample.com"],
        ["https://example.com", "accounts.example.com"],
        ["https://example.com.other.net", "example.com"],
        ["https://other.net/?next=example.com", "example.com"],
        ["Example", "example.com"],
        ["", "example.com"],
    ];

    for (const [saved, site] of others) {
        it(`does not offer "${saved}" on ${site}`, () => expect(matchesWebsite(saved, site)).toBeFalse());
    }

    it("offers nothing without a host name", () => {
        expect(matchesWebsite("https://example.com", "")).toBeFalse();
        expect(matchesWebsite(undefined, "example.com")).toBeFalse();
    });
});
