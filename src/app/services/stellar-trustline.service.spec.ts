import { Account, Asset, Keypair, Networks, Transaction } from "@stellar/stellar-sdk";

import { mapTransactionErrorToTranslationKey } from "app/core/utils/user-facing-transaction-error.util";
import { StellarService } from "./stellar.service";

const TEST_MNEMONIC = "test test test test test test test test test test test junk";
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const MAX_LIMIT = "922337203685.4775807";

/** #147: StellarService.changeTrustline / getTrustlineOverview against a fake Horizon (nothing leaves the test). */
describe("StellarService trustlines (#147)", () => {
    let service: StellarService;
    let address: string;

    function horizonError(status: number, codes?: { transaction?: string; operations?: string[] }) {
        return {
            response: {
                status,
                data: codes ? { extras: { result_codes: codes } } : {},
            },
        };
    }

    function makeAccount(nativeXlm: string, lines: Array<{ code: string; issuer: string; balance: string }> = [], seq = "100") {
        return Object.assign(new Account(address, seq), {
            subentry_count: lines.length,
            num_sponsoring: 0,
            num_sponsored: 0,
            balances: [
                ...lines.map((l) => ({
                    asset_type: l.code.length > 4 ? "credit_alphanum12" : "credit_alphanum4",
                    asset_code: l.code,
                    asset_issuer: l.issuer,
                    balance: l.balance,
                    limit: MAX_LIMIT,
                    buying_liabilities: "0.0000000",
                })),
                { asset_type: "native", balance: nativeXlm, selling_liabilities: "0.0000000" },
            ],
        });
    }

    function fakeServer(opts: { accounts: any[]; issuerExists?: boolean; submit?: (tx: Transaction) => Promise<any>; accountMissing?: boolean }) {
        const submitted: Transaction[] = [];
        let loads = 0;
        const server = {
            loadAccount: jasmine.createSpy("loadAccount").and.callFake(async () => {
                if (opts.accountMissing) throw horizonError(404);
                return opts.accounts[Math.min(loads++, opts.accounts.length - 1)];
            }),
            fetchBaseFee: jasmine.createSpy("fetchBaseFee").and.resolveTo(100),
            ledgers: () => ({ order: () => ({ limit: () => ({ call: async () => ({ records: [{ base_reserve_in_stroops: 5_000_000 }] }) }) }) }),
            accounts: () => ({
                accountId: (id: string) => ({
                    call: async () => {
                        if (id === address) {
                            if (opts.accountMissing) throw horizonError(404);
                            return opts.accounts[0];
                        }
                        if (opts.issuerExists === false) throw horizonError(404);
                        return { id };
                    },
                }),
            }),
            submitTransaction: jasmine.createSpy("submitTransaction").and.callFake(async (tx: Transaction) => {
                submitted.push(tx);
                return opts.submit ? opts.submit(tx) : { hash: "abc123" };
            }),
        };

        spyOn(service as any, "_horizonServer").and.resolveTo(server);

        return { server, submitted };
    }

    beforeEach(() => {
        service = new StellarService({} as any, {} as any, {} as any);
        address = service.getPublicKeyFromMnemonic(TEST_MNEMONIC);
    });

    function change(action: "add" | "remove", extra: Partial<{ expectedAddress: string; code: string; issuer: string }> = {}) {
        return service.changeTrustline({
            mnemonic: TEST_MNEMONIC,
            code: extra.code ?? "USDC",
            issuer: extra.issuer ?? USDC_ISSUER,
            action,
            expectedAddress: extra.expectedAddress ?? address,
        });
    }

    it("add: signs one mainnet changeTrust for USDC with the maximum limit from the wallet's own account", async () => {
        const { submitted } = fakeServer({ accounts: [makeAccount("5")] });

        const result = await change("add");

        expect(result).toEqual({ hash: "abc123", status: "pending" });
        expect(submitted.length).toBe(1);

        const tx = submitted[0] as any;
        const op = tx.operations[0];

        expect(tx.networkPassphrase).toBe(Networks.PUBLIC);
        expect(tx.source).toBe(address);
        expect(tx.fee).toBe("100");
        expect(tx.sequence).toBe("101");
        expect(tx.operations.length).toBe(1);
        expect(op.type).toBe("changeTrust");
        expect((op.line as Asset).equals(new Asset("USDC", USDC_ISSUER))).toBeTrue();
        expect(op.limit).toBe(MAX_LIMIT);
        expect(Keypair.fromPublicKey(address).verify(tx.hash(), tx.signatures[0].signature())).toBeTrue();
    });

    it("remove: limit 0 when the balance is 0", async () => {
        const { submitted } = fakeServer({ accounts: [makeAccount("5", [{ code: "USDC", issuer: USDC_ISSUER, balance: "0.0000000" }])] });

        await change("remove");

        expect((submitted[0] as any).operations[0].limit).toBe("0.0000000");
    });

    it("remove: refuses while the asset still has a balance", async () => {
        const { submitted } = fakeServer({ accounts: [makeAccount("5", [{ code: "USDC", issuer: USDC_ISSUER, balance: "0.01" }])] });

        await expectAsync(change("remove")).toBeRejectedWithError("errors.stellar_trustline_has_balance");
        expect(submitted.length).toBe(0);
    });

    it("remove: refuses when the trustline does not exist", async () => {
        fakeServer({ accounts: [makeAccount("5")] });

        await expectAsync(change("remove")).toBeRejectedWithError("errors.stellar_trustline_missing");
    });

    it("add: refuses an existing trustline", async () => {
        const { submitted } = fakeServer({ accounts: [makeAccount("5", [{ code: "USDC", issuer: USDC_ISSUER, balance: "1" }])] });

        await expectAsync(change("add")).toBeRejectedWithError("errors.stellar_trustline_exists");
        expect(submitted.length).toBe(0);
    });

    it("add: needs one more base reserve (0.5 XLM) plus the fee", async () => {
        // 2 base reserves = 1 XLM locked; 1.5 XLM leaves nothing for the fee.
        const { submitted } = fakeServer({ accounts: [makeAccount("1.5")] });

        await expectAsync(change("add")).toBeRejectedWithError("errors.stellar_trustline_reserve");
        expect(submitted.length).toBe(0);
    });

    it("add: refuses an issuer that does not exist on the network", async () => {
        const { submitted } = fakeServer({ accounts: [makeAccount("5")], issuerExists: false });

        await expectAsync(change("add")).toBeRejectedWithError("errors.stellar_trustline_no_issuer");
        expect(submitted.length).toBe(0);
    });

    it("refuses when the seed does not belong to the account shown", async () => {
        const { server } = fakeServer({ accounts: [makeAccount("5")] });

        await expectAsync(change("add", { expectedAddress: Keypair.random().publicKey() })).toBeRejectedWithError(
            "errors.stellar_trustline_wrong_account"
        );
        expect(server.loadAccount).not.toHaveBeenCalled();
    });

    it("refuses an unfunded account", async () => {
        fakeServer({ accounts: [], accountMissing: true });

        await expectAsync(change("add")).toBeRejectedWithError("errors.stellar_trustline_account_not_funded");
    });

    it("rejects invalid input before touching the network", async () => {
        const { server } = fakeServer({ accounts: [makeAccount("5")] });

        await expectAsync(change("add", { code: "XLM" })).toBeRejectedWithError("errors.stellar_trustline_invalid_code");
        await expectAsync(change("add", { issuer: "GBAD" })).toBeRejectedWithError("errors.stellar_trustline_invalid_issuer");
        await expectAsync(change("add", { issuer: address })).toBeRejectedWithError("errors.stellar_trustline_invalid_issuer");
        expect(server.loadAccount).not.toHaveBeenCalled();
    });

    it("retries once with a fresh sequence after tx_bad_seq", async () => {
        let calls = 0;
        const { submitted, server } = fakeServer({
            accounts: [makeAccount("5", [], "100"), makeAccount("5", [], "200")],
            submit: async () => {
                calls++;
                if (calls === 1) throw horizonError(400, { transaction: "tx_bad_seq" });
                return { hash: "retried" };
            },
        });

        const result = await change("add");

        expect(result.hash).toBe("retried");
        expect(submitted.length).toBe(2);
        expect((submitted[1] as any).sequence).toBe("201");
        expect(server.loadAccount).toHaveBeenCalledTimes(2);
    });

    it("maps changeTrust result codes to trustline messages", async () => {
        const cases: Array<[string, string]> = [
            ["op_low_reserve", "errors.stellar_trustline_reserve"],
            ["op_invalid_limit", "errors.stellar_trustline_has_balance"],
            ["op_no_issuer", "errors.stellar_trustline_no_issuer"],
        ];

        for (const [code, key] of cases) {
            service = new StellarService({} as any, {} as any, {} as any);
            fakeServer({
                accounts: [makeAccount("5")],
                submit: async () => Promise.reject(horizonError(400, { transaction: "tx_failed", operations: [code] })),
            });

            await expectAsync(change("add")).toBeRejectedWithError(key);
            expect(mapTransactionErrorToTranslationKey(new Error(key))).toBe(key);
        }
    });

    it("overview: trustlines, spendable XLM and the 0.5 XLM reserve per trustline", async () => {
        fakeServer({ accounts: [makeAccount("10", [{ code: "USDC", issuer: USDC_ISSUER, balance: "2" }])] });

        const o = await service.getTrustlineOverview(address);

        expect(o.accountExists).toBeTrue();
        expect(o.trustlines.map((l) => l.code)).toEqual(["USDC"]);
        expect(o.baseReserveXlm).toBe(0.5);
        expect(o.feeXlm).toBe(0.00001);
        expect(o.minReserveXlm).toBe(1.5);
        expect(o.spendableXlm).toBe(8.49999);
        expect(o.activationXlm).toBe(1);
    });

    it("overview: an account that does not exist yet", async () => {
        fakeServer({ accounts: [], accountMissing: true });

        const o = await service.getTrustlineOverview(address);

        expect(o.accountExists).toBeFalse();
        expect(o.trustlines).toEqual([]);
        expect(o.spendableXlm).toBe(0);
    });
});
