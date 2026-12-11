import { FormBuilder } from "@angular/forms";
import { Keypair } from "@stellar/stellar-sdk";

import { FACE_ONLY_PASSPHRASE } from "app/core/security/signing-gate.util";
import { SigningAuthorizationService } from "app/services/signing-authorization.service";
import { StellarTrustlineOverview } from "app/services/stellar.service";
import { StellarAssetsComponent } from "./stellar-assets.component";
import { StellarTrustlineFlowService } from "./stellar-trustline-flow.service";

const TEST_MNEMONIC = "test test test test test test test test test test test junk";
const PASSWORD = "Correct-Pass-123";
const ADDRESS = Keypair.random().publicKey();
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const EURC_ISSUER = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";

/** #147 + #88: a trustline change is signed only with a fresh password/PIN or a face step for that exact change. */
describe("StellarAssetsComponent signing rule (#147, #88)", () => {
    function overview(extra: Partial<StellarTrustlineOverview> = {}): StellarTrustlineOverview {
        return {
            accountExists: true,
            trustlines: [],
            nativeBalanceXlm: 5,
            minReserveXlm: 1,
            spendableXlm: 3.99999,
            baseReserveXlm: 0.5,
            feeXlm: 0.00001,
            activationXlm: 1,
            ...extra,
        };
    }

    function setup(kind: "password" | "faceonly", windowOpen: boolean, carried = "") {
        const signingAuth = new SigningAuthorizationService();
        const flow = new StellarTrustlineFlowService();
        const navigate = jasmine.createSpy("navigate").and.resolveTo(true);
        const snackOpen = jasmine.createSpy("open");
        const changeTrustline = jasmine.createSpy("changeTrustline").and.resolveTo({ hash: "h", status: "pending" });
        const getTrustlineOverview = jasmine.createSpy("getTrustlineOverview").and.resolveTo(overview());
        const decryptMessage = jasmine.createSpy("decryptMessage").and.callFake(async (_m: string, _k: string, p: string) => {
            if (p !== (kind === "faceonly" ? FACE_ONLY_PASSPHRASE : PASSWORD)) throw new Error("incorrect_passphrase");
            return JSON.stringify({ mnemonic: TEST_MNEMONIC });
        });
        const vault: any = {
            remainingAttempts: 3,
            password: carried,
            mnemonic: "",
            biometricsRequired: jasmine.createSpy().and.callFake(async () => !windowOpen),
            decryptMessage,
        };
        const wallet: any = {
            tagName: "qa",
            fullTagName: "qa.zelf",
            pgp: { encryptedMessage: "m", privateKey: "k" },
            publicData: { hasPassword: kind === "faceonly" ? "false" : "true", xlmAddress: ADDRESS },
        };
        const c = new StellarAssetsComponent(
            { snapshot: { queryParams: {} } } as any,
            { detectChanges: () => undefined } as any,
            flow,
            new FormBuilder(),
            { navigate } as any,
            signingAuth,
            { open: snackOpen } as any,
            { changeTrustline, getTrustlineOverview } as any,
            { setFlow: jasmine.createSpy().and.resolveTo(), setTagName: jasmine.createSpy().and.resolveTo() } as any,
            { translate: (k: string) => k } as any,
            vault,
            { getCurrentWallet: jasmine.createSpy().and.resolveTo(wallet) } as any
        );

        c.wallet = wallet;
        c.address = ADDRESS;
        c.isFaceOnly = kind === "faceonly";
        c.overview = overview();

        const approveFace = () => {
            signingAuth.requestAuthorization(c._signingScope());
            signingAuth.approvePending();
        };
        const faceOpened = () =>
            navigate.calls.all().some((x) => x.args[0]?.[0] === "/security/biometrics" && x.args[1]?.queryParams?.return === "/stellar-assets");

        return { c, approveFace, faceOpened, changeTrustline, decryptMessage, vault, signingAuth, flow, snackOpen };
    }

    it("password wallet inside the window: signs only with the typed password", async () => {
        const t = setup("password", true);

        t.c.startAdd({ code: "USDC", issuer: USDC_ISSUER });
        await t.c.confirm();
        expect(t.changeTrustline).not.toHaveBeenCalled();

        t.c.form.get("password")!.setValue("Wrong-Pass-999");
        await t.c.confirm();
        expect(t.changeTrustline).not.toHaveBeenCalled();
        expect(t.c.passwordError).toBeTrue();

        t.c.form.get("password")!.setValue(PASSWORD);
        await t.c.confirm();

        expect(t.faceOpened()).toBeFalse();
        expect(t.changeTrustline).toHaveBeenCalledOnceWith({
            mnemonic: TEST_MNEMONIC,
            code: "USDC",
            issuer: USDC_ISSUER,
            action: "add",
            expectedAddress: ADDRESS,
        });
        expect((t.c as any)._mnemonics).toBe("");
        expect(t.c.pending).toBeNull();
        expect(t.flow.pending).toBeNull();
    });

    it("password wallet after the window: opens the face step bound to this change, then signs once", async () => {
        const t = setup("password", false);

        t.c.startAdd({ code: "USDC", issuer: USDC_ISSUER });
        t.c.form.get("password")!.setValue(PASSWORD);
        await t.c.confirm();

        expect(t.faceOpened()).toBeTrue();
        expect(t.vault.password).toBe(PASSWORD);
        expect(t.changeTrustline).not.toHaveBeenCalled();
        expect(t.flow.pending?.code).toBe("USDC");

        // Face screen approves the pending request; the user comes back and presses Confirm.
        expect(t.signingAuth.approvePending()).toBeTrue();
        await t.c.confirm();

        expect(t.changeTrustline).toHaveBeenCalledTimes(1);

        // The approval was single use.
        t.c.startAdd({ code: "USDC", issuer: USDC_ISSUER });
        await t.c.confirm();
        expect(t.changeTrustline).toHaveBeenCalledTimes(1);
    });

    it("face-only wallet: face on every change, never the window", async () => {
        const t = setup("faceonly", true);

        t.c.startAdd({ code: "USDC", issuer: USDC_ISSUER });
        await t.c.confirm();

        expect(t.faceOpened()).toBeTrue();
        expect(t.vault.password).toBe(FACE_ONLY_PASSPHRASE);
        expect(t.changeTrustline).not.toHaveBeenCalled();

        t.approveFace();
        await t.c.confirm();

        expect(t.changeTrustline).toHaveBeenCalledTimes(1);
        expect(t.decryptMessage.calls.mostRecent().args[2]).toBe(FACE_ONLY_PASSPHRASE);
    });

    it("a face approval for another asset or for add instead of remove does not sign", async () => {
        const t = setup("faceonly", true);

        t.c.startAdd({ code: "EURC", issuer: EURC_ISSUER });
        t.approveFace();

        t.c.startAdd({ code: "USDC", issuer: USDC_ISSUER });
        await t.c.confirm();
        expect(t.changeTrustline).not.toHaveBeenCalled();

        expect(t.c._signingScope()).toContain("usdc:");
        expect(t.c._signingScope()).toContain("|add");
    });

    it("cancel revokes the approval and forgets the pending change", async () => {
        const t = setup("faceonly", true);

        t.c.startAdd({ code: "USDC", issuer: USDC_ISSUER });
        t.approveFace();
        t.c.cancelPending();

        expect(t.c.pending).toBeNull();
        expect(t.flow.pending).toBeNull();
        expect(t.signingAuth.has(`stellar|changetrust|qa.zelf|${ADDRESS}|USDC:${USDC_ISSUER}|add`.toLowerCase())).toBeFalse();
    });

    it("does not start a change the account cannot pay for or that is invalid", () => {
        const t = setup("password", true);

        t.c.overview = { ...t.c.overview!, nativeBalanceXlm: 1.5 };
        t.c.startAdd({ code: "USDC", issuer: USDC_ISSUER });
        expect(t.c.pending).toBeNull();

        t.c.overview = { ...t.c.overview!, nativeBalanceXlm: 5, accountExists: false };
        t.c.startAdd({ code: "USDC", issuer: USDC_ISSUER });
        expect(t.c.pending).toBeNull();

        t.c.overview = { ...t.c.overview!, accountExists: true };
        t.c.startAdd({ code: "USDC", issuer: ADDRESS });
        expect(t.c.pending).toBeNull();

        t.c.startRemove({ code: "USDC", issuer: USDC_ISSUER, balance: "3", limit: "1", buyingLiabilities: "0" });
        expect(t.c.pending).toBeNull();

        t.c.startRemove({ code: "USDC", issuer: USDC_ISSUER, balance: "0.0000000", limit: "1", buyingLiabilities: "0" });
        expect(t.c.pending?.action).toBe("remove");
    });

    it("returning from the face step restores the pending change; opening from another screen starts clean", async () => {
        const t = setup("password", false);

        t.flow.pending = { code: "USDC", issuer: USDC_ISSUER, action: "add" };
        await t.c.ngOnInit();
        expect(t.c.pending?.code).toBe("USDC");
        t.c.ngOnDestroy();

        const fresh = setup("password", false);
        (fresh.c as any)._activatedRoute = { snapshot: { queryParams: { from: "receive" } } };
        fresh.flow.pending = { code: "USDC", issuer: USDC_ISSUER, action: "add" };
        await fresh.c.ngOnInit();
        expect(fresh.c.pending).toBeNull();
        expect(fresh.flow.backTo).toBe("/receive/qr/stellar");
        fresh.c.ngOnDestroy();
    });
});
