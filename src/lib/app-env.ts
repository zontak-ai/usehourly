/**
 * Which copy of the site this is. "staging" is set only at build time by `npm run staging:deploy`
 * (NEXT_PUBLIC_APP_ENV); production and local builds leave it unset. Staging shows a banner, is never indexed
 * (see next.config.mjs) and has its own database, secrets and address.
 */
export const isStaging = () => process.env.NEXT_PUBLIC_APP_ENV === "staging";

/**
 * The commit this staging build was made from. Set only at build time by the `Staging` workflow
 * (NEXT_PUBLIC_APP_COMMIT); undefined on production, local builds and staging builds deployed by hand.
 */
export const stagingCommit = () => (isStaging() ? process.env.NEXT_PUBLIC_APP_COMMIT : undefined);
