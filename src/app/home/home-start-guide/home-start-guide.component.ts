import { NgFor, NgIf, NgTemplateOutlet } from "@angular/common";
import { Component, EventEmitter, Input, Output } from "@angular/core";
import { RouterLink } from "@angular/router";
import { TranslocoModule } from "@jsverse/transloco";

import { StartGuideState, StartGuideStepView } from "./start-guide";

const RING_RADIUS = 22.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * «Empieza aquí» (#150), like the chosen row of the «Zelf Steps» frame and the apps:
 * n/4 ring, title with a button to fold it, and the four steps on a rail with checks.
 * Done steps are cards; pending ones are dimmed. Tapping a step goes to do it.
 */
@Component({
    imports: [NgFor, NgIf, NgTemplateOutlet, RouterLink, TranslocoModule],
    selector: "home-start-guide",
    styleUrls: ["./home-start-guide.component.scss"],
    templateUrl: "./home-start-guide.component.html",
})
export class HomeStartGuideComponent {
    @Input({ required: true }) state!: StartGuideState;
    @Output() readonly toggle = new EventEmitter<void>();

    readonly ringRadius = RING_RADIUS;
    readonly ringCircumference = RING_CIRCUMFERENCE;

    get ringOffset(): number {
        const total = this.state?.total || 0;
        const ratio = total > 0 ? Math.min(1, Math.max(0, (this.state?.completed || 0) / total)) : 0;

        return RING_CIRCUMFERENCE * (1 - ratio);
    }

    trackById(_index: number, step: StartGuideStepView): string {
        return step.id;
    }

    onToggle(): void {
        this.toggle.emit();
    }
}
