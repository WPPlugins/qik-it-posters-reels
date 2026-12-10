=== QIK-IT Posters & Reels ===
Contributors: qikit
Tags: social media, instagram, reels, og image, video
Requires at least: 6.5
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 1.0.4
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Turn a post into a designed poster (PNG) or a short video reel (MP4) in your browser, and use it as the post's share image.

== Description ==

QIK-IT Posters & Reels makes social media visuals from your posts, without leaving WordPress and without a design tool.

* **30 templates that look designed:** a warning sign, a group chat, a phone notification, a sticky note, a price tag, a news headline, a sale price card (with the regular price when the product is on sale), a numbered top-five list, a big counting number, a tear-off coupon with its code, a three-answer quiz that reveals the right answer, a "new on the blog" card with the featured image, a "back in stock" stamp on the product photo, a myth crossed out before the fact, a TV-style breaking news screen with a ticker, three how-to steps joined by arrows, a ring that fills up to the percent you type, an event invite with a calendar page, a free-shipping offer with a driving truck, a bar chart whose four bars grow to your numbers, a recipe card whose ingredients tick off one by one, three FAQ cards that open one after another, a follower milestone thank-you with confetti, a big-type quote card, a timeline of your business story, a do / don't card pair, a "save this" cheat sheet of six short tips, one big open question with a chat bubble that keeps typing to get comments, a meet-the-team card with a photo in a round frame, a name, a role and a fun fact, and a holiday greeting for any holiday in a gold frame that draws itself, signed with the business name. Each one comes in story (1080×1920), square (1080×1080) and link-preview (1200×630) formats.
* **Filled from the post:** open the Studio from the block editor, or from the "Poster & reel" link in the posts, pages and products lists, and the title, excerpt, price and site name are already in place. Edit any text before saving.
* **Open it on your phone:** after saving, scan the QR code to get the file on your phone, ready to post.
* **Posters and reels:** save a PNG, or export a short animated MP4 reel (no sound - add music in Instagram or TikTok).
* **Share image:** set the poster as the post's Open Graph image (og:image), so links to the post show it on Facebook, WhatsApp, LinkedIn and X.
* **Hebrew, Arabic and English:** right-to-left layout, the right font for each script, and text that shrinks to fit.
* **Highlight words:** put words between asterisks, `*like this*`, to highlight them in templates that support it.
* **Your brand colour:** set it once under Settings > QIK-IT Posters & Reels.

= Everything happens in your browser =

Rendering and video encoding run in the browser of the person using the Studio. The plugin sends nothing to any outside service, loads nothing from other sites and adds no tracking. Saving uses your site's own REST API, and the files go to your media library.

= Requirements =

* Posters (PNG): any current browser.
* Reels (MP4): a browser with WebCodecs video encoding (current Chrome, Edge or Firefox) and the admin over HTTPS.

= "Made with" credit =

There is an optional, small "made with QIK-IT" line in the templates. It is **off** by default. You can turn it on under Settings > QIK-IT Posters & Reels; turning it on unlocks nothing.

== Installation ==

1. Install the plugin from Plugins > Add New, or upload the `qik-it-posters-reels` folder to `/wp-content/plugins/`.
2. Activate it.
3. Open a post in the block editor and use the **Poster & reel** panel in the sidebar, or go to Media > QIK-IT Studio.

== Frequently Asked Questions ==

= Does it send my content anywhere? =

No. Templates, fonts and the video encoder are part of the plugin and run in your browser. Nothing is sent to QIK-IT or anyone else.

= Why is the reel button disabled? =

Making a video needs WebCodecs, which browsers only offer on HTTPS pages. Use a current Chrome, Edge or Firefox, and open the admin over HTTPS.

= I use an SEO plugin. Will the share image clash with it? =

When Yoast SEO, Rank Math, All in One SEO or SEOPress is active, this plugin prints no Open Graph tags, so there are no duplicates. Set the saved poster as the social image in your SEO plugin instead.

= Can I change the colours? =

Set your brand colour under Settings > QIK-IT Posters & Reels. Some colours are part of a design (a warning sign stays yellow) and do not change.

= Does the reel have sound? =

No. Add music in Instagram or TikTok when you post it: their music is licensed for use there.

== Screenshots ==

1. The Studio: pick a template and a format, edit the text, save a poster or a reel.
2. The Poster & reel panel in the block editor.
3. A story poster in Hebrew.
4. Settings: brand colour and the optional credit.

== Third-party code and fonts ==

All bundled with the plugin; nothing is loaded from other sites.

* [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.5 (MP4 writer for the reels), Mozilla Public License 2.0 - `vendor/mediabunny-LICENSE.txt`. The shipped file is the project's unminified browser bundle (`dist/bundles/mediabunny.mjs`).
* [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 by Kazuhiko Arase (the "open on your phone" QR code in the Studio), MIT License - the licence notice is at the top of `vendor/qrcode.js`, the project's unminified `dist/qrcode.mjs`.
* [Heebo](https://github.com/OdedEzer/heebo) and [Noto Sans Arabic](https://github.com/notofonts/arabic), SIL Open Font License 1.1 - `fonts/*-OFL.txt`.
* [Amatic SC](https://github.com/googlefonts/AmaticSC) and [Aref Ruqaa](https://github.com/alif-type/aref-ruqaa) (the handwritten signature in the holiday greeting template), SIL Open Font License 1.1 - `fonts/AmaticSC-OFL.txt`, `fonts/ArefRuqaa-OFL.txt`. Both are cut down to the Hebrew/Latin and Arabic letters the templates use and converted to WOFF2; Aref Ruqaa's glyphs are also scaled to 82% of the em so that its tall letters fit the same line height as the other scripts.

The plugin's own code (`engine/`, `validator/`, `admin/`) is unminified and is part of this plugin under GPLv2 or later.

== Source code and build ==

One file is generated: `validator/schema-validator.generated.js`, the template JSON Schema precompiled to plain JavaScript with [Ajv](https://ajv.js.org/) standalone code, so templates are checked without `eval` in the browser. Its source ships with the plugin in `validator/source/`:

* `qikit.template-1.schema.json` - the schema (the source).
* `build-standalone.js` - the generator.
* `package.json` - the pinned build tools (ajv 8.20.0, fast-deep-equal 3.1.3).

To rebuild it, with Node.js 20 or later: `cd validator/source`, `npm install`, `npm run build`. The output is identical to the shipped file.

== Changelog ==

= 1.0.4 =
* The free plugin now ships 30 core templates: posts, shop, lists and steps, numbers, questions and greetings. The others move to the upcoming QIK-IT Pro library.
* Files you already saved to the media library are not affected.

= 1.0.3 =
* Thirty-eight new templates: a goal thermometer, a speedometer gauge, a seasonal sale, a bar chart, a dish of the day, a recipe card, FAQ cards, a follower milestone thank-you, a business birthday cake, a quote card, a 404 page that turns into a promo, a timeline of your business story, a do / don't card pair, a "how long it takes" clock, a "one in ten" people chart, a workout of the day, what each donation pays for, a handwritten note, a scratch card, pick a door, a "save this" cheat sheet, a vicious circle (a seamless loop reel), an out-of-office notice, a customer's note on your product photo, your year in numbers, New Year resolutions, an open question, common mistakes, a cork notice board, a shop weather forecast, an unpopular opinion, a "should you?" flowchart, a parcel label, meet the team, and four that fill themselves from your own site: the post in 30 seconds (your post's subheadings), a sale countdown (days left in a product's scheduled sale), last month on the site (new posts, comments and products) and this week's best sellers (product names and photos only, never sales figures; shown only to users who can see the shop's reports).
* Instagram carousel: a post becomes five 4:5 images (a cover, three points and a call to action) joined by one line that runs through all of them, saved as five files in swipe order.
* Seasonal sale: picks Hanukkah, Ramadan, Black Friday or New Year from the site's date (worked out in the browser, no outside service), or choose one yourself.
* An optional field you clear in the Studio is now hidden instead of showing the sample text.
* A photo that cannot load (for example, deleted from the media library) no longer stops the preview: the template's "no photo" design shows instead.
* Changing the language right after opening the Studio no longer fails.

= 1.0.2 =
* Fifteen new templates: blog post, back in stock, myth vs. fact, breaking news, how-to steps, percent ring, event invite, loading bar, property listing, free shipping, hidden message, real cost, dictionary entry, slot machine and fortune cookie.
* The blog post, breaking news and property templates use the post's featured image when there is one.
* Progress rings and bars: a shape can draw only part of its outline, up to a percent you type.
* After your third saved file, the Studio asks once for a review on WordPress.org. Only on the Studio page; either answer ends it for good.

= 1.0.1 =
* Thirteen new templates: price tag, shop receipt, news headline, boarding pass, terminal window, sale price card, "us vs. them", top five, big number, coupon, chalkboard menu, quiz and "just me?".
* "Poster & reel" link in the posts, pages and products lists, and a box on classic edit screens (WooCommerce products).
* Products: price and regular (pre-sale) price fill the templates.
* "Open it on your phone" QR code after saving.
* Fix: switching template while the preview was still loading could load the wrong template's files.
* Group chat: four messages in the site's language (they were in English only), bubbles on each side like a real chat.

= 1.0.0 =
* First release: Studio with five templates in three formats, posters (PNG) and reels (MP4), Hebrew, Arabic and English, block editor panel, share image (og:image), brand colour, optional credit.

== Upgrade Notice ==

= 1.0.4 =
The free plugin now ships 30 core templates; the others move to the upcoming QIK-IT Pro library. Files you already saved are not affected.

= 1.0.3 =
Thirty-eight new templates, four of them filled from your own site's data, an Instagram carousel, a seasonal sale that knows the holidays, and sturdier previews.

= 1.0.2 =
Fifteen new templates, including a blog post card with the featured image, a progress ring and a fortune cookie.

= 1.0.1 =
Thirteen new templates, Studio links from the posts and products lists, and an "open on your phone" QR code.

= 1.0.0 =
First release.
