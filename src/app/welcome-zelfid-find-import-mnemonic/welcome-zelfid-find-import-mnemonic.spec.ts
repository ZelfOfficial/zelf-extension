import { FormBuilder } from "@angular/forms";

import { WelcomeFindImportMnemonicComponent } from "app/welcome-find-import-mnemonic/welcome-find-import-mnemonic.component";
import { WelcomeZelfidFindImportMnemonicComponent } from "./welcome-zelfid-find-import-mnemonic";

/** BIP-39 test vector ("abandon" x11 + "about"). Public, holds no funds. */
const TEST_SEED = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

function record(v?: number) {
    return {
        available: false,
        tagObject: { name: "sample.zelf", zelfProof: "proof", publicData: { tagName: "sample.zelf", domain: "zelf", type: "mainnet", ...(v ? { v } : {}) } },
    };
}

function onboardingService(given = "") {
    return {
        getGivenTagName: jasmine.createSpy("getGivenTagName").and.resolveTo(given),
        setNewTagName: jasmine.createSpy("setNewTagName").and.resolveTo(),
        setFlow: jasmine.createSpy("setFlow").and.resolveTo(),
        searchTag: jasmine.createSpy("searchTag").and.resolveTo({ data: { available: true } }),
        createTagModelFromSearchResponse: (data: any) => data.tagObject,
        setTagName: jasmine.createSpy("setTagName").and.resolveTo(),
        setZelfProof: jasmine.createSpy("setZelfProof").and.resolveTo(),
        setDomain: jasmine.createSpy("setDomain").and.resolveTo(),
        setTagNameObject: jasmine.createSpy("setTagNameObject").and.resolveTo(),
        setTagResponse: jasmine.createSpy("setTagResponse").and.resolveTo(),
    };
}

describe("Seed import finds the Zelf ID of the seed (#179)", () => {
    function setup(stack: "zelfid" | "legacy", given = "") {
        const router = { navigate: jasmine.createSpy("navigate").and.resolveTo(true) };
        const vault = { mnemonic: "" };
        const zelfIds = onboardingService(given);
        const tags = onboardingService(given);
        const snack = { open: jasmine.createSpy("open") };
        const transloco = { translate: (key: string) => key };

        const component =
            stack === "zelfid"
                ? new WelcomeZelfidFindImportMnemonicComponent(new FormBuilder(), router as any, snack as any, transloco as any, vault as any, zelfIds as any, tags as any)
                : new WelcomeFindImportMnemonicComponent(new FormBuilder(), router as any, snack as any, transloco as any, vault as any, tags as any, zelfIds as any);

        return { component, router, vault, zelfIds, tags };
    }

    async function enterSeed(component: { ngOnInit(): Promise<void>; mnemonicForm: any }): Promise<void> {
        await component.ngOnInit();
        TEST_SEED.split(" ").forEach((word, index) => component.mnemonicForm.get(`word${index + 1}`).setValue(word));
    }

    it("shows the Zelf ID found for the seed instead of asking for a name", async () => {
        const { component, router, zelfIds } = setup("zelfid");

        zelfIds.searchTag.and.resolveTo({ data: record(4) });
        await enterSeed(component);
        await component.setMnemonics();

        expect(zelfIds.searchTag).toHaveBeenCalledOnceWith(jasmine.objectContaining({ key: "ethAddress", domain: "zelf" }));
        expect(component.seedMatch?.fullName).toBe("sample.zelf");
        expect(component.lookingUp).toBeFalse();
        expect(router.navigate).not.toHaveBeenCalled();
        expect(zelfIds.setTagName).not.toHaveBeenCalled();
    });

    it("opens the found Zelf ID in its unlock flow and drops the seed from memory", async () => {
        const { component, router, vault, zelfIds } = setup("zelfid");

        zelfIds.searchTag.and.resolveTo({ data: record(4) });
        await enterSeed(component);
        await component.setMnemonics();

        expect(vault.mnemonic).toBe(TEST_SEED);

        await component.openSeedMatch();

        expect(zelfIds.setTagName).toHaveBeenCalledWith("sample.zelf", jasmine.anything());
        expect(zelfIds.setFlow).toHaveBeenCalledWith("unlock");
        expect(vault.mnemonic).toBe("");
        expect(router.navigate).toHaveBeenCalledWith(["/welcome-zelfid", "registered"]);
    });

    it("lets the user import the seed under another name", async () => {
        const { component, router, vault, zelfIds } = setup("zelfid");

        zelfIds.searchTag.and.resolveTo({ data: record(4) });
        await enterSeed(component);
        await component.setMnemonics();
        await component.useAnotherName();

        expect(component.seedMatch).toBeNull();
        expect(vault.mnemonic).toBe(TEST_SEED);
        expect(zelfIds.setTagName).not.toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalledWith(["/welcome-zelfid/find-import-claim"]);
    });

    it("asks for a name, as before, when the seed has no Zelf ID", async () => {
        const { component, router, zelfIds } = setup("zelfid");

        await enterSeed(component);
        await component.setMnemonics();

        expect(zelfIds.searchTag).toHaveBeenCalled();
        expect(component.seedMatch).toBeNull();
        expect(router.navigate).toHaveBeenCalledWith(["/welcome-zelfid/find-import-claim"]);
    });

    it("keeps a name chosen earlier in the session and skips the lookup", async () => {
        const { component, router, zelfIds } = setup("zelfid", "chosen");

        await enterSeed(component);
        await component.setMnemonics();

        expect(zelfIds.searchTag).not.toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalledWith(["/security-zelfid/password"]);
    });

    it("on the older /welcome stack, opens an older tag there and a v4 Zelf ID in /welcome-zelfid", async () => {
        const legacy = setup("legacy");

        legacy.zelfIds.searchTag.and.resolveTo({ data: record() });
        await enterSeed(legacy.component);
        await legacy.component.setMnemonics();
        await legacy.component.openSeedMatch();

        expect(legacy.tags.setFlow).toHaveBeenCalledWith("unlock");
        expect(legacy.router.navigate).toHaveBeenCalledWith(["/welcome", "registered"]);

        const v4 = setup("legacy");

        v4.zelfIds.searchTag.and.resolveTo({ data: record(4) });
        await enterSeed(v4.component);
        await v4.component.setMnemonics();
        await v4.component.openSeedMatch();

        expect(v4.zelfIds.setFlow).toHaveBeenCalledWith("unlock");
        expect(v4.router.navigate).toHaveBeenCalledWith(["/welcome-zelfid", "registered"]);
    });
});
