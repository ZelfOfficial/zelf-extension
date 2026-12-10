import { ErrorService } from "../../../services/error.service";
import { isCardHolderNameValidationError } from "../../zelf-keys-payment-cards/card-holder-name";
import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, Inject, OnInit } from "@angular/core";
import { MAT_BOTTOM_SHEET_DATA, MatBottomSheetRef } from "@angular/material/bottom-sheet";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";

import { DataPassingService } from "app/services/data-passing.service";
import { ZelfKeysService } from "app/services/zelf-keys.service";
import { WalletService } from "app/wallet.service";
import { DecryptedItemData } from "../../../models/zelf-key-item.model";
import { DataBiometricsComponent } from "../data-biometrics/data-biometrics.component";
import { VaultService } from "app/vault.service";
import { isPlanLimitReachedError } from "../../plan-limits/zelf-keys-plan-limits.util";
import { HttpWrapperService } from "app/http-wrapper.service";
import { FaceCaptureService } from "app/services/face-capture.service";
import { sendWithSessionKeyRetry } from "app/interceptors/session-key-retry";

/** Id of the password row the API refused as a duplicate, when the body carries one. */
export function passwordAlreadyExistsId(error: unknown): string | null {
    const body = (error as { error?: { code?: unknown; message?: unknown; id?: unknown } })?.error || (error as { code?: unknown; message?: unknown; id?: unknown });
    const code = String(body?.code || body?.message || "");

    if (!code.includes("ERR_PASSWORD_ALREADY_EXISTS")) return null;

    const id = (body as { id?: unknown })?.id;

    return typeof id === "string" && id.trim() ? id.trim() : null;
}

export interface BiometricResult {
    faceBase64: string;
    password: string;
    deleted?: boolean;
    retrievedData?: DecryptedItemData;
}

export interface BiometricsBottomSheetData {
    itemData: any;
    itemType: string;
    mode: "encrypt" | "decrypt" | "delete" | "capture";
}

@Component({
    imports: [CommonModule, DataBiometricsComponent, TranslocoModule],
    selector: "biometrics-bottom-sheet",
    styleUrls: ["./biometrics-bottom-sheet.component.scss"],
    templateUrl: "./biometrics-bottom-sheet.component.html",
})
export class BiometricsBottomSheetComponent implements OnInit {
    errorMessage: string = "";
    hasStorageError: boolean = false;
    isLoading: boolean = false;
    itemData: any;
    itemType: string;
    mode: "encrypt" | "decrypt" | "delete" | "capture";
    wallet: any;

    constructor(
        @Inject(MAT_BOTTOM_SHEET_DATA) public data: BiometricsBottomSheetData,
        private _bottomSheetRef: MatBottomSheetRef<BiometricsBottomSheetComponent>,
        private _changeDetectorRef: ChangeDetectorRef,
        private _dataPassingService: DataPassingService,
        private _errorService: ErrorService,
        private _translocoService: TranslocoService,
        private _vaultService: VaultService,
        private _walletService: WalletService,
        private _zelfKeysService: ZelfKeysService,
        private _httpWrapperService: HttpWrapperService | null = null,
        private _faceCaptureService: FaceCaptureService | null = null
    ) {
        this.itemData = data.itemData;
        this.itemType = data.itemType;
        this.mode = data.mode;
    }

    async ngOnInit(): Promise<void> {
        await this._setWallet();
    }

    private async _setWallet(): Promise<void> {
        const wallet = await this._walletService.getFirstWalletFromStorage();

        if (!wallet?.name) return;

        this.wallet = wallet;
        this._changeDetectorRef.detectChanges();
    }

    private _getCategoryTranslationKey(): string {
        switch (this.itemType) {
            case "password":
                return "zelf_keys.categories.password";
            case "note":
                return "zelf_keys.categories.note";
            case "payment-card":
                return "zelf_keys.categories.payment_card";
            default:
                return "zelf_keys.biometrics_bottom_sheet.item";
        }
    }

    private async _storeDataByCategory(faceBase64: string): Promise<any> {
        if (!this.itemData || Object.keys(this.itemData).length === 0) {
            throw new Error(`No data available for ${this.itemType}. Cannot proceed with storage.`);
        }

        if (!this.wallet?.zelfProof) {
            throw new Error("Wallet zelfProof is required for storage.");
        }

        const walletKeys = {
            masterPassword: this.wallet.hasPassword ? this.itemData.masterPassword : undefined,
            zelfProof: this.wallet.zelfProof,
        };

        let response: any;

        switch (this.itemType) {
            case "note":
                const notePayload = {
                    faceBase64: faceBase64,
                    folder: this.itemData.folder,
                    insideFolder: this.itemData.insideFolder,
                    keyValuePairs: this.itemData.keyValuePairs,
                    title: this.itemData.title,
                    ...walletKeys,
                };

                response = await this._zelfKeysService.storeNotes(notePayload);

                break;
            case "password":
                const passwordPayload = {
                    alias: this.itemData.alias,
                    ...(this.itemData.id ? { id: this.itemData.id } : {}),
                    faceBase64: faceBase64,
                    folder: this.itemData.folder,
                    insideFolder: this.itemData.insideFolder,
                    name: this.itemData.title,
                    notes: this.itemData.notes,
                    password: this.itemData.password,
                    username: this.itemData.email,
                    website: this.itemData.url,
                    ...walletKeys,
                };

                response = await this._zelfKeysService.storePasswordWithAuth(passwordPayload);

                break;
            case "payment-card":
                const cardPayload = {
                    alias: this.itemData.alias,
                    bankName: this.itemData.bankName,
                    cardName: this.itemData.cardName,
                    cardNumber: this.itemData.cardNumber,
                    cvv: this.itemData.cvv,
                    expiryMonth: this.itemData.expiryMonth,
                    expiryYear: this.itemData.expiryYear,
                    faceBase64: faceBase64,
                    folder: this.itemData.folder,
                    insideFolder: this.itemData.insideFolder,
                    ...walletKeys,
                };

                response = await this._zelfKeysService.storeCreditCard(cardPayload);

                break;
            default:
                throw new Error(`Unsupported item type: ${this.itemType}`);
        }

        return response;
    }

    private async _retrieveDataByCategory(faceBase64: string): Promise<any> {
        if (!this.itemData?.zelfProof) throw new Error(`No zelfProof available for ${this.itemType}. Cannot proceed with retrieval.`);

        const { publicKey: clientPublicKey, privateKey: clientPrivateKey } = await this._vaultService.generateEphemeralKeyPair();

        const versionHint = this.itemData?.publicData?.v || this.itemData?.v;
        const recordId = this.itemData?.id || this.itemData?.ipfs?.id;
        const payload = {
            zelfProof: this.itemData.zelfProof,
            faceBase64: faceBase64,
            type: this.itemType,
            clientPublicKey,
            ...(versionHint != null && String(versionHint).trim() ? { v: String(versionHint) } : {}),
            ...(this.itemType === "password" && recordId ? { id: recordId } : {}),
        };

        const response = await this._zelfKeysService.retrieve(payload);

        const encryptedMessage = response?.data?.pgp?.encryptedMessage;

        if (encryptedMessage) {
            const jsonData = await this._vaultService.decryptWithPrivateKey(encryptedMessage, clientPrivateKey);

            response.data.metadata = JSON.parse(jsonData);
            delete response.data.pgp;
        }

        return response;
    }

    private async _deleteData(faceBase64: string, masterPassword: string): Promise<any> {
        const id = this.itemData?.id || this.itemData?.identifier;

        if (!id) throw new Error("No item ID available for deletion.");

        return this._zelfKeysService.delete(id, faceBase64, masterPassword || "");
    }

    getTitle(): string {
        if (this.mode === "capture") {
            return this.itemData?.title || this._translocoService.translate("zelf_keys.biometrics_bottom_sheet.authorize_title");
        }

        const actionKey = this.mode === "encrypt" ? "encrypt" : this.mode === "delete" ? "delete" : "decrypt";

        switch (this.itemType) {
            case "payment-card":
                return this._translocoService.translate(`zelf_keys.biometrics_bottom_sheet.${actionKey}_payment_card`);
            case "note":
                return this._translocoService.translate(`zelf_keys.biometrics_bottom_sheet.${actionKey}_note`);
            default:
                return this._translocoService.translate(`zelf_keys.biometrics_bottom_sheet.${actionKey}_password`);
        }
    }

    getInstructions(): string {
        if (this.mode === "capture") {
            return this.itemData?.instructions || this._translocoService.translate("zelf_keys.biometrics_bottom_sheet.authorize_instructions");
        }

        switch (this.itemType) {
            case "payment-card":
                return this._translocoService.translate("zelf_keys.biometrics_bottom_sheet.instructions.payment_card");
            case "note":
                return this._translocoService.translate("zelf_keys.biometrics_bottom_sheet.instructions.note");
            default:
                return this._translocoService.translate("zelf_keys.biometrics_bottom_sheet.instructions.password");
        }
    }

    getItemType(): string {
        if (this.mode === "capture") {
            return this.itemData?.itemTypeTitle || this._translocoService.translate("zelf_keys.data_types.password");
        }

        switch (this.itemType) {
            case "password":
                return this._translocoService.translate("zelf_keys.data_types.password");
            case "note":
                return this._translocoService.translate("zelf_keys.data_types.note");
            case "payment-card":
                return this._translocoService.translate("zelf_keys.data_types.payment_card");
            default:
                return this._translocoService.translate("zelf_keys.biometrics_bottom_sheet.item");
        }
    }

    getItemInfo(): string {
        if (!this.itemData) return "";

        if (this.mode === "capture") {
            return this.itemData?.subtitle || "";
        }

        switch (this.itemType) {
            case "password":
                if (this.itemData?.publicData?.website) {
                    try {
                        const url = new URL(this.itemData?.publicData?.website);

                        return url.hostname;
                    } catch {
                        return this.itemData?.publicData?.website;
                    }
                }

                return this.itemData.username || this._translocoService.translate("zelf_keys.data_types.password");
            case "payment-card":
                if (this.itemData.cardNumber) {
                    const cardNumber = this.itemData.cardNumber.replace(/\s/g, "");

                    return `**** **** **** ${cardNumber.slice(-4)}`;
                }

                return this.itemData.cardName || this._translocoService.translate("zelf_keys.data_types.payment_card");
            case "note":
                return this.itemData.title || this._translocoService.translate("zelf_keys.data_types.note");
            default:
                return this._translocoService.translate("zelf_keys.biometrics_bottom_sheet.item");
        }
    }

    /**
     * Encrypt the face and the secrets from this capture, send, and on a 412
     * encrypt those same locals again. Nothing here is read back from the vault.
     */
    private async _withFreshCipher(
        biometricData: { faceBase64?: string; password?: string },
        send: (face: string, master: string) => Promise<any>
    ): Promise<any> {
        const plain = {
            face: String(biometricData?.faceBase64 || ""),
            typedPassword: String(biometricData?.password || ""),
            masterPassword: String(this.itemData?.masterPassword || ""),
            sitePassword: this.mode === "encrypt" ? String(this.itemData?.password || "") : "",
            cardNumber: this.mode === "encrypt" ? String(this.itemData?.cardNumber || "") : "",
            cvv: this.mode === "encrypt" ? String(this.itemData?.cvv || "") : "",
            noteContent: this.mode === "encrypt" ? String(this.itemData?.keyValuePairs?.content || "") : "",
        };

        try {
            return await sendWithSessionKeyRetry(async () => {
                const face = await this._sealText(plain.face, true);
                const master = await this._sealText(plain.typedPassword || plain.masterPassword, false);
                const saved = this.itemData;
                this.itemData = await this._sealedItem(plain);
                try {
                    return await send(face, master);
                } finally {
                    this.itemData = saved;
                }
            });
        } finally {
            plain.face = "";
            plain.typedPassword = "";
            plain.masterPassword = "";
            plain.sitePassword = "";
            plain.cardNumber = "";
            plain.cvv = "";
            plain.noteContent = "";
            if (biometricData) {
                biometricData.faceBase64 = "";
                biometricData.password = "";
            }
        }
    }

    private async _sealedItem(plain: {
        masterPassword: string;
        sitePassword: string;
        cardNumber: string;
        cvv: string;
        noteContent: string;
    }): Promise<any> {
        const item = { ...(this.itemData || {}) };

        if (plain.masterPassword) item.masterPassword = await this._sealText(plain.masterPassword, false);
        if (this.mode === "encrypt" && plain.sitePassword) item.password = await this._sealText(plain.sitePassword, false);
        if (this.mode === "encrypt" && plain.cardNumber) item.cardNumber = await this._sealText(plain.cardNumber, false);
        if (this.mode === "encrypt" && plain.cvv) item.cvv = await this._sealText(plain.cvv, false);
        if (this.mode === "encrypt" && plain.noteContent && item.keyValuePairs) {
            item.keyValuePairs = { ...item.keyValuePairs, content: await this._sealText(plain.noteContent, false) };
        }

        return item;
    }

    private async _sealText(value: string, face: boolean): Promise<string> {
        if (!value) return value;
        if (face) {
            if (!this._faceCaptureService) return value;
            return this._faceCaptureService.encryptCapturePayload(value);
        }
        if (!this._httpWrapperService) return value;
        return this._httpWrapperService.encryptMessage(value);
    }

    async onBiometricsSuccess(biometricData: any): Promise<void> {
        if (this.mode === "capture") {
            const face = await this._sealText(String(biometricData?.faceBase64 || ""), true);
            if (biometricData) biometricData.faceBase64 = "";
            this._bottomSheetRef.dismiss({ ...biometricData, faceBase64: face, password: "" });
            return;
        }

        if (this.mode === "delete") {
            try {
                this.isLoading = true;
                this.errorMessage = "";
                this._changeDetectorRef.detectChanges();

                await this._withFreshCipher(biometricData, (face, master) => this._deleteData(face, master));
                this._bottomSheetRef.dismiss({ ...biometricData, deleted: true });
            } catch (error: any) {
                console.error(`Error deleting ${this.itemType} data:`, error);
                this.isLoading = false;
                this.errorMessage = this._translateApiError(error, this._translocoService.translate("zelf_keys.vault.delete_failed"));
                this._changeDetectorRef.detectChanges();
            }

            return;
        }

        if (this.mode === "decrypt") {
            try {
                this.isLoading = true;
                this.errorMessage = "";
                this._changeDetectorRef.detectChanges();

                const retrievedData = await this._withFreshCipher(biometricData, (face) => this._retrieveDataByCategory(face));

                this._bottomSheetRef.dismiss({
                    ...biometricData,
                    retrievedData: retrievedData?.data || retrievedData,
                });
            } catch (error: any) {
                console.error(`Error retrieving ${this.itemType} data:`, error);

                this.isLoading = false;

                this.errorMessage = this._translateApiError(
                    error,
                    this._translocoService.translate("zelf_keys.errors.retrieving", { type: this.itemType })
                );
                this._changeDetectorRef.detectChanges();
            }

            return;
        }

        try {
            this.isLoading = true;
            this.errorMessage = "";
            this.hasStorageError = false;
            this._changeDetectorRef.detectChanges();

            const response = await this._withFreshCipher(biometricData, (face) => this._storeDataByCategory(face));
            const resultData = response?.data || response;

            if (resultData) {
                let formType: string;

                switch (this.itemType) {
                    case "password":
                        formType = "passwords";
                        break;
                    case "note":
                        formType = "notes";
                        break;
                    case "payment-card":
                        formType = "payment-cards";
                        break;
                    default:
                        formType = this.itemType;
                }

                await this._dataPassingService.storeResult(formType, resultData);
            }

            this._bottomSheetRef.dismiss(biometricData);
        } catch (error: any) {
            if (isPlanLimitReachedError(error)) {
                this.isLoading = false;
                this._bottomSheetRef.dismiss({ planLimitReached: error });

                return;
            }

            const existingPasswordId = passwordAlreadyExistsId(error);
            if (existingPasswordId) {
                this.isLoading = false;
                const update = window.confirm(this._translocoService.translate("zelf_keys.vault.password_already_exists"));
                this._bottomSheetRef.dismiss(update ? { passwordAlreadyExists: { id: existingPasswordId } } : undefined);

                return;
            }

            console.error(`Error storing ${this.itemType} data:`, error);

            this.isLoading = false;
            this.hasStorageError = true;

            let translatedError: string | null = null;

            // Backend 409 on the card holder name (#574): same message as the form.
            if (this.itemType === "payment-card" && isCardHolderNameValidationError(error)) {
                translatedError = this._translocoService.translate("billing.payment_cards.form.card_holder.errors.invalid_chars");
            }

            const errorKeys = [error?.error?.error, error?.error?.message, error?.message].filter(Boolean);

            for (const errorKey of translatedError ? [] : errorKeys) {
                if (!errorKey) continue;

                const formattedKey = `errors.${errorKey}`;
                const translation = this._translocoService.translate(formattedKey);

                if (translation !== formattedKey) {
                    translatedError = translation;
                    break;
                }
            }

            // If we have a translatable error, use it; otherwise use generic message
            if (translatedError) {
                this.errorMessage = translatedError;
            } else {
                const categoryKey = this._getCategoryTranslationKey();
                const category = this._translocoService.translate(categoryKey);

                this.errorMessage = this._translocoService.translate("zelf_keys.biometrics_bottom_sheet.error.storage_failed", {
                    category,
                });
            }

            this._changeDetectorRef.detectChanges();
        }
    }

    /**
     * Wrong password / password required / face mismatch / liveness → the same translated (en/es)
     * messages as Zelf ID unlock (#50) instead of the raw API text ("ERR_INVALID_PASSWORD").
     */
    private _translateApiError(error: any, fallback: string): string {
        const key = this._errorService.resolveErrorKey(error);

        if (this._errorService.isLivenessError(key)) return this._translocoService.translate("errors.liveness_failed_help");

        const formatted = `errors.${key}`;
        const translated = this._translocoService.translate(formatted);

        return translated !== formatted ? translated : fallback;
    }

    onBiometricsCancel(): void {
        this._bottomSheetRef.dismiss();
    }

    onClose(): void {
        this._bottomSheetRef.dismiss();
    }
}
