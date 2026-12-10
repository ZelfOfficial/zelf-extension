import {
    buildZotpBackup,
    decryptZotpBackupServices,
    unlockZotpBackup,
    zotpBackupFileName,
    zotpBackupPasswordProblem,
    ZOTP_BACKUP_REFERENCE,
} from "./zotp-backup.util";
import { isSupportedByZelfAuth, parseZotpImportFile, parseZotpMigrationUri, parseZotpOtpAuthUri } from "./zotp-import-parser.util";
import { reviewZotpImport, zotpExistingTokens, zotpImportNoneSupported } from "./zotp-import-review.util";

/** RFC 4648 / RFC 6238 example secrets. Not user credentials. */
const SECRET_A = "JBSWY3DPEHPK3PXP";
const SECRET_B = "GEZDGNBVGY3TQOJQ";

// ---- minimal protobuf writer for Google Authenticator export payloads ----
function varint(value: number): number[] {
    const out: number[] = [];
    while (value > 0x7f) {
        out.push((value & 0x7f) | 0x80);
        value = Math.floor(value / 128);
    }
    out.push(value);
    return out;
}
const lengthField = (field: number, bytes: number[]) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes];
const intField = (field: number, value: number) => [...varint(field * 8), ...varint(value)];
const utf8Bytes = (value: string) => Array.from(new TextEncoder().encode(value));

function base32Bytes(secret: string): number[] {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const out: number[] = [];
    let bits = 0;
    let value = 0;
    for (const char of secret) {
        value = (value << 5) | alphabet.indexOf(char);
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 0xff);
            bits -= 8;
        }
    }
    return out;
}

function otpParameters(p: { secret: string; name: string; issuer?: string; algorithm?: number; digits?: number; type?: number }): number[] {
    return [
        ...lengthField(1, base32Bytes(p.secret)),
        ...lengthField(2, utf8Bytes(p.name)),
        ...(p.issuer ? lengthField(3, utf8Bytes(p.issuer)) : []),
        ...intField(4, p.algorithm ?? 1),
        ...intField(5, p.digits ?? 1),
        ...intField(6, p.type ?? 2),
    ];
}

function migrationUri(params: number[][], batch = { size: 1, index: 0 }): string {
    const payload = [...params.flatMap((p) => lengthField(1, p)), ...intField(2, 1), ...intField(3, batch.size), ...intField(4, batch.index), ...intField(5, 7)];
    const base64 = btoa(String.fromCharCode(...payload));
    return `otpauth-migration://offline?data=${encodeURIComponent(base64)}`;
}

describe("2FA import parsers (#190)", () => {
    it("reads every account of a Google Authenticator export QR, with its batch position", () => {
        const uri = migrationUri(
            [
                otpParameters({ secret: SECRET_A, name: "GitHub:qa@zelf.world", issuer: "GitHub" }),
                otpParameters({ secret: SECRET_B, name: "Vercel:qa@zelf.world" }),
                otpParameters({ secret: SECRET_A, name: "hotp", issuer: "Bank", type: 1 }),
            ],
            { size: 3, index: 1 }
        );

        const batch = parseZotpMigrationUri(uri)!;

        expect(batch.batchSize).toBe(3);
        expect(batch.batchIndex).toBe(1);
        expect(batch.accounts.map((a) => [a.issuer, a.name, a.secret])).toEqual([
            ["GitHub", "qa@zelf.world", SECRET_A],
            ["Vercel", "qa@zelf.world", SECRET_B],
            ["Bank", "hotp", SECRET_A],
        ]);
        expect(batch.accounts.map(isSupportedByZelfAuth)).toEqual([true, true, false]);
        expect(parseZotpMigrationUri("otpauth-migration://offline?data=%%%")).toBeNull();
        expect(parseZotpMigrationUri(`otpauth://totp/x?secret=${SECRET_A}`)).toBeNull();
    });

    it("reads otpauth URIs, splitting the label and keeping non-default settings", () => {
        expect(parseZotpOtpAuthUri(`otpauth://totp/ACME%20Co:john@example.com?secret=${SECRET_A}&issuer=ACME%20Co`)).toEqual(
            jasmine.objectContaining({ issuer: "ACME Co", name: "john@example.com", secret: SECRET_A, algorithm: "SHA1", digits: 6, period: 30, type: "totp" })
        );
        expect(parseZotpOtpAuthUri(`otpauth://totp/x?secret=${SECRET_A.toLowerCase()}&digits=8&algorithm=sha256`)).toEqual(
            jasmine.objectContaining({ digits: 8, algorithm: "SHA256", secret: SECRET_A })
        );
        expect(parseZotpOtpAuthUri("otpauth://steam/x?secret=ABC")).toBeNull();
        expect(parseZotpOtpAuthUri("otpauth://totp/x?secret=not*base32")).toBeNull();
    });

    it("recognizes each app's export by its structure", () => {
        const twofas = parseZotpImportFile(
            JSON.stringify({ services: [{ name: "GitHub", secret: SECRET_A, otp: { account: "qa", issuer: "GitHub", digits: 6, period: 30, algorithm: "SHA1", tokenType: "TOTP" } }] }),
            "google"
        );
        const aegis = parseZotpImportFile(
            JSON.stringify({ header: { slots: null }, db: { entries: [{ type: "totp", name: "qa", issuer: "Aegis", info: { secret: SECRET_A, algo: "SHA1", digits: 6, period: 30 } }] } }),
            "aegis"
        );
        const lastpass = parseZotpImportFile(
            JSON.stringify({ accounts: [{ issuerName: "LP", userName: "qa", secret: SECRET_A, algorithm: "SHA1", digits: 6, timeStep: 30 }] }),
            "lastpass"
        );
        const raivo = parseZotpImportFile(JSON.stringify([{ issuer: "Raivo", account: "qa", secret: SECRET_A, algorithm: "SHA1", digits: "6", timer: "30", kind: "TOTP" }]), "andotp");
        const andotp = parseZotpImportFile(JSON.stringify([{ secret: SECRET_A, issuer: "", label: "Andotp:qa", digits: 6, type: "TOTP", algorithm: "SHA1", period: 30 }]), "raivo");
        const stratum = parseZotpImportFile(`otpauth://totp/Stratum:qa?secret=${SECRET_A}\n\nnot a uri\n`, "stratum");

        for (const [result, source, issuer] of [
            [twofas, "twofas", "GitHub"],
            [aegis, "aegis", "Aegis"],
            [lastpass, "lastpass", "LP"],
            [raivo, "raivo", "Raivo"],
            [andotp, "andotp", "Andotp"],
            [stratum, "stratum", "Stratum"],
        ] as const) {
            expect(result.kind).withContext(source).toBe("parsed");
            if (result.kind !== "parsed") continue;
            expect(result.source).toBe(source);
            expect(result.accounts[0]).toEqual(jasmine.objectContaining({ issuer, name: "qa", secret: SECRET_A }));
        }

        expect(stratum.kind === "parsed" && stratum.invalid).toBe(1);
        expect(parseZotpImportFile(JSON.stringify({ db: "c2VjcmV0" }), "aegis").kind).toBe("aegis-encrypted");
        expect(parseZotpImportFile(JSON.stringify({ servicesEncrypted: "a:b:c", services: [] }), "twofas").kind).toBe("password-required");
        expect(parseZotpImportFile("﻿{}", "twofas").kind).toBe("unrecognized");
        expect(parseZotpImportFile("binary garbage", "andotp").kind).toBe("unrecognized");
    });
});

describe("2FA import review (#190)", () => {
    it("imports only new supported accounts and counts the rest", async () => {
        const parsed = parseZotpImportFile(
            [
                `otpauth://totp/GitHub:qa?secret=${SECRET_A}`,
                `otpauth://totp/GitHub:again?secret=${SECRET_A}`,
                `otpauth://totp/Vercel:QA?secret=${SECRET_B}`,
                `otpauth://totp/Bank:qa?secret=${SECRET_B}&digits=8`,
                `otpauth://totp/Notion:qa?secret=MFRGGZDFMZTWQ2LK`,
            ].join("\n"),
            "stratum"
        );

        if (parsed.kind !== "parsed") fail("not parsed");
        const existing = await zotpExistingTokens([{ issuer: "vercel", account: "qa" }, { issuer: "Other", account: "x", secret: "MFRGGZDFMZTWQ2LK" }]);
        const review = await reviewZotpImport(parsed as any, existing);

        expect(review.toImport.map((a) => a.issuer)).toEqual(["GitHub"]);
        expect(review.repeatedInFile).toBe(1);
        expect(review.alreadyInZelf).toBe(2);
        expect(review.unsupported).toBe(1);
        expect(zotpImportNoneSupported(review)).toBeFalse();

        const onlyHotp = await reviewZotpImport({ accounts: [{ ...review.toImport[0], type: "hotp" }], invalid: 0 });
        expect(zotpImportNoneSupported(onlyHotp)).toBeTrue();
    });
});

describe("2FA backup file (#190)", () => {
    const tokens = [
        { issuer: "GitHub", account: "qa@zelf.world", secret: SECRET_A.toLowerCase() },
        { issuer: "", account: "plain", secret: SECRET_B },
    ];

    it("writes the 2FAS v4 file that Zelf and 2FAS read back", async () => {
        const file = JSON.parse(await buildZotpBackup(tokens, { updatedAt: 1, appVersionCode: 2185, appVersionName: "2.1.85" }));

        expect(file.schemaVersion).toBe(4);
        expect(file.appOrigin).toBe("zelf");
        expect(file.servicesEncrypted).toBeUndefined();
        expect(file.services[0]).toEqual(
            jasmine.objectContaining({ name: "GitHub", secret: SECRET_A, otp: jasmine.objectContaining({ label: "GitHub:qa@zelf.world", tokenType: "TOTP" }) })
        );
        expect(file.services[1].name).toBe("plain");

        const reread = parseZotpImportFile(JSON.stringify(file), "twofas");
        expect(reread.kind === "parsed" && reread.accounts.map((a) => [a.issuer, a.name, a.secret])).toEqual([
            ["GitHub", "qa@zelf.world", SECRET_A],
            ["plain", "plain", SECRET_B],
        ]);
    });

    it("encrypts with a password and opens only with the same password", async () => {
        const file = JSON.parse(await buildZotpBackup(tokens, { updatedAt: 1, appVersionCode: 1, appVersionName: "x", password: "correct horse" }));

        expect(file.services).toEqual([]);
        expect(file.servicesEncrypted.split(":").length).toBe(3);
        expect(await decryptZotpBackupServices(file.reference, "correct horse")).toBe(ZOTP_BACKUP_REFERENCE);

        const parsed = parseZotpImportFile(JSON.stringify(file), "twofas");
        expect(parsed.kind).toBe("password-required");

        const wrong = await unlockZotpBackup(file.servicesEncrypted, "wrong horse");
        const right = await unlockZotpBackup(file.servicesEncrypted, "correct horse");

        expect(wrong.kind).toBe("wrong-password");
        expect(right.kind === "unlocked" && right.parsed.accounts.length).toBe(2);
        expect((await unlockZotpBackup("only:two", "x")).kind).toBe("unrecognized");
    });

    it("names the file by date and checks the password rules", () => {
        expect(zotpBackupFileName(new Date(2026, 11, 10))).toBe("zelf-2fa-backup-20261210.2fas");
        expect(zotpBackupPasswordProblem("short", "short")).toBe("too-short");
        expect(zotpBackupPasswordProblem("long enough", "different!")).toBe("mismatch");
        expect(zotpBackupPasswordProblem("long enough", "long enough")).toBeNull();
    });
});
