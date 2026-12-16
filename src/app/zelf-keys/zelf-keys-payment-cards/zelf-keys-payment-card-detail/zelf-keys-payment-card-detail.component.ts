import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatBottomSheet } from "@angular/material/bottom-sheet";
import { MatSnackBar } from "@angular/material/snack-bar";
import { Router } from "@angular/router";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";
import { Subject, takeUntil } from "rxjs";

import { HttpWrapperService } from "app/http-wrapper.service";
import { WalletService } from "app/wallet.service";
import { CopyToClipboardBase } from "../../../base/copy-to-clipboard/copy-to-clipboard.base";
import { ChromeService } from "../../../chrome.service";
import { resolveDecryptsInPlace } from "app/core/utils/extension-view.util";
import { DecryptedPaymentCardData, PaymentCardItem } from "../../../models/zelf-key-item.model";
import { PopoutDecryptorComponent } from "../../../popout-decryptor/popout-decryptor.component";
import { PaymentCardDataService } from "../../../services/payment-card-data.service";
import { PopoutCommunicationService, PopoutDecryptionResult } from "../../../services/popout-communication.service";
import { ScrollToSectionService } from "../../../services/scroll-to-section.service";
import { ZelfKeysDataService } from "../../../services/zelf-keys-data.service";
import { extractZelfKeyProofErrorMessage, ZelfKeysProofService } from "../../../services/zelf-keys-proof.service";
import {
    BiometricResult,
    BiometricsBottomSheetComponent,
    BiometricsBottomSheetData,
} from "../../shared/biometrics-bottom-sheet/biometrics-bottom-sheet.component";
import { zelfKeysTypeKey } from "../../shared/zelf-keys-display.pipes";

@Component({
    imports: [CommonModule, FormsModule, TranslocoModule, PopoutDecryptorComponent],
    selector: "zelf-keys-payment-card-detail",
    styleUrls: ["./zelf-keys-payment-card-detail.component.scss"],
    templateUrl: "./zelf-keys-payment-card-detail.component.html",
})
export class ZelfKeysPaymentCardDetailComponent extends CopyToClipboardBase implements OnInit, OnDestroy {
    private _destroy$ = new Subject<void>();

    decryptedData: DecryptedPaymentCardData | null = null;
    confirmingDelete = false;
    deleteMasterPassword = "";
    deleting = false;
    error: string | null = null;
    isDecrypted = false;
    isLoading = false;
    hydratingProof = false;
    isPopout = false;
    paymentCard: PaymentCardItem | null = null;
    showBiometrics = false;
    showCardNumber = false;
    showCvv = false;
    showPopoutDecryptor = false;
    hasMasterPassword = false;

    constructor(
        private _bottomSheet: MatBottomSheet,
        private _changeDetectorRef: ChangeDetectorRef,
        private _httpWrapperService: HttpWrapperService,
        private _paymentCardDataService: PaymentCardDataService,
        private _popoutCommunicationService: PopoutCommunicationService,
        private _router: Router,
        private _scrollToSectionService: ScrollToSectionService,
        private _walletService: WalletService,
        private _zelfKeysDataService: ZelfKeysDataService,
        private _zelfKeysProofService: ZelfKeysProofService,
        protected _chromeService: ChromeService,
        protected _snackBar: MatSnackBar,
        protected _translocoService: TranslocoService
    ) {
        super(_chromeService, _snackBar, _translocoService);

        this.isPopout = this._chromeService.isPopout;

        this._initSubscriptions();
    }

    async ngOnInit(): Promise<void> {
        const wallet = await this._walletService.getCurrentWallet();
        this.hasMasterPassword = wallet?.hasPassword || false;
        this.loadPaymentCardData();
    }

    ngOnDestroy(): void {
        this._destroy$.next();
        this._destroy$.complete();

        this._popoutCommunicationService.clearDecryptionData();
        this._popoutCommunicationService.clearDecryptionResult();

        chrome.runtime.onMessage.removeListener(this._handleDecryptionResultListener);
    }

    getCardBankName(): string {
        if (this.paymentCard?.publicData?.card) {
            try {
                const cardData = this._parseJsonSafely(this.paymentCard.publicData.card);
                return cardData.bankName || this._translocoService.translate("zelf_keys.data_types.payment_card");
            } catch {
                return this._translocoService.translate("zelf_keys.data_types.payment_card");
            }
        }
        return this._translocoService.translate("zelf_keys.data_types.payment_card");
    }

    getCardHolderName(): string {
        if (this.decryptedData?.name) return this.decryptedData.name;

        const cardData = this._parseJsonSafely(this.paymentCard?.publicData?.card || "");
        return cardData.name || this._translocoService.translate("zelf_keys.payment_cards.placeholders.card_holder_upper");
    }

    loadPaymentCardData(): void {
        this.paymentCard = this._paymentCardDataService.getCurrentPaymentCard();

        if (!this.paymentCard) {
            setTimeout(() => {
                this._router.navigate(["/zelf-keys/vault"]);
            }, 100);
            return;
        }

        // Ensure publicData has required fields
        if (this.paymentCard.publicData && !this.paymentCard.publicData.type) {
            this.paymentCard.publicData.type = "credit_card";
        }
    }

    private async _ensureItemProofReady(): Promise<boolean> {
        if (!this.paymentCard) return false;
        if ((this.paymentCard as any).zelfProof?.trim() || this.paymentCard.publicData?.zelfProof?.trim()) return true;

        this.hydratingProof = true;
        this._changeDetectorRef.detectChanges();

        try {
            const hydrated = await this._zelfKeysProofService.ensureProof(this.paymentCard, {
                keysCategory: "paymentCards",
            });
            this.paymentCard = hydrated as PaymentCardItem;
            this._paymentCardDataService.setCurrentPaymentCard(this.paymentCard);
            return !!(hydrated as any).zelfProof?.trim();
        } catch (error) {
            console.error("Error hydrating payment card proof:", error);
            const message = extractZelfKeyProofErrorMessage(error, this._translocoService);
            this._snackBar.open(message, this._translocoService.translate("common.close"), { duration: 5000 });
            return false;
        } finally {
            this.hydratingProof = false;
            this._changeDetectorRef.detectChanges();
        }
    }

    async onDecryptClick(): Promise<void> {
        if (this.isDecrypted) {
            this._scrollToSectionService.scrollToSection("payment-card-decrypted-content", "payment-card");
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
        if (!data || !this.paymentCard) return;

        // Parse the card data from publicData.card JSON string if needed for fallback
        let cardData: any = {};
        try {
            if ((data as any)?.card) {
                cardData = this._parseJsonSafely((data as any).card);
            }
        } catch (error) {
            console.warn("Failed to parse card data from publicData.card");
        }

        this.decryptedData = {
            name: cardData.name || "",
            number: data.number || data.cardNumber || "",
            expires: data.expiryMonth && data.expiryYear ? `${data.expiryMonth}/${data.expiryYear}` : cardData.expires || "",
            bankName: cardData.bankName || "",
            cvv: data.cvv || "",
        };
        this.isDecrypted = true;

        this._changeDetectorRef.detectChanges();

        // Trigger scroll to decrypted content section
        setTimeout(() => {
            this._scrollToSectionService.scrollToSection("payment-card-decrypted-content", "payment-card");
        }, 500);
    }

    get decryptionPayload(): any {
        if (!this.paymentCard) return null;

        return {
            requestId: this.paymentCard.id,
            type: "payment-card",
            zelfProof: (this.paymentCard as any).zelfProof || this.paymentCard?.publicData?.zelfProof || "",
            publicData: {
                title: this.getCardBankName(),
                v: this.paymentCard.publicData?.v,
                website: this._translocoService.translate("zelf_keys.data_types.payment_card"),
            },
        };
    }

    private _handleDecryptionResultListener = (message: any) => {
        if (message.type === "DECRYPTION_RESULT_FROM_POPOUT" && this.paymentCard?.id === message.payload?.requestId) {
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

    private _setDecryptionDataForService(): void {
        this._popoutCommunicationService.setDecryptionData(this.decryptionPayload);
    }

    onBackToList(): void {
        this._router.navigate(["/zelf-keys/vault"]);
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
        if (!this.paymentCard || this.deleting) return;
        if (this.hasMasterPassword && !this.deleteMasterPassword.trim()) return;

        this.deleting = true;
        const masterPassword = this.hasMasterPassword
            ? this.deleteMasterPassword
            : "";
        const data: BiometricsBottomSheetData = {
            itemData: {
                ...this.paymentCard,
                masterPassword,
            },
            itemType: "payment-card",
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

            this._paymentCardDataService.clearCurrentPaymentCard();
            await this._zelfKeysDataService.refresh("native-delete-card");
            await this._router.navigate(["/zelf-keys/vault"]);
        });
    }

    onCopyCardName(): void {
        if (this.decryptedData?.name) {
            this._copyToClipboard(this.decryptedData.name);
        }
    }

    onCopyCardNumber(): void {
        if (this.decryptedData?.number) {
            this._copyToClipboard(this.decryptedData.number);
        }
    }

    onCopyExpiryDate(): void {
        if (this.decryptedData?.expires) {
            this._copyToClipboard(this.decryptedData.expires);
        }
    }

    onCopyBankName(): void {
        if (this.decryptedData?.bankName) {
            this._copyToClipboard(this.decryptedData.bankName);
        }
    }

    onToggleCvvVisibility(): void {
        this.showCvv = !this.showCvv;
    }

    onCopyCvv(): void {
        if (this.decryptedData?.cvv) {
            this._copyToClipboard(this.decryptedData.cvv);
        }
    }

    onToggleCardNumberVisibility(): void {
        this.showCardNumber = !this.showCardNumber;
    }

    onCopyPaymentCardId(): void {
        if (this.paymentCard?.id) {
            this._copyToClipboard(this.paymentCard.id);
        }
    }

    onCopyZelfProof(): void {
        if (this.paymentCard?.publicData?.zelfProof) {
            this._copyToClipboard(this.paymentCard.publicData.zelfProof);
        }
    }

    onImageError(event: Event): void {
        const img = event.target as HTMLImageElement;
        img.style.display = "none";
    }

    onDownloadZelfProof(): void {
        if (this.paymentCard?.url) {
            const link = document.createElement("a");
            link.href = this.paymentCard.url;
            link.download = `zelfproof-${this.paymentCard.id}.png`;
            link.click();
        }
    }

    getCardType(): string {
        // If decrypted, determine card type from number
        if (this.isDecrypted && this.decryptedData?.number) {
            const number = this.decryptedData.number.replace(/\s/g, "");
            if (number.startsWith("4")) return "VISA";
            if (number.startsWith("5") || number.startsWith("2")) return "MASTERCARD";
            if (number.startsWith("3")) return "AMEX";
            if (number.startsWith("6")) return "DISCOVER";
        }

        // If not decrypted, show generic card type
        return "CARD";
    }

    getMaskedCardNumber(): string {
        // If decrypted, show masked or full number based on visibility
        if (this.isDecrypted && this.decryptedData?.number) {
            if (this.showCardNumber) {
                return this.decryptedData.number;
            }

            const number = this.decryptedData.number.replace(/\s/g, "");
            const lastFour = number.slice(-4);
            const maskedLength = number.length - 4;
            const masked = "•".repeat(maskedLength);

            // Format with spaces like a typical card number
            return masked + " " + lastFour;
        }

        // If not decrypted, try to get last 4 digits from public data
        if (this.paymentCard?.publicData?.card) {
            try {
                const cardData = this._parseJsonSafely(this.paymentCard.publicData.card);
                if (cardData.last4) return `•••• •••• •••• ${cardData.last4}`;
                if (cardData.number) return `•••• •••• •••• ${cardData.number.replace(/\s/g, "").slice(-4)}`;
            } catch {
                // Fall through to generic pattern
            }
        }

        // Fallback to generic masked pattern
        return "•••• •••• •••• ••••";
    }

    getExpiryDate(): string {
        // If decrypted, show actual expiry
        if (this.isDecrypted && this.decryptedData?.expires) {
            return this.decryptedData.expires;
        }

        // If not decrypted, try to get expiry from public data
        if (this.paymentCard?.publicData?.card) {
            try {
                const cardData = this._parseJsonSafely(this.paymentCard.publicData.card);
                if (cardData.expires) {
                    return cardData.expires;
                }
            } catch {
                // Fall through to generic pattern
            }
        }

        // Fallback to generic pattern
        return this._translocoService.translate("zelf_keys.payment_cards.detail.expiry_placeholder");
    }

    getPaymentCardType(): string {
        const type = this.paymentCard?.publicData?.type;

        if (!type) return this._translocoService.translate("zelf_keys.vault.na");

        const key = zelfKeysTypeKey(type);

        return key ? this._translocoService.translate(key) : type;
    }

    getCardGradient(): string {
        // If decrypted, use card type-specific colors
        if (this.isDecrypted && this.decryptedData) {
            const cardType = this.getCardType().toLowerCase();

            switch (cardType) {
                case "visa":
                    return "linear-gradient(135deg, #1e3c72 0%, #2a5298 100%)";
                case "mastercard":
                    return "linear-gradient(135deg, #eb3349 0%, #f45c43 100%)";
                case "amex":
                    return "linear-gradient(135deg, #0066cc 0%, #004499 100%)";
                case "discover":
                    return "linear-gradient(135deg, #ff6b35 0%, #f7931e 100%)";
                default:
                    return "linear-gradient(135deg, #667eea 0%, #764ba2 100%)";
            }
        }

        // If not decrypted, use the same dynamic color system as the main list
        if (this.paymentCard?.publicData?.zelfProof) {
            return this.getDynamicCardGradient(this.paymentCard.publicData.zelfProof);
        }

        // Fallback
        return "linear-gradient(135deg, #667eea 0%, #764ba2 100%)";
    }

    private _parseJsonSafely(jsonString: string): any {
        try {
            return JSON.parse(jsonString);
        } catch {
            return {};
        }
    }

    private getCardColor(zelfProof: string): string {
        // Use zelfProof as seed for consistent colors
        let hash = 0;
        for (let i = 0; i < zelfProof.length; i++) {
            const char = zelfProof.charCodeAt(i);
            hash = (hash << 5) - hash + char;
            hash = hash & hash; // Convert to 32-bit integer
        }

        // Generate color based on hash
        const hue = Math.abs(hash) % 360;
        const saturation = 60 + (Math.abs(hash) % 30); // 60-90%
        const lightness = 45 + (Math.abs(hash) % 20); // 45-65%

        return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
    }

    private getDynamicCardGradient(zelfProof: string): string {
        const baseColor = this.getCardColor(zelfProof);
        // Convert HSL to RGB for gradient calculation
        const hsl = baseColor.match(/\d+/g);
        if (!hsl) return "linear-gradient(135deg, #667eea 0%, #764ba2 100%)";

        const h = parseInt(hsl[0]);
        const s = parseInt(hsl[1]);
        const l = parseInt(hsl[2]);

        // Create a complementary color for gradient
        const complementaryH = (h + 180) % 360;
        const lighterL = Math.min(95, l + 20);
        const darkerL = Math.max(25, l - 20);

        return `linear-gradient(135deg, hsl(${h}, ${s}%, ${lighterL}%) 0%, hsl(${complementaryH}, ${s}%, ${darkerL}%) 100%)`;
    }
}
