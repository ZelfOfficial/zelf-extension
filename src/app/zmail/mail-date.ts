import { en, es } from 'chrono-node';
/** Local, deterministic scheduling. Always present the resolved local time for review. */
export function parseMailDate(input: string, reference = new Date()): string {
    const matches = [...es.casual.parse(input, reference, { forwardDate: true }), ...en.casual.parse(input, reference, { forwardDate: true })];
    // Prefer the parser that understands the full phrase, not another language's
    // partial match of only the clock time.
    const date = matches.sort((a,b) => b.text.length - a.text.length)[0]?.start.date();
    if (!date || +date <= +reference) throw new Error('Enter a future date, for example “tomorrow at 10 am” or “mañana a las 10”.');
    const local = new Date(+date - date.getTimezoneOffset()*60000);
    return local.toISOString().slice(0,16);
}
