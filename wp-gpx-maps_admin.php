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
	if (wpgpxmaps_is_plugin_screen()) {
		wp_enqueue_style('wpgpxmaps-admin', plugins_url('css/wp-gpx-maps-admin.css', WPGPXMAPS_FILE), array(), WPGPXMAPS_VERSION);
	}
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

	echo '<div class="wrap wpgpxmaps-admin"><h1>' . esc_html__('WP GPX Maps', 'wp-gpx-maps') . '</h1>';

	if ('' === $gpx_dir || (!is_dir($gpx_dir) && !wp_mkdir_p($gpx_dir))) {
		echo '<div class="notice notice-error"><p>' . esc_html__('The GPX folder could not be created. Create it and make it writable, or upload tracks manually.', 'wp-gpx-maps') . '</p></div>';
	}
	if (!wpgpxmaps_ensure_cache_dir()) {
		echo '<div class="notice notice-warning"><p>' . esc_html__('The cache folder could not be created. Tracks will not be cached and pages may be slower.', 'wp-gpx-maps') . '</p></div>';
	}

	echo '<h2 class="nav-tab-wrapper">';
	foreach ($tabs as $slug => $label) {
		$url = add_query_arg(array('page' => 'WP-GPX-Maps', 'tab' => $slug), admin_url(current_user_can('manage_options') ? 'options-general.php' : 'admin.php'));
		printf(
			'<a class="nav-tab%s" href="%s">%s</a>',
			$slug === $tab ? ' nav-tab-active' : '',
			esc_url($url),
			esc_html($label)
		);
	}
	echo '</h2>';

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
		'distancetype' => __('0 = normal, 1 = flat (ignore altitude), 2 = climb only.', 'wp-gpx-maps'),
		'uom' => __('Distance and altitude unit: 0 = m/m, 1 = ft/mi, 2 = m/km, 3 = m/NM, 4 = m/mi, 5 = ft/NM.', 'wp-gpx-maps'),
		'uomspeed' => __('Speed unit: 0 = m/s, 1 = km/h, 2 = mi/h, 3 = min/km, 4 = min/mi, 5 = knots, 6 = min/100m.', 'wp-gpx-maps'),
		'mlinecolor' => __('Map line color, or several colors separated by spaces (one per track segment).', 'wp-gpx-maps'),
		'glinecolor' => __('Altitude line color (default #3366cc).', 'wp-gpx-maps'),
		'glinecolorspeed' => __('Speed line color (default #ff0000).', 'wp-gpx-maps'),
		'glinecolorhr' => __('Heart rate line color (default #ff77bd).', 'wp-gpx-maps'),
		'glinecoloratemp' => __('Temperature line color (default #ff77bd).', 'wp-gpx-maps'),
		'glinecolorcad' => __('Cadence line color (default #beecff).', 'wp-gpx-maps'),
		'glinecolorgrade' => __('Grade line color (default #beecff).', 'wp-gpx-maps'),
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
		'summarytotaltime' => __('Summary: total time.', 'wp-gpx-maps'),
	);
}

function wpgpxmaps_admin_help_tab(string $gpx_dir): void
{
	$relative = wpgpxmaps_relative_path($gpx_dir);

	echo '<div class="wpgpxmaps-card">';
	echo '<p><b>' . esc_html__('The fastest way to use this plugin:', 'wp-gpx-maps') . '</b> ';
	echo esc_html__('upload a file in the Tracks tab, then copy its shortcode into a post or page.', 'wp-gpx-maps') . '</p>';
	echo '<p>' . esc_html__('Relative path example:', 'wp-gpx-maps') . ' <code>' . esc_html('[sgpx gpx="' . $relative . 'track.gpx"]') . '</code></p>';
	echo '<p>' . esc_html__('Remote file example:', 'wp-gpx-maps') . ' <code>[sgpx gpx="https://example.com/track.gpx"]</code></p>';
	echo '<p>' . esc_html__('All GPX files of a folder:', 'wp-gpx-maps') . ' <code>' . esc_html('[sgpxf folder="' . rtrim($relative, '/') . '"]') . '</code></p>';
	echo '</div><div class="wpgpxmaps-card"><h3>' . esc_html__('Attributes', 'wp-gpx-maps') . '</h3>';
	echo '<div class="wpgpxmaps-table-wrap"><table class="widefat striped wpgpxmaps-help-table"><tbody>';
	foreach (wpgpxmaps_shortcode_attributes() as $name => $description) {
		echo '<tr><th scope="row"><code>' . esc_html($name) . '</code></th><td>' . esc_html($description) . '</td></tr>';
	}
	echo '</tbody></table></div></div>';
}
