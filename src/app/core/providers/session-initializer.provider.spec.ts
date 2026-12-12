import { TestBed } from "@angular/core/testing";

import { ChromeService } from "../../chrome.service";
import { HttpWrapperService } from "../../http-wrapper.service";
import { AuthService } from "../../services/auth.service";
import { WalletService } from "../../wallet.service";
import { SESSION_ERROR_HASH, initializeSessionAndPublicKey } from "./session-initializer.provider";

describe("session initializer", () => {
    let auth: jasmine.SpyObj<AuthService>;
    let http: jasmine.SpyObj<HttpWrapperService>;
    let chrome: jasmine.SpyObj<ChromeService>;
    let wallet: jasmine.SpyObj<WalletService>;

    beforeEach(() => {
        auth = jasmine.createSpyObj<AuthService>("AuthService", ["checkAccessToken"]);
        http = jasmine.createSpyObj<HttpWrapperService>("HttpWrapperService", ["sendRequest", "setPublicKey"]);
        chrome = jasmine.createSpyObj<ChromeService>("ChromeService", ["setItem"]);
        wallet = jasmine.createSpyObj<WalletService>("WalletService", ["getCurrentWallet"]);

        chrome.setItem.and.resolveTo(undefined as any);
        wallet.getCurrentWallet.and.resolveTo(null as any);

        TestBed.configureTestingModule({
            providers: [
                { provide: AuthService, useValue: auth },
                { provide: HttpWrapperService, useValue: http },
                { provide: ChromeService, useValue: chrome },
                { provide: WalletService, useValue: wallet },
            ],
        });
    });

    const run = (startLocation: { hash: string }) => TestBed.runInInjectionContext(() => initializeSessionAndPublicKey(startLocation));

    it("lets the app start on the session error screen when the session can't be created", async () => {
        auth.checkAccessToken.and.rejectWith(new Error("Http failure response for https://v4.zelf.world/api/sessions: 0 Unknown Error"));
        const startLocation = { hash: "" };

        await expectAsync(run(startLocation)).toBeResolved();

        expect(startLocation.hash).toBe(SESSION_ERROR_HASH);
        expect(http.sendRequest).not.toHaveBeenCalled();
        expect(chrome.setItem).not.toHaveBeenCalled();
    });

    it("keeps the start screen and loads the public key when the session works", async () => {
        auth.checkAccessToken.and.resolveTo("token");
        http.sendRequest.and.resolveTo({ data: "public-key" });
        const startLocation = { hash: "#/home" };

        await run(startLocation);

        expect(startLocation.hash).toBe("#/home");
        expect(chrome.setItem).toHaveBeenCalledWith("sessionIdentifier", jasmine.any(String));
        expect(chrome.setItem).toHaveBeenCalledWith("publicKey", "public-key");
        expect(http.setPublicKey).toHaveBeenCalledWith("public-key");
    });
});
