import { START_GUIDE_STEPS, buildStartGuideState, startGuideOwnerKey } from "./start-guide";

describe("start guide (#150)", () => {
    const base = { dailyRewardDone: false, passwords: 0, twoFa: 0, collapsed: false };

    it("has the four steps of the apps, in order, with the NFT as coming soon", () => {
        expect(START_GUIDE_STEPS.map((step) => step.id)).toEqual(["daily-reward", "free-nft", "password", "two-fa"]);
        expect(START_GUIDE_STEPS.map((step) => step.route)).toEqual(["/rewards/daily", null, "/zelf-keys", "/zelf-authenticator"]);
        expect(START_GUIDE_STEPS.filter((step) => step.comingSoon).map((step) => step.id)).toEqual(["free-nft"]);
    });

    it("a new Zelf ID starts at 0/4 with the whole rail faded", () => {
        const state = buildStartGuideState(base);

        expect(state.completed).toBe(0);
        expect(state.total).toBe(4);
        expect(state.steps.every((step) => !step.done)).toBeTrue();
        expect(state.steps.map((step) => step.lineAbove)).toEqual([false, false, false, false]);
        expect(state.steps.map((step) => step.lineBelow)).toEqual([false, false, false, null]);
    });

    it("spinning the wheel completes step 1", () => {
        const state = buildStartGuideState({ ...base, dailyRewardDone: true });

        expect(state.completed).toBe(1);
        expect(state.steps[0].done).toBeTrue();
        expect(state.steps[0].lineAbove).toBeTrue();
        expect(state.steps[0].lineBelow).toBeFalse();
    });

    it("one password and one 2FA complete steps 3 and 4", () => {
        const state = buildStartGuideState({ ...base, passwords: 1, twoFa: 3 });

        expect(state.steps.map((step) => step.done)).toEqual([false, false, true, true]);
        expect(state.completed).toBe(2);
    });

    it("tops out at 3/4 because the free NFT never completes", () => {
        const state = buildStartGuideState({ ...base, dailyRewardDone: true, passwords: 5, twoFa: 2 });

        expect(state.completed).toBe(3);
        expect(state.steps[1].done).toBeFalse();
        // The rail stays orange through the NFT up to the last done step.
        expect(state.steps.map((step) => step.lineAbove)).toEqual([true, true, true, true]);
        expect(state.steps.map((step) => step.lineBelow)).toEqual([true, true, true, null]);
    });

    it("unknown counts stay pending", () => {
        const state = buildStartGuideState({ ...base, passwords: null, twoFa: undefined });

        expect(state.steps[2].done).toBeFalse();
        expect(state.steps[3].done).toBeFalse();
    });

    it("keeps the collapsed flag", () => {
        expect(buildStartGuideState({ ...base, collapsed: true }).collapsed).toBeTrue();
    });

    it("keys progress by Zelf ID like Android: tagname.domain, lowercase, zelf by default", () => {
        expect(startGuideOwnerKey(" Alice ", "ZELF")).toBe("alice.zelf");
        expect(startGuideOwnerKey("bob", "")).toBe("bob.zelf");
        expect(startGuideOwnerKey("bob", "bdag")).toBe("bob.bdag");
        expect(startGuideOwnerKey("", "zelf")).toBe("");
    });
});
