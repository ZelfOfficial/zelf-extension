import { PopoutCommunicationService } from "../../../services/popout-communication.service";
import { ZelfKeysPasswordDetailComponent } from "./zelf-keys-password-detail.component";

/** Where the face capture runs when a password is decrypted or shared (#155). */
describe("ZelfKeysPasswordDetailComponent decrypt location", () => {
    let savedChrome: unknown;
    let addListener: jasmine.Spy;
    let popoutCommunication: jasmine.SpyObj<PopoutCommunicationService>;

    function createComponent(view: { isPopout: boolean; isSidePanel: boolean }): any {
        const component: any = Object.create(ZelfKeysPasswordDetailComponent.prototype);

        component.decryptedData = null;
        component.showPopoutDecryptor = false;
        component._shareAfterDecrypt = false;
        component.zelfKeyPasswordRecord = {
            id: "p1",
            zelfProof: "zp",
            publicData: { website: "example.com", username: "henry" },
        };
        component._chromeService = { ...view, whenViewKnown: jasmine.createSpy("whenViewKnown").and.resolveTo() };
        component._popoutCommunicationService = popoutCommunication;
        component._changeDetectorRef = { detectChanges: jasmine.createSpy("detectChanges") };
        component._ensureItemProofReady = jasmine.createSpy("_ensureItemProofReady").and.resolveTo(true);
        component._openShareSheet = jasmine.createSpy("_openShareSheet");

        return component;
    }

    beforeEach(() => {
        savedChrome = (window as any).chrome;
        addListener = jasmine.createSpy("addListener");
        (window as any).chrome = { runtime: { onMessage: { addListener } } };

        popoutCommunication = jasmine.createSpyObj<PopoutCommunicationService>("PopoutCommunicationService", [
            "setDecryptionData",
            "isPopoutOpen",
            "openPopout",
            "redirectPopout",
        ]);
        popoutCommunication.isPopoutOpen.and.resolveTo(false);
        popoutCommunication.openPopout.and.resolveTo();
        popoutCommunication.redirectPopout.and.resolveTo();
    });

    afterEach(() => {
        (window as any).chrome = savedChrome;
    });

    it("captures the face in the same tab and never opens the toolbar popup", async () => {
        const component = createComponent({ isPopout: false, isSidePanel: false });

        await component.onDecryptClick();

        expect(component.showPopoutDecryptor).toBeTrue();
        expect(popoutCommunication.setDecryptionData).toHaveBeenCalledWith(jasmine.objectContaining({ requestId: "p1", zelfProof: "zp" }));
        expect(popoutCommunication.isPopoutOpen).not.toHaveBeenCalled();
        expect(popoutCommunication.openPopout).not.toHaveBeenCalled();
        expect(popoutCommunication.redirectPopout).not.toHaveBeenCalled();
    });

    it("captures the face in the toolbar popup itself", async () => {
        const component = createComponent({ isPopout: true, isSidePanel: false });

        await component.onDecryptClick();

        expect(component.showPopoutDecryptor).toBeTrue();
        expect(popoutCommunication.openPopout).not.toHaveBeenCalled();
    });

    it("still hands the capture to the toolbar popup from the side panel", async () => {
        const component = createComponent({ isPopout: false, isSidePanel: true });

        await component.onDecryptClick();

        expect(component.showPopoutDecryptor).toBeFalse();
        expect(popoutCommunication.setDecryptionData).not.toHaveBeenCalled();
        expect(popoutCommunication.openPopout).toHaveBeenCalledWith("popout-decryptor", jasmine.objectContaining({ requestId: "p1" }));
        expect(addListener).toHaveBeenCalled();
    });

    it("shares from a tab with one capture, then opens the share sheet", async () => {
        const component = createComponent({ isPopout: false, isSidePanel: false });

        await component.onShareClick();

        expect(component.showPopoutDecryptor).toBeTrue();
        expect(popoutCommunication.openPopout).not.toHaveBeenCalled();

        component.handleDecryptionResult({ success: true, data: { password: "secret", username: "henry", website: "example.com" } });

        expect(component._openShareSheet).toHaveBeenCalledTimes(1);
        expect(component.decryptedData.password).toBe("secret");
    });
});
