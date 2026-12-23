import { TagModel } from "app/tags.service";
import { WelcomeZelfidRegisteredComponent } from "./welcome-zelfid-registered";

describe("WelcomeZelfidRegisteredComponent", () => {
    let component: WelcomeZelfidRegisteredComponent;

    beforeEach(() => {
        component = new WelcomeZelfidRegisteredComponent(
            {} as any,
            { markForCheck: () => undefined } as any,
            {} as any,
            {} as any,
            {} as any,
            { translate: (key: string) => key } as any,
            {} as any
        );

        // A Zelf ID registered while BlockDAG was supported still brings its address.
        component.tagModel = new TagModel({
            tagName: "qa.zelf",
            publicData: {
                blockDAGAddress: "0x1111111111111111111111111111111111111111",
                btcAddress: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
                ethAddress: "0x1111111111111111111111111111111111111111",
                solanaAddress: "4Nd1mYvR9oVqkq3mYkJvJkQ7rGm6p2nqH3sQ1b7cD8eF",
                xlmAddress: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
            },
        } as any);
    });

    it("does not list the BlockDAG address (#231)", () => {
        component.showAllAddresses = true;

        const labels = component.visibleAddresses.map((row) => row.labelKey);

        expect(labels).not.toContain("common.bdag_address");
        expect(labels[0]).toBe("common.btc_address");
    });

    it("shows Bitcoin, Ethereum, Solana and Stellar before «show more»", () => {
        expect(component.visibleAddresses.map((row) => row.labelKey)).toEqual([
            "common.btc_address",
            "common.eth_address",
            "common.sol_address",
            "common.stellar_address",
        ]);
        expect(component.hasMoreAddresses).toBeTrue();
    });
});
