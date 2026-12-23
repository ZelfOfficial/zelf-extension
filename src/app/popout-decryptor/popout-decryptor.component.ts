import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild } from "@angular/core";
import { FlexLayoutModule } from "@angular/flex-layout";
import { FormsModule } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatProgressBarModule } from "@angular/material/progress-bar";
import { MatProgressSpinnerModule } from "@angular/material/progress-spinner";
import { Router, RouterModule } from "@angular/router";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";
import * as faceapi from "@vladmandic/face-api";
import { WebcamComponent, WebcamImage, WebcamInitError, WebcamModule } from "ngx-webcam";
import { Observable, Subject, takeUntil } from "rxjs";

import { ChromeService } from "app/chrome.service";
import { HttpWrapperService } from "app/http-wrapper.service";
import { sendWithSessionKeyRetry } from "app/interceptors/session-key-retry";
import { AuthService } from "app/services/auth.service";
import { CaptureSignalReport, VideoInputSummary } from "app/services/capture-signals.service";
import { ErrorService } from "app/services/error.service";
import { FaceCaptureService } from "app/services/face-capture.service";
import { isCameraAbortError } from "app/services/media-stream.service";
import { ZelfKeysService } from "app/services/zelf-keys.service";
import { TagModel } from "app/tags.service";
import { ThemeService } from "app/theme.service";
import { VaultService } from "app/vault.service";
import { SuperappPendingKeysOperation, ZelfKeysOperationAction } from "@shared/types/superapp.types";
import { ZelfKeysPlanLimitCoordinator } from "app/zelf-keys/plan-limits/zelf-keys-plan-limit.coordinator";
import { isPlanLimitReachedError } from "app/zelf-keys/plan-limits/zelf-keys-plan-limits.util";
import { PopoutCommunicationService } from "../services/popout-communication.service";
import { WalletService } from "../wallet.service";

export interface BiometricData {
    faceBase64: string;
    password?: string;
    retrievedData?: any;
}

@Component({
    imports: [
        CommonModule,
        FlexLayoutModule,
        FormsModule,
        MatButtonModule,
        MatProgressBarModule,
        MatProgressSpinnerModule,
        RouterModule,
        TranslocoModule,
        WebcamModule,
    ],
    selector: "popout-decryptor",
    styleUrls: ["./popout-decryptor.component.scss"],
    templateUrl: "./popout-decryptor.component.html",
})
export class PopoutDecryptorComponent implements OnInit, OnDestroy {
    @ViewChild("maskResult", { static: false }) public maskResultCanvasRef: ElementRef | undefined;
    @ViewChild("toSend", { static: false }) public ToSendCanvasRef: ElementRef | undefined;
    @ViewChild("webcam", { static: false }) public webcamRef?: WebcamComponent;

    @Input() mode: "popup" | "embedded" = "popup";

    @Output() close = new EventEmitter<void>();
    @Output() decryptedData = new EventEmitter<any>();

    private _destroy$ = new Subject<void>();
    private _intervals: any = {};
    private _takePicture$ = new Subject<void>();
    private _biometricsInitialized = false;
    private _pendingSuperappOperation: SuperappPendingKeysOperation | null = null;
    private _previewClosed = false;
    private _modelsReady = false;
    /** One detection at a time: on CPU each one takes seconds and they would pile up. */
    private _detecting = false;
    private _previewReady = false;
    private _unbindPreview: () => void = () => undefined;

    cameraAttached = true;

    aspectRatio = 0.75;

    camera = {
        isLoading: true,
        hasPermissions: true,
        isLowQuality: false,
        dimensions: {
            video: { width: 0, height: 0, max: { width: 400, height: 300 } },
            real: { width: 0, height: 0, offsetX: 0, offsetY: 0 },
        } as { [key: string]: { width: number; height: number; offsetX?: number; offsetY?: number; max?: { width: number; height: number } } },
        configuration: {
            facingMode: { ideal: "user" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
        } as Record<string, any>,
    };

    error: string | null = null;
    errorFace: any = null;
    /** This browser cannot run the face models (#232). */
    modelsFailed = false;
    signalReport: CaptureSignalReport | null = null;
    videoInputs: VideoInputSummary[] = [];
    selectedDeviceId = "";

    face = {
        video: { center: { x: 0, y: 0 }, radius: { x: 0, y: 0 }, margin: { x: 0, y: 0 } },
        real: { center: { x: 0, y: 0 }, radius: { x: 0, y: 0 }, margin: { x: 0, y: 0 } },
        minHeight: 80,
        minPixels: 80,
        successPosition: 0,
        threshold: 0.1,
    };

    lastFace: any;
    record: any = {};
    superappAction: ZelfKeysOperationAction | null = null;
    superappAppName = "";
    superappResult: Record<string, any> | null = null;
    awaitingMasterPassword = false;
    checkingZns = false;
    masterPassword = "";
    showMasterPassword = false;

    response = {
        base64Image: "",
        isLoading: false,
    };

    wallet!: Partial<TagModel>;

    constructor(
        private _authService: AuthService,
        private _changeDetectorRef: ChangeDetectorRef,
        private _chromeService: ChromeService,
        private _errorService: ErrorService,
        private _httpWrapperService: HttpWrapperService,
        private _popoutCommunicationService: PopoutCommunicationService,
        private _planLimits: ZelfKeysPlanLimitCoordinator,
        private _router: Router,
        private _themeService: ThemeService,
        private _translocoService: TranslocoService,
        private _vaultService: VaultService,
        private _walletService: WalletService,
        private _zelfKeysService: ZelfKeysService,
        private _faceCaptureService: FaceCaptureService
    ) {
        this._getRecordForDecryptingFromService();
        this._initializeDecryptionData();
    }

    async ngOnInit(): Promise<void> {
        this._unbindPreview = this._faceCaptureService.watchPreviewLifecycle({
            onHidden: () => this._pausePreview(),
            onResume: () => this._resumePreview(),
        });
        this._getRecordForDecryptingFromService();
        await this._loadPendingSuperappOperation();

        const hasWallet = await this._setWallet();
        if (!hasWallet) return;

        this._setupCloseMessageListener();

        if (this.superappAction === "create") {
            await this._gateCreateOnPlan();
            return;
        }

        await this._continueSecureFlow();
    }

    ngOnDestroy(): void {
        this._clearPreviewIntervals();
        this._unbindPreview();
        this._previewClosed = true;
        this._popoutCommunicationService.clearDecryptionData();
        this._faceCaptureService.releaseCamera(this._previewVideo());

        this._destroy$.next();
        this._destroy$.complete();
    }

    get dataTypeIcon(): string {
        switch (this.recordType) {
            case "note":
            case "notes":
                return "note";
            case "credit_card":
            case "payment-card":
                return "credit_card";
            case "zotp":
                return "key";
            case "wallet":
                return "wallet";
            default:
                return "lock";
        }
    }

    get recordType(): string {
        return this.record?.type || "password";
    }

    get operationContext(): string {
        if (this.superappAction === "create") {
            return (
                this._pendingSuperappOperation?.draft?.alias ||
                this._pendingSuperappOperation?.draft?.website ||
                this._pendingSuperappOperation?.cardDraft?.alias ||
                this._pendingSuperappOperation?.cardDraft?.cardName ||
                this._pendingSuperappOperation?.cardDraft?.bankName ||
                ""
            );
        }
        return this.record?.publicData?.title || this.record?.publicData?.website || this.record?.publicData?.cardName || "";
    }

    get isCardReveal(): boolean {
        return this.recordType === "credit_card" || this.recordType === "payment-card";
    }

    get maskedCardNumber(): string {
        const lastFour = this.superappResult?.number?.replace(/\D/g, "").slice(-4) || this.record?.publicData?.lastFour || "";
        return lastFour ? `•••• •••• •••• ${lastFour}` : "•••• •••• •••• ••••";
    }

    get cardExpiry(): string {
        const month = this.superappResult?.expiryMonth || "";
        const year = this.superappResult?.expiryYear || "";
        if (month && year) return `${month}/${String(year).slice(-2)}`;
        return this.record?.publicData?.expires || "";
    }

    get processingLabel(): string {
        return this.superappAction === "create"
            ? this._translocoService.translate("zelf_keys.popout_decryptor.create_processing")
            : this._translocoService.translate("zelf_keys.popout_decryptor.processing");
    }

    get takePicture$(): Observable<void> {
        return this._takePicture$.asObservable();
    }

    async continueToBiometrics(): Promise<void> {
        if (!this.masterPassword.trim()) return;

        this.awaitingMasterPassword = false;
        await this._initializeBiometrics();
        this._changeDetectorRef.detectChanges();
    }

    toggleMasterPasswordVisibility(): void {
        this.showMasterPassword = !this.showMasterPassword;
    }

    private async _setWallet(): Promise<boolean> {
        const wallet = await this._walletService.getFirstWalletFromStorage();

        if (!wallet?.name) {
            this._router.navigate(["/welcome-zelfid"]);

            return false;
        }

        this.wallet = wallet;

        this._changeDetectorRef.detectChanges();
        return true;
    }

    private async _continueSecureFlow(): Promise<void> {
        const needsMasterPassword = Boolean(
            this.superappAction && this.superappAction !== "reveal" && this.wallet.hasPassword
        );
        this.awaitingMasterPassword = needsMasterPassword;
        if (!this.awaitingMasterPassword) {
            await this._initializeBiometrics();
        }
        this._changeDetectorRef.detectChanges();
    }

    /** Cards are not capped. Passwords use /limits, and a 404 keeps the previous save path. */
    private async _gateCreateOnPlan(): Promise<void> {
        const isCard = this._pendingSuperappOperation?.kind === "credit_card";

        this.checkingZns = true;
        this.error = null;
        this._changeDetectorRef.detectChanges();

        let allowed = true;

        try {
            if (!isCard) {
                allowed = await this._planLimits.ensureCanAdd("password", {
                    hasMasterPassword: Boolean(this.wallet?.hasPassword),
                    masterPassword: "",
                });
            }
        } finally {
            this.checkingZns = false;
            this._changeDetectorRef.detectChanges();
        }

        if (!allowed) {
            await this._notifySuperappOperation("cancelled");
            this._closeDecryptor();

            return;
        }

        await this._continueSecureFlow();
    }

    private async _offerPasswordSlotAfterLimit(error: unknown): Promise<boolean> {
        if (!isPlanLimitReachedError(error)) return false;

        this.checkingZns = true;
        this.response.isLoading = false;
        this._changeDetectorRef.detectChanges();
        this._stopCamera();

        const outcome = await this._planLimits.recoverFromSaveError(error, "password", {
            hasMasterPassword: Boolean(this.wallet?.hasPassword),
            masterPassword: this.masterPassword || "",
        });

        this.checkingZns = false;

        if (outcome === "not-limit") {
            this._changeDetectorRef.detectChanges();

            return false;
        }

        if (outcome === "retry") {
            this.response.base64Image = "";
            this.response.isLoading = false;
            this.error = null;
            this._previewClosed = false;
            this._biometricsInitialized = false;
            this._changeDetectorRef.detectChanges();
            this._resumePreview();
            await this._initializeBiometrics();

            return true;
        }

        await this._notifySuperappOperation("cancelled");
        this._closeDecryptor();

        return true;
    }

    private _checkVideoStreamReady(): void {
        const videoNgx = this.webcamRef?.nativeVideoElement;

        if (!videoNgx) return;

        clearInterval(this._intervals.checkNgxVideo);

        this._intervals.checkNgxVideo = null;

        const onFirstFrame = () => {
            if (this._previewClosed) return;

            this._previewReady = true;
            this.camera.isLoading = false;
            this._setVideoDimensions(videoNgx);
            this._drawOvalCenterAndMask();
            void this._inspectActiveStream(videoNgx);

            if (this._modelsReady) this._startFaceDetectionInterval();

            this._changeDetectorRef.markForCheck();
        };

        if (videoNgx.readyState >= 2) {
            onFirstFrame();
            return;
        }

        videoNgx.addEventListener("loadeddata", onFirstFrame, { once: true });
    }

    private async _inspectActiveStream(videoElement: HTMLVideoElement): Promise<void> {
        const report = await this._faceCaptureService.inspectStream(videoElement);
        this.signalReport = report;
        this.videoInputs = report.videoInputs || [];
        if (report.deviceId && !this.selectedDeviceId) {
            this.selectedDeviceId = report.deviceId;
        }
        this._changeDetectorRef.markForCheck();
    }

    async onCameraChange(deviceId: string): Promise<void> {
        if (!deviceId || deviceId === this.selectedDeviceId || this._previewClosed) return;

        this.selectedDeviceId = deviceId;
        this.camera.configuration = this._faceCaptureService.buildCameraConfiguration({
            displayMode: "portrait",
            deviceId,
        });
        this._previewReady = false;
        this.cameraAttached = false;
        this._changeDetectorRef.detectChanges();
        this.cameraAttached = true;
        this._changeDetectorRef.detectChanges();
        this._startNgxVideoInterval();
    }

    private _closeDecryptor(): void {
        try {
            this._previewClosed = true;
            this._stopCamera();
            this.close.emit();

            if (this.mode === "embedded") return;

            window.close();
        } catch (error) {
            console.warn("Error closing popup:", error);
        }
    }

    /** Camera or face models not ready yet (#262). */
    get preparing(): boolean {
        return !this.modelsFailed && !this.response.isLoading && !(this._modelsReady && this._previewReady);
    }

    private async _detectFace(): Promise<void> {
        const videoNgx = this.webcamRef?.nativeVideoElement;

        if (!videoNgx || this.response.base64Image || this._detecting) return;

        this._detecting = true;

        try {
            const detection = await this._faceCaptureService.detectFacesWithLandmarks(videoNgx, 0.2);

            this.signalReport = this._faceCaptureService.lastSignalReport ?? this.signalReport;

            const context = this.maskResultCanvasRef?.nativeElement.getContext("2d", { willReadFrequently: true });

            if (!context) return;

            this._drawOvalCenterAndMask();

            if (detection.length > 0) {
                this.lastFace = detection[0];
                this.errorFace = null;

                this.camera.dimensions.real = {
                    height: videoNgx.videoHeight,
                    width: videoNgx.videoWidth,
                    offsetX: 0,
                    offsetY: 0,
                };

                this.face.real = this._getCenterAndRadius(videoNgx.videoHeight, videoNgx.videoWidth);

                this._isFaceCentered(this.lastFace.landmarks.getNose()[3]);
                this._isFaceClose(this.lastFace.landmarks);

                this._drawStatusOval(context, !this.errorFace);

                if (!this.errorFace) {
                    ++this.face.successPosition;
                } else {
                    this.face.successPosition = 0;
                }

                if (this.face.successPosition > 0) {
                    this.face.successPosition = 0;
                    this._takePicture$.next();

                    clearInterval(this._intervals.detectFace);
                }
            } else {
                this.face.successPosition = 0;

                this.errorFace = {
                    icon: "face",
                    title: this._translocoService.translate("zelf_keys.biometrics.errors.no_face_detected"),
                    subtitle: this._translocoService.translate("zelf_keys.biometrics.errors.look_at_camera"),
                };

                this._drawStatusOval(context, false);
            }

            this._changeDetectorRef.markForCheck();
        } catch (error: any) {
            console.error("Face detection error:", error);

            const context = this.maskResultCanvasRef?.nativeElement.getContext("2d");

            if (context) this._drawStatusOval(context, false);
        } finally {
            this._detecting = false;
        }
    }

    private _drawOvalCenterAndMask(): void {
        const maskResultCanvas = this.maskResultCanvasRef?.nativeElement;

        if (!maskResultCanvas) return;

        const ctx = maskResultCanvas.getContext("2d");

        if (!ctx) return;

        const videoDim = this.camera.dimensions.video;

        if (!videoDim.width || !videoDim.height) return;

        maskResultCanvas.width = videoDim.width;
        maskResultCanvas.height = videoDim.height;

        const { center, radius } = this.face.video || { center: { x: 0, y: 0 }, radius: { x: 0, y: 0 } };

        ctx.clearRect(0, 0, maskResultCanvas.width, maskResultCanvas.height);

        ctx.fillStyle = this._themeService.getCurrentThemeMaskColor();
        ctx.fillRect(0, 0, maskResultCanvas.width, maskResultCanvas.height);

        ctx.globalCompositeOperation = "destination-out";

        ctx.fillStyle = "rgba(255, 255, 255, 1)";
        ctx.beginPath();
        ctx.ellipse(center.x, center.y, radius.x, radius.y, 0, 0, 2 * Math.PI);
        ctx.fill();
        ctx.closePath();

        ctx.globalCompositeOperation = "source-over";
    }

    private _drawStatusOval(ctx: any, isOk: boolean): void {
        const { center, radius } = this.face.video || { center: { x: 0, y: 0 }, radius: { x: 0, y: 0 } };

        ctx.beginPath();
        ctx.ellipse(center.x, center.y, radius.x, radius.y, 0, 0, 2 * Math.PI);
        ctx.lineWidth = 3;
        ctx.strokeStyle = isOk ? "green" : "red";
        ctx.stroke();
        ctx.closePath();
    }

    private async _emitBiometricCapture(): Promise<void> {
        try {
            const base64Data = this.response.base64Image.split(",")[1];
            if (this.superappAction) {
                await this._executeSuperappOperation(base64Data);
                return;
            }

            const result = await this._retrieveEncryptedRecord(base64Data);

            this._handleDecryptionSuccess(result);
        } catch (error) {
            console.error("Error in biometric capture:", error);

            this._handleError(error);
        }
    }

    private async _executeSuperappOperation(faceBase64: string): Promise<void> {
        if (!this._pendingSuperappOperation || !this.superappAction) {
            throw new Error("Missing SuperApp operation");
        }

        if (this.superappAction === "create") {
            const isCard = this._pendingSuperappOperation?.kind === "credit_card";

            try {
                const item = isCard ? await this._createSuperappCard(faceBase64) : await this._createSuperappPassword(faceBase64);

                await this._notifySuperappOperation("completed", undefined, item);
                this._closeDecryptor();
            } catch (error) {
                if (!isCard && (await this._offerPasswordSlotAfterLimit(error))) return;

                throw error;
            }

            return;
        }

        if (this.superappAction === "delete") {
            await this._deleteSuperappPassword(faceBase64);
            await this._notifySuperappOperation("completed");
            this._closeDecryptor();
            return;
        }

        const result = await this._retrieveEncryptedRecord(faceBase64);
        this.superappResult = result?.data || result;
        this.response.isLoading = false;
        this._stopCamera();
        this._changeDetectorRef.detectChanges();
    }

    private async _createSuperappPassword(faceBase64: string): Promise<unknown> {
        const draft = this._pendingSuperappOperation?.draft;
        if (!draft || !this.wallet?.zelfProof) {
            throw new Error("Missing password draft or wallet proof");
        }

        let face = faceBase64;
        let sitePassword = String(draft.password || "");
        let master = String(this.masterPassword || "");

        try {
            return await sendWithSessionKeyRetry(async () => {
                const encryptedFace = await this._faceCaptureService.encryptCapturePayload(face);
                const encryptedPassword = await this._httpWrapperService.encryptMessage(sitePassword);
                const encryptedMasterPassword = this.wallet.hasPassword
                    ? await this._httpWrapperService.encryptMessage(master)
                    : undefined;

                const response = await this._zelfKeysService.storePasswordWithAuth({
                    website: draft.website,
                    username: draft.username,
                    password: encryptedPassword,
                    alias: draft.alias || undefined,
                    folder: draft.folder || undefined,
                    insideFolder: Boolean(draft.folder),
                    faceBase64: encryptedFace,
                    masterPassword: encryptedMasterPassword,
                    zelfProof: this.wallet.zelfProof,
                    name: draft.website,
                });

                return response?.data?.data || response?.data || response;
            });
        } finally {
            face = "";
            sitePassword = "";
            master = "";
        }
    }

    private async _createSuperappCard(faceBase64: string): Promise<unknown> {
        const draft = this._pendingSuperappOperation?.cardDraft;
        if (!draft || !this.wallet?.zelfProof) {
            throw new Error("Missing card draft or wallet proof");
        }

        let face = faceBase64;
        let cardNumber = String(draft.cardNumber || "");
        let cvv = String(draft.cvv || "");
        let master = String(this.masterPassword || "");

        try {
            return await sendWithSessionKeyRetry(async () => {
                const encryptedFace = await this._faceCaptureService.encryptCapturePayload(face);
                const encryptedCardNumber = await this._httpWrapperService.encryptMessage(cardNumber);
                const encryptedCvv = await this._httpWrapperService.encryptMessage(cvv);
                const encryptedMasterPassword = this.wallet.hasPassword
                    ? await this._httpWrapperService.encryptMessage(master)
                    : undefined;

                const response = await this._zelfKeysService.storeCreditCard({
                    cardName: draft.cardName,
                    cardNumber: encryptedCardNumber,
                    expiryMonth: draft.expiryMonth,
                    expiryYear: draft.expiryYear,
                    cvv: encryptedCvv,
                    bankName: draft.bankName,
                    alias: draft.alias || undefined,
                    folder: draft.folder || undefined,
                    insideFolder: Boolean(draft.folder),
                    faceBase64: encryptedFace,
                    masterPassword: encryptedMasterPassword,
                    zelfProof: this.wallet.zelfProof,
                });

                return response?.data?.data || response?.data || response;
            });
        } finally {
            face = "";
            cardNumber = "";
            cvv = "";
            master = "";
        }
    }

    private async _deleteSuperappPassword(faceBase64: string): Promise<void> {
        const itemId = this._pendingSuperappOperation?.itemId;
        if (!itemId) {
            throw new Error("Missing password item");
        }

        let face = faceBase64;
        let master = String(this.masterPassword || "");

        try {
            await sendWithSessionKeyRetry(async () => {
                const encryptedFace = await this._faceCaptureService.encryptCapturePayload(face);
                const encryptedMasterPassword = await this._httpWrapperService.encryptMessage(master);
                await this._zelfKeysService.delete(itemId, encryptedFace, encryptedMasterPassword);
            });
        } finally {
            face = "";
            master = "";
        }
    }

    private _getCenterAndRadius(
        height: number,
        width: number
    ): { center: { x: number; y: number }; radius: { x: number; y: number }; margin: { x: number; y: number } } {
        return this._faceCaptureService.getCenterAndRadius(height, width, {
            aspectRatio: this.aspectRatio,
            radiusYRatio: 0.35,
        });
    }

    private _getRecordForDecryptingFromService(): void {
        const popoutData = this._popoutCommunicationService.getDecryptionData();

        this.record = this._normalizeDecryptionRecord(popoutData);
    }

    private async _loadPendingSuperappOperation(): Promise<void> {
        if (typeof chrome === "undefined" || !chrome.storage?.session) return;

        const stored = await chrome.storage.session.get("superapp_pending_keys_operation");
        const pending = stored?.superapp_pending_keys_operation as SuperappPendingKeysOperation | undefined;
        if (!pending) return;

        if (pending.expiresAt < Date.now()) {
            await chrome.storage.session.remove("superapp_pending_keys_operation");
            this.error = this._translocoService.translate("zelf_keys.popout_decryptor.request_expired");
            return;
        }

        if (pending.action === "create" && !pending.draft && !pending.cardDraft) {
            this.error = this._translocoService.translate("zelf_keys.popout_decryptor.missing_request");
            return;
        }
        if (pending.action !== "create" && !pending.record) {
            this.error = this._translocoService.translate("zelf_keys.popout_decryptor.missing_request");
            return;
        }

        this._pendingSuperappOperation = pending;
        this.superappAction = pending.action;
        this.superappAppName = pending.appName || pending.draft?.appName || pending.cardDraft?.appName || "Zelf SuperApp";

        if (pending.record) {
            this.record = this._normalizeDecryptionRecord({
                ...pending.record,
                requestId: pending.requestId,
                source: "superapp",
            });
        }
    }

    private _normalizeDecryptionRecord(data: any): Record<string, any> {
        if (!data) return {};

        const type = data.type || data.publicData?.type || "password";
        const zelfProof = data.zelfProof || data.publicData?.zelfProof || "";

        return {
            ...data,
            type,
            zelfProof,
            v: data.v || data.publicData?.v,
            publicData: data.publicData || {},
        };
    }

    private _handleDecryptionSuccess(result: any): void {
        this._popoutCommunicationService.setDecryptionResult(result);

        if (this.mode === "embedded") {
            this.decryptedData.emit(result);
        } else {
            this._sendDecryptionResultToBackground(result);
        }

        this._closeDecryptor();
    }

    private _handleError(error: any): void {
        const rawMessage = typeof error?.message === "string" ? error.message : "";

        if (rawMessage === "User cancelled decryption") {
            this._closePreview();
            this._closeDecryptor();
            return;
        }

        const errorKey = this._errorService.resolveErrorKey(error);
        const translatedMessage = this._errorService.translateErrorMessage(errorKey);
        const isLivenessError = this._errorService.isLivenessError(errorKey);

        if (errorKey.includes("failed_to_decrypt") || errorKey.includes("encryption_key_didnt_match")) {
            this._logIdentifierDiagnostics(errorKey);
        }

        this.camera.isLoading = false;
        this.response.isLoading = false;
        this.response.base64Image = "";
        this._previewClosed = false;

        if (isLivenessError) {
            this.error = null;
            this.errorFace = {
                icon: "face",
                title: translatedMessage,
                subtitle: this._translocoService.translate("liveness.center_your_face_subtitle"),
            };

            this._resetBiometricSession();
            this._resumePreview();
            this._changeDetectorRef.detectChanges();

            return;
        }

        this.error = translatedMessage;
        this.errorFace = null;

        this._resetBiometricSession();
        this._changeDetectorRef.detectChanges();

        if (this.superappAction && this.superappAction !== "reveal") {
            void this._notifySuperappOperation("failed", rawMessage || translatedMessage);
        }
    }

    private async _initializeBiometrics(): Promise<void> {
        if (this._biometricsInitialized) return;
        this._biometricsInitialized = true;

        this.camera.configuration = this._faceCaptureService.buildCameraConfiguration({ displayMode: "portrait" });
        this._updateDisplayDimensions();
        this.camera.isLoading = false;
        this._startNgxVideoInterval();

        try {
            this._walletService.faceapi$.pipe(takeUntil(this._destroy$)).subscribe((isLoaded) => {
                this._modelsReady = !!isLoaded;

                if (isLoaded === false) {
                    this._failModels();
                    return;
                }

                if (this._modelsReady && this._previewReady) this._startFaceDetectionInterval();
            });
        } catch (error) {
            console.error("Error initializing biometrics:", error);

            this._handleError(error);
        }
    }

    /** Without models no frame is ever captured: turn the camera off and say why. */
    private _failModels(): void {
        this._closePreview();
        this.modelsFailed = true;
        this.errorFace = null;
        this.error = this._translocoService.translate("liveness.face_unavailable_title");
        this._changeDetectorRef.markForCheck();

        if (this.superappAction && this.superappAction !== "reveal") {
            void this._notifySuperappOperation("failed", this.error || "");
        }
    }

    private _initializeDecryptionData(): void {
        this._popoutCommunicationService.decryptionData$.pipe(takeUntil(this._destroy$)).subscribe((data) => {
            if (!data) return;

            this.record = this._normalizeDecryptionRecord(data);
        });
    }

    private _inRange(value: number, min: number, max: number): boolean {
        return value >= min && value <= max;
    }

    private _isFaceCentered(nose: any): void {
        const faceCenterX = nose.x;
        const faceCenterY = nose.y;
        const { center, margin } = this.face.real || { center: { x: 0, y: 0 }, margin: { x: 0, y: 0 } };

        const inRangeX = this._inRange(faceCenterX, center.x - margin.x, center.x + margin.x);
        const inRangeY = this._inRange(faceCenterY, center.y, center.y + margin.y * 2.5);

        const isFaceCentered = inRangeX && inRangeY;

        if (isFaceCentered) return;

        let direction = "";

        if (!inRangeX) direction += `${faceCenterX < center.x - margin.x ? "←" : "→"}`;
        if (!inRangeY) direction += `${faceCenterY < center.y ? "↓" : "↑"}`;

        this.errorFace = {
            canvas: direction,
            icon: "center_focus_strong",
            subtitle: this._translocoService.translate("liveness.center_your_face_subtitle"),
            title: this._translocoService.translate("liveness.center_your_face"),
        };
    }

    private _isFaceClose(landmarks: any): void {
        const realDim = this.camera.dimensions.real || { height: 0, width: 0 };
        const totalFaceArea = landmarks.imageHeight * landmarks.imageWidth;
        const totalImageArea = realDim.height * realDim.width;
        const faceProportion = totalFaceArea / totalImageArea;

        if (faceProportion < this.face.threshold || landmarks.imageHeight < this.face.minPixels || landmarks.imageWidth < this.face.minPixels) {
            this.errorFace = {
                icon: "zoom_in",
                title: this._translocoService.translate("liveness.get_closer"),
                subtitle: this._translocoService.translate("liveness.get_closer_subtitle"),
            };
        }
    }

    private async _retrieveEncryptedRecord(faceBase64: string): Promise<any> {
        try {
            if (!this.record.zelfProof) throw new Error("missing_zelf_proof");

            const base64Data = faceBase64.includes(",") ? faceBase64.split(",")[1] : faceBase64;
            const { publicKey: clientPublicKey, privateKey: clientPrivateKey } = await this._vaultService.generateEphemeralKeyPair();

            const versionHint = this.record.v || this.record.publicData?.v;
            const recordId = this.record.requestId || this.record.id;
            const payload = {
                faceBase64: await this._faceCaptureService.encryptCapturePayload(base64Data),
                type: this.record.type,
                zelfProof: this.record.zelfProof,
                clientPublicKey,
                ...(versionHint != null && String(versionHint).trim() ? { v: String(versionHint) } : {}),
                ...(this.record.type === "password" && recordId ? { id: recordId } : {}),
            };

            const response = await this._zelfKeysService.retrieve(payload);

            await this._vaultService.setLastVerified();

            const encryptedMessage = response?.data?.pgp?.encryptedMessage;
            const { publicData } = response.data;

            let decryptedData: any = response?.data?.metadata || {};

            if (encryptedMessage) {
                const jsonData = await this._vaultService.decryptWithPrivateKey(encryptedMessage, clientPrivateKey);

                decryptedData = JSON.parse(jsonData);
                delete response?.data?.pgp;
            }

            if (!decryptedData) throw new Error("missing_decrypted_data");

            const resultData: any = {
                ...response?.data,
                ...decryptedData,
            };

            if (this.record.type === "password") {
                resultData.password = decryptedData.password || "";
                resultData.username = publicData.username || "";
                resultData.website = publicData?.website || "";
            } else if (this.record.type === "credit_card" || this.record.type === "payment-card") {
                resultData.number = decryptedData.cardNumber || "";
                resultData.cvv = decryptedData.cvv || "";
                resultData.expiryMonth = decryptedData.expiryMonth || "";
                resultData.expiryYear = decryptedData.expiryYear || "";
            } else if (this.record.type === "notes" || this.record.type === "note") {
                resultData.title = publicData.title || "";
                resultData.content = decryptedData.content || "";
            }

            return {
                success: true,
                data: resultData,
            };
        } catch (error) {
            throw error;
        }
    }

    private _sendDecryptionResultToBackground(result: any): void {
        try {
            if (typeof chrome !== "undefined" && chrome.runtime) {
                chrome.runtime.sendMessage({
                    type: "DECRYPTION_RESULT_FROM_POPOUT",
                    payload: {
                        requestId: this.record.requestId,
                        result: result,
                    },
                });
            }
        } catch (error) {
            console.error("Error sending decryption result to background:", error);
        }
    }

    private async _notifySuperappOperation(
        status: "completed" | "cancelled" | "failed",
        error?: string,
        item?: unknown
    ): Promise<void> {
        if (!this.superappAction || typeof chrome === "undefined" || !chrome.runtime) return;

        await chrome.runtime.sendMessage({
            type: "ZELF_KEYS_OPERATION_COMPLETE",
            payload: {
                status,
                ...(error ? { error } : {}),
                ...(item ? { item } : {}),
            },
        });
    }

    async copySuperappPassword(): Promise<void> {
        const password = this.superappResult?.password;
        if (!password) return;

        await navigator.clipboard.writeText(password);
    }

    async copySuperappCardField(field: "number" | "cvv" | "expiry"): Promise<void> {
        const value =
            field === "expiry"
                ? this.cardExpiry
                : field === "number"
                  ? this.superappResult?.number
                  : this.superappResult?.cvv;
        if (!value) return;
        await navigator.clipboard.writeText(String(value));
    }

    async finishSuperappReveal(): Promise<void> {
        await this._notifySuperappOperation("completed");
        this.superappResult = null;
        this._closeDecryptor();
    }

    private _drawCrop(
        canvas: HTMLCanvasElement,
        img: HTMLImageElement,
        src: { x: number; y: number; width: number; height: number },
        dst: { x?: number; y?: number; width: number; height: number }
    ): void {
        const context = canvas.getContext("2d");

        if (!context) return;

        canvas.width = dst.width;
        canvas.height = dst.height;

        context.drawImage(img, src.x, src.y, src.width, src.height, 0, 0, dst.width, dst.height);
    }

    /**
     * Compute the face-oval crop in both source (native video) and display coordinates.
     *
     * The live `<video>` element uses `object-fit: cover`, so the underlying source
     * frame is rendered with a uniform scale and the overflowing edges are clipped.
     * We replicate that mapping when cropping the captured frame so the preview canvas
     * and the to-send canvas share the same aspect ratio as what the user saw on screen
     * — otherwise the captured face gets stretched (egg-face).
     *
     * - `display` is the rectangle in popup coords (375x600). Used as the buffer for
     *   the preview canvas, rendered 1:1 by CSS.
     * - `original` is the corresponding rectangle in native source coords (e.g. 1920x1080),
     *   computed via the same single-scale + centered offset that `object-fit: cover` uses.
     *   `original` always has the same aspect as `display` so drawing `original -> display`
     *   is a pure uniform scale, no distortion.
     *
     * Returns `null` if face detection has not produced real dimensions yet.
     */
    private _computeOvalCrops(): {
        original: { x: number; y: number; width: number; height: number };
        display: { x: number; y: number; width: number; height: number };
    } | null {
        return this._faceCaptureService.computeOvalCrops(
            this.camera.dimensions.video,
            this.camera.dimensions.real,
            this.face.video
        );
    }

    private _capRect(
        rect: { x: number; y: number; width: number; height: number },
        maxEdge: number
    ): { x: number; y: number; width: number; height: number } {
        return this._faceCaptureService.capRect(rect, maxEdge);
    }

    private _updateDisplayDimensions(): void {
        const viewportWidth = 375;
        const viewportHeight = 600;

        this.camera.dimensions.video.width = viewportWidth;
        this.camera.dimensions.video.height = viewportHeight;

        this.face.video = this._getCenterAndRadius(viewportHeight, viewportWidth);

        this._changeDetectorRef.markForCheck();
    }

    private _setupCloseMessageListener(): void {
        if (typeof chrome !== "undefined" && chrome.runtime) {
            chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
                if (message.type === "CLOSE_POPUP") {
                    this._closeDecryptor();

                    sendResponse({ success: true });
                }

                return true;
            });
        }
    }

    private _setVideoDimensions(videoElement: HTMLVideoElement) {
        const containerWidth = 375;
        const containerHeight = 600;

        videoElement.style.width = `${containerWidth}px`;
        videoElement.style.height = `${containerHeight}px`;
        videoElement.style.objectFit = "cover";
        videoElement.style.objectPosition = "center";

        this.camera.dimensions.video.height = containerHeight;
        this.camera.dimensions.video.width = containerWidth;

        this.face.video = this._getCenterAndRadius(containerHeight, containerWidth);

        const maskResultCanvas = this.maskResultCanvasRef?.nativeElement;

        if (maskResultCanvas) {
            maskResultCanvas.style.marginLeft = `0px`;
            maskResultCanvas.style.marginTop = `0px`;
        }

        this._changeDetectorRef.markForCheck();
    }

    private async _logIdentifierDiagnostics(reason: string): Promise<void> {
        try {
            const accessToken = (await this._chromeService.getItem("accessToken")) || "";
            const storedSessionIdentifier = (await this._chromeService.getItem("sessionIdentifier")) || null;
            const jwtIdentifier = accessToken ? this._authService.getJwtIdentifier(accessToken) : null;

            console.warn("[Zelf Keys] popout decrypt failed — identifier diagnostics", {
                reason,
                jwtIdentifier,
                storedSessionIdentifier,
                identifierMismatch: !!(jwtIdentifier && storedSessionIdentifier && jwtIdentifier !== storedSessionIdentifier),
            });
        } catch (diagError) {
            console.warn("[Zelf Keys] failed to collect identifier diagnostics:", diagError);
        }
    }

    private _resetBiometricSession(): void {
        this.response.base64Image = "";
        this.response.isLoading = false;
        this.errorFace = null;
        this.face.successPosition = 0;
        this.lastFace = null;

        const videoNgx = this.webcamRef?.nativeVideoElement;

        if (videoNgx) {
            this._setVideoDimensions(videoNgx);
        }

        this._drawOvalCenterAndMask();
        this._startFaceDetectionInterval();
        this._changeDetectorRef.markForCheck();
    }

    private _startFaceDetectionInterval(): void {
        if (!this._modelsReady || !this._previewReady || this._previewClosed) return;

        if (this._intervals.detectFace) {
            clearInterval(this._intervals.detectFace);

            this._intervals.detectFace = null;
        }

        this._intervals.detectFace = setInterval(() => {
            this._detectFace();
        }, 100);
    }

    private _startNgxVideoInterval(): void {
        if (this._intervals.checkNgxVideo) {
            clearInterval(this._intervals.checkNgxVideo);
            this._intervals.checkNgxVideo = null;
        }

        this._intervals.checkNgxVideo = setInterval(() => this._checkVideoStreamReady(), 100);
    }

    private _stopCamera(): void {
        void this._faceCaptureService.stopCameraStream(this._previewVideo(), true);
    }

    private _closePreview(): void {
        this._previewClosed = true;
        this._clearPreviewIntervals();
        this._stopCamera();
    }

    private _pausePreview(): void {
        if (this._previewClosed) return;

        this._clearPreviewIntervals();
    }

    private _resumePreview(): void {
        if (this._previewClosed || this.response?.base64Image || this.camera.isLowQuality || !this.camera.hasPermissions) return;

        this._clearPreviewIntervals();
        this._previewReady = false;
        this.cameraAttached = false;
        this._changeDetectorRef.detectChanges();
        this.cameraAttached = true;
        this._changeDetectorRef.detectChanges();
        this._startNgxVideoInterval();
    }

    private _clearPreviewIntervals(): void {
        if (this._intervals.detectFace) clearInterval(this._intervals.detectFace);
        if (this._intervals.checkNgxVideo) clearInterval(this._intervals.checkNgxVideo);
        this._intervals.detectFace = null;
        this._intervals.checkNgxVideo = null;
    }

    private _previewVideo(): HTMLVideoElement | null {
        try {
            return this.webcamRef?.nativeVideoElement ?? null;
        } catch {
            return null;
        }
    }

    private _takePictureLiveness(img: HTMLImageElement): void {
        const maskResultCanvas = this.maskResultCanvasRef?.nativeElement;
        const toSendCanvas = this.ToSendCanvasRef?.nativeElement;

        if (!maskResultCanvas || !toSendCanvas) return;

        const crops = this._computeOvalCrops();

        if (!crops) {
            console.error("Camera dimensions not properly initialized");

            return;
        }

        const { original, display } = crops;

        // Preview canvas: buffer matches the display crop so CSS renders 1:1 (no squash).
        this._faceCaptureService.drawCrop(maskResultCanvas, img, original, display);

        // To-send canvas: buffer matches the native crop so the API gets a clean face
        // crop at full quality, capped to 1080px long edge to keep the payload light.
        const sendDst = this._capRect(original, 1080);
        this._faceCaptureService.drawCrop(toSendCanvas, img, original, sendDst);

        this.response.base64Image = toSendCanvas.toDataURL("image/jpeg", FaceCaptureService.CAPTURE_JPEG_QUALITY);
        this.response.isLoading = true;
        this._closePreview();

        this._changeDetectorRef.detectChanges();

        this._emitBiometricCapture();
    }

    cameraError(error: WebcamInitError): void {
        if (isCameraAbortError(error)) return;

        this._closePreview();
        this._handleError(error);
    }

    async onBiometricsCancel(): Promise<void> {
        if (this.superappAction) {
            await this._notifySuperappOperation("cancelled");
            this._closeDecryptor();
            return;
        }

        this._handleError({ message: "User cancelled decryption" });
    }

    async onCancel(): Promise<void> {
        await this.onBiometricsCancel();
    }

    onRetry(): void {
        this.error = null;
        this._previewClosed = false;
        this._resetBiometricSession();
        this._resumePreview();
    }

    processImage(webcamImage: WebcamImage): void {
        if (this.response.base64Image) return;

        const img = new Image();

        img.src = webcamImage.imageAsDataUrl;

        img.onload = async () => {
            if (img.height < this.face.minHeight) {
                this.camera.isLowQuality = true;
                this._closePreview();

                return;
            }

            this._takePictureLiveness(img);
        };
    }
}
