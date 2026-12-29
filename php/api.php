<?php
// Backend for the online dashboard on ordinary PHP hosting (deployed as api/index.php).
// Same protocol as cloudflare/worker.js, but content/site.json and uploads/ are real files.
// Private data (login, unfinished uploads) lives in portfolio-data/, next to public_html.
declare(strict_types=1);

const CONTENT_PATH = 'content/site.json';
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_FAILS = 8;
const FAIL_WINDOW = 15 * 60;
const STAGING_TTL = 24 * 3600;
const REMEMBER = 30 * 24 * 3600;
const SESSION = 12 * 3600;
const COOKIE = '__Host-admin';
const EXTENSIONS = ['webp', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'avif', 'mp4', 'webm', 'woff2', 'woff', 'ttf', 'otf'];
const MAX_MESSAGES = 500;
const NOTIFY_EMAIL = 'studio@adeeb.info'; // until one is saved in the dashboard; same as assets/js/defaults.js
const MESSAGES_PER_HOUR = 6; // from one visitor

const PREVIEW_SIDE = 900; // longest side of the copy visitors get of a design
const REPORT_SIDE = 1200; // report pages hold small text

define('ROOT', dirname(__DIR__));
define('DATA', dirname(ROOT) . '/portfolio-data');

ini_set('display_errors', '0');
ini_set('log_errors', '1');
set_time_limit(300);
ignore_user_abort(true); // a save that has started always finishes
set_error_handler(function (int $no, string $msg, string $file, int $line): bool {
    if (!(error_reporting() & $no)) return false; // silenced with @
    throw new ErrorException($msg, 0, $no, $file, $line);
});

final class HttpError extends Exception
{
    public function __construct(public int $status, public string $error, string $message) { parent::__construct($message); }
}

function reply(array $data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-LiteSpeed-Cache-Control: no-cache');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

// --- Helpers -----------------------------------------------------------------

/** Runs $fn while holding an exclusive lock, so parallel requests take turns. */
function locked(string $name, callable $fn): mixed
{
    $lock = fopen(DATA . "/$name.lock", 'c');
    if (!flock($lock, LOCK_EX)) throw new RuntimeException("Cannot lock $name");
    try { return $fn(); } finally { flock($lock, LOCK_UN); fclose($lock); }
}

/** Readers see either the old file or the new one, never half of it. */
function writeAtomic(string $path, string $data): void
{
    $tmp = $path . '.' . bin2hex(random_bytes(6)) . '.tmp';
    if (file_put_contents($tmp, $data) !== strlen($data)) { @unlink($tmp); throw new RuntimeException("Cannot write $path"); }
    if (!rename($tmp, $path)) { @unlink($tmp); throw new RuntimeException("Cannot replace $path"); }
}

function readJson(int $limit): stdClass
{
    if (!preg_match('~^application/json\b~i', $_SERVER['CONTENT_TYPE'] ?? '')) {
        throw new HttpError(415, 'invalid', 'Content-Type must be application/json.');
    }
    $body = file_get_contents('php://input', false, null, 0, $limit + 1);
    if (strlen($body) > $limit) throw new HttpError(413, 'too_large', 'Request body too large.');
    $value = json_decode($body); // objects stay objects, so {} is not saved back as []
    if (!$value instanceof stdClass) throw new HttpError(400, 'invalid', 'Body must be a JSON object.');
    return $value;
}

function uploadPath(mixed $path): string
{
    // Same rules as validatePath() in admin/store.js.
    if (!is_string($path) || !preg_match('~^uploads/([a-z0-9][a-z0-9._-]{0,120})$~D', $path, $m)
        || str_contains($m[1], '..') || !preg_match('~.\.([a-z0-9]+)$~D', $m[1], $e) || !in_array($e[1], EXTENSIONS, true)) {
        throw new HttpError(400, 'invalid', 'Path not allowed.');
    }
    // Some servers run "x.php.jpg" as PHP; no real upload needs such a name.
    if (preg_match('~\.(php\d*|phtml|phar|pht|cgi|pl|py|sh|shtml)\.~', $m[1])) throw new HttpError(400, 'invalid', 'Path not allowed.');
    return $path;
}

// --- Login -------------------------------------------------------------------

function login_config(): ?array
{
    static $config = false;
    if ($config === false) {
        $config = json_decode((string) @file_get_contents(DATA . '/login.json'), true);
        foreach (['ADMIN_EMAIL', 'ADMIN_KEY_HASH', 'SESSION_SECRET'] as $k) if (empty($config[$k])) $config = null;
    }
    return $config;
}

function sign(string $payload): string
{
    // The password hash is part of the key, so changing the password ends every session.
    $c = login_config();
    return hash_hmac('sha256', $payload, $c['SESSION_SECRET'] . ':' . $c['ADMIN_KEY_HASH']);
}

function isLoggedIn(): bool
{
    if (!login_config() || !preg_match('~^(\d{1,12})\.([0-9a-f]{64})$~D', $_COOKIE[COOKIE] ?? '', $m)) return false;
    return (int) $m[1] > time() && hash_equals(sign($m[1]), $m[2]);
}

function setSession(string $value, int $expires): void
{
    setcookie(COOKIE, $value, ['expires' => $expires, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}

/** Changes the list of failed logins and returns the current count for $who. */
function countFail(string $who, bool $clear): int
{
    return locked('fails', function () use ($who, $clear): int {
        $file = DATA . '/fails.json';
        $all = json_decode((string) @file_get_contents($file), true) ?: [];
        $all = array_filter($all, fn($f) => $f['since'] > time() - FAIL_WINDOW);
        if ($clear) unset($all[$who]);
        else $all[$who] = ['fails' => ($all[$who]['fails'] ?? 0) + 1, 'since' => $all[$who]['since'] ?? time()];
        writeAtomic($file, json_encode($all, JSON_FORCE_OBJECT));
        return $all[$who]['fails'] ?? 0;
    });
}

function login(): void
{
    $c = login_config();
    if (!$c) throw new HttpError(503, 'network', 'Login is not configured yet.');
    $in = readJson(4096);
    $email = $in->email ?? null;
    $key = $in->key ?? null;
    if (!is_string($email) || !is_string($key)) throw new HttpError(400, 'invalid', 'email and key are required.');
    $ip = visitor();
    // Counted before checking, so parallel guesses cannot slip past the limit.
    if (countFail($ip, false) > MAX_FAILS) throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.');
    $okEmail = hash_equals(strtolower(trim($c['ADMIN_EMAIL'])), strtolower(trim($email)));
    $okKey = hash_equals($c['ADMIN_KEY_HASH'], hash('sha256', $key));
    if (!$okEmail || !$okKey) throw new HttpError(401, 'auth', 'Wrong email or password.');
    countFail($ip, true);
    $remember = !empty($in->remember);
    $exp = time() + ($remember ? REMEMBER : SESSION);
    setSession($exp . '.' . sign((string) $exp), $remember ? $exp : 0);
    reply(['ok' => true]);
}

// --- Contact box -------------------------------------------------------------
// messages.json: newest first, [{id, at, name, reply, message, read}]

/** One IPv6 customer owns a whole /64, so those addresses count as one visitor. */
function visitor(): string
{
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'local';
    $packed = @inet_pton($ip);
    return $packed !== false && strlen($packed) === 16 ? bin2hex(substr($packed, 0, 8)) : $ip;
}

/** Passes the messages through $change while holding the lock. */
function changeMessages(callable $change): array
{
    return locked('messages', function () use ($change): array {
        $file = DATA . '/messages.json';
        $body = @file_get_contents($file);
        $all = $body === false ? [] : json_decode($body, true, 16, JSON_THROW_ON_ERROR);
        $next = $change($all);
        if ($next !== $all) writeAtomic($file, json_encode($next, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
        return $next;
    });
}

function receiveMessage(): void
{
    $in = readJson(32 * 1024);
    $text = function (string $key, int $max) use ($in): string {
        $value = $in->$key ?? null;
        if (!is_string($value) || trim($value) === '' || mb_strlen($value) > $max) throw new HttpError(400, 'invalid', "$key is missing or too long.");
        return trim($value);
    };
    $message = ['id' => bin2hex(random_bytes(8)), 'at' => time(), 'name' => $text('name', 100), 'reply' => $text('reply', 150), 'message' => $text('message', 3000), 'read' => false];
    if (($in->website ?? '') !== '') { reply(['ok' => true]); return; } // hidden field: only bots fill it in
    $who = visitor();
    locked('senders', function () use ($who): void {
        $file = DATA . '/senders.json';
        $all = json_decode((string) @file_get_contents($file), true) ?: [];
        $all = array_filter($all, fn($s) => $s['since'] > time() - 3600);
        $sent = $all[$who]['sent'] ?? 0;
        if ($sent >= MESSAGES_PER_HOUR) throw new HttpError(429, 'rate_limited', 'Too many messages. Try again later.');
        $all[$who] = ['sent' => $sent + 1, 'since' => $all[$who]['since'] ?? time()];
        writeAtomic($file, json_encode($all, JSON_FORCE_OBJECT));
    });
    changeMessages(fn($all) => array_slice([$message, ...$all], 0, MAX_MESSAGES));
    reply(['ok' => true], 201);
    // The visitor does not wait for the mail server, and a mail problem never loses the message.
    if (function_exists('litespeed_finish_request')) litespeed_finish_request();
    elseif (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
    try { emailMessage($message); } catch (Throwable $e) { error_log((string) $e); }
}

function emailMessage(array $m): void
{
    $to = json_decode((string) @file_get_contents(ROOT . '/' . CONTENT_PATH))->contact->notifyEmail ?? NOTIFY_EMAIL;
    if (!is_string($to) || !filter_var($to, FILTER_VALIDATE_EMAIL)) return;
    $host = preg_replace('~^www\.~', '', strtolower($_SERVER['SERVER_NAME'] ?? ''));
    if (!preg_match('~^[a-z0-9-]+(\.[a-z0-9-]+)+$~D', $host)) $host = 'localhost.localdomain';
    $encode = fn(string $s): string => '=?UTF-8?B?' . base64_encode($s) . '?=';
    $name = mb_substr(preg_replace('~[\p{C}\s]+~u', ' ', $m['name']) ?? '', 0, 40);
    $headers = ['From' => $encode('موقع أديب') . " <noreply@$host>", 'MIME-Version' => '1.0', 'Content-Type' => 'text/plain; charset=UTF-8', 'Content-Transfer-Encoding' => 'base64'];
    if (filter_var($m['reply'], FILTER_VALIDATE_EMAIL)) $headers['Reply-To'] = $m['reply'];
    $body = "الاسم: {$m['name']}\nللرد: {$m['reply']}\n\n{$m['message']}\n\n--\nرسالة من صندوق التواصل في الموقع. كل الرسائل: https://$host/admin/";
    if (!mail($to, $encode("رسالة جديدة: $name"), chunk_split(base64_encode($body)), $headers)) throw new RuntimeException('Message e-mail was not accepted');
}

/** {read: true} marks everything as read; {delete: id} removes one message. */
function updateMessages(): void
{
    $in = readJson(4096);
    $id = $in->delete ?? null;
    $all = changeMessages(function (array $all) use ($in, $id): array {
        if (is_string($id)) $all = array_values(array_filter($all, fn($m) => $m['id'] !== $id));
        if (($in->read ?? false) === true) $all = array_map(fn($m) => ['read' => true] + $m, $all);
        return $all;
    });
    reply(['messages' => $all]);
}

// --- Uploads -----------------------------------------------------------------
// staging/<id>/meta.json holds {path, size}; staging/<id>/<n> holds each part.

function stagingDir(mixed $id): ?string
{
    if (!is_string($id) || !preg_match('~^[0-9a-f]{32}$~D', $id)) return null;
    $dir = DATA . "/staging/$id";
    return is_dir($dir) ? $dir : null;
}

function stagedMeta(mixed $id): array
{
    $dir = stagingDir($id);
    $meta = $dir ? json_decode((string) @file_get_contents("$dir/meta.json"), true) : null;
    if (!$meta) throw new HttpError(400, 'invalid', 'Unknown upload.');
    return [$dir, $meta];
}

function dropStaged(string $dir): void
{
    foreach (glob("$dir/*") ?: [] as $f) @unlink($f);
    @rmdir($dir);
}

function startUpload(): void
{
    $path = uploadPath($_GET['path'] ?? null);
    $size = filter_var($_GET['size'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($size === false) throw new HttpError(400, 'invalid', 'size is required.');
    if ($size > MAX_FILE_BYTES) throw new HttpError(413, 'too_large', 'File is larger than 100 MB.');
    foreach (glob(DATA . '/staging/*', GLOB_ONLYDIR) ?: [] as $old) {
        if (@filemtime($old) < time() - STAGING_TTL) dropStaged($old);
    }
    $id = bin2hex(random_bytes(16));
    mkdir(DATA . "/staging/$id", 0700);
    writeAtomic(DATA . "/staging/$id/meta.json", json_encode(['path' => $path, 'size' => $size]));
    reply(['ok' => true, 'id' => $id, 'chunk' => CHUNK], 201);
}

function putPart(): void
{
    [$dir, $meta] = stagedMeta($_GET['id'] ?? null);
    $n = filter_var($_GET['part'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 0]]);
    if ($n === false || $n * CHUNK >= $meta['size']) throw new HttpError(400, 'invalid', 'Unknown upload.');
    $expected = min(CHUNK, $meta['size'] - $n * CHUNK);
    $body = file_get_contents('php://input', false, null, 0, $expected + 1);
    if (strlen($body) > $expected) throw new HttpError(413, 'too_large', 'Part is too large.');
    if (strlen($body) !== $expected) throw new HttpError(400, 'invalid', 'Part has the wrong size.');
    writeAtomic("$dir/$n", $body);
    reply(['ok' => true]);
}

/** Joins the parts into one file inside the staging folder and returns its name. */
function assemble(string $dir, array $meta): string
{
    $out = fopen("$dir/whole", 'wb');
    for ($n = 0; $n * CHUNK < $meta['size']; $n++) {
        $in = @fopen("$dir/$n", 'rb');
        if (!$in) { fclose($out); throw new HttpError(400, 'invalid', "Upload for {$meta['path']} is incomplete; please retry."); }
        stream_copy_to_stream($in, $out);
        fclose($in);
    }
    if (!fclose($out) || filesize("$dir/whole") !== $meta['size']) throw new RuntimeException("Cannot assemble {$meta['path']}");
    chmod("$dir/whole", 0644);
    return "$dir/whole";
}

// --- Content -----------------------------------------------------------------

function readContent(): string
{
    $body = @file_get_contents(ROOT . '/' . CONTENT_PATH);
    if ($body === false) throw new HttpError(404, 'not_found', CONTENT_PATH . ' does not exist.');
    return $body;
}

function save(): void
{
    $in = readJson(MAX_JSON_BYTES);
    $revision = $in->revision ?? null;
    $files = $in->files ?? [];
    $deletes = $in->deletes ?? [];
    if (!is_string($revision) || $revision === '') throw new HttpError(400, 'invalid', 'revision is required.');
    if (!($in->content ?? null) instanceof stdClass) throw new HttpError(400, 'invalid', 'content must be a JSON object.');
    if (!is_array($files) || !is_array($deletes)) throw new HttpError(400, 'invalid', 'files and deletes must be arrays.');

    $seen = [];
    $once = function (mixed $value) use (&$seen): string {
        $path = uploadPath($value);
        if (isset($seen[$path])) throw new HttpError(400, 'invalid', "Path used twice: $path");
        $seen[$path] = true;
        return $path;
    };
    $moves = [];
    foreach ($files as $f) {
        $path = $once($f->path ?? null);
        [$dir, $meta] = stagedMeta($f->id ?? null);
        if ($meta['path'] !== $path) throw new HttpError(400, 'invalid', "Upload for $path does not match; please retry.");
        $moves[$path] = [$dir, assemble($dir, $meta)];
    }
    $removals = array_map($once, $deletes);
    $body = json_encode($in->content, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
        | JSON_UNESCAPED_LINE_TERMINATORS | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR) . "\n";

    locked('content', function () use ($revision, $moves, $removals, $body): void {
        $current = readContent();
        if (!hash_equals(hash('sha256', $current), $revision)) {
            throw new HttpError(409, 'conflict', 'The content changed since it was loaded. Reload and apply your edits again.');
        }
        // Files first, then the content that uses them, then the files nothing uses any more.
        foreach ($moves as $path => [, $whole]) {
            if (!rename($whole, ROOT . "/$path")) throw new RuntimeException("Cannot store $path");
            @unlink(previewFile($path));
        }
        writeAtomic(DATA . '/site.previous.json', $current);
        writeAtomic(ROOT . '/' . CONTENT_PATH, $body);
        foreach ($removals as $path) { @unlink(ROOT . "/$path"); @unlink(previewFile($path)); }
    });
    foreach ($moves as [$dir]) dropStaged($dir);
    reply(['ok' => true, 'revision' => hash('sha256', $body), 'removed' => count($removals)]);
}

// --- Public pictures ---------------------------------------------------------
// Visitors never get the full-size designs. .htaccess answers uploads/x.webp with
// previews/x.webp, and sends the first request for each picture here to make that copy.

/** Longest side allowed in public, or null for the site's own pictures (hero, about, brand, partners). */
function publicSide(string $path): ?int
{
    $content = json_decode(readContent(), true);
    foreach (['reports' => 'items', 'work' => 'projects', 'logos' => 'items'] as $section => $list) {
        foreach ($content[$section][$list] ?? [] as $item) {
            if (in_array($path, array_column($item['images'] ?? [], 'src'), true)) return $section === 'reports' ? REPORT_SIDE : PREVIEW_SIDE;
        }
    }
    $used = false;
    array_walk_recursive($content, function ($value) use ($path, &$used): void { $used = $used || $value === $path; });
    return $used ? null : PREVIEW_SIDE;
}

function shrink(string $data, int $side): string
{
    $from = imagecreatefromstring($data);
    $w = imagesx($from);
    $h = imagesy($from);
    $k = min(1, $side / max($w, $h));
    $to = imagecreatetruecolor(max(1, (int) round($w * $k)), max(1, (int) round($h * $k)));
    imagealphablending($to, false);
    imagesavealpha($to, true);
    imagecopyresampled($to, $from, 0, 0, 0, 0, imagesx($to), imagesy($to), $w, $h);
    ob_start();
    try { imagewebp($to, null, 76); } finally { $body = ob_get_clean(); }
    if (!$body) throw new RuntimeException('Cannot shrink picture');
    return $body;
}

function previewFile(string $path): string { return ROOT . '/previews/' . basename($path); }

function sendPreview(string $path): void
{
    $path = uploadPath($path);
    $data = @file_get_contents(ROOT . "/$path");
    if ($data === false) throw new HttpError(404, 'not_found', 'No such picture.');
    $side = publicSide($path);
    if ($side) $data = shrink($data, $side);
    if (!is_dir(ROOT . '/previews')) @mkdir(ROOT . '/previews', 0755);
    writeAtomic(previewFile($path), $data);
    header('Content-Type: ' . (new finfo(FILEINFO_MIME_TYPE))->buffer($data));
    header('Cache-Control: public, max-age=86400');
    header('X-Content-Type-Options: nosniff');
    echo $data;
}

// --- Routing -----------------------------------------------------------------

function handle(): void
{
    $method = $_SERVER['REQUEST_METHOD'];
    $asked = rawurldecode((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH));
    if (in_array($method, ['GET', 'HEAD'], true) && preg_match('~^/+uploads/~', $asked)) { sendPreview('uploads/' . basename($asked)); return; }
    $route = $method . ' ' . preg_replace('~^/api/~', '', (string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH));
    if ($method !== 'GET') {
        $origin = preg_replace('~^https?://~', '', $_SERVER['HTTP_ORIGIN'] ?? '');
        if ($origin === '' || $origin !== ($_SERVER['HTTP_HOST'] ?? '') || ($_SERVER['HTTP_X_PORTFOLIO_ADMIN'] ?? '') !== '1') {
            throw new HttpError(403, 'permission', 'Cross-origin write refused.');
        }
    }
    if ($route === 'GET ping') { reply(['ok' => true, 'mode' => 'cloud', 'messages' => true, 'loggedIn' => isLoggedIn()]); return; }
    if ($route === 'POST message') { receiveMessage(); return; }
    if ($route === 'POST login') { login(); return; }
    if ($route === 'POST logout') { setSession('', 1); reply(['ok' => true]); return; }
    if (!isLoggedIn()) throw new HttpError(401, 'auth', 'Please log in.');
    switch ($route) {
        case 'GET content':
            $body = readContent();
            reply(['content' => json_decode($body, false, 512, JSON_THROW_ON_ERROR), 'revision' => hash('sha256', $body)]);
            return;
        case 'POST upload': startUpload(); return;
        case 'PUT upload': putPart(); return;
        case 'DELETE upload':
            if ($dir = stagingDir($_GET['id'] ?? null)) dropStaged($dir);
            reply(['ok' => true]);
            return;
        case 'POST save': save(); return;
        case 'GET messages': reply(['messages' => changeMessages(fn($all) => $all)]); return;
        case 'POST messages': updateMessages(); return;
    }
    throw new HttpError(404, 'not_found', 'Unknown API endpoint.');
}

try {
    handle();
} catch (HttpError $e) {
    reply(['ok' => false, 'error' => $e->error, 'message' => $e->getMessage()], $e->status);
} catch (Throwable $e) {
    error_log((string) $e);
    reply(['ok' => false, 'error' => 'network', 'message' => 'Internal server error.'], 500);
}
