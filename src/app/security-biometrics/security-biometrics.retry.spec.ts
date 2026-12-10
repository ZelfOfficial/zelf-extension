import { FormBuilder } from "@angular/forms";
import { of } from "rxjs";

import { SecurityBiometricsComponent } from "./security-biometrics.component";

describe("SecurityBiometricsComponent session key retry", () => {
    function setup() {
        const navigate = jasmine.createSpy("navigate").and.resolveTo(true);
        const component = new SecurityBiometricsComponent(
            { snapshot: { queryParams: { return: "/zelf-keys/vault" } }, queryParams: of({}) } as any,
            {} as any,
            { removeItem: jasmine.createSpy().and.resolveTo(), setItem: jasmine.createSpy() } as any,
            {
                resolveErrorKey: () => "encryption_key_didnt_match",
                isLivenessError: () => false,
                translateErrorMessage: () => "Try again",
            } as any,
            new FormBuilder(),
            { encryptMessage: async (value: string) => `enc:${value}` } as any,
            { navigate } as any,
            {} as any,
            { translate: (key: string) => key } as any,
            { securityType: "password", password: "typed-now" } as any,
            {} as any,
            { revoke: jasmine.createSpy("revoke") } as any,
            { verifying$: of(false), verifying: false } as any,
            { detectChanges: () => undefined, markForCheck: () => undefined } as any,
            {} as any
        );

        return { component, navigate };
    }

    it("keeps the typed password in the attempt and does not read the vault again on the 412 retry", async () => {
        const { component } = setup();
        const vault = (component as any)._vaultService;
        const seen: string[] = [];
        (component as any)._httpWrapperService.encryptMessage = async (value: string) => {
            seen.push(value);
            return `enc:${value}`;
        };
        let attempts = 0;
        (component as any)._tagsService = {
            getReferral: async () => "",
            getDomain: async () => "zelf",
            getTagName: async () => "alice",
            decryptTag: jasmine.createSpy("decryptTag").and.callFake(() => {
                vault.password = "should-not-be-read";
                attempts += 1;
                if (attempts === 1) {
                    return Promise.reject({ status: 412, error: { message: "encryption_key_didnt_match" } });
                }

                return Promise.resolve({ data: { publicData: { tagName: "alice" } } });
            }),
        };
        (component as any)._tagsService.getZelfProof = async () => "proof";
        (component as any)._walletService = {
            getUserFingerprint: () => ({ hash: "fp" }),
            getCurrentWallet: async () => null,
            switchWallet: jasmine.createSpy().and.resolveTo(),
        };
        (component as any)._chromeService.removeItem = jasmine.createSpy().and.resolveTo();
        spyOn(component as any, "_showSuccessAndContinue").and.resolveTo();

        vault.password = "typed-now";
        await component.onBiometricsScanned("fresh-face");

        expect(seen.filter((value) => value === "typed-now").length).toBe(2);
        expect(seen).not.toContain("should-not-be-read");
        expect((component as any)._tagsService.decryptTag).toHaveBeenCalledTimes(2);
        const secondFace = (component as any)._tagsService.decryptTag.calls.argsFor(1)[0].faceBase64;
        expect(secondFace).toBe("enc:fresh-face");
    });

    it("restarts the capture when Try again follows a key mismatch", () => {
        const { component, navigate } = setup();

        component.onBiometricsFailed({ status: 412, error: { message: "encryption_key_didnt_match" } });
        component.goBack();

        expect(navigate).not.toHaveBeenCalled();
        expect(component.showBiometrics).toBeTrue();
        expect(component.errorTitle).toBe("");
    });
});
