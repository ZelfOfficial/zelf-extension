import { MailDraft, MailItem } from './mail.types';
const CORE = 'urn:ietf:params:jmap:core', MAIL = 'urn:ietf:params:jmap:mail', SUBMISSION = 'urn:ietf:params:jmap:submission';
/** Account-scoped requests only. Never send a bearer token to an origin advertised by an untrusted Session. */
export class JmapClient {
    session: any; accountId = ''; mailboxes: any[] = []; identity: any;
    constructor(readonly server: string, private token: string, private fetcher: typeof fetch = fetch) {
        const url = new URL(server);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Use an HTTPS mail server address.');
    }
    private trusted(url: string): string {
        const parsed = new URL(url, this.server);
        if (parsed.origin !== new URL(this.server).origin || parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Mail server returned an untrusted endpoint.');
        return parsed.href;
    }
    private async request(url: string, body?: unknown): Promise<any> {
        const result = await this.fetcher(this.trusted(url), { method: body ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
            headers: { Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
        if (!result.ok) throw new Error(`Mail server rejected the request (${result.status}).`);
        return result.json();
    }
    async connect(): Promise<void> {
        try { this.session = await this.request(new URL('/.well-known/jmap', this.server).href); }
        catch {
            // Stalwart redirects discovery to this standard endpoint. Browser
            // manual redirects conceal Location; try the known SAME-origin path
            // without ever forwarding the credential through a redirect.
            this.session = await this.request(new URL('/jmap/session', this.server).href);
        }
        this.trusted(this.session.apiUrl);
        this.accountId = this.session.primaryAccounts?.[MAIL];
        if (!this.accountId || !this.session.capabilities?.[MAIL]) throw new Error('This account does not support JMAP Mail.');
        this.mailboxes = (await this.call('Mailbox/get', {})).list;
        this.identity = (await this.call('Identity/get', {}, true)).list?.find((identity: any) => identity.email);
        if (!this.identity) throw new Error('No sending identity is configured.');
    }
    private async call(method: string, args: any, submission = false): Promise<any> {
        const result = await this.request(this.session.apiUrl, { using: [CORE, MAIL, ...(submission ? [SUBMISSION] : [])], methodCalls: [[method, { accountId: this.accountId, ...args }, 'm']] });
        const response = result.methodResponses?.find((row: any[]) => row[2] === 'm');
        if (!response || response[0] !== method) throw new Error(`Mail operation failed: ${response?.[1]?.type || 'invalid response'}`);
        return response[1];
    }
    private async mailbox(role: string): Promise<string> {
        const id = this.mailboxes.find(row => row.role === role)?.id;
        if (id) return id;
        if (!['archive','sent','drafts','trash'].includes(role)) throw new Error(`The ${role} mailbox is not configured.`);
        const result = await this.call('Mailbox/set', { create: { folder: { name: role[0].toUpperCase() + role.slice(1), role } } });
        const created = result.created?.folder;
        if (!created?.id) throw new Error(`The ${role} mailbox could not be created.`);
        this.mailboxes.push({ ...created, role }); return created.id;
    }
    async list(folder = 'inbox', position = 0): Promise<{ mails: MailItem[]; more: boolean }> {
        const query = await this.call('Email/query', { filter: { inMailbox: await this.mailbox(folder) }, sort: [{ property: 'receivedAt', isAscending: false }], position, limit: 50 });
        if (!query.ids.length) return { mails: [], more: false };
        const result = await this.call('Email/get', { ids: query.ids, properties: ['id','blobId','messageId','subject','from','to','receivedAt','keywords','textBody','bodyValues','preview'], fetchTextBodyValues: true, maxBodyValueBytes: 100000 });
        return { more: query.ids.length === 50, mails: result.list.map((row: any) => ({ id: row.id, transport: 'jmap', blobId: row.blobId, messageId: row.messageId?.[0],
            subject: row.subject || '', body: row.textBody?.map((part: any) => row.bodyValues?.[part.partId]?.value || '').join('\n') || row.preview || '',
            from: row.from?.[0]?.email || '', to: row.to?.map((r: any) => r.email).join(', ') || '', date: Date.parse(row.receivedAt),
            read: !!row.keywords?.$seen, folder, labels: [] })) };
    }
    async read(id: string): Promise<void> { await this.update(id, { 'keywords/$seen': true }); }
    async move(id: string, from: string, to: string): Promise<void> { await this.update(id, { [`mailboxIds/${await this.mailbox(from)}`]: null, [`mailboxIds/${await this.mailbox(to)}`]: true }); }
    private async update(id: string, patch: any): Promise<void> {
        const result = await this.call('Email/set', { update: { [id]: patch } });
        if (result.notUpdated?.[id] || !Object.prototype.hasOwnProperty.call(result.updated || {}, id)) throw new Error('The mail could not be updated.');
    }
    async createOutgoing(draft: MailDraft, wireBody: string): Promise<string> {
        const response = await this.call('Email/set', { create: { message: {
            mailboxIds: { [await this.mailbox('drafts')]: true }, keywords: { $draft: true, $seen: true }, messageId: [`${draft.id}@zmail.local`],
            from: [{ email: this.identity.email }], to: [{ email: draft.to }], subject: draft.subject,
            textBody: [{ partId: 'body', type: 'text/plain' }], bodyValues: { body: { value: wireBody } },
        } } });
        if (!response.created?.message?.id) throw new Error('The server could not prepare this email.');
        return response.created.message.id;
    }
    async submit(emailId: string): Promise<void> {
        const result = await this.call('EmailSubmission/set', { create: { send: { emailId, identityId: this.identity.id } }, onSuccessDestroyEmail: ['#send'] }, true);
        if (!result.created?.send) throw new Error('The server did not confirm sending. Review the outbox before retrying.');
    }
    async saveSent(draft: MailDraft, encryptedCopy: string): Promise<void> {
        const result = await this.call('Email/set', { create: { sent: { mailboxIds: { [await this.mailbox('sent')]: true }, keywords: { $seen: true },
            from: [{ email: this.identity.email }], to: [{ email: draft.to }], subject: draft.subject, messageId: [`${draft.id}@zmail.local`],
            textBody: [{ partId: 'body', type: 'text/plain' }], bodyValues: { body: { value: encryptedCopy } },
        } } });
        if (!result.created?.sent) throw new Error('Sent successfully; encrypted sent copy could not be saved on the server. A local copy remains.');
    }
    async raw(blobId: string): Promise<string> {
        const template = this.session.downloadUrl;
        const url = template.replace('{accountId}', encodeURIComponent(this.accountId)).replace('{blobId}', encodeURIComponent(blobId)).replace('{name}', 'message.eml').replace('{type}', 'message/rfc822');
        const result = await this.fetcher(this.trusted(url), { headers: { Authorization: `Bearer ${this.token}` }, redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30000) });
        if (!result.ok) throw new Error('Could not export the message.');
        const limit = 10 * 1024 * 1024;
        if (Number(result.headers.get('content-length')) > limit) { await result.body?.cancel(); throw new Error('This message exceeds the 10 MB local viewing limit.'); }
        const reader = result.body?.getReader(); if (!reader) throw new Error('The message body is unavailable.');
        const chunks: Uint8Array[] = []; let size = 0;
        try {
            while (true) {
                const { done, value } = await reader.read(); if (done) break;
                size += value.byteLength;
                if (size > limit) throw new Error('This message exceeds the 10 MB local viewing limit.');
                chunks.push(value);
            }
        } finally { await reader.cancel(); }
        const bytes = new Uint8Array(size); let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        return new TextDecoder().decode(bytes);
    }
    close(): void { this.token = ''; this.session = null; }
}
