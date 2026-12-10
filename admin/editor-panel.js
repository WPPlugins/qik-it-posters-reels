/**
 * Block editor: a "Poster & reel" panel in the document sidebar that opens the QIK-IT
 * Studio for this post in a new tab. The Studio reads the SAVED post (title, excerpt,
 * featured image), so the panel asks to save first when there are unsaved changes.
 * Plain script, no build step: uses the wp.* globals WordPress provides.
 */
( function ( wp, cfg ) {
	if ( ! wp || ! cfg ) {
		return;
	}
	var el = wp.element.createElement;
	var __ = wp.i18n.__;
	var Panel = ( wp.editor && wp.editor.PluginDocumentSettingPanel ) || ( wp.editPost && wp.editPost.PluginDocumentSettingPanel );
	if ( ! Panel || ! wp.plugins ) {
		return;
	}

	function QikitPanel() {
		var state = wp.data.useSelect( function ( select ) {
			var editor = select( 'core/editor' );
			return {
				id: editor.getCurrentPostId(),
				dirty: editor.isEditedPostDirty(),
				isNew: editor.isEditedPostNew(),
			};
		}, [] );
		var url = cfg.studio + '&post=' + encodeURIComponent( state.id );
		return el(
			Panel,
			{ name: 'qikit-panel', title: __( 'Poster & reel', 'qik-it-posters-reels' ), className: 'qikit-panel' },
			el( 'p', null, __( 'Make a poster or a short reel from this post, and use it as the share image.', 'qik-it-posters-reels' ) ),
			el(
				wp.components.Button,
				{ variant: 'secondary', href: url, target: '_blank', rel: 'noopener', disabled: state.isNew, __next40pxDefaultSize: true },
				__( 'Open in QIK-IT Studio', 'qik-it-posters-reels' )
			),
			( state.dirty || state.isNew ) && el( 'p', { className: 'description' }, __( 'Save the post first: the Studio uses the saved title, excerpt and featured image.', 'qik-it-posters-reels' ) )
		);
	}

	wp.plugins.registerPlugin( 'qikit-panel', { render: QikitPanel } );
} )( window.wp, window.qikitEditor );
