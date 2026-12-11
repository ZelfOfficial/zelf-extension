import { MessageSender } from "@shared/types/autofill.types";
import { DappMessage, DappPermission } from "@shared/types/dapp.types";
import { DappHandler } from "../../../background-scripts/services/dapp-handler";

const ACCOUNT = "0x0000000000000000000000000000000000000001";

describe("dApp messages", () => {
    const connected: DappPermission = { origin: "https://connected.example", accounts: [ACCOUNT], chainId: 1, connectedAt: 1, lastUsed: 1 };
    const store: Record<string, unknown> = { dapp_permissions: { [connected.origin]: connected } };
    const handler = DappHandler.getInstance({
        getAllStorageItems: async () => ({ ...store }),
        getStorageItem: async (key: string) => store[key],
        removeStorageItems: async () => undefined,
        setStorageItem: async (key: string, value: unknown) => {
            store[key] = value;
        },
    } as any);

    const send = async (message: Record<string, unknown>, sender: MessageSender): Promise<any> => {
        let response: unknown;
        await handler.handleDappMessage(message as unknown as DappMessage, sender, (value) => (response = value));
        return response;
    };

    const page = (origin: string): MessageSender => ({ id: "zelf", origin, url: `${origin}/`, frameId: 0, tab: { id: 1, url: `${origin}/` } });

    it("gives the accounts to the connected site", async () => {
        expect(await send({ type: "DAPP_GET_ACCOUNTS", requestId: "1" }, page(connected.origin))).toEqual({ success: true, data: [ACCOUNT] });
    });

    it("identifies the site by its sender and not by the message", async () => {
        const message = { type: "DAPP_GET_ACCOUNTS", requestId: "2", origin: connected.origin };

        expect(await send(message, page("https://other.example"))).toEqual({ success: true, data: [] });
    });

    it("rejects a page without a web origin", async () => {
        const runtime = { id: "zelf", getURL: (path: string) => `chrome-extension://zelf/${path}` };
        const original = Object.getOwnPropertyDescriptor(chrome, "runtime");
        Object.defineProperty(chrome, "runtime", { configurable: true, value: runtime });

        try {
            const response = await send({ type: "DAPP_GET_ACCOUNTS", requestId: "3" }, { ...page(connected.origin), origin: "null" });

            expect(response.success).toBeFalse();
            expect(response.error.code).toBe(4100);
        } finally {
            if (original) Object.defineProperty(chrome, "runtime", original);
            else delete (chrome as any).runtime;
        }
    });
});
