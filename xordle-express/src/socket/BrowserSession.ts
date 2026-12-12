import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';

export interface BrowserSessionOptions {
    origins: ReadonlySet<string>;
    secure: boolean;
}

// Sessions and rooms share an in-memory lifetime, so each process can use its own signing key.
const signingKey = randomBytes(32);

const cookieName = (secure: boolean): string => (secure ? '__Host-xordle_session' : 'xordle_session');

const signature = (id: string): string => createHmac('sha256', signingKey).update(id).digest('base64url');

export const readBrowserSession = (header: string | undefined, secure: boolean): string | undefined => {
    const prefix = cookieName(secure) + '=';
    const cookie = header
        ?.split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(prefix));
    const value = cookie?.slice(prefix.length);
    const parts = value?.match(/^([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/);

    if (!parts) return;

    const [, id, signed] = parts;
    if (timingSafeEqual(Buffer.from(signed), Buffer.from(signature(id)))) return id;
};

export const browserSession =
    ({ origins, secure }: BrowserSessionOptions): RequestHandler =>
    (request, response) => {
        if (!origins.has(request.headers.origin ?? '')) {
            response.sendStatus(403);
            return;
        }

        response.set('Cache-Control', 'no-store');

        if (!readBrowserSession(request.headers.cookie, secure)) {
            const id = randomUUID();
            response.cookie(cookieName(secure), id + '.' + signature(id), {
                httpOnly: true,
                sameSite: 'strict',
                secure,
                path: '/',
            });
        }

        response.status(204).end();
    };
