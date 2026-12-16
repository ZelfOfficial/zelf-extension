import { FormBuilder } from "@angular/forms";
import { of } from "rxjs";

import { SecurityBiometricsComponent } from "app/security-biometrics/security-biometrics.component";
import { FaceApiService } from "app/services/face-api/face-api.service";
import { SeedRevealAuthorizationService } from "app/services/seed-reveal-authorization.service";
import { SigningAuthorizationService } from "app/services/signing-authorization.service";
import { WalletComponent } from "app/wallet/wallet.component";
import { MnemonicComponent } from "./mnemonic.component";

/** #179: password + face shows the recovery words once, without asking for the password a second time. */
describe("recovery words after the face check (#179)", () => {
    const WORDS = "legal winner thank year wave sausage worth useful legal winner thank yellow";
    const PGP = { encryptedMessage: "message", privateKey: "key" };

    const flush = async () => {
        for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    };

    let now: number;
    let stored: any;
    let vault: any;
    let seedReveal: SeedRevealAuthorizationService;
    let signing: SigningAuthorizationService;
    const opened: MnemonicComponent[] = [];

    function walletNamed(name: string, publicData: Record<string, string> = { hasPassword: "true" }) {
        return { fullTagName: name, name, zelfProof: "proof", publicData: { tagName: name, ...publicData } } as any;
    }

    beforeEach(() => {
        now = 1_000_000;
        stored = walletNamed("qa.zelf");
        seedReveal = new SeedRevealAuthorizationService();
        seedReveal.now = () => now;
        signing = new SigningAuthorizationService();
        vault = {
            password: "",
            securityType: "password",
            remainingAttempts: 4,
            biometricsRequired: () => Promise.resolve(false),
            decryptMessage: jasmine.createSpy("decryptMessage").and.callFake((_m: string, _k: string, passphrase: string) =>
                passphrase === vault.expected ? Promise.resolve(JSON.stringify({ mnemonic: WORDS })) : Promise.reject(new Error("incorrect_passphrase"))
            ),
            expected: "my password",
        };
    });

    afterEach(() => opened.splice(0).forEach((component) => component.ngOnDestroy()));

    async function openWords(): Promise<MnemonicComponent> {
        const component = new MnemonicComponent(
            { detectChanges: () => undefined } as any,
            new FormBuilder(),
            vault,
            { getCurrentWallet: () => Promise.resolve(stored) } as any,
            { previewZelfProof: () => Promise.resolve(null) } as any,
            { previewZelfProof: () => Promise.resolve(null) } as any,
            { removeItem: () => Promise.resolve() } as any,
            { translate: (k: string) => k } as any,
            {} as any,
            seedReveal
        );

        opened.push(component);
        await component.ngOnInit();

        return component;
    }

    function faceScreen(returnState: string, decryptOk = true): SecurityBiometricsComponent {
        const component = new SecurityBiometricsComponent(
            { snapshot: { queryParams: { return: returnState } }, queryParams: of({}) } as any,
            {} as any,
            { removeItem: () => Promise.resolve(), setItem: () => Promise.resolve() } as any,
            { resolveErrorKey: () => "x", isLivenessError: () => false, translateErrorMessage: () => "x" } as any,
            new FormBuilder(),
            {} as any,
            { navigate: () => Promise.resolve(true) } as any,
            {
                getZelfProof: () => Promise.resolve("proof"),
                decryptTag: () =>
                    decryptOk
                        ? Promise.resolve({ data: { publicData: { tagName: "qa.zelf" }, pgp: PGP } })
                        : Promise.reject({ error: { code: "face_mismatch" } }),
            } as any,
            { translate: (k: string) => k } as any,
            vault,
            {
                getUserFingerprint: () => ({ hash: "fp" }),
                switchWallet: () => {
                    stored = { ...stored, pgp: PGP };

                    return Promise.resolve();
                },
            } as any,
            signing,
            { verifying$: of(false), verifying: false } as FaceApiService,
            { markForCheck: () => undefined, detectChanges: () => undefined } as any,
            {} as any,
            null,
            seedReveal
        );

        spyOn(component as any, "_showSuccessAndContinue").and.callFake(async (cb: () => void) => {
            component.apiSuccess = true;
            cb();
        });

        return component;
    }

    async function askWithPassword(password = "my password"): Promise<void> {
        const component = await openWords();

        await component.handleUnhide();
        component.form.get("password")?.setValue(password);
        component.submitPassword();
    }

    async function passFace(component: SecurityBiometricsComponent): Promise<void> {
        await (component as any)._decryptTag({});
        await flush();
    }

    it("shows the words right after the face check, without a second password", async () => {
        await askWithPassword();
        const face = faceScreen("/wallet-manage");
        await passFace(face);
        face.ngOnDestroy();

        const words = await openWords();

        expect(words.blurMnemonic).toBeFalse();
        expect(words.showPasswordForm).toBeFalse();
        expect(words.words).toEqual(WORDS.split(" "));
        expect(vault.password).withContext("the typed password is dropped after use").toBe("");
    });

    it("shows them only once: the next visit starts hidden and asks again", async () => {
        await askWithPassword();
        await passFace(faceScreen("/wallet-manage"));
        await openWords();

        const again = await openWords();

        expect(again.blurMnemonic).toBeTrue();
        await again.handleUnhide();
        expect(again.showPasswordForm).toBeTrue();
    });

    it("works the same with a PIN", async () => {
        stored = walletNamed("qa.zelf", { hasPassword: "true", st: "pin" });
        vault.expected = "123456";
        const component = await openWords();
        await component.handleUnhide();
        component.pinDigits = ["1", "2", "3", "4", "5", "6"];
        component.submitPin();
        await passFace(faceScreen("/wallet-manage"));

        expect((await openWords()).words).toEqual(WORDS.split(" "));
    });

    it("works the same with a Zelf ID that only uses the face", async () => {
        stored = walletNamed("qa.zelf", { hasPassword: "false" });
        stored.zelfProof = "";
        vault.expected = "NO_PASSWORD_PLACEHOLDER";
        await (await openWords()).handleUnhide();
        await passFace(faceScreen("/wallet-manage"));

        expect((await openWords()).words).toEqual(WORDS.split(" "));
    });

    it("cancelling the face check keeps the words hidden", async () => {
        await askWithPassword();
        const face = faceScreen("/wallet-manage");
        face.goBack();
        face.ngOnDestroy();
        stored = { ...stored, pgp: PGP };

        expect((await openWords()).blurMnemonic).toBeTrue();
        expect(vault.decryptMessage).not.toHaveBeenCalled();
    });

    it("leaving the face screen any other way also drops the request", async () => {
        await askWithPassword();
        faceScreen("/wallet-manage").ngOnDestroy();
        await passFace(faceScreen("/wallet-manage"));

        expect((await openWords()).blurMnemonic).toBeTrue();
    });

    it("a failed face check shows nothing", async () => {
        await askWithPassword();
        await passFace(faceScreen("/wallet-manage", false));

        expect((await openWords()).blurMnemonic).toBeTrue();
    });

    it("a second try on the same face screen still shows the words", async () => {
        await askWithPassword();
        const face = faceScreen("/wallet-manage");
        face.onBiometricsFailed({ error: { code: "face_mismatch" } });
        expect(seedReveal.has(SeedRevealAuthorizationService.scopeForWallet(stored))).toBeFalse();

        await passFace(face);

        expect((await openWords()).blurMnemonic).toBeFalse();
    });

    it("a face check for another screen never shows the words, and this one never approves a signature", async () => {
        await askWithPassword();
        await passFace(faceScreen("/home"));
        expect((await openWords()).blurMnemonic).toBeTrue();

        const scope = "qa|0xsender|ethereum|0xreceiver|0.001|eth";
        signing.requestAuthorization(scope);
        await askWithPassword();
        await passFace(faceScreen("/wallet-manage"));
        expect(signing.has(scope)).toBeFalse();
    });

    it("never shows the words of another Zelf ID", async () => {
        await askWithPassword();
        await passFace(faceScreen("/wallet-manage"));
        stored = { ...walletNamed("other.zelf"), pgp: PGP };

        expect((await openWords()).blurMnemonic).toBeTrue();
        expect(vault.decryptMessage).not.toHaveBeenCalled();
    });

    it("expires if the screen opens too late", async () => {
        await askWithPassword();
        await passFace(faceScreen("/wallet-manage"));
        now += SeedRevealAuthorizationService.GRANT_TTL_MS + 1;

        expect((await openWords()).blurMnemonic).toBeTrue();
    });

    it("if the words don't open it goes back to the button, not to a stuck form", async () => {
        await askWithPassword("wrong");
        await passFace(faceScreen("/wallet-manage"));

        const words = await openWords();

        expect(words.blurMnemonic).toBeTrue();
        expect(words.showPasswordForm).toBeFalse();
        expect(words.isDecrypting).toBeFalse();
    });

    describe("Manage Zelf ID screen", () => {
        async function openManage(): Promise<jasmine.Spy> {
            const component = Object.create(WalletComponent.prototype) as any;
            Object.assign(component, {
                _activatedRoute: { snapshot: { queryParams: {} } },
                _chromeService: { getItem: () => Promise.resolve(null), removeItem: () => Promise.resolve() },
                _walletService: {
                    getCurrentWallet: () => Promise.resolve(stored),
                    getAvailableWalletNetworks: () => Promise.resolve([]),
                },
                _tagsService: { refreshTagPublicData: () => Promise.resolve(null) },
                _seedReveal: seedReveal,
            });
            const open = spyOn(component, "openSeedPhraseSheet");
            await component.ngOnInit();

            return open;
        }

        it("opens the words again after the face check", async () => {
            await askWithPassword();
            await passFace(faceScreen("/wallet-manage"));

            expect(await openManage()).toHaveBeenCalledTimes(1);
        });

        it("doesn't open them on a normal visit or after cancelling", async () => {
            expect(await openManage()).not.toHaveBeenCalled();

            await askWithPassword();
            faceScreen("/wallet-manage").goBack();

            expect(await openManage()).not.toHaveBeenCalled();
        });
    });
});
