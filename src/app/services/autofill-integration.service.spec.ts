import { Router } from "@angular/router";

import { AutofillDataService } from "./autofill-data.service";
import { AutofillIntegrationService } from "./autofill-integration.service";
import { PopoutCommunicationService } from "./popout-communication.service";

describe("AutofillIntegrationService PASSWORD_DECRYPTOR_DATA (#155)", () => {
    const payload = { requestId: "p1", type: "password" as const, zelfProof: "zp", publicData: { title: "t", website: "w" } };

    let savedChrome: unknown;
    let listener: (message: any, sender: any, sendResponse: (response: any) => void) => boolean;
    let popoutCommunication: jasmine.SpyObj<PopoutCommunicationService>;
    let router: jasmine.SpyObj<Router>;

    function createService(isToolbarPopup: boolean): AutofillIntegrationService {
        spyOn(AutofillIntegrationService.prototype as any, "_isToolbarPopup").and.returnValue(isToolbarPopup);

        return new AutofillIntegrationService({} as AutofillDataService, popoutCommunication, router);
    }

    beforeEach(() => {
        savedChrome = (window as any).chrome;
        (window as any).chrome = {
            runtime: {
                onMessage: {
                    addListener: (fn: typeof listener) => {
                        listener = fn;
                    },
                },
            },
        };

        popoutCommunication = jasmine.createSpyObj<PopoutCommunicationService>("PopoutCommunicationService", ["setDecryptionData"]);
        router = jasmine.createSpyObj<Router>("Router", ["navigateByUrl"]);
    });

    afterEach(() => {
        (window as any).chrome = savedChrome;
    });

    it("leaves an open Zelf tab or side panel where it is, so only one face capture starts", () => {
        createService(false);
        const sendResponse = jasmine.createSpy("sendResponse");

        const handled = listener({ type: "PASSWORD_DECRYPTOR_DATA", payload }, {}, sendResponse);

        expect(handled).toBeFalse();
        expect(router.navigateByUrl).not.toHaveBeenCalled();
        expect(popoutCommunication.setDecryptionData).not.toHaveBeenCalled();
        expect(sendResponse).not.toHaveBeenCalled();
    });

    it("opens the decryptor in the toolbar popup", () => {
        createService(true);
        const sendResponse = jasmine.createSpy("sendResponse");

        const handled = listener({ type: "PASSWORD_DECRYPTOR_DATA", payload }, {}, sendResponse);

        expect(handled).toBeTrue();
        expect(popoutCommunication.setDecryptionData).toHaveBeenCalledWith(payload);
        expect(router.navigateByUrl).toHaveBeenCalledWith("/popout-decryptor", { replaceUrl: true });
        expect(sendResponse).toHaveBeenCalledWith({ success: true });
    });
});
