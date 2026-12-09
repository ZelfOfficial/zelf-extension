import { TestBed, ComponentFixture } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { TranslocoTestingModule } from 'app/testing/transloco-testing.module';
import { ZmailComponent } from './zmail.component';
import { ZmailService } from './zmail.service';

describe('zMail user flows', () => {
    let fixture: ComponentFixture<ZmailComponent>, api: ZmailService, profile: string;
    beforeEach(async () => {
        await TestBed.configureTestingModule({imports:[ZmailComponent,TranslocoTestingModule]}).compileComponents();
        TestBed.inject(TranslocoService).setTranslation({mail:{compose:'Compose',send:'Send'},enterprise:{unlock:'Unlock'}},'en');
        fixture=TestBed.createComponent(ZmailComponent); api=fixture.componentInstance.api; profile=`qa-${crypto.randomUUID()}`;
        clearInterval((fixture.componentInstance as any).timer);
        TestBed.inject(TranslocoService).setActiveLang('en');
        fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    });
    afterEach(() => { fixture.destroy(); localStorage.removeItem(`zelf-zmail:${profile}`); });
    it('keeps the vault locked until a sufficiently long password is supplied', () => {
        expect(fixture.nativeElement.querySelector('input[type="password"]')).toBeTruthy();
        expect(fixture.nativeElement.querySelector('form button').disabled).toBeTrue();
        expect(fixture.nativeElement.querySelector('.mail-layout')).toBeNull();
    });
    it('keeps the original email visible while preparing a quoted reply', async () => {
        await api.unlock(profile,'local-test-password');
        const mail={id:'local:qa',transport:'jmap' as const,subject:'Original',body:'Read while replying',from:'someone@example.com',to:'me@example.com',date:Date.now(),folder:'inbox',read:true,labels:[]};
        api.state!.mails=[mail]; const component=fixture.componentInstance; component.selected=mail;component.body=mail.body;
        component.compose(mail,'selected quote'); fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.message-reader').textContent).toContain('Read while replying');
        expect(fixture.nativeElement.querySelector('textarea[name="body"]').value).toContain('> selected quote');
        expect(component.tab).toBe('inbox');
    });
    it('moves an unconfirmed submission into the outbox and clears the editor', async () => {
        await api.unlock(profile,'local-test-password');api.state!.server='https://mail.example.com';
        const value={...api.newDraft(),to:'recipient@example.com',subject:'Outbox',body:'Example'};
        api.state!.drafts=[{...value,status:'uncertain'}];const component=fixture.componentInstance;component.draft=value;
        await component.send(); await fixture.whenStable();fixture.detectChanges();
        expect(component.draft).toBeNull();expect(component.tab).toBe('outbox');
        expect(component.error).toContain('already been submitted');
        expect(fixture.nativeElement.querySelector('textarea[name="body"]')).toBeNull();
    });
});
