/**
 * The two store URLs, in one place, because they are quoted from more than one
 * file: the badge component, the schema.org graph on the home page, and
 * anywhere else that needs to send someone to a store listing.
 */

/**
 * The App Store listing.
 *
 * The numeric id was read from the App Store Connect API on 2026-08-22. It is
 * assigned when the app RECORD is created, not when a version is approved, so
 * it has existed since the first TestFlight build and does not change.
 *
 * The link resolves only once a version is actually released, so this branch
 * still must not be deployed before the App Store listing is live.
 */
export const APP_STORE_URL = 'https://apps.apple.com/app/id6782743069';

/** The Google Play listing. */
export const PLAY_URL = 'https://play.google.com/store/apps/details?id=fit.badger.app';

/**
 * Badger's Instagram profile (created 2026-11-17, first post 2026-11-19). Linked
 * from the footer and listed in the home page's schema.org sameAs.
 */
export const INSTAGRAM_URL = 'https://www.instagram.com/badgerfit.app/';

/**
 * The TestFlight invite for the iOS beta.
 *
 * Not a download affordance any more. Once iOS shipped on the App Store, the
 * public route to Badger is the store, and this link exists only for people
 * who were already testing and want to keep getting builds early. It is linked
 * from the help section, never from the hero.
 */
export const TESTFLIGHT_URL = 'https://testflight.apple.com/join/wqxnbujx';

/**
 * App Store provider token for campaign links (App Store Connect, Account,
 * Membership details). Empty until Ron supplies it: Apple ignores a campaign
 * token without it, so `appStoreUrl` adds nothing while this is empty.
 */
export const APPLE_PROVIDER_TOKEN = '129069787';

/**
 * A page path as a short campaign name: "/" is "home", "/guides/gzclp-app/"
 * is "guides-gzclp-app". Lowercase letters, digits and hyphens only, so it is
 * safe in both stores' link parameters. It names a page of this site and
 * nothing about the visitor.
 */
export function campaignFor(pathname: string): string {
  const slug = pathname
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (slug || 'home').slice(0, 80);
}

/**
 * The Play listing link tagged with the page that sent the visitor. Play
 * Console reports installs by these utm values under store listing
 * acquisition. The `referrer` value is itself URL-encoded, as Google's
 * link format requires.
 */
export function playUrl(campaign: string): string {
  const referrer = `utm_source=badger.fit&utm_medium=web&utm_campaign=${campaign}`;
  return `${PLAY_URL}&referrer=${encodeURIComponent(referrer)}`;
}

/**
 * App Store custom product pages, one per program guide, keyed by the guide's
 * campaign name. Each page leads with that program's screenshots and text.
 * Ids come from App Store Connect (pages created 2026-11-06, all APPROVED and
 * visible when read from the API on 2026-12-02). A campaign not listed here
 * gets the default product page.
 *
 * Play has no twin here: Badger's Play custom listings target search keywords,
 * and Play serves a custom listing from a link only when its audience is URL.
 */
export const APP_STORE_PRODUCT_PAGES: Readonly<Record<string, string>> = {
  'guides-stronglifts-5x5-tracker': 'c7b5b872-f505-452d-9229-00414990399d',
  'guides-starting-strength-app': '1d3e6b4e-e05e-47cb-bf86-77972bccab8a',
  'guides-gzclp-app': '04d587e5-6b8e-4ca5-987c-d6dc694e346c',
  'guides-531-app': 'ac766327-4e9c-402f-8555-a36c981cf7f1',
  'guides-nsuns-app': '9fed152a-d1aa-4ec0-89d5-d027c9be8c0f',
  'guides-madcow-app': 'f7c99324-183a-4ff1-bb21-d0d171dd7899',
};

/**
 * The App Store link with a campaign token, once a provider token is set, and
 * the program's custom product page when the campaign has one.
 */
export function appStoreUrl(campaign: string): string {
  const ppid = APP_STORE_PRODUCT_PAGES[campaign];
  const page = ppid ? `&ppid=${ppid}` : '';
  if (!APPLE_PROVIDER_TOKEN) return ppid ? `${APP_STORE_URL}?ppid=${ppid}` : APP_STORE_URL;
  return `${APP_STORE_URL}?pt=${APPLE_PROVIDER_TOKEN}&ct=${campaign}&mt=8${page}`;
}
