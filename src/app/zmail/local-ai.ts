export class LocalMailAI {
    private worker: Worker | null = null;
    private sequence = 0;
    private pending: { resolve: (value: any) => void; reject: (reason: Error) => void; progress?: (value: number) => void } | null = null;
    async run(action: string, data: Record<string, unknown>, progress?: (value: number) => void): Promise<any> {
        if (this.pending) throw new Error('Wait for the current local AI operation.');
        if (!this.worker) {
            this.worker = new Worker(new URL('zmail-ai.js', document.baseURI));
            this.worker.onmessage = ({ data }) => {
                if (data.requestId !== this.sequence) return;
                if (data.progress !== undefined) { this.pending?.progress?.(data.progress); return; }
                const pending = this.pending; this.pending = null;
                if (data.error) pending?.reject(new Error(data.error)); else pending?.resolve(data.result);
            };
            this.worker.onerror = () => { this.close(); };
        }
        return new Promise((resolve, reject) => { this.pending = { resolve, reject, progress }; this.worker!.postMessage({ action, ...data, requestId: ++this.sequence }); });
    }
    close(): void { this.worker?.terminate(); this.worker = null; this.pending?.reject(new Error('Local AI stopped.')); this.pending = null; }
}
