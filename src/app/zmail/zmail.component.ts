import { CommonModule } from '@angular/common';
import { Component, HostListener, OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoModule } from '@jsverse/transloco';
import { parseMailDate } from './mail-date';
import { ZmailService } from './zmail.service';
import { MailDraft, MailItem, toEml, toMbox } from './mail.types';
@Component({ selector: 'zelf-zmail', standalone: true, imports: [CommonModule, FormsModule, TranslocoModule],
    templateUrl: './zmail.component.html', styleUrls: ['./workspace.scss', './zmail.component.scss'] })
export class ZmailComponent implements OnDestroy {
    profile = ''; password = ''; server = ''; token = ''; relays = ''; error = ''; notice = ''; busy = false;
    tab = 'inbox'; search = ''; selected: MailItem | null = null; body = ''; draft: MailDraft | null = null;
    dateText = ''; snoozeText = ''; schedule = ''; snooze = ''; label = ''; snippetName = ''; prompt = ''; progress = 0; aiConsent = false;
    semanticIds: string[] | null = null; suggestedLabel = ''; now = Date.now(); private lastActivity = Date.now();
    private timer = setInterval(() => {
        this.now = Date.now();
        if (this.api.state && this.now - this.lastActivity > 15*60000) { this.lock(); return; }
        if (this.api.state && !this.busy) void this.run(() => this.api.flush());
    }, 30000);
    constructor(public api: ZmailService) {}
    get mails(): MailItem[] {
        const query = this.search.toLowerCase().trim();
        let rows = (this.api.state?.mails || []).filter(mail => this.tab === 'snoozed' ? (mail.snoozedUntil || 0) > this.now : mail.folder === this.tab && !(mail.snoozedUntil && mail.snoozedUntil > this.now));
        if (this.semanticIds) rows = this.semanticIds.flatMap(id => rows.filter(mail => mail.id === id));
        else if (query) rows = rows.filter(mail => [mail.subject,mail.body,mail.from,...mail.labels].join(' ').toLowerCase().includes(query));
        return rows;
    }
    @HostListener('document:click') activity(): void { this.lastActivity = Date.now(); }
    @HostListener('window:online') online(): void { if (this.api.state && !this.busy) void this.run(() => this.api.flush()); }
    @HostListener('document:keydown', ['$event']) keyboard(event: KeyboardEvent): void {
        this.activity();
        if (!this.api.state || this.busy || event.altKey || event.ctrlKey || event.metaKey || (event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
        if (event.key === 'Enter' && this.selected && window.getSelection()?.toString().trim()) {
            const selection = window.getSelection()!;
            if (!(selection.anchorNode?.parentElement?.closest('.mail-body'))) return;
            this.compose(this.selected, selection.toString());
        } else if (event.key === 'c') this.compose();
        else if (event.key === '/') document.getElementById('mail-search')?.focus();
        else if (event.key === 'e' && this.selected) this.move('archive');
        else if (event.key === 'b') { this.tab = 'calendar'; }
        else if (event.key === 'j' || event.key === 'k') { const index = this.mails.findIndex(mail => mail.id === this.selected?.id); const next = this.mails[Math.max(0, Math.min(this.mails.length-1, index + (event.key === 'j' ? 1 : -1)))]; if (next) this.open(next); }
        else return;
        event.preventDefault();
    }
    async run(action: () => Promise<void>): Promise<void> {
        if (this.busy) return; this.busy = true; this.error = ''; this.notice = '';
        try { await action(); } catch (error: any) { this.error = error.message || 'The operation could not be completed.'; }
        finally { this.busy = false; }
    }
    unlock(): void { void this.run(async () => {
        try { await this.api.unlock(this.profile, this.password); } finally { this.password = ''; }
        if (!this.api.state) return;
        this.server = this.api.state.server; this.token = this.api.state.token; this.relays = this.api.state.relays.join('\n');
        this.tab = this.server || this.relays ? 'inbox' : 'settings'; this.activity();
    }); }
    connect(): void { void this.run(async () => { await this.api.connect(this.server, this.token, this.relays.split(/\s+/).filter(Boolean)); this.notice = 'Connected.'; }); }
    refresh(more = false): void { void this.run(() => this.api.refresh(['inbox','sent','archive','trash'].includes(this.tab) ? this.tab : 'inbox', more)); }
    folder(name: string): void { this.tab = name; this.selected = null; this.body = ''; this.semanticIds = null; }
    resolveDate(snooze = false): void { try { if (snooze) this.snooze = parseMailDate(this.snoozeText); else this.schedule = parseMailDate(this.dateText); this.error = ''; } catch (error: any) { this.error = error.message; } }
    compose(mail?: MailItem, quote = this.body): void {
        if (this.draft) { this.tab = 'compose'; return; }
        this.draft = this.api.newDraft(mail?.transport || (this.api.state?.server ? 'jmap' : 'nostr'));
        if (mail) { this.draft.to = mail.from; this.draft.subject = `Re: ${mail.subject}`; this.draft.body = `\n\n> ${quote.replace(/\n/g,'\n> ')}`; }
        this.schedule = ''; this.dateText = ''; if (!mail) this.tab = 'compose';
    }
    open(mail: MailItem): void { void this.run(async () => { const body = await this.api.open(mail); if (!this.api.state) return; this.selected = mail; this.body = body; this.suggestedLabel = ''; }); }
    saveDraft(): void { if (this.draft) void this.run(async () => { await this.api.keepDraft(this.draft!); this.notice = 'Draft saved on this device.'; }); }
    editDraft(draft: MailDraft): void { if (draft.status !== 'draft' && draft.status !== 'queued') return; void this.run(async () => {
        const editable = { ...structuredClone(draft), status: 'draft' as const, wraps: undefined, emailId: undefined };
        await this.api.keepDraft(editable); if (!this.api.state) return; this.draft = editable; this.tab = 'compose';
    }); }
    async send(): Promise<void> { if (this.draft) await this.run(async () => {
        this.draft!.sendAt = this.schedule ? new Date(this.schedule).getTime() : Date.now();
        if (!Number.isFinite(this.draft!.sendAt)) throw new Error('Choose a valid date.');
        const draft = this.draft!;
        try { await this.api.queue(draft); }
        finally { if (this.api.state?.drafts.some(row => row.id === draft.id && row.status !== 'draft')) { this.draft = null; this.tab = 'outbox'; } }
    }); }
    shareDraft(): void { if (this.draft) void this.run(async () => { await this.api.shareDraft(this.draft!); this.notice = 'Encrypted draft shared.'; }); }
    removeDraft(draft: MailDraft): void { void this.run(async () => { this.api.state!.drafts = this.api.state!.drafts.filter(item => item.id !== draft.id); await this.api.save(); }); }
    move(folder: string): void { if (this.selected) void this.run(async () => { await this.api.move(this.selected!, folder); this.selected = null; this.body = ''; }); }
    applySnooze(): void { if (this.selected) void this.run(async () => {
        const until = new Date(this.snooze).getTime(); if (!Number.isFinite(until) || until <= Date.now()) throw new Error('Choose a future date.');
        this.selected!.snoozedUntil = until; await this.api.save(); this.selected = null; this.body = '';
    }); }
    addLabel(value = this.label): void { if (this.selected && value.trim()) void this.run(async () => {
        this.selected!.labels = [...new Set([...this.selected!.labels,value.trim().slice(0,40)])]; await this.api.save(); this.label = ''; this.suggestedLabel = '';
    }); }
    saveSnippet(): void { if (this.draft && this.snippetName.trim()) void this.run(async () => {
        this.api.state!.snippets.push({ name: this.snippetName.trim().slice(0,60), body: this.draft!.body }); await this.api.save(); this.snippetName = '';
    }); }
    useSnippet(body: string): void { if (this.draft) this.draft.body = body; }
    savePreferences(): void { void this.run(() => this.api.save()); }
    downloadModel(model: string): void { if (this.aiConsent) void this.run(async () => { this.progress = 0; await this.api.ai.run('download', { model }, progress => this.progress = progress); this.notice = 'Model downloaded and verified.'; }); }
    removeModel(model: string): void { void this.run(async () => { await this.api.ai.run('remove', { model }); this.notice = 'Model removed from this browser.'; }); }
    semanticSearch(): void { void this.run(async () => {
        const rows = (this.api.state?.mails || []).filter(mail => mail.folder === this.tab).slice(0,100);
        const ranked = await this.api.ai.run('search', { query: this.search, texts: rows.map(mail => `${mail.subject}\n${mail.body}`) });
        this.semanticIds = ranked.map((r: any) => rows[r.index].id);
    }); }
    suggestLabel(): void { if (this.selected) void this.run(async () => {
        const examples = this.api.state!.mails.filter(mail => mail.labels.length && mail.id !== this.selected!.id).slice(0,30).map(mail => ({ text: `${mail.subject}\n${mail.body}`, label: mail.labels[0] }));
        const result = await this.api.ai.run('label', { text: `${this.selected!.subject}\n${this.body}`, examples }); this.suggestedLabel = result.label;
    }); }
    composeAI(): void { if (this.draft) void this.run(async () => {
        const result = await this.api.ai.run('compose', { prompt: this.prompt });
        const generated = result?.[0]?.generated_text;
        this.draft!.body = Array.isArray(generated) ? generated[generated.length-1]?.content || '' : String(generated || '');
    }); }
    exportMail(): void { if (this.selected) void this.run(async () => {
        const mail = this.selected!;
        const text = mail.transport === 'jmap' && mail.blobId && this.api.jmap ? await this.api.jmap.raw(mail.blobId) : toEml({ ...mail, body: this.body });
        this.download('message.eml', text, 'message/rfc822');
    }); }
    exportMbox(): void { this.download('zmail-cached.mbox', toMbox(this.api.state?.mails || []), 'application/mbox'); }
    exportKey(): void { this.download('zmail-public-key.asc', this.api.state?.publicKey || '', 'application/pgp-keys'); }
    backup(): void { this.download(`zmail-${this.profile}-encrypted.json`, this.api.backup(), 'application/json'); }
    restore(event: Event): void { const file = (event.target as HTMLInputElement).files?.[0]; if (file) void this.run(async () => { this.api.restore(this.profile, await file.text()); this.notice = 'Backup imported. Unlock with its original profile name and password.'; }); }
    calendar(): void {
        const date = new Date(this.schedule); if (!Number.isFinite(date.getTime())) { this.error = 'Choose a date and time.'; return; }
        const escape = (text: string) => text.replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n');
        const stamp = (d: Date) => d.toISOString().replace(/[-:]/g,'').replace(/\.\d+Z/,'Z');
        this.download('zmail-event.ics', ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Zelf//zMail//EN','BEGIN:VEVENT',`UID:${crypto.randomUUID()}@zmail.local`,`DTSTAMP:${stamp(new Date())}`,`DTSTART:${stamp(date)}`,`DTEND:${stamp(new Date(+date+3600000))}`,`SUMMARY:${escape(this.selected?.subject || 'zMail')}`,'END:VEVENT','END:VCALENDAR',''].join('\r\n'), 'text/calendar');
    }
    private download(name: string, text: string, type: string): void { const url = URL.createObjectURL(new Blob([text], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000); }
    lock(): void { this.api.lock(); this.password = ''; this.token = ''; this.body = ''; this.selected = null; this.draft = null; this.prompt = ''; this.semanticIds = null; this.error = ''; this.notice = ''; }
    ngOnDestroy(): void { clearInterval(this.timer); this.lock(); }
}
