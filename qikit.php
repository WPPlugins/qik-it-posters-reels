<?php
/**
 * Plugin Name:       QIK-IT Posters & Reels
 * Plugin URI:        https://wp.qik-it.com/
 * Description:       Turn a post into a designed poster (PNG) or a short video reel (MP4), right in your browser, and save it to the media library.
 * Version:           1.0.3
 * Requires at least: 6.5
 * Requires PHP:      7.4
 * Author:            QIK-IT
 * Author URI:        https://qik-it.com/
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       qik-it-posters-reels
 */

defined( 'ABSPATH' ) || exit;

const QIKIT_VERSION   = '1.0.3';
const QIKIT_TEMPLATES = array( 'road-sign-warning', 'group-chat', 'push-notification', 'search-suggest', 'sticky-note', 'price-tag', 'receipt', 'headline', 'boarding-pass', 'terminal', 'sale-price', 'us-vs-them', 'top-five', 'big-number', 'coupon', 'chalkboard-menu', 'quiz', 'just-me', 'blog-post', 'back-in-stock', 'myth-fact', 'breaking-news', 'steps', 'percent-ring', 'event', 'loading-bar', 'real-estate', 'free-shipping', 'hidden-message', 'real-cost', 'dictionary', 'slot-machine', 'fortune-cookie', 'goal-thermometer', 'gauge', 'seasonal-sale', 'bar-chart', 'dish-of-the-day', 'recipe', 'faq', 'followers-thanks', 'business-birthday', 'quote', 'not-found', 'post-in-30s', 'sale-countdown', 'month-recap', 'weekly-podium', 'timeline', 'do-dont', 'how-long', 'one-in-ten', 'workout', 'donation-impact', 'handwritten-note', 'scratch-card', 'pick-a-door', 'save-this', 'vicious-circle', 'out-of-office', 'customer-note', 'year-in-numbers', 'new-year-resolutions', 'open-question', 'common-mistakes', 'notice-board', 'weather-forecast', 'unpopular-opinion', 'should-you-flowchart', 'shipping-label', 'post-carousel', 'meet-the-team', 'scoreboard', 'holiday-greeting', 'card-stack', 'customer-types', 'care-label', 'fill-the-blank', 'did-you-know', 'lesson-in-a-minute', 'sudden-zoom', 'route-map', 'countdown-321', 'rotating-word', 'postcard', 'love-label', 'book-page', 'kinetic-words', 'bingo', 'before-after' );
const QIKIT_OG_META   = '_qikit_og_image';
const QIKIT_OPTION    = 'qikit_settings';
// Per user: how many Studio files they saved, and whether the review request was answered.
const QIKIT_SAVES_META  = 'qikit_saves';
const QIKIT_REVIEW_META = 'qikit_review_done';
const QIKIT_REVIEW_AT   = 3;

/*
 * Everything is rendered in the browser (engine/), from templates shipped in templates/.
 * Nothing is sent to an outside service: saving uses this site's own REST API.
 */

/** Plugin settings with defaults: primary colour ('' = the template's) and the opt-in badge. */
function qikit_settings() {
	$s = get_option( QIKIT_OPTION, array() );
	return array(
		'primary' => isset( $s['primary'] ) ? (string) $s['primary'] : '',
		'badge'   => ! empty( $s['badge'] ),
	);
}

/** Site language as one of the template languages: he, ar, or en. */
function qikit_site_lang() {
	$lang = substr( determine_locale(), 0, 2 );
	return in_array( $lang, array( 'he', 'ar' ), true ) ? $lang : 'en';
}

/** A localised template string ({ "he": .., "en": .. } or a plain string): lang, then en, then the first. */
function qikit_pick_lang( $value, $lang ) {
	if ( ! is_array( $value ) ) {
		return (string) $value;
	}
	if ( isset( $value[ $lang ] ) ) {
		return (string) $value[ $lang ];
	}
	if ( isset( $value['en'] ) ) {
		return (string) $value['en'];
	}
	return (string) reset( $value );
}

/** Template id => display name, from each template's meta.name. */
function qikit_template_names() {
	$lang  = qikit_site_lang();
	$names = array();
	foreach ( QIKIT_TEMPLATES as $id ) {
		$file = plugin_dir_path( __FILE__ ) . 'templates/' . $id . '/template.json';
		$json = is_readable( $file ) ? json_decode( (string) file_get_contents( $file ), true ) : null; // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- local file.
		$names[ $id ] = isset( $json['meta']['name'] ) ? qikit_pick_lang( $json['meta']['name'], $lang ) : $id;
	}
	return $names;
}

/** True when an SEO plugin already prints Open Graph tags: then this plugin prints none. */
function qikit_seo_plugin_active() {
	return defined( 'WPSEO_VERSION' ) || class_exists( 'RankMath' ) || defined( 'AIOSEO_VERSION' ) || defined( 'SEOPRESS_VERSION' );
}

/* ---------- Studio (Media > QIK-IT Studio) ---------- */

add_action(
	'admin_menu',
	function () {
		$hook = add_media_page(
			__( 'QIK-IT Studio', 'qik-it-posters-reels' ),
			__( 'QIK-IT Studio', 'qik-it-posters-reels' ),
			'upload_files',
			'qikit',
			'qikit_render_studio'
		);
		add_action(
			'admin_enqueue_scripts',
			function ( $current ) use ( $hook ) {
				if ( $current !== $hook ) {
					return;
				}
				wp_enqueue_style( 'qikit-studio', plugins_url( 'admin/studio.css', __FILE__ ), array(), QIKIT_VERSION );
				wp_enqueue_script_module( 'qikit-studio', plugins_url( 'admin/studio.js', __FILE__ ), array(), QIKIT_VERSION );
			}
		);
		add_options_page(
			__( 'QIK-IT Posters & Reels', 'qik-it-posters-reels' ),
			__( 'QIK-IT Posters & Reels', 'qik-it-posters-reels' ),
			'manage_options',
			'qikit-settings',
			'qikit_render_settings'
		);
	}
);

/** The post the Studio was opened for (?post=ID), if the user may edit it. */
function qikit_studio_post() {
	$id = isset( $_GET['post'] ) ? absint( $_GET['post'] ) : 0; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only prefill, capability checked below.
	if ( ! $id || ! current_user_can( 'edit_post', $id ) ) {
		return null;
	}
	$post = get_post( $id );
	if ( ! $post ) {
		return null;
	}
	$data = array(
		'id'       => $post->ID,
		'title'    => wp_strip_all_tags( get_the_title( $post ) ),
		'excerpt'  => wp_strip_all_tags( get_the_excerpt( $post ) ),
		'url'      => get_permalink( $post ),
		'image'    => (string) get_the_post_thumbnail_url( $post, 'full' ),
		'edit'     => get_edit_post_link( $post->ID, 'raw' ),
		'og'       => (int) get_post_meta( $post->ID, QIKIT_OG_META, true ),
		// post.headings: the H2 subheadings, up to 5, as plain text.
		'headings' => qikit_post_headings( $post->post_content ),
	);
	if ( 'product' === $post->post_type && function_exists( 'wc_get_product' ) ) {
		$product = wc_get_product( $post->ID );
		if ( $product ) {
			$data['price'] = html_entity_decode( wp_strip_all_tags( wc_price( (float) $product->get_price() ) ), ENT_QUOTES, 'UTF-8' );
			// Regular price only while on sale (variable products have none of their own: left empty).
			if ( $product->is_on_sale() && '' !== $product->get_regular_price() ) {
				$data['regular_price'] = html_entity_decode( wp_strip_all_tags( wc_price( (float) $product->get_regular_price() ) ), ENT_QUOTES, 'UTF-8' );
			}
			// product.sale_end: last day of a scheduled sale, site-local Y-m-d (the Studio counts the days left).
			$to = $product->is_on_sale() ? $product->get_date_on_sale_to() : null;
			if ( $to ) {
				$data['sale_end'] = $to->date_i18n( 'Y-m-d' );
			}
		}
	}
	return $data;
}

/** Up to 5 H2 headings of post content, tags and entities removed (blocks and classic content both use <h2>). */
function qikit_post_headings( $content ) {
	preg_match_all( '#<h2\b[^>]*>(.*?)</h2>#is', (string) $content, $m );
	$out = array();
	foreach ( $m[1] as $html ) {
		$text = trim( html_entity_decode( wp_strip_all_tags( $html ), ENT_QUOTES, 'UTF-8' ) );
		if ( '' !== $text ) {
			$out[] = array( 'text' => $text );
		}
		if ( 5 === count( $out ) ) {
			break;
		}
	}
	return $out;
}

/**
 * Counts for last calendar month (site time zone): published posts, products (null without WooCommerce)
 * and approved comments and reviews. Public on the site anyway; no sales figures.
 */
function qikit_month_stats() {
	$month = ( new DateTimeImmutable( current_time( 'Y-m-01' ) ) )->modify( '-1 month' );
	$dq    = array(
		array(
			'year'  => (int) $month->format( 'Y' ),
			'month' => (int) $month->format( 'n' ),
		),
	);
	$count = function ( $type ) use ( $dq ) {
		$q = new WP_Query(
			array(
				'post_type'           => $type,
				'post_status'         => 'publish',
				'date_query'          => $dq,
				'posts_per_page'      => 1,
				'fields'              => 'ids',
				'ignore_sticky_posts' => true,
			)
		);
		return (int) $q->found_posts;
	};
	return array(
		'month'    => $month->format( 'Y-m' ),
		'posts'    => $count( 'post' ),
		'products' => post_type_exists( 'product' ) ? $count( 'product' ) : null,
		'comments' => (int) get_comments(
			array(
				'status'     => 'approve',
				'count'      => true,
				'type__in'   => array( 'comment', 'review' ),
				'date_query' => $dq,
			)
		),
	);
}

/**
 * The 3 products sold most (by quantity) in the last 7 days: name and image only, no figures.
 * Empty without WooCommerce. Reads at most 500 paid orders.
 */
function qikit_top_sellers() {
	if ( ! function_exists( 'wc_get_orders' ) ) {
		return array();
	}
	$orders = wc_get_orders(
		array(
			'type'         => 'shop_order',
			'status'       => array( 'processing', 'completed' ),
			'date_created' => '>' . ( time() - WEEK_IN_SECONDS ),
			'limit'        => 500,
		)
	);
	$qty = array();
	foreach ( $orders as $order ) {
		foreach ( $order->get_items() as $item ) {
			$id = $item->get_product_id();
			if ( $id ) {
				$qty[ $id ] = ( $qty[ $id ] ?? 0 ) + (int) $item->get_quantity();
			}
		}
	}
	arsort( $qty );
	$top = array();
	foreach ( array_keys( $qty ) as $id ) {
		$product = wc_get_product( $id );
		if ( $product ) {
			$top[] = array(
				'name'  => wp_strip_all_tags( $product->get_name() ),
				'image' => (string) wp_get_attachment_image_url( $product->get_image_id(), 'large' ),
			);
		}
		if ( 3 === count( $top ) ) {
			break;
		}
	}
	return $top;
}

function qikit_render_studio() {
	if ( ! current_user_can( 'upload_files' ) ) {
		return;
	}
	$settings = qikit_settings();
	$post     = qikit_studio_post();
	$config   = array(
		'base'      => plugins_url( '/', __FILE__ ),
		'templates' => qikit_template_names(),
		'lang'      => qikit_site_lang(),
		'media'     => esc_url_raw( rest_url( 'wp/v2/media' ) ),
		'og'        => esc_url_raw( rest_url( 'qikit/v1/og' ) ),
		'review'    => esc_url_raw( rest_url( 'qikit/v1/review' ) ),
		'nonce'     => wp_create_nonce( 'wp_rest' ),
		'version'   => QIKIT_VERSION,
		'post'      => $post,
		'site'      => array(
			'name'  => wp_strip_all_tags( get_bloginfo( 'name' ) ),
			// Site-local date (the site's time zone) for the site.season source (admin/season.js).
			'today' => current_time( 'Y-m-d' ),
			// site.last_month / site.month_*: last month's counts (qikit_month_stats).
			'month' => qikit_month_stats(),
			// shop.top1..3_*: this week's best sellers, null without WooCommerce. Only for users who may see
			// the shop's reports (shop managers, admins): an Author can open the Studio but not see what sells.
			'top'   => function_exists( 'wc_get_orders' ) && current_user_can( 'view_woocommerce_reports' ) ? qikit_top_sellers() : null,
		),
		'brand'     => $settings['primary'] ? array( 'color' => array( 'primary' => $settings['primary'] ) ) : null,
		'badge'     => $settings['badge'],
		'i18n'      => array(
			/* translators: %s: template name */
			'invalid'     => __( 'Template "%s" cannot be used:', 'qik-it-posters-reels' ),
			'saving'      => __( 'Saving…', 'qik-it-posters-reels' ),
			// First entry of a choice field's list (e.g. the season): no value.
			'choiceNone'  => __( 'None', 'qik-it-posters-reels' ),
			/* translators: %s: file name */
			'saved'       => __( 'Saved: %s', 'qik-it-posters-reels' ),
			/* translators: %s: error message */
			'saveFailed'  => __( 'Saving failed: %s', 'qik-it-posters-reels' ),
			/* translators: %s: error message */
			'exportFail'  => __( 'Reel export failed: %s', 'qik-it-posters-reels' ),
			/* translators: 1: current frame, 2: number of frames */
			'encoding'    => __( 'Making the reel: frame %1$s of %2$s…', 'qik-it-posters-reels' ),
			/* translators: %s: file size in MB */
			'savingReel'  => __( 'Saving the reel (%s MB)…', 'qik-it-posters-reels' ),
			'ogSet'       => __( 'Set as the share image of the post.', 'qik-it-posters-reels' ),
			'noWebCodecs' => __( 'This browser cannot make videos. Use a current Chrome, Edge or Firefox.', 'qik-it-posters-reels' ),
			'needHttps'   => __( 'Making a reel needs the admin over HTTPS.', 'qik-it-posters-reels' ),
			'renderFail'  => __( 'The preview could not be drawn in this browser.', 'qik-it-posters-reels' ),
			'openOnPhone' => __( 'Open it on your phone: scan the code.', 'qik-it-posters-reels' ),
			'qrAlt'       => __( 'QR code with the address of the saved file', 'qik-it-posters-reels' ),
		),
	);
	?>
	<div class="wrap qikit">
		<h1><?php esc_html_e( 'QIK-IT Studio', 'qik-it-posters-reels' ); ?></h1>
		<?php if ( $post ) : ?>
			<p class="qikit-for">
				<?php
				/* translators: %s: post title */
				printf( esc_html__( 'For: %s', 'qik-it-posters-reels' ), '<a href="' . esc_url( $post['edit'] ) . '">' . esc_html( $post['title'] ) . '</a>' );
				?>
			</p>
		<?php endif; ?>
		<?php if ( qikit_ask_review() ) : ?>
			<div class="notice notice-info inline qikit-review" id="qikit-review">
				<p>
					<?php esc_html_e( 'Enjoying the Studio? A short review on WordPress.org helps others find it.', 'qik-it-posters-reels' ); ?>
					<a class="button button-primary" href="https://wordpress.org/support/plugin/qik-it-posters-reels/reviews/#new-post" target="_blank" rel="noopener"><?php esc_html_e( 'Leave a review', 'qik-it-posters-reels' ); ?></a>
					<button type="button" class="button-link"><?php esc_html_e( "Don't show this again", 'qik-it-posters-reels' ); ?></button>
				</p>
			</div>
		<?php endif; ?>
		<div class="qikit-layout">
			<form class="qikit-controls" id="qikit-form">
				<label><?php esc_html_e( 'Template', 'qik-it-posters-reels' ); ?>
					<select name="template" id="qikit-template"></select>
				</label>
				<label><?php esc_html_e( 'Format', 'qik-it-posters-reels' ); ?>
					<select name="format" id="qikit-format"></select>
				</label>
				<label><?php esc_html_e( 'Language', 'qik-it-posters-reels' ); ?>
					<select name="lang" id="qikit-lang">
						<option value="he">עברית</option>
						<option value="ar">العربية</option>
						<option value="en">English</option>
					</select>
				</label>
				<div id="qikit-fields"></div>
				<p class="description"><?php esc_html_e( 'Tip: put words between asterisks, *like this*, to highlight them where the template supports it.', 'qik-it-posters-reels' ); ?></p>
				<?php if ( $post ) : ?>
					<label class="qikit-check"><input type="checkbox" id="qikit-og" checked> <?php esc_html_e( 'Use the saved poster as the share image (og:image) of this post', 'qik-it-posters-reels' ); ?></label>
				<?php endif; ?>
				<p class="qikit-actions">
					<button type="button" class="button button-primary" id="qikit-save" disabled><?php esc_html_e( 'Save to media library', 'qik-it-posters-reels' ); ?></button>
					<button type="button" class="button" id="qikit-download" disabled><?php esc_html_e( 'Download PNG', 'qik-it-posters-reels' ); ?></button>
					<button type="button" class="button" id="qikit-export" disabled><?php esc_html_e( 'Export reel (MP4) to media library', 'qik-it-posters-reels' ); ?></button>
				</p>
				<p id="qikit-status" class="qikit-status" role="status" aria-live="polite"></p>
			</form>
			<div class="qikit-preview">
				<canvas id="qikit-canvas" aria-label="<?php esc_attr_e( 'Poster preview', 'qik-it-posters-reels' ); ?>"></canvas>
			</div>
		</div>
		<script type="application/json" id="qikit-config"><?php echo wp_json_encode( $config, JSON_HEX_TAG | JSON_HEX_AMP ); ?></script>
	</div>
	<?php
}

/* ---------- Settings (Settings > QIK-IT Posters & Reels) ---------- */

add_action(
	'admin_init',
	function () {
		register_setting(
			'qikit_settings',
			QIKIT_OPTION,
			array(
				'type'              => 'array',
				'sanitize_callback' => 'qikit_sanitize_settings',
				'default'           => array(
					'primary' => '',
					'badge'   => false,
				),
			)
		);
	}
);

function qikit_sanitize_settings( $input ) {
	$input = is_array( $input ) ? $input : array();
	$hex   = isset( $input['primary'] ) ? sanitize_hex_color( $input['primary'] ) : '';
	return array(
		'primary' => $hex ? strtoupper( $hex ) : '',
		'badge'   => ! empty( $input['badge'] ),
	);
}

function qikit_render_settings() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$s = qikit_settings();
	?>
	<div class="wrap">
		<h1><?php esc_html_e( 'QIK-IT Posters & Reels', 'qik-it-posters-reels' ); ?></h1>
		<form method="post" action="options.php">
			<?php settings_fields( 'qikit_settings' ); ?>
			<table class="form-table" role="presentation">
				<tr>
					<th scope="row"><label for="qikit-primary"><?php esc_html_e( 'Brand colour', 'qik-it-posters-reels' ); ?></label></th>
					<td>
						<input type="text" id="qikit-primary" name="<?php echo esc_attr( QIKIT_OPTION ); ?>[primary]" value="<?php echo esc_attr( $s['primary'] ); ?>" placeholder="#1D4ED8" pattern="#[0-9A-Fa-f]{6}" class="regular-text" dir="ltr">
						<p class="description"><?php esc_html_e( 'Hex colour, for example #1D4ED8. Templates use it as their main colour. Some colours are part of a design (a warning sign stays yellow) and do not change. Leave empty for the template colours.', 'qik-it-posters-reels' ); ?></p>
					</td>
				</tr>
				<tr>
					<th scope="row"><?php esc_html_e( '"Made with" credit', 'qik-it-posters-reels' ); ?></th>
					<td>
						<label><input type="checkbox" name="<?php echo esc_attr( QIKIT_OPTION ); ?>[badge]" value="1" <?php checked( $s['badge'] ); ?>> <?php esc_html_e( 'Show a small "made with QIK-IT" line in the posters and reels', 'qik-it-posters-reels' ); ?></label>
						<p class="description"><?php esc_html_e( 'Off by default. Turning it on is optional and unlocks nothing; it helps others find the plugin.', 'qik-it-posters-reels' ); ?></p>
					</td>
				</tr>
			</table>
			<?php submit_button(); ?>
		</form>
	</div>
	<?php
}

add_filter(
	'plugin_action_links_' . plugin_basename( __FILE__ ),
	function ( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=qikit-settings' ) ) . '">' . esc_html__( 'Settings', 'qik-it-posters-reels' ) . '</a>' );
		return $links;
	}
);

/* ---------- Block editor: a panel that opens the Studio for this post ---------- */

add_action(
	'enqueue_block_editor_assets',
	function () {
		$screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
		if ( ! $screen || 'post' !== $screen->base || ! current_user_can( 'upload_files' ) ) {
			return;
		}
		$deps = array( 'wp-plugins', 'wp-element', 'wp-components', 'wp-data', 'wp-i18n', 'wp-editor' );
		if ( version_compare( get_bloginfo( 'version' ), '6.6', '<' ) ) {
			$deps[] = 'wp-edit-post'; // PluginDocumentSettingPanel lived there before 6.6.
		}
		wp_enqueue_script( 'qikit-editor-panel', plugins_url( 'admin/editor-panel.js', __FILE__ ), $deps, QIKIT_VERSION, true );
		wp_add_inline_script( 'qikit-editor-panel', 'window.qikitEditor = ' . wp_json_encode( array( 'studio' => admin_url( 'upload.php?page=qikit' ) ) ) . ';', 'before' );
		wp_set_script_translations( 'qikit-editor-panel', 'qik-it-posters-reels' );
	}
);

/* ---------- Lists and classic screens (e.g. WooCommerce products): a link to the Studio ---------- */

/** True when this user may open the Studio for this saved, public-type post. */
function qikit_can_open_studio( $post ) {
	return $post instanceof WP_Post
		&& ! in_array( $post->post_status, array( 'auto-draft', 'trash' ), true )
		&& is_post_type_viewable( $post->post_type )
		&& current_user_can( 'upload_files' )
		&& current_user_can( 'edit_post', $post->ID );
}

function qikit_studio_url( $post_id ) {
	return add_query_arg( 'post', (int) $post_id, admin_url( 'upload.php?page=qikit' ) );
}

/** "Poster & reel" under each row in the posts, pages and products lists. */
function qikit_row_action( $actions, $post ) {
	if ( qikit_can_open_studio( $post ) ) {
		$actions['qikit'] = '<a href="' . esc_url( qikit_studio_url( $post->ID ) ) . '">' . esc_html__( 'Poster & reel', 'qik-it-posters-reels' ) . '</a>';
	}
	return $actions;
}
add_filter( 'post_row_actions', 'qikit_row_action', 10, 2 );
add_filter( 'page_row_actions', 'qikit_row_action', 10, 2 );

/** Classic edit screens (the block editor has its own panel): a side box with the same link. */
add_action(
	'add_meta_boxes',
	function ( $post_type, $post ) {
		if ( ! $post instanceof WP_Post || use_block_editor_for_post( $post ) || ! is_post_type_viewable( $post_type ) || ! current_user_can( 'upload_files' ) ) {
			return;
		}
		add_meta_box( 'qikit-studio', __( 'Poster & reel', 'qik-it-posters-reels' ), 'qikit_render_meta_box', null, 'side' );
	},
	10,
	2
);

function qikit_render_meta_box( $post ) {
	echo '<p>' . esc_html__( 'Make a poster or a short reel from this post, and use it as the share image.', 'qik-it-posters-reels' ) . '</p>';
	if ( qikit_can_open_studio( $post ) ) {
		echo '<p><a class="button" target="_blank" rel="noopener" href="' . esc_url( qikit_studio_url( $post->ID ) ) . '">' . esc_html__( 'Open in QIK-IT Studio', 'qik-it-posters-reels' ) . '</a></p>';
	}
	echo '<p class="description">' . esc_html__( 'Save the post first: the Studio uses the saved title, excerpt and featured image.', 'qik-it-posters-reels' ) . '</p>';
}

/* ---------- Share image (og:image) of a post ---------- */

add_action(
	'rest_api_init',
	function () {
		register_rest_route(
			'qikit/v1',
			'/og',
			array(
				'methods'             => 'POST',
				'callback'            => 'qikit_rest_set_og',
				'permission_callback' => function ( WP_REST_Request $req ) {
					return current_user_can( 'edit_post', (int) $req['post'] ) && current_user_can( 'upload_files' );
				},
				'args'                => array(
					'post'       => array(
						'type'     => 'integer',
						'required' => true,
					),
					'attachment' => array(
						'type'     => 'integer',
						'required' => true,
					),
				),
			)
		);
	}
);

function qikit_rest_set_og( WP_REST_Request $req ) {
	$post       = (int) $req['post'];
	$attachment = (int) $req['attachment'];
	if ( ! get_post( $post ) || ! wp_attachment_is_image( $attachment ) || ! current_user_can( 'edit_post', $attachment ) ) {
		return new WP_Error( 'qikit_og', __( 'Not an image of this site.', 'qik-it-posters-reels' ), array( 'status' => 400 ) );
	}
	update_post_meta( $post, QIKIT_OG_META, $attachment );
	return array(
		'post'       => $post,
		'attachment' => $attachment,
	);
}

/* ---------- Review request: only in the Studio, after a few saves, gone once answered ---------- */

// Studio files are named qikit-<template>-<format>-<lang>.<ext> (studio.js fileName()).
add_action(
	'add_attachment',
	function ( $attachment_id ) {
		$user = get_current_user_id();
		if ( $user && 0 === strpos( wp_basename( (string) get_attached_file( $attachment_id ) ), 'qikit-' ) ) {
			update_user_meta( $user, QIKIT_SAVES_META, (int) get_user_meta( $user, QIKIT_SAVES_META, true ) + 1 );
		}
	}
);

function qikit_ask_review() {
	$user = get_current_user_id();
	return $user && ! get_user_meta( $user, QIKIT_REVIEW_META, true ) && (int) get_user_meta( $user, QIKIT_SAVES_META, true ) >= QIKIT_REVIEW_AT;
}

add_action(
	'rest_api_init',
	function () {
		register_rest_route(
			'qikit/v1',
			'/review',
			array(
				'methods'             => 'POST',
				'callback'            => function () {
					update_user_meta( get_current_user_id(), QIKIT_REVIEW_META, 1 );
					return array( 'done' => true );
				},
				'permission_callback' => function () {
					return current_user_can( 'upload_files' );
				},
			)
		);
	}
);

add_action(
	'wp_head',
	function () {
		if ( ! is_singular() || qikit_seo_plugin_active() ) {
			return;
		}
		$post_id = get_queried_object_id();
		$image   = wp_get_attachment_image_src( (int) get_post_meta( $post_id, QIKIT_OG_META, true ), 'full' );
		if ( ! $image ) {
			return;
		}
		$tags = array(
			'og:type'         => 'article',
			'og:title'        => wp_strip_all_tags( get_the_title( $post_id ) ),
			'og:url'          => get_permalink( $post_id ),
			'og:image'        => $image[0],
			'og:image:width'  => (string) $image[1],
			'og:image:height' => (string) $image[2],
		);
		foreach ( $tags as $property => $content ) {
			echo '<meta property="' . esc_attr( $property ) . '" content="' . esc_attr( $content ) . '" />' . "\n";
		}
		echo '<meta name="twitter:card" content="summary_large_image" />' . "\n";
		echo '<meta name="twitter:image" content="' . esc_url( $image[0] ) . '" />' . "\n";
	},
	5
);
