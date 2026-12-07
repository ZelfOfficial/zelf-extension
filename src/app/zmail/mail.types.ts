export interface MailItem {
    id: string; transport: 'jmap' | 'nostr'; subject: string; body: string; from: string; to: string;
    date: number; read: boolean; folder: string; labels: string[]; snoozedUntil?: number;
    blobId?: string; messageId?: string; draft?: boolean; encrypted?: boolean;
}
export interface MailDraft {
    id: string; transport: 'jmap' | 'nostr'; to: string; subject: string; body: string;
    recipientKey: string; sendAt: number; status: 'draft' | 'queued' | 'sending' | 'uncertain' | 'sent';
    wraps?: any[]; emailId?: string; error?: string;
}
export interface MailState {
    version: 1; publicKey: string; privateKey: string; nostrSecret: string;
    server: string; token: string; relays: string[]; mails: MailItem[]; drafts: MailDraft[];
    snippets: { name: string; body: string }[]; autoLabels?: boolean;
}
export const cleanHeader = (text: string): string => text.replace(/[\r\n\0]/g, ' ').trim();
export function validateDraft(draft: MailDraft): void {
    if (!draft.to.trim() || !draft.subject.trim() || !draft.body.trim()) throw new Error('Complete recipient, subject and message.');
    if (draft.body.length > 100000 || draft.subject.length > 300) throw new Error('Message is too large.');
    if (/\{\{[^}]+\}\}/.test(draft.body + draft.subject)) throw new Error('Fill in every template placeholder before sending.');
    if (/[\r\n]/.test(draft.to + draft.subject)) throw new Error('Invalid mail header.');
    if (draft.transport === 'jmap' && !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(draft.to)) throw new Error('Enter one valid email address.');
}
const b64utf8 = (text: string): string => { const bytes = new TextEncoder().encode(text); let result = ''; for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(result); };
export function toEml(mail: MailItem): string {
    const body = b64utf8(mail.body).match(/.{1,76}/g)?.join('\r\n') || '';
    return [`From: ${cleanHeader(mail.from)}`, `To: ${cleanHeader(mail.to)}`, `Subject: =?UTF-8?B?${b64utf8(cleanHeader(mail.subject))}?=`,
        `Date: ${new Date(mail.date).toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body, ''].join('\r\n');
}
export function toMbox(mails: MailItem[]): string {
    return mails.map(mail => `From ${cleanHeader(mail.from).replace(/\s/g, '_')} ${new Date(mail.date).toUTCString()}\n${toEml(mail).replace(/\r\n/g,'\n').replace(/^(>*From )/gm, '>$1')}\n`).join('');
}
