<?php
/**
 * Removes what QIK-IT Posters & Reels stored: its settings, the share-image links on
 * posts and the per-user review-request counters. Posters and reels saved to the media library are the site's own files and stay.
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

delete_option( 'qikit_settings' );
delete_post_meta_by_key( '_qikit_og_image' );
delete_metadata( 'user', 0, 'qikit_saves', '', true );
delete_metadata( 'user', 0, 'qikit_review_done', '', true );
