import { DailyRewardsComponent } from "./daily-rewards.component";

const messages: Record<string, string> = {
    "rewards.error.identity_required": "Face required",
    "rewards.error.verification_failed": "Face mismatch",
    "rewards.error.missing_password": "Password missing",
    "rewards.error.invalid_password": "Wrong password",
    "rewards.error.password_required": "Password required",
    "rewards.error.spin_failed": "Spin failed",
    "rewards.error.already_claimed": "Already claimed",
    "rewards.error.claim_failed": "Claim failed",
    "rewards.error.payout_failed": "Delivery failed",
    "rewards.error.claim_in_progress": "Delivery in progress",
};

describe("DailyRewardsComponent identity claim", () => {
    function setup(requiresPassword = false) {
        const sent: Array<Record<string, unknown>> = [];
        const claimDailyReward = jasmine.createSpy("claimDailyReward").and.callFake(async (body: Record<string, unknown>) => {
            sent.push({ ...body });
            return {
                success: true,
                reward: { winningIndex: 1, amount: 4, nextClaimAvailable: "tomorrow" },
            };
        });
        const component = new DailyRewardsComponent(
            { claimDailyReward } as any,
            {} as any,
            {} as any,
            {} as any,
            { translate: (key: string) => messages[key] ?? key } as any,
            { navigate: jasmine.createSpy("navigate").and.resolveTo(true) } as any,
            { markForCheck() {} } as any
        );
        (component as any).tagName = "alice";
        (component as any).domain = "zelf";
        component.requiresMasterPassword = requiresPassword;
        component.isAccountActive = true;
        component.isLoading = false;
        component.segments = [{ value: 1, label: "1", color: "#fff" }];

        return { component, claimDailyReward, sent };
    }

    it("face-only wallet sends faceBase64 without a password", async () => {
        const { component, claimDailyReward, sent } = setup(false);

        await component.spinWheel();
        expect(component.verificationStep).toBe("face");
        expect(claimDailyReward).not.toHaveBeenCalled();

        await component.onFaceCaptured("pgp-face");

        expect(sent.length).toBe(1);
        expect(sent[0]["faceBase64"]).toBe("pgp-face");
        expect(sent[0]["masterPassword"]).toBeUndefined();
        expect(sent[0]["tagName"]).toBe("alice");
        expect(sent[0]["domain"]).toBe("zelf");
        expect(component.masterPassword).toBe("");
        expect((component as any)._secrets.faceBase64).toBe("");
        component.ngOnDestroy();
    });

    it("face and password wallet sends both", async () => {
        const { component, claimDailyReward, sent } = setup(true);

        await component.spinWheel();
        await component.onFaceCaptured("pgp-face");

        expect(claimDailyReward).not.toHaveBeenCalled();
        expect(component.verificationStep).toBe("password");

        component.masterPassword = "secret";
        await component.submitMasterPassword();

        expect(sent.length).toBe(1);
        expect(sent[0]["faceBase64"]).toBe("pgp-face");
        expect(sent[0]["masterPassword"]).toBe("secret");
        expect(component.masterPassword).toBe("");
        expect(component.verificationStep).toBe("none");
        expect((component as any)._secrets.faceBase64).toBe("");
        expect((component as any)._secrets.masterPassword).toBe("");
        component.ngOnDestroy();
    });

    const errorCases: Array<[string, number, string]> = [
        ["ERR_IDENTITY_VERIFICATION_REQUIRED", 400, "Face required"],
        ["ERR_VERIFICATION_FAILED", 422, "Face mismatch"],
        ["ERR_MISSING_PASSWORD", 400, "Password missing"],
        ["ERR_INVALID_PASSWORD", 401, "Wrong password"],
        ["ERR_PASSWORD_REQUIRED", 409, "Password required"],
    ];

    for (const [code, status, message] of errorCases) {
        it(`${code} shows its message and does not claim the day`, async () => {
            const { component, claimDailyReward } = setup(false);
            claimDailyReward.and.callFake(async (body: Record<string, unknown>) => {
                body["faceBase64"] = "";
                throw { status, error: { message: code, code } };
            });

            await component.spinWheel();
            await component.onFaceCaptured("pgp-face");

            expect(component.errorMessage).toBe(message);
            expect(component.wonAmount).toBeNull();
            expect(component.hasSpunToday).toBeFalse();
            expect(component.isSpinning).toBeFalse();
            expect(component.canRetryClaim).toBeTrue();
            expect((component as any)._secrets.faceBase64).toBe("");
            component.ngOnDestroy();
        });
    }

    const deliveryCases: Array<[string, number, string, boolean]> = [
        ["DAILY_REWARD_ALREADY_CLAIMED", 409, "Already claimed", false],
        ["DAILY_REWARD_PAYOUT_FAILED", 502, "Delivery failed", true],
        ["DAILY_REWARD_CLAIM_IN_PROGRESS", 503, "Delivery in progress", true],
    ];

    for (const [code, status, message, canRetry] of deliveryCases) {
        it(`${code} shows a clear message and ${canRetry ? "stays retryable" : "closes the day"}`, async () => {
            const { component, claimDailyReward } = setup(false);
            claimDailyReward.and.callFake(async (body: Record<string, unknown>) => {
                body["faceBase64"] = "";
                throw { status, error: { message: code, code } };
            });

            await component.spinWheel();
            await component.onFaceCaptured("pgp-face");

            expect(component.errorMessage).toBe(message);
            expect(component.hasSpunToday).toBe(!canRetry);
            expect(component.canRetryClaim).toBe(canRetry);
            expect(component.isSpinning).toBeFalse();
            expect(component.wonAmount).toBeNull();
            expect(component.requiresMasterPassword).toBeFalse();
            component.ngOnDestroy();
        });
    }

    it("a missing or required password makes the next attempt ask for one", async () => {
        const { component, claimDailyReward } = setup(false);
        claimDailyReward.and.returnValue(Promise.reject({ status: 409, error: { message: "ERR_PASSWORD_REQUIRED", code: "ERR_PASSWORD_REQUIRED" } }));

        await component.spinWheel();
        await component.onFaceCaptured("pgp-face");

        expect(component.requiresMasterPassword).toBeTrue();
        expect(component.hasSpunToday).toBeFalse();
        component.ngOnDestroy();
    });

    it("cancel on the face step claims nothing", async () => {
        const { component, claimDailyReward } = setup(false);

        await component.spinWheel();
        component.cancelVerification();

        expect(claimDailyReward).not.toHaveBeenCalled();
        expect(component.verificationStep).toBe("none");
        expect(component.isSpinning).toBeFalse();
        expect(component.hasSpunToday).toBeFalse();
        expect(component.wonAmount).toBeNull();
        expect(component.errorMessage).toBeNull();
        component.ngOnDestroy();
    });

    it("cancel after the face step drops the capture and claims nothing", async () => {
        const { component, claimDailyReward } = setup(true);

        await component.spinWheel();
        await component.onFaceCaptured("pgp-face");
        component.masterPassword = "secret";
        component.cancelVerification();

        expect(claimDailyReward).not.toHaveBeenCalled();
        expect(component.verificationStep).toBe("none");
        expect(component.masterPassword).toBe("");
        expect(component.hasSpunToday).toBeFalse();
        expect(component.wonAmount).toBeNull();
        expect(component.isSpinning).toBeFalse();
        expect((component as any)._secrets.faceBase64).toBe("");
        expect((component as any)._secrets.masterPassword).toBe("");
        component.ngOnDestroy();
    });
});

describe("DailyRewardsComponent wheel", () => {
    function bare(): DailyRewardsComponent {
        return new DailyRewardsComponent(
            {} as any,
            {} as any,
            {} as any,
            {} as any,
            { translate: (key: string) => messages[key] ?? key } as any,
            { navigate: jasmine.createSpy("navigate").and.resolveTo(true) } as any,
            { markForCheck() {} } as any
        );
    }

    it("pre-fills ten slots from 11 to 20 ZNS for hold and mainnet", () => {
        const component = bare();

        for (const type of ["hold", "mainnet"] as const) {
            const segments = (component as any)._getSegmentsForType(type) as Array<{ value: number; label: string }>;
            expect(segments.map((segment) => segment.value)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
            expect(segments.map((segment) => segment.label)).toEqual(["11", "12", "13", "14", "15", "16", "17", "18", "19", "20"]);
        }

        component.ngOnDestroy();
    });

    it("colors the 11–20 wheel in four tiers and still follows server segments", () => {
        const component = bare();
        component.segments = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((value) => ({
            value,
            label: String(value),
            color: "#fff",
        }));

        expect(component.segments.map((_, index) => (component as any).getSegmentTier(index))).toEqual([0, 0, 0, 1, 1, 2, 2, 3, 3, 3]);

        const tenSlotPath = component.getSegmentPath(0);
        component.segments = [11, 20, 15].map((value) => ({ value, label: String(value), color: "#fff" }));
        expect((component as any).getSegmentTier(0)).toBe(0);
        expect((component as any).getSegmentTier(1)).toBe(3);
        expect((component as any).getSegmentTier(2)).toBe(1);
        expect(component.getSegmentPath(0)).not.toEqual(tenSlotPath);

        component.ngOnDestroy();
    });

    it("shows a rolling 24-hour nextClaimAvailable as hours, minutes, and seconds", () => {
        const component = bare();
        spyOn(Date, "now").and.returnValue(Date.parse("2026-11-27T16:00:00.000Z"));

        component.nextClaimAvailable = "2026-11-28T16:00:00.000Z";
        (component as any).updateCountdown();
        expect(component.countdownHours).toBe(24);
        expect(component.countdownMinutes).toBe(0);
        expect(component.countdownSeconds).toBe(0);

        component.nextClaimAvailable = "2026-11-28T15:59:59.000Z";
        (component as any).updateCountdown();
        expect(component.countdownHours).toBe(23);
        expect(component.countdownMinutes).toBe(59);
        expect(component.countdownSeconds).toBe(59);

        component.nextClaimAvailable = "2026-11-27T17:02:03.000Z";
        (component as any).updateCountdown();
        expect(component.countdownHours).toBe(1);
        expect(component.countdownMinutes).toBe(2);
        expect(component.countdownSeconds).toBe(3);

        component.nextClaimAvailable = "2026-11-27T16:00:00.000Z";
        (component as any).updateCountdown();
        expect(component.countdownHours).toBe(0);
        expect(component.countdownMinutes).toBe(0);
        expect(component.countdownSeconds).toBe(0);

        component.nextClaimAvailable = "not-a-timestamp";
        component.countdownHours = 9;
        (component as any).updateCountdown();
        expect(component.countdownHours).toBe(0);
        expect(component.countdownMinutes).toBe(0);
        expect(component.countdownSeconds).toBe(0);

        component.ngOnDestroy();
    });
});
