import { of, Subject } from "rxjs";

import { ZOTP } from "app/models/zotp.model";

import { ZelfAuthenticatorComponent } from "./zelf-authenticator.component";

describe("ZelfAuthenticatorComponent", () => {
    function zotp(id: string, issuer: string = "Stripe"): ZOTP {
        return { id, name: `${id}@zelf`, issuer, createdAt: 1, updatedAt: 1 };
    }

    function setup(load: () => Promise<ZOTP[]>, extras: { dialog?: any; importContext?: any; transloco?: any; snackBar?: any } = {}) {
        const walletChanges = new Subject<any>();
        const zotps$ = new Subject<ZOTP[] | null>();
        const listLoading$ = new Subject<boolean>();
        const service = {
            zotps$: zotps$.asObservable(),
            listLoading$: listLoading$.asObservable(),
            listLoading: false,
            currentList: null as ZOTP[] | null,
            loadZOTPsFromBackend: jasmine.createSpy("loadZOTPsFromBackend").and.callFake(load),
            clearCache: jasmine.createSpy("clearCache"),
            ensureZotpProof: jasmine.createSpy("ensureZotpProof").and.callFake(async (item: ZOTP) => ({
                ...item,
                zelfProof: "proof-123",
            })),
            retrieveZOTPSecretWithParams: jasmine
                .createSpy("retrieveZOTPSecretWithParams")
                .and.callFake(async (item: ZOTP) => ({
                    secret: "JBSWY3DPEHPK3PXP",
                    zotp: item,
                })),
        };
        const totpService = {
            generate: jasmine.createSpy("generate").and.resolveTo("654321"),
        };
        const component = new ZelfAuthenticatorComponent(
            { snapshot: { queryParams: {} }, queryParams: of({}) } as any,
            {} as any,
            { detectChanges() {} } as any,
            { onWalletChanged$: walletChanges.asObservable() } as any,
            { navigate: jasmine.createSpy("navigate") } as any,
            { setCurrentZotp: jasmine.createSpy("setCurrentZotp") } as any,
            service as any,
            extras.dialog,
            undefined,
            extras.snackBar,
            totpService as any,
            extras.transloco,
            extras.importContext
        );

        return { component, service, totpService, zotps$, listLoading$ };
    }

    it("shows the loading state and hides the empty state until the list resolves empty", async () => {
        let resolveLoad: (items: ZOTP[]) => void = () => undefined;
        const { component } = setup(() => new Promise((resolve) => (resolveLoad = resolve)));

        const pending = component.ngOnInit();

        expect(component.showLoadingState).toBeTrue();
        expect(component.showEmptyState).toBeFalse();
        expect(component.showFab).toBeFalse();

        resolveLoad([]);
        await pending;

        expect(component.showLoadingState).toBeFalse();
        expect(component.showEmptyState).toBeTrue();
        expect(component.showFab).toBeTrue();
    });

    it("shows saved 2FAs and not the empty state when the list returns items", async () => {
        const items = [zotp("1"), zotp("2"), zotp("3")];
        const { component } = setup(async () => items);

        await component.ngOnInit();

        expect(component.showLoadingState).toBeFalse();
        expect(component.showEmptyState).toBeFalse();
        expect(component.zotps.length).toBe(3);
        expect(component.filteredZotps.length).toBe(3);
    });

    it("uses issuer as primary display title when present and masks locked codes as ••••••••", async () => {
        const itemWithIssuer = zotp("miguel", "GitHub");
        const itemWithoutIssuer = zotp("miguel", "");
        const { component } = setup(async () => [itemWithIssuer, itemWithoutIssuer]);

        await component.ngOnInit();

        expect(component.getDisplayTitle(itemWithIssuer)).toBe("GitHub");
        expect(component.hasIssuer(itemWithIssuer)).toBeTrue();
        expect(component.getItemMark(itemWithIssuer)).toBe("G");
        expect(component.getDisplayCode(itemWithIssuer)).toBe("••••••••");

        expect(component.getDisplayTitle(itemWithoutIssuer)).toBe("miguel@zelf");
        expect(component.hasIssuer(itemWithoutIssuer)).toBeFalse();
        expect(component.getItemMark(itemWithoutIssuer)).toBe("M");
    });

    it("unlocks all shown codes via Show codes and hides them via Hide codes", async () => {
        const items = [zotp("1", "GitHub"), zotp("2", "Google")];
        const { component } = setup(async () => items);

        await component.ngOnInit();
        expect(component.allShownCodesRevealed).toBeFalse();

        await component.onToggleAllCodes();
        expect(component.showBiometrics).toBeTrue();

        await component.onBiometricsScanned("encrypted-face");
        expect(component.allShownCodesRevealed).toBeTrue();
        expect(component.getDisplayCode(items[0])).toBe("654 321");
        expect(component.getDisplayCode(items[1])).toBe("654 321");

        await component.onToggleAllCodes();
        expect(component.allShownCodesRevealed).toBeFalse();
        expect(component.getDisplayCode(items[0])).toBe("••••••••");
    });

    describe("Importar tokens y Exportar (#190)", () => {
        it("offers Exportar only once the list has 2FA", async () => {
            const empty = setup(async () => []);
            await empty.component.ngOnInit();
            expect(empty.component.canExport).toBeFalse();

            const full = setup(async () => [zotp("1")]);
            await full.component.ngOnInit();
            expect(full.component.canExport).toBeTrue();
        });

        it("passes issuer + account keys and the fingerprints of open codes to the import screen", async () => {
            const importContext = { set: jasmine.createSpy("set") };
            const items = [zotp("1", "GitHub"), zotp("2", "")];
            const { component, service } = setup(async () => items, { importContext });

            await component.ngOnInit();
            // Only the first code is open.
            await (component as any)._startUnlockFlow([items[0]], "reveal");
            await component.onBiometricsScanned("face");
            expect(service.retrieveZOTPSecretWithParams).toHaveBeenCalledTimes(1);

            await component.onImportTokens();

            const existing = importContext.set.calls.mostRecent().args[0];
            expect(existing.accountKeys).toEqual(["github\u00001@zelf", "unknown\u00002@zelf"]);
            expect(existing.secretFingerprints.length).toBe(1);
            expect(existing.secretFingerprints[0]).toMatch(/^[0-9a-f]{64}$/);
            expect(JSON.stringify(existing)).not.toContain("JBSWY3DPEHPK3PXP");
            expect((component as any)._router.navigate).toHaveBeenCalledWith(["/zelf-authenticator/import"], jasmine.anything());
        });

        it("Exportar opens the locked codes with one face capture and leaves out the ones that fail", async () => {
            const dialog = { open: jasmine.createSpy("open") };
            const items = [zotp("1", "GitHub"), zotp("2", "Google")];
            const { component, service } = setup(async () => items, { dialog });

            service.retrieveZOTPSecretWithParams.and.callFake(async (item: ZOTP) => {
                if (item.id === "2") throw { status: 500, error: { code: "ERR_ZOTP_RETRIEVE" } };
                return { secret: "JBSWY3DPEHPK3PXP", zotp: item };
            });

            await component.ngOnInit();
            component.searchControl.setValue("git");
            await component.onExportBackup();

            expect(component.searchControl.value).toBe("");
            expect(component.showBiometrics).toBeTrue();

            await component.onBiometricsScanned("face");

            expect(service.retrieveZOTPSecretWithParams).toHaveBeenCalledTimes(2);
            expect(dialog.open).toHaveBeenCalledTimes(1);
            const data = dialog.open.calls.mostRecent().args[1].data;
            expect(data.tokens).toEqual([{ issuer: "GitHub", account: "1@zelf", secret: "JBSWY3DPEHPK3PXP" }]);
            expect(data.leftOut).toBe(1);
        });

        it("Exportar goes straight to the backup when every code is already open", async () => {
            const dialog = { open: jasmine.createSpy("open") };
            const items = [zotp("1", "GitHub")];
            const { component, service } = setup(async () => items, { dialog });

            await component.ngOnInit();
            await component.onToggleAllCodes();
            await component.onBiometricsScanned("face");
            service.retrieveZOTPSecretWithParams.calls.reset();

            await component.onExportBackup();

            expect(service.retrieveZOTPSecretWithParams).not.toHaveBeenCalled();
            expect(dialog.open.calls.mostRecent().args[1].data.leftOut).toBe(0);
        });

        it("Exportar still asks for the Zelf ID password when a code needs it", async () => {
            const dialog = { open: jasmine.createSpy("open") };
            const items = [zotp("1", "GitHub")];
            const { component, service } = setup(async () => items, { dialog });

            service.retrieveZOTPSecretWithParams.and.rejectWith({ status: 409, error: { code: "ERR_PASSWORD_REQUIRED" } });

            await component.ngOnInit();
            await component.onExportBackup();
            await component.onBiometricsScanned("face");

            expect(component.awaitingUnlockPassword).toBeTrue();
            expect(dialog.open).not.toHaveBeenCalled();
        });
    });
});
