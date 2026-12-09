import { Injectable } from "@angular/core";
import { AuthService } from "app/services/auth.service";
import { HttpWrapperService } from "app/http-wrapper.service";
import { environment } from "environments/environment";
import * as ucans from "@ucans/ucans";
import * as openpgp from "openpgp";
import { EncryptedLocalStore } from "../zmail/encrypted-local-store";
import { delegate, invocation } from "../zmail/capabilities";

export interface EnterpriseKeys { secret: string; publicKey: string; privateKey: string; }
@Injectable({ providedIn: "root" })
export class SecurEnterpriseService {
    audience = "";
    owner = "";
    keys: EnterpriseKeys | null = null;
    signer: ucans.EdKeypair | null = null;
    private store: EncryptedLocalStore<EnterpriseKeys> | null = null;
    constructor(private auth: AuthService, private http: HttpWrapperService) {}
    async discover(): Promise<any[]> {
        const result = await this.call("get", "/api/secur/organizations", {});
        this.audience = result.audience;
        if (this.owner && this.owner !== result.owner) this.lock();
        this.owner = result.owner;
        return result.organizations;
    }
    async unlock(password: string): Promise<void> {
        if (!this.owner) await this.discover();
        this.lock();
        const store = new EncryptedLocalStore<EnterpriseKeys>(`zelf-secur:${this.owner}`); this.store = store;
        const keys = await store.unlock(password, async () => {
            const key = await ucans.EdKeypair.create({ exportable: true });
            const pgp = await openpgp.generateKey({ type: "ecc", curve: "curve25519", userIDs: [{ name: this.owner }], format: "armored" });
            return { secret: await key.export(), publicKey: pgp.publicKey, privateKey: pgp.privateKey };
        });
        if (this.store !== store) { store.lock(); return; }
        this.keys = keys;
        this.signer = ucans.EdKeypair.fromSecretKey(keys.secret);
    }
    lock(): void { this.store?.lock(); this.store = null; this.keys = null; this.signer = null; }
    backup(): string { return this.store?.exportBackup() || ""; }
    async restore(backup: string): Promise<void> {
        if (!this.owner) await this.discover();
        new EncryptedLocalStore(`zelf-secur:${this.owner}`).importBackup(backup);
    }
    async call(method: "get" | "post" | "delete", path: string, body: any, org?: any, action?: string): Promise<any> {
        const token = await this.auth.checkAccessToken();
        const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
        if (org && action) {
            if (!this.signer) throw new Error("Unlock your enterprise key first.");
            headers["X-Zelf-Ucan"] = await invocation(this.signer, this.audience, org._id, action, method, path, body, org.membership?.grant);
        }
        const response: any = await this.http.sendRequest(method, `${environment.v4ApiUrl}${path}`, body, { headers });
        return response.data;
    }
    async create(name: string): Promise<void> {
        if (!this.keys || !this.signer) throw new Error("Unlock your enterprise key first.");
        const id = crypto.randomUUID();
        await this.call("post", "/api/secur/organizations", { id, name, rootDid: this.signer.did(), publicKey: this.keys.publicKey }, { _id: id }, "settings");
    }
    async grant(org: any, zelfName: string, did: string, publicKey: string, role: string): Promise<void> {
        if (!this.signer) throw new Error("Vault is locked.");
        await openpgp.readKey({ armoredKey: publicKey });
        const grant = await delegate(this.signer, org._id, did, role, org.membership?.grant);
        await this.call("post", `/api/secur/organizations/${org._id}/members`, { zelfName: zelfName.trim().toLowerCase(), did: did.trim(), publicKey, role, grant }, org, "members");
    }
    async encrypt(org: any, value: unknown): Promise<string> {
        const keys = await Promise.all(org.members.filter((member: any) => member.status === "active").map((member: any) => openpgp.readKey({ armoredKey: member.publicKey })));
        if (!keys.length || !this.keys) throw new Error("No active recipients.");
        const encrypted = await openpgp.encrypt({ message: await openpgp.createMessage({ text: JSON.stringify(value) }), encryptionKeys: keys,
            signingKeys: await openpgp.readPrivateKey({ armoredKey: this.keys.privateKey }), format: "armored" });
        if (typeof encrypted !== "string") throw new Error("Expected an armored message.");
        return encrypted;
    }
    async decrypt(ciphertext: string, publicKey: string): Promise<any> {
        if (!this.keys) throw new Error("Vault is locked.");
        const result = await openpgp.decrypt({ message: await openpgp.readMessage({ armoredMessage: ciphertext }),
            decryptionKeys: await openpgp.readPrivateKey({ armoredKey: this.keys.privateKey }), verificationKeys: await openpgp.readKey({ armoredKey: publicKey }), expectSigned: true, format: "utf8" });
        await Promise.all(result.signatures.map(signature => signature.verified));
        if (typeof result.data !== "string") throw new Error("Expected a text credential.");
        return JSON.parse(result.data);
    }
}
