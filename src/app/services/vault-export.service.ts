import { Injectable } from "@angular/core";
import { VaultService } from "../vault.service";
import { ZelfKeysProofService, getZelfKeyItemProofId } from "./zelf-keys-proof.service";
import { ZelfKeysService } from "./zelf-keys.service";

export type ExportFormat =
    | "lastpass"
    | "bitwarden_csv"
    | "bitwarden_json"
    | "1password"
    | "chrome"
    | "apple"
    | "keepassxc";

export interface ExportFormatOption {
    id: ExportFormat;
    name: string;
    description: string;
    extension: "csv" | "json";
    mimeType: string;
}

export interface ExportableCredential {
    title?: string;
    website?: string;
    username?: string;
    password?: string;
    notes?: string;
    folder?: string;
    alias?: string;
    favorite?: boolean;
}

export interface DecryptBatchProgress {
    current: number;
    total: number;
    title: string;
}

export interface DecryptBatchFailure {
    item: any;
    error: string;
}

export interface DecryptGroupResult {
    succeeded: ExportableCredential[];
    failed: DecryptBatchFailure[];
    /** How many of the given items this call handled. The rest needs another face capture. */
    processed: number;
}

/** Error code for a password past the plan cap (same code as the API). */
export const PLAN_ITEM_LOCKED = "ERR_PLAN_ITEM_LOCKED";

/** One request to /retrieve/passwords opens at most this many passwords (server limit). */
export const PASSWORD_EXPORT_GROUP_SIZE = 50;

/** Item ready for decryption: its proof is loaded. */
interface PreparedExportItem {
    item: any;
    title: string;
    zelfProof: string;
    v?: string;
    id?: string;
}

@Injectable({
    providedIn: "root",
})
export class VaultExportService {
    readonly formatOptions: ExportFormatOption[] = [
        {
            id: "lastpass",
            name: "LastPass (Universal CSV)",
            description: "Compatible with LastPass, Bitwarden, 1Password, Chrome, Apple, and KeePassXC",
            extension: "csv",
            mimeType: "text/csv;charset=utf-8;",
        },
        {
            id: "bitwarden_csv",
            name: "Bitwarden (CSV)",
            description: "Standard Bitwarden import format with login URIs and folders",
            extension: "csv",
            mimeType: "text/csv;charset=utf-8;",
        },
        {
            id: "bitwarden_json",
            name: "Bitwarden (JSON)",
            description: "Standard unencrypted Bitwarden JSON export structure",
            extension: "json",
            mimeType: "application/json;charset=utf-8;",
        },
        {
            id: "1password",
            name: "1Password (CSV)",
            description: "Title, URL, Username, Password, Notes format",
            extension: "csv",
            mimeType: "text/csv;charset=utf-8;",
        },
        {
            id: "chrome",
            name: "Google Chrome / Password Manager (CSV)",
            description: "name, url, username, password, note format",
            extension: "csv",
            mimeType: "text/csv;charset=utf-8;",
        },
        {
            id: "apple",
            name: "Apple Passwords / iCloud Keychain (CSV)",
            description: "Title, URL, Username, Password, Notes, OTPAuth format",
            extension: "csv",
            mimeType: "text/csv;charset=utf-8;",
        },
        {
            id: "keepassxc",
            name: "KeePassXC (CSV)",
            description: "Group, Title, Username, Password, URL, Notes format",
            extension: "csv",
            mimeType: "text/csv;charset=utf-8;",
        },
    ];

    constructor(
        private _vaultService: VaultService,
        private _zelfKeysProofService: ZelfKeysProofService,
        private _zelfKeysService: ZelfKeysService
    ) {}

    /**
     * Escape a single field following RFC 4180 rules.
     */
    private _escapeCsvField(value: any): string {
        if (value === null || value === undefined) return "";
        const str = String(value);
        if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
            return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
    }

    /**
     * Build CSV string from rows with UTF-8 BOM.
     */
    private _buildCsv(headers: string[], rows: string[][]): string {
        const headerLine = headers.map((h) => this._escapeCsvField(h)).join(",");
        const dataLines = rows.map((row) => row.map((val) => this._escapeCsvField(val)).join(","));
        // Prepend UTF-8 BOM so Excel and desktop password managers recognize UTF-8 encoding
        return "\uFEFF" + [headerLine, ...dataLines].join("\r\n");
    }

    /**
     * Clean website URL to ensure proper formatting for export.
     */
    private _normalizeUrl(url: string | undefined): string {
        if (!url) return "";
        const trimmed = url.trim();
        if (!trimmed) return "";
        if (/^https?:\/\//i.test(trimmed)) return trimmed;
        return `https://${trimmed}`;
    }

    /**
     * Derives a clean title/name for an item.
     */
    private _deriveTitle(item: ExportableCredential): string {
        if (item.title?.trim()) return item.title.trim();
        if (item.alias?.trim()) return item.alias.trim();
        if (item.website?.trim()) {
            try {
                const u = new URL(this._normalizeUrl(item.website));
                return u.hostname;
            } catch {
                return item.website.trim();
            }
        }
        return "Password";
    }

    /**
     * Exports credentials into the chosen provider format.
     */
    exportToString(format: ExportFormat, credentials: ExportableCredential[]): string {
        switch (format) {
            case "lastpass":
                return this._exportLastPass(credentials);
            case "bitwarden_csv":
                return this._exportBitwardenCsv(credentials);
            case "bitwarden_json":
                return this._exportBitwardenJson(credentials);
            case "1password":
                return this._export1Password(credentials);
            case "chrome":
                return this._exportChrome(credentials);
            case "apple":
                return this._exportApple(credentials);
            case "keepassxc":
                return this._exportKeePassXC(credentials);
            default:
                return this._exportLastPass(credentials);
        }
    }

    /**
     * LastPass CSV format:
     * url,username,password,extra,name,grouping,fav
     */
    private _exportLastPass(credentials: ExportableCredential[]): string {
        const headers = ["url", "username", "password", "extra", "name", "grouping", "fav"];
        const rows = credentials.map((item) => [
            this._normalizeUrl(item.website),
            item.username || "",
            item.password || "",
            item.notes || "",
            this._deriveTitle(item),
            item.folder || "",
            item.favorite ? "1" : "0",
        ]);
        return this._buildCsv(headers, rows);
    }

    /**
     * Bitwarden CSV format:
     * folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp
     */
    private _exportBitwardenCsv(credentials: ExportableCredential[]): string {
        const headers = [
            "folder",
            "favorite",
            "type",
            "name",
            "notes",
            "fields",
            "reprompt",
            "login_uri",
            "login_username",
            "login_password",
            "login_totp",
        ];
        const rows = credentials.map((item) => [
            item.folder || "",
            item.favorite ? "1" : "0",
            "login",
            this._deriveTitle(item),
            item.notes || "",
            "",
            "0",
            this._normalizeUrl(item.website),
            item.username || "",
            item.password || "",
            "",
        ]);
        return this._buildCsv(headers, rows);
    }

    /**
     * Bitwarden JSON format (unencrypted export standard).
     */
    private _exportBitwardenJson(credentials: ExportableCredential[]): string {
        // Collect distinct folders
        const folderSet = new Set<string>();
        credentials.forEach((c) => {
            if (c.folder?.trim()) folderSet.add(c.folder.trim());
        });
        const folders = Array.from(folderSet).map((name, index) => ({
            id: `folder-${index + 1}`,
            name,
        }));
        const folderMap = new Map<string, string>();
        folders.forEach((f) => folderMap.set(f.name, f.id));

        const items = credentials.map((item, index) => {
            const folderId = item.folder ? folderMap.get(item.folder) || null : null;
            const uri = this._normalizeUrl(item.website);
            return {
                id: `item-${index + 1}`,
                organizationId: null,
                folderId,
                type: 1, // 1 = Login
                reprompt: 0,
                name: this._deriveTitle(item),
                notes: item.notes || null,
                favorite: !!item.favorite,
                login: {
                    uris: uri ? [{ match: null, uri }] : [],
                    username: item.username || null,
                    password: item.password || null,
                    totp: null,
                },
            };
        });

        const json = {
            encrypted: false,
            folders,
            items,
        };

        return JSON.stringify(json, null, 2);
    }

    /**
     * 1Password CSV format:
     * Title,URL,Username,Password,Notes
     */
    private _export1Password(credentials: ExportableCredential[]): string {
        const headers = ["Title", "URL", "Username", "Password", "Notes"];
        const rows = credentials.map((item) => [
            this._deriveTitle(item),
            this._normalizeUrl(item.website),
            item.username || "",
            item.password || "",
            item.notes || "",
        ]);
        return this._buildCsv(headers, rows);
    }

    /**
     * Google Chrome / Password Manager CSV format:
     * name,url,username,password,note
     */
    private _exportChrome(credentials: ExportableCredential[]): string {
        const headers = ["name", "url", "username", "password", "note"];
        const rows = credentials.map((item) => [
            this._deriveTitle(item),
            this._normalizeUrl(item.website),
            item.username || "",
            item.password || "",
            item.notes || "",
        ]);
        return this._buildCsv(headers, rows);
    }

    /**
     * Apple Passwords / iCloud Keychain CSV format:
     * Title,URL,Username,Password,Notes,OTPAuth
     */
    private _exportApple(credentials: ExportableCredential[]): string {
        const headers = ["Title", "URL", "Username", "Password", "Notes", "OTPAuth"];
        const rows = credentials.map((item) => [
            this._deriveTitle(item),
            this._normalizeUrl(item.website),
            item.username || "",
            item.password || "",
            item.notes || "",
            "",
        ]);
        return this._buildCsv(headers, rows);
    }

    /**
     * KeePassXC CSV format:
     * Group,Title,Username,Password,URL,Notes
     */
    private _exportKeePassXC(credentials: ExportableCredential[]): string {
        const headers = ["Group", "Title", "Username", "Password", "URL", "Notes"];
        const rows = credentials.map((item) => [
            item.folder ? `Root/${item.folder}` : "Root",
            this._deriveTitle(item),
            item.username || "",
            item.password || "",
            this._normalizeUrl(item.website),
            item.notes || "",
        ]);
        return this._buildCsv(headers, rows);
    }

    /**
     * Helper to download the content as a file in the browser.
     */
    downloadFile(content: string, filename: string, mimeType: string): void {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    /**
     * Copy content to clipboard safely.
     */
    async copyToClipboard(content: string): Promise<boolean> {
        try {
            if (navigator?.clipboard?.writeText) {
                await navigator.clipboard.writeText(content);
                return true;
            }
            const textArea = document.createElement("textarea");
            textArea.value = content;
            textArea.style.position = "fixed";
            textArea.style.opacity = "0";
            document.body.appendChild(textArea);
            textArea.focus();
            textArea.select();
            const success = document.execCommand("copy");
            document.body.removeChild(textArea);
            return success;
        } catch (error) {
            console.error("Clipboard copy failed:", error);
            return false;
        }
    }

    /**
     * Decrypts the next group of passwords with one face capture: one request to
     * POST /zelf-keys/retrieve/passwords for up to PASSWORD_EXPORT_GROUP_SIZE items, each one encrypted
     * to a fresh key pair made for this request. A capture is accepted by the server only once, so the
     * caller asks for a new one for the items after `processed`.
     * Until the server has that route (404), it falls back to the older one-request-per-password path
     * for every item given.
     * Throws when the whole request fails (for example the face or the master password was refused).
     */
    async decryptPasswordGroup(
        rawItems: any[],
        faceBase64: string,
        masterPassword?: string,
        onProgress?: (progress: DecryptBatchProgress) => void,
        position: { offset: number; total: number } = { offset: 0, total: rawItems.length }
    ): Promise<DecryptGroupResult> {
        const group = rawItems.slice(0, PASSWORD_EXPORT_GROUP_SIZE);
        const prepared: PreparedExportItem[] = [];
        const failed: DecryptBatchFailure[] = [];

        for (let i = 0; i < group.length; i++) {
            const { item, title } = this._exportItem(group[i], position.offset + i);

            onProgress?.({ current: position.offset + i + 1, total: position.total, title });

            // Past the plan cap: the server refuses it too, so don't spend the request on it.
            if (item?.planLocked === true) {
                failed.push({ item, error: PLAN_ITEM_LOCKED });
                continue;
            }

            const ready = await this._withProof(item, title);
            if ("error" in ready) {
                failed.push(ready.error);
                continue;
            }

            prepared.push(ready.prepared);
        }

        if (!prepared.length) {
            return { succeeded: [], failed, processed: group.length };
        }

        const { publicKey: clientPublicKey, privateKey: clientPrivateKey } = await this._vaultService.generateEphemeralKeyPair();

        let response: any;
        try {
            response = await this._zelfKeysService.retrievePasswordsBulk({
                faceBase64,
                clientPublicKey,
                password: masterPassword || undefined,
                items: prepared.map(({ zelfProof, v, id }) => ({
                    zelfProof,
                    ...(v ? { v } : {}),
                    ...(id ? { id } : {}),
                })),
            });
        } catch (err: any) {
            if (err?.status !== 404) throw err;

            // Server without the bulk route yet: same path as before, one request per password.
            const rest = [...prepared.map((entry) => entry.item), ...rawItems.slice(group.length)];
            const legacy = await this.decryptBatch(rest, faceBase64, masterPassword, onProgress);

            return { succeeded: legacy.succeeded, failed: [...failed, ...legacy.failed], processed: rawItems.length };
        }

        const data = response?.data ?? {};
        const opened = new Map<number, any>();
        for (const entry of Array.isArray(data.success) ? data.success : []) {
            if (Number.isInteger(entry?.index)) opened.set(entry.index, entry);
        }
        const refused = new Map<number, string>();
        for (const entry of Array.isArray(data.failed) ? data.failed : []) {
            if (Number.isInteger(entry?.index)) refused.set(entry.index, entry.code || entry.message || "Decryption failed");
        }

        const succeeded: ExportableCredential[] = [];

        for (let i = 0; i < prepared.length; i++) {
            const entry = prepared[i];
            const record = opened.get(i);

            if (!record) {
                failed.push({ item: entry.item, error: refused.get(i) || "Decryption failed" });
                continue;
            }

            try {
                succeeded.push(await this._credentialFromRecord(record, entry, clientPrivateKey));
            } catch (err: any) {
                console.warn(`Failed to decrypt item ${entry.title}:`, err?.name || err);
                failed.push({ item: entry.item, error: "Decryption failed" });
            }
        }

        return { succeeded, failed, processed: group.length };
    }

    private _exportItem(raw: any, index: number): { item: any; title: string } {
        const item = raw?.raw || raw;
        const title = item?.publicData?.title || item?.publicData?.website || item?.website || item?.title || `Password #${index + 1}`;

        return { item, title };
    }

    /** Loads the item's proof when the list row came without it. */
    private async _withProof(item: any, title: string): Promise<{ prepared: PreparedExportItem } | { error: DecryptBatchFailure }> {
        let hydrated = item;
        let zelfProof = item?.zelfProof || item?.publicData?.zelfProof;

        if (!zelfProof?.trim()) {
            try {
                hydrated = await this._zelfKeysProofService.ensureProof(item, { keysCategory: "passwords" });
                zelfProof = hydrated?.zelfProof || hydrated?.publicData?.zelfProof;
            } catch (hydrateError) {
                console.warn(`Failed to hydrate proof for ${title}:`, hydrateError);
                return { error: { item, error: "proof_load_failed" } };
            }
        }

        if (!zelfProof?.trim()) {
            return { error: { item: hydrated, error: "proof_load_failed" } };
        }

        const versionHint = hydrated?.publicData?.v ?? hydrated?.v;
        const id = getZelfKeyItemProofId(hydrated || {});

        return {
            prepared: {
                item: hydrated,
                title,
                zelfProof,
                ...(versionHint != null && String(versionHint).trim() ? { v: String(versionHint) } : {}),
                ...(id ? { id } : {}),
            },
        };
    }

    private async _credentialFromRecord(record: any, entry: PreparedExportItem, clientPrivateKey: string): Promise<ExportableCredential> {
        const encryptedMessage = record?.pgp?.encryptedMessage;
        if (!encryptedMessage) throw new Error("missing_encrypted_message");

        const decryptedData: any = JSON.parse(await this._vaultService.decryptWithPrivateKey(encryptedMessage, clientPrivateKey));
        const publicData = record?.publicData || entry.item?.publicData || {};

        return {
            title: publicData.title || decryptedData.title || entry.title,
            website: decryptedData.website || publicData.website || "",
            username: decryptedData.username || publicData.username || "",
            password: decryptedData.password || "",
            notes: decryptedData.notes || publicData.notes || "",
            folder: decryptedData.folder || publicData.folder || "",
            alias: decryptedData.alias || publicData.alias || "",
        };
    }

    /**
     * Older path, kept for servers without POST /zelf-keys/retrieve/passwords: one /retrieve request
     * per password with the same capture.
     */
    async decryptBatch(
        rawItems: any[],
        faceBase64: string,
        masterPassword?: string,
        onProgress?: (progress: DecryptBatchProgress) => void
    ): Promise<{ succeeded: ExportableCredential[]; failed: { item: any; error: string }[] }> {
        const succeeded: ExportableCredential[] = [];
        const failed: { item: any; error: string }[] = [];
        const total = rawItems.length;

        for (let i = 0; i < total; i++) {
            const raw = rawItems[i];
            let item = raw.raw || raw;
            const title =
                item.publicData?.title ||
                item.publicData?.website ||
                item.website ||
                item.title ||
                `Password #${i + 1}`;

            if (onProgress) {
                onProgress({ current: i + 1, total, title });
            }

            let zelfProof = item.zelfProof || item.publicData?.zelfProof;
            if (!zelfProof?.trim()) {
                try {
                    item = await this._zelfKeysProofService.ensureProof(item, { keysCategory: "passwords" });
                    zelfProof = item.zelfProof || item.publicData?.zelfProof;
                } catch (hydrateError) {
                    console.warn(`Failed to hydrate proof for ${title}:`, hydrateError);
                    failed.push({ item, error: "proof_load_failed" });
                    continue;
                }
            }

            if (!zelfProof?.trim()) {
                failed.push({ item, error: "proof_load_failed" });
                continue;
            }

            try {
                const { publicKey: clientPublicKey, privateKey: clientPrivateKey } =
                    await this._vaultService.generateEphemeralKeyPair();

                const versionHint = item.publicData?.v || item.v;
                const payload = {
                    zelfProof,
                    faceBase64,
                    type: "password",
                    clientPublicKey,
                    password: masterPassword || undefined,
                    ...(versionHint != null && String(versionHint).trim() ? { v: String(versionHint) } : {}),
                };

                const response = await this._zelfKeysService.retrieve(payload);
                const encryptedMessage = response?.data?.pgp?.encryptedMessage;
                const publicData = response?.data?.publicData || item.publicData || {};

                let decryptedData: any = response?.data?.metadata || {};
                if (encryptedMessage) {
                    const jsonData = await this._vaultService.decryptWithPrivateKey(
                        encryptedMessage,
                        clientPrivateKey
                    );
                    decryptedData = JSON.parse(jsonData);
                }

                succeeded.push({
                    title: publicData.title || decryptedData.title || title,
                    website: decryptedData.website || publicData.website || "",
                    username: decryptedData.username || publicData.username || "",
                    password: decryptedData.password || "",
                    notes: decryptedData.notes || publicData.notes || "",
                    folder: decryptedData.folder || publicData.folder || "",
                    alias: decryptedData.alias || publicData.alias || "",
                });
            } catch (err: any) {
                console.warn(`Failed to decrypt item ${title}:`, err);
                failed.push({
                    item,
                    error: err?.message || err?.error?.message || "Decryption failed",
                });
            }
        }

        return { succeeded, failed };
    }
}
