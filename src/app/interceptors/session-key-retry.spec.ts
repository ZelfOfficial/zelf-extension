import { isEncryptionKeyMismatch, sendWithSessionKeyRetry } from "./session-key-retry";

describe("session key retry", () => {
    it("recognizes only the encryption key 412", () => {
        expect(isEncryptionKeyMismatch({ status: 412, error: { message: "encryption_key_didnt_match" } })).toBeTrue();
        expect(isEncryptionKeyMismatch({ status: 412, error: { message: "other" } })).toBeFalse();
        expect(isEncryptionKeyMismatch({ status: 403, error: { message: "encryption_key_didnt_match" } })).toBeFalse();
    });

    it("repeats the same attempt once after a key mismatch and not after any other error", async () => {
        const mismatch = { status: 412, error: { message: "encryption_key_didnt_match" } };
        let calls = 0;
        const result = await sendWithSessionKeyRetry(async () => {
            calls += 1;
            if (calls === 1) throw mismatch;

            return "stored";
        });

        expect(result).toBe("stored");
        expect(calls).toBe(2);

        const other = jasmine.createSpy("attempt").and.rejectWith({ status: 500 });
        await expectAsync(sendWithSessionKeyRetry(other)).toBeRejected();
        expect(other).toHaveBeenCalledTimes(1);
    });
});
