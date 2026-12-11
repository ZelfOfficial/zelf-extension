import { TagModel } from "app/tags.service";
import { Network, WalletService } from "app/wallet.service";

/** Zelf ID → Addresses (/wallet-manage) and Receive build their rows from getAvailableWalletNetworks (#231). */
describe("WalletService.getAvailableWalletNetworks", () => {
    const fakeService = {
        getAssetImage: (symbol: string) => `assets/${symbol}.png`,
        getCurrentWallet: async () => null,
    };

    const list = (publicData: Record<string, unknown>): Promise<Network[]> =>
        WalletService.prototype.getAvailableWalletNetworks.call(fakeService, { publicData } as unknown as Partial<TagModel>);

    it("never lists BlockDAG, even when the Zelf ID still has a BlockDAG address", async () => {
        const networks = await list({
            blockDAGAddress: "0xbdag000000000000000000000000000000000001",
            ethAddress: "0xeth0000000000000000000000000000000000001",
            solanaAddress: "So1anaAddre55",
        });

        expect(networks.map((network) => network.name)).not.toContain("BlockDAG");
        expect(networks.map((network) => network.symbol)).not.toContain("BDAG");
        expect(networks[0].name).toBe("Ethereum");
    });

    it("lists nothing for a Zelf ID that only has a BlockDAG address", async () => {
        const networks = await list({ blockDAGAddress: "0xbdag000000000000000000000000000000000001" });

        expect(networks).toEqual([]);
    });

    it("keeps the other networks in their usual order", async () => {
        const networks = await list({
            blockDAGAddress: "0xbdag000000000000000000000000000000000001",
            ethAddress: "0xeth0000000000000000000000000000000000001",
            btcAddress: "bc1qexample",
            solanaAddress: "So1anaAddre55",
        });

        expect(networks.map((network) => network.name)).toEqual([
            "Ethereum",
            "Avalanche",
            "Binance",
            "Polygon",
            "Optimism",
            "Arbitrum",
            "Base",
            "Bitcoin",
            "Solana",
        ]);
    });
});
