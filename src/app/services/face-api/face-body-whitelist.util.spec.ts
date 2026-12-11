import { newImportId } from "../../utils/import-id.util";
import { pickFaceWhitelistedBody } from "./face-body-whitelist.util";

describe("face-body-whitelist.util", () => {
    const importId = newImportId();

    it("keeps the fields an import needs in both store routes (#209)", () => {
        expect(
            pickFaceWhitelistedBody("store-passwords-bulk", { faceBase64: "face", passwords: [], allowPlanOverflow: true, importId })
        ).toEqual({ faceBase64: "face", passwords: [], allowPlanOverflow: true, importId });

        const zotp = { faceBase64: "face", username: "qa", setupKey: "JBSWY3DPEHPK3PXP", issuer: "GitHub", importId };
        expect(pickFaceWhitelistedBody("store-zotp", zotp)).toEqual(zotp);

        expect(pickFaceWhitelistedBody("store-password", { faceBase64: "face", allowPlanOverflow: true })).toEqual({
            faceBase64: "face",
            allowPlanOverflow: true,
        });
    });

    it("drops the importId from any other face action", () => {
        expect(pickFaceWhitelistedBody("retrieve", { faceBase64: "face", zelfProof: "proof", importId })).toEqual({
            faceBase64: "face",
            zelfProof: "proof",
        });
        expect(pickFaceWhitelistedBody("store-password", { faceBase64: "face", importId })).toEqual({ faceBase64: "face" });
    });
});
