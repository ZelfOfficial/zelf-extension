import { Injectable } from '@angular/core';
import * as openpgp from 'openpgp';
import PostalMime from 'postal-mime';
import { EncryptedLocalStore } from './encrypted-local-store';
import { JmapClient } from './jmap-client';
import { NostrMail, newNostrSecret } from './nostr-mail';
import { MailDraft, MailItem, MailState, validateDraft } from './mail.types';
import { LocalMailAI } from './local-ai';
@Injectable({ providedIn: 'root' })
export class ZmailService {
    state: MailState | null = null;
    jmap: JmapClient | null = null; nostr: NostrMail | null = null;
    readonly ai = new LocalMailAI();
    private store: EncryptedLocalStore<MailState> | null = null;
    private flushing = false;
    private positions = new Map<string, number>();
    async unlock(profile: string, password: string): Promise<void> {
        if (!/^[a-zA-Z0-9@._-]{1,120}$/.test(profile)) throw new Error('Enter a profile name using letters, numbers, @, dots or dashes.');
        this.lock();
        const store = new EncryptedLocalStore<MailState>(`zelf-zmail:${profile}`); this.store = store;
        const state = await store.unlock(password, async () => {
            const keys = await openpgp.generateKey({ type: 'ecc', curve: 'curve25519', userIDs: [{ name: profile }], format: 'armored' });
            return { version: 1, publicKey: keys.publicKey, privateKey: keys.privateKey, nostrSecret: newNostrSecret(), server: '', token: '', relays: [], mails: [], drafts: [], snippets: [] };
        });
        if (this.store !== store) { store.lock(); return; }
        // A previous process may have exited after sending but before persisting the receipt.
        state.drafts.forEach(draft => { if (draft.status === 'sending') draft.status = 'uncertain'; });
        this.state = state;
        if (state.relays.length) this.nostr = new NostrMail(state.nostrSecret, state.relays);
    }
    async save(): Promise<void> {
        const state = this.requireState();
        if (JSON.stringify(state.drafts).length > 1_000_000) throw new Error('Local drafts are full. Export or remove old drafts first.');
        let size = 0;
        state.mails = state.mails.sort((a,b) => b.date-a.date).slice(0,200).filter(mail => { size += JSON.stringify(mail).length; return size <= 1_500_000; });
        await this.store!.save(state);
    }
    private requireState(): MailState { if (!this.state) throw new Error('Unlock your local mail vault.'); return this.state; }
    private assertCurrent(state: MailState): void { if (this.state !== state) throw new Error('The mail vault was locked.'); }
    async connect(server: string, token: string, relays: string[]): Promise<void> {
        const state = this.requireState();
        const client = server ? new JmapClient(server.trim(), token.trim()) : null;
        const nostr = relays.length ? new NostrMail(state.nostrSecret, relays) : null;
        try { if (client) await client.connect(); this.assertCurrent(state); }
        catch (error) { client?.close(); nostr?.close(); throw error; }
        this.jmap?.close(); this.nostr?.close(); this.jmap = client; this.nostr = nostr;
        state.server = server; state.token = token; state.relays = relays; await this.save();
    }
    async refresh(folder: string, more = false): Promise<void> {
        const state = this.requireState();
        if (!navigator.onLine) return;
        if (!this.jmap && state.server) {
            const client = new JmapClient(state.server, state.token); await client.connect(); this.assertCurrent(state); this.jmap = client;
        }
        const existing = state.mails;
        if (this.jmap) {
            const position = more ? this.positions.get(folder) || 0 : 0;
            const result = await this.jmap.list(folder, position); this.assertCurrent(state);
            this.positions.set(folder, position + result.mails.length);
            // Keep local labels/read/snooze, but refresh server contents.
            if (!more) state.mails = state.mails.filter(mail => mail.id.startsWith('local:') || mail.transport !== 'jmap' || mail.folder !== folder);
            const synced = new Set(result.mails.map(mail => `local:${mail.messageId?.replace(/@zmail\.local$/, '')}`));
            state.mails = state.mails.filter(mail => !synced.has(mail.id));
            for (const mail of result.mails) { const previous = existing.find(item => item.id === mail.id); this.merge({ ...mail, labels: previous?.labels || [], snoozedUntil: previous?.snoozedUntil }); }
        }
        if (this.nostr) {
            const mails = await this.nostr.list(); this.assertCurrent(state);
            for (const mail of mails) if (!state.mails.some(item => item.id === mail.id)) this.merge(mail);
        }
        await this.save();
        if (state.autoLabels) {
            const previous = new Set(existing.map(mail => mail.id));
            for (const mail of state.mails.filter(mail => mail.folder === 'inbox' && !previous.has(mail.id)).slice(0, 5)) await this.open(mail, false);
        }
    }
    private merge(mail: MailItem): void { const state = this.requireState(); state.mails = [mail, ...state.mails.filter(item => item.id !== mail.id)]; }
    newDraft(transport: 'jmap' | 'nostr' = 'jmap'): MailDraft {
        return { id: crypto.randomUUID(), transport, to: '', subject: '', body: '', recipientKey: '', sendAt: Date.now(), status: 'draft' };
    }
    async keepDraft(draft: MailDraft): Promise<void> {
        const state = this.requireState();
        this.assertEditable(draft.id);
        state.drafts = [structuredClone(draft), ...state.drafts.filter(item => item.id !== draft.id)]; await this.save();
    }
    private assertEditable(id: string): void {
        const previous = this.requireState().drafts.find(item => item.id === id);
        if (previous && (['sending', 'sent', 'uncertain'].includes(previous.status) || previous.wraps?.length)) throw new Error('This message has already been submitted. Check its status in the outbox before composing another message.');
    }
    async queue(draft: MailDraft): Promise<void> {
        const state = this.requireState(); this.assertEditable(draft.id);
        validateDraft(draft);
        if (draft.transport === 'nostr' && !this.nostr) throw new Error('Configure a Nostr relay first.');
        if (draft.transport === 'jmap' && !this.state?.server) throw new Error('Connect your mail server first.');
        // Resolve keys before accepting the draft; a bad key must not silently disable encryption.
        if (draft.recipientKey) await openpgp.readKey({ armoredKey: draft.recipientKey });
        this.assertCurrent(state); this.assertEditable(draft.id);
        draft.status = 'queued'; await this.keepDraft(draft); await this.flush();
    }
    private async encrypt(text: string, recipientKey?: string): Promise<string> {
        const state = this.requireState();
        const keys = [await openpgp.readKey({ armoredKey: state.publicKey })];
        if (recipientKey) keys.push(await openpgp.readKey({ armoredKey: recipientKey }));
        const encrypted = await openpgp.encrypt({ message: await openpgp.createMessage({ text }), encryptionKeys: keys, signingKeys: await openpgp.readPrivateKey({ armoredKey: state.privateKey }), format: 'armored' });
        if (typeof encrypted !== 'string') throw new Error('Expected an armored message.');
        return encrypted;
    }
    async flush(): Promise<void> {
        if (this.flushing || !navigator.onLine || !this.state) return;
        this.flushing = true; const state = this.state;
        try {
            for (const draft of state.drafts.filter(item => item.status === 'queued' && item.sendAt <= Date.now())) {
                this.assertCurrent(state);
                if (draft.transport === 'jmap' && !this.jmap) {
                    const client = new JmapClient(state.server, state.token); await client.connect(); this.assertCurrent(state); this.jmap = client;
                }
                draft.status = 'sending'; await this.save();
                try {
                    if (draft.transport === 'nostr') {
                        if (!this.nostr) throw new Error('Configure a Nostr relay first.');
                        draft.wraps ||= this.nostr.prepare(draft); await this.save();
                        await this.nostr.publish(draft.wraps); this.assertCurrent(state);
                    } else {
                        const wireBody = draft.recipientKey ? await this.encrypt(draft.body, draft.recipientKey) : draft.body;
                        this.assertCurrent(state);
                        draft.emailId = await this.jmap!.createOutgoing(draft, wireBody); await this.save();
                        await this.jmap!.submit(draft.emailId); this.assertCurrent(state);
                    }
                    draft.status = 'sent'; draft.error = undefined;
                    this.merge({ id: `local:${draft.id}`, transport: draft.transport, subject: draft.subject, body: draft.body,
                        from: draft.transport === 'jmap' ? this.jmap!.identity.email : this.nostr!.npub, to: draft.to, date: Date.now(), read: true, folder: 'sent', labels: [] });
                    await this.save();
                    if (draft.transport === 'jmap') await this.jmap!.saveSent(draft, await this.encrypt(draft.body));
                } catch (error: any) {
                    this.assertCurrent(state);
                    if (draft.status !== 'sent') draft.status = draft.transport === 'nostr' ? 'queued' : 'uncertain';
                    draft.error = error.message || 'Sending could not be confirmed.'; await this.save();
                    throw error;
                }
            }
        } finally { this.flushing = false; }
    }
    async shareDraft(draft: MailDraft): Promise<void> {
        validateDraft(draft); if (!this.nostr || draft.transport !== 'nostr') throw new Error('Shared drafts use a Nostr recipient.');
        await this.nostr.publish(this.nostr.prepare(draft, true));
    }
    async open(mail: MailItem, markRead = true): Promise<string> {
        const state = this.requireState();
        if (markRead && mail.transport === 'jmap' && !mail.id.startsWith('local:') && this.jmap) await this.jmap.read(mail.id);
        this.assertCurrent(state); if (markRead) mail.read = true;
        let body = mail.body;
        let message: openpgp.Message<string> | undefined;
        let mimeEncrypted = false;
        if (body.includes('-----BEGIN PGP MESSAGE-----')) message = await openpgp.readMessage({ armoredMessage: extractPgp(body)! });
        else if (mail.transport === 'jmap' && mail.blobId && this.jmap && !mail.encrypted) {
            const raw = await this.jmap.raw(mail.blobId); this.assertCurrent(state);
            const parsed = await PostalMime.parse(raw);
            if (/application\/pgp-encrypted/i.test(raw)) {
                const payload = parsed.attachments.find(part => part.mimeType === 'application/octet-stream');
                if (!payload) throw new Error('The encrypted MIME payload is missing.');
                const content = new Uint8Array(payload.content as ArrayBuffer);
                const armor = extractPgp(new TextDecoder().decode(content));
                message = armor ? await openpgp.readMessage({ armoredMessage: armor }) : await openpgp.readMessage({ binaryMessage: content }) as any;
                mimeEncrypted = true;
            }
        }
        if (message) {
            const decrypted = await openpgp.decrypt({ message, decryptionKeys: await openpgp.readPrivateKey({ armoredKey: state.privateKey }), format: 'utf8' });
            this.assertCurrent(state);
            if (typeof decrypted.data !== 'string') throw new Error('Expected a text message.');
            body = decrypted.data;
            if (mimeEncrypted) {
                const parsed = await PostalMime.parse(body);
                body = parsed.text || (parsed.html ? 'This encrypted email contains only HTML. Export it to view in your mail application.' : body);
            }
            mail.body = body; mail.encrypted = true;
        }
        await this.save();
        if (state.autoLabels && !mail.labels.length) {
            const examples = state.mails.filter(item => item.id !== mail.id && item.labels.length).slice(0,30).map(item => ({ text: `${item.subject}\n${item.body}`, label: item.labels[0] }));
            if (examples.length) {
                const suggestion = await this.ai.run('label', { text: `${mail.subject}\n${body}`, examples }); this.assertCurrent(state);
                mail.labels = [suggestion.label]; await this.save();
            }
        }
        return body;
    }
    async move(mail: MailItem, folder: string): Promise<void> {
        const state = this.requireState();
        if (mail.transport === 'jmap' && !mail.id.startsWith('local:')) { if (!this.jmap || !navigator.onLine) throw new Error('Connect to move server mail.'); await this.jmap.move(mail.id, mail.folder, folder); }
        this.assertCurrent(state);
        mail.folder = folder; await this.save();
    }
    backup(): string { return this.store?.exportBackup() || ''; }
    restore(profile: string, text: string): void { new EncryptedLocalStore<MailState>(`zelf-zmail:${profile}`).importBackup(text); }
    lock(): void { this.positions.clear(); this.ai.close(); this.jmap?.close(); this.nostr?.close(); this.jmap = null; this.nostr = null; this.store?.lock(); this.store = null; this.state = null; }
}
export function extractPgp(raw: string): string | null {
    const armor = raw.match(/-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/);
    if (armor) return armor[0];
    // Decode MIME base64 only in explicitly marked MIME parts, never arbitrary HTML.
    for (const part of raw.split(/\r?\n--[^\r\n]+\r?\n/)) {
        const split = part.search(/\r?\n\r?\n/);
        if (split < 0 || !/Content-Transfer-Encoding:\s*base64/i.test(part.slice(0,split))) continue;
        try { const value = atob(part.slice(split).replace(/\s/g,'')); const match = value.match(/-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/); if (match) return match[0]; } catch { /* Another MIME part. */ }
    }
    return null;
}
