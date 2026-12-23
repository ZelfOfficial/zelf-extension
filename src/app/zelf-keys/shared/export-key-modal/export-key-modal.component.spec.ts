import { of } from "rxjs";

import { DecryptGroupResult, PASSWORD_EXPORT_GROUP_SIZE, PLAN_ITEM_LOCKED } from "../../../services/vault-export.service";
import { ExportKeyModalComponent, ExportKeyModalData } from "./export-key-modal.component";

/** Export flow: one face capture per group of passwords (the server accepts each capture once). */
describe("ExportKeyModalComponent groups", () => {
    let faces: number;
    let groupResults: Array<DecryptGroupResult | Error>;
    let vaultExport: jasmine.SpyObj<any>;
    let httpWrapper: jasmine.SpyObj<any>;
    let bottomSheet: jasmine.SpyObj<any>;

    const items = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, zelfProof: `proof-${i}` }));

    const credentials = (count: number, from = 0) =>
        Array.from({ length: count }, (_, i) => ({ title: `site${from + i}`, password: `secret-${from + i}` }));

    const create = (data: Partial<ExportKeyModalData>) => {
        const errorService = {
            resolveErrorKey: (error: any) => error?.error?.code || "unknown_error",
            isLivenessError: () => false,
        };
        const transloco = {
            translate: (key: string, params?: Record<string, unknown>) =>
                key.startsWith("errors.") ? `translated:${key}` : params ? `${key}:${JSON.stringify(params)}` : key,
        };

        return new ExportKeyModalComponent(
            { mode: "vault", items: [], ...data } as ExportKeyModalData,
            { close: jasmine.createSpy("close") } as any,
            bottomSheet,
            { detectChanges: () => undefined } as any,
            httpWrapper,
            errorService as any,
            transloco as any,
            vaultExport
        );
    };

    /** Runs the face step; the bottom sheet answers with a new capture each time. */
    const unlock = async (component: ExportKeyModalComponent) => {
        const done = new Promise<void>((resolve) => {
            bottomSheet.open.and.callFake(() => {
                faces += 1;
                const face = `face-${faces}`;
                return {
                    afterDismissed: () => ({
                        subscribe: async (handler: (result: unknown) => Promise<void>) => {
                            await handler({ faceBase64: face });
                            resolve();
                        },
                    }),
                };
            });
        });
        await component.onStartUnlock();
        await done;
    };

    beforeEach(() => {
        faces = 0;
        groupResults = [];
        vaultExport = jasmine.createSpyObj("VaultExportService", ["decryptPasswordGroup", "exportToString"], { formatOptions: [] });
        vaultExport.exportToString.and.returnValue("csv");
        vaultExport.decryptPasswordGroup.and.callFake(async () => {
            const next = groupResults.shift();
            if (next instanceof Error) throw next;
            return next;
        });
        httpWrapper = jasmine.createSpyObj("HttpWrapperService", ["encryptMessage"]);
        httpWrapper.encryptMessage.and.resolveTo("sealed-master");
        bottomSheet = jasmine.createSpyObj("MatBottomSheet", ["open"]);
        bottomSheet.open.and.returnValue({ afterDismissed: () => of(undefined) });
    });

    it("asks for a new face for each group and sends the master password typed once", async () => {
        const component = create({ items: items(120), hasMasterPassword: true });
        groupResults = [
            { succeeded: credentials(50), failed: [], processed: 50 },
            { succeeded: credentials(49, 50), failed: [{ item: {}, error: "Decryption failed" }], processed: 50 },
            { succeeded: credentials(20, 100), failed: [], processed: 20 },
        ];

        expect(component.isGrouped).toBeTrue();
        expect([component.groupFrom, component.groupTo]).toEqual([1, PASSWORD_EXPORT_GROUP_SIZE]);

        component.masterPassword = "master";
        await unlock(component);

        expect(component.state).toBe("locked");
        expect(component.isFollowUpGroup).toBeTrue();
        expect(component.needsMasterPassword).toBeFalse();
        expect(component.masterPassword).toBe("");
        expect([component.groupFrom, component.groupTo]).toEqual([51, 100]);

        await unlock(component);
        expect([component.groupFrom, component.groupTo]).toEqual([101, 120]);

        await unlock(component);

        expect(component.state).toBe("ready");
        expect(component.decryptedCredentials.length).toBe(119);
        expect(component.failedCount).toBe(1);
        expect(httpWrapper.encryptMessage).toHaveBeenCalledTimes(1);

        const calls = vaultExport.decryptPasswordGroup.calls.allArgs();
        expect(calls.map(([rows, face, sealed, , position]: any[]) => [rows.length, face, sealed, position.offset])).toEqual([
            [120, "face-1", "sealed-master", 0],
            [70, "face-2", "sealed-master", 50],
            [20, "face-3", "sealed-master", 100],
        ]);
    });

    it("finishes after one face when the server falls back and handles every row", async () => {
        const component = create({ items: items(70) });
        groupResults = [{ succeeded: credentials(1), failed: [], processed: 70 }];

        await unlock(component);

        expect(component.state).toBe("ready");
        expect(bottomSheet.open).toHaveBeenCalledTimes(1);
    });

    it("keeps the group and asks for the face and password again when the request fails", async () => {
        const component = create({ items: items(60), hasMasterPassword: true });
        groupResults = [Object.assign(new Error("refused"), { error: { code: "ERR_INVALID_PASSWORD" } })];

        component.masterPassword = "wrong";
        await unlock(component);

        expect(component.state).toBe("locked");
        expect(component.nextIndex).toBe(0);
        expect(component.needsMasterPassword).toBeTrue();
        expect(component.groupError).toBe("translated:errors.ERR_INVALID_PASSWORD");
        expect(component.decryptedCredentials).toEqual([]);
    });

    it("can export what is ready and leave the other groups out", async () => {
        const component = create({ items: items(120) });
        groupResults = [{ succeeded: credentials(50), failed: [], processed: 50 }];

        await unlock(component);
        component.onExportReady();

        expect(component.state).toBe("ready");
        expect(component.skippedCount).toBe(70);
        expect(component.decryptedCredentials.length).toBe(50);
    });

    it("counts rows locked by the plan apart from the ones that failed", async () => {
        const component = create({ items: items(3) });
        groupResults = [
            {
                succeeded: credentials(1),
                failed: [
                    { item: {}, error: PLAN_ITEM_LOCKED },
                    { item: {}, error: "proof_load_failed" },
                ],
                processed: 3,
            },
        ];

        await unlock(component);

        expect(component.lockedCount).toBe(1);
        expect(component.failedCount).toBe(1);
        expect(component.isGrouped).toBeFalse();
    });

    it("does not ask for the face without the master password when the wallet has one", async () => {
        const component = create({ items: items(2), hasMasterPassword: true });

        await component.onStartUnlock();

        expect(bottomSheet.open).not.toHaveBeenCalled();
        expect(httpWrapper.encryptMessage).not.toHaveBeenCalled();
    });
});
