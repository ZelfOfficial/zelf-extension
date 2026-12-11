import { Account, Asset, Keypair, Networks, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";

import {
    buildChangeTrustTransaction,
    canAffordNewTrustline,
    CURATED_STELLAR_ASSETS,
    findTrustline,
    readTrustlines,
    shortStellarKey,
    trustlineCanBeRemoved,
    trustlineKey,
    validateTrustlineAsset,
} from "./stellar-trustline.util";

const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const EURC_ISSUER = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
const MAX_LIMIT = "922337203685.4775807";

/** #147: helpers for Stellar trustlines (changeTrust), checked offline. */
describe("stellar-trustline.util (#147)", () => {
    it("lists Circle USDC and EURC with the issuers from Circle's stellar.toml", () => {
        expect(CURATED_STELLAR_ASSETS.map((a) => `${a.code}:${a.issuer}`)).toEqual([`USDC:${USDC_ISSUER}`, `EURC:${EURC_ISSUER}`]);
        CURATED_STELLAR_ASSETS.forEach((a) => expect(StrKey.isValidEd25519PublicKey(a.issuer)).toBeTrue());
    });

    describe("validateTrustlineAsset", () => {
        it("normalises code and issuer", () => {
            expect(validateTrustlineAsset(" usdc ", ` ${USDC_ISSUER.toLowerCase()} `)).toEqual({ code: "USDC", issuer: USDC_ISSUER });
        });

        it("accepts 12-character codes", () => {
            expect(validateTrustlineAsset("ABCDEFGHIJ12", USDC_ISSUER).code).toBe("ABCDEFGHIJ12");
        });

        it("rejects empty, too long, non-alphanumeric and XLM codes", () => {
            for (const code of ["", "ABCDEFGHIJ123", "US-DC", "US DC", "xlm"]) {
                expect(() => validateTrustlineAsset(code, USDC_ISSUER)).toThrowError("errors.stellar_trustline_invalid_code");
            }
        });

        it("rejects invalid issuers and the account's own address", () => {
            expect(() => validateTrustlineAsset("USDC", "GABC")).toThrowError("errors.stellar_trustline_invalid_issuer");
            expect(() => validateTrustlineAsset("USDC", "")).toThrowError("errors.stellar_trustline_invalid_issuer");
            expect(() => validateTrustlineAsset("USDC", USDC_ISSUER, USDC_ISSUER)).toThrowError("errors.stellar_trustline_invalid_issuer");
        });
    });

    describe("readTrustlines / findTrustline / trustlineCanBeRemoved", () => {
        const account = {
            balances: [
                { asset_type: "native", balance: "12.5" },
                {
                    asset_type: "credit_alphanum4",
                    asset_code: "USDC",
                    asset_issuer: USDC_ISSUER,
                    balance: "0.0000000",
                    limit: MAX_LIMIT,
                    buying_liabilities: "0.0000000",
                },
                { asset_type: "credit_alphanum12", asset_code: "LONGASSET12", asset_issuer: EURC_ISSUER, balance: "3.5", limit: "1000" },
                { asset_type: "liquidity_pool_shares", balance: "1" },
            ],
        };

        it("returns only classic credit trustlines", () => {
            const lines = readTrustlines(account);

            expect(lines.map((l) => l.code)).toEqual(["USDC", "LONGASSET12"]);
            expect(lines[0]).toEqual({ code: "USDC", issuer: USDC_ISSUER, balance: "0.0000000", limit: MAX_LIMIT, buyingLiabilities: "0.0000000" });
            expect(readTrustlines(null)).toEqual([]);
        });

        it("finds a trustline by code and issuer, case-insensitively", () => {
            const lines = readTrustlines(account);

            expect(findTrustline(lines, "usdc", USDC_ISSUER)?.code).toBe("USDC");
            expect(findTrustline(lines, "USDC", EURC_ISSUER)).toBeUndefined();
            expect(trustlineKey("usdc", USDC_ISSUER.toLowerCase())).toBe(`USDC:${USDC_ISSUER}`);
        });

        it("allows removal only with a zero balance and no buying liabilities", () => {
            const [usdc, other] = readTrustlines(account);

            expect(trustlineCanBeRemoved(usdc)).toBeTrue();
            expect(trustlineCanBeRemoved(other)).toBeFalse();
            expect(trustlineCanBeRemoved({ ...usdc, buyingLiabilities: "1" })).toBeFalse();
            expect(trustlineCanBeRemoved(undefined)).toBeFalse();
        });
    });

    it("needs one more base reserve plus the fee to add a trustline", () => {
        // 2 base reserves (1 XLM) already locked; one more trustline needs 0.5 XLM + fee.
        expect(canAffordNewTrustline(1.50001, 1, 0.5, 0.00001)).toBeTrue();
        expect(canAffordNewTrustline(1.5, 1, 0.5, 0.00001)).toBeFalse();
        expect(canAffordNewTrustline(0, 1, 0.5, 0.00001)).toBeFalse();
    });

    describe("buildChangeTrustTransaction", () => {
        const keypair = Keypair.random();

        function buildSignedXdr(action: "add" | "remove"): string {
            const account = new Account(keypair.publicKey(), "1234");
            const tx = buildChangeTrustTransaction({
                account,
                code: "USDC",
                issuer: USDC_ISSUER,
                action,
                feeStroops: 100,
                networkPassphrase: Networks.PUBLIC,
            })
                .setTimeout(180)
                .build();

            tx.sign(keypair);

            return tx.toXDR();
        }

        it("add: one changeTrust for USDC with the maximum limit, signed by the account", () => {
            const decoded = TransactionBuilder.fromXDR(buildSignedXdr("add"), Networks.PUBLIC) as any;
            const op = decoded.operations[0];

            expect(decoded.source).toBe(keypair.publicKey());
            expect(decoded.fee).toBe("100");
            expect(decoded.sequence).toBe("1235");
            expect(decoded.networkPassphrase).toBe(Networks.PUBLIC);
            expect(decoded.operations.length).toBe(1);
            expect(op.type).toBe("changeTrust");
            expect((op.line as Asset).equals(new Asset("USDC", USDC_ISSUER))).toBeTrue();
            expect(op.limit).toBe(MAX_LIMIT);
            expect(op.source).toBeUndefined();
            expect(keypair.verify(decoded.hash(), decoded.signatures[0].signature())).toBeTrue();
        });

        it("remove: limit 0", () => {
            const decoded = TransactionBuilder.fromXDR(buildSignedXdr("remove"), Networks.PUBLIC) as any;

            expect(decoded.operations[0].type).toBe("changeTrust");
            expect(decoded.operations[0].limit).toBe("0.0000000"); // XDR amount 0 = delete the trustline
        });

        it("a signature for mainnet does not verify for the testnet hash", () => {
            const decoded = TransactionBuilder.fromXDR(buildSignedXdr("add"), Networks.TESTNET) as any;

            expect(keypair.verify(decoded.hash(), decoded.signatures[0].signature())).toBeFalse();
        });
    });

    it("shortens keys for lists", () => {
        expect(shortStellarKey(USDC_ISSUER)).toBe("GA5Z…KZVN");
        expect(shortStellarKey("SHORT")).toBe("SHORT");
    });
});
