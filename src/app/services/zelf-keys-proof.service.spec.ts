import { ZelfKeysProofService } from './zelf-keys-proof.service';
describe('Imported password authorization', () => {
    it('rechecks plan access even when a previously unlocked proof is cached', async () => {
        const api = { getProof: jasmine.createSpy().and.rejectWith({ status:403,code:'ERR_IMPORTED_PASSWORD_LOCKED' }) };
        const cache = { patchCachedItem:jasmine.createSpy() };
        const service = new ZelfKeysProofService(cache as any,api as any);
        await expectAsync(service.ensureProof({ id:'import_known',imported:true,zelfProof:'old-cached-proof' },{keysCategory:'passwords'})).toBeRejected();
        expect(api.getProof).toHaveBeenCalledWith('import_known'); expect(cache.patchCachedItem).not.toHaveBeenCalled();
    });
    it('preserves existing non-imported offline proof behavior', async () => {
        const api = { getProof:jasmine.createSpy() };
        const service = new ZelfKeysProofService({} as any,api as any);
        const item = { id:'legacy',zelfProof:'offline-proof' };
        expect(await service.ensureProof(item)).toBe(item); expect(api.getProof).not.toHaveBeenCalled();
    });
});
