import { ZotpImportComponent } from "./zotp-import.component";
import { buildZotpBackup } from "../zotp-backup.util";
import { runZotpImportBatch, zotpImportAccountLine } from "../zotp-import-batch.util";
import { ZOTP_IMPORT_SOURCES, ZotpImportAccount } from "../zotp-import-parser.util";
import { zotpAccountKey } from "../zotp-import-review.util";

/** Test secrets only (RFC 6238 / Google Authenticator examples). */
const GITHUB = "JBSWY3DPEHPK3PXP";
const GOOGLE = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const SLACK = "KRSXG5CTMVRXEZLU";

function aegisFile(entries: { issuer: string; name: string; secret: string; algo?: string; digits?: number }[]): string {
    return JSON.stringify({
        version: 1,
        header: { slots: null, params: null },
        db: {
            version: 2,
            entries: entries.map((entry) => ({
                type: "totp",
                name: entry.name,
                issuer: entry.issuer,
                info: { secret: entry.secret, algo: entry.algo ?? "SHA1", digits: entry.digits ?? 6, period: 30 },
            })),
        },
    });
}

function file(content: string, name = "export.json"): File {
    return new File([content], name, { type: "application/json" });
}

function account(issuer: string, name: string, secret: string): ZotpImportAccount {
    return { issuer, name, secret, algorithm: "SHA1", digits: 6, period: 30, type: "totp" };
}

describe("ZotpImportComponent (#190)", () => {
    function setup(options: { hasPassword?: boolean; existing?: { secretFingerprints: string[]; accountKeys: string[] }; cached?: any[] } = {}) {
        const zotpService = {
            getAllZOTPs: jasmine.createSpy("getAllZOTPs").and.resolveTo(options.cached ?? []),
            generateId: jasmine.createSpy("generateId").and.callFake(() => `id-${Math.random()}`),
            storeZOTPToZelfKeys: jasmine.createSpy("storeZOTPToZelfKeys").and.callFake(async (zotp: any) => zotp),
        };
        const planLimits = {
            ensureCanAdd: jasmine.createSpy("ensureCanAdd").and.resolveTo(true),
            recoverFromSaveError: jasmine.createSpy("recoverFromSaveError").and.resolveTo("cancelled"),
        };
        const http = { encryptMessage: jasmine.createSpy("encryptMessage").and.resolveTo("pgp-password") };
        const router = { navigate: jasmine.createSpy("navigate").and.resolveTo(true) };
        const snackBar = { open: jasmine.createSpy("open") };
        const transloco = {
            translate: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
        };
        const wallet = { getCurrentWallet: jasmine.createSpy("getCurrentWallet").and.resolveTo({ hasPassword: !!options.hasPassword, fullTagName: "qa.zelf" }) };
        const tags = { getZelfProof: jasmine.createSpy("getZelfProof").and.resolveTo("wallet-proof") };
        const context = { take: () => options.existing ?? { secretFingerprints: [], accountKeys: [] } };

        const component = new ZotpImportComponent(
            { detectChanges() {} } as any,
            http as any,
            context as any,
            planLimits as any,
            router as any,
            snackBar as any,
            tags as any,
            transloco as any,
            wallet as any,
            zotpService as any
        );

        return { component, zotpService, planLimits, http, router };
    }

    const aegis = ZOTP_IMPORT_SOURCES.find((s) => s.id === "aegis")!;
    const twofas = ZOTP_IMPORT_SOURCES.find((s) => s.id === "twofas")!;

    it("reads an Aegis file into the confirmation, with the accounts 2FA cannot store left out", async () => {
        const { component } = setup();
        await component.ngOnInit();

        component.onSelectSource(aegis);
        await component.onFileDropped([
            file(
                aegisFile([
                    { issuer: "GitHub", name: "zelf-qa", secret: GITHUB },
                    { issuer: "Bank", name: "me", secret: SLACK, digits: 8 },
                ])
            ),
        ] as any);

        expect(component.step).toBe("confirm");
        expect(component.confirmIntroKey).toBe("zotp.transfer.confirm_file");
        expect(component.confirmAccounts.map(zotpImportAccountLine)).toEqual(["GitHub (zelf-qa)"]);
        expect(component.confirmNotes).toEqual(['zotp.transfer.unsupported {"count":1}']);
    });

    it("leaves out what is already in 2FA (same issuer + account, or the same secret) and says so", async () => {
        const { component } = setup({ existing: { secretFingerprints: [], accountKeys: [zotpAccountKey("GitHub", "ZELF-QA")] } });
        await component.ngOnInit();

        component.onSelectSource(aegis);
        await component.onFileDropped([
            file(
                aegisFile([
                    { issuer: "GitHub", name: "zelf-qa", secret: GITHUB },
                    { issuer: "Google", name: "qa@zelf.world", secret: GOOGLE },
                    { issuer: "Google", name: "copy", secret: GOOGLE },
                ])
            ),
        ] as any);

        expect(component.confirmAccounts.map((a) => a.name)).toEqual(["qa@zelf.world"]);
        expect(component.confirmNotes).toEqual(['zotp.transfer.already_in_2fa_one {"count":1}']);
    });

    it("also catches names from the cached list when it opens without the list", async () => {
        const { component } = setup({ cached: [{ id: "1", name: "zelf-qa", issuer: "GitHub" }] });
        await component.ngOnInit();

        component.onSelectSource(aegis);
        await component.onFileDropped([file(aegisFile([{ issuer: "GitHub", name: "zelf-qa", secret: GITHUB }]))] as any);

        expect(component.step).toBe("instructions");
        expect(component.notice?.message).toContain("zotp.transfer.nothing_new");
    });

    it("asks for the password of a protected Zelf/2FAS backup and keeps asking while it is wrong", async () => {
        const { component } = setup();
        await component.ngOnInit();

        const backup = await buildZotpBackup([{ issuer: "GitHub", account: "zelf-qa", secret: GITHUB }], {
            updatedAt: 1,
            appVersionCode: 1,
            appVersionName: "1",
            password: "correct horse",
        });

        component.onSelectSource(twofas);
        await component.onFileDropped([file(backup, "zelf-2fa-backup.2fas")] as any);
        expect(component.backupPrompt).not.toBeNull();

        component.backupPassword = "wrong horse";
        await component.onSubmitBackupPassword();
        expect(component.backupPasswordWrong).toBeTrue();
        expect(component.step).toBe("instructions");

        component.backupPassword = "correct horse";
        await component.onSubmitBackupPassword();
        expect(component.backupPrompt).toBeNull();
        expect(component.backupPassword).toBe("");
        expect(component.step).toBe("confirm");
        expect(component.confirmAccounts.map((a) => a.secret)).toEqual([GITHUB]);
    });

    it("explains an encrypted Aegis backup and an unreadable file", async () => {
        const { component } = setup();
        await component.ngOnInit();

        component.onSelectSource(aegis);
        await component.onFileDropped([file('{"header":{"slots":[{"type":1}],"params":{}},"db":"base64"}')] as any);
        expect(component.notice?.message).toBe("zotp.transfer.aegis_encrypted");

        component.onCloseNotice();
        await component.onFileDropped([file("not a 2fa export")] as any);
        expect(component.notice?.message).toBe('zotp.transfer.file_unreadable {"app":"Aegis"}');
    });

    it("refuses files over 5 MB before reading them", async () => {
        const { component } = setup();
        await component.ngOnInit();

        component.onSelectSource(aegis);
        await component.onFileDropped([{ size: 5 * 1024 * 1024 + 1, text: () => Promise.reject(new Error("read")) }] as any);

        expect(component.notice?.message).toBe("zotp.transfer.file_too_large");
    });

    it("saves every account with one face capture, face-only when the Zelf ID has no password", async () => {
        const { component, zotpService, router } = setup();
        await component.ngOnInit();

        component.onSelectSource(aegis);
        await component.onFileDropped([
            file(
                aegisFile([
                    { issuer: "GitHub", name: "zelf-qa", secret: GITHUB },
                    { issuer: "", name: "qa@zelf.world", secret: GOOGLE },
                ])
            ),
        ] as any);
        await component.onConfirmImport();
        expect(component.step).toBe("biometrics");

        await component.onBiometricsScanned("face-1");

        expect(zotpService.storeZOTPToZelfKeys).toHaveBeenCalledTimes(2);
        const [first, face, password, protection] = zotpService.storeZOTPToZelfKeys.calls.argsFor(0);
        expect(first).toEqual(jasmine.objectContaining({ name: "zelf-qa", issuer: "GitHub", secret: GITHUB, zelfProof: "wallet-proof" }));
        expect(face).toBe("face-1");
        expect(password).toBe("");
        expect(protection).toBe("face");
        expect(zotpService.storeZOTPToZelfKeys.calls.argsFor(1)[0].issuer).toBeUndefined();

        // Same capture, same importId: otherwise the API takes the second account as a replay (#209).
        const importIds = zotpService.storeZOTPToZelfKeys.calls.allArgs().map((args: any[]) => args[4]);
        expect(importIds[0]).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
        expect(importIds[1]).toBe(importIds[0]);

        expect(component.step).toBe("result");
        expect(component.resultLines).toEqual(['zotp.transfer.result {"done":2,"total":2}']);
        expect(component.canRetry).toBeFalse();

        component.onDone();
        expect(router.navigate).toHaveBeenCalledWith(["/zelf-authenticator"], jasmine.anything());
    });

    it("asks for the Zelf ID password first and saves with Face + password", async () => {
        const { component, zotpService, http } = setup({ hasPassword: true });
        await component.ngOnInit();

        component.onSelectSource(aegis);
        await component.onFileDropped([file(aegisFile([{ issuer: "GitHub", name: "zelf-qa", secret: GITHUB }]))] as any);

        expect(component.canConfirm).toBeFalse();
        component.masterPassword = "  my zelf id password ";
        expect(component.canConfirm).toBeTrue();

        await component.onConfirmImport();
        expect(http.encryptMessage).toHaveBeenCalledWith("my zelf id password");

        await component.onBiometricsScanned("face-1");
        const [, , password, protection] = zotpService.storeZOTPToZelfKeys.calls.argsFor(0);
        expect(password).toBe("pgp-password");
        expect(protection).toBe("face_password");
        expect(component.masterPassword).toBe("");
    });

    it("lists the accounts that failed and sends only those again", async () => {
        const { component, zotpService } = setup();
        await component.ngOnInit();

        zotpService.storeZOTPToZelfKeys.and.callFake(async (zotp: any) => {
            if (zotp.name === "qa@zelf.world") throw { status: 500, error: { code: "ERR_STORE" } };
            return zotp;
        });

        component.onSelectSource(aegis);
        await component.onFileDropped([
            file(
                aegisFile([
                    { issuer: "GitHub", name: "zelf-qa", secret: GITHUB },
                    { issuer: "Google", name: "qa@zelf.world", secret: GOOGLE },
                ])
            ),
        ] as any);
        await component.onConfirmImport();
        await component.onBiometricsScanned("face-1");

        expect(component.resultLines[0]).toBe('zotp.transfer.result {"done":1,"total":2}');
        expect(component.resultFailed.map((a) => a.name)).toEqual(["qa@zelf.world"]);
        expect(component.canRetry).toBeTrue();

        component.onRetryFailed();
        expect(component.step).toBe("confirm");
        expect(component.confirmAccounts.map((a) => a.name)).toEqual(["qa@zelf.world"]);

        const firstImportId = zotpService.storeZOTPToZelfKeys.calls.argsFor(0)[4];
        zotpService.storeZOTPToZelfKeys.calls.reset();
        zotpService.storeZOTPToZelfKeys.and.callFake(async (zotp: any) => zotp);
        await component.onConfirmImport();
        await component.onBiometricsScanned("face-2");
        expect(zotpService.storeZOTPToZelfKeys).toHaveBeenCalledTimes(1);
        expect(zotpService.storeZOTPToZelfKeys.calls.argsFor(0)[1]).toBe("face-2");
        expect(zotpService.storeZOTPToZelfKeys.calls.argsFor(0)[4]).not.toBe(firstImportId);
    });

    it("stops at the plan limit and opens the slot sheet", async () => {
        const { component, zotpService, planLimits } = setup();
        await component.ngOnInit();

        zotpService.storeZOTPToZelfKeys.and.callFake(async (zotp: any) => {
            if (zotp.name !== "zelf-qa") throw { status: 409, error: { code: "ERR_PLAN_LIMIT_REACHED" } };
            return zotp;
        });

        component.onSelectSource(aegis);
        await component.onFileDropped([
            file(
                aegisFile([
                    { issuer: "GitHub", name: "zelf-qa", secret: GITHUB },
                    { issuer: "Google", name: "qa@zelf.world", secret: GOOGLE },
                    { issuer: "Slack", name: "team", secret: SLACK },
                ])
            ),
        ] as any);
        await component.onConfirmImport();
        await component.onBiometricsScanned("face-1");

        expect(zotpService.storeZOTPToZelfKeys).toHaveBeenCalledTimes(2);
        expect(component.resultLines).toEqual([
            'zotp.transfer.result {"done":1,"total":3}',
            'zotp.transfer.stopped_plan_limit {"count":2}',
        ]);
        expect(planLimits.recoverFromSaveError).toHaveBeenCalled();
        expect(component.canRetry).toBeFalse();
    });

    it("goes back to the password when the backend refuses it, without sending the rest", async () => {
        const { component, zotpService } = setup({ hasPassword: true });
        await component.ngOnInit();

        zotpService.storeZOTPToZelfKeys.and.rejectWith({ status: 401, error: { code: "ERR_INVALID_PASSWORD" } });

        component.onSelectSource(aegis);
        await component.onFileDropped([
            file(
                aegisFile([
                    { issuer: "GitHub", name: "zelf-qa", secret: GITHUB },
                    { issuer: "Google", name: "qa@zelf.world", secret: GOOGLE },
                ])
            ),
        ] as any);
        component.masterPassword = "wrong";
        await component.onConfirmImport();
        await component.onBiometricsScanned("face-1");

        expect(zotpService.storeZOTPToZelfKeys).toHaveBeenCalledTimes(1);
        expect(component.step).toBe("confirm");
        expect(component.confirmAccounts.length).toBe(2);
        expect(component.masterPassword).toBe("");
        expect(component.masterPasswordError).toBeTruthy();
    });

    it("does not start when the plan has no free slot", async () => {
        const { component, planLimits } = setup();
        await component.ngOnInit();
        planLimits.ensureCanAdd.and.resolveTo(false);

        component.onSelectSource(aegis);
        await component.onFileDropped([file(aegisFile([{ issuer: "GitHub", name: "zelf-qa", secret: GITHUB }]))] as any);
        await component.onConfirmImport();

        expect(component.step).toBe("confirm");
    });
});

describe("runZotpImportBatch (#190)", () => {
    const accounts = [account("A", "a", GITHUB), account("B", "b", GOOGLE), account("C", "c", SLACK)];

    it("keeps going after an ordinary failure and reports progress", async () => {
        const progress: number[] = [];
        const result = await runZotpImportBatch(
            accounts,
            async (item) => {
                if (item.name === "b") throw new Error("store failed");
            },
            { stopReason: () => null, onProgress: (done) => progress.push(done) }
        );

        expect(result.saved.map((a) => a.name)).toEqual(["a", "c"]);
        expect(result.failed.map((a) => a.name)).toEqual(["b"]);
        expect(result.notSent).toEqual([]);
        expect(result.stop).toBeNull();
        expect(progress).toEqual([1, 2, 3]);
    });

    it("stops on a reason that would fail the rest and returns what was not sent", async () => {
        const store = jasmine.createSpy("store").and.callFake(async (item: ZotpImportAccount) => {
            if (item.name === "b") throw "limit";
        });
        const result = await runZotpImportBatch(accounts, store, { stopReason: (error) => (error === "limit" ? "plan-limit" : null) });

        expect(store).toHaveBeenCalledTimes(2);
        expect(result.saved.map((a) => a.name)).toEqual(["a"]);
        expect(result.notSent.map((a) => a.name)).toEqual(["b", "c"]);
        expect(result.stop?.reason).toBe("plan-limit");
    });

    it("writes each account as Issuer (account), or the account alone", () => {
        expect(zotpImportAccountLine(account("GitHub", "zelf-qa", GITHUB))).toBe("GitHub (zelf-qa)");
        expect(zotpImportAccountLine(account(" ", "qa@zelf.world", GITHUB))).toBe("qa@zelf.world");
    });
});
