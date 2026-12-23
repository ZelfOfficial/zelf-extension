import { TestBed } from "@angular/core/testing";
import { VaultService } from "../vault.service";
import { ExportableCredential, PASSWORD_EXPORT_GROUP_SIZE, PLAN_ITEM_LOCKED, VaultExportService } from "./vault-export.service";
import { ZelfKeysProofService } from "./zelf-keys-proof.service";
import { ZelfKeysService } from "./zelf-keys.service";

describe("VaultExportService", () => {
    let service: VaultExportService;

    const mockVaultService = {
        generateEphemeralKeyPair: jasmine.createSpy("generateEphemeralKeyPair"),
        decryptWithPrivateKey: jasmine.createSpy("decryptWithPrivateKey"),
    };

    const mockZelfKeysService = {
        retrieve: jasmine.createSpy("retrieve"),
        retrievePasswordsBulk: jasmine.createSpy("retrievePasswordsBulk"),
    };

    const mockProofService = {
        ensureProof: jasmine.createSpy("ensureProof"),
    };

    const sampleCredentials: ExportableCredential[] = [
        {
            title: "GitHub",
            website: "https://github.com",
            username: "miguel@verifik.co",
            password: "super,secret\"password",
            notes: "My notes with\nnewline",
            folder: "Work",
            favorite: true,
        },
        {
            title: "Google",
            website: "google.com",
            username: "user@gmail.com",
            password: "simplePassword123",
            notes: "Personal account",
            folder: "Personal",
            favorite: false,
        },
    ];

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                VaultExportService,
                { provide: VaultService, useValue: mockVaultService },
                { provide: ZelfKeysService, useValue: mockZelfKeysService },
                { provide: ZelfKeysProofService, useValue: mockProofService },
            ],
        });
        service = TestBed.inject(VaultExportService);
    });

    it("should be created", () => {
        expect(service).toBeTruthy();
    });

    describe("RFC 4180 Escaping and BOM", () => {
        it("prepends UTF-8 BOM to CSV exports", () => {
            const csv = service.exportToString("lastpass", sampleCredentials);
            expect(csv.startsWith("\uFEFF")).toBeTrue();
        });

        it("escapes fields containing commas, quotes, and newlines properly", () => {
            const csv = service.exportToString("lastpass", sampleCredentials);
            // Quotes inside values must be doubled: ""
            expect(csv).toContain('"super,secret""password"');
            // Multiline notes must be enclosed in quotes
            expect(csv).toContain('"My notes with\nnewline"');
        });
    });

    describe("LastPass format", () => {
        it("exports exact LastPass CSV headers and rows", () => {
            const csv = service.exportToString("lastpass", sampleCredentials);
            const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
            expect(lines[0]).toBe("url,username,password,extra,name,grouping,fav");
            expect(lines[1]).toContain("https://github.com");
            expect(lines[1]).toContain("miguel@verifik.co");
            expect(lines[1]).toContain("Work");
            expect(lines[1].endsWith(",1")).toBeTrue(); // favorite
        });
    });

    describe("Bitwarden formats", () => {
        it("exports exact Bitwarden CSV headers and rows", () => {
            const csv = service.exportToString("bitwarden_csv", sampleCredentials);
            const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
            expect(lines[0]).toBe(
                "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp"
            );
            expect(lines[1]).toContain("Work,1,login,GitHub");
            expect(lines[1]).toContain("https://github.com");
        });

        it("exports valid unencrypted Bitwarden JSON", () => {
            const jsonStr = service.exportToString("bitwarden_json", sampleCredentials);
            const parsed = JSON.parse(jsonStr);
            expect(parsed.encrypted).toBeFalse();
            expect(parsed.folders.length).toBe(2);
            expect(parsed.folders.map((f: any) => f.name)).toEqual(["Work", "Personal"]);
            expect(parsed.items.length).toBe(2);
            expect(parsed.items[0].type).toBe(1);
            expect(parsed.items[0].name).toBe("GitHub");
            expect(parsed.items[0].login.username).toBe("miguel@verifik.co");
            expect(parsed.items[0].login.password).toBe("super,secret\"password");
            expect(parsed.items[0].login.uris[0].uri).toBe("https://github.com");
            expect(parsed.items[0].favorite).toBeTrue();
        });
    });

    describe("1Password format", () => {
        it("exports exact 1Password CSV headers", () => {
            const csv = service.exportToString("1password", sampleCredentials);
            const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
            expect(lines[0]).toBe("Title,URL,Username,Password,Notes");
            expect(lines[1]).toContain("GitHub");
            expect(lines[1]).toContain("https://github.com");
            expect(lines[1]).toContain("miguel@verifik.co");
        });
    });

    describe("Google Chrome format", () => {
        it("exports exact Chrome CSV headers", () => {
            const csv = service.exportToString("chrome", sampleCredentials);
            const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
            expect(lines[0]).toBe("name,url,username,password,note");
            expect(lines[1]).toContain("GitHub,https://github.com");
        });
    });

    describe("Apple Passwords format", () => {
        it("exports exact Apple Passwords CSV headers", () => {
            const csv = service.exportToString("apple", sampleCredentials);
            const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
            expect(lines[0]).toBe("Title,URL,Username,Password,Notes,OTPAuth");
            expect(lines[1]).toContain("GitHub");
            expect(lines[1]).toContain("https://github.com");
        });
    });

    describe("KeePassXC format", () => {
        it("exports exact KeePassXC CSV headers", () => {
            const csv = service.exportToString("keepassxc", sampleCredentials);
            const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
            expect(lines[0]).toBe("Group,Title,Username,Password,URL,Notes");
            expect(lines[1]).toContain("Root/Work,GitHub");
        });
    });
    describe("decryptPasswordGroup (one face per group of passwords)", () => {
        let keyCounter: number;

        const rows = (count: number, from = 0) =>
            Array.from({ length: count }, (_, i) => ({
                raw: { id: `row-${from + i}`, zelfProof: `proof-${from + i}`, publicData: { website: `site${from + i}.com`, v: "4" } },
            }));

        /** Server stand-in: opens every item and seals it "for" the request's public key. */
        const openAll = (request: any) =>
            Promise.resolve({
                data: {
                    success: request.items.map((item: any, index: number) => ({
                        index,
                        publicData: { type: "password", website: `${item.zelfProof}.com` },
                        pgp: { encryptedMessage: `${request.clientPublicKey}|${item.zelfProof}` },
                    })),
                    failed: [],
                },
            });

        const requests = (): any[] => mockZelfKeysService.retrievePasswordsBulk.calls.allArgs().map(([request]: any[]) => request);

        beforeEach(() => {
            keyCounter = 0;
            mockZelfKeysService.retrieve.calls.reset();
            mockZelfKeysService.retrievePasswordsBulk.calls.reset();
            mockZelfKeysService.retrievePasswordsBulk.and.callFake(openAll);
            mockProofService.ensureProof.calls.reset();
            mockProofService.ensureProof.and.callFake(async (item: any) => ({ ...item, zelfProof: `hydrated-${item.id}` }));
            mockVaultService.generateEphemeralKeyPair.calls.reset();
            mockVaultService.generateEphemeralKeyPair.and.callFake(async () => {
                keyCounter += 1;
                return { publicKey: `pub-${keyCounter}`, privateKey: `priv-${keyCounter}` };
            });
            mockVaultService.decryptWithPrivateKey.calls.reset();
            mockVaultService.decryptWithPrivateKey.and.callFake(async (message: string, privateKey: string) => {
                const [publicKey, proof] = message.split("|");
                if (publicKey.replace("pub-", "priv-") !== privateKey) throw new Error("wrong key");
                return JSON.stringify({ password: `secret-${proof}`, username: `${proof}@example.com` });
            });
        });

        it("opens at most one group per call, in one request with its own key pair", async () => {
            const items = rows(PASSWORD_EXPORT_GROUP_SIZE + 20);
            const progress: string[] = [];

            const result = await service.decryptPasswordGroup(items, "face-1", "sealed-master", (p) => progress.push(`${p.current}/${p.total}`));

            expect(result.processed).toBe(PASSWORD_EXPORT_GROUP_SIZE);
            expect(result.failed).toEqual([]);
            expect(result.succeeded.length).toBe(PASSWORD_EXPORT_GROUP_SIZE);
            expect(result.succeeded[0]).toEqual(jasmine.objectContaining({ password: "secret-proof-0", username: "proof-0@example.com" }));
            expect(requests().length).toBe(1);
            expect(requests()[0]).toEqual(
                jasmine.objectContaining({ faceBase64: "face-1", clientPublicKey: "pub-1", password: "sealed-master" })
            );
            expect(requests()[0].items.length).toBe(PASSWORD_EXPORT_GROUP_SIZE);
            expect(requests()[0].items[0]).toEqual({ zelfProof: "proof-0", v: "4", id: "row-0" });
            expect(mockZelfKeysService.retrieve).not.toHaveBeenCalled();
            expect(progress[0]).toBe(`1/${items.length}`);
        });

        it("uses a new key pair for the next group and keeps the overall position in the progress", async () => {
            const items = rows(PASSWORD_EXPORT_GROUP_SIZE + 3);
            await service.decryptPasswordGroup(items, "face-1");
            const progress: string[] = [];

            const second = await service.decryptPasswordGroup(items.slice(PASSWORD_EXPORT_GROUP_SIZE), "face-2", undefined, (p) =>
                progress.push(`${p.current}/${p.total}`), { offset: PASSWORD_EXPORT_GROUP_SIZE, total: items.length });

            expect(second.processed).toBe(3);
            expect(second.succeeded.map((row) => row.password)).toEqual(["secret-proof-50", "secret-proof-51", "secret-proof-52"]);
            expect(requests().map((request) => [request.faceBase64, request.clientPublicKey])).toEqual([
                ["face-1", "pub-1"],
                ["face-2", "pub-2"],
            ]);
            expect(progress).toEqual(["51/53", "52/53", "53/53"]);
        });

        it("keeps the reason of each password the server could not open", async () => {
            mockZelfKeysService.retrievePasswordsBulk.and.callFake((request: any) =>
                Promise.resolve({
                    data: {
                        success: [{ index: 0, publicData: { type: "password" }, pgp: { encryptedMessage: `${request.clientPublicKey}|proof-0` } }, { index: 2, publicData: { type: "password" } }],
                        failed: [{ index: 1, code: "ERR_MISSING_PASSWORD", message: "ERR_MISSING_PASSWORD" }],
                    },
                })
            );

            const result = await service.decryptPasswordGroup(rows(3), "face");

            expect(result.succeeded.map((row) => row.password)).toEqual(["secret-proof-0"]);
            expect(result.failed.map((row) => [row.item.id, row.error])).toEqual([
                ["row-1", "ERR_MISSING_PASSWORD"],
                ["row-2", "Decryption failed"],
            ]);
        });

        it("does not send rows locked by the plan or rows whose proof can't be loaded", async () => {
            const items: any[] = rows(3);
            items[0].raw.planLocked = true;
            delete items[1].raw.zelfProof;
            mockProofService.ensureProof.and.rejectWith(new Error("proof unavailable"));

            const result = await service.decryptPasswordGroup(items, "face");

            expect(requests()[0].items.map((item: any) => item.id)).toEqual(["row-2"]);
            expect(result.failed.map((row) => [row.item.id, row.error])).toEqual([
                ["row-0", PLAN_ITEM_LOCKED],
                ["row-1", "proof_load_failed"],
            ]);
            expect(result.succeeded.length).toBe(1);
            expect(result.processed).toBe(3);
        });

        it("loads a missing proof before sending the row", async () => {
            const items: any[] = rows(1);
            delete items[0].raw.zelfProof;

            await service.decryptPasswordGroup(items, "face");

            expect(mockProofService.ensureProof).toHaveBeenCalledTimes(1);
            expect(requests()[0].items[0].zelfProof).toBe("hydrated-row-0");
        });

        it("skips the request when nothing in the group can be sent", async () => {
            const items: any[] = rows(2);
            items.forEach((row) => (row.raw.planLocked = true));

            const result = await service.decryptPasswordGroup(items, "face");

            expect(mockZelfKeysService.retrievePasswordsBulk).not.toHaveBeenCalled();
            expect(result).toEqual(jasmine.objectContaining({ succeeded: [], processed: 2 }));
        });

        it("falls back to one request per password for every row when the server has no bulk route (404)", async () => {
            mockZelfKeysService.retrievePasswordsBulk.and.rejectWith({ status: 404 });
            mockZelfKeysService.retrieve.and.callFake((request: any) =>
                Promise.resolve({ data: { publicData: { type: "password" }, pgp: { encryptedMessage: `${request.clientPublicKey}|${request.zelfProof}` } } })
            );
            const items = rows(PASSWORD_EXPORT_GROUP_SIZE + 2);

            const result = await service.decryptPasswordGroup(items, "face", "sealed-master");

            expect(result.processed).toBe(items.length);
            expect(result.succeeded.length).toBe(items.length);
            expect(mockZelfKeysService.retrieve).toHaveBeenCalledTimes(items.length);
            expect(mockZelfKeysService.retrieve.calls.argsFor(0)[0]).toEqual(
                jasmine.objectContaining({ zelfProof: "proof-0", faceBase64: "face", password: "sealed-master", type: "password" })
            );
        });

        it("rejects when the whole request fails, so the face can be asked again", async () => {
            mockZelfKeysService.retrievePasswordsBulk.and.rejectWith({ status: 422, error: { code: "ERR_VERIFICATION_FAILED" } });

            await expectAsync(service.decryptPasswordGroup(rows(2), "face")).toBeRejectedWith(
                jasmine.objectContaining({ status: 422 })
            );
            expect(mockZelfKeysService.retrieve).not.toHaveBeenCalled();
        });
    });
});
