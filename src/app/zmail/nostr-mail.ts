import { generateSecretKey, getPublicKey, nip19, SimplePool, verifyEvent, Event } from 'nostr-tools';
import { wrapManyEvents, unwrapEvent } from 'nostr-tools/nip17';
import { MailDraft, MailItem } from './mail.types';
export const newNostrSecret = (): string => [...generateSecretKey()].map(b => b.toString(16).padStart(2, '0')).join('');
export const secretBytes = (secret: string): Uint8Array => {
    if (!/^[0-9a-f]{64}$/i.test(secret)) throw new Error('Invalid local Nostr key.');
    return Uint8Array.from(secret.match(/../g)!, value => parseInt(value, 16));
};
export function publicHex(input: string): string {
    if (/^[0-9a-f]{64}$/i.test(input)) return input.toLowerCase();
    const decoded = nip19.decode(input);
    if (decoded.type !== 'npub') throw new Error('Enter a recipient npub or hexadecimal public key.');
    return decoded.data;
}
export class NostrMail {
    private pool = new SimplePool();
    constructor(private secret: string, readonly relays: string[]) {
        if (!relays.length || relays.length > 5 || relays.some(value => { const url = new URL(value); return url.protocol !== 'wss:' || !!url.username || !!url.password; })) throw new Error('Choose one to five secure Nostr relays.');
    }
    get publicKey(): string { return getPublicKey(secretBytes(this.secret)); }
    get npub(): string { return nip19.npubEncode(this.publicKey); }
    prepare(draft: MailDraft, sharedDraft = false): Event[] {
        return wrapManyEvents(secretBytes(this.secret), [{ publicKey: publicHex(draft.to) }], JSON.stringify({ protocol: 'zelf.zmail', version: 1,
            id: draft.id, subject: draft.subject, body: draft.body, draft: sharedDraft }), draft.subject);
    }
    async publish(events: Event[]): Promise<void> {
        // Keep the exact wraps in the encrypted outbox: a retry has the same IDs.
        for (const event of events) {
            const results = await Promise.allSettled(this.pool.publish(this.relays, event));
            if (!results.some(result => result.status === 'fulfilled')) throw new Error('No relay acknowledged this message. It remains in the outbox.');
        }
    }
    decode(event: Event): MailItem | null {
        if (event.kind !== 1059 || !verifyEvent(event)) return null;
        try {
            const rumor = unwrapEvent(event, secretBytes(this.secret));
            if (rumor.kind !== 14 || !rumor.tags.some(tag => tag[0] === 'p' && (tag[1] === this.publicKey || rumor.pubkey === this.publicKey))) return null;
            const value = JSON.parse(rumor.content);
            if (value.protocol !== 'zelf.zmail' || value.version !== 1 || typeof value.body !== 'string' || value.body.length > 100000 || typeof value.subject !== 'string' || value.subject.length > 300 || typeof value.id !== 'string') return null;
            return { id: `nostr:${rumor.pubkey}:${value.id}`, transport: 'nostr', subject: value.subject, body: value.body, from: nip19.npubEncode(rumor.pubkey),
                to: rumor.tags.filter(tag => tag[0] === 'p').map(tag => nip19.npubEncode(tag[1])).join(', '), date: rumor.created_at * 1000,
                read: false, folder: rumor.pubkey === this.publicKey ? 'sent' : 'inbox', labels: [], draft: value.draft === true, encrypted: true };
        } catch { return null; }
    }
    async list(): Promise<MailItem[]> {
        const events = await this.pool.querySync(this.relays, { kinds: [1059], '#p': [this.publicKey], limit: 200 }, { maxWait: 10000 });
        const unique = new Map<string, MailItem>();
        for (const event of events) { const mail = this.decode(event); if (mail) unique.set(mail.id, mail); }
        return [...unique.values()].sort((a, b) => b.date - a.date);
    }
    close(): void { this.pool.destroy(); this.secret = ''; }
}
