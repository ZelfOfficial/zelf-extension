import { unlockZotpBackup } from "./zotp-backup.util";
import { parseZotpImportFile, ZOTP_IMPORT_SOURCES, ZotpImportParsed, ZotpImportSourceId } from "./zotp-import-parser.util";
import { reviewZotpImport } from "./zotp-import-review.util";

/**
 * The fixtures Android and iOS test their importers with (zelf-android
 * app/src/test/resources/zotp_import), so the extension reads the same accounts from the same
 * files, including the password-protected Zelf backup. Test secrets only (RFC examples).
 */
const FIXTURES: Record<string, string> = {
    "zelf-plain.2fas": "{\n  \"services\": [\n    {\n      \"name\": \"GitHub\",\n      \"secret\": \"JBSWY3DPEHPK3PXP\",\n      \"updatedAt\": 1763251200000,\n      \"otp\": {\n        \"label\": \"GitHub:zelf-qa\",\n        \"account\": \"zelf-qa\",\n        \"issuer\": \"GitHub\",\n        \"digits\": 6,\n        \"period\": 30,\n        \"algorithm\": \"SHA1\",\n        \"tokenType\": \"TOTP\",\n        \"source\": \"Manual\"\n      },\n      \"order\": {\n        \"position\": 0\n      }\n    },\n    {\n      \"name\": \"Google\",\n      \"secret\": \"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\",\n      \"updatedAt\": 1763251200000,\n      \"otp\": {\n        \"label\": \"Google:qa@zelf.world\",\n        \"account\": \"qa@zelf.world\",\n        \"issuer\": \"Google\",\n        \"digits\": 6,\n        \"period\": 30,\n        \"algorithm\": \"SHA1\",\n        \"tokenType\": \"TOTP\",\n        \"source\": \"Manual\"\n      },\n      \"order\": {\n        \"position\": 1\n      }\n    },\n    {\n      \"name\": \"Steam\",\n      \"secret\": \"KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TFOQ\",\n      \"updatedAt\": 1763251200000,\n      \"otp\": {\n        \"label\": \"Steam:gamer\",\n        \"account\": \"gamer\",\n        \"issuer\": \"Steam\",\n        \"digits\": 8,\n        \"period\": 30,\n        \"algorithm\": \"SHA256\",\n        \"tokenType\": \"TOTP\",\n        \"source\": \"Manual\"\n      },\n      \"order\": {\n        \"position\": 2\n      }\n    }\n  ],\n  \"groups\": [],\n  \"updatedAt\": 1763251200000,\n  \"schemaVersion\": 4,\n  \"appVersionCode\": 0,\n  \"appVersionName\": \"fixture\",\n  \"appOrigin\": \"zelf\"\n}",
    "zelf-encrypted.2fas": "{\n  \"services\": [],\n  \"servicesEncrypted\": \"Hg8smx00LA01Wzo71KVEybLkAM2QOOWeOGluyVDK5eQ9UT0+L3qwcrlAfRWpa+Q3kGHhWUcO47MzTjjJYWXV2yIFUuctN8zarCauJzMhHkwWN+ViYGqhLfh71+s/xtVyPK7DEkkNUlfPdps5L/1zLisx5FHNj9fHFRK65IyN1efpk+KLXjG+BiSQKcovTMftKomfh4A02muvrluNqhwetA6hXJaAveu6gWqwZssekGZ2b7t1mpCTZMSEQT4MxD//zc/+nYsXM1bMDoKfUiZKs7mnO5OD2RE/FFBOKgrxQf1ZRBf/wi3GDi3Jy9lcvtqw2RV4g9qa7rpBezVX+7+XX5tpOAkyF6xJciUpma/WFlyzEKS8F6GWHjq93Axz1xLykZzzMVXh7ZM1zcp880WC+p+nVyiiE4DHPlh3vc8GX/ZitVc5UVxQn9kTL7CR3Jc6KVBtpNa278vU3yp4STb8PJWI2aWA+QAw1sDVT0IHm93hY2i6DwvqcxlfBRui/+b5SWV6g/QKGQOs9eafZ84/FtVKtjnCMukIZyjf6IeZTGWdRVyyKWLp+oESbcBuaPHhcRSG2Vp8S1udPzOfFm6qrqg9/w6QG+rZM2pOJLNKvwaIHIL9xCcnJC1lrYCjpkl1ku4UjsEraBbB3u69ZPLL2xWPuZNX0qU+55j+qpQZoRkT6Xq5WUyxHsgz6nrNYEv4cWQQeQUsaXDUQR8jjr1niOiEwAkGP8bJF7F3wCEf4nQnT5R59Zf4ViB5OmewlaT9EH8A6mbyIVzLMrHtR+4Z7NeN1kn+Cl8vYNi22YWcEeScDn3tmgqjIOFTfwMWfcNqDLM6fu8Y6TI6eTUieb4no3BqKB0ZQlzd1xqr6K6I5I9PUR+FSkdVpu3ky8znUaB04OyKdkPY5CN1Li7GUy/7OwQvRVdxK5solvMizA+ovrxHAmh2bRx+ZAzOQkM2qCryrRuQTuTFKSQcQzJRtHzz1rVcVD19VBp/eOhqe62JS71XliZzrOztU6c/tMCvBUo8aeaLpEi0b2aOkKX9+Z3IPVe5xmeEmF1yAw==:YMkplYH98YwSOjdyrUaYOP8oLfUK28C1SXD8I3z+ycSpu6EgcDOG7Ggj+1zxn/bzufo9f0uuNcKWUHDBeAIlFnqp1jWy/cXkAbwpc8MV6Kbg+9/66euOiLYI/6OMFObqfPs0lzbRnVzLqWupoLMirL2x1gYSze6EavB25C/ogkfznCPYu/ZhUoYQGSkAYcPdToqNqZyEMz+Pzseqa4QakGU2SpxQdtXssURsoutUcX1/3apmOZelwDpixolyf56u7eqBfsrST2E/mqlV00ODbVWoVUMqL9lWdSP8zLliNRBABSUuVzNvNs0OIQHla3Lwy/ov2wRbynjGHaTzJCEmVg==:trxQ1SDLy+uJR5qT\",\n  \"reference\": \"Q5FTAa0iV92IhyvE7NrpJUoarkgHyJpkk54gbkHPlnxlePuvr5OfVHcfcL5PUIBvmnMCRnbPAXN/5fUFVj7WUnJvejyE4Z+TDIcN27TCtuKGLqXWAM2Nrmt46Lw5gFZ6Ea5m296NpJr7JkxQdtqrVutxw3hbCuWSIRMubkchciFZNl8OWEr6bHphbKl++zLzFHO2YAVqbGpeawiSKNNbdHYOOi3MLECIWVIdJ6UiqGaKUZcKV5a3UctMQ1QOoiISTQ/+cojwHGtFz/87E7z8UeQxAAz4sQJFubChuXV6BmPq/aW9/6PSqdBhj9W/VATjbABxK9ez35lt2L/xialCgDYBOloxmFinjEMgJ+9PsDg=:YMkplYH98YwSOjdyrUaYOP8oLfUK28C1SXD8I3z+ycSpu6EgcDOG7Ggj+1zxn/bzufo9f0uuNcKWUHDBeAIlFnqp1jWy/cXkAbwpc8MV6Kbg+9/66euOiLYI/6OMFObqfPs0lzbRnVzLqWupoLMirL2x1gYSze6EavB25C/ogkfznCPYu/ZhUoYQGSkAYcPdToqNqZyEMz+Pzseqa4QakGU2SpxQdtXssURsoutUcX1/3apmOZelwDpixolyf56u7eqBfsrST2E/mqlV00ODbVWoVUMqL9lWdSP8zLliNRBABSUuVzNvNs0OIQHla3Lwy/ov2wRbynjGHaTzJCEmVg==:itHQJcsNdjMiJwzt\",\n  \"groups\": [],\n  \"updatedAt\": 1763251200000,\n  \"schemaVersion\": 4,\n  \"appVersionCode\": 0,\n  \"appVersionName\": \"fixture\",\n  \"appOrigin\": \"zelf\"\n}",
    "aegis-plain.json": "{\n  \"version\": 1,\n  \"header\": {\n    \"slots\": null,\n    \"params\": null\n  },\n  \"db\": {\n    \"version\": 3,\n    \"entries\": [\n      {\n        \"type\": \"totp\",\n        \"uuid\": \"99f9bb94-109a-4527-b8ee-c91cd52a3084\",\n        \"name\": \"zelf-qa\",\n        \"issuer\": \"GitHub\",\n        \"note\": \"\",\n        \"icon\": null,\n        \"info\": {\n          \"secret\": \"JBSWY3DPEHPK3PXP\",\n          \"algo\": \"SHA1\",\n          \"digits\": 6,\n          \"period\": 30\n        }\n      },\n      {\n        \"type\": \"totp\",\n        \"uuid\": \"9c05b032-76f6-41cd-8c1e-ed57ee81c88c\",\n        \"name\": \"qa@zelf.world\",\n        \"issuer\": \"Google\",\n        \"note\": \"\",\n        \"icon\": null,\n        \"info\": {\n          \"secret\": \"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\",\n          \"algo\": \"SHA1\",\n          \"digits\": 6,\n          \"period\": 30\n        }\n      },\n      {\n        \"type\": \"totp\",\n        \"uuid\": \"48a2934c-3abe-4d33-a6bd-29b5f660be57\",\n        \"name\": \"gamer\",\n        \"issuer\": \"Steam\",\n        \"note\": \"\",\n        \"icon\": null,\n        \"info\": {\n          \"secret\": \"KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TFOQ\",\n          \"algo\": \"SHA256\",\n          \"digits\": 8,\n          \"period\": 30\n        }\n      },\n      {\n        \"type\": \"hotp\",\n        \"uuid\": \"1257f61c-c457-42a7-baf5-87da42234c50\",\n        \"name\": \"hotp-user\",\n        \"issuer\": \"HOTPco\",\n        \"info\": {\n          \"secret\": \"JBSWY3DPEHPK3PXQ\",\n          \"algo\": \"SHA1\",\n          \"digits\": 6,\n          \"counter\": 3\n        }\n      }\n    ]\n  }\n}",
    "andotp.json": "[\n  {\n    \"secret\": \"JBSWY3DPEHPK3PXP\",\n    \"issuer\": \"GitHub\",\n    \"label\": \"zelf-qa\",\n    \"digits\": 6,\n    \"type\": \"TOTP\",\n    \"algorithm\": \"SHA1\",\n    \"thumbnail\": \"Default\",\n    \"last_used\": 0,\n    \"used_frequency\": 0,\n    \"period\": 30,\n    \"tags\": []\n  },\n  {\n    \"secret\": \"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\",\n    \"issuer\": \"Google\",\n    \"label\": \"qa@zelf.world\",\n    \"digits\": 6,\n    \"type\": \"TOTP\",\n    \"algorithm\": \"SHA1\",\n    \"thumbnail\": \"Default\",\n    \"last_used\": 0,\n    \"used_frequency\": 0,\n    \"period\": 30,\n    \"tags\": []\n  },\n  {\n    \"secret\": \"KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TFOQ\",\n    \"issuer\": \"Steam\",\n    \"label\": \"gamer\",\n    \"digits\": 8,\n    \"type\": \"TOTP\",\n    \"algorithm\": \"SHA256\",\n    \"thumbnail\": \"Default\",\n    \"last_used\": 0,\n    \"used_frequency\": 0,\n    \"period\": 30,\n    \"tags\": []\n  }\n]",
    "raivo.json": "[\n  {\n    \"issuer\": \"GitHub\",\n    \"account\": \"zelf-qa\",\n    \"secret\": \"JBSWY3DPEHPK3PXP\",\n    \"algorithm\": \"SHA1\",\n    \"digits\": \"6\",\n    \"kind\": \"TOTP\",\n    \"timer\": \"30\",\n    \"counter\": \"0\",\n    \"pinned\": \"false\",\n    \"iconType\": \"\",\n    \"iconValue\": \"\"\n  },\n  {\n    \"issuer\": \"Google\",\n    \"account\": \"qa@zelf.world\",\n    \"secret\": \"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\",\n    \"algorithm\": \"SHA1\",\n    \"digits\": \"6\",\n    \"kind\": \"TOTP\",\n    \"timer\": \"30\",\n    \"counter\": \"0\",\n    \"pinned\": \"false\",\n    \"iconType\": \"\",\n    \"iconValue\": \"\"\n  },\n  {\n    \"issuer\": \"Steam\",\n    \"account\": \"gamer\",\n    \"secret\": \"KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TFOQ\",\n    \"algorithm\": \"SHA256\",\n    \"digits\": \"8\",\n    \"kind\": \"TOTP\",\n    \"timer\": \"30\",\n    \"counter\": \"0\",\n    \"pinned\": \"false\",\n    \"iconType\": \"\",\n    \"iconValue\": \"\"\n  }\n]",
    "lastpass.json": "{\n  \"version\": 3,\n  \"accounts\": [\n    {\n      \"accountID\": \"1048d516-e26c-4d0a-940a-1816280a48a3\",\n      \"issuerName\": \"GitHub\",\n      \"originalIssuerName\": \"GitHub\",\n      \"userName\": \"zelf-qa\",\n      \"originalUserName\": \"zelf-qa\",\n      \"pushNotification\": false,\n      \"secret\": \"JBSWY3DPEHPK3PXP\",\n      \"timeStep\": 30,\n      \"digits\": 6,\n      \"creationTimestamp\": 1763251200000,\n      \"isFavorite\": false,\n      \"algorithm\": \"SHA1\",\n      \"folderData\": {\n        \"folderId\": 0,\n        \"position\": 0\n      }\n    },\n    {\n      \"accountID\": \"fac0520a-2916-42f7-9a49-d80641ecad4e\",\n      \"issuerName\": \"Google\",\n      \"originalIssuerName\": \"Google\",\n      \"userName\": \"qa@zelf.world\",\n      \"originalUserName\": \"qa@zelf.world\",\n      \"pushNotification\": false,\n      \"secret\": \"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\",\n      \"timeStep\": 30,\n      \"digits\": 6,\n      \"creationTimestamp\": 1763251200000,\n      \"isFavorite\": false,\n      \"algorithm\": \"SHA1\",\n      \"folderData\": {\n        \"folderId\": 0,\n        \"position\": 0\n      }\n    },\n    {\n      \"accountID\": \"d192fa9c-628b-444e-8673-d49d35dba212\",\n      \"issuerName\": \"Steam\",\n      \"originalIssuerName\": \"Steam\",\n      \"userName\": \"gamer\",\n      \"originalUserName\": \"gamer\",\n      \"pushNotification\": false,\n      \"secret\": \"KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TFOQ\",\n      \"timeStep\": 30,\n      \"digits\": 8,\n      \"creationTimestamp\": 1763251200000,\n      \"isFavorite\": false,\n      \"algorithm\": \"SHA256\",\n      \"folderData\": {\n        \"folderId\": 0,\n        \"position\": 0\n      }\n    }\n  ],\n  \"folders\": [\n    {\n      \"id\": 0,\n      \"name\": \"Favorites\",\n      \"isOpened\": true\n    }\n  ]\n}",
    "stratum-uris.txt": "otpauth://totp/GitHub:zelf-qa?secret=JBSWY3DPEHPK3PXP&issuer=GitHub\notpauth://totp/Google:qa%40zelf.world?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Google&algorithm=SHA1&digits=6&period=30\notpauth://totp/Steam:gamer?secret=KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TFOQ&issuer=Steam&algorithm=SHA256&digits=8&period=30\n",
    "aegis-encrypted.json": "{\n  \"version\": 1,\n  \"header\": {\n    \"slots\": [\n      {\n        \"type\": 1,\n        \"uuid\": \"a60f7540-a993-4b2f-932b-2c4e0fd33b8a\",\n        \"key\": \"aa\",\n        \"key_params\": {\n          \"nonce\": \"00\",\n          \"tag\": \"00\"\n        },\n        \"n\": 32768,\n        \"r\": 8,\n        \"p\": 1,\n        \"salt\": \"00\"\n      }\n    ],\n    \"params\": {\n      \"nonce\": \"00\",\n      \"tag\": \"00\"\n    }\n  },\n  \"db\": \"ZW5jcnlwdGVk\"\n}",
    "expected.json": "{\n  \"password_for_zelf_encrypted\": \"Zelf-Test-2026\",\n  \"supported\": [\n    {\n      \"issuer\": \"GitHub\",\n      \"account\": \"zelf-qa\",\n      \"secret\": \"JBSWY3DPEHPK3PXP\"\n    },\n    {\n      \"issuer\": \"Google\",\n      \"account\": \"qa@zelf.world\",\n      \"secret\": \"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\"\n    }\n  ],\n  \"unsupported_count\": {\n    \"zelf-plain.2fas\": 1,\n    \"zelf-encrypted.2fas\": 1,\n    \"aegis-plain.json\": 2,\n    \"andotp.json\": 1,\n    \"raivo.json\": 1,\n    \"lastpass.json\": 1,\n    \"stratum-uris.txt\": 1\n  },\n  \"encrypted_unsupported\": [\n    \"aegis-encrypted.json\"\n  ]\n}"
};

const SOURCE_OF: Record<string, ZotpImportSourceId> = {
    "zelf-plain.2fas": "twofas",
    "zelf-encrypted.2fas": "twofas",
    "aegis-plain.json": "aegis",
    "andotp.json": "andotp",
    "raivo.json": "raivo",
    "lastpass.json": "lastpass",
    "stratum-uris.txt": "stratum"
};

const EXPECTED = JSON.parse(FIXTURES["expected.json"]);
const PASSWORD: string = EXPECTED.password_for_zelf_encrypted;

async function read(name: string, chosen: ZotpImportSourceId = SOURCE_OF[name]): Promise<ZotpImportParsed> {
    const parse = parseZotpImportFile(FIXTURES[name], chosen);

    if (parse.kind === "parsed") return parse;
    if (parse.kind === "password-required") {
        const unlocked = await unlockZotpBackup(parse.servicesEncrypted, PASSWORD);
        if (unlocked.kind === "unlocked") return unlocked.parsed;
        throw new Error(`${name}: ${unlocked.kind}`);
    }

    throw new Error(`${name}: ${parse.kind}`);
}

const triples = (accounts: { issuer: string; name: string; secret: string }[]) => accounts.map((a) => [a.issuer, a.name, a.secret]);
const EXPECTED_SUPPORTED = (EXPECTED.supported as { issuer: string; account: string; secret: string }[]).map((a) => [a.issuer, a.account, a.secret]);

describe("2FA import: shared Android/iOS fixtures (#190)", () => {
    it("every fixture yields the expected tokens and unsupported count", async () => {
        for (const [name, count] of Object.entries(EXPECTED.unsupported_count as Record<string, number>)) {
            const parsed = await read(name);
            const review = await reviewZotpImport(parsed);

            expect(parsed.source).withContext(name).toBe(SOURCE_OF[name]);
            expect(triples(review.toImport)).withContext(name).toEqual(EXPECTED_SUPPORTED);
            expect(review.unsupported).withContext(name).toBe(count);
            expect(review.alreadyInZelf).withContext(name).toBe(0);
            expect(review.repeatedInFile).withContext(name).toBe(0);
        }
    });

    it("detects the format by structure, whatever app was picked", async () => {
        for (const name of Object.keys(SOURCE_OF)) {
            for (const chosen of ZOTP_IMPORT_SOURCES) {
                const parsed = await read(name, chosen.id);
                expect(parsed.source).withContext(`${name} as ${chosen.id}`).toBe(SOURCE_OF[name]);
                expect(triples((await reviewZotpImport(parsed)).toImport)).withContext(`${name} as ${chosen.id}`).toEqual(EXPECTED_SUPPORTED);
            }
        }
    });

    it("opens the encrypted Zelf backup only with its password", async () => {
        const parse = parseZotpImportFile(FIXTURES["zelf-encrypted.2fas"], "twofas");

        expect(parse.kind).toBe("password-required");
        if (parse.kind !== "password-required") return;

        for (const wrong of [PASSWORD.toLowerCase(), PASSWORD.toUpperCase(), `${PASSWORD}x`, ` ${PASSWORD}`, PASSWORD.slice(0, -1), "wrong password", ""]) {
            expect((await unlockZotpBackup(parse.servicesEncrypted, wrong)).kind).withContext(JSON.stringify(wrong)).toBe("wrong-password");
        }

        expect((await unlockZotpBackup(parse.servicesEncrypted, PASSWORD)).kind).toBe("unlocked");
        expect((await unlockZotpBackup("abc", PASSWORD)).kind).toBe("unrecognized");
        expect((await unlockZotpBackup("@@@:###:$$$", PASSWORD)).kind).toBe("unrecognized");
    });

    it("asks to export an encrypted Aegis backup again without encryption", () => {
        for (const name of EXPECTED.encrypted_unsupported as string[]) {
            expect(parseZotpImportFile(FIXTURES[name], "aegis").kind).withContext(name).toBe("aegis-encrypted");
        }
        expect(parseZotpImportFile('{"header":{"slots":[{"type":1}],"params":{}},"db":{"entries":[]}}', "twofas").kind).toBe("aegis-encrypted");
    });
});
