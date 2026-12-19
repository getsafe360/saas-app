#!/usr/bin/env bash
# Integration test for the connector plugin against a real WordPress install.
#
# Needs: php (mysqli), a MySQL/MariaDB server reachable with the credentials
# below, git and curl. Downloads WordPress from its GitHub mirror and wp-cli.
#
#   DB_HOST=127.0.0.1 DB_USER=wp DB_PASS=wp DB_NAME=wp ./run.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DIR="$HERE/../../../public/wp-plugin"
WP_VERSION="${WP_VERSION:-7.2}"
WORK="${WORK_DIR:-$(mktemp -d)}"

cd "$WORK"
[ -f wp-cli.phar ] || curl -sSfL -o wp-cli.phar https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar
[ -d wordpress ] || git clone -q --depth 1 --branch "$WP_VERSION" https://github.com/WordPress/WordPress wordpress

WP="php $WORK/wp-cli.phar --allow-root --path=$WORK/wordpress"
[ -f wordpress/wp-config.php ] || $WP config create --dbname="${DB_NAME:-wp}" --dbuser="${DB_USER:-wp}" \
  --dbpass="${DB_PASS:-wp}" --dbhost="${DB_HOST:-127.0.0.1}" --skip-check --quiet
$WP core is-installed 2>/dev/null || $WP core install --url=https://example.test --title=Test \
  --admin_user=admin --admin_password=integration --admin_email=admin@example.test --skip-email --quiet

mkdir -p wordpress/wp-content/plugins/getsafe-360-ai
cp "$PLUGIN_DIR/getsafe-360-ai.php" "$PLUGIN_DIR/uninstall.php" wordpress/wp-content/plugins/getsafe-360-ai/
$WP plugin activate getsafe-360-ai --quiet
$WP eval-file "$HERE/audit-test.php"
$WP eval-file "$HERE/actions-test.php"
$WP eval-file "$HERE/seo-injection-test.php"
$WP eval-file "$HERE/geo-fixes-test.php"
$WP eval-file "$HERE/social-h1-test.php"
$WP eval-file "$HERE/share-image-test.php"
$WP eval-file "$HERE/page-schema-test.php"
$WP eval-file "$HERE/page-jsonld-test.php"
$WP eval-file "$HERE/image-alt-test.php"
$WP eval-file "$HERE/redirect-test.php"
$WP eval-file "$HERE/search-visibility-test.php"
$WP eval-file "$HERE/attachment-pages-test.php"
$WP eval-file "$HERE/canonical-test.php"
$WP eval-file "$HERE/sitemap-test.php"
$WP eval-file "$HERE/article-signals-test.php"
$WP eval-file "$HERE/h1-fallback-test.php"
$WP eval-file "$HERE/schema-repair-test.php"
$WP eval-file "$HERE/page-language-test.php"
$WP eval-file "$HERE/archive-noindex-test.php"
$WP eval-file "$HERE/conditional-get-test.php"
$WP eval-file "$HERE/page-social-images-test.php"
$WP eval-file "$HERE/thin-term-noindex-test.php"
$WP eval-file "$HERE/meta-fallback-test.php"
$WP eval-file "$HERE/title-fallback-test.php"
$WP eval-file "$HERE/viewport-test.php"
$WP eval-file "$HERE/hreflang-default-test.php"
$WP eval-file "$HERE/favicon-test.php"
$WP eval-file "$HERE/crawl-traps-test.php"
$WP eval-file "$HERE/indexnow-test.php"
$WP eval-file "$HERE/archive-schema-test.php"
$WP eval-file "$HERE/output-enhancement-test.php"
$WP eval-file "$HERE/connection-status-test.php"

# The flaw lab needs the site to load itself over HTTP: serve it locally.
PORT="${LOOPBACK_PORT:-8089}"
# No opcache in the server: it runs in its own process, so nothing the
# wp-cli process changes on disk can be served from a stale cache.
PHP_CLI_SERVER_WORKERS=4 php -d opcache.enable=0 -d opcache.enable_cli=0 -d expose_php=0 -S "127.0.0.1:$PORT" -t "$WORK/wordpress" >/dev/null 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT
for _ in $(seq 1 20); do curl -s --noproxy '*' -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.5; done

# The flaw lab (tests/flaw-lab): seed every flaw, check it, reset, check it is gone.
mkdir -p wordpress/wp-content/mu-plugins
cp "$HERE/../../flaw-lab/gs360-flaw-lab.php" wordpress/wp-content/mu-plugins/
$WP config set GS360_FLAW_LAB true --raw --type=constant --quiet
GS360_LOOPBACK="http://127.0.0.1:$PORT" $WP eval-file "$HERE/../../flaw-lab/integration-test.php"
$WP config delete GS360_FLAW_LAB --type=constant --quiet
rm wordpress/wp-content/mu-plugins/gs360-flaw-lab.php

# Deleting the plugin removes everything it stored.
$WP plugin deactivate getsafe-360-ai --quiet
$WP plugin uninstall getsafe-360-ai --quiet
$WP eval-file "$HERE/uninstall-test.php"
