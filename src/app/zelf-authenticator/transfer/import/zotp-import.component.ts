import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatSnackBar, MatSnackBarModule } from "@angular/material/snack-bar";
import { Router } from "@angular/router";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";
import jsQR from "jsqr";

import { BiometricsGeneralComponent } from "app/biometrics-general/biometrics.component";
import { DragAndDropDirective } from "app/directives/drag-and-drop.directive";
import { HttpWrapperService } from "app/http-wrapper.service";
import { ZELF_KEYS_PROTECTION_FACE, ZELF_KEYS_PROTECTION_FACE_PASSWORD } from "app/models/zelf-keys-protection";
import { ZOTP } from "app/models/zotp.model";
import { releaseAllCameraStreams } from "app/services/media-stream.service";
import { ZOTPService } from "app/services/zotp.service";
import { TagsService } from "app/tags.service";
import { getDevFaceBypassRouterExtras } from "app/utils/dev-biometrics-bypass.util";
import { newImportId } from "app/utils/import-id.util";
import { WalletService } from "app/wallet.service";
import { ZelfKeysPlanLimitCoordinator } from "app/zelf-keys/plan-limits/zelf-keys-plan-limit.coordinator";
import { isPlanLimitReachedError } from "app/zelf-keys/plan-limits/zelf-keys-plan-limits.util";
import { extractZotpApiErrorMessage, isZotpPasswordRequiredError, resolveZotpServerErrorCode } from "../../zotp-error.util";
import { encryptWalletMasterPassword, normalizeWalletMasterPassword } from "../../zotp-master-password.util";
import { unlockZotpBackup } from "../zotp-backup.util";
import { runZotpImportBatch, zotpImportAccountLine, ZotpImportStopReason } from "../zotp-import-batch.util";
import { ZotpImportContextService } from "../zotp-import-context.service";
import {
    parseZotpImportFile,
    parseZotpMigrationUri,
    parseZotpOtpAuthUri,
    ZOTP_IMPORT_MAX_FILE_BYTES,
    ZOTP_IMPORT_SOURCES,
    ZotpImportAccount,
    ZotpImportParse,
    ZotpImportParsed,
    ZotpImportSource,
} from "../zotp-import-parser.util";
import { reviewZotpImport, zotpAccountKey, ZotpExistingTokens, zotpImportNoneSupported, zotpSecretFingerprint } from "../zotp-import-review.util";
import { ZotpQrCameraComponent } from "./zotp-qr-camera.component";

type ZotpImportStep = "list" | "instructions" | "camera" | "confirm" | "biometrics" | "progress" | "result";

/** Monogram of each app, as on Android: no logos of other apps. */
const MONOGRAMS: Record<ZotpImportSource["id"], string> = {
    google: "GA",
    aegis: "AE",
    raivo: "RO",
    lastpass: "LP",
    stratum: "ST",
    andotp: "AO",
    twofas: "2F",
};

/**
 * "Importar tokens" (#190), ported from Android ZotpImportActivity + ZotpBatchImporter: pick the
 * app, follow its steps, choose the file (or the Google Authenticator QR), confirm the accounts,
 * one face capture, then store/zotp per account. Duplicates (same secret, or same issuer + account)
 * are left out; failed accounts can be sent again with a new face capture.
 */
@Component({
    imports: [CommonModule, FormsModule, MatSnackBarModule, TranslocoModule, BiometricsGeneralComponent, DragAndDropDirective, ZotpQrCameraComponent],
    selector: "zotp-import",
    styleUrls: ["./zotp-import.component.scss"],
    templateUrl: "./zotp-import.component.html",
})
export class ZotpImportComponent implements OnInit, OnDestroy {
    readonly sources = ZOTP_IMPORT_SOURCES;

    step: ZotpImportStep = "list";
    source: ZotpImportSource | null = null;
    busy = false;

    /** A message with an OK button, titled "Importar desde <app>". */
    notice: { title: string; message: string } | null = null;

    /** Password of a protected 2FAS / Zelf backup. */
    backupPrompt: { servicesEncrypted: string; source: ZotpImportSource } | null = null;
    backupPassword = "";
    backupPasswordVisible = false;
    backupPasswordWrong = false;
    backupPasswordBusy = false;

    /** Confirm step: what will be saved and what is left out. */
    confirmTitle = "";
    /** "Este archivo tiene N cuentas:" or "Este QR tiene N cuentas:". */
    confirmIntroKey = "zotp.transfer.confirm_file";
    confirmAccounts: ZotpImportAccount[] = [];
    confirmNotes: string[] = [];

    hasMasterPassword = false;
    walletName = "";
    masterPassword = "";
    masterPasswordVisible = false;
    masterPasswordError = "";

    progressDone = 0;
    progressTotal = 0;

    resultLines: string[] = [];
    resultFailed: ZotpImportAccount[] = [];
    /** Accounts the retry button sends (failed ones, or the rest after a plan limit). */
    private _retryAccounts: ZotpImportAccount[] = [];

    private _existing: ZotpExistingTokens = { secretFingerprints: [], accountKeys: [] };
    private _pending: ZotpImportAccount[] = [];
    /** "N ya está(n) en 2FA": shown in the confirmation and repeated in the result. */
    private _resultNotes: string[] = [];
    private _encryptedMasterPassword = "";

    constructor(
        private _changeDetectorRef: ChangeDetectorRef,
        private _httpWrapperService: HttpWrapperService,
        private _importContext: ZotpImportContextService,
        private _planLimits: ZelfKeysPlanLimitCoordinator,
        private _router: Router,
        private _snackBar: MatSnackBar,
        private _tagsService: TagsService,
        private _translocoService: TranslocoService,
        private _walletService: WalletService,
        private _zotpService: ZOTPService
    ) {}

    async ngOnInit(): Promise<void> {
        const fromList = this._importContext.take();
        const accountKeys = new Set(fromList.accountKeys);

        try {
            // Opened without the list (popup reopened here): the cached rows still catch repeated names.
            for (const zotp of await this._zotpService.getAllZOTPs()) accountKeys.add(zotpAccountKey(zotp.issuer, zotp.name));
        } catch {
            // The list is optional here; the backend still refuses nothing, so only names are lost.
        }

        this._existing = { secretFingerprints: [...fromList.secretFingerprints], accountKeys: [...accountKeys] };

        try {
            const wallet = await this._walletService.getCurrentWallet();

            this.hasMasterPassword = !!wallet?.hasPassword;
            this.walletName = wallet?.fullTagName || "";
        } catch (error) {
            console.error("[zotp-import] wallet:", error);
        }

        this._changeDetectorRef.detectChanges();
    }

    ngOnDestroy(): void {
        releaseAllCameraStreams();
        this._clearSecrets();
    }

    monogram(source: ZotpImportSource): string {
        return MONOGRAMS[source.id];
    }

    steps(source: ZotpImportSource): string[] {
        return this._t(`zotp.transfer.steps.${source.id}`)
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean);
    }

    actionLabel(source: ZotpImportSource): string {
        if (source.id === "google") return this._t("zotp.transfer.scan_qr");
        if (source.id === "stratum") return this._t("zotp.transfer.choose_text");
        if (source.id === "twofas") return this._t("zotp.transfer.choose_file");

        return this._t("zotp.transfer.choose_json");
    }

    accept(source: ZotpImportSource): string {
        if (source.id === "stratum") return ".txt,text/plain";
        if (source.id === "twofas") return ".2fas,.json,application/json";

        return ".json,application/json";
    }

    accountLine(account: ZotpImportAccount): string {
        return zotpImportAccountLine(account);
    }

    get canConfirm(): boolean {
        return this.confirmAccounts.length > 0 && (!this.hasMasterPassword || !!normalizeWalletMasterPassword(this.masterPassword)) && !this.busy;
    }

    get progressPercent(): number {
        return this.progressTotal ? Math.round((this.progressDone / this.progressTotal) * 100) : 0;
    }

    onBack(): void {
        if (this.busy || this.step === "progress") return;

        if (this.step === "list" || this.step === "result") {
            this._leave();

            return;
        }

        if (this.step === "biometrics") {
            this.step = "confirm";
            this._changeDetectorRef.detectChanges();

            return;
        }

        if (this.step === "instructions") {
            this.source = null;
            this.step = "list";
        } else {
            this.step = this.source ? "instructions" : "list";
        }

        this._clearSecrets();
        this._changeDetectorRef.detectChanges();
    }

    onSelectSource(source: ZotpImportSource): void {
        this.source = source;
        this.step = "instructions";
        this._changeDetectorRef.detectChanges();
    }

    onScanWithCamera(): void {
        this.step = "camera";
        this._changeDetectorRef.detectChanges();
    }

    onCameraScanned(text: string): void {
        this.step = "instructions";
        this._handleQrText(text);
    }

    onCameraFailed(error: unknown): void {
        console.error("[zotp-import] camera:", (error as { name?: string })?.name);
        this.step = "instructions";
        this._showNotice(this._t("zotp.transfer.camera_unavailable"));
    }

    async onFileChosen(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];

        // The same file can be chosen again after an error.
        input.value = "";

        if (file) await this._readFile(file);
    }

    async onFileDropped(files: FileList): Promise<void> {
        if (files?.length) await this._readFile(files[0]);
    }

    async onQrImageChosen(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];

        input.value = "";

        if (!file) return;

        this.busy = true;
        this._changeDetectorRef.detectChanges();

        const text = await this._decodeQrImage(file);

        this.busy = false;

        if (!text) {
            this._showNotice(this._t("zotp.transfer.qr_unreadable"));

            return;
        }

        this._handleQrText(text);
    }

    toggleBackupPasswordVisibility(): void {
        this.backupPasswordVisible = !this.backupPasswordVisible;
    }

    onCancelBackupPassword(): void {
        this.backupPrompt = null;
        this.backupPassword = "";
        this.backupPasswordWrong = false;
        this._changeDetectorRef.detectChanges();
    }

    /** PBKDF2 + AES-GCM in WebCrypto; a wrong password keeps the prompt open. */
    async onSubmitBackupPassword(): Promise<void> {
        const prompt = this.backupPrompt;

        if (!prompt || !this.backupPassword || this.backupPasswordBusy) return;

        this.backupPasswordBusy = true;
        this.backupPasswordWrong = false;
        this._changeDetectorRef.detectChanges();

        const result = await unlockZotpBackup(prompt.servicesEncrypted, this.backupPassword);

        this.backupPasswordBusy = false;

        if (result.kind === "wrong-password") {
            this.backupPasswordWrong = true;
            this._changeDetectorRef.detectChanges();

            return;
        }

        this.onCancelBackupPassword();

        if (result.kind === "unlocked") await this._review(result.parsed);
        else this._showUnreadable(prompt.source);
    }

    onCloseNotice(): void {
        this.notice = null;
        this._changeDetectorRef.detectChanges();
    }

    toggleMasterPasswordVisibility(): void {
        this.masterPasswordVisible = !this.masterPasswordVisible;
    }

    async onConfirmImport(): Promise<void> {
        if (!this.canConfirm) return;

        const allowed = await this._planLimits.ensureCanAdd("zotp", this._limitContext());

        if (!allowed) return;

        if (this.hasMasterPassword) {
            this.busy = true;
            this._changeDetectorRef.detectChanges();

            try {
                this._encryptedMasterPassword = (await encryptWalletMasterPassword(this._httpWrapperService, this.masterPassword)) || "";
            } catch (error) {
                this._logError("encrypt password", error);
                this._encryptedMasterPassword = "";
            } finally {
                this.busy = false;
            }

            if (!this._encryptedMasterPassword) {
                this.masterPasswordError = this._t("zotp.protection.errors.password_required");
                this._changeDetectorRef.detectChanges();

                return;
            }
        }

        this.masterPasswordError = "";
        this._pending = [...this.confirmAccounts];
        this.step = "biometrics";
        this._changeDetectorRef.detectChanges();
    }

    onCancelConfirm(): void {
        this.step = this.source ? "instructions" : "list";
        this._clearSecrets();
        this._changeDetectorRef.detectChanges();
    }

    async onBiometricsScanned(faceBase64: string): Promise<void> {
        const accounts = this._pending;

        if (!accounts.length) return;

        let zelfProof = "";

        try {
            zelfProof = await this._tagsService.getZelfProof();
        } catch (error) {
            this._logError("zelfProof", error);
        }

        if (!zelfProof) {
            this.step = "confirm";
            this._notify(this._t("zotp.transfer.no_zelf_id"));

            return;
        }

        this.step = "progress";
        this.progressDone = 0;
        this.progressTotal = accounts.length;
        this._changeDetectorRef.detectChanges();

        // Several at once: Face + Zelf ID password when the Zelf ID has one, as on Android.
        const protection = this._encryptedMasterPassword ? ZELF_KEYS_PROTECTION_FACE_PASSWORD : ZELF_KEYS_PROTECTION_FACE;
        // One per face capture: without it the server takes the second account as a replay (#209).
        const importId = newImportId();
        const result = await runZotpImportBatch(
            accounts,
            async (account) => {
                await this._zotpService.storeZOTPToZelfKeys(
                    this._toZotp(account, zelfProof),
                    faceBase64,
                    this._encryptedMasterPassword,
                    protection,
                    importId
                );
            },
            {
                stopReason: (error) => this._stopReason(error),
                onProgress: (done, total) => {
                    this.progressDone = done;
                    this.progressTotal = total;
                    this._changeDetectorRef.detectChanges();
                },
            }
        );

        if (result.stop) this._logError("store", result.stop.error);
        if (result.failed.length) console.error("[zotp-import] accounts not saved:", result.failed.length);
        if (result.saved.length) await this._rememberSaved(result.saved);

        this._pending = [];

        if (result.stop?.reason === "password") {
            // The backend refused the Zelf ID password: nothing after it was sent. Ask again.
            this.confirmAccounts = result.notSent;
            this.masterPassword = "";
            this._encryptedMasterPassword = "";
            this.masterPasswordError = extractZotpApiErrorMessage(result.stop.error, this._translocoService);
            this.step = "confirm";
            this._changeDetectorRef.detectChanges();

            return;
        }

        await this._showResult(accounts.length, result.saved.length, result.failed, result.stop ? result.notSent : [], result.stop?.error);
    }

    onBiometricsFailed(error: unknown): void {
        this._logError("biometrics", error);
        this._notify(extractZotpApiErrorMessage(error, this._translocoService));
        this.step = "confirm";
        this._changeDetectorRef.detectChanges();
    }

    canNavigateAwayHandler(_canNavigate: boolean): void {
        // The face capture handles its own navigation guard.
    }

    /** Back to the confirmation with only what failed (or was not sent): a new face capture sends them. */
    onRetryFailed(): void {
        if (!this._retryAccounts.length) return;

        this.confirmAccounts = [...this._retryAccounts];
        this.confirmNotes = [];
        this._resultNotes = [];
        this._retryAccounts = [];
        this.masterPassword = "";
        this.masterPasswordError = "";
        this.step = "confirm";
        this._changeDetectorRef.detectChanges();
    }

    get canRetry(): boolean {
        return this._retryAccounts.length > 0;
    }

    onDone(): void {
        this._leave();
    }

    private async _readFile(file: File): Promise<void> {
        const source = this.source;

        if (!source || this.busy) return;

        if (file.size > ZOTP_IMPORT_MAX_FILE_BYTES) {
            this._showNotice(this._t("zotp.transfer.file_too_large"));

            return;
        }

        this.busy = true;
        this._changeDetectorRef.detectChanges();

        let parse: ZotpImportParse;

        try {
            parse = parseZotpImportFile(await file.text(), source.id);
        } catch (error) {
            this.busy = false;
            this._logError("read file", error);
            this._showNotice(this._t("zotp.transfer.file_read_error"));

            return;
        }

        this.busy = false;

        switch (parse.kind) {
            case "parsed":
                await this._review(parse);
                break;
            case "password-required":
                this.backupPrompt = { servicesEncrypted: parse.servicesEncrypted, source };
                this.backupPassword = "";
                this.backupPasswordWrong = false;
                this._changeDetectorRef.detectChanges();
                break;
            case "aegis-encrypted":
                this._showNotice(this._t("zotp.transfer.aegis_encrypted"), ZOTP_IMPORT_SOURCES.find((s) => s.id === "aegis"));
                break;
            default:
                this._showUnreadable(source);
        }
    }

    /** Google Authenticator export QR (several accounts) or a single otpauth:// QR. */
    private _handleQrText(text: string): void {
        const google = ZOTP_IMPORT_SOURCES.find((s) => s.id === "google")!;
        const batch = parseZotpMigrationUri(text);

        if (batch) {
            const hint = batch.batchSize > 1 ? this._t("zotp.transfer.batch_hint", { index: batch.batchIndex + 1, total: batch.batchSize }) : "";

            void this._review({ kind: "parsed", source: "google", accounts: batch.accounts, invalid: 0 }, hint ? [hint] : [], google);

            return;
        }

        const single = parseZotpOtpAuthUri(text);

        if (single) {
            void this._review({ kind: "parsed", source: "google", accounts: [single], invalid: 0 }, [], google);

            return;
        }

        this._showNotice(this._t("zotp.transfer.qr_not_export"), google);
    }

    /** What can be saved goes to the confirmation; what is skipped is said there and in the result. */
    private async _review(parsed: ZotpImportParsed, extraNotes: string[] = [], source?: ZotpImportSource): Promise<void> {
        const app = source ?? ZOTP_IMPORT_SOURCES.find((s) => s.id === parsed.source) ?? this.source!;
        const review = await reviewZotpImport(parsed, this._existing);
        const unsupported = review.unsupported > 0 ? this._t("zotp.transfer.unsupported", { count: review.unsupported }) : "";
        // Repeated in the same file: dropped silently, as on Android and iOS.
        const already = review.alreadyInZelf > 0 ? this._plural("zotp.transfer.already_in_2fa", review.alreadyInZelf) : "";
        const title = this._t("zotp.transfer.import_from_app", { app: app.appName });

        if (zotpImportNoneSupported(review)) {
            this._showNotice(this._t(app.id === "google" ? "zotp.transfer.none_supported_qr" : "zotp.transfer.none_supported_file"), app);

            return;
        }

        if (review.toImport.length === 0) {
            this._showNotice([this._t("zotp.transfer.nothing_new"), already, unsupported].filter(Boolean).join("\n\n"), app);

            return;
        }

        this.confirmTitle = title;
        this.confirmIntroKey = app.id === "google" ? "zotp.transfer.confirm_qr" : "zotp.transfer.confirm_file";
        this.confirmAccounts = review.toImport;
        this.confirmNotes = [unsupported, already, ...extraNotes].filter(Boolean);
        this._resultNotes = [already].filter(Boolean);
        this.masterPassword = "";
        this.masterPasswordError = "";
        this.step = "confirm";
        this._changeDetectorRef.detectChanges();
    }

    private async _showResult(total: number, saved: number, failed: ZotpImportAccount[], notSent: ZotpImportAccount[], stopError?: unknown): Promise<void> {
        const lines = [this._t("zotp.transfer.result", { done: saved, total })];

        this._retryAccounts = [...failed, ...notSent];

        if (notSent.length && isPlanLimitReachedError(stopError)) {
            lines.push(this._t("zotp.transfer.stopped_plan_limit", { count: notSent.length }));
        }

        this.resultLines = [...lines, ...this._resultNotes];
        this.resultFailed = failed;
        this.step = "result";
        this.confirmAccounts = [];
        this.masterPassword = "";
        this._encryptedMasterPassword = "";
        this._changeDetectorRef.detectChanges();

        if (notSent.length && isPlanLimitReachedError(stopError)) {
            // The slot sheet (buy a slot or upgrade); with a free slot the rest can be sent again.
            const outcome = await this._planLimits.recoverFromSaveError(stopError, "zotp", this._limitContext());

            if (outcome !== "retry") this._retryAccounts = failed;
            this._changeDetectorRef.detectChanges();
        }
    }

    private _stopReason(error: unknown): ZotpImportStopReason | null {
        if (isPlanLimitReachedError(error)) return "plan-limit";
        if (isZotpPasswordRequiredError(error) || resolveZotpServerErrorCode(error) === "ERR_INVALID_PASSWORD") return "password";

        return null;
    }

    private _toZotp(account: ZotpImportAccount, zelfProof: string): ZOTP {
        const now = Date.now();

        return {
            id: this._zotpService.generateId(),
            name: account.name,
            secret: account.secret,
            issuer: account.issuer.trim() || undefined,
            algorithm: account.algorithm,
            digits: account.digits,
            period: account.period,
            createdAt: now,
            updatedAt: now,
            isDecrypted: false,
            zelfProof,
        };
    }

    /** A second import of the same file in this visit leaves out what was just saved. */
    private async _rememberSaved(accounts: ZotpImportAccount[]): Promise<void> {
        const fingerprints = new Set(this._existing.secretFingerprints);
        const accountKeys = new Set(this._existing.accountKeys);

        for (const account of accounts) {
            fingerprints.add(await zotpSecretFingerprint(account.secret));
            accountKeys.add(zotpAccountKey(account.issuer, account.name));
        }

        this._existing = { secretFingerprints: [...fingerprints], accountKeys: [...accountKeys] };
    }

    private _decodeQrImage(file: File): Promise<string | null> {
        return new Promise((resolve) => {
            const url = URL.createObjectURL(file);
            const image = new Image();

            image.onload = () => {
                const canvas = document.createElement("canvas");
                const context = canvas.getContext("2d");

                canvas.width = image.naturalWidth;
                canvas.height = image.naturalHeight;
                URL.revokeObjectURL(url);

                if (!context || !canvas.width || !canvas.height) {
                    resolve(null);

                    return;
                }

                context.drawImage(image, 0, 0);

                const data = context.getImageData(0, 0, canvas.width, canvas.height);

                resolve(jsQR(data.data, data.width, data.height, { inversionAttempts: "attemptBoth" })?.data || null);
            };
            image.onerror = () => {
                URL.revokeObjectURL(url);
                resolve(null);
            };
            image.src = url;
        });
    }

    private _showUnreadable(source: ZotpImportSource): void {
        const message =
            source.id === "andotp"
                ? this._t("zotp.transfer.file_unreadable_andotp")
                : this._t("zotp.transfer.file_unreadable", { app: source.appName });

        this._showNotice(message, source);
    }

    private _showNotice(message: string, source: ZotpImportSource | null | undefined = this.source): void {
        this.notice = {
            title: source ? this._t("zotp.transfer.import_from_app", { app: source.appName }) : this._t("zotp.transfer.import_tokens"),
            message,
        };
        this._changeDetectorRef.detectChanges();
    }

    private _leave(): void {
        this._clearSecrets();
        // store/zotp already put each saved account in the list cache, as "Agregar 2FA" does.
        void this._router.navigate(["/zelf-authenticator"], getDevFaceBypassRouterExtras() ?? {});
    }

    private _clearSecrets(): void {
        this._pending = [];
        this._retryAccounts = [];
        this.confirmAccounts = [];
        this.resultFailed = [];
        this.masterPassword = "";
        this._encryptedMasterPassword = "";
        this.backupPassword = "";
        this.backupPrompt = null;
    }

    private _limitContext() {
        return { hasMasterPassword: this.hasMasterPassword, masterPassword: normalizeWalletMasterPassword(this.masterPassword) };
    }

    private _plural(key: string, count: number): string {
        return this._t(`${key}_${count === 1 ? "one" : "other"}`, { count });
    }

    private _t(key: string, params?: Record<string, unknown>): string {
        return this._translocoService.translate(key, params);
    }

    private _notify(message: string): void {
        this._snackBar.open(message, this._t("common.close"), { duration: 5000, panelClass: ["zelf-snackbar"] });
    }

    /** Status and code only: store errors can echo the setup key. */
    private _logError(label: string, error: unknown): void {
        console.error(`[zotp-import] ${label}`, { status: (error as { status?: number })?.status, code: resolveZotpServerErrorCode(error) || undefined });
    }
}
