import { CommonModule } from "@angular/common";
import { Component, HostListener, OnDestroy, OnInit } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TranslocoModule } from "@jsverse/transloco";
import { TOTPService } from "app/services/totp.service";
import { SecurEnterpriseService } from "./secur-enterprise.service";

@Component({ standalone: true, selector: "secur-enterprise", imports: [CommonModule, FormsModule, TranslocoModule],
    templateUrl: "./secur-enterprise.component.html", styleUrls: ["../zmail/workspace.scss"] })
export class SecurEnterpriseComponent implements OnInit, OnDestroy {
    organizations: any[] = []; selected: any = null; entries: any[] = [];
    mailboxes: any[] = []; mailLocalPart = ""; mailMember = ""; mailPublicKey = ""; mailPassword = "";
    password = ""; name = ""; identity = ""; role = "member"; busy = false; error = "";
    tab = "members"; successor = ""; recoveryDays = 90;
    title = ""; type = "password"; username = ""; secret = ""; website = "";
    opened: { id: string; value: any } | null = null;
    code = ""; period = 30; digits = 6; algorithm = "SHA1"; notice = "";
    private lastActivity = Date.now();
    @HostListener('document:click') @HostListener('document:keydown') activity(): void { this.lastActivity = Date.now(); }
    private timer = setInterval(() => { if (this.api.keys && Date.now() - this.lastActivity > 15*60000) this.lock(); else void this.refreshCode(); }, 1000);
    constructor(public api: SecurEnterpriseService, private totp: TOTPService) {}
    ngOnInit(): void { void this.run(async () => { this.organizations = await this.api.discover(); }); }
    ngOnDestroy(): void { clearInterval(this.timer); this.lock(); }
    async run(action: () => Promise<void>): Promise<void> {
        if (this.busy) return;
        this.busy = true; this.error = "";
        try { await action(); } catch (error: any) {
            const code = error?.error?.code;
            this.error = code === "ERR_ZELF_IDENTITY_REQUIRED" ? "Verify your Zelf ID with your face in Passwords, then reopen Enterprise."
                : code === "SECUR_PERMISSION_DENIED" ? "This key does not have permission, or its access has been revoked."
                : code || "The operation could not be completed. Check your connection and local vault password.";
        } finally { this.busy = false; }
    }
    unlock(): void { void this.run(async () => { try { await this.api.unlock(this.password); } finally { this.password = ""; } }); }
    lock(): void { this.api.lock(); this.mailPassword = ""; this.mailPublicKey = ""; this.mailboxes = []; this.code = ""; this.opened = null; this.secret = ""; this.password = ""; this.identity = ""; this.selected = null; this.entries = []; }
    create(): void { void this.run(async () => { await this.api.create(this.name); this.name = ""; this.organizations = await this.api.discover(); }); }
    async load(org: any): Promise<void> {
        const detail = await this.api.call("get", `/api/secur/organizations/${org._id}`, {}, org, "read");
        this.selected = { ...detail, membership: org.membership };
        this.successor = detail.successor || ""; this.recoveryDays = detail.recoveryDays;
        this.entries = await this.api.call("get", `/api/secur/organizations/${org._id}/vault`, {}, org, "vault-read");
        this.opened = null;
        this.mailboxes = org.membership.role === 'member' ? [] : await this.api.call("get", `/api/secur/organizations/${org._id}/mailboxes`, {}, org, "mail");
    }
    select(org: any): void { void this.run(() => this.load(org)); }
    grant(): void { void this.run(async () => {
        const identity = JSON.parse(this.identity);
        await this.api.grant(this.selected, identity.zelfName, identity.did, identity.publicKey, this.role);
        this.identity = ""; await this.load(this.selected);
        await this.reshareEntries();
    }); }
    revoke(member: any): void { void this.run(async () => {
        const result = await this.api.call("post", `/api/secur/organizations/${this.selected._id}/revoke`, { zelfName: member.zelfName }, this.selected, "members");
        await this.load(this.selected);
        if (result.mailboxesPending) this.notice = "Vault access revoked. Some mailboxes still need revocation: retry them in Mailboxes.";
    }); }
    save(): void { void this.run(async () => {
        if (!this.title.trim() || !this.secret) return;
        if (this.type === "zotp") await this.totp.generate(this.secret, +this.period, +this.digits, this.algorithm);
        const ciphertext = await this.api.encrypt(this.selected, { type: this.type, username: this.username, secret: this.secret, website: this.website, period: +this.period, digits: +this.digits, algorithm: this.algorithm });
        await this.api.call("post", `/api/secur/organizations/${this.selected._id}/vault`, { type: this.type, title: this.title, ciphertext }, this.selected, "vault-write");
        this.title = ""; this.username = ""; this.secret = ""; this.website = "";
        await this.load(this.selected);
    }); }
    open(entry: any): void { void this.run(async () => { const keys = this.api.keys; const value = await this.decryptEntry(entry); if (!keys || this.api.keys !== keys) return; this.opened = { id: entry._id, value }; await this.refreshCode(); }); }
    private decryptEntry(entry: any): Promise<any> {
        const author = this.selected.members.find((m: any) => m.zelfName === entry.author);
        if (!entry.authorKey && !author?.publicKey) throw new Error("The author's verification key is unavailable.");
        return this.api.decrypt(entry.ciphertext, entry.authorKey || author.publicKey);
    }
    private async refreshCode(): Promise<void> {
        const opened = this.opened;
        if (opened?.value.type !== "zotp") { this.code = ""; return; }
        try {
            const value = opened.value;
            const code = await this.totp.generate(value.secret, value.period || 30, value.digits || 6, value.algorithm || "SHA1");
            if (this.opened === opened) this.code = code;
        } catch { this.code = ""; }
    }
    private async reshareEntries(): Promise<void> {
        // Re-encrypt existing entries for the current recipient set. A CAS conflict
        // keeps the newer secret and reports the unfinished entry for manual retry.
        for (const entry of this.entries) {
            const ciphertext = await this.api.encrypt(this.selected, await this.decryptEntry(entry));
            await this.api.call("post", `/api/secur/organizations/${this.selected._id}/vault`, {
                id: entry._id, revision: entry.revision, type: entry.type, title: entry.title, ciphertext,
            }, this.selected, "vault-write");
        }
        await this.load(this.selected);
    }
    reshare(): void { void this.run(() => this.reshareEntries()); }
    recover(org: any): void { void this.run(async () => {
        const result = await this.api.call("post", `/api/secur/organizations/${org._id}/recover`, {}, { _id: org._id }, "settings");
        this.notice = result.recovered ? "Administration recovered. Grant fresh access to your team." : `Recovery waiting until ${new Date(result.waitingUntil).toLocaleString()}`;
        if (result.mailboxesPending) this.notice += " Some mailboxes still need revocation: retry them in Mailboxes.";
        this.organizations = await this.api.discover(); this.selected = null;
    }); }
    remove(entry: any): void { void this.run(async () => {
        await this.api.call("delete", `/api/secur/organizations/${this.selected._id}/vault/${entry._id}`, {}, this.selected, "vault-write");
        await this.load(this.selected);
    }); }
    createMailbox(): void { void this.run(async () => {
        try {
            await this.api.call("post", `/api/secur/organizations/${this.selected._id}/mailboxes`, {
                localPart: this.mailLocalPart.trim().toLowerCase(), zelfName: this.mailMember,
                publicKey: this.mailPublicKey, password: this.mailPassword,
            }, this.selected, "mail");
            this.mailLocalPart = ""; this.mailPublicKey = ""; await this.load(this.selected);
        } finally { this.mailPassword = ""; }
    }); }
    revokeMailbox(mailbox: any): void { void this.run(async () => {
        try { await this.api.call("post", `/api/secur/organizations/${this.selected._id}/mailboxes/${mailbox._id}/revoke`, {}, this.selected, "mail"); }
        finally { await this.load(this.selected); }
    }); }
    saveRecovery(): void { void this.run(async () => {
        await this.api.call("post", `/api/secur/organizations/${this.selected._id}/settings`, { successor: this.successor, recoveryDays: +this.recoveryDays }, this.selected, "settings");
        await this.load(this.selected);
    }); }
    checkIn(): void { void this.run(async () => {
        await this.api.call("post", `/api/secur/organizations/${this.selected._id}/check-in`, {}, this.selected, "settings");
        await this.load(this.selected);
    }); }
    exportIdentity(): void { this.download("zelf-secur-identity.json", JSON.stringify({ zelfName: this.api.owner, did: this.api.signer?.did(), publicKey: this.api.keys?.publicKey }, null, 2)); }
    exportBackup(): void { this.download("zelf-secur-encrypted-backup.json", this.api.backup()); }
    restore(event: Event): void { const file = (event.target as HTMLInputElement).files?.[0]; if (file) void this.run(async () => { await this.api.restore(await file.text()); }); }
    private download(name: string, text: string): void {
        const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
        const link = document.createElement("a"); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}
