import { Router } from "@angular/router";

import { SessionErrorComponent } from "./session-error.component";

describe("SessionErrorComponent", () => {
    it("starts the app again on «Try again», so the session is created from scratch", () => {
        const component = new SessionErrorComponent({} as Router);
        const restart = spyOn(component, "restartApp");

        component.tryAgain();

        expect(restart).toHaveBeenCalledTimes(1);
    });
});
