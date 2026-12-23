import { aptosAccountFromMnemonic } from "@shared/utils/aptos-derivation.util";
import { mapTransactionErrorToTranslationKey } from "app/core/utils/user-facing-transaction-error.util";
import { AptosService, aptosMaxGasAmount, aptosSimulationErrorKey } from "./aptos.service";

describe("AptosService send & fee estimation (#152)", () => {
    const testMnemonic = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

    it("validates Aptos destination addresses", () => {
        const service = new AptosService({} as any);
        const derived = aptosAccountFromMnemonic(testMnemonic);
        expect(service.isValidAddress(derived.accountAddress.toStringLong())).toBeTrue();
        expect(service.isValidAddress("invalid-aptos-address")).toBeFalse();
    });

    it("estimates Aptos transfer fees via /api/aptos/transfer/estimate", async () => {
        const sendRequestSpy = jasmine.createSpy("sendRequest").and.resolveTo({
            data: {
                estimatedFeeApt: "0.0005",
                maxFeeApt: "0.001",
            },
        });
        const service = new AptosService({ sendRequest: sendRequestSpy } as any);

        const estimate = await service.calculateTransactionFees("0x1", "0x2", 2.5, 10);
        expect(sendRequestSpy).toHaveBeenCalledWith(
            "post",
            jasmine.stringMatching(/\/api\/aptos\/transfer\/estimate$/),
            {
                fromAddress: "0x1",
                toAddress: "0x2",
                amountApt: "2.5",
            }
        );
        expect(estimate.fee).toBeCloseTo(0.0005, 6);
        expect(estimate.fiatFee).toBeCloseTo(0.005, 6);
        expect(estimate.total).toBeCloseTo(25.005, 6);
        expect(estimate.networkPrice).toBe(10);
    });

    it("rejects sendTransaction when mnemonic is missing or recipient is invalid", async () => {
        const service = new AptosService({} as any);
        const derived = aptosAccountFromMnemonic(testMnemonic);

        await expectAsync(
            service.sendTransaction({
                from: derived.accountAddress.toStringLong(),
                to: derived.accountAddress.toStringLong(),
                value: "1",
                network: "aptos",
                mnemonic: "",
            })
        ).toBeRejectedWithError(/Mnemonic is required/);

        await expectAsync(
            service.sendTransaction({
                from: derived.accountAddress.toStringLong(),
                to: "not-an-aptos-address",
                value: "1",
                network: "aptos",
                mnemonic: testMnemonic,
            })
        ).toBeRejectedWithError(/Invalid Aptos recipient address/);
    });

    it("builds, signs, and submits native APT transfer locally when signer matches", async () => {
        const service = new AptosService({} as any);
        const derived = aptosAccountFromMnemonic(testMnemonic);
        const recipient = "0x0000000000000000000000000000000000000000000000000000000000000001";

        const transferCoinSpy = jasmine.createSpy("transferCoinTransaction").and.resolveTo({ raw: "tx" });
        const signAndSubmitSpy = jasmine.createSpy("signAndSubmitTransaction").and.resolveTo({ hash: "0xaptostxhash123" });
        const simulateSpy = jasmine.createSpy("simulate").and.resolveTo([{ success: true, gas_used: "9", gas_unit_price: "100", vm_status: "Executed successfully" }]);
        (service as any)._client = {
            transferCoinTransaction: transferCoinSpy,
            signAndSubmitTransaction: signAndSubmitSpy,
            transaction: { simulate: { simple: simulateSpy } },
        };

        const result = await service.sendTransaction({
            from: derived.accountAddress.toStringLong(),
            to: recipient,
            value: "1.25",
            network: "aptos",
            mnemonic: testMnemonic,
        });

        expect(transferCoinSpy).toHaveBeenCalledWith({
            sender: derived.accountAddress,
            recipient,
            amount: 125_000_000n,
        });
        // #212: the signed transaction reserves the simulated gas, not the SDK's 2,000,000-unit default.
        expect(simulateSpy).toHaveBeenCalledWith(
            jasmine.objectContaining({ options: { estimateGasUnitPrice: true, estimateMaxGasAmount: true } })
        );
        expect(transferCoinSpy.calls.mostRecent().args[0]).toEqual({
            sender: derived.accountAddress,
            recipient,
            amount: 125_000_000n,
            options: { maxGasAmount: 2_000, gasUnitPrice: 100 },
        });
        expect(signAndSubmitSpy).toHaveBeenCalled();
        expect(result).toEqual({
            hash: "0xaptostxhash123",
            status: "pending",
        });
    });

    it("does not submit when the simulation says the account can't cover the amount or the fee (#212)", async () => {
        const service = new AptosService({} as any);
        const derived = aptosAccountFromMnemonic(testMnemonic);
        const signAndSubmitSpy = jasmine.createSpy("signAndSubmitTransaction");
        (service as any)._client = {
            transferCoinTransaction: jasmine.createSpy("transferCoinTransaction").and.resolveTo({ raw: "tx" }),
            signAndSubmitTransaction: signAndSubmitSpy,
            transaction: {
                simulate: { simple: jasmine.createSpy("simulate").and.resolveTo([{ success: false, vm_status: "INSUFFICIENT_BALANCE_FOR_TRANSACTION_FEE" }]) },
            },
        };

        await expectAsync(
            service.sendTransaction({
                from: derived.accountAddress.toStringLong(),
                to: "0x0000000000000000000000000000000000000000000000000000000000000001",
                value: "0.05",
                network: "aptos",
                mnemonic: testMnemonic,
            })
        ).toBeRejectedWithError("errors.insufficient_funds");
        expect(signAndSubmitSpy).not.toHaveBeenCalled();
    });

    it("reserves the simulated gas plus 50%, never below the network floor (#212)", () => {
        expect(aptosMaxGasAmount("9")).toBe(2_000);
        expect(aptosMaxGasAmount(10_000)).toBe(15_000);
        expect(aptosMaxGasAmount(undefined)).toBe(2_000);
        expect(aptosSimulationErrorKey("Move abort in 0x1::coin: EINSUFFICIENT_BALANCE(0x10006)")).toBe("errors.insufficient_funds");
        expect(aptosSimulationErrorKey("SEQUENCE_NUMBER_TOO_OLD")).toBe("errors.something_went_wrong");
    });

    it("shows a node-side balance shortfall as insufficient funds, not as a connection problem (#212)", () => {
        // Same shape as the SDK's AptosApiError: the node's response body is part of the message.
        const nodeError = new Error(
            "Request to [Fullnode]: POST https://api.mainnet.aptoslabs.com/v1/transactions failed with: status: Bad Request(code 400) and response body: " +
                '{"message":"Invalid transaction: Type: Validation Code: INSUFFICIENT_BALANCE_FOR_TRANSACTION_FEE","error_code":"vm_error","vm_error_code":5}'
        );

        expect(mapTransactionErrorToTranslationKey(nodeError)).toBe("errors.insufficient_funds");
    });
});
