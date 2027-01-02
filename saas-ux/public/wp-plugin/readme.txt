=== GetSafe 360 AI ===
Contributors: miamifrank
Tags: security, site health, seo, performance, accessibility
Requires at least: 5.7
Tested up to: 7.2
Requires PHP: 7.2
Stable tag: 1.48.1
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Website intelligence for WordPress: health, security, SEO, speed and accessibility checks in plain words, with one-click fixes you can undo.

== Description ==

GetSafe 360 AI checks your website the way a visitor, a search engine and an attacker see it, and adds the view from inside WordPress. Every finding is explained in plain words, with what it means for your site and how to fix it. Many problems can be fixed with one click, and every reversible fix can be undone.

It works alongside the plugins you already use, such as your SEO, caching or firewall plugin. Nothing needs to be replaced.

= What it checks =

* **Security:** security headers, HTTPS, XML-RPC, user enumeration, version disclosure, the theme and plugin file editor, admin accounts and open registration, security keys, the database prefix, wp-config.php permissions, debug mode and debug logs
* **Updates:** WordPress core, plugins and themes, plugins with known vulnerabilities, the PHP version, automatic updates
* **Integrity:** WordPress core files that differ from the official release (with the changed lines), PHP files that do not belong in wp-admin, wp-includes or uploads, hidden plugins
* **SEO:** title and meta description, canonical URL, noindex, H1 headings, structured data (JSON-LD), social sharing tags, sitemap
* **Speed:** scripts and images per page, page size, compression, browser caching, page and object cache, OPcache, autoloaded options, expired transients, post revisions, scheduled tasks, memory limit
* **Accessibility:** image alt text, page language, heading structure
* **Email:** SPF and DMARC records that protect your domain against spoofing

= What it can fix =

Security changes are only proposed by your GetSafe 360 AI dashboard. They wait on the plugin page in WordPress until an administrator clicks **Apply**, and each one can be undone there:

* Block XML-RPC and user enumeration
* Add security headers (HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy)
* Build a Content-Security-Policy from what your pages really load: tested first in report-only mode, which blocks nothing, reviewed with AI, then switched on
* Lock the file editor, give new accounts the Subscriber role, make wp-config.php private

Content and SEO fixes you choose in the dashboard are applied directly, and can be undone from the dashboard:

* Remove expired transients and old post revisions (the newest five per post are kept)
* Add missing SEO markup to the page head: meta description, canonical URL, social sharing tags, structured data
* Prepare your site for AI search: serve an llms.txt file, choose which AI crawlers may read your site in robots.txt, add Organization and WebSite schema, and improve page titles and descriptions (written into Yoast SEO or Rank Math when you use one)
* Complete social sharing tags on every page, and keep one H1 per page without changing how headings look

The plugin never installs, updates, activates or removes plugins, themes or WordPress itself, never changes update settings and never writes to WordPress core files. Outdated plugins and modified core files are reported, with a link to update or re-install them in WordPress (Dashboard > Updates).

= Privacy first =

The checks send flags and counts, never usernames, email addresses, passwords or file contents. The one exception is a WordPress core file that differs from the official release: for review, only its changed lines are sent, and only for files in wp-admin, wp-includes and the WordPress root (never wp-config.php, plugins, themes or uploads). "External services" below lists every request the plugin makes.

= Languages =

The GetSafe 360 AI dashboard speaks English, German, Spanish, French, Italian and Portuguese. The plugin is translated on translate.wordpress.org.

= How it works =

The plugin connects your site to a free GetSafe 360 AI account, where you see the results and choose the fixes. It does nothing until you connect it. AI-assisted fixes use a monthly allowance that comes with the account.

== Installation ==

1. Install and activate the plugin.
2. Sign in at [getsafe360.ai](https://www.getsafe360.ai), or create a free account, and add your site.
3. On your site's WordPress page in the dashboard, click "Generate pairing code". The code is valid for 10 minutes.
4. In WordPress, open **GetSafe 360 AI** in the admin menu, enter the 6-digit code and click **Connect**.

The dashboard can also open the plugin page with the code already filled in.

To disconnect, open **GetSafe 360 AI** and click **Disconnect**. This also stops any Content-Security-Policy reports to GetSafe 360 AI. Deactivating the plugin stops all access as well; deleting it removes everything it stored.

== Frequently Asked Questions ==

= Does the plugin change anything on its own? =

No. Security changes are applied only when an administrator clicks Apply on the plugin page in WordPress. Content and SEO fixes are applied when you choose them in your dashboard. Every reversible change can be undone.

= Does it update plugins or repair core files? =

No. It reports outdated plugins and core files that differ from the official release, and shows the changed lines. Updates and re-installs are made with WordPress's own tools under Dashboard > Updates.

= Will a Content-Security-Policy break my site? =

The policy is tested first in report-only mode, which never blocks anything. Browsers report what the policy would have blocked; you review those reports, with an AI explanation for each, before the policy is switched on. Switching it on can be undone.

= Does it replace my security, SEO or caching plugin? =

No. It checks the whole site and fixes what is missing, and it works next to Yoast SEO, Rank Math, Wordfence, Solid Security, WP Rocket and others.

= Does it work on multisite? =

Yes. Each site is connected on its own.

= How is the connection secured? =

Connecting stores a site key in your database. GetSafe 360 AI sends a hash of that key with every request to the plugin's REST endpoints (under /wp-json/getsafe360/v1/); requests without it are refused. Only the /ping endpoint, which returns the plugin version and the site address, is public. Even with the key, these endpoints cannot change security settings, users, plugins, themes, updates or core files: security changes only wait for an administrator's approval in wp-admin.

== External services ==

This plugin connects your site to GetSafe 360 AI (https://www.getsafe360.ai), a service run by GetSafe 360 AI. It does not contact any server until you connect it.

**When you connect:** the plugin sends the pairing code, your site URL, the WordPress version and the plugin version to https://www.getsafe360.ai/api/connect/handshake, and receives a site ID and site key in return.

**While connected:** GetSafe 360 AI sends requests to your site's REST endpoints to run checks, apply the content and SEO fixes you choose, and propose security changes for your approval in wp-admin. The responses contain versions (WordPress, PHP, database, plugins and theme), the list of active plugins, the state of the protections listed above, and flags and counts from the health checks. For a core file that differs from the official release, the response contains only the changed lines (never wp-config.php, plugins, themes or uploads).

**Content-Security-Policy reports:** only when you have applied a Content-Security-Policy test or policy from GetSafe 360 AI, and only while the site is connected, your visitors' browsers send violation reports to https://www.getsafe360.ai. Only the directive, the blocked source, a count and one sample page path are kept, for 30 days; IP addresses are not stored. Disconnecting removes the report address from the policy and ends the test.

**Connection check:** while connected, the plugin page asks https://www.getsafe360.ai/api/connect/status at most every 10 minutes whether the connection is still valid, sending the site ID and a hash of the site key.

**IndexNow (optional, off until you switch it on in the GetSafe 360 AI dashboard):** when you publish or update a page, the plugin sends the site host name, a random key, the key file address and the address of each changed page (up to 100 per request) to https://api.indexnow.org/indexnow, which passes them on to the search engines that take part in IndexNow (for example Bing and Yandex). No visitor data and no page content is sent. About the service: https://www.indexnow.org.

**WordPress.org:** to find modified core files, the plugin loads the official checksums from https://api.wordpress.org. To show the changed lines of a modified core file, it downloads the official copy from https://core.svn.wordpress.org for comparison; nothing is written to your site.

GetSafe 360 AI [Terms of Service](https://www.getsafe360.ai/terms) and [Privacy Policy](https://www.getsafe360.ai/privacy).

== Screenshots ==

1. Every finding explained in plain words, with its effect on the score. Pick the fixes and apply them in one click.
2. Every change is logged and can be undone with one click.
3. Content-Security-Policy builder: AI explains each source your pages load, you decide what is allowed.
4. Website care reports in six languages, ready to send to a client as PDF or Markdown (paid plans).
5. Connect your site with a 6-digit pairing code, or open the page from your dashboard with the code already filled in.
6. Connection status inside WordPress.

== Changelog ==

= 1.48.1 =
* Changes undone in WordPress now appear as Undone in the GetSafe 360 AI dashboard.

= 1.48.0 =
* The "What's Next?" card now sits below the security changes, so the changes you can approve or undo come first.

= 1.47.0 =
* Clean-up of unused plugins and themes: your dashboard lists the plugins that are installed but not active and the themes that are not in use, and you tick the ones to remove. Active plugins, the active theme and its parent are never deleted, one default theme is always kept as a fallback, and GetSafe 360 AI never deletes itself. Each removal waits for your approval here unless you turned on automatic fixes. Deleted plugins and themes cannot be restored.

= 1.46.0 =
* Automatic security fixes, if you want them: tick "Apply security fixes from GetSafe 360 AI automatically" when you connect (or later on the plugin page) and security changes from your dashboard are applied straight away instead of waiting for your approval. It is off by default, you can switch it off at any time, and every change can still be undone under Applied changes.
* Plugin auto-updates: your dashboard can turn on automatic updates for all installed plugins in one step, with Undo that restores the previous settings.

= 1.45.0 =
* Fresher llms.txt: the file served at `/llms.txt` now ends with a "Latest" list of your newest published posts and pages that it does not link yet, made when the file is requested, so AI assistants see new content without you republishing the file. Password-protected posts and drafts are never listed, and the stored file is not changed. Nothing new to turn on: it rides on the existing llms.txt switch.

= 1.44.0 =
* Site icon from your logo: a page that links no icon now gets your site logo (Appearance → Customize) as its icon, so browser tabs and search results show your brand instead of a blank globe. A site icon you set, or any icon your theme prints, always wins, and nothing is added when your site has no logo. Needs WordPress 6.9 or newer. Switch it on from your dashboard; Undo removes it.

= 1.43.0 =
* Default language version: a page that links its language versions (`hreflang`) but names no default now gets an `x-default` pointing at the version in your site language (Settings → General), so visitors in other languages land somewhere sensible. An `x-default` that exists is never replaced, and nothing is added when no version clearly matches your site language. Needs WordPress 6.9 or newer. Switch it on from your dashboard; Undo removes it.

= 1.42.0 =
* Mobile viewport tag: a page whose head has no `<meta name="viewport">` now gets the standard one (`width=device-width, initial-scale=1`), so phones show it at its real width and Google's mobile-first indexing sees a mobile-friendly page. A viewport tag that exists is never replaced. Needs WordPress 6.9 or newer. Switch it on from your dashboard; Undo removes it.

= 1.41.0 =
* Page title fallback: a page whose head has no `<title>` now gets one, built the way WordPress builds titles (page title and site name), so search results and browser tabs are no longer blank. Titles that exist are never replaced, and nothing is added when an SEO plugin is active. Needs WordPress 6.9 or newer. Switch it on from your dashboard; Undo removes it.

= 1.40.0 =
* List page markup: category, tag and other term pages, author pages and the blog page now get breadcrumbs and structured data (`CollectionPage`, or `ProfilePage` with the author as a `Person`), so search engines understand what each list is. First page of a list only. Never added to pages search engines are asked to skip, never for an author known only by a login name, and types your theme or another plugin already declares are left alone. Part of the page structured data switch: nothing new to turn on, and Undo removes it with the rest.

= 1.39.0 =
* Sharper link previews: with social sharing tags on, a post's featured image now also gets its real size (`og:image:width`, `og:image:height`) and type (`og:image:type`), so Facebook, LinkedIn and others can draw the preview on the very first share. The image description is also given to X (`twitter:image:alt`). Tags you or another plugin already print are never duplicated. Part of the social tags switch: nothing new to turn on, and Undo removes them with the rest.

= 1.38.0 =
* Fuller article markup: a post's structured data (`BlogPosting`) now also carries the category as `articleSection`, its tags as `keywords` and the `wordCount`, and the image falls back from the featured image to the page's own share image, then to the first picture in the text (never an inline data picture). Part of the page structured data switch: nothing new to turn on, and Undo removes it with the rest.

= 1.37.0 =
* IndexNow: after you confirm in the dashboard, the plugin tells search engines that support IndexNow (Bing, Yandex and others, which also feed AI search) the moment you publish or update a page, instead of waiting for them to come by. A key file is served at your site address (`/<key>.txt`) so they can check the site is yours. Only a live site sends anything (not local, development or staging copies), never while "Discourage search engines" is on, and never for password-protected pages. Undo switches it off and removes the key.

= 1.36.0 =
* Crawl traps: robots.txt now asks crawlers to skip internal search results (`/?s=`, `/search/`) and comment-reply links (`?replytocom=`), endless addresses that repeat your pages, so crawlers spend their visits on real content. Added to the `*` group; your other rules stay. Left alone when a robots.txt file exists on the server, WordPress runs in a subfolder, or "Discourage search engines" is on. Undo removes the rules.

= 1.35.0 =
* Richer social previews: with social sharing tags on, the picture now gets alt text (`og:image:alt`, from the featured image's description, else the page title), and posts get `article:section` (their category) and up to five `article:tag` tags. Tags you or another plugin already print are never duplicated. Part of the social tags switch: nothing new to turn on, and Undo removes them with the rest.

= 1.34.0 =
* Comment feeds out of search results: with thin archives switched on (and no SEO plugin), comment feeds and search-result feeds now send an `X-Robots-Tag: noindex` header, so search engines stop listing them. Your main post feed is not touched. Nothing new to turn on; Undo switches it off with the archive setting.

= 1.33.0 =
* Video markup: a page that embeds a YouTube video (block editor embed, plain link, iframe or [embed]) now publishes `VideoObject` structured data with the page's title and description, the video's thumbnail and embed address, so search engines can show it as a video result. Up to three videos per page. No request to YouTube is made. Part of the page structured data switch: nothing new to turn on, and Undo removes it with the rest.

= 1.32.0 =
* Fallback meta description: a page with no description (and no SEO plugin) gets one made from its own words: the excerpt, else the first sentences, else the category, tag or author description, else the site tagline. 50 to 155 characters, cut at a sentence or word end. Descriptions you or the dashboard wrote are never replaced, and the page's content is not changed. Needs WordPress 6.9 or newer. Undo switches it off.

= 1.31.0 =
* Thin tag and category pages: a tag or category with only one or two posts repeats those posts on its own page, which search engines index as a near-duplicate. After you confirm, search engines are asked to skip those pages (their links are still followed) and the pages leave the XML sitemap. A page counts again as soon as it has three posts. Only when no SEO plugin decides it and search engines are allowed on the site. Undo switches it off.

= 1.30.0 =
* Social image per page: posts and pages without a featured image get their own 1200 x 630 card, drawn in the dashboard from the page's title and your site's name, colours and logo, and added to the Media Library. Shown on links to that page when social sharing tags are on. The featured image and the page's content are never touched, and a page you delete takes its card with it. Added only after you confirm; Undo removes the cards.

= 1.29.0 =
* Crawler revalidation: pages send a Last-Modified date and a Cache-Control rule, and a search or AI crawler that already has the current version gets a short "not modified" answer, so its visits go to pages that changed. Visitors always get the full page. Any edit, comment, menu, widget or theme change moves the date, so a crawler never keeps an outdated page. Skipped for logged-in visitors, password-protected pages, pages that already send a change date, and WooCommerce shops. Undo switches it off.

= 1.28.1 =
* Plugin review fixes: pages are no longer changed with plugin-owned output buffers. Whole-page features (missing head tags, extra H1s, page language, structured data repair) use the template enhancement output buffer that WordPress 6.9 provides, so they need WordPress 6.9 or newer. The heading style is enqueued with wp_add_inline_style(), and structured data is printed with wp_print_inline_script_tag(). The plugin now requires WordPress 5.7.

= 1.28.0 =
* Thin archives: date archives, and the author page of a single-author site, ask search engines not to index them (the links on them are still followed), and the single author page leaves the sitemap. Only when no SEO plugin controls this. Undo switches it off.

= 1.27.0 =
* Page language: a page whose <html> tag has no lang attribute gets the site language, which search engines and screen readers use to pick the page's language. Pages that already name a language are left alone. Undo switches it off.

= 1.26.0 =
* Media pages: on sites that upgraded from before WordPress 6.4, every file in the Media Library has its own thin page that search engines can index. The dashboard shows how many and, after you confirm, switches them off with WordPress's own setting (Settings > Media): the address of a file then opens the file itself. Undo switches them on again.

= 1.25.0 =
* Structured data repair: JSON-LD that is not valid JSON, which search engines ignore, is repaired as the page is sent (trailing commas, comments, raw line breaks). The plugin or theme that writes it is not changed, blocks that cannot be repaired stay as they were, and valid blocks are never touched. Undo switches it off.

= 1.24.0 =
* Main heading: a page with no H1 gets one with its title. It is hidden from sight, so the design does not change, and read by search engines and screen readers. Pages that already have an H1 are left alone. Undo switches it off.

= 1.23.0 =
* Author and dates: posts and pages that do not say who wrote them or when they were last changed get an author tag (the author's public name only, never a login name or email address) and published and modified times. Tags from WordPress, your theme or an SEO plugin are never replaced. Undo switches it off.

= 1.22.0 =
* XML sitemap: when a plugin or theme has switched off WordPress's own sitemap, or robots.txt does not name it, the dashboard can keep the sitemap on and add the Sitemap line to robots.txt. It does nothing while an SEO plugin manages the sitemap or while search engines are discouraged. Undo removes the switch.

= 1.21.0 =
* Canonical tags: pages without a canonical tag (home page, archives, categories, authors, later pages of a list) get one that points to themselves, so search engines count each page once. Tags from WordPress, your theme or an SEO plugin are never replaced. Undo switches it off.

= 1.20.0 =
* Brand profiles: the dashboard can find the social and company profiles your home page already links to (Facebook, LinkedIn, YouTube and more) and, after you review them, add them to your Organization markup so search and AI engines know they belong to your business. Undo restores the previous list. The connector now reports the stored profiles so a later schema change keeps them.

= 1.19.0 =
* Search visibility: when "Discourage search engines from indexing this site" is switched on, the dashboard tells you and can switch it off once you confirm the site is live. Undo switches it back on.

= 1.18.0 =
* Broken internal links: the dashboard can check the links on your main pages and, for a link to a missing address, add a 301 redirect to a page you choose. The redirect only applies while the old address stays missing, never over a page that exists, and never chains. Undo removes it, and deleting the plugin removes all of them.

= 1.17.0 =
* Image descriptions: the dashboard can draft alt text for images that have none, from what the image shows. You read and edit it first; the connector saves it as the image's alt text in your Media Library and never replaces text that is already there. Undo puts back what was there before.

= 1.16.0 =
* Reviewed structured data for a single page: the dashboard can draft FAQ markup from questions a page already answers, and local business details (name, address, phone, opening hours) from text the page already shows. You read and edit it first; the connector stores it for that page only and prints it in the page head. Undo removes it, and deleting the plugin removes it too.

= 1.15.0 =
* Structured data for every page: posts get article markup, pages get page markup, WooCommerce products get price, stock and rating, and every page gets breadcrumbs. Built from your content as each page loads, so it covers the whole site at once; markup a page already has, or an SEO plugin writes, is left alone. Undo switches it off.
* Social sharing: the dashboard can design a 1200 x 630 share card (site name, tagline and logo) and add it to your Media Library. Pages without a featured image share with it. Undo removes the card, and deleting the plugin removes it too.

= 1.14.2 =
* Deleting the plugin now also removes the cached WordPress checksums it stored, so nothing is left behind.
* Tested with WordPress 7.2.

= 1.14.1 =
* The plugin-site and author links on the Plugins screen open in a new tab.

= 1.14.0 =
* Security changes proposed by GetSafe 360 AI now wait on the plugin page until an administrator applies them, and can be undone there.
* Removed: plugin updates, plugin and core restore points, core file restore and quarantine, and auto-update switches. Use Dashboard > Updates in WordPress for updates and re-installs.
* Disconnecting ends Content-Security-Policy reporting to GetSafe 360 AI.
* Translations now come from translate.wordpress.org.

= 1.13.1 =
* The settings page now checks with GetSafe 360 that the connection is still valid. A site removed from your dashboard, or connected to another account, shows "Not recognised" with a hint to reconnect, instead of "Connected".

= 1.13.0 =
* New: social sharing tags per page. Each page gets the Open Graph and Twitter tags it is missing, from its own title, description and image; tags from your theme or SEO plugin are kept.
* New: one H1 per page. Later H1 headings are shown as H2s with the same look, without editing your content.
* Both can be undone.

= 1.12.0 =
* New: serve an llms.txt file for AI assistants, set per-crawler AI rules in the virtual robots.txt, add Organization and WebSite schema to the home page, and write page titles and descriptions. Every change can be undone.
* Titles and descriptions go into Yoast SEO or Rank Math when one is active; schema is left to them so nothing is duplicated.

= 1.11.0 =
* First release on WordPress.org

== Upgrade Notice ==

= 1.48.0 =
Tidier plugin page.

= 1.47.0 =
Remove unused plugins and themes from your dashboard.

= 1.46.0 =
Optional automatic security fixes and one-step plugin auto-updates.

= 1.45.0 =
llms.txt now lists your newest posts and pages automatically.

= 1.44.0 =
Sites without a site icon can use their logo as the icon.

= 1.43.0 =
Multilingual pages can get an x-default language version.

= 1.42.0 =
Pages without a mobile viewport tag can get one.

= 1.41.0 =
Pages without a title tag can get one.

= 1.40.0 =
Category, tag, author and blog pages get structured data and breadcrumbs.

= 1.39.0 =
Shared links show their image on the very first share.

= 1.38.0 =
Article structured data gets a fallback image, section, keywords and word count.

= 1.37.0 =
Optional: tell Bing and other search engines the moment a page changes (IndexNow).

= 1.36.0 =
robots.txt keeps crawlers out of internal search and reply links.

= 1.35.0 =
Shared links get image alt text, category and tags.

= 1.34.0 =
With thin archives on, comment feeds stay out of search results.

= 1.33.0 =
Pages with YouTube videos get video structured data.

= 1.32.0 =
Optional fallback description for pages that have none.

= 1.31.0 =
Optional reviewed switch for thin tag and category pages.

= 1.30.0 =
Optional own share image for pages without a featured image.

= 1.29.0 =
Optional change dates and "not modified" answers for crawlers.

= 1.28.1 =
Whole-page features now use WordPress 6.9's output buffer and need WordPress 6.9 or newer.

= 1.28.0 =
Optional: keep date archives and a single author's page out of search results.

= 1.27.0 =
Optional language for pages that name none.

= 1.26.0 =
Optional reviewed switch for thin media file pages.

= 1.25.0 =
Optional repair for structured data with common mistakes.

= 1.24.0 =
Optional main heading for pages that have none.

= 1.23.0 =
Optional author and date tags for posts and pages.

= 1.22.0 =
Optional fix that keeps the XML sitemap on and named in robots.txt.

= 1.21.0 =
Optional canonical tags for pages that have none.

= 1.20.0 =
Optional reviewed brand profile links for your Organization markup.

= 1.19.0 =
Optional one-click fix when WordPress is set to discourage search engines.

= 1.18.0 =
Optional 301 redirects for broken internal links, added only after you pick the target.

= 1.17.0 =
Optional reviewed image descriptions (alt text) saved to your Media Library.

= 1.16.0 =
Optional reviewed FAQ and local business markup for single pages.

= 1.15.0 =
Optional share card and automatic structured data for every page.

= 1.14.2 =
Cleans up completely when the plugin is deleted. Tested with WordPress 7.2.

= 1.14.0 =
Security changes now need your approval in WordPress; updates and core repairs are left to WordPress itself.

= 1.13.1 =
Shows when a connection is no longer valid, with a hint to reconnect.

= 1.13.0 =
Social sharing tags per page and one H1 per page, both with undo.

= 1.12.0 =
AI search fixes: llms.txt, AI crawler rules, home-page schema and page titles, all with undo.

= 1.11.0 =
First release on WordPress.org.
