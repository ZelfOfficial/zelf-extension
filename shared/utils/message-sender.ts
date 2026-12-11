import { MessageSender } from "@shared/types/autofill.types";

/** The parts of `chrome.runtime` used to recognise the extension's own pages. */
export interface RuntimeIdentity {
    id: string;
    getURL(path: string): string;
}

/**
 * Messages that the content scripts send on behalf of a website.
 * Any other message is reserved for the extension's own pages.
 */
const CONTENT_SCRIPT_MESSAGES: ReadonlySet<string> = new Set([
    // dApp provider (content-scripts/provider/zelf-provider-bridge.ts)
    "DAPP_REQUEST_ACCOUNTS",
    "DAPP_CONNECT",
    "DAPP_GET_ACCOUNTS",
    "DAPP_SEND_TRANSACTION",
    "DAPP_SIGN_TRANSACTION",
    "DAPP_SIGN_MESSAGE",
    "DAPP_SWITCH_CHAIN",
    "DAPP_ADD_CHAIN",
    "DAPP_CHAIN_ID",
    "DAPP_DISCONNECT",
    "DAPP_CANCEL_PENDING_FOR_ORIGIN",
    "DAPP_RPC_PROXY",
    // Autofill (content-scripts/autofill)
    "GET_PASSWORDS",
    "CREATE_PASSWORD",
    "AUTHENTICATE",
    "OPEN_PASSWORD_DECRYPTOR",
    "SEND_DECRYPTION_DATA_TO_POPOUT",
]);

/**
 * True when the message comes from one of the extension's own pages: popup, side panel,
 * extension tab or offscreen document. An extension page inside a website's frame does not count.
 */
export function isExtensionPage(sender: MessageSender | undefined, runtime: RuntimeIdentity = chrome.runtime): boolean {
    if (!sender?.url || sender.id !== runtime.id) return false;
    if (!sender.url.startsWith(runtime.getURL(""))) return false;

    return !(sender.tab && sender.frameId);
}

/** True when this sender may send this type of message to the background script. */
export function isMessageAllowed(type: unknown, sender: MessageSender | undefined, runtime: RuntimeIdentity = chrome.runtime): boolean {
    if (typeof type === "string" && CONTENT_SCRIPT_MESSAGES.has(type)) return true;

    return isExtensionPage(sender, runtime);
}

/**
 * Web origin of the page that sent the message, as reported by the browser.
 * Empty for pages without one, such as extension pages, local files and sandboxed pages.
 */
export function getSenderOrigin(sender: MessageSender | undefined): string {
    const source = sender?.origin ?? sender?.url ?? sender?.tab?.url;

    if (!source) return "";

    try {
        const { origin, protocol } = new URL(source);

        return protocol === "https:" || protocol === "http:" ? origin : "";
    } catch {
        return "";
    }
}

/** Host name of the page that sent the message. Empty when it has no web origin. */
export function getSenderHostname(sender: MessageSender | undefined): string {
    const origin = getSenderOrigin(sender);

    return origin ? new URL(origin).hostname : "";
}
