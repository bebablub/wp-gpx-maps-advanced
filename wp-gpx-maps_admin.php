<?php
/**
 * Admin page: menu, tabs and help.
 *
 * @package WP-GPX-Maps
 */

if (!defined('ABSPATH')) {
	exit;
}

add_action('admin_menu', 'wpgpxmaps_admin_menu');
add_action('admin_notices', 'wpgpxmaps_admin_notices');
add_action('admin_enqueue_scripts', 'wpgpxmaps_admin_assets');

function wpgpxmaps_admin_assets(): void
{
	if (!wpgpxmaps_is_plugin_screen()) {
		return;
	}
	wp_enqueue_style('wpgpxmaps-admin', plugins_url('css/wp-gpx-maps-admin.css', WPGPXMAPS_FILE), array(), WPGPXMAPS_VERSION);
	wp_enqueue_script('wpgpxmaps-admin', plugins_url('js/wp-gpx-maps-admin.js', WPGPXMAPS_FILE), array(), WPGPXMAPS_VERSION, true);
	$strings = wp_json_encode(
		array(
			'copy' => __('Copy', 'wp-gpx-maps'),
			'copied' => __('Copied', 'wp-gpx-maps'),
			'noFile' => __('No file selected', 'wp-gpx-maps'),
			'noResults' => __('Nothing found.', 'wp-gpx-maps'),
		),
		JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT
	);
	wp_add_inline_script('wpgpxmaps-admin', 'window.WPGPXMAPS_ADMIN = ' . (false === $strings ? '{}' : $strings) . ';', 'before');
}

/**
 * Code snippet with a copy button (the button is wired up by js/wp-gpx-maps-admin.js).
 */
function wpgpxmaps_admin_copy_code(string $text): string
{
	return '<span class="wpgpxmaps-copy"><code>' . esc_html($text) . '</code><button type="button" class="button button-small wpgpxmaps-copy-btn" data-copy="' . esc_attr($text) . '">' . esc_html__('Copy', 'wp-gpx-maps') . '</button></span>';
}

function wpgpxmaps_admin_menu(): void
{
	if (current_user_can('manage_options')) {
		add_options_page('WP GPX Maps', 'WP GPX Maps', 'manage_options', 'WP-GPX-Maps', 'wpgpxmaps_admin_page');
	} elseif (current_user_can('publish_posts')) {
		add_menu_page('WP GPX Maps', 'WP GPX Maps', 'publish_posts', 'WP-GPX-Maps', 'wpgpxmaps_admin_page');
	}
}

function wpgpxmaps_is_plugin_screen(): bool
{
	return isset($_GET['page']) && 'WP-GPX-Maps' === sanitize_text_field(wp_unslash($_GET['page'])); // phpcs:ignore WordPress.Security.NonceVerification
}

function wpgpxmaps_admin_notices(): void
{
	if (!current_user_can('manage_options') || !wpgpxmaps_is_plugin_screen()) {
		return;
	}
	if ('' === (string) get_option('wpgpxmaps_googlemapsv3_apikey', '')) {
		echo '<div class="notice notice-warning"><p>' . esc_html__('WP GPX Maps: no Google Maps API key is configured. Maps load with a development watermark until you set one in Settings.', 'wp-gpx-maps') . '</p></div>';
	}
	if ('' === (string) get_option('wpgpxmaps_googlemaps_map_id', '')) {
		echo '<div class="notice notice-info"><p>' . esc_html__('WP GPX Maps: no Google Maps Map ID is configured. Advanced Markers require a Map ID; classic markers are used without one.', 'wp-gpx-maps') . '</p></div>';
	}
}

/**
 * Tabs the current user may open (slug => label).
 *
 * @return array<string, string>
 */
function wpgpxmaps_admin_tabs(): array
{
	$tabs = array('tracks' => __('Tracks', 'wp-gpx-maps'));
	if (current_user_can('manage_options')) {
		$tabs['settings'] = __('Settings', 'wp-gpx-maps');
	}
	$tabs['help'] = __('Help', 'wp-gpx-maps');
	return $tabs;
}

function wpgpxmaps_admin_page(): void
{
	if (!current_user_can('publish_posts') && !current_user_can('manage_options')) {
		wp_die(esc_html__('You do not have permission to access this page.', 'wp-gpx-maps'));
	}

	$tabs = wpgpxmaps_admin_tabs();
	$tab = isset($_GET['tab']) ? sanitize_key(wp_unslash($_GET['tab'])) : 'tracks'; // phpcs:ignore WordPress.Security.NonceVerification
	if (!isset($tabs[$tab])) {
		$tab = 'tracks';
	}

	$gpx_dir = wpgpxmaps_gpx_folder_path();

	echo '<div class="wrap wpgpxmaps-admin"><header class="wpgpxmaps-head"><h1>' . esc_html__('WP GPX Maps', 'wp-gpx-maps') . '</h1><span class="wpgpxmaps-version">v' . esc_html(WPGPXMAPS_VERSION) . '</span></header><hr class="wp-header-end" />';

	if ('' === $gpx_dir || (!is_dir($gpx_dir) && !wp_mkdir_p($gpx_dir))) {
		echo '<div class="notice notice-error"><p>' . esc_html__('The GPX folder could not be created. Create it and make it writable, or upload tracks manually.', 'wp-gpx-maps') . '</p></div>';
	}
	if (!wpgpxmaps_ensure_cache_dir()) {
		echo '<div class="notice notice-warning"><p>' . esc_html__('The cache folder could not be created. Tracks will not be cached and pages may be slower.', 'wp-gpx-maps') . '</p></div>';
	}

	echo '<nav class="wpgpxmaps-tabs" aria-label="' . esc_attr__('WP GPX Maps', 'wp-gpx-maps') . '">';
	foreach ($tabs as $slug => $label) {
		$url = add_query_arg(array('page' => 'WP-GPX-Maps', 'tab' => $slug), admin_url(current_user_can('manage_options') ? 'options-general.php' : 'admin.php'));
		printf(
			'<a class="wpgpxmaps-tab%s" href="%s"%s>%s</a>',
			$slug === $tab ? ' is-active' : '',
			esc_url($url),
			$slug === $tab ? ' aria-current="page"' : '',
			esc_html($label)
		);
	}
	echo '</nav>';

	if ('tracks' === $tab) {
		require_once WPGPXMAPS_DIR . 'wp-gpx-maps_admin_tracks.php';
		wpgpxmaps_admin_tracks_tab($gpx_dir);
	} elseif ('settings' === $tab && current_user_can('manage_options')) {
		require_once WPGPXMAPS_DIR . 'wp-gpx-maps_admin_settings.php';
		wpgpxmaps_admin_settings_tab();
	} else {
		wpgpxmaps_admin_help_tab($gpx_dir);
	}

	echo '</div>';
}

/**
 * Shortcode attributes shown on the help tab (attribute => description).
 *
 * @return array<string, string>
 */
function wpgpxmaps_shortcode_attributes(): array
{
	return array(
		'gpx' => __('Path to the GPX file relative to the site root, or a http(s) URL.', 'wp-gpx-maps'),
		'width' => __('Width of the map and the chart (CSS size, e.g. 100% or 600px).', 'wp-gpx-maps'),
		'mheight' => __('Map height.', 'wp-gpx-maps'),
		'gheight' => __('Chart height; 0 hides the chart.', 'wp-gpx-maps'),
		'mtype' => __('Map type: HYBRID, ROADMAP, SATELLITE, TERRAIN, OSM1 (OpenStreetMap), OSM2 (Thunderforest Cycle), OSM4 (Thunderforest Transport), OSM5 (Thunderforest Landscape), OSM6 (MapTiler Outdoor), OSM7 (MapTiler Topo), OSM8 (MapTiler Landscape). OSM2/4/5 need a Thunderforest key and OSM6-8 a MapTiler key.', 'wp-gpx-maps'),
		'mapstyle' => __('Map style: light (default), dark or auto (follows the visitor\'s light/dark preference). With a Google Maps Map ID the style is applied once on page load.', 'wp-gpx-maps'),
		'mapstyletoggle' => __('Show the light/dark switch button on the map (default true; not shown with a Map ID).', 'wp-gpx-maps'),
		'waypoints' => __('Show the GPX waypoints on the map (default false).', 'wp-gpx-maps'),
		'donotreducegpx' => __('Keep every point instead of reducing long tracks (set in Settings; on after a fresh install).', 'wp-gpx-maps'),
		'pointsoffset' => __('Skip points closer than N meters (default 10).', 'wp-gpx-maps'),
		'elevthreshold' => __('Elevation noise threshold in meters (default 3): smaller altitude changes do not count as climbing or descent.', 'wp-gpx-maps'),
		'distancetype' => __('0 = normal, 1 = flat (ignore altitude), 2 = climb only.', 'wp-gpx-maps'),
		'uom' => __('Distance and altitude unit: 0 = m/m, 1 = ft/mi, 2 = m/km, 3 = m/NM, 4 = m/mi, 5 = ft/NM.', 'wp-gpx-maps'),
		'uomspeed' => __('Speed unit: 0 = m/s, 1 = km/h, 2 = mi/h, 3 = min/km, 4 = min/mi, 5 = knots, 6 = min/100m.', 'wp-gpx-maps'),
		'mlinecolor' => __('Map line color, or several colors separated by spaces (one per track segment).', 'wp-gpx-maps'),
		'glinecolor' => __('Altitude line color (default #0099cc).', 'wp-gpx-maps'),
		'glinecolorspeed' => __('Speed line color (default #f26b1d).', 'wp-gpx-maps'),
		'glinecolorhr' => __('Heart rate line color (default #e5383b).', 'wp-gpx-maps'),
		'glinecoloratemp' => __('Temperature line color (default #7b61c9).', 'wp-gpx-maps'),
		'glinecolorcad' => __('Cadence line color (default #2f9e6e).', 'wp-gpx-maps'),
		'glinecolorgrade' => __('Grade line color (default #6b6b6b).', 'wp-gpx-maps'),
		'showele' => __('Show altitude in the chart (default true).', 'wp-gpx-maps'),
		'showspeed' => __('Show speed in the chart (default false).', 'wp-gpx-maps'),
		'showhr' => __('Show heart rate in the chart (default false).', 'wp-gpx-maps'),
		'showatemp' => __('Show temperature in the chart (default false).', 'wp-gpx-maps'),
		'showcad' => __('Show cadence in the chart (default false).', 'wp-gpx-maps'),
		'showgrade' => __('Show grade in the chart (default false).', 'wp-gpx-maps'),
		'chartfrom1' => __('Minimum value of the altitude axis.', 'wp-gpx-maps'),
		'chartto1' => __('Maximum value of the altitude axis.', 'wp-gpx-maps'),
		'chartfrom2' => __('Minimum value of the speed axis.', 'wp-gpx-maps'),
		'chartto2' => __('Maximum value of the speed axis.', 'wp-gpx-maps'),
		'arrowskm' => __('Draw direction arrows along the track every N kilometers (decimals allowed).', 'wp-gpx-maps'),
		'elevcolor' => __('Color the track red where the grade is steep (default false).', 'wp-gpx-maps'),
		'elevcolorthreshold' => __('Grade in % where the red coloring starts (default 5).', 'wp-gpx-maps'),
		'elevcolormax' => __('Grade in % for full red (default 12).', 'wp-gpx-maps'),
		'showextrememarkers' => __('Show markers for the highest point and the top speed (default true).', 'wp-gpx-maps'),
		'starticon' => __('URL of the start marker image.', 'wp-gpx-maps'),
		'endicon' => __('URL of the end marker image.', 'wp-gpx-maps'),
		'currenticon' => __('URL of the marker that follows the mouse over the chart.', 'wp-gpx-maps'),
		'waypointicon' => __('URL of the default waypoint image.', 'wp-gpx-maps'),
		'currentpositioncon' => __('URL of the marker image for the visitor GPS position.', 'wp-gpx-maps'),
		'attachments' => __('Show images attached to the post along the track (default true).', 'wp-gpx-maps'),
		'nggalleries' => __('NextGEN gallery id(s), comma separated.', 'wp-gpx-maps'),
		'ngimages' => __('NextGEN image id(s), comma separated.', 'wp-gpx-maps'),
		'dtoffset' => __('Seconds between the GPX clock and the camera clock.', 'wp-gpx-maps'),
		'zoomonscrollwheel' => __('Zoom the map with the mouse wheel without Ctrl (default false).', 'wp-gpx-maps'),
		'usegpsposition' => __('Show the visitor position from the browser GPS (default false).', 'wp-gpx-maps'),
		'download' => __('Show a link to download the GPX file (default false; hidden in privacy mode).', 'wp-gpx-maps'),
		'skipcache' => __('Do not use the cache; slow for big files (default false).', 'wp-gpx-maps'),
		'privacymode' => __('Cut the start and end of the track to hide exact locations (default false).', 'wp-gpx-maps'),
		'summary' => __('Print a summary table (default false).', 'wp-gpx-maps'),
		'summarytotlen' => __('Summary: total distance.', 'wp-gpx-maps'),
		'summarymaxele' => __('Summary: maximum elevation.', 'wp-gpx-maps'),
		'summaryminele' => __('Summary: minimum elevation.', 'wp-gpx-maps'),
		'summaryavgele' => __('Summary: average elevation.', 'wp-gpx-maps'),
		'summaryeleup' => __('Summary: total climbing.', 'wp-gpx-maps'),
		'summaryeledown' => __('Summary: total descent.', 'wp-gpx-maps'),
		'summaryavgspeed' => __('Summary: average speed.', 'wp-gpx-maps'),
		'summarytotaltime' => __('Summary: total time, moving time and move ratio.', 'wp-gpx-maps'),
	);
}

function wpgpxmaps_admin_help_tab(string $gpx_dir): void
{
	$relative = wpgpxmaps_relative_path($gpx_dir);

	echo '<div class="wpgpxmaps-card"><h2>' . esc_html__('Quick start', 'wp-gpx-maps') . '</h2>';
	echo '<p>' . esc_html__('Upload a file in the Tracks tab, then copy its shortcode into a post or page.', 'wp-gpx-maps') . '</p>';
	echo '<dl class="wpgpxmaps-examples">';
	echo '<dt>' . esc_html__('Relative path example:', 'wp-gpx-maps') . '</dt><dd>' . wpgpxmaps_admin_copy_code('[sgpx gpx="' . $relative . 'track.gpx"]') . '</dd>'; // phpcs:ignore WordPress.Security.EscapeOutput
	echo '<dt>' . esc_html__('Remote file example:', 'wp-gpx-maps') . '</dt><dd>' . wpgpxmaps_admin_copy_code('[sgpx gpx="https://example.com/track.gpx"]') . '</dd>'; // phpcs:ignore WordPress.Security.EscapeOutput
	echo '<dt>' . esc_html__('All GPX files of a folder:', 'wp-gpx-maps') . '</dt><dd>' . wpgpxmaps_admin_copy_code('[sgpxf folder="' . rtrim($relative, '/') . '"]') . '</dd>'; // phpcs:ignore WordPress.Security.EscapeOutput
	echo '</dl></div>';

	echo '<div class="wpgpxmaps-card"><h2>' . esc_html__('Attributes', 'wp-gpx-maps') . '</h2>';
	echo '<p class="wpgpxmaps-filter"><input type="search" class="regular-text" data-wpgpxmaps-filter="wpgpxmaps-help-table" placeholder="' . esc_attr__('Filter', 'wp-gpx-maps') . '" aria-label="' . esc_attr__('Filter', 'wp-gpx-maps') . '" /></p>';
	echo '<div class="wpgpxmaps-table-wrap"><table id="wpgpxmaps-help-table" class="widefat striped wpgpxmaps-help-table"><tbody>';
	foreach (wpgpxmaps_shortcode_attributes() as $name => $description) {
		echo '<tr><th scope="row"><code>' . esc_html($name) . '</code></th><td>' . esc_html($description) . '</td></tr>';
	}
	echo '</tbody></table></div><p class="wpgpxmaps-empty" hidden>' . esc_html__('Nothing found.', 'wp-gpx-maps') . '</p></div>';
}
