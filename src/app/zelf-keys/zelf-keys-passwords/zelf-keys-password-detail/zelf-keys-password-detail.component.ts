import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from "@angular/core";
import { MatBottomSheet } from "@angular/material/bottom-sheet";
import { MatSnackBar } from "@angular/material/snack-bar";
import { FormsModule } from "@angular/forms";
import { Router, RouterModule } from "@angular/router";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";
import { Subject, takeUntil } from "rxjs";

import { CopyToClipboardBase } from "app/base/copy-to-clipboard/copy-to-clipboard.base";
import { HttpWrapperService } from "app/http-wrapper.service";
import { ZelfKeysService } from "app/services/zelf-keys.service";
import { WalletService } from "app/wallet.service";
import { ChromeService } from "../../../chrome.service";
import { resolveDecryptsInPlace } from "app/core/utils/extension-view.util";
import { PopoutDecryptorComponent } from "../../../popout-decryptor/popout-decryptor.component";
import { PasswordDataService } from "../../../services/password-data.service";
import { PopoutCommunicationService, PopoutDecryptionResult } from "../../../services/popout-communication.service";
import { ScrollToSectionService } from "../../../services/scroll-to-section.service";
import { ZelfKeysDataService } from "../../../services/zelf-keys-data.service";
import { extractZelfKeyProofErrorMessage, ZelfKeysProofService } from "../../../services/zelf-keys-proof.service";
import {
    BiometricResult,
    BiometricsBottomSheetComponent,
    BiometricsBottomSheetData,
} from "../../shared/biometrics-bottom-sheet/biometrics-bottom-sheet.component";

interface ZelfKeyPasswordRecord {
    id: string;
    url: string;
    zelfProof: string;
    publicData: {
        category: string;
        alias?: string;
        folder?: string;
        timestamp: number;
        username: string;
        v?: string;
        website: string;
        zelfName: string;
    };
}

interface DecryptedPasswordData {
    category?: string;
    difficulty: string;
    notes?: string;
    password: string;
    timestamp?: number;
    type: "password";
    username: string;
    website: string;
    zelfName?: string;
}

import { MatDialog, MatDialogModule } from "@angular/material/dialog";
import { ExportKeyModalComponent } from "../../shared/export-key-modal/export-key-modal.component";
import { PasswordShareSheetComponent } from "../password-share/password-share-sheet.component";
import { formatZelfKeysDate } from "../../shared/zelf-keys-display.pipes";

@Component({
    imports: [CommonModule, FormsModule, TranslocoModule, RouterModule, PopoutDecryptorComponent, MatDialogModule],
    selector: "zelf-keys-password-detail",
    styleUrls: ["./zelf-keys-password-detail.component.scss"],
    templateUrl: "./zelf-keys-password-detail.component.html",
})
export class ZelfKeysPasswordDetailComponent extends CopyToClipboardBase implements OnInit, OnDestroy {
    private _destroy$ = new Subject<void>();

    decryptedData: DecryptedPasswordData | null = null;
    confirmingDelete = false;
    deleteMasterPassword = "";
    deleting = false;
    decrypting = false;
    error: string | null = null;
    hydratingProof = false;
    isPopout = false;
    loading = false;
    showBiometrics = false;
    showPassword = false;
    showPopoutDecryptor = false;
    private _shareAfterDecrypt = false;
    hasMasterPassword = false;
    zelfKeyPasswordRecord: ZelfKeyPasswordRecord | null = null;

    constructor(
        private _changeDetectorRef: ChangeDetectorRef,
        private _bottomSheet: MatBottomSheet,
        private _dialog: MatDialog,
        private _httpWrapperService: HttpWrapperService,
        private _passwordDataService: PasswordDataService,
        private _popoutCommunicationService: PopoutCommunicationService,
        private _router: Router,
        private _scrollToSectionService: ScrollToSectionService,
        private _walletService: WalletService,
        private _zelfKeysDataService: ZelfKeysDataService,
        private _zelfKeysProofService: ZelfKeysProofService,
        public _chromeService: ChromeService,
        public _snackBar: MatSnackBar,
        public _translocoService: TranslocoService
    ) {
        super(_chromeService, _snackBar, _translocoService);

        this.isPopout = this._chromeService.isPopout;

        this._initSubscriptions();
    }

    async ngOnInit(): Promise<void> {
        const wallet = await this._walletService.getCurrentWallet();
        this.hasMasterPassword = wallet?.hasPassword || false;
        this._loadPasswordData();
    }

    ngOnDestroy(): void {
        this._destroy$.next();
        this._destroy$.complete();

        this._popoutCommunicationService.clearDecryptionData();
        this._popoutCommunicationService.clearDecryptionResult();

        chrome.runtime.onMessage.removeListener(this._handleDecryptionResultListener);
    }

    get decryptionPayload(): any {
        if (!this.zelfKeyPasswordRecord) return null;

        return {
            requestId: this.zelfKeyPasswordRecord.id,
            type: "password",
            zelfProof: this.zelfKeyPasswordRecord.zelfProof || "",
            publicData: {
                v: this.zelfKeyPasswordRecord.publicData?.v,
                title: this.zelfKeyPasswordRecord.publicData?.website || this._translocoService.translate("zelf_keys.data_types.password"),
                username: this.zelfKeyPasswordRecord.publicData?.username || "",
                website: this.zelfKeyPasswordRecord.publicData?.website || "",
            },
        };
    }

    private _handleDecryptionResultListener = (message: any) => {
        if (message.type === "DECRYPTION_RESULT_FROM_POPOUT" && this.zelfKeyPasswordRecord?.id === message.payload?.requestId) {
            this.handleDecryptionResult(message.payload?.result?.data);

            chrome.runtime.onMessage.removeListener(this._handleDecryptionResultListener);
        }

        return true;
    };

    private _initSubscriptions(): void {
        this._chromeService.isPopout$.pipe(takeUntil(this._destroy$)).subscribe((isPopout: boolean) => {
            this.isPopout = isPopout;
        });

        this._popoutCommunicationService.decryptionResult$.pipe(takeUntil(this._destroy$)).subscribe((result: PopoutDecryptionResult | null) => {
            if (!result?.success || !this.showPopoutDecryptor) return;

            this.handleDecryptionResult(result.data);
            this.showPopoutDecryptor = false;
        });
    }

    private async _loadPasswordData(): Promise<void> {
        this.loading = true;
        this.error = null;

        try {
            const passwordData = this._passwordDataService.getCurrentPassword();

            if (!passwordData) {
                this.error = this._translocoService.translate("billing.passwords.detail.error.not_found");

                return;
            }

            this.zelfKeyPasswordRecord = passwordData;
        } catch (error) {
            this.error = this._translocoService.translate("billing.passwords.detail.error.load_failed");
        } finally {
            this.loading = false;
        }
    }

    private _setDecryptionDataForService(): void {
        this._popoutCommunicationService.setDecryptionData(this.decryptionPayload);
    }

    private async _ensureItemProofReady(): Promise<boolean> {
        if (!this.zelfKeyPasswordRecord) return false;
        if (this.zelfKeyPasswordRecord.zelfProof?.trim()) return true;

        this.hydratingProof = true;
        this._changeDetectorRef.detectChanges();

        try {
            const hydrated = await this._zelfKeysProofService.ensureProof(this.zelfKeyPasswordRecord, {
                keysCategory: "passwords",
            });
            this.zelfKeyPasswordRecord = hydrated as ZelfKeyPasswordRecord;
            this._passwordDataService.setCurrentPassword(hydrated);
            return !!hydrated.zelfProof?.trim();
        } catch (error) {
            console.error("Error hydrating password proof:", error);
            const message = extractZelfKeyProofErrorMessage(error, this._translocoService);
            this._snackBar.open(message, this._translocoService.translate("common.close"), { duration: 5000 });
            return false;
        } finally {
            this.hydratingProof = false;
            this._changeDetectorRef.detectChanges();
        }
    }

    get planLocked(): boolean {
        return (this.zelfKeyPasswordRecord as { planLocked?: boolean } | null)?.planLocked === true;
    }

    async onDecryptClick(): Promise<void> {
        if (this.planLocked) {
            this.error = this._translocoService.translate("zelf_keys.vault.plan_locked_hint");
            return;
        }

        if (this.decryptedData) {
            this._scrollToSectionService.scrollToSection("password-decrypted-content", "password");
            return;
        }

        if (!(await this._ensureItemProofReady())) return;

        // The popup and a full tab capture the face on this screen. Only the side panel opens the toolbar popup.
        if (await resolveDecryptsInPlace(this._chromeService)) {
            this._setDecryptionDataForService();
            this.showPopoutDecryptor = true;

            return;
        }

        const isPopoutOpen = await this._popoutCommunicationService.isPopoutOpen();
        const payload = this.decryptionPayload;

        if (isPopoutOpen) {
            await this._popoutCommunicationService.redirectPopout("popout-decryptor", payload);
        } else {
            await this._popoutCommunicationService.openPopout("popout-decryptor", payload);
        }

        chrome.runtime.onMessage.addListener(this._handleDecryptionResultListener);
    }

    handleDecryptionResult(data: any): void {
        if (!data || !this.zelfKeyPasswordRecord) return;

        // Embedded popout-decryptor emits { success, data }; external paths pass inner data.
        const payload = data?.success && data?.data ? data.data : data?.data && data.password === undefined ? data.data : data;

        this.decryptedData = {
            category: this.zelfKeyPasswordRecord.publicData?.category,
            difficulty: payload.difficulty || "",
            password: payload.password || "",
            timestamp: this.zelfKeyPasswordRecord.publicData?.timestamp,
            type: "password",
            notes: typeof payload.notes === "string" ? payload.notes : "",
            username: payload.username || this.zelfKeyPasswordRecord.publicData?.username || "",
            website: payload.website || this.zelfKeyPasswordRecord.publicData?.website || "",
            zelfName: this.zelfKeyPasswordRecord.publicData?.zelfName,
        };

        this._changeDetectorRef.detectChanges();

        if (this._shareAfterDecrypt) {
            this._shareAfterDecrypt = false;
            this._openShareSheet();
            return;
        }

        setTimeout(() => {
            this._scrollToSectionService.scrollToSection("password-decrypted-content", "password");
        }, 500);
    }

    onPopoutDecryptorClose(): void {
        this.showPopoutDecryptor = false;
        if (!this.decryptedData) this._shareAfterDecrypt = false;
    }

    async onShareClick(): Promise<void> {
        if (this.decryptedData) {
            if (!this.decryptedData.password) {
                this._snackBar.open(this._translocoService.translate("billing.passwords.share.missing_password"), this._translocoService.translate("common.close"), {
                    duration: 4000,
                });
                return;
            }

            this._openShareSheet();
            return;
        }

        this._shareAfterDecrypt = true;
        await this.onDecryptClick();
    }

    onOpenSharedLinks(): void {
        void this._router.navigate(["/zelf-keys/shares"]);
    }

    private _openShareSheet(): void {
        if (!this.decryptedData?.password) return;

        this._bottomSheet.open(PasswordShareSheetComponent, {
            data: {
                title: this.displayTitle,
                username: this.decryptedData.username || this.zelfKeyPasswordRecord?.publicData?.username || "",
                password: this.decryptedData.password,
                url: this.decryptedData.website || this.zelfKeyPasswordRecord?.publicData?.website || "",
                notes: this.decryptedData.notes || "",
            },
            backdropClass: "zelf-backdrop",
            panelClass: "zelf-bottom-sheet",
        });
    }

    onBackToList(): void {
        this._passwordDataService.clearCurrentPassword();

        this._router.navigate(["/zelf-keys/vault"]);
    }

    async onExportItem(): Promise<void> {
        if (!this.zelfKeyPasswordRecord) return;
        if (!(await this._ensureItemProofReady())) return;

        const wallet = await this._walletService.getCurrentWallet();

        // If already decrypted in the detail view, pass the decrypted data directly!
        const alreadyDecrypted = this.decryptedData
            ? [
                  {
                      title: this.displayTitle,
                      website: this.decryptedData.website || this.zelfKeyPasswordRecord.publicData?.website,
                      username: this.decryptedData.username || this.zelfKeyPasswordRecord.publicData?.username,
                      password: this.decryptedData.password,
                      notes: this.decryptedData.notes,
                      folder: this.zelfKeyPasswordRecord.publicData?.folder,
                      alias: this.zelfKeyPasswordRecord.publicData?.alias,
                  },
              ]
            : undefined;

        this._dialog.open(ExportKeyModalComponent, {
            data: {
                mode: "single",
                title: this.displayTitle,
                items: [this.zelfKeyPasswordRecord],
                alreadyDecrypted,
                hasMasterPassword: !!wallet?.hasPassword,
            },
            panelClass: "zelf-dialog-panel",
        });
    }

    onDeleteClick(): void {
        this.confirmingDelete = true;
        this.deleteMasterPassword = "";
    }

    onCancelDelete(): void {
        this.confirmingDelete = false;
        this.deleteMasterPassword = "";
    }

    async onConfirmDelete(): Promise<void> {
        if (!this.zelfKeyPasswordRecord || this.deleting) return;
        if (this.hasMasterPassword && !this.deleteMasterPassword.trim()) return;

        this.deleting = true;

        const masterPassword = this.hasMasterPassword ? this.deleteMasterPassword : "";
        const data: BiometricsBottomSheetData = {
            itemData: {
                ...this.zelfKeyPasswordRecord,
                masterPassword,
            },
            itemType: "password",
            mode: "delete",
        };

        const bottomSheetRef = this._bottomSheet.open(BiometricsBottomSheetComponent, {
            data,
            backdropClass: "zelf-backdrop",
            panelClass: "zelf-bottom-sheet-biometrics",
        });

        bottomSheetRef.afterDismissed().subscribe(async (result: BiometricResult | undefined) => {
            this.deleting = false;
            this.deleteMasterPassword = "";

            if (!result?.deleted) {
                this._changeDetectorRef.detectChanges();
                return;
            }

            this._passwordDataService.clearCurrentPassword();
            await this._zelfKeysDataService.refresh("native-delete-password");
            await this._router.navigate(["/zelf-keys/vault"]);
        });
    }

    onCopyPassword(): void {
        if (!this.decryptedData?.password) return;

        this._copyToClipboard(this.decryptedData.password);
    }

    onTogglePasswordVisibility(): void {
        this.showPassword = !this.showPassword;

        this._changeDetectorRef.detectChanges();
    }

    onCopyWebsite(): void {
        if (!this.decryptedData?.website) return;

        this._copyToClipboard(this.decryptedData.website);
    }

    onImageError(event: Event): void {
        const img = event.target as HTMLImageElement;

        img.style.display = "none";

        const container = img.parentElement;

        if (!container) return;

        container.innerHTML = `<div class="password-detail__image-error">${this._translocoService.translate("zelf_keys.common.image_not_available")}</div>`;
    }

    onDownloadZelfProof(): void {
        if (!this.zelfKeyPasswordRecord?.url) return;

        const link = document.createElement("a");

        link.href = this.zelfKeyPasswordRecord.url;
        link.download = `zelfproof-${this.zelfKeyPasswordRecord.publicData?.website || "password"}.png`;

        document.body.appendChild(link);

        link.click();

        document.body.removeChild(link);
    }

    getWebsiteHostname(website: string | undefined): string {
        if (!website) return "";

        try {
            const url = new URL(website);
            return url.hostname;
        } catch (error) {
            return website;
        }
    }

    getCategory(): string | null {
        const category = this.zelfKeyPasswordRecord?.publicData?.category;
        return ZelfKeysService.parseCategory(category);
    }

    getCategoryTranslationKey(): string | null {
        const category = this.getCategory();
        return category ? `zelf_keys.categories.${category}` : null;
    }

    copyZelfProof(): void {
        if (!this.zelfKeyPasswordRecord?.zelfProof) return;

        this._copyToClipboard(this.zelfKeyPasswordRecord.zelfProof);
    }

    copyIpfsHash(): void {
        if (!this.zelfKeyPasswordRecord?.id) return;

        this._copyToClipboard(this.zelfKeyPasswordRecord.id);
    }

    getZelfProofPreview(maxLength: number): string {
        const full = this.zelfKeyPasswordRecord?.zelfProof;
        if (!full) return "";
        if (full.length <= maxLength) return full;
        return `${full.slice(0, maxLength)}…`;
    }

    getIpfsHashPreview(maxLength: number): string {
        const full = this.zelfKeyPasswordRecord?.id;
        if (!full) return "";
        if (full.length <= maxLength) return full;
        return `${full.slice(0, maxLength)}…`;
    }

    get displayTitle(): string {
        if (this.zelfKeyPasswordRecord?.publicData?.alias) {
            return this.zelfKeyPasswordRecord.publicData.alias;
        }
        const website = this.zelfKeyPasswordRecord?.publicData?.website;
        if (!website) {
            return this._translocoService.translate("billing.passwords.detail.untitled") || "Password";
        }
        try {
            return new URL(website.includes("://") ? website : `https://${website}`).hostname.replace(/^www\./, "");
        } catch {
            return website;
        }
    }

    get initial(): string {
        const title = this.displayTitle.trim();
        return (title.charAt(0) || "P").toUpperCase();
    }

    formattedDate(value: number | string | undefined | null): string {
        return formatZelfKeysDate(value, this._translocoService.getActiveLang(), { dateStyle: "medium" }) || "—";
    }

    copyUsername(): void {
        const username = this.zelfKeyPasswordRecord?.publicData?.username;
        if (!username) return;
        this._copyToClipboard(username);
    }

    async onOpenSite(): Promise<void> {
        const website = this.zelfKeyPasswordRecord?.publicData?.website;

        if (!website) {
            console.warn("Cannot open site: missing website");
            return;
        }

        const url = website.includes("://") ? website : `https://${website}`;

        try {
            if (typeof browser !== "undefined" && browser.tabs?.create) {
                await browser.tabs.create({ url });
            } else if (typeof chrome !== "undefined" && chrome.tabs?.create) {
                chrome.tabs.create({ url });
            } else {
                window.open(url, "_blank", "noopener,noreferrer");
            }
        } catch (error) {
            window.open(url, "_blank", "noopener,noreferrer");
        }
    }
}
