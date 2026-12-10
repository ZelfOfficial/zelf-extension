import { of } from "rxjs";

import { TransactionReceiptComponent } from "./transaction-receipt.component";

/** zelf-extension#216: the receipt stopped polling neither when the screen closed nor when the API kept failing. */
describe("TransactionReceiptComponent polling", () => {
    function setup(requestTransactionDetails: jasmine.Spy) {
        const component = new TransactionReceiptComponent(
            { params: of({ hash: "sig" }), queryParams: of({ network: "solana", symbol: "SOL" }) } as any,
            { canSwap: false } as any,
            { requestTransactionDetails } as any,
            { markForCheck() {} } as any,
            { getNetworkSymbol: () => "SOL", getNetworkToken: async () => null, getNetworkImage: () => "" } as any,
            {} as any,
            {
                getPendingTransaction: async () => null,
                getSwapReceiptDisplay: async () => null,
                removePendingTransaction() {},
            } as any,
            {} as any,
            {} as any,
            { translate: (key: string) => key } as any
        );

        return component;
    }

    /** Let the awaited stubs settle without advancing the mocked clock. */
    async function flush(): Promise<void> {
        for (let i = 0; i < 30; i++) await Promise.resolve();
    }

    beforeEach(() => jasmine.clock().install());
    afterEach(() => jasmine.clock().uninstall());

    it("a request still in flight when the screen closes does not schedule another one", async () => {
        let fail!: (error: unknown) => void;
        const request = jasmine.createSpy("requestTransactionDetails").and.callFake(
            () => new Promise((_resolve, reject) => (fail = reject))
        );
        const component = setup(request);
        await flush();
        expect(request).toHaveBeenCalledTimes(1);

        component.ngOnDestroy();
        fail({ status: 500 });
        await flush();
        jasmine.clock().tick(60_000);
        await flush();

        expect(request).toHaveBeenCalledTimes(1);
    });

    it("an API that keeps failing is polled every second for a minute, then every 10 s, then stops", async () => {
        const request = jasmine.createSpy("requestTransactionDetails").and.rejectWith({ status: 500 });
        const component = setup(request);
        await flush();

        for (let i = 0; i < 60; i++) {
            jasmine.clock().tick(1_000);
            await flush();
        }
        expect(request).toHaveBeenCalledTimes(61);

        jasmine.clock().tick(1_000);
        await flush();
        expect(request).toHaveBeenCalledTimes(61);

        for (let i = 0; i < 70; i++) {
            jasmine.clock().tick(10_000);
            await flush();
        }
        expect(request).toHaveBeenCalledTimes(121);

        component.ngOnDestroy();
    });
});
