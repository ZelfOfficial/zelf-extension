import { NgClass, NgFor, NgIf, NgTemplateOutlet } from "@angular/common";
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, UntypedFormGroup, Validators } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatProgressSpinnerModule } from "@angular/material/progress-spinner";
import { MatSnackBar } from "@angular/material/snack-bar";
import { ActivatedRoute, Router } from "@angular/router";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";

import { FACE_ONLY_PASSPHRASE, SigningGateInput, resolveSigningGate, signingNeedsFace } from "app/core/security/signing-gate.util";
import { mapTransactionErrorToTranslationKey } from "app/core/utils/user-facing-transaction-error.util";
import { previewProofSecurity, proofRequiresPassword } from "app/onboarding-stack";
import { DisplayAmountPipe } from "app/pipes/display-number.pipe";
import { SigningAuthorizationService } from "app/services/signing-authorization.service";
import { StellarService, StellarTrustlineOverview } from "app/services/stellar.service";
import {
    canAffordNewTrustline,
    CURATED_STELLAR_ASSETS,
    CuratedStellarAsset,
    findTrustline,
    shortStellarKey,
    StellarTrustline,
    trustlineCanBeRemoved,
    trustlineKey,
    validateTrustlineAsset,
} from "app/services/stellar-trustline.util";
import { TagModel, TagsService } from "app/tags.service";
import { VaultService } from "app/vault.service";
import { WalletService } from "app/wallet.service";
import { ZelfIdsService } from "app/zelf-ids.service";
import { ZelfLoaderComponent } from "app/zelf-loader/zelf-loader.component";
import { PendingTrustlineOperation, StellarTrustlineFlowService } from "./stellar-trustline-flow.service";

export interface CuratedTrustlineRow extends CuratedStellarAsset {
    line?: StellarTrustline;
}

/**
 * #147: lets the user add a Stellar trustline (USDC, EURC or any CODE + issuer) so the account can receive
 * that asset, and remove it when its balance is 0. Each trustline locks one base reserve (0.5 XLM today).
 * Signing follows the #88 rule (core/security/signing-gate.util.ts), like Send and Swap.
 */
@Component({
    imports: [
        DisplayAmountPipe,
        MatButtonModule,
        MatProgressSpinnerModule,
        NgClass,
        NgFor,
        NgIf,
        NgTemplateOutlet,
        ReactiveFormsModule,
        TranslocoModule,
        ZelfLoaderComponent,
    ],
    selector: "stellar-assets",
    styleUrls: ["./stellar-assets.component.scss"],
    templateUrl: "./stellar-assets.component.html",
})
export class StellarAssetsComponent implements OnInit, OnDestroy {
    private _mnemonics: string = "";
    /** Password/PIN typed before this change's face step. Only honoured with a face approval for this change (#88). */
    private _carriedSecret: string = "";
    private _gateInterval: ReturnType<typeof setInterval> | null = null;

    address: string = "";
    form!: UntypedFormGroup;
    customForm!: UntypedFormGroup;
    isFaceOnly: boolean = false;
    loading: boolean = true;
    loadErrorKey: string = "";
    overview: StellarTrustlineOverview | null = null;
    passwordError: boolean = false;
    passwordSet: boolean = false;
    pending: PendingTrustlineOperation | null = null;
    remainingAttempts: number = 0;
    requiresBiometrics: boolean = false;
    sending: boolean = false;
    showPassword: boolean = false;
    wallet?: TagModel;

    readonly shortKey = shortStellarKey;

    constructor(
        private _activatedRoute: ActivatedRoute,
        private _changeDetectorRef: ChangeDetectorRef,
        private _flow: StellarTrustlineFlowService,
        private _formBuilder: FormBuilder,
        private _router: Router,
        private _signingAuthorization: SigningAuthorizationService,
        private _snackBar: MatSnackBar,
        private _stellarService: StellarService,
        private _tagsService: TagsService,
        private _translocoService: TranslocoService,
        private _vaultService: VaultService,
        private _walletService: WalletService,
        private _zelfIdsService?: ZelfIdsService
    ) {
        this.remainingAttempts = this._vaultService.remainingAttempts;

        this._mnemonics = "";
        this._carriedSecret = this._vaultService.password;

        this._vaultService.mnemonic = "";
        this._vaultService.password = "";

        this.form = this._formBuilder.group({ password: ["", [Validators.required]] });
        this.customForm = this._formBuilder.group({
            code: ["", [Validators.required, Validators.maxLength(12)]],
            issuer: ["", [Validators.required]],
        });
    }

    async ngOnInit(): Promise<void> {
        const from = this._activatedRoute.snapshot?.queryParams?.["from"];

        if (from) {
            // Opened from Token detail / Receive: start clean. Coming back from the face step has no `from`.
            this._flow.clear();
            this._flow.setOrigin(from);
            this._signingAuthorization.revoke();
        }

        this.wallet = ((await this._walletService.getCurrentWallet()) as TagModel) || undefined;
        this.address = (this.wallet?.publicData?.xlmAddress || "").trim();
        this.pending = this._flow.pending;

        await this._checkPasswordlessWallet();
        await this.loadOverview();
        await this._refreshSigningGate();

        this._gateInterval = setInterval(() => void this._refreshSigningGate(), 1000);
    }

    ngOnDestroy(): void {
        if (this._gateInterval) clearInterval(this._gateInterval);

        this._mnemonics = "";
    }

    async loadOverview(): Promise<void> {
        this.loading = true;
        this.loadErrorKey = "";

        if (!this.address) {
            this.overview = null;
            this.loadErrorKey = "stellar_assets.no_address";
            this.loading = false;

            return;
        }

        try {
            this.overview = await this._stellarService.getTrustlineOverview(this.address);
        } catch (error: unknown) {
            console.error("Stellar trustlines could not be loaded", error);
            this.overview = null;
            this.loadErrorKey = "stellar_assets.load_error";
        } finally {
            this.loading = false;
            this._changeDetectorRef.detectChanges();
        }
    }

    get curatedRows(): CuratedTrustlineRow[] {
        const lines = this.overview?.trustlines || [];

        return CURATED_STELLAR_ASSETS.map((asset) => ({ ...asset, line: findTrustline(lines, asset.code, asset.issuer) }));
    }

    /** Active trustlines that are not in the curated list. */
    get otherTrustlines(): StellarTrustline[] {
        const curated = new Set(CURATED_STELLAR_ASSETS.map((a) => trustlineKey(a.code, a.issuer)));

        return (this.overview?.trustlines || []).filter((l) => !curated.has(trustlineKey(l.code, l.issuer)));
    }

    get canAddTrustline(): boolean {
        const o = this.overview;

        return !!o && o.accountExists && canAffordNewTrustline(o.nativeBalanceXlm, o.minReserveXlm, o.baseReserveXlm, o.feeXlm);
    }

    /** XLM the account needs (in total) before it can add one more trustline. */
    get xlmNeededForTrustline(): number {
        const o = this.overview;

        if (!o) return 0;

        return Number((o.minReserveXlm + o.baseReserveXlm + o.feeXlm).toFixed(7));
    }

    get hasCredentials(): boolean {
        return this.passwordSet || !!this.form.get("password")?.value || !!(this._carriedSecret || "").trim();
    }

    canRemove(line: StellarTrustline | undefined): boolean {
        return trustlineCanBeRemoved(line);
    }

    startAdd(asset: { code: string; issuer: string; name?: string; issuerName?: string }): void {
        if (this.sending) return;

        let clean: { code: string; issuer: string };

        try {
            clean = validateTrustlineAsset(asset.code, asset.issuer, this.address);
        } catch (error: unknown) {
            this.openErrorSnackBar(mapTransactionErrorToTranslationKey(error));

            return;
        }

        if (!this.overview?.accountExists) {
            this.openErrorSnackBar("errors.stellar_trustline_account_not_funded");

            return;
        }

        if (findTrustline(this.overview.trustlines, clean.code, clean.issuer)) {
            this.openErrorSnackBar("errors.stellar_trustline_exists");

            return;
        }

        if (!this.canAddTrustline) {
            this.openErrorSnackBar("errors.stellar_trustline_reserve");

            return;
        }

        const known = CURATED_STELLAR_ASSETS.find((a) => trustlineKey(a.code, a.issuer) === trustlineKey(clean.code, clean.issuer));

        this._setPending({
            code: clean.code,
            issuer: clean.issuer,
            action: "add",
            name: asset.name || known?.name,
            issuerName: asset.issuerName || known?.issuerName,
        });
    }

    startAddCustom(): void {
        const { code, issuer } = this.customForm.value || {};

        this.startAdd({ code: code || "", issuer: issuer || "" });
    }

    startRemove(line: StellarTrustline | undefined, known?: CuratedStellarAsset): void {
        if (this.sending || !line) return;

        if (!trustlineCanBeRemoved(line)) {
            this.openErrorSnackBar("errors.stellar_trustline_has_balance");

            return;
        }

        this._setPending({ code: line.code, issuer: line.issuer, action: "remove", name: known?.name, issuerName: known?.issuerName });
    }

    cancelPending(): void {
        this.pending = null;
        this._flow.pending = null;
        this._signingAuthorization.revoke();
        this._carriedSecret = "";
        this._vaultService.password = "";
        this.passwordError = false;
        this.form.reset({ password: "" });

        void this._refreshSigningGate();
    }

    async goBack(): Promise<void> {
        if (this.pending) {
            this.cancelPending();

            return;
        }

        const backTo = this._flow.backTo;

        this._signingAuthorization.revoke();
        this._flow.clear();

        await this._router.navigate([backTo]);
    }

    toggleShowPassword(): void {
        this.showPassword = !this.showPassword;
    }

    async goToBiometrics(): Promise<void> {
        if (!this.pending || this.sending) return;

        if (!this.isFaceOnly && !this._passwordForFaceStep()) {
            await this._refreshSigningGate();
            this.openErrorSnackBar("errors.empty_password");

            return;
        }

        await this._beginFaceStep();
    }

    /** #88 signing rule (core/security/signing-gate.util.ts). Never signs without a fresh password/PIN or face step. */
    async confirm(): Promise<void> {
        const pending = this.pending;

        if (this.sending || !pending) return;

        const gate = resolveSigningGate(await this._signingGateInput());

        if (gate.action === "ask-secret") {
            await this._refreshSigningGate();
            this.openErrorSnackBar("errors.empty_password");

            return;
        }

        if (gate.action === "face") {
            this.requiresBiometrics = true;
            await this._beginFaceStep();

            return;
        }

        if (gate.consumeApproval && !this._signingAuthorization.consume(this._signingScope())) {
            this._signingAuthorization.revoke();
            this._carriedSecret = "";
            this.passwordSet = false;
            this.requiresBiometrics = true;
            await this._refreshSigningGate();
            this.openErrorSnackBar("errors.empty_password");

            return;
        }

        this._mnemonics = await this._decryptSeed(gate.passphrase);

        if (!this._mnemonics) return;

        this.sending = true;

        try {
            await this._stellarService.changeTrustline({
                mnemonic: this._mnemonics,
                code: pending.code,
                issuer: pending.issuer,
                action: pending.action,
                expectedAddress: this.address,
            });

            this.pending = null;
            this._flow.pending = null;
            this.form.reset({ password: "" });
            this.customForm.reset({ code: "", issuer: "" });

            this.openSnackBar(pending.action === "add" ? "stellar_assets.added" : "stellar_assets.removed", { code: pending.code });

            await this.loadOverview();
        } catch (error: unknown) {
            console.error("Stellar trustline change failed", error);
            this.openErrorSnackBar(mapTransactionErrorToTranslationKey(error));
        } finally {
            this._mnemonics = "";
            this._carriedSecret = "";
            this.sending = false;

            await this._refreshSigningGate();
        }
    }

    openErrorSnackBar(key: string): void {
        this.openSnackBar(key);
    }

    openSnackBar(key: string, params?: Record<string, unknown>): void {
        this._snackBar.open(this._translocoService.translate(key, params), this._translocoService.translate("common.close"), {
            duration: 5000,
            panelClass: "zelf-snackbar",
            verticalPosition: "top",
        });
    }

    private _setPending(operation: PendingTrustlineOperation): void {
        // A new change never inherits a face approval or a password typed for another one.
        this._signingAuthorization.revoke();
        this._carriedSecret = "";
        this.passwordError = false;
        this.form.reset({ password: "" });

        this.pending = operation;
        this._flow.pending = operation;

        void this._refreshSigningGate();
    }

    /** #88: binds a face approval to this exact change (wallet, account, asset, add/remove). */
    _signingScope(): string {
        const p = this.pending;

        if (!p || !this.address) return "";

        const tagName = this.wallet?.fullTagName || this.wallet?.tagName || "";

        return ["stellar", "changetrust", tagName, this.address, trustlineKey(p.code, p.issuer), p.action].join("|").toLowerCase();
    }

    private async _signingGateInput(): Promise<SigningGateInput> {
        return {
            faceOnly: this.isFaceOnly,
            hasVaultKeys: !!(this.wallet?.pgp?.encryptedMessage && this.wallet?.pgp?.privateKey),
            windowOpen: !(await this._vaultService.biometricsRequired()),
            faceApproved: this._signingAuthorization.has(this._signingScope()),
            typedSecret: this.form?.get("password")?.value || "",
            carriedSecret: this._carriedSecret,
        };
    }

    /** Which button (Verify = face / Confirm) and whether the password/PIN field is shown. Never decrypts. */
    private async _refreshSigningGate(): Promise<void> {
        const input = await this._signingGateInput();

        this.requiresBiometrics = signingNeedsFace(input);
        this.passwordSet = this.isFaceOnly || (input.faceApproved && input.hasVaultKeys && !!(input.carriedSecret || "").trim());

        this._changeDetectorRef.detectChanges();
    }

    /** Decrypts the local seed with this passphrase. Wrong passphrase / expired keys: returns "" and nothing is signed. */
    private async _decryptSeed(passphrase: string): Promise<string> {
        const encryptedMessage = this.wallet?.pgp?.encryptedMessage as string;
        const privateKeyArmoured = this.wallet?.pgp?.privateKey as string;

        try {
            const raw = await this._vaultService.decryptMessage(encryptedMessage, privateKeyArmoured, passphrase);

            this.passwordError = false;

            return JSON.parse(raw)?.mnemonic?.trim()?.toLowerCase() || "";
        } catch (error: any) {
            this._carriedSecret = "";
            this.form?.get("password")?.setValue("");
            this.wallet = ((await this._walletService.getCurrentWallet()) as TagModel) || this.wallet;
            this.remainingAttempts = this._vaultService.remainingAttempts;

            const expired = error === "expired" || error?.message === "expired";
            const keysGone = !this.wallet?.pgp?.encryptedMessage || !this.wallet?.pgp?.privateKey;

            this.passwordError = !expired && !keysGone && !this.isFaceOnly;

            if (expired || keysGone) this.openErrorSnackBar("errors.private_key_locked");

            await this._refreshSigningGate();

            return "";
        }
    }

    /** Password/PIN to send with the face decrypt API (form, then carried from the pre-face step). */
    private _passwordForFaceStep(): string {
        if (this.isFaceOnly) return FACE_ONLY_PASSPHRASE;

        const typed = (this.form?.get("password")?.value || "").trim();

        return typed || (this._carriedSecret || "").trim();
    }

    /** Starts the face step for the pending change; the face screen comes back to /stellar-assets. */
    private async _beginFaceStep(): Promise<void> {
        await this._checkPasswordlessWallet();

        const secret = this._passwordForFaceStep();

        if (!this.isFaceOnly && !secret) {
            this.passwordSet = false;
            await this._refreshSigningGate();
            this.openErrorSnackBar("errors.empty_password");

            return;
        }

        const tagName = (this.wallet?.tagName || this.wallet?.publicData?.tagName || this.wallet?.name || "") as string;
        const domain = (this.wallet?.domain || this.wallet?.publicData?.domain || "zelf") as string;
        const zelfProof = this.wallet?.zelfProof || "";

        await this._tagsService.setFlow("unlock");
        await this._tagsService.setTagName(tagName);
        await this._tagsService.setDomain?.(domain);
        if (zelfProof) await this._tagsService.setZelfProof?.(zelfProof);

        await this._zelfIdsService?.setFlow?.("unlock");
        await this._zelfIdsService?.setTagName?.(tagName);
        await this._zelfIdsService?.setDomain?.(domain);
        if (zelfProof) await this._zelfIdsService?.setZelfProof?.(zelfProof);

        this._vaultService.password = secret;

        if (!this.isFaceOnly) this._carriedSecret = secret;

        // #88: the face screen can only approve this exact change.
        this._signingAuthorization.requestAuthorization(this._signingScope());

        await this._router.navigate(["/security/biometrics"], { queryParams: { return: "/stellar-assets" } });
    }

    private async _checkPasswordlessWallet(): Promise<void> {
        if (!this.wallet?.publicData) return;

        const publicData = this.wallet.publicData as any;

        let requiresPassword: boolean | undefined = publicData.hasPassword === "true" ? true : publicData.hasPassword === "false" ? false : undefined;

        if (requiresPassword !== true) {
            try {
                const zelfProof =
                    this.wallet.zelfProof || (await this._zelfIdsService?.getZelfProof?.()) || (await this._tagsService?.getZelfProof?.()) || "";

                if (zelfProof && (this._zelfIdsService?.previewZelfProof || this._tagsService?.previewZelfProof)) {
                    const preview = await previewProofSecurity(
                        zelfProof,
                        (proof) => this._zelfIdsService?.previewZelfProof?.({ zelfProof: proof, os: "DESKTOP" }) ?? Promise.resolve(null),
                        (proof) => this._tagsService?.previewZelfProof?.({ zelfProof: proof, os: "DESKTOP" }) ?? Promise.resolve(null)
                    );

                    if (preview) {
                        this._zelfIdsService?.mergePreviewSecurity?.(this.wallet, preview);
                        this._tagsService?.mergePreviewSecurity?.(this.wallet, preview);
                        await this._walletService?.updateWallet?.(this.wallet);
                    }

                    const resolved = proofRequiresPassword(preview?.passwordLayer, this.wallet.publicData?.hasPassword);

                    if (resolved !== undefined) requiresPassword = resolved;
                }
            } catch {
                // Unknown metadata: keep the fallback (never skip the password field when undefined).
            }
        }

        this.isFaceOnly = requiresPassword === false;

        if (this.isFaceOnly) {
            this._vaultService.securityType = "withoutPassword";
            this.passwordSet = true;
        } else if (publicData.st === "pin") {
            this._vaultService.securityType = "pin";
        } else {
            this._vaultService.securityType = "password";
        }
    }
}
