/**
 * "Importar tokens" (#190): reads 2FA exports from other apps, ported from Android's
 * ZotpImportParser / OtpAuthUriParser. The format is recognized by its structure, not by the app
 * the user picked; the picked app only breaks the tie for an array that could be Raivo or andOTP.
 * Pure functions: no Angular, no secrets in logs.
 */

export type ZotpImportSourceId = "google" | "aegis" | "raivo" | "lastpass" | "stratum" | "andotp" | "twofas";

export interface ZotpImportSource {
    id: ZotpImportSourceId;
    /** App name, never translated: "Importar desde <appName>". */
    appName: string;
    /** Row label in the app list. */
    listName: string;
}

/** Same order as the Android list. */
export const ZOTP_IMPORT_SOURCES: readonly ZotpImportSource[] = [
    { id: "google", appName: "Google Authenticator", listName: "Google Authenticator" },
    { id: "aegis", appName: "Aegis", listName: "Aegis" },
    { id: "raivo", appName: "Raivo OTP", listName: "Raivo OTP" },
    { id: "lastpass", appName: "LastPass Authenticator", listName: "LastPass Authenticator" },
    { id: "stratum", appName: "Stratum", listName: "Stratum (Authenticator Pro)" },
    { id: "andotp", appName: "andOTP", listName: "andOTP" },
    { id: "twofas", appName: "2FAS", listName: "2FAS" },
];

export const ZOTP_TYPE_TOTP = "totp";
export const ZOTP_TYPE_HOTP = "hotp";
export const ZOTP_DEFAULT_ALGORITHM = "SHA1";
export const ZOTP_DEFAULT_DIGITS = 6;
export const ZOTP_DEFAULT_PERIOD = 30;
export const ZOTP_UNKNOWN_ISSUER = "Unknown";

/** Largest export file read, as on Android. */
export const ZOTP_IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;

export interface ZotpImportAccount {
    name: string;
    issuer: string;
    /** Base32, upper case, no spaces or padding. */
    secret: string;
    algorithm: string;
    digits: number;
    period: number;
    type: string;
}

export type ZotpImportParse =
    | { kind: "parsed"; source: ZotpImportSourceId; accounts: ZotpImportAccount[]; invalid: number }
    | { kind: "password-required"; servicesEncrypted: string }
    | { kind: "aegis-encrypted" }
    | { kind: "unrecognized" };

export type ZotpImportParsed = Extract<ZotpImportParse, { kind: "parsed" }>;

/** One Google Authenticator export QR: its accounts and its place in a multi-QR export. */
export interface ZotpMigrationBatch {
    accounts: ZotpImportAccount[];
    batchSize: number;
    batchIndex: number;
}

const BASE32_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_REGEX = /^[A-Z2-7]+$/;
const OTPAUTH_PREFIX = "otpauth://";
const MIGRATION_PREFIX = "otpauth-migration://";

/** 2FA stores only TOTP, SHA1, 6 digits and 30 s, like Android; the rest is "unsupported". */
export function isSupportedByZelfAuth(account: ZotpImportAccount): boolean {
    return (
        account.type === ZOTP_TYPE_TOTP &&
        account.algorithm === ZOTP_DEFAULT_ALGORITHM &&
        account.digits === ZOTP_DEFAULT_DIGITS &&
        account.period === ZOTP_DEFAULT_PERIOD
    );
}

/** Base32 in upper case without spaces, dashes or padding; null if it is not Base32. */
export function normalizeZotpSecret(raw: string | null | undefined): string | null {
    const cleaned = String(raw ?? "")
        .trim()
        .replace(/[ -]/g, "")
        .replace(/=+$/, "")
        .toUpperCase();

    return cleaned && BASE32_REGEX.test(cleaned) ? cleaned : null;
}

function normalizeAlgorithm(value: string | null | undefined): string {
    const normalized = String(value ?? "")
        .trim()
        .toUpperCase()
        .replace(/[- ]/g, "");

    return normalized || ZOTP_DEFAULT_ALGORITHM;
}

/** Without an account name the entry is saved with its issuer (or "Unknown"), as on Android. */
function withNameFallback(account: ZotpImportAccount): ZotpImportAccount {
    return account.name.trim() ? account : { ...account, name: account.issuer.trim() || ZOTP_UNKNOWN_ISSUER };
}

function percentDecode(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

/** `otpauth://totp|hotp/Issuer:account?secret=…`. null for other types or a missing/bad secret. */
export function parseZotpOtpAuthUri(uri: string): ZotpImportAccount | null {
    const trimmed = uri.trim();

    if (!trimmed.toLowerCase().startsWith(OTPAUTH_PREFIX)) return null;

    const rest = trimmed.substring(OTPAUTH_PREFIX.length);
    const slash = rest.indexOf("/");

    if (slash <= 0) return null;

    const type = rest.substring(0, slash).toLowerCase();

    if (type !== ZOTP_TYPE_TOTP && type !== ZOTP_TYPE_HOTP) return null;

    const afterType = rest.substring(slash + 1).split("#")[0];
    const queryAt = afterType.indexOf("?");
    const rawLabel = queryAt >= 0 ? afterType.substring(0, queryAt) : afterType;
    const params = new Map<string, string>();

    if (queryAt >= 0) {
        for (const pair of afterType.substring(queryAt + 1).split("&")) {
            if (!pair) continue;
            const eq = pair.indexOf("=");
            const key = percentDecode(eq >= 0 ? pair.substring(0, eq) : pair).toLowerCase();
            if (!params.has(key)) params.set(key, percentDecode(eq >= 0 ? pair.substring(eq + 1) : ""));
        }
    }

    const secret = normalizeZotpSecret(params.get("secret"));

    if (!secret) return null;

    // Split on the literal colon first so an encoded colon inside a part stays put.
    const rawColon = rawLabel.indexOf(":");
    let labelIssuer: string;
    let labelAccount: string;

    if (rawColon >= 0) {
        labelIssuer = percentDecode(rawLabel.substring(0, rawColon)).trim();
        labelAccount = percentDecode(rawLabel.substring(rawColon + 1)).trim();
    } else {
        const label = percentDecode(rawLabel);
        const colon = label.indexOf(":");
        labelIssuer = colon >= 0 ? label.substring(0, colon).trim() : "";
        labelAccount = (colon >= 0 ? label.substring(colon + 1) : label).trim();
    }

    const issuer = params.get("issuer")?.trim() || labelIssuer;
    const digits = Number.parseInt(params.get("digits")?.trim() || "", 10);
    const period = Number.parseInt(params.get("period")?.trim() || "", 10);

    return {
        name: labelAccount || issuer,
        issuer,
        secret,
        algorithm: normalizeAlgorithm(params.get("algorithm")),
        digits: Number.isFinite(digits) ? digits : ZOTP_DEFAULT_DIGITS,
        period: Number.isFinite(period) && period > 0 ? period : ZOTP_DEFAULT_PERIOD,
        type,
    };
}

// ---- Google Authenticator export QR (otpauth-migration, protobuf) ----

function decodeBase64Tolerant(value: string): Uint8Array | null {
    const standard = value.trim().replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    const padded = standard + "=".repeat((4 - (standard.length % 4)) % 4);

    try {
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
    } catch {
        return null;
    }
}

class ProtoReader {
    private _offset = 0;

    constructor(private readonly _bytes: Uint8Array) {}

    get done(): boolean {
        return this._offset >= this._bytes.length;
    }

    /** Unsigned varint as a JS number (safe for the enums and sizes read here). */
    varint(): number {
        let result = 0;
        let multiplier = 1;

        for (let i = 0; i < 10; i++) {
            if (this._offset >= this._bytes.length) throw new Error("truncated varint");
            const byte = this._bytes[this._offset++];
            result += (byte & 0x7f) * multiplier;
            if ((byte & 0x80) === 0) return result;
            multiplier *= 128;
        }

        throw new Error("varint too long");
    }

    bytes(): Uint8Array {
        const length = this.varint();
        const end = this._offset + length;
        if (end > this._bytes.length) throw new Error("truncated field");
        const slice = this._bytes.subarray(this._offset, end);
        this._offset = end;
        return slice;
    }

    skip(wireType: number): void {
        if (wireType === 0) this.varint();
        else if (wireType === 1) this._advance(8);
        else if (wireType === 2) this.bytes();
        else if (wireType === 5) this._advance(4);
        else throw new Error(`unsupported wire type ${wireType}`);
    }

    private _advance(count: number): void {
        if (this._offset + count > this._bytes.length) throw new Error("truncated field");
        this._offset += count;
    }
}

function bytesToBase32(bytes: Uint8Array): string {
    let result = "";
    let bits = 0;
    let value = 0;

    for (const byte of bytes) {
        value = ((value << 8) | byte) & 0xffff;
        bits += 8;
        while (bits >= 5) {
            result += BASE32_CHARS[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }

    if (bits > 0) result += BASE32_CHARS[(value << (5 - bits)) & 31];

    return result;
}

const utf8 = new TextDecoder();

function decodeOtpParameters(bytes: Uint8Array): ZotpImportAccount | null {
    const reader = new ProtoReader(bytes);
    let secret = "";
    let name = "";
    let issuer = "";
    let algorithm = ZOTP_DEFAULT_ALGORITHM;
    let digits = ZOTP_DEFAULT_DIGITS;
    let type = ZOTP_TYPE_TOTP;

    while (!reader.done) {
        const tag = reader.varint();
        const field = Math.floor(tag / 8);
        const wireType = tag & 7;

        if (field === 1 && wireType === 2) secret = bytesToBase32(reader.bytes());
        else if (field === 2 && wireType === 2) name = utf8.decode(reader.bytes());
        else if (field === 3 && wireType === 2) issuer = utf8.decode(reader.bytes());
        else if (field === 4 && wireType === 0) {
            const value = reader.varint();
            algorithm = value === 2 ? "SHA256" : value === 3 ? "SHA512" : value === 4 ? "MD5" : ZOTP_DEFAULT_ALGORITHM;
        } else if (field === 5 && wireType === 0) {
            digits = reader.varint() === 2 ? 8 : ZOTP_DEFAULT_DIGITS;
        } else if (field === 6 && wireType === 0) {
            type = reader.varint() === 1 ? ZOTP_TYPE_HOTP : ZOTP_TYPE_TOTP;
        } else reader.skip(wireType);
    }

    if (!secret) return null;

    // Google Authenticator keeps the full label ("Issuer:account") as the name.
    issuer = issuer.trim();
    let account = name.trim();

    if (issuer && account.startsWith(`${issuer}:`)) {
        account = account.substring(issuer.length + 1).trim();
    } else if (!issuer && account.includes(":")) {
        issuer = account.substring(0, account.indexOf(":")).trim();
        account = account.substring(account.indexOf(":") + 1).trim();
    }

    return withNameFallback({
        name: account,
        issuer,
        secret,
        algorithm,
        digits,
        period: ZOTP_DEFAULT_PERIOD,
        type,
    });
}

/** `otpauth-migration://offline?data=<base64>`. null if it is not a readable export QR with accounts. */
export function parseZotpMigrationUri(uri: string): ZotpMigrationBatch | null {
    const trimmed = uri.trim();

    if (!trimmed.toLowerCase().startsWith(MIGRATION_PREFIX)) return null;

    const query = trimmed.includes("?") ? trimmed.substring(trimmed.indexOf("?") + 1) : "";
    // Base64 can contain "+": never turn it into a space.
    const rawData = query
        .split("&")
        .find((pair) => pair.split("=")[0].toLowerCase() === "data")
        ?.replace(/^[^=]*=/, "");

    if (!rawData) return null;

    const bytes = decodeBase64Tolerant(percentDecode(rawData));

    if (!bytes) return null;

    try {
        const reader = new ProtoReader(bytes);
        const accounts: ZotpImportAccount[] = [];
        let batchSize = 1;
        let batchIndex = 0;

        while (!reader.done) {
            const tag = reader.varint();
            const field = Math.floor(tag / 8);
            const wireType = tag & 7;

            if (field === 1 && wireType === 2) {
                const account = decodeOtpParameters(reader.bytes());
                if (account) accounts.push(account);
            } else if (field === 3 && wireType === 0) batchSize = reader.varint();
            else if (field === 4 && wireType === 0) batchIndex = reader.varint();
            else reader.skip(wireType);
        }

        return accounts.length ? { accounts, batchSize: Math.max(1, batchSize), batchIndex } : null;
    } catch {
        return null;
    }
}

// ---- export files ----

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Text of a primitive; "" if missing, null or not a primitive. */
function text(value: unknown): string {
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return "";
}

/** Integer even when written as text ("6" in Raivo); undefined if missing or not an integer. */
function int(value: unknown): number | undefined {
    const raw = text(value).trim();
    if (!/^[+-]?\d+$/.test(raw)) return undefined;
    return Number.parseInt(raw, 10);
}

class EntryReader {
    private readonly _accounts: ZotpImportAccount[] = [];
    private _invalid = 0;

    invalid(): void {
        this._invalid++;
    }

    add(entry: { secret: string; issuer: string; account: string; algorithm: string; digits?: number; period?: number; type: string }): void {
        const secret = normalizeZotpSecret(entry.secret);

        if (!secret) {
            this._invalid++;
            return;
        }

        this._accounts.push(
            withNameFallback({
                name: entry.account.trim(),
                issuer: entry.issuer.trim(),
                secret,
                algorithm: normalizeAlgorithm(entry.algorithm),
                digits: entry.digits ?? ZOTP_DEFAULT_DIGITS,
                period: entry.period && entry.period > 0 ? entry.period : ZOTP_DEFAULT_PERIOD,
                type: entry.type.trim().toLowerCase() || ZOTP_TYPE_TOTP,
            })
        );
    }

    result(source: ZotpImportSourceId): ZotpImportParsed {
        return { kind: "parsed", source, accounts: [...this._accounts], invalid: this._invalid };
    }
}

/** 2FAS schema v4 and Zelf backups: `services[]` with `{name, secret, otp: {account, issuer, …}}`. */
export function parseTwoFasServices(services: unknown[]): ZotpImportParsed {
    const reader = new EntryReader();

    for (const element of services) {
        if (!isObject(element)) {
            reader.invalid();
            continue;
        }

        const otp = isObject(element["otp"]) ? element["otp"] : undefined;
        const name = text(element["name"]).trim();
        const label = text(otp?.["label"]);
        const labelAccount = label.includes(":") ? label.substring(label.indexOf(":") + 1) : label;

        reader.add({
            secret: text(element["secret"]),
            issuer: text(otp?.["issuer"]).trim() || name,
            account: text(otp?.["account"]).trim() || labelAccount.trim(),
            algorithm: text(otp?.["algorithm"]),
            digits: int(otp?.["digits"]),
            period: int(otp?.["period"]),
            type: text(otp?.["tokenType"]),
        });
    }

    return reader.result("twofas");
}

function parseAegis(root: JsonObject): ZotpImportParse {
    const db = root["db"];
    const header = isObject(root["header"]) ? root["header"] : undefined;
    const slots = header?.["slots"];

    if (typeof db === "string" || typeof db === "number") return { kind: "aegis-encrypted" };
    if (Array.isArray(slots) && slots.length > 0) return { kind: "aegis-encrypted" };

    const entries = isObject(db) && Array.isArray(db["entries"]) ? (db["entries"] as unknown[]) : null;

    if (!entries) return { kind: "unrecognized" };

    const reader = new EntryReader();

    for (const element of entries) {
        if (!isObject(element)) {
            reader.invalid();
            continue;
        }

        const info = isObject(element["info"]) ? element["info"] : undefined;

        reader.add({
            secret: text(info?.["secret"]),
            issuer: text(element["issuer"]),
            account: text(element["name"]),
            algorithm: text(info?.["algo"]),
            digits: int(info?.["digits"]),
            period: int(info?.["period"]),
            type: text(element["type"]),
        });
    }

    return reader.result("aegis");
}

function parseLastPass(accounts: unknown[]): ZotpImportParsed {
    const reader = new EntryReader();

    for (const element of accounts) {
        if (!isObject(element)) {
            reader.invalid();
            continue;
        }

        reader.add({
            secret: text(element["secret"]),
            issuer: text(element["issuerName"]) || text(element["originalIssuerName"]),
            account: text(element["userName"]) || text(element["originalUserName"]),
            algorithm: text(element["algorithm"]),
            digits: int(element["digits"]),
            period: int(element["timeStep"]),
            type: ZOTP_TYPE_TOTP,
        });
    }

    return reader.result("lastpass");
}

function parseRaivo(root: unknown[]): ZotpImportParsed {
    const reader = new EntryReader();

    for (const element of root) {
        if (!isObject(element)) {
            reader.invalid();
            continue;
        }

        reader.add({
            secret: text(element["secret"]),
            issuer: text(element["issuer"]),
            account: text(element["account"]),
            algorithm: text(element["algorithm"]),
            digits: int(element["digits"]),
            period: int(element["timer"]),
            type: text(element["kind"]),
        });
    }

    return reader.result("raivo");
}

function parseAndOtp(root: unknown[]): ZotpImportParsed {
    const reader = new EntryReader();

    for (const element of root) {
        if (!isObject(element)) {
            reader.invalid();
            continue;
        }

        let issuer = text(element["issuer"]).trim();
        let account = text(element["label"]).trim();

        if (!issuer && account.includes(":")) {
            issuer = account.substring(0, account.indexOf(":")).trim();
            account = account.substring(account.indexOf(":") + 1).trim();
        } else if (issuer && account.startsWith(`${issuer}:`)) {
            account = account.substring(issuer.length + 1).trim();
        }

        reader.add({
            secret: text(element["secret"]),
            issuer,
            account,
            algorithm: text(element["algorithm"]),
            digits: int(element["digits"]),
            period: int(element["period"]),
            type: text(element["type"]),
        });
    }

    return reader.result("andotp");
}

function parseArray(root: unknown[], chosen: ZotpImportSourceId): ZotpImportParse {
    const objects = root.filter(isObject);

    // The services array of a 2FAS backup (what a password-protected backup decrypts to).
    if (objects.length > 0 && objects.every((item) => isObject(item["otp"]))) return parseTwoFasServices(root);

    const raivo = objects.filter((item) => "kind" in item || "timer" in item).length;
    const andOtp = objects.filter((item) => "label" in item || "type" in item || "thumbnail" in item).length;
    let source: ZotpImportSourceId;

    if (raivo === 0 && andOtp === 0) {
        if (root.length === 0 && (chosen === "raivo" || chosen === "andotp")) source = chosen;
        else return { kind: "unrecognized" };
    } else if (raivo > andOtp) source = "raivo";
    else if (andOtp > raivo) source = "andotp";
    else source = chosen === "raivo" ? "raivo" : "andotp";

    return source === "raivo" ? parseRaivo(root) : parseAndOtp(root);
}

function parseObject(root: JsonObject): ZotpImportParse {
    const encrypted = text(root["servicesEncrypted"]).trim();

    if (encrypted) return { kind: "password-required", servicesEncrypted: encrypted };
    if (Array.isArray(root["services"])) return parseTwoFasServices(root["services"] as unknown[]);
    if ("db" in root) return parseAegis(root);
    if (Array.isArray(root["accounts"])) return parseLastPass(root["accounts"] as unknown[]);

    return { kind: "unrecognized" };
}

/** One `otpauth://` URI per line (Stratum "URI list"); null if no line is a URI. */
function parseUriList(content: string): ZotpImportParsed | null {
    const lines = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

    if (!lines.some((line) => line.toLowerCase().startsWith(OTPAUTH_PREFIX))) return null;

    const accounts: ZotpImportAccount[] = [];
    let invalid = 0;

    for (const line of lines) {
        const account = line.toLowerCase().startsWith(OTPAUTH_PREFIX) ? parseZotpOtpAuthUri(line) : null;
        if (account) accounts.push(withNameFallback(account));
        else invalid++;
    }

    return { kind: "parsed", source: "stratum", accounts, invalid };
}

/** Reads an export file already decoded as text (UTF-8, with or without BOM). */
export function parseZotpImportFile(content: string, chosen: ZotpImportSourceId): ZotpImportParse {
    const clean = content.replace(/^﻿/, "").trim();

    if (!clean) return { kind: "unrecognized" };

    let root: unknown;

    try {
        root = JSON.parse(clean);
    } catch {
        return parseUriList(clean) ?? { kind: "unrecognized" };
    }

    if (Array.isArray(root)) return parseArray(root, chosen);
    if (isObject(root)) return parseObject(root);

    return { kind: "unrecognized" };
}
