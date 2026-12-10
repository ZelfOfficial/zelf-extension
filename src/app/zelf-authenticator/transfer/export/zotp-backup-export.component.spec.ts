import { parseZotpImportFile } from "../zotp-import-parser.util";
import { unlockZotpBackup } from "../zotp-backup.util";
import { ZotpBackupExportComponent, zotpBackupVersionCode } from "./zotp-backup-export.component";

const SECRET = "JBSWY3DPEHPK3PXP";

describe("ZotpBackupExportComponent (#190)", () => {
    function setup(leftOut = 0) {
        const download = jasmine.createSpy("downloadFile");
        const dialogRef = { close: jasmine.createSpy("close") };
        const snackBar = { open: jasmine.createSpy("open") };
        const component = new ZotpBackupExportComponent(
            { tokens: [{ issuer: "GitHub", account: "zelf-qa", secret: SECRET }], leftOut },
            { detectChanges() {} } as any,
            dialogRef as any,
            snackBar as any,
            { translate: (key: string) => key } as any,
            { downloadFile: download } as any
        );

        return { component, download, dialogRef, snackBar };
    }

    it("names the file zelf-2fa-backup-YYYYMMDD.2fas and counts what is left out", () => {
        const { component } = setup(2);

        expect(component.fileName).toMatch(/^zelf-2fa-backup-\d{8}\.2fas$/);
        expect(component.count).toBe(1);
        expect(component.leftOut).toBe(2);
    });

    it("saves a plain 2FAS file that Zelf imports back", async () => {
        const { component, download, dialogRef } = setup();

        await component.onSave();

        const [content, name, mime] = download.calls.mostRecent().args;
        expect(name).toBe(component.fileName);
        expect(mime).toBe("application/json");
        const parse = parseZotpImportFile(content, "twofas");
        expect(parse.kind).toBe("parsed");
        if (parse.kind === "parsed") expect(parse.accounts.map((a) => [a.issuer, a.name, a.secret])).toEqual([["GitHub", "zelf-qa", SECRET]]);
        expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it("needs a password of 8+ characters typed twice, then encrypts the list with it", async () => {
        const { component, download } = setup();

        component.toggleUsePassword();
        expect(component.canSave).toBeFalse();

        component.password = "short";
        expect(component.showTooShort).toBeTrue();
        expect(component.canSave).toBeFalse();

        component.password = "long enough";
        component.confirmation = "long enougH";
        expect(component.showMismatch).toBeTrue();
        expect(component.canSave).toBeFalse();

        component.confirmation = "long enough";
        expect(component.canSave).toBeTrue();

        await component.onSave();

        const content = download.calls.mostRecent().args[0] as string;
        expect(content).not.toContain(SECRET);
        const parse = parseZotpImportFile(content, "twofas");
        expect(parse.kind).toBe("password-required");
        if (parse.kind === "password-required") {
            expect((await unlockZotpBackup(parse.servicesEncrypted, "long enough")).kind).toBe("unlocked");
        }
    });

    it("turning the password off clears it", () => {
        const { component } = setup();

        component.toggleUsePassword();
        component.password = "long enough";
        component.confirmation = "long enough";
        component.toggleUsePassword();

        expect(component.password).toBe("");
        expect(component.confirmation).toBe("");
        expect(component.canSave).toBeTrue();
    });

    it("writes the extension version as a number for 2FAS", () => {
        expect(zotpBackupVersionCode("2.1.85")).toBe(2_001_085);
        expect(zotpBackupVersionCode("bad")).toBe(0);
    });
});
