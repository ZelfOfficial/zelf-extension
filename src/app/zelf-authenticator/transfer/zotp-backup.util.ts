import { normalizeZotpSecret, parseTwoFasServices, ZotpImportParsed } from "./zotp-import-parser.util";

/**
 * 2FA backup in the 2FAS format (schema v4), the same file iOS and Android write (#190): it opens
 * in Zelf or in 2FAS.
 *
 * With a password, `services` is empty and the list goes in `servicesEncrypted` =
 * base64(ciphertext ‖ 16-byte GCM tag) + ":" + base64(salt) + ":" + base64(iv). Key:
 * PBKDF2-HMAC-SHA256(UTF-8 password, 256-byte salt, 10000 rounds, 32 bytes); AES-256-GCM, no AAD.
 * `reference` is the 2FAS constant encrypted with the same key and salt and another iv: 2FAS uses
 * it to check the password. WebCrypto appends the tag to the ciphertext, the same layout.
 */

export interface ZotpBackupToken {
    issuer: string;
    account: string;
    secret: string;
}

export type ZotpBackupPasswordProblem = "too-short" | "mismatch";

export class ZotpBackupError extends Error {
    constructor(readonly reason: "wrong-password" | "malformed") {
        super(reason);
    }
}

export const ZOTP_BACKUP_SCHEMA_VERSION = 4;
export const ZOTP_BACKUP_APP_ORIGIN = "zelf";
export const ZOTP_BACKUP_MIME_TYPE = "application/json";
export const ZOTP_BACKUP_MIN_PASSWORD_LENGTH = 8;

const PBKDF2_ITERATIONS = 10_000;
const SALT_BYTES = 256;
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

/** What 2FAS encrypts in `reference` to check the password. */
export const ZOTP_BACKUP_REFERENCE =
    "tRViSsLKzd86Hprh4ceC2OP7xazn4rrt4xhfEUbOjxLX8Rc3mkISXE0lWbmnWfggogbBJhtYgpK6fMl1D6mtsy92R3HkdGfwuXbzLebqVFJsR7IZ2w58t938iymwG4824igYy1wi6n2WDpO1Q1P69zwJGs2F5a1qP4MyIiDSD7NCV2OvidXQCBnDlGfmz0f1BQySRkkt4ryiJeCjD2o4QsveJ9uDBUn8ELyOrESv5R5DMDkD4iAF8TXU7KyoJujd";

/** "zelf-2fa-backup-20261210.2fas" (local date). */
export function zotpBackupFileName(date: Date = new Date()): string {
    const pad = (value: number) => String(value).padStart(2, "0");

    return `zelf-2fa-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}.2fas`;
}

/** null when the password works: at least 8 characters (code points) and both fields equal. */
export function zotpBackupPasswordProblem(password: string, confirmation: string): ZotpBackupPasswordProblem | null {
    if (Array.from(password).length < ZOTP_BACKUP_MIN_PASSWORD_LENGTH) return "too-short";
    if (password !== confirmation) return "mismatch";

    return null;
}

/** The 2FAS `services` list in the order of `tokens`. 2FA stores only TOTP, SHA1, 6 digits, 30 s. */
export function zotpBackupServices(tokens: ZotpBackupToken[], updatedAt: number): object[] {
    return tokens.map((token, index) => {
        const issuer = token.issuer.trim();
        const account = token.account.trim();

        return {
            name: issuer || account,
            secret: normalizeZotpSecret(token.secret) ?? token.secret.trim().toUpperCase(),
            updatedAt,
            otp: {
                label: issuer ? `${issuer}:${account}` : account,
                account,
                issuer,
                digits: 6,
                period: 30,
                algorithm: "SHA1",
                tokenType: "TOTP",
                source: "Manual",
            },
            order: { position: index },
        };
    });
}

function toBase64(bytes: Uint8Array): string {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
    const binary = atob(value.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
    const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);

    return crypto.subtle.deriveKey(
        { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
        material,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
    );
}

async function seal(key: CryptoKey, salt: Uint8Array, plaintext: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext)));

    return `${toBase64(sealed)}:${toBase64(salt)}:${toBase64(iv)}`;
}

/** The whole file. With `password`, the list is encrypted in `servicesEncrypted` and `services` is empty. */
export async function buildZotpBackup(
    tokens: ZotpBackupToken[],
    options: { updatedAt: number; appVersionCode: number; appVersionName: string; password?: string | null }
): Promise<string> {
    const services = zotpBackupServices(tokens, options.updatedAt);
    let encrypted: { servicesEncrypted: string; reference: string } | null = null;

    if (options.password) {
        const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
        const key = await deriveKey(options.password, salt);

        encrypted = {
            servicesEncrypted: await seal(key, salt, JSON.stringify(services)),
            reference: await seal(key, salt, ZOTP_BACKUP_REFERENCE),
        };
    }

    return JSON.stringify({
        services: encrypted ? [] : services,
        ...(encrypted ?? {}),
        groups: [],
        updatedAt: options.updatedAt,
        schemaVersion: ZOTP_BACKUP_SCHEMA_VERSION,
        appVersionCode: options.appVersionCode,
        appVersionName: options.appVersionName,
        appOrigin: ZOTP_BACKUP_APP_ORIGIN,
    });
}

/** The services JSON inside `servicesEncrypted`. Throws ZotpBackupError. */
export async function decryptZotpBackupServices(servicesEncrypted: string, password: string): Promise<string> {
    const parts = servicesEncrypted.trim().split(":");

    if (parts.length !== 3) throw new ZotpBackupError("malformed");

    let sealed: Uint8Array;
    let salt: Uint8Array;
    let iv: Uint8Array;

    try {
        [sealed, salt, iv] = parts.map(fromBase64);
    } catch {
        throw new ZotpBackupError("malformed");
    }

    if (!salt.length || !iv.length || sealed.length < GCM_TAG_BYTES) throw new ZotpBackupError("malformed");
    if (!password) throw new ZotpBackupError("wrong-password");

    try {
        const key = await deriveKey(password, salt);
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, sealed);

        return new TextDecoder().decode(plain);
    } catch {
        // WebCrypto reports a bad GCM tag as a generic OperationError.
        throw new ZotpBackupError("wrong-password");
    }
}

/** Opens a password-protected 2FAS/Zelf backup. "unrecognized" if the inside is not a services list. */
export async function unlockZotpBackup(
    servicesEncrypted: string,
    password: string
): Promise<{ kind: "unlocked"; parsed: ZotpImportParsed } | { kind: "wrong-password" } | { kind: "unrecognized" }> {
    let plaintext: string;

    try {
        plaintext = await decryptZotpBackupServices(servicesEncrypted, password);
    } catch (error) {
        return (error as ZotpBackupError)?.reason === "wrong-password" ? { kind: "wrong-password" } : { kind: "unrecognized" };
    }

    try {
        const services = JSON.parse(plaintext);
        return Array.isArray(services) ? { kind: "unlocked", parsed: parseTwoFasServices(services) } : { kind: "unrecognized" };
    } catch {
        return { kind: "unrecognized" };
    }
}
