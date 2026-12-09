import { EncryptedLocalStore } from './encrypted-local-store';
import { NostrMail, newNostrSecret } from './nostr-mail';
import { JmapClient } from './jmap-client';
import { validateDraft, toEml, MailDraft } from './mail.types';
import * as ucans from '@ucans/ucans';
import { invocation, delegate, capability } from './capabilities';
import PostalMime from 'postal-mime';

const draft = (): MailDraft => ({ id: crypto.randomUUID(), transport: 'jmap', to: 'recipient@example.com', subject: 'Prueba á', body: 'Mensaje privado 📨', recipientKey: '', sendAt: Date.now(), status: 'draft' });
describe('zMail private local state', () => {
    let key: string;
    beforeEach(() => { key = `zmail-test-${crypto.randomUUID()}`; });
    afterEach(() => { localStorage.removeItem(key); localStorage.removeItem(`${key}-restored`); });
    it('encrypts keys and messages and requires the correct password to reopen', async () => {
        const store = new EncryptedLocalStore<any>(key);
        await store.unlock('local-test-password', async () => ({ secret: 'only-on-this-device', mails: ['private-mail-content'] }));
        const ciphertext = store.exportBackup();
        expect(ciphertext).not.toContain('only-on-this-device'); expect(ciphertext).not.toContain('private-mail-content');
        store.lock(); await expectAsync(store.save({})).toBeRejected();
        await expectAsync(store.unlock('wrong-local-password', async () => ({}))).toBeRejected();
        expect((await store.unlock('local-test-password', async () => ({}))).secret).toBe('only-on-this-device');
    });
    it('rejects tampered ciphertext and does not overwrite an existing backup', async () => {
        const store = new EncryptedLocalStore<any>(key);
        await store.unlock('local-test-password', async () => ({ value: 1 }));
        expect(() => store.importBackup(store.exportBackup())).toThrow();
        const parsed = JSON.parse(store.exportBackup()); parsed.ciphertext = (parsed.ciphertext[0] === 'A' ? 'B' : 'A') + parsed.ciphertext.slice(1);
        localStorage.setItem(key, JSON.stringify(parsed));
        await expectAsync(store.unlock('local-test-password', async () => ({}))).toBeRejected();
    });
    it('serializes concurrent saves so the last draft is preserved', async () => {
        const store = new EncryptedLocalStore<any>(key);
        await store.unlock('local-test-password', async () => ({ n: 0 }));
        await Promise.all(Array.from({ length: 10 }, (_,n) => store.save({ n })));
        store.lock(); expect((await store.unlock('local-test-password', async () => ({}))).n).toBe(9);
    });
    it('restores the same profile on a fresh device without exposing plaintext', async () => {
        const store = new EncryptedLocalStore<any>(key); await store.unlock('local-test-password', async () => ({ value: 'restore-me' }));
        const backup = store.exportBackup(); store.lock(); localStorage.removeItem(key);
        const restored = new EncryptedLocalStore<any>(key); restored.importBackup(backup);
        expect((await restored.unlock('local-test-password', async () => ({}))).value).toBe('restore-me');
    });
});
describe('zMail encrypted Nostr transport', () => {
    it('uses real encrypted gift wraps readable only by sender and recipient', () => {
        const sender = new NostrMail(newNostrSecret(), ['wss://relay.example.com']);
        const recipient = new NostrMail(newNostrSecret(), ['wss://relay.example.com']);
        const stranger = new NostrMail(newNostrSecret(), ['wss://relay.example.com']);
        try {
            const value = { ...draft(), transport: 'nostr' as const, to: recipient.npub };
            const events = sender.prepare(value);
            expect(JSON.stringify(events)).not.toContain(value.body);
            expect(events.map(event => recipient.decode(event)).filter(Boolean)[0]?.body).toBe(value.body);
            expect(events.map(event => sender.decode(event)).filter(Boolean)[0]?.body).toBe(value.body);
            expect(events.map(event => stranger.decode(event)).filter(Boolean)).toEqual([]);
            expect(recipient.decode({ ...events[1], content: events[1].content + 'tampered' })).toBeNull();
        } finally { sender.close(); recipient.close(); stranger.close(); }
    });
    it('marks shared drafts inside the encrypted payload', () => {
        const sender = new NostrMail(newNostrSecret(), ['wss://relay.example.com']); const recipient = new NostrMail(newNostrSecret(), ['wss://relay.example.com']);
        try { expect(sender.prepare({ ...draft(), transport:'nostr', to:recipient.npub },true).map(e => recipient.decode(e)).find(Boolean)?.draft).toBeTrue(); }
        finally { sender.close(); recipient.close(); }
    });
    it('rejects insecure or credential-bearing relay URLs', () => {
        expect(() => new NostrMail(newNostrSecret(), ['ws://relay.example.com'])).toThrow();
        expect(() => new NostrMail(newNostrSecret(), ['wss://user:pass@relay.example.com'])).toThrow();
    });
});
describe('zMail JMAP credential containment', () => {
    it('rejects insecure server URLs before any network call', () => { expect(() => new JmapClient('http://mail.example.com','secret')).toThrow(); });
    it('never forwards a bearer token to a foreign apiUrl', async () => {
        const fetcher = jasmine.createSpy('fetch').and.resolveTo(new Response(JSON.stringify({ apiUrl:'https://attacker.example/jmap', primaryAccounts:{} }), { status:200 }));
        const client = new JmapClient('https://mail.example.com','personal-test-token',fetcher);
        await expectAsync(client.connect()).toBeRejectedWithError('Mail server returned an untrusted endpoint.');
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(fetcher.calls.first().args[0]).toBe('https://mail.example.com/.well-known/jmap');
        expect(fetcher.calls.first().args[1].redirect).toBe('error');
    });
});
describe('zMail composition and export', () => {
    it('blocks unfilled template placeholders and header injection', () => {
        expect(() => validateDraft({ ...draft(), body: 'Hello {{name}}' })).toThrow();
        expect(() => validateDraft({ ...draft(), subject: 'Hello\r\nBcc: evil@example.com' })).toThrow();
        expect(() => validateDraft(draft())).not.toThrow();
    });
    it('exports Unicode and a long message as a valid MIME email', async () => {
        const body = 'Mensaje privado 📨\n'.repeat(10000);
        const eml = toEml({ id:'1',transport:'jmap',from:'me@example.com',to:'you@example.com',subject:'Prueba á 📨',body,date:Date.now(),read:true,folder:'inbox',labels:[] });
        const parsed = await PostalMime.parse(eml);
        expect(parsed.subject).toBe('Prueba á 📨'); expect(parsed.text?.trim()).toBe(body.trim());
    });
});
describe('Enterprise UCAN client cryptography', () => {
    it('creates an attenuated delegation and a request-bound invocation recognized by the verifier', async () => {
        const root = await ucans.EdKeypair.create(), member = await ucans.EdKeypair.create();
        const grant = await delegate(root,'org-1',member.did(),'member');
        const encoded = await invocation(member,'did:web:v4.zelf.world','org-1','vault-read','GET','/api/secur/organizations/org-1/vault',{},grant);
        const result = await ucans.verify(encoded,{ audience:'did:web:v4.zelf.world', requiredCapabilities:[{ rootIssuer:root.did(), capability:capability('org-1','vault-read') }] });
        expect(result.ok).toBeTrue();
        const denied = await ucans.verify(encoded,{ audience:'did:web:v4.zelf.world', requiredCapabilities:[{ rootIssuer:root.did(), capability:capability('org-1','members') }] });
        expect(denied.ok).toBeFalse();
        expect((await ucans.validate(encoded)).payload.fct?.[0]['requestHash']).toMatch(/^[a-f0-9]{64}$/);
    });
});

import { signCheckpoint, grantDigest, verifyDecentralizedPermission } from './decentralized-permissions';
describe('Client-only corporate permission prototype', () => {
    it('accepts a fresh root checkpoint, rejects revoked and older revisions', async () => {
        const root = await ucans.EdKeypair.create(), member = await ucans.EdKeypair.create();
        const grant = await delegate(root,'org-1',member.did(),'member');
        const token = await invocation(member,'did:web:mail.example','org-1','read','GET','/mail',{},grant);
        const checkpoint = await signCheckpoint(root,{ organization:'org-1',revision:4,active:[{did:member.did(),grantHash:await grantDigest(grant)}] });
        expect(await verifyDecentralizedPermission(token,checkpoint,root.did(),'org-1','did:web:mail.example','read',4)).toBe(4);
        await expectAsync(verifyDecentralizedPermission(token,checkpoint,root.did(),'org-1','did:web:mail.example','read',5)).toBeRejected();
        const revoked = await signCheckpoint(root,{ organization:'org-1',revision:5,active:[] });
        await expectAsync(verifyDecentralizedPermission(token,revoked,root.did(),'org-1','did:web:mail.example','read',4)).toBeRejected();
    });
});

import { ZmailService } from './zmail.service';
describe('zMail outbox recovery', () => {
    let api: ZmailService, profile: string;
    beforeEach(async () => { profile = `qa-${crypto.randomUUID()}`; api = new ZmailService(); await api.unlock(profile,'local-test-password'); api.state!.server = 'https://mail.example.com'; });
    afterEach(() => { api.lock(); localStorage.removeItem(`zelf-zmail:${profile}`); });
    it('cannot submit or overwrite a message whose previous delivery is uncertain', async () => {
        const value = draft(); api.state!.drafts.push({ ...value, status:'uncertain' });
        await expectAsync(api.queue(value)).toBeRejectedWithError(/already been submitted/);
        await expectAsync(api.keepDraft(value)).toBeRejectedWithError(/already been submitted/);
        expect(api.state!.drafts[0].status).toBe('uncertain');
    });
    it('pauses a queued message before it can be edited', async () => {
        const value = draft(); api.state!.drafts.push({ ...value, status:'queued' });
        await api.keepDraft(value); expect(api.state!.drafts[0].status).toBe('draft');
    });
    it('opens and moves a locally retained sent copy without a nonexistent server ID', async () => {
        const mail = {id:'local:message',transport:'jmap' as const,from:'me@example.com',to:'you@example.com',subject:'Local copy',body:'Preserved copy',date:Date.now(),read:false,folder:'sent',labels:[]};
        expect(await api.open(mail)).toBe('Preserved copy');
        await api.move(mail,'archive'); expect(mail.folder).toBe('archive');
    });
    it('does not revive a vault locked while its keys are being derived', async () => {
        const unlocking = api.unlock(profile,'local-test-password'); api.lock(); await expectAsync(unlocking).toBeRejectedWithError('Vault was locked.');
        expect(api.state).toBeNull();
    });
});

import { parseMailDate } from './mail-date';
describe('Local natural language dates', () => {
    it('resolves Spanish and English dates to a reviewable local time', () => {
        const reference = new Date(2026,11,6,8,0);
        expect(parseMailDate('tomorrow at 10 am',reference)).toBe('2026-12-07T10:00');
        expect(parseMailDate('mañana a las 10',reference)).toBe('2026-12-07T10:00');
        expect(() => parseMailDate('no date here',reference)).toThrow();
    });
});
