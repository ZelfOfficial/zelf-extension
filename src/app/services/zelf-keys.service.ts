import { inject, Injectable } from "@angular/core";
import { environment } from "environments/environment";
import { HttpWrapperService } from "../http-wrapper.service";
import { AuthService } from "./auth.service";
import { FaceApiService } from "./face-api/face-api.service";
import { ZelfKeysLimitsFetch } from "app/zelf-keys/plan-limits/zelf-keys-plan-limits.model";
import { isLimitsFallbackError, parseLimitsPayload } from "app/zelf-keys/plan-limits/zelf-keys-plan-limits.util";

/**
 * Interface for storing a password via ZelfKeys API
 */
export interface StorePasswordRequest {
    website: string; // Website name (e.g., "Stripe")
    username: string; // Account name (e.g., "miguel@verifik.co")
    password: string; // Password
    alias?: string;
    folder?: string;
    insideFolder?: boolean;
    notes?: string;
    faceBase64: string; // Encrypted face image from biometrics
    masterPassword?: string; // Wallet master password (encrypted)
    zelfProof?: string;
    /**
     * Import/migration only. The server stores every row and locks the ones past the plan cap.
     * Manual saves omit this and still stop at the cap.
     */
    allowPlanOverflow?: boolean;
}

/** Per-item payload for bulk password store (auth fields live on the parent request). */
export interface StorePasswordBulkItem {
    website: string;
    username: string;
    password: string;
    alias?: string;
    folder?: string;
    insideFolder?: boolean;
    notes?: string;
}

/** Bulk store request: one face + masterPassword + encrypted password rows. */
export interface StorePasswordsBulkRequest {
    faceBase64: string;
    masterPassword?: string;
    passwords: StorePasswordBulkItem[];
    /** Import/migration only. See StorePasswordRequest.allowPlanOverflow. */
    allowPlanOverflow?: boolean;
    /** The same id in every batch of one import: they all carry the same face capture. */
    importId?: string;
}

/** Per-row success from POST /api/zelf-keys/store/passwords. */
export interface StorePasswordBulkSuccessRow {
    index: number;
    type?: string;
    zelfProof?: string;
    message?: string;
}

/** Per-row failure from POST /api/zelf-keys/store/passwords. */
export interface StorePasswordBulkFailedRow {
    index: number;
    message: string;
    code?: string;
}

/** 200 response body from POST /api/zelf-keys/store/passwords. */
export interface StorePasswordsBulkResponseData {
    success: StorePasswordBulkSuccessRow[];
    failed: StorePasswordBulkFailedRow[];
    total: number;
    successCount: number;
    failedCount: number;
    maxBatchSize: number;
}

/**
 * Interface for storing a ZOTP via ZelfKeys API
 */
export interface StoreZOTPRequest {
    username: string; // Account name (e.g., "miguel@verifik.co")
    setupKey: string; // TOTP setup key (secret)
    issuer: string; // Issuer name (e.g., "Stripe")
    folder?: string;
    insideFolder?: boolean;
    faceBase64: string; // Encrypted face image from biometrics
    masterPassword?: string; // Wallet master password (encrypted) — required when wallet has password
    protection?: "face" | "face_password"; // Decrypt protection stored in publicData
    /** TOTP settings (stored in encrypted metadata by the API). */
    algorithm?: string;
    digits?: string | number;
    period?: string | number;
    /** Importing several accounts with one face capture: the same id for all of them. */
    importId?: string;
}

/**
 * Interface for retrieving encrypted data
 */
export interface RetrieveRequest {
    zelfProof: string; // Wallet zelfProof
    faceBase64: string; // Encrypted face image from biometrics
    clientPublicKey: string; // Ephemeral client public key for transport encryption
    type?: string;
    v?: string | number;
    password?: string; // Optional ZelfProof password (retrieve decrypt)
    /** Wallet master password (PGP-encrypted) — same field name as store/delete endpoints. */
    masterPassword?: string;
    /** Item decrypt protection — API may read this or publicData.protection on the request body. */
    protection?: "face" | "face_password";
    publicData?: {
        protection?: "face" | "face_password";
        v?: string | number;
    };
    /** Password pin id. The server refuses a row past the plan cap with ERR_PLAN_ITEM_LOCKED. */
    id?: string;
}

/**
 * POST /api/zelf-keys/retrieve/passwords: several passwords with one face capture (export).
 * Every password comes back encrypted to clientPublicKey.
 */
export interface RetrievePasswordsBulkRequest {
    faceBase64: string;
    clientPublicKey: string;
    /** Wallet master password (encrypted), as in RetrieveRequest.password. */
    password?: string;
    masterPassword?: string;
    /** 1–50 items. `id` lets the server apply the plan lock. */
    items: { zelfProof: string; v?: string; id?: string }[];
}

export interface RetrievePasswordsBulkResponseData {
    success: { index: number; publicData?: Record<string, any>; pgp?: { encryptedMessage?: string } }[];
    failed: { index: number; message?: string; code?: string }[];
    total: number;
    successCount: number;
    failedCount: number;
    maxBatchSize: number;
}

/**
 * Interface for previewing encrypted data (metadata only)
 */
export interface PreviewRequest {
    zelfProof: string; // Wallet zelfProof
    faceBase64: string; // Encrypted face image from biometrics
}

/**
 * Interface for listing stored items
 */
export interface ListRequest {
    category: "password" | "notes" | "credit_card" | "contact" | "zotp";
}

/**
 * Service for interacting with ZelfKeys API
 * Handles storage, retrieval, and management of encrypted passwords/ZOTPs
 */
@Injectable({
    providedIn: "root",
})
export class ZelfKeysService {
    private readonly baseUrl: string = environment.v4ApiUrl;
    private readonly apiPath: string = "/api/zelf-keys";
    private readonly _faceApi = inject(FaceApiService);

    constructor(
        private _httpWrapper: HttpWrapperService,
        private _authService: AuthService
    ) {}

    private _postWithFace(action: string, url: string, body: object, options: Record<string, unknown> = {}): Promise<any> {
        return this._faceApi.sendWithFace("post", url, body, { action }, options);
    }

    private _putWithFace(action: string, url: string, body: object, options: Record<string, unknown> = {}): Promise<any> {
        return this._faceApi.sendWithFace("put", url, body, { action }, options);
    }

    async listPasswords(): Promise<any> {
        const token = await this._authService.checkAccessToken();

        return this._httpWrapper.sendRequest(
            "get",
            `${this.baseUrl}${this.apiPath}/list?category=password`,
            {},
            { headers: { Authorization: `Bearer ${token}` } }
        );
    }

    async listNotes(): Promise<any> {
        const token = await this._authService.checkAccessToken();

        return this._httpWrapper.sendRequest(
            "get",
            `${this.baseUrl}${this.apiPath}/list?category=notes`,
            {},
            { headers: { Authorization: `Bearer ${token}` } }
        );
    }

    async storeNotes(request: {
        title: string;
        keyValuePairs: any;
        folder?: string;
        insideFolder?: boolean;
        faceBase64: string;
        masterPassword?: string;
        zelfProof?: string;
    }): Promise<any> {
        const token = await this._authService.checkAccessToken();

        return this._postWithFace("store-notes", `${this.baseUrl}${this.apiPath}/store/notes`, request, {
            headers: { Authorization: `Bearer ${token}` },
        });
    }

    /**
     * Store a password in ZelfKeys
     * @param request - Store password request with all required fields
     * @returns Promise with the stored item response (wrapped in { data })
     */
    /**
     * Plan, counts, and spendable ZNS for password and 2FA slots.
     * 401, 403, and 404 mean this session cannot read limits yet. Callers fall back
     * and do not surface those responses as a storage error.
     */
    async getVaultLimits(): Promise<ZelfKeysLimitsFetch> {
        try {
            const token = await this._authService.checkAccessToken();
            const response = await this._httpWrapper.sendRequest("get", `${this.baseUrl}${this.apiPath}/limits`, {}, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const limits = parseLimitsPayload(response);

            if (!limits) return { status: "error" };

            return { status: "ok", limits };
        } catch (error) {
            if (isLimitsFallbackError(error)) return { status: "unsupported" };

            return { status: "error" };
        }
    }

    /**
     * Spend ZNS for one extra password or 2FA slot (12 months).
     * Face verification matches a key save.
     */
    async purchaseExtraSlot(request: {
        kind: "password" | "zotp";
        idempotencyKey: string;
        faceBase64: string;
        masterPassword?: string;
    }): Promise<any> {
        const token = await this._authService.checkAccessToken();

        return this._postWithFace("purchase-slot", `${this.baseUrl}${this.apiPath}/slots`, request, {
            headers: { Authorization: `Bearer ${token}` },
        });
    }

    async storePassword(request: StorePasswordRequest): Promise<any> {
        const url = `${this.baseUrl}${this.apiPath}/store/password`;

        return this._postWithFace("store-password", url, request);
    }

    /**
     * Store a ZOTP in ZelfKeys
     * @param request - Store ZOTP request with all required fields
     * @returns Promise with the stored item response (wrapped in { data })
     */
    async storeZOTP(request: StoreZOTPRequest): Promise<any> {
        const url = `${this.baseUrl}${this.apiPath}/store/zotp`;

        return this._postWithFace("store-zotp", url, request);
    }

    /**
     * Retrieve and decrypt a stored password/ZOTP
     * @param request - Retrieve request with zelfProof and faceBase64
     * @returns Promise with the decrypted data
     */
    async retrieve(request: RetrieveRequest): Promise<any> {
        const token = await this._authService.checkAccessToken();
        const url = `${this.baseUrl}${this.apiPath}/retrieve`;

        return this._postWithFace("retrieve", url, request, {
            headers: { Authorization: `Bearer ${token}` },
        });
    }

    /**
     * Open several passwords with one face capture (export). One capture is valid for one request,
     * so a longer export needs a new capture per request.
     */
    async retrievePasswordsBulk(request: RetrievePasswordsBulkRequest): Promise<{ data: RetrievePasswordsBulkResponseData }> {
        const token = await this._authService.checkAccessToken();
        const url = `${this.baseUrl}${this.apiPath}/retrieve/passwords`;

        return this._postWithFace("retrieve", url, request, {
            headers: { Authorization: `Bearer ${token}` },
        });
    }

    /**
     * Preview stored item metadata without decrypting
     * @param request - Preview request with zelfProof and faceBase64
     * @returns Promise with the preview data (metadata only)
     */
    async preview(request: PreviewRequest): Promise<any> {
        const url = `${this.baseUrl}${this.apiPath}/preview`;

        return this._postWithFace("preview", url, request);
    }

    /**
     * List all stored items, optionally filtered by category
     * @param category - Optional category to filter (password, notes, credit_card, contact, zotp). If omitted, returns all items.
     * @returns Promise with the list of items
     */
    async list(category?: "password" | "notes" | "credit_card" | "contact" | "zotp"): Promise<any> {
        const url = `${this.baseUrl}${this.apiPath}/list`;

        return this._httpWrapper.sendRequest("get", url, category ? { category } : {});
    }

    /**
     * Hydrate a single item's ZelfKey proof from its pin URL (list rows omit zelfProof).
     */
    async getProof(id: string): Promise<any> {
        const token = await this._authService.checkAccessToken();

        return this._httpWrapper.sendRequest(
            "get",
            `${this.baseUrl}${this.apiPath}/proof`,
            { id },
            { headers: { Authorization: `Bearer ${token}` } }
        );
    }

    /**
     * List all ZOTPs (passwords with folder="ZOTP")
     * This is a convenience method that filters the password list
     * @param zelfProof - Wallet zelfProof for authentication
     * @param faceBase64 - Encrypted face image from biometrics
     * @returns Promise with the list of ZOTPs
     */
    async listZOTPs(zelfProof: string, faceBase64: string): Promise<any> {
        // First, get the preview list to see metadata without decrypting
        const previewRequest: PreviewRequest = {
            zelfProof,
            faceBase64,
        };

        // We'll need to use the list endpoint and then filter by folder
        // For now, we'll use the list endpoint and filter client-side
        const response = await this.list("password");

        if (!response?.data || !Array.isArray(response.data)) {
            return { data: [] };
        }

        // Filter items where folder is "ZOTP"
        const zotps = response.data.filter((item: any) => item.folder === "ZOTP");

        return { data: zotps };
    }

    /**
     * Store a password in ZelfKeys with auth header
     */
    async storePasswordWithAuth(request: StorePasswordRequest & { name?: string }): Promise<any> {
        const token = await this._authService.checkAccessToken();
        const url = `${this.baseUrl}${this.apiPath}/store/password`;

        return this._postWithFace("store-password", url, request, {
            headers: { Authorization: `Bearer ${token}` },
        });
    }

    /**
     * Bulk store passwords in ZelfKeys with auth header.
     * POST /api/zelf-keys/store/passwords — JWT + one faceBase64 + masterPassword + passwords[] (1–100).
     */
    async storePasswordsBulkWithAuth(request: StorePasswordsBulkRequest): Promise<{ data: StorePasswordsBulkResponseData }> {
        const token = await this._authService.checkAccessToken();
        const url = `${this.baseUrl}${this.apiPath}/store/passwords`;

        return this._postWithFace("store-passwords-bulk", url, request, {
            headers: { Authorization: `Bearer ${token}` },
        });
    }

    /**
     * Store a credit card in ZelfKeys with auth header
     */
    async storeCreditCard(request: {
        cardName: string;
        cardNumber: string;
        expiryMonth: string;
        expiryYear: string;
        alias?: string;
        folder?: string;
        insideFolder?: boolean;
        cvv?: string;
        bankName?: string;
        faceBase64: string;
        masterPassword?: string;
        zelfProof?: string;
    }): Promise<any> {
        const token = await this._authService.checkAccessToken();
        const url = `${this.baseUrl}${this.apiPath}/store/credit-card`;
        return this._postWithFace("store-credit-card", url, request, {
            headers: { Authorization: `Bearer ${token}` },
        });
    }
    /**
     * Delete a ZelfKey by ID
     * @param id - IPFS ID of the ZelfKey to delete
     * @param faceBase64 - Encrypted face image from biometrics
     * @param masterPassword - Encrypted master password
     * @returns Promise with the deletion response
     */
    async delete(id: string, faceBase64: string, masterPassword: string): Promise<any> {
        const token = await this._authService.checkAccessToken();
        const url = `${this.baseUrl}${this.apiPath}/delete/${id}`;

        return this._putWithFace(
            "delete",
            url,
            {
                id,
                faceBase64,
                masterPassword,
            },
            {
                headers: { Authorization: `Bearer ${token}` },
            }
        );
    }

    /**
     * Parse category string to extract the category name
     * Example: "user.zelf_password" -> "password"
     * @param category - Full category string (e.g., "user.zelf_password")
     * @returns Parsed category name (everything after the last underscore)
     */
    static parseCategory(category: string | null | undefined): string | null {
        if (!category) return null;

        // Find the last underscore in the category string
        const lastUnderscoreIndex = category.lastIndexOf("_");

        if (lastUnderscoreIndex === -1) {
            // No underscore found, return the original category
            return category;
        }

        // Return everything after the last underscore
        return category.substring(lastUnderscoreIndex + 1);
    }
}
