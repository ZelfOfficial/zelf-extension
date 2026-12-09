/** Local-only, passphrase-encrypted state. Neither private keys nor mail reach Zelf's API. */
const bytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const base64 = (value: Uint8Array): string => {
    let text = "";
    for (let offset = 0; offset < value.length; offset += 8192) text += String.fromCharCode(...value.subarray(offset, offset + 8192));
    return btoa(text);
};
export class EncryptedLocalStore<T> {
    private key: CryptoKey | null = null;
    private writes: Promise<void> = Promise.resolve();
    private salt: Uint8Array<ArrayBuffer> | null = null;
    private generation = 0;
    constructor(private readonly name: string, private readonly storage: Storage = localStorage) {}
    async unlock(passphrase: string, initial: () => Promise<T>): Promise<T> {
        if (passphrase.length < 12) throw new Error("Use at least 12 characters for your local vault password.");
        this.lock(); const generation = this.generation;
        const saved = this.storage.getItem(this.name);
        const envelope = saved ? JSON.parse(saved) : null;
        if (envelope && envelope.version !== 1) throw new Error("Unsupported encrypted vault version.");
        const salt = envelope ? bytes(envelope.salt) : crypto.getRandomValues(new Uint8Array(16));
        const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
        const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" }, material,
            { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        if (generation !== this.generation) throw new Error("Vault was locked.");
        this.key = key; this.salt = salt;
        try {
            if (envelope) {
                const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(envelope.iv), additionalData: new TextEncoder().encode(this.name) }, this.key, bytes(envelope.ciphertext));
                if (generation !== this.generation) throw new Error("Vault was locked.");
                return JSON.parse(new TextDecoder().decode(plain));
            }
            const state = await initial();
            if (generation !== this.generation) throw new Error("Vault was locked.");
            await this.save(state);
            return state;
        } catch (error) { if (generation === this.generation) this.lock(); throw error; }
    }
    async save(state: T): Promise<void> {
        if (!this.key || !this.salt) throw new Error("Vault is locked.");
        const key = this.key, salt = this.salt;
        const snapshot = new TextEncoder().encode(JSON.stringify(state));
        const write = this.writes.catch(() => {}).then(async () => {
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(this.name) }, key, snapshot);
            this.storage.setItem(this.name, JSON.stringify({ version: 1, salt: base64(salt), iv: base64(iv), ciphertext: base64(new Uint8Array(ciphertext)) }));
        });
        this.writes = write;
        await write;
    }
    exportBackup(): string { return this.storage.getItem(this.name) || ""; }
    importBackup(backup: string): void {
        const parsed = JSON.parse(backup);
        if (parsed.version !== 1 || !parsed.salt || !parsed.iv || !parsed.ciphertext || backup.length > 20_000_000) throw new Error("Invalid encrypted backup.");
        // Deliberately require an empty destination so a bad password cannot destroy an existing vault.
        if (this.storage.getItem(this.name)) throw new Error("A local vault already exists. Restore into a new profile.");
        this.storage.setItem(this.name, backup);
    }
    lock(): void { ++this.generation; this.key = null; this.salt = null; }
}
