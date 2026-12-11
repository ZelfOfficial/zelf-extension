import { MessageSender } from "@shared/types/autofill.types";
import { getSenderHostname, getSenderOrigin, isExtensionPage, isMessageAllowed, RuntimeIdentity } from "@shared/utils/message-sender";

const ID = "zelf-extension-id";
const runtime: RuntimeIdentity = { id: ID, getURL: (path) => `chrome-extension://${ID}/${path}` };

const popup: MessageSender = { id: ID, origin: `chrome-extension://${ID}`, url: runtime.getURL("index.html#/home") };
const extensionTab: MessageSender = { ...popup, frameId: 0, tab: { id: 7, url: popup.url } };
const embeddedPage: MessageSender = { ...popup, frameId: 3, tab: { id: 8, url: "https://dapp.example/" } };
const website: MessageSender = {
    id: ID,
    origin: "https://dapp.example",
    url: "https://dapp.example/swap?x=1",
    frameId: 0,
    tab: { id: 9, url: "https://dapp.example/swap?x=1" },
};

describe("isExtensionPage", () => {
    it("recognises the popup and an extension tab", () => {
        expect(isExtensionPage(popup, runtime)).toBeTrue();
        expect(isExtensionPage(extensionTab, runtime)).toBeTrue();
    });

    it("rejects a website, an extension page inside a website and another extension", () => {
        expect(isExtensionPage(website, runtime)).toBeFalse();
        expect(isExtensionPage(embeddedPage, runtime)).toBeFalse();
        expect(isExtensionPage({ id: "other", url: "chrome-extension://other/index.html" }, runtime)).toBeFalse();
        expect(isExtensionPage({ ...popup, id: "other" }, runtime)).toBeFalse();
    });

    it("rejects an address that only resembles the extension's", () => {
        expect(isExtensionPage({ ...website, url: `https://dapp.example/chrome-extension://${ID}/` }, runtime)).toBeFalse();
        expect(isExtensionPage({ ...website, url: `chrome-extension://${ID}x/index.html` }, runtime)).toBeFalse();
    });

    it("rejects a sender without details", () => {
        expect(isExtensionPage(undefined, runtime)).toBeFalse();
        expect(isExtensionPage({ id: ID }, runtime)).toBeFalse();
    });
});

describe("isMessageAllowed", () => {
    const reserved = [
        "DAPP_APPROVAL_RESULT",
        "DAPP_SIGNING_RESULT",
        "DAPP_GET_PENDING",
        "DAPP_FORCE_DISCONNECT_SITE",
        "DAPP_FORCE_DISCONNECT_ALL",
        "DAPP_CLEANUP_REQUESTS",
        "DECRYPTION_RESULT_FROM_POPOUT",
        "ZELF_KEYS_OPERATION_COMPLETE",
        "POPUP_READY",
        "A_MESSAGE_ADDED_LATER",
    ];

    for (const type of reserved) {
        it(`keeps ${type} for the extension's pages`, () => {
            expect(isMessageAllowed(type, website, runtime)).toBeFalse();
            expect(isMessageAllowed(type, embeddedPage, runtime)).toBeFalse();
            expect(isMessageAllowed(type, popup, runtime)).toBeTrue();
        });
    }

    for (const type of ["DAPP_REQUEST_ACCOUNTS", "DAPP_SIGN_MESSAGE", "DAPP_RPC_PROXY", "GET_PASSWORDS", "SEND_DECRYPTION_DATA_TO_POPOUT"]) {
        it(`lets a website's content script send ${type}`, () => {
            expect(isMessageAllowed(type, website, runtime)).toBeTrue();
        });
    }

    it("rejects a message without a type from a website", () => {
        expect(isMessageAllowed(undefined, website, runtime)).toBeFalse();
    });
});

describe("getSenderOrigin", () => {
    it("uses the origin reported by the browser", () => {
        expect(getSenderOrigin(website)).toBe("https://dapp.example");
        expect(getSenderOrigin({ ...website, tab: { id: 9, url: "https://other.example/" } })).toBe("https://dapp.example");
        expect(getSenderOrigin({ origin: "http://localhost:3000" })).toBe("http://localhost:3000");
    });

    it("falls back to the page address when the browser reports no origin", () => {
        expect(getSenderOrigin({ url: "https://dapp.example/swap" })).toBe("https://dapp.example");
        expect(getSenderOrigin({ tab: { url: "https://dapp.example:8443/swap" } })).toBe("https://dapp.example:8443");
    });

    it("is empty for a page without a web origin", () => {
        expect(getSenderOrigin({ ...website, origin: "null" })).toBe("");
        expect(getSenderOrigin({ origin: "file://", url: "file:///tmp/a.html" })).toBe("");
        expect(getSenderOrigin(popup)).toBe("");
        expect(getSenderOrigin({})).toBe("");
        expect(getSenderOrigin(undefined)).toBe("");
    });
});

describe("getSenderHostname", () => {
    it("drops the protocol and the port", () => {
        expect(getSenderHostname({ origin: "https://accounts.example.com:8443" })).toBe("accounts.example.com");
        expect(getSenderHostname(popup)).toBe("");
    });
});
