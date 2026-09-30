/**
 * The session cookie's name and lifetime, and NOTHING ELSE.
 *
 * Edge-safe because it imports nothing. `middleware.ts` runs on the Edge
 * runtime and needs to know what the cookie is called; `auth.ts` knows how to
 * mint and verify one and therefore imports `node:crypto`, which the Edge
 * runtime cannot load at all — importing auth.ts from middleware fails the
 * whole app with "Native module not found: node:crypto" on every route,
 * including the login page you would need in order to fix it.
 *
 * Same shape as `lib/images/url.ts` and `lib/profile-fields.ts`: the constant lives
 * where both sides can reach it, and the machinery stays where it belongs.
 */
/*
 * NOT RENAMED WITH THE APP, and this is the one to leave alone. The cookie's
 * name is what a live browser already holds: change it and every signed-in
 * person is signed out at once, mid-upload, with nothing on screen to say why.
 * Same for `clother.session.v1:` in auth.ts, which is the namespace tokens are
 * hashed under — changing that invalidates every session ever issued. A name
 * is what a person reads; neither of these is read by anyone.
 */
export const SESSION_COOKIE = "clother_session";

/** How long a signed-in browser stays signed in. */
export const SESSION_DAYS = 30;
