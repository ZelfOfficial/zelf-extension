import { Location } from "@angular/common";
import { Router } from "@angular/router";
import { TranslocoService } from "@jsverse/transloco";
import { Buffer } from "buffer";

import { SecurityZelfidBiometricsComponent } from "app/security-zelfid-biometrics/security-zelfid-biometrics";
import { TagModel } from "app/tags.service";
import { ZelfIdsService } from "app/zelf-ids.service";
import { resolveImportQrRoute, zelfProofFromQrBytes } from "./import-qr.util";
import { WelcomeZelfidImportQrComponent } from "./welcome-zelfid-import-qr";

const QR_ETH = "0x00000000000000000000000000000000000000aa";
const OTHER_ETH = "0x00000000000000000000000000000000000000bb";

describe("#42 import QR onto a new name", () => {
    describe("resolveImportQrRoute", () => {
        it("links the QR to the new name when its old name is free again", () => {
            expect(resolveImportQrRoute(QR_ETH, null)).toBe("link");
            expect(resolveImportQrRoute(QR_ETH, { available: true })).toBe("link");
        });

        it("links the QR to the new name when someone else holds the old name now", () => {
            expect(resolveImportQrRoute(QR_ETH, { publicData: { ethAddress: OTHER_ETH } })).toBe("link");
        });

        it("signs in when the same wallet still holds the old name and it is active", () => {
            expect(resolveImportQrRoute(QR_ETH, { publicData: { ethAddress: QR_ETH.toUpperCase().replace("0X", "0x") } })).toBe("registered");
        });

        it("renews when the same wallet holds the old name in grace or expired", () => {
            expect(resolveImportQrRoute(QR_ETH, { publicData: { ethAddress: QR_ETH, isInGracePeriod: true } })).toBe("grace");
            expect(resolveImportQrRoute(QR_ETH, { publicData: { ethAddress: QR_ETH, isExpired: true } })).toBe("grace");
        });

        it("reads expiry from expiresAt (UTC without offset), as the API sends it", () => {
            const now = new Date("2026-12-10T12:00:00Z");
            const record = (expiresAt: string) => ({ publicData: { ethAddress: QR_ETH, expiresAt } });

            expect(resolveImportQrRoute(QR_ETH, record("2026-12-01 00:00:00"), now)).toBe("grace");
            expect(resolveImportQrRoute(QR_ETH, record("2027-12-01 00:00:00"), now)).toBe("registered");
            expect(resolveImportQrRoute(QR_ETH, record("not a date"), now)).toBe("registered");
        });
    });

    it("encodes the QR bytes as the Find page does (hex → base64)", () => {
        const bytes = new Uint8ClampedArray([0, 15, 16, 255, 128, 7]);
        const hex = Array.from(bytes, (byte) => ("0" + (byte & 0xff).toString(16)).slice(-2)).join("");

        expect(zelfProofFromQrBytes(bytes)).toBe(Buffer.from(hex, "hex").toString("base64"));
        expect(zelfProofFromQrBytes(null)).toBe("");
    });

    describe("WelcomeZelfidImportQrComponent", () => {
        let service: jasmine.SpyObj<ZelfIdsService>;
        let router: jasmine.SpyObj<Router>;
        let component: WelcomeZelfidImportQrComponent;

        const preview = (ethAddress = QR_ETH) => ({
            data: {
                tagName: "brad",
                domain: "zelf",
                preview: { publicData: { ethAddress, tagName: "brad", domain: "zelf", hasPassword: "true" } },
            },
        });

        beforeEach(async () => {
            service = jasmine.createSpyObj<ZelfIdsService>("ZelfIdsService", [
                "getNewTagName",
                "getDomain",
                "previewZelfProof",
                "previewZelfIdQr",
                "searchTag",
                "createTagModelFromSearchResponse",
                "setTagName",
                "setTagNameObject",
                "setZelfProof",
                "setTagResponse",
                "setNewTagName",
                "setDomain",
                "setFlow",
            ]);
            service.getNewTagName.and.resolveTo("bradnew");
            service.getDomain.and.resolveTo("zelf");
            service.createTagModelFromSearchResponse.and.callFake((response: any) => new TagModel(response.tagObject));
            router = jasmine.createSpyObj<Router>("Router", ["navigate"]);
            const transloco = jasmine.createSpyObj<TranslocoService>("TranslocoService", ["translate"]);
            transloco.translate.and.callFake(((key: string) => key) as any);

            component = new WelcomeZelfidImportQrComponent({ back: () => {} } as Location, router, transloco, service);
            await component.ngOnInit();
        });

        it("reads the QR, finds the old name free and links its wallet to the chosen name", async () => {
            spyOn(component, "decodeImage").and.resolveTo("proof-b64");
            service.previewZelfProof.and.resolveTo(preview());
            (service.searchTag.and as any).resolveTo({ data: { available: true } });

            await component.processImage("data:image/png;base64,AAAA");

            expect(service.previewZelfProof).toHaveBeenCalledWith({ zelfProof: "proof-b64", os: "DESKTOP" });
            expect(service.searchTag).toHaveBeenCalledWith({ tagName: "brad", domain: "zelf", os: "DESKTOP" });
            expect(component.step).toBe("confirm");
            expect(component.oldFullName).toBe("brad.zelf");
            expect(component.newFullName).toBe("bradnew.zelf");

            await component.linkToNewName();

            expect(service.setZelfProof).toHaveBeenCalledWith("proof-b64");
            expect(service.setTagName).toHaveBeenCalledWith("brad");
            expect((service.setTagNameObject.calls.mostRecent().args[0] as TagModel).publicData?.hasPassword).toBe("true");
            expect(service.setNewTagName).toHaveBeenCalledWith("bradnew");
            expect(service.setDomain).toHaveBeenCalledWith("zelf");
            expect(service.setFlow).toHaveBeenCalledWith("recover");
            expect(router.navigate).toHaveBeenCalledWith(["/security-zelfid/password"], { queryParams: { return: "/welcome-zelfid/import-qr" } });
        });

        it("asks the backend to read the image when jsQR can't", async () => {
            spyOn(component, "decodeImage").and.resolveTo("");
            service.previewZelfIdQr.and.resolveTo({ data: { ...preview().data, zelfProof: "proof-from-api" } });
            (service.searchTag.and as any).resolveTo({ data: { available: true } });

            await component.processImage("data:image/png;base64,BBBB");

            expect(service.previewZelfIdQr).toHaveBeenCalledWith({ zelfProofQRCode: "data:image/png;base64,BBBB", os: "DESKTOP" });
            expect(component.zelfProof).toBe("proof-from-api");
            expect(component.step).toBe("confirm");
        });

        it("links the QR when someone else holds the old name now", async () => {
            spyOn(component, "decodeImage").and.resolveTo("proof-b64");
            service.previewZelfProof.and.resolveTo(preview());
            (service.searchTag.and as any).resolveTo({ data: { available: false, tagObject: { publicData: { ethAddress: OTHER_ETH } } } });

            await component.processImage("data:image/png;base64,AAAA");

            expect(component.step).toBe("confirm");
            expect(component.route).toBe("link");
        });

        it("sends the person to sign in when the QR's Zelf ID is still active", async () => {
            spyOn(component, "decodeImage").and.resolveTo("proof-b64");
            service.previewZelfProof.and.resolveTo(preview());
            (service.searchTag.and as any).resolveTo({ data: { available: false, tagObject: { publicData: { ethAddress: QR_ETH, tagName: "brad" } } } });

            await component.processImage("data:image/png;base64,AAAA");

            expect(component.step).toBe("existing");
            expect(component.route).toBe("registered");

            await component.linkToNewName();
            expect(service.setFlow).not.toHaveBeenCalled();

            await component.openExisting();
            expect(service.setFlow).toHaveBeenCalledWith("unlock");
            expect(router.navigate).toHaveBeenCalledWith(["/welcome-zelfid/registered"]);
        });

        it("sends the person to renew when the QR's Zelf ID expired but is still theirs", async () => {
            spyOn(component, "decodeImage").and.resolveTo("proof-b64");
            service.previewZelfProof.and.resolveTo(preview());
            (service.searchTag.and as any).resolveTo({ data: { available: false, tagObject: { publicData: { ethAddress: QR_ETH, expiresAt: "2025-01-01 00:00:00" } } } });

            await component.processImage("data:image/png;base64,AAAA");
            await component.openExisting();

            expect(component.route).toBe("grace");
            expect(router.navigate).toHaveBeenCalledWith(["/welcome-zelfid/grace"]);
        });

        it("shows the incorrect QR error when the image has no Zelf ID", async () => {
            spyOn(component, "decodeImage").and.resolveTo("");
            service.previewZelfIdQr.and.resolveTo({ data: null });

            await component.processImage("data:image/png;base64,CCCC");

            expect(component.errorTitle).toBe("errors.incorrect_zelf_proof_title");
            expect(component.step).toBe("upload");
            expect(service.searchTag).not.toHaveBeenCalled();
        });

        it("goes back to the claim page without a chosen name", async () => {
            service.getNewTagName.and.resolveTo("");
            await component.ngOnInit();

            expect(router.navigate).toHaveBeenCalledWith(["/welcome-zelfid/claim"]);
        });
    });

    describe("lease-recovery answer without a new record", () => {
        it("shows an error instead of switching to an empty wallet", async () => {
            const fake: any = {
                zelfProof: "proof-b64",
                newTagName: "bradnew",
                _zelfIdsService: {
                    leaseRecovery: jasmine
                        .createSpy("leaseRecovery")
                        .and.resolveTo({ data: { publicData: { tagName: "brad" }, message: "Zelf Proof found and is being used by another tag" } }),
                },
                _chromeService: { removeItem: jasmine.createSpy("removeItem").and.resolveTo() },
                _walletService: { switchWallet: jasmine.createSpy("switchWallet").and.resolveTo() },
                onBiometricsFailed: jasmine.createSpy("onBiometricsFailed"),
            };

            await (SecurityZelfidBiometricsComponent.prototype as any)._tagLeaseRecovery.call(fake, { faceBase64: "face" });
            await new Promise((resolve) => setTimeout(resolve));

            expect(fake._zelfIdsService.leaseRecovery).toHaveBeenCalledWith(jasmine.objectContaining({ zelfProof: "proof-b64", newTagName: "bradnew" }));
            expect(fake.onBiometricsFailed).toHaveBeenCalledWith({ status: 409, error: { code: "ERR_ZELF_PROOF_IN_USE" } });
            expect(fake._walletService.switchWallet).not.toHaveBeenCalled();
            expect(fake._chromeService.removeItem).not.toHaveBeenCalled();
        });
    });
});
