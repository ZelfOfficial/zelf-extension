const withoutWww = (hostname: string): string => hostname.toLowerCase().replace(/^www\./, "");

function hostnameOf(value: string): string {
    const url = /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`;

    try {
        return withoutWww(new URL(url).hostname);
    } catch {
        return "";
    }
}

/**
 * True when a saved website belongs to the host the user is visiting: the same host or one of its subdomains.
 * The saved value can be a URL, a bare domain or free text that contains either of them.
 */
export function matchesWebsite(savedWebsite: string | undefined, hostname: string): boolean {
    const site = withoutWww(hostname);

    if (!savedWebsite || !site) return false;

    return savedWebsite
        .split(/[\s,;|]+/)
        .filter(Boolean)
        .map(hostnameOf)
        .some((saved) => saved === site || saved.endsWith(`.${site}`));
}
