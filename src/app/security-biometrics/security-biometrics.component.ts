import { TranslocoModule, TranslocoService } from "@jsverse/transloco";
import { Subject, takeUntil } from "rxjs";

import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, UntypedFormGroup } from "@angular/forms";
import { MatBottomSheet } from "@angular/material/bottom-sheet";
import { MatButtonModule } from "@angular/material/button";
import { ActivatedRoute, Router, RouterModule } from "@angular/router";

import { ChromeService } from "app/chrome.service";
import { HttpWrapperService } from "app/http-wrapper.service";
import { ReserveDoneSheetComponent } from "app/reserve-done-sheet/reserve-done-sheet.component";
import { ErrorService } from "app/services/error.service";
import { FaceApiService } from "app/services/face-api/face-api.service";
import {
    extractFaceClientMessage,
    FaceLockedError,
    isFaceLockedError,
    isFaceReplayDetectedError,
    parseRetryAfterSeconds,
} from "app/services/face-api/face-api.errors";
import { SeedRevealAuthorizationService } from "app/services/seed-reveal-authorization.service";
import { SigningAuthorizationService } from "app/services/signing-authorization.service";
import { FACE_ONLY_PASSPHRASE } from "app/core/security/signing-gate.util";
import { TagFlow, TagModel, TagsService } from "app/tags.service";
import { ReferralCapacityService } from "app/referral-capacity.service";
import { VaultService } from "app/vault.service";
import { WalletService } from "app/wallet.service";
import { WelcomeErrorComponent } from "app/welcome-error/welcome-error.component";
import { ZelfLoaderComponent } from "app/zelf-loader/zelf-loader.component";
import { syncDevFaceBypassFromQueryParams } from "app/utils/dev-biometrics-bypass.util";
import { BiometricsGeneralComponent } from "../biometrics-general/biometrics.component";
import { releaseAllCameraStreams } from "app/services/media-stream.service";
import { FaceCaptureService } from "app/services/face-capture.service";
import { isEncryptionKeyMismatch, sendWithSessionKeyRetry } from "app/interceptors/session-key-retry";

@Component({
    imports: [
        BiometricsGeneralComponent,
        CommonModule,
        MatButtonModule,
        ReactiveFormsModule,
        RouterModule,
        TranslocoModule,
        WelcomeErrorComponent,
        ZelfLoaderComponent,
    ],
    selector: "security-biometrics",
    styleUrls: ["./security-biometrics.component.scss"],
    templateUrl: "./security-biometrics.component.html",
})
export class SecurityBiometricsComponent implements OnInit, OnDestroy {
    private unsubscriber$: Subject<void> = new Subject<void>();
    private _canNavigate: boolean = true;

    errorMessage: string = "";
    errorTitle: string = "";
    flow: TagFlow = "";
    form!: UntypedFormGroup;
    isNew: boolean = false;
    loading: boolean = true;
    apiLoading: boolean = false;
    apiSuccess: boolean = false;
    newTagName: string = "";
    returnState: string = "";
    showBiometrics: boolean = true;
    tagObject: TagModel = new TagModel();
    zelfProof: string = "";
    facePowVerifying = false;
    faceLockCountdown = 0;
    captureNotice = "";

    private _faceLockTimer?: ReturnType<typeof setInterval>;
    private _retryCapture = false;

    constructor(
        private _activatedRoute: ActivatedRoute,
        private _bottomSheet: MatBottomSheet,
        private _chromeService: ChromeService,
        private _errorService: ErrorService,
        private _formBuilder: FormBuilder,
        private _httpWrapperService: HttpWrapperService,
        private _router: Router,
        private _tagsService: TagsService,
        private _translocoService: TranslocoService,
        private _vaultService: VaultService,
        private _walletService: WalletService,
        private _signingAuthorization: SigningAuthorizationService,
        private _faceApi: FaceApiService,
        private _changeDetectorRef: ChangeDetectorRef,
        private _referralCapacity: ReferralCapacityService,
        private _faceCaptureService: FaceCaptureService | null = null,
        private _seedReveal: SeedRevealAuthorizationService | null = null
    ) {
        this.form = this._formBuilder.group({
            hideBiometricsCheckbox: [false],
        });

        syncDevFaceBypassFromQueryParams(this._activatedRoute.snapshot.queryParams);

        this._activatedRoute.snapshot.queryParams?.return && (this.returnState = this._activatedRoute.snapshot.queryParams.return);

        this._activatedRoute.queryParams.pipe(takeUntil(this.unsubscriber$)).subscribe(async (params) => {
            syncDevFaceBypassFromQueryParams(params);
            params?.return && (this.returnState = params.return);
        });
    }

    async ngOnInit(): Promise<void> {
        let savedFlow = await this._tagsService.getFlow();

        if (!savedFlow) {
            const { wallet, wallets } = await this._walletService.getAllWalletsFromStorage();
            savedFlow = !!wallet?.name || wallets?.length ? "unlock" : "create";
        }

        this.flow = savedFlow;

        this.newTagName = await this._tagsService.getNewTagName();

        this.showBiometrics = (await this._chromeService.getItem("hideBiometricsMessage")) || false;

        this.zelfProof = await this._tagsService.getZelfProof();

        const tagObject = await this._tagsService.getTagNameObject();

        if (tagObject) this.tagObject = new TagModel(tagObject);

        this.isNew = this.flow === "create" || this.flow === "import" || (this.flow === "recover" && this.tagObject?.available);

        this.loading = false;

        this._faceApi.verifying$.pipe(takeUntil(this.unsubscriber$)).subscribe((verifying) => {
            this.facePowVerifying = verifying;
            this._changeDetectorRef.markForCheck();
        });
    }

    ngOnDestroy(): void {
        // Leaving without a successful face check (cancel, back, another screen) drops the request to see the words.
        if (!this.apiSuccess) this._seedReveal?.revoke();

        releaseAllCameraStreams();
        this._clearFaceLockTimer();
        this.unsubscriber$.next();
        this.unsubscriber$.complete();
    }

    private async _showSuccessAndContinue(callback: () => Promise<void> | void): Promise<void> {
        this.apiLoading = false;
        this.apiSuccess = true;

        await new Promise((resolve) => setTimeout(resolve, 1200));

        await callback();
    }

    get apiLoadingTextKey(): string {
        if (this.facePowVerifying || this._faceApi.verifying) {
            return "security.face_verifying";
        }

        switch (this.flow) {
            case "create":
                return "security.creating_wallet";
            case "import":
                return "security.importing_wallet";
            case "recover":
                return "security.recovering_wallet";
            default:
                return "security.retrieving_vault";
        }
    }

    get apiSuccessTextKey(): string {
        switch (this.flow) {
            case "create":
            case "import":
            case "recover":
                return "security.wallet_created";
            default:
                return "security.vault_unlocked";
        }
    }

    async _createTag(payload: any, rethrowKeyMismatch = false): Promise<void> {
        const mnemonicCount = (await this._tagsService.getMnemonicCount()) || 12;

        return this._tagsService
            .leaseTag({
                ...payload,
                type: "create",
                wordsCount: mnemonicCount,
            })
            .then(async (response) => {
                const tagObject = response.data?.tagObject;
                const pgp = response.data?.pgp;

                await this._chromeService.removeItem("flow");
                await this._chromeService.removeItem("tagName");
                await this._chromeService.removeItem("newTagName");

                const newWallet = new TagModel({ ...tagObject, pgp });
                await this._walletService.switchWallet(newWallet);
                await this._showSuccessAndContinue(() => this._redirect());
            })
            .catch((error) => this._rejectOrShow(error, rethrowKeyMismatch));
    }

    private async _decryptTag(payload: any, options?: { rethrowKeyMismatch?: boolean; usedRealPassword?: boolean }): Promise<void> {
        const zelfProof = await this._tagsService.getZelfProof();
        const userFingerprint = this._walletService.getUserFingerprint();
        const usedRealPassword =
            options?.usedRealPassword ?? Boolean(this._vaultService.password && this._vaultService.password !== FACE_ONLY_PASSPHRASE);

        try {
            const response = await this._tagsService.decryptTag({
                ...payload,
                zelfProof,
                identifier: userFingerprint.hash,
            });

            if (!response?.data || response.data.available) {
                this.onBiometricsFailed({ status: 404, error: { message: "tag_not_found", code: "NotFound" } });
                return;
            }

            await this._chromeService.removeItem("flow");
            await this._chromeService.removeItem("tagName");
            await this._chromeService.removeItem("newTagName");

            const currentWallet = await this._walletService.getCurrentWallet?.();
            const newWallet = new TagModel(response.data);

            if (usedRealPassword || currentWallet?.publicData?.hasPassword === "true") {
                newWallet.updatePublicData({ hasPassword: "true" });
                newWallet.hasPassword = true;
            }

            await this._walletService.switchWallet(newWallet);

            // #88: only a face decrypt that succeeded on this screen, started from a signing screen, approves it.
            if (this._isSigningReturn()) this._signingAuthorization.approvePending();
            else this._signingAuthorization.revoke();

            // #179: the same face check already proves who asked to see the words; don't ask for the password again.
            if (SeedRevealAuthorizationService.isSeedReturn(this.returnState)) this._seedReveal?.approvePending();
            else this._seedReveal?.revoke();

            await this._showSuccessAndContinue(() => this._redirect());
        } catch (error) {
            if (options?.rethrowKeyMismatch && isEncryptionKeyMismatch(error)) throw error;

            this.onBiometricsFailed(error);
        }
    }

    private async _importTag(payload: any, rethrowKeyMismatch = false): Promise<void> {
        return this._tagsService
            .leaseTag({
                ...payload,
                type: "import",
            })
            .then(async (response) => {
                this._vaultService.mnemonic = "";

                const tagObject = response.data?.tagObject;
                const pgp = response.data?.pgp;

                await this._chromeService.removeItem("flow");
                await this._chromeService.removeItem("tagName");
                await this._chromeService.removeItem("newTagName");

                const newWallet = new TagModel({ ...tagObject, pgp });
                await this._walletService.switchWallet(newWallet);
                await this._showSuccessAndContinue(() => this._redirect());
            })
            .catch((error) => this._rejectOrShow(error, rethrowKeyMismatch));
    }

    private async _tagLeaseRecovery(payload: any, rethrowKeyMismatch = false): Promise<void> {
        return this._tagsService
            .leaseRecovery({
                ...payload,
                zelfProof: this.zelfProof,
                newTagName: this.newTagName,
            })
            .then(async (response) => {
                const tagObject = response.data?.tagObject;
                const pgp = response.data?.pgp;

                await this._chromeService.removeItem("flow");
                await this._chromeService.removeItem("tagName");
                await this._chromeService.removeItem("newTagName");

                const newWallet = new TagModel({ ...tagObject, pgp });
                await this._walletService.switchWallet(newWallet);
                await this._showSuccessAndContinue(() => {
                    this._bottomSheet.open(ReserveDoneSheetComponent, {
                        backdropClass: "zelf-backdrop",
                        panelClass: "zelf-bottom-sheet",
                        data: { zelfName: newWallet.fullTagName, domain: newWallet.domain },
                    });
                });
            })
            .catch((error) => this._rejectOrShow(error, rethrowKeyMismatch));
    }

    private _rejectOrShow(error: unknown, rethrowKeyMismatch: boolean): void {
        if (rethrowKeyMismatch && isEncryptionKeyMismatch(error)) throw error;

        this.onBiometricsFailed(error);
    }

    /** #88: screens whose pending signature this face step may approve (one-time, per request). */
    private _isSigningReturn(): boolean {
        return ["/send/confirmation", "/swap", "/dapp/sign"].includes((this.returnState || "").split("?")[0]);
    }

    private _redirect(): void {
        if (this.returnState) {
            let cleanReturn = this.returnState;
            if (cleanReturn.includes("?")) {
                cleanReturn = cleanReturn.split("?")[0];
            }
            this._router.navigate([cleanReturn], { replaceUrl: true });

            return;
        }

        this._router.navigate(["/welcome/complete"]);
    }

    canNavigateAway(): boolean {
        return this.apiSuccess || this._canNavigate;
    }

    canNavigateAwayHandler(canNavigate: boolean = false): void {
        this._canNavigate = canNavigate;
    }

    private async _healWalletRequiresPassword(): Promise<void> {
        try {
            const wallet = (await this._walletService.getCurrentWallet?.()) as TagModel | null;
            if (wallet && wallet.publicData) {
                wallet.updatePublicData({ hasPassword: "true" });
                wallet.hasPassword = true;
                await this._walletService.updateWallet?.(wallet);
            }
        } catch {
            // Non-blocking heal
        }
    }

    goBack(): void {
        if (this._retryCapture) {
            this._retryCapture = false;
            this._canNavigate = true;
            this.errorTitle = "";
            this.errorMessage = "";
            this.apiLoading = false;
            this.apiSuccess = false;
            this.showBiometrics = false;
            this._changeDetectorRef.detectChanges();
            this.showBiometrics = true;
            return;
        }

        this._canNavigate = true;
        releaseAllCameraStreams();
        this._signingAuthorization.revoke();
        this._seedReveal?.revoke();
        this.errorTitle = "";
        this.errorMessage = "";

        if (this._vaultService.securityType !== "withoutPassword") {
            this._vaultService.password = "";
        }

        if (this.returnState) {
            let cleanReturn = this.returnState;
            if (cleanReturn.includes("?")) {
                cleanReturn = cleanReturn.split("?")[0];
            }
            this._router.navigate([cleanReturn]);
        } else this._router.navigate(["/security/password"]);
    }

    onBiometricsFailed = (exception: any): void => {
        this._signingAuthorization.revoke();
        this.apiLoading = false;
        this.apiSuccess = false;

        if (exception instanceof FaceLockedError || isFaceLockedError(exception)) {
            const retryAfter =
                exception instanceof FaceLockedError ? exception.retryAfterSeconds : parseRetryAfterSeconds(exception);
            this._startFaceLockCountdown(retryAfter);
            return;
        }

        if (isFaceReplayDetectedError(exception)) {
            this._returnToFaceCapture(this._errorService.translateFaceReplay(extractFaceClientMessage(exception)));
            return;
        }

        if (isEncryptionKeyMismatch(exception)) this._retryCapture = true;

        const errorKey = this._errorService.resolveErrorKey(exception);

        if (errorKey === "REFERRAL_LIMIT_REACHED") {
            void this._tagsService.setReferral("");
            this.errorTitle = this._translocoService.translate("errors.generic_title");
            this.errorMessage = this._translocoService.translate("welcome.referral_limit_reached");
            return;
        }

        if (errorKey === "face_locked") {
            this._startFaceLockCountdown(parseRetryAfterSeconds(exception));
            return;
        }

        if (this._errorService.isLivenessError(errorKey)) {
            this.errorTitle = this._translocoService.translate("errors.liveness_failed");
            this.errorMessage = this._translocoService.translate("errors.liveness_failed_help");
            return;
        }

        if (
            this._isSigningReturn() &&
            (errorKey === "ERR_PASSWORD_REQUIRED" ||
                errorKey === "ERR_INVALID_PASSWORD" ||
                errorKey === "incorrect_passphrase" ||
                errorKey === "ERR_MISSING_PASSWORD")
        ) {
            if (this._vaultService.securityType === "withoutPassword") {
                this._vaultService.securityType = "password";
            }
            void this._healWalletRequiresPassword();
            this.goBack();
            return;
        }

        this.errorTitle = this._translocoService.translate("errors.generic_title");
        this.errorMessage = this._errorService.translateErrorMessage(errorKey, "errors.generic_identity");
    };

    onBiometricsScanned = async (plainImage: string): Promise<void> => {
        this.captureNotice = "";
        this.apiLoading = true;
        this.apiSuccess = false;

        const referralTagName = await this._tagsService.getReferral();
        const domain = await this._tagsService.getDomain();

        if ((this.flow === "create" || this.flow === "import") && referralTagName) {
            const blocked = await this._referralCapacity.blocksNewReferral(referralTagName, domain);

            if (blocked) {
                await this._tagsService.setReferral("");
                this.apiLoading = false;
                this.errorTitle = this._translocoService.translate("errors.generic_title");
                this.errorMessage = this._translocoService.translate("welcome.referral_limit_reached");
                return;
            }
        }

        const tagName =
            this.flow === "import"
                ? await this._tagsService.getGivenTagName()
                : this.flow === "create"
                  ? await this._tagsService.getNewTagName()
                  : await this._tagsService.getTagName();

        let face = plainImage;
        let password = this._vaultService.password || "";
        let mnemonic = this._vaultService.mnemonic || "";
        const usedRealPassword = Boolean(password && password !== FACE_ONLY_PASSPHRASE);

        const attempt = async () => {
            const payload: any = {
                faceBase64: await this._encryptFace(face),
                os: "DESKTOP",
                password: await this._httpWrapperService.encryptMessage(password),
                referralTagName,
                domain,
                tagName,
            };

            if (this.flow === "import") {
                payload.mnemonic = await this._httpWrapperService.encryptMessage(mnemonic);
                await this._importTag(payload, true);
                return;
            }

            if (this.flow === "create") {
                await this._createTag(payload, true);
                return;
            }

            if (this.flow === "recover") {
                await this._tagLeaseRecovery(payload, true);
                return;
            }

            await this._decryptTag(payload, { rethrowKeyMismatch: true, usedRealPassword });
        };

        try {
            await sendWithSessionKeyRetry(attempt);
        } catch (error) {
            this.onBiometricsFailed(error);
        } finally {
            face = "";
            password = "";
            mnemonic = "";
        }
    };

    private async _encryptFace(plainImage: string): Promise<string> {
        if (this._faceCaptureService) return this._faceCaptureService.encryptCapturePayload(plainImage);

        return this._httpWrapperService.encryptMessage(plainImage);
    }

    async startBiometrics(): Promise<void> {
        this._chromeService.setItem("hideBiometricsMessage", this.form.controls.hideBiometricsCheckbox.value);

        this.showBiometrics = true;
    }

    private _startFaceLockCountdown(retryAfterSeconds: number): void {
        this._clearFaceLockTimer();
        this.faceLockCountdown = Math.max(0, Math.floor(retryAfterSeconds));
        this._applyFaceLockMessage();
        if (this.faceLockCountdown <= 0) return;

        this._faceLockTimer = setInterval(() => {
            this.faceLockCountdown = Math.max(0, this.faceLockCountdown - 1);
            this._applyFaceLockMessage();
            if (this.faceLockCountdown <= 0) {
                this._clearFaceLockTimer();
            }
        }, 1000);
    }

    private _applyFaceLockMessage(): void {
        const { title, message } = this._errorService.translateFaceLocked(this.faceLockCountdown);
        this.errorTitle = title;
        this.errorMessage = message;
    }

    private _returnToFaceCapture(message: string): void {
        this.apiLoading = false;
        this.apiSuccess = false;
        this.errorTitle = "";
        this.errorMessage = "";
        this.captureNotice = message;
        this.showBiometrics = true;
        this._changeDetectorRef.markForCheck();
    }

    private _clearFaceLockTimer(): void {
        if (this._faceLockTimer) {
            clearInterval(this._faceLockTimer);
            this._faceLockTimer = undefined;
        }
    }
}
