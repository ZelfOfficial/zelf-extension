import { Injectable } from "@angular/core";
import { Aptos, AptosConfig, Network } from "@aptos-labs/ts-sdk";

import { aptosAccountFromMnemonic, aptToOctas, isValidAptosAddress } from "@shared/utils/aptos-derivation.util";
import { HttpWrapperService } from "app/http-wrapper.service";
import { environment } from "environments/environment";
import { TransactionFeeEstimate, TransactionParams, TransactionResult } from "../core/models/transaction-fee.model";
import { failedBalanceFetch } from "app/core/utils/balance-fetch-result.util";
import { historyQueryParams } from "../core/utils/transaction-history-pagination.util";

type AptosEstimateResponse = {
    data?: {
        estimatedFeeApt?: string;
        maxFeeApt?: string;
    };
};

/** The network's floor for a transaction's max gas (MIN_MAX_GAS_AMOUNT in the Aptos SDK). */
const APTOS_MIN_MAX_GAS_AMOUNT = 2_000;

/** Gas to reserve for a transfer: what the simulation used plus 50%, never below the network's floor. */
export function aptosMaxGasAmount(gasUsed: unknown): number {
    const used = Number(gasUsed);
    if (!Number.isFinite(used) || used <= 0) return APTOS_MIN_MAX_GAS_AMOUNT;

    return Math.max(APTOS_MIN_MAX_GAS_AMOUNT, Math.ceil(used * 1.5));
}

/** Translation key for a failed simulation. A shortfall for the amount or the fee reads as insufficient funds. */
export function aptosSimulationErrorKey(vmStatus: unknown): string {
    return isAptosInsufficientBalance(String(vmStatus ?? "")) ? "errors.insufficient_funds" : "errors.something_went_wrong";
}

export function isAptosInsufficientBalance(text: string): boolean {
    const upper = text.toUpperCase();

    return upper.includes("INSUFFICIENT_BALANCE") || upper.includes("ECANT_PAY_GAS_DEPOSIT");
}

@Injectable({
    providedIn: "root",
})
export class AptosService {
    private readonly _baseUrl = environment.apiUrl;
    private readonly _client = new Aptos(
        new AptosConfig({
            network: Network.MAINNET,
            fullnode: (environment as any).aptosRpc?.mainnet || "https://api.mainnet.aptoslabs.com/v1",
        })
    );

    constructor(private _httpWrapper: HttpWrapperService) {}

    isValidAddress(address: string): boolean {
        return isValidAptosAddress(address);
    }

    private _defaultResponse(): any {
        return {
            data: {
                _balance: "0",
                balance: "0",
                fiatBalance: 0,
                network: "aptos",
                account: {
                    asset: "APT",
                    price: "0",
                },
                tokenHoldings: {
                    tokens: [],
                },
                transactions: [],
            },
        };
    }

    async getWalletDetails(address: string): Promise<any> {
        const url = `${this._baseUrl}/api/aptos/address/${encodeURIComponent(address)}`;

        try {
            return await this._httpWrapper.sendRequest("get", url);
        } catch (error) {
            console.error("Exception in Aptos getWalletDetails:", error);
            return failedBalanceFetch(error);
        }
    }

    async requestTransactionDetails(transactionHash: string): Promise<{ data: any }> {
        return this._httpWrapper.sendRequest("get", `${this._baseUrl}/api/aptos/transaction/${encodeURIComponent(transactionHash)}`);
    }

    async requestTransactionHistory(address: string, pagination: { page: number; show?: number; cursor?: string }): Promise<any> {
        const url = `${this._baseUrl}/api/aptos/address/${encodeURIComponent(address)}/transactions`;

        try {
            return await this._httpWrapper.sendRequest("get", url, historyQueryParams(pagination));
        } catch (error) {
            console.error("Exception in Aptos requestTransactionHistory:", error);
            return { data: { transactions: [] } };
        }
    }

    async calculateTransactionFees(fromAddress: string, toAddress: string, amount: number, tokenPriceUsd: number): Promise<TransactionFeeEstimate> {
        const response = await this._httpWrapper.sendRequest<AptosEstimateResponse>("post", `${this._baseUrl}/api/aptos/transfer/estimate`, {
            fromAddress,
            toAddress,
            amountApt: String(amount),
        });
        const fee = Number(response?.data?.estimatedFeeApt || response?.data?.maxFeeApt || 0);
        const networkPrice = tokenPriceUsd || 0;
        const fiatFee = fee * networkPrice;

        return {
            fee,
            fiatFee,
            total: amount * networkPrice + fiatFee,
            networkPrice,
        };
    }

    /** Builds, signs and submits native APT locally. The mnemonic never reaches the backend. */
    async sendTransaction(params: TransactionParams): Promise<TransactionResult> {
        if (!params.mnemonic?.trim()) throw new Error("Mnemonic is required for Aptos transactions");
        if (!isValidAptosAddress(params.to)) throw new Error("Invalid Aptos recipient address");

        const signer = aptosAccountFromMnemonic(params.mnemonic);
        const expectedFrom = `${params.from || ""}`.trim();

        if (expectedFrom && signer.accountAddress.toStringLong().toLowerCase() !== expectedFrom.toLowerCase()) {
            throw new Error("Aptos signer does not match the selected wallet");
        }

        const transfer = {
            sender: signer.accountAddress,
            recipient: params.to,
            amount: aptToOctas(params.value),
        };

        // Without a limit the SDK reserves 2,000,000 gas units (about 2 APT) for the fee, and the network
        // rejects the send from any account holding less, even though a transfer costs a tiny fraction of
        // that (#212). Simulate first, then reserve only what the transfer uses plus a margin.
        const draft = await this._client.transferCoinTransaction(transfer);
        const [simulation] = await this._client.transaction.simulate.simple({
            signerPublicKey: signer.publicKey,
            transaction: draft,
            options: { estimateGasUnitPrice: true, estimateMaxGasAmount: true },
        });

        if (!simulation?.success) throw new Error(aptosSimulationErrorKey(simulation?.vm_status));

        const transaction = await this._client.transferCoinTransaction({
            ...transfer,
            options: {
                maxGasAmount: aptosMaxGasAmount(simulation.gas_used),
                gasUnitPrice: Number(simulation.gas_unit_price),
            },
        });
        const pending = await this._client.signAndSubmitTransaction({ signer, transaction });

        return {
            hash: pending.hash,
            status: "pending",
        };
    }
}
