# Command reference

Run `rawback <command> --help` for the version-specific help installed on your
machine. Unknown commands and options are rejected. The product is called 出片
in Chinese; the binary, its commands and its help text are `rawback` and
English only.

## Global options

| Option                | Description                                    |
| --------------------- | ---------------------------------------------- |
| `-h`, `--help`        | Show help for the current command              |
| `-V`, `--version`     | Print the CLI version                          |
| `--env <name>`        | Run against one environment from `config.yml`  |
| `--log-level <level>` | Verbosity of `~/.rawback/logs/cli.log`         |
| `-v`, `--verbose`     | Shorthand: `-v` for `debug`, `-vv` for `trace` |

Running `rawback` without arguments shows top-level help.

`--log-level` takes `trace`, `debug`, `info`, `warn`, `error`, `fatal` or
`silent` and only affects the log file — **never** standard output, so `--json`
stays machine-readable at any verbosity. The default is `info`, at which a run
records every failure and nothing else. `RAWBACK_LOG_LEVEL` sets the same thing
for a shell session, and the flag beats it. See
[Configuration](configuration.md#logging) for the file layout and
[`rawback logs`](#rawback-logs) for reading and clearing it.

`--env` accepts any name under `environments:` in `~/.rawback/config.yml`, plus
the reserved name `default` for the file's top-level settings. Without it,
commands use the saved `current:` environment. An unknown name fails and lists
the names that do exist. See
[Configuration](configuration.md#environments) for the file format.

Options that take a local file or directory expand a leading `~` to your home
directory, so `--path=~/Pictures` works even though most shells leave a tilde
after `=` unexpanded. `~user` forms are not expanded.

### Errors

A failed command prints what went wrong on standard error, followed by a
`Hint:` line when there is something to do about it, and exits with a nonzero
status. Failures of a request to the API carry its trace ID, which identifies
the request in the server's logs; quote it when reporting a problem.

| Failure                                              | Hint                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| The session expired and could not be refreshed       | Run `rawback auth --force` (with `--env` when one was given)              |
| The API could not be reached                         | Check your internet connection and the API host (`rawback config view`)   |
| The connection dropped before a reply came           | Try again, but first check whether a change you were making was made      |
| The API's TLS certificate was not trusted            | A proxy that intercepts HTTPS may be in the way; check the API host       |
| The API answered 404, or with something not its JSON | Check the API host with `rawback config view`; a proxy may be in the way  |
| The API refused the request (HTTP 403, no message)   | Report it with the trace ID; signing in again may also help               |
| The request timed out (HTTP 408)                     | Check your internet connection, then try again                            |
| The API is rate-limiting (HTTP 429)                  | Wait a minute, then try again                                             |
| The API failed (HTTP 5xx)                            | Usually temporary; try again, and report the trace ID if it keeps failing |
| The account must confirm its email address first     | Open the confirmation link Rawback emailed you, then try again            |

Errors the server explains itself (a missing journey, a suspended account) keep
the server's message.

## `rawback auth [status]`

Sign in through the browser:

```bash
rawback auth
```

If a valid session already exists, the command asks before replacing it. An
expired session, one whose refresh token the API also refuses, is replaced
without asking. `--force` skips both the current-session check and replacement
confirmation.

| Option     | Description                                                       |
| ---------- | ----------------------------------------------------------------- |
| `--force`  | Reauthenticate without checking or confirming the current session |
| `--qrcode` | Show a QR code to scan with your phone instead of using a browser |

The CLI creates a device session that expires after 10 minutes, prints its
approval URL, and attempts to open it in the system browser. The URL remains
usable if the browser cannot be opened automatically. After you sign in and
approve the request, the CLI checks the session every 10 seconds and stores the
issued credentials. Denied, expired, and already-used sessions do not replace
existing credentials. Network and server failures while creating the session
are retried up to three total attempts. A persistent server failure includes a
trace ID when the API provides one and the raw server error returned by the
device-authentication endpoint.

Sign in with a phone that is already signed in to Rawback:

```bash
rawback auth --qrcode
```

Scan the code with the Rawback app (Profile, then Scan) or the phone's own
camera. The terminal then shows a two-digit number. Approve on the phone only if
it shows the same one. A code lasts two minutes and is replaced by itself; after
five codes nobody scanned, or if the phone declines, the command exits with an
error and existing credentials stay as they were. The code needs a terminal of
71 columns and 20 rows, or 37 columns and 26 rows with the steps under it. In a
smaller terminal, or when the output is not a terminal, the command shows the
link the code holds, to open on the phone.

Check the stored session and display account information:

```bash
rawback auth status
```

`--force` and `--qrcode` are not accepted by `auth status`.

Both commands act on one environment: `rawback --env local auth` signs into
`local` and leaves every other environment's tokens untouched, and
`rawback --env local auth status` reports that environment's session. The status
output names the environment and the API host it queried.

## `rawback config init`

Writes `~/.rawback/config.yml` with the default hosts and a commented template
for every other setting:

```bash
rawback config init [--force]
```

Every other command already does this on its first run, so `config init` is for
restoring the annotated template after editing it away. Without `--force` an
existing file is left untouched and the command reports its path. `--force`
replaces the file outright, discarding any `sftp` credentials and the `current:`
environment it held; it never touches `credentials.json`. On Linux and macOS the
file is written at mode `0600` inside a `0700` directory. Like the other config
commands, it does not require authentication.

## `rawback config view`

Displays the stored `~/.rawback/config.yml` without requiring authentication:

```bash
rawback config view [--json]
```

Human output retains YAML comments and unknown keys, and names the environment
the current invocation would use along with its API host. `--json` converts the
stored mapping to machine-readable JSON and writes no additional prose to
stdout. Both formats replace every `sftp.password` with `[REDACTED]`, including
the ones inside `environments`, and do not include environment overrides or
built-in defaults. The file exists from the first run on any machine where it
can be created, so this normally shows the generated template; a missing or
empty file is still reported as an empty configuration, and malformed or
unreadable files fail with a nonzero exit status.

## `rawback config env list`

Lists the environments defined in `~/.rawback/config.yml`:

```bash
rawback config env list [--json]
```

Each row shows the environment name, its resolved API host, whether
`credentials.json` holds a token pair for it, and which one this invocation
would use. The reserved `default` environment is always listed. Like
`config view`, this command does not require authentication.

## `rawback config use`

Saves the environment later commands should use, without a flag:

```bash
rawback config use local
```

This writes `current:` into `~/.rawback/config.yml`, preserving comments and
every other key. The name must already exist under `environments:`, or be
`default`; anything else fails and lists the valid names. **Rawback Desktop
reads the same setting**, so it follows this choice on its next launch — use
`--env` instead for a one-off command that should not move Desktop.

## `rawback credentials`

Manage upload credentials. `credentials` can be shortened to `cred`, and
`delete` can be shortened to `del`.

```bash
rawback cred list
rawback cred add --name "Laptop"
rawback cred del 7
```

### `list`

Lists ID, name, status, creation time, and last-used time. Existing passwords are
never returned.

```bash
rawback cred list [--json]
```

### `add`

Creates a server-generated password and shows it once. The name is prompted for
when omitted and may contain up to 50 characters.

```bash
rawback cred add [--name <name>] [--json]
```

### `delete`

Deletes the positive numeric credential ID after confirmation:

```bash
rawback cred delete <id> [--force] [--json]
```

`--force` skips confirmation and is required for non-interactive deletion.

## `rawback camera`

Controls a Canon camera over CCAPI, where the camera is the HTTP server. Enable
CCAPI in the camera's Wi-Fi menu before the first connection.

```bash
rawback camera <command> [options]
```

### Camera targets

Every camera command resolves its target in this order:

1. the `connect` positional URL
2. `--camera <url>`
3. the `RAWBACK_CAMERA_URL` environment variable (an empty value counts as unset)
4. the saved default in `~/.rawback/cameras.json`

| Option           | Purpose                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `--camera <url>` | `http://user:password@192.168.0.1:8080`. A password containing `@` or `:` must be percent-encoded (`%40`, `%3A`).      |
| `--insecure`     | Accept the camera's self-signed TLS certificate. Only valid for an `https://` target, and remembered per saved camera. |
| `--timeout <ms>` | Per-request deadline, default `12000`. `0` disables it.                                                                |
| `--refresh`      | Ignore the cached capability map and re-read it from the camera.                                                       |
| `--json`         | Machine-readable output.                                                                                               |

Connecting reads the camera's capability map and caches it, so later commands
skip four round-trips. The cache is keyed on firmware and serial: swap a
different body onto the same address and it is replaced automatically.

### `camera connect`

```bash
rawback camera connect [url] [--name <label>] [--save-password] [--no-default] [--json]
```

Verifies the camera, saves it, and makes it the default target. `--save-password`
writes the CCAPI password to `~/.rawback/cameras.json` in plain text; without it
only the user name is stored.

### `camera list`, `camera use`, `camera forget`

```bash
rawback camera list [--json]
rawback camera use <id> [--json]
rawback camera forget <id> [--force] [--json]
```

These read and write the saved-camera file only, so they work with no camera
present. `list` never prints a password. `forget` asks for confirmation unless
`--force` is given.

### `camera info`, `camera status`

```bash
rawback camera info [--json]
rawback camera status [--json]
```

`info` reports model, firmware, serial, lens, and storage. `status` reports
battery, temperature, current storage and directory, and remaining capacity,
plus every battery including a grip's (`batteries`), the mounted lens (`lens`),
and a Power Zoom Adapter's state (`powerZoom`). Anything the camera does not
advertise comes back as `null` and is named in the `unsupported` array rather
than failing the command.

### `camera shoot`

```bash
rawback camera shoot [--af|--no-af] [--manual <half_press|full_press|release>] [--force] [--json]
```

Releases the shutter. Accumulated events are cleared first, so `addedContents`
in the response names the file this command produced. Confirms first unless
`--force`; `--json` requires `--force`, because a script cannot answer a prompt.
The same rule applies to every command below that changes the camera.

### `camera record`

```bash
rawback camera record start [--movie-mode] [--force] [--json]
rawback camera record stop [--force] [--json]
rawback camera record status [--json]
```

Starts and stops movie recording. On a body with a movie-mode control, `start`
refuses while movie mode is off unless `--movie-mode` switches it on first.
`status` reports movie mode and the recording time left.

### `camera focus`

```bash
rawback camera focus af|stop [--force] [--json]
rawback camera focus near|far [--steps <1|2|3>] [--force] [--json]
```

`af` starts autofocus and `stop` cancels it. `near` and `far` move the focus
by one step: `1` is the finest, `3` the coarsest.

### `camera zoom`

```bash
rawback camera zoom [--json]
rawback camera zoom <position> [--force] [--json]
rawback camera zoom wide|tele|stop [--force] [--json]
```

With no value, reports every zoom control the body has: a PowerShot's zoom
position and range, and a Power Zoom Adapter's action and state. A whole number
zooms a PowerShot to that position; `wide`, `tele` and `stop` drive the adapter.

### `camera clock`

```bash
rawback camera clock [show] [--json]
rawback camera clock sync [--force] [--json]
```

`sync` sets the camera to this computer's local time and UTC offset, then reads
the clock back. The offset already includes daylight saving, so the camera's own
daylight-saving flag is turned off rather than adding a second hour.

### `camera owner`

```bash
rawback camera owner [show] [--json]
rawback camera owner set [--copyright <text>] [--author <text>] [--owner-name <text>] [--nickname <text>] [--force] [--json]
rawback camera owner clear <copyright|author|owner-name|nickname> [--force] [--json]
```

Reads and sets the details the camera writes into every file it records. `set`
checks that the camera supports every field it was given before writing any.

### `camera settings`

```bash
rawback camera settings list [--json]
rawback camera settings get <name> [--json]
rawback camera settings set <name> <value> [--int] [--force] [--json]
```

`list` reports every setting the camera returns, under the camera's own names,
so any row's name can be passed straight to `get` or `set`. Structured values
such as `stillimagequality` and `wbshift` print as JSON.

`get` returns `value` plus either `ability` (a list of choices) or `range`
(`min`, `max`, `step`). Settings whose ability is a range — the colour
temperatures, focus-bracketing shot count and increment, and sound-recording
levels — are read as ranges automatically, so a locked setting reports `null`
rather than `0`. `set` writes the value and reads back what the camera accepted.

### `camera contents`

```bash
rawback camera contents storages [--json]
rawback camera contents dirs <storage> [--json]
rawback camera contents list <storage> <directory> [--type <t>] [--page <n> | --all [--order <asc|desc>]] [--json]
rawback camera contents info <locator> [--json]
rawback camera contents get <locator> --output <path> [--kind <main|thumbnail|display|embedded>] [--overwrite] [--json]
rawback camera contents delete <locator> [--force] [--json]
rawback camera contents protect|archive <locator> [on|off] [--force] [--json]
rawback camera contents rate <locator> <off|1-5> [--force] [--json]
rawback camera contents rotate <locator> <0|90|180|270> [--force] [--json]
rawback camera contents xmp <locator> <attributes> [--force] [--json]
rawback camera contents geotag <locator> --lat <deg> --lon <deg> [--alt <m>] [--time <iso>] [--force] [--json]
rawback camera contents rmdir <storage> <directory> [--force] [--json]
```

A **locator** is the string the camera returns from `contents list`; pass it back
verbatim. Bodies on CCAPI 1.4 (the EOS R6 Mark III, R5 Mark II, R1, …) file every
directory under a folder — `DCIM` for stills, `XFVC`/`CRM` for movie reels — which
`contents dirs` prints as part of each path. `list` takes the directory as a bare
name (`100CANON`, looked up on the card and preferring `DCIM`), as
`DCIM/100CANON`, or as a locator printed by `dirs`.

`get` streams to disk rather than buffering, so a RAW file costs no memory. Point
`--output` at a directory to keep the camera's own filename. An existing file is
never replaced without `--overwrite`. `--all` streams every page instead of one;
`--order` applies only to `--all`, because the camera rejects it on a single page.

The editing actions change one file on the card and confirm first unless
`--force`. `protect` and `archive` default to `on`. `xmp` inserts raw
attributes into the file's XMP `rdf:Description` tag, for example
`'xmlns:C=http://canon.com/camera/1.0/ C:Yaw=261.9'`. `geotag` writes the full
EXIF GPS block the camera requires from decimal degrees: WGS-84, the UTC time
and date of `--time` (default now), and sea level unless `--alt` is given. A
protected file refuses every change until it is unprotected. `rmdir` deletes a
directory and every file in it.

### `camera card`

```bash
rawback camera card format <storage> [--force] [--json]
```

Formats a card, erasing every file on it. The storage name is checked against
the camera's own list first, and without `--force` it has to be typed back.

### `camera liveview`

```bash
rawback camera liveview start [--size <off|small|medium>] [--display <on|keep|off>] [--force] [--json]
rawback camera liveview frame <output> [--detail] [--json]
rawback camera liveview stream --output-dir <dir> [--frames <n>] [--duration <s>] [--json]
rawback camera liveview stop [--json]
```

`frame --detail` also reads the frame's incidental information: the AF frames,
the electronic level (posture, roll and pitch), the zoom rectangle, and the
YRGB histogram. The terminal shows a summary; `--json` carries all of it under
`detail`.

`stream` runs until Ctrl-C, `--frames`, or `--duration`, writing numbered JPEGs.
A body that serves no multipart stream is read over the chunked `scroll` stream
instead. `--output-dir -` writes raw JPEG bytes to stdout instead and cannot be
combined with `--json`. `stop` releases every live-view resource and is safe to
run when the camera is already idle — it is the recovery command after a killed
stream.

### `camera rtp`

```bash
rawback camera rtp start --ip <address> [--force] [--json]
rawback camera rtp status [--json]
rawback camera rtp sdp <output> [--overwrite] [--json]
rawback camera rtp stop [--json]
```

The camera pushes live view over RTP to `--ip` rather than serving it. `sdp`
saves the session description a player needs to receive it, for example
`ffplay -protocol_whitelist file,udp,rtp live.sdp`. `start` confirms first
unless `--force`; `stop` does not, since it only frees the camera.

### `camera cert`

```bash
rawback camera cert <output> [--overwrite] [--json]
```

Saves the camera's root TLS certificate, PEM or DER as the camera serves it,
and prints the `openssl` command that shows its SHA-256 fingerprint. Compare
that with the camera's menu before deciding to connect with `--insecure`.

### `camera events`

```bash
rawback camera events poll [--wait] [--timeout-kind <short|long>] [--json]
rawback camera events watch [--count <n>] [--duration <s>] [--json]
rawback camera events clear [--force] [--json]
```

`poll --wait` holds the request until something changes, in the style the
camera's CCAPI version takes (`timeout=long` from 1.1, `continue=on` on 1.0).
`watch` streams changes until Ctrl-C, `--count`, or `--duration`. Every event
carries `changedKeys`, which lists every key the camera reported, including ones
the client does not model.

### `camera api`

```bash
rawback camera api --list [--namespace <ns>] [--mutating] [--json]
rawback camera api <id> [--arg key=value ...] [--describe] [--force] [--json]
```

Reaches every catalogued CCAPI endpoint by ID, including ones without a dedicated
command. `--arg` is repeatable and is validated against the endpoint's declared
parameters before any connection is attempted. `--describe` prints an endpoint
without calling the camera. Endpoints that change the camera need `--force` in a
script.

JSON parameters are checked member by member, because the camera ignores a key
it does not know. Object-valued settings take objects —
`--arg 'value={"raw":"craw","jpeg":"large_fine"}'` for
`shooting.setStillImageQuality`, `{"ba":0,"mg":0}` for
`shooting.setWhiteBalanceShift` — and picture-style parameters use the names
`--describe` shows (`sharpnessStrength`, not `sharpness_strength`).

Binary endpoints are not in this catalogue; use `camera contents get`,
`camera liveview frame`, `camera liveview stream`, `camera rtp sdp`, and
`camera cert` instead.

### `camera interactive`

```bash
rawback camera interactive
```

A full-screen explorer over the same catalogue: `↑`/`↓` to move, `enter` to run,
`/` to filter, `[`/`]` to scroll a long result, `q` to quit. Requires a terminal;
use `camera api` in scripts. Aliased as `camera tui`.

### Long-running camera commands

`camera liveview stream` and `camera events watch` emit **NDJSON** under `--json`
— one object per frame or event, then a final summary object such as
`{"stopped":true,"frames":183,"seconds":30.2,"reason":"signal"}`. This is a
deliberate exception to the single-document rule, because buffering an unbounded
stream would defeat the purpose; the summary is how a consumer distinguishes a
clean end from a truncated one.

The first Ctrl-C stops the stream, releases the camera, and exits `0` — a
user-requested stop is a success. A second Ctrl-C exits `130` without waiting for
the release, and names the command that will clear it.

### Camera troubleshooting

| Message                                              | Cause                                                                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `The camera ... refused the connection`              | A camera serves one client at a time. Close the Canon app, Rawback Desktop, or a browser tab holding the session. |
| `The camera rejected those credentials`              | The CCAPI user name or password does not match the camera's menu.                                                 |
| `CCAPI is not enabled on this camera`                | Enable CCAPI in the camera menu, then run `rawback camera connect` again.                                         |
| `This camera does not advertise "<endpoint>"`        | The body or firmware does not support it. `rawback camera api --list` shows what it does.                         |
| `The camera's TLS certificate could not be verified` | Expected for a Canon body over HTTPS. Re-run with `--insecure`.                                                   |

## `rawback photos search`

Finds photos by describing them, instead of assembling the filters by hand:

```bash
rawback photos search "from 2012, all images in NYC"
```

The server translates the request into the same structured filters
`rawback photos list` takes, then prints how it read the request above the
results — a summary line plus one field per filter it applied.

| Option                 | Description                                                      | Default |
| ---------------------- | ---------------------------------------------------------------- | ------- |
| `<prompt>`             | What to look for, in plain language (required)                   | —       |
| `--ai-search-id <id>`  | Reuse an earlier interpretation instead of spending an AI credit | —       |
| `--near <lat,lng>`     | Only photos taken near this point, in degrees                    | —       |
| `--radius <meters>`    | Meters around `--near`, up to 500000                             | `1000`  |
| `--sort <order>`       | `newest`, `rating`, or `distance` (needs `--near`)               | newest  |
| `--page <number>`      | Positive result page                                             | `1`     |
| `--page-size <number>` | Results per page, from 1 through 100                             | `24`    |
| `--json`               | Print machine-readable JSON                                      | `false` |

Translating a prompt costs one AI credit. The reply carries an `aiSearch.id`,
and passing it back replays that interpretation for free — so paging through a
result set is charged once, not once per page. The command prints the exact
line to run next:

```bash
rawback photos search "from 2012, all images in NYC" --ai-search-id abc123 --page 2
```

Pass the id together with the prompt it came from, never on its own. The server
prefers the id and quietly re-translates the prompt if the id has expired, so a
stale id costs a credit rather than failing the command.

With `--json` the same detail arrives as an `aiSearch` object beside `photos`
and `pageInfo`, so a script can page without re-charging.

Unlike `rawback photos list`, a search applies no default rating filter — a
plain-language request should not be silently narrowed to 3 stars and up. Pass
`--rate` on `photos list` if you want one.

## `rawback photos list`

Lists the authenticated photo library as a table, or as a `photos` and
`pageInfo` JSON object with `--json`.

```bash
rawback photos list [options]
```

| Option                        | Description                                                   | Default |
| ----------------------------- | ------------------------------------------------------------- | ------- |
| `--prompt <text>`             | Plain-language request, combined with the filters below       | —       |
| `--ai-search-id <id>`         | Reuse a previous `--prompt` interpretation (needs `--prompt`) | —       |
| `--search <text>`             | Search filenames and photo metadata                           | —       |
| `--status <value>`            | Filter by photo status                                        | —       |
| `--camera-make <value>`       | Filter by camera make                                         | —       |
| `--camera-model <value>`      | Filter by camera model                                        | —       |
| `--lens-model <value>`        | Filter by lens model                                          | —       |
| `--captured-after <time>`     | ISO date/time or Unix timestamp in seconds                    | —       |
| `--captured-before <time>`    | ISO date/time or Unix timestamp in seconds                    | —       |
| `--aperture-min <number>`     | Minimum aperture                                              | —       |
| `--aperture-max <number>`     | Maximum aperture                                              | —       |
| `--focal-length-min <number>` | Minimum focal length in millimeters                           | —       |
| `--focal-length-max <number>` | Maximum focal length in millimeters                           | —       |
| `--rate <0-5>`                | Include one or more ratings                                   | `3,4,5` |
| `--city <value>`              | Filter by city                                                | —       |
| `--country <value>`           | Filter by country                                             | —       |
| `--has-gps`                   | Include only photos with GPS coordinates                      | `false` |
| `--near <lat,lng>`            | Only photos taken near this point, in degrees                 | —       |
| `--radius <meters>`           | Meters around `--near`, up to 500000                          | `1000`  |
| `--sort <order>`              | `newest`, `rating`, `relevance`, or `distance`                | newest  |
| `--permission <value>`        | Filter by access: `private`, `protected`, `public`            | —       |
| `--page <number>`             | Positive result page                                          | `1`     |
| `--page-size <number>`        | Results per page, from 1 through 100                          | `24`    |
| `--json`                      | Print machine-readable JSON                                   | `false` |

Multi-value options can be repeated or comma-separated:

```bash
rawback photos list --status completed --status processing
rawback photos list --camera-make Canon,Sony --rate 4,5
```

Photo statuses are `pending`, `processing`, `completed`, and `failed`.

Minimum values cannot exceed their corresponding maximum values. Capture dates
must form a valid chronological range.

`--prompt` composes with every filter above, and anything you set explicitly
wins over the AI's reading of the prompt. Supplying `--prompt` also drops the
`3,4,5` rating default, for the reason given under
[`rawback photos search`](#rawback-photos-search).

`--near` keeps photos whose GPS position lies within `--radius` meters of the
point; photos without GPS never match. `--sort distance` lists the nearest
first and needs `--near`; `--sort relevance` ranks by `--search` and needs it.
Both are refused rather than silently falling back to newest-first.

```bash
rawback photos list --near 37.7749,-122.4194 --radius 2000 --sort distance
rawback photos list --permission public   # everything you have published
```

`--permission` matches each photo's own access setting. A private photo in a
shared journey is still `private` here, because journey access is contextual.

## `rawback photos permission`

Sets who can see one or more photos:

```bash
rawback photos permission <level> <image-ids..>
rawback photos permission public 12 13 14
rawback photos permission private 12,13 --json
```

| Level       | Who can see the photo                                                      |
| ----------- | -------------------------------------------------------------------------- |
| `private`   | Only you. The default for every upload                                     |
| `protected` | Anyone signed in to Rawback                                                |
| `public`    | Anyone, and the photo is listed in [Spots](#rawback-spots) when it has GPS |

Journeys and share links you created keep working for private photos: a journey
you shared still shows its photos to the people you shared it with, whatever
each photo's own level.

Each photo is updated separately. One failure does not stop the rest, but the
command exits `1` if any photo could not be updated. With `--json` the output is
`{ permission, results: [{ id, ok, permission, error }], succeeded, failed }`.

## `rawback photos check`

Checks whether supported local photo and RAW files are already in the
authenticated Rawback library:

```bash
rawback photos check --path <file-or-directory> [--json]
```

| Option          | Description                                              | Default |
| --------------- | -------------------------------------------------------- | ------- |
| `--path <path>` | Required image/RAW file or recursively scanned directory | —       |
| `--json`        | Print a machine-readable result report                   | `false` |

The command reports every discovered file as `present`, `absent`, or `unknown`.
Present files include the matching Rawback image ID. JSON output contains a
`files` array and `summary` counts; unavailable image IDs and reasons are
represented by `null`.

Interactive terminals show staged progress for file scanning, metadata reading,
and the Rawback check. Redirected output remains line-oriented, and `--json`
prints only the machine-readable report.

Matching uses the exact upload identity shared with Rawback Desktop and the
upload service: the local basename plus its EXIF capture time. It is not a
byte-content comparison. A missing capture time, unreadable metadata, or failed
API batch produces an `unknown` result. The complete report is still printed,
but the command exits nonzero when any result is unknown. Finding an existing
photo is a normal successful result.

Directories use the same supported extensions and symlink behavior as
`photos upload`. Metadata workers use the shared `metadata.concurrency` setting
when configured and otherwise use automatic CPU- and memory-aware sizing; see
[Configuration and uploads](configuration.md#metadata-concurrency).

## `rawback photos upload`

Uploads one supported image or RAW file, or recursively scans and uploads a
directory:

```bash
rawback photos upload --path <file-or-directory> [options]
```

| Option                   | Description                                                 | Default |
| ------------------------ | ----------------------------------------------------------- | ------- |
| `--path <path>`          | Required image/RAW file or recursively scanned directory    | —       |
| `--concurrency <number>` | Parallel SFTP transfers; integer from 1 through 16          | `4`     |
| `--dry-run`              | Report pending/skipped files, bytes, and estimated duration | `false` |
| `--recheck`              | Ignore local upload history; ask the server about each file | `false` |

Upload setup and safety behavior are covered in
[Configuration and uploads](configuration.md). Unsupported files are skipped
during directory scans; the command fails if the selected path contains no
supported files. Exact duplicates use the filename plus the locally extracted
EXIF capture time; duplicate-check failures do not block the SFTP upload.
Local EXIF workers are controlled separately by `metadata.concurrency` in the
shared configuration file.

After the transfer, the server is asked which uploaded photos it now holds; the
summary reports them as Confirmed, and any it does not have as Unconfirmed (they
upload again next time). Acknowledged files are remembered in
`~/.rawback/upload-ledger.jsonl`, shared with Rawback Desktop, so the next run
skips them before reading metadata; see
[Upload acknowledgements](configuration.md#upload-acknowledgements).

## `rawback spots`

Browses public photography Spots: places where Rawback photographers published
photos. Spots are public, so these commands also work signed out.

```bash
rawback spots list [--near <lat,lng> [--radius <meters>]] [--featured]
rawback spots view <id>
rawback spots sun <id> --date <YYYY-MM-DD>
```

`spots list` options:

| Option                 | Description                               | Default |
| ---------------------- | ----------------------------------------- | ------- |
| `--near <lat,lng>`     | Only spots near this point, nearest first | —       |
| `--radius <meters>`    | Meters around `--near`, up to 500000      | `1000`  |
| `--featured`           | Rank by community reactions instead       | `false` |
| `--page <number>`      | Positive result page                      | `1`     |
| `--page-size <number>` | Spots per page, from 1 through 100        | `24`    |
| `--json`               | Print `spots` and `pageInfo` as JSON      | `false` |

A spot ID looks like `18-240801-157013`. `spots view <id>` lists the photos
published there with photographer, camera and exposure settings, and takes
`--page`, `--page-size` and `--json`.

`spots sun <id> --date 2026-06-21` prints sunrise, sunset, and the morning and
evening golden hours for that local date, in the spot's own time zone, with the
sun's azimuth at sunrise and sunset. `--photo-id <id>` uses one published
photo's exact position inside the spot. `--json` prints the times as RFC 3339
timestamps next to the IANA `timezone`.

To publish your own photos to Spots, set them `public` with
[`rawback photos permission`](#rawback-photos-permission).

## `rawback videos`

Lists, uploads, and manages videos. Videos upload directly to storage rather
than over SFTP: the CLI asks the API for a multipart plan, PUTs each part to a
presigned URL, and then confirms so the record is saved. Parts are read from
disk on demand, so a very large file is never held in memory.

### `videos list`

```bash
rawback videos list [options]
```

| Option                 | Description                                                                                       | Default |
| ---------------------- | ------------------------------------------------------------------------------------------------- | ------- |
| `--page <number>`      | Page number                                                                                       | `1`     |
| `--page-size <number>` | Items per page, 1 through 100                                                                     | `24`    |
| `--hashtag <tag>`      | Only videos carrying any of these hashtags, case-insensitive; repeat or comma-separate            | —       |
| `--search <text>`      | Match titles and descriptions in either language, hashtags, file names and transcripts (2+ chars) | —       |
| `--json`               | Output machine-readable JSON                                                                      | `false` |

### `videos get`

```bash
rawback videos get <id> [--json]
```

Shows one video: its title and description in English and, when set, Chinese,
its hashtags, links, uploaded subtitles, audio attachments, file details and
playback URL. `view` is an alias. `--json` prints `{ "video": ... }`.

### `videos upload`

```bash
rawback videos upload --file <path> [options]
```

| Option               | Description                                                                      | Default |
| -------------------- | -------------------------------------------------------------------------------- | ------- |
| `--file <path>`      | Required video file to upload                                                    | —       |
| `--thumbnail <path>` | JPEG, PNG, or WebP poster instead of an extracted frame                          | —       |
| `--transcript`       | Extract and upload audio for server transcription; use `--no-transcript` to skip | `true`  |
| `--json`             | Output machine-readable JSON                                                     | `false` |

Supported containers are `.mp4`, `.m4v`, `.mov`, `.webm`, `.mkv`, `.avi`,
`.mpeg`/`.mpg`, `.3gp`, and `.ts`, up to 100 GB. The CLI uses FFprobe and FFmpeg
to read metadata, extract a poster, and split an audio track when present.
A video without an audio track does not produce a transcript.

For each of `ffmpeg` and `ffprobe`, the executable on `PATH` takes precedence
over its bundled copy. If only one is on `PATH`, the other uses its bundled
copy when available. See [video tool setup](configuration.md#video-tools).

Thumbnail/audio preparation or attachment failures are best-effort: warnings go
to stderr and the video body continues uploading. A completed body upload exits
successfully even when an attachment is missing. JSON stdout remains `{ "video":
... }`, without warning prose. Uploading audio does not mean transcription has
completed; view the background job's status and text on the web video page.

### `videos repair`

```bash
rawback --env local videos repair --id 7 --file ~/Movies/hike.mp4
```

| Option               | Description                                                                    | Default |
| -------------------- | ------------------------------------------------------------------------------ | ------- |
| `--id <id>`          | Required positive integer identifying a completed video                        | —       |
| `--file <path>`      | Required original uploaded video file                                          | —       |
| `--thumbnail <path>` | JPEG, PNG, or WebP poster; explicitly replaces an existing poster              | —       |
| `--transcript`       | Attach missing audio; use `--no-transcript` to repair only the poster          | `true`  |
| `--json`             | Output `{ "videoId": ..., "attachments": { "thumbnail": ..., "audio": ... } }` | `false` |

Each attachment result contains `status` (`repaired`, `skipped`, or `failed`) and
`reason`. A partial failure preserves successful repairs, emits the JSON result
when requested, and exits nonzero. Validation and metadata failures exit nonzero
before any attachment is written. Repeating a completed repair skips existing
assets; no video body is uploaded or new video record created.

Repair compares the original filename, byte size, MIME type, dimensions, audio
presence, and duration (within one second). These are consistency checks, not a
content-hash identity guarantee. Renamed or transcoded copies are rejected.
Existing audio, and pending, processing, completed, failed, or skipped transcript
jobs are preserved. Failed or disabled transcription jobs require server-side
attention; attachment repair does not restart them.

Repair requires a server exposing the `audioChunkCount` GraphQL field. For
transcription enablement and recovery limits, see
[video configuration](configuration.md#video-uploads-and-transcription).

### `videos update`

```bash
rawback videos update --id <id> [options]
rawback videos update --id 7 --title-zh "海港清晨" --hashtag travel,旅行
rawback videos update --id 7 --link "https://example.com/notes|Notes|笔记"
```

English is a video's default language; the Chinese title and description are
optional and shown to people using Rawback in Chinese.

| Option                    | Description                                                                   |
| ------------------------- | ----------------------------------------------------------------------------- |
| `--title <title>`         | English (default) title; cannot be empty                                      |
| `--description <text>`    | English description; an empty value clears it                                 |
| `--title-zh <title>`      | Chinese title; an empty value clears it                                       |
| `--description-zh <text>` | Chinese description; an empty value clears it                                 |
| `--hashtag <tag>`         | Replace the hashtags; repeat or comma-separate, `#` optional, any language    |
| `--clear-hashtags`        | Remove every hashtag                                                          |
| `--link <link>`           | Replace the links; each is `url`, `url\|title` or `url\|title\|Chinese title` |
| `--clear-links`           | Remove every link                                                             |
| `--json`                  | Output machine-readable JSON                                                  |

At least one change is required. Hashtags and links replace the whole list, so
pass the ones you want to keep; `--hashtag` with `--clear-hashtags` (or `--link`
with `--clear-links`) is rejected. Hashtags may hold letters and numbers of any
script plus `_` and `-`, up to 50 characters and 30 per video; links must be
`http` or `https`, up to 10 per video. A link title defaults to its host.

### `videos subtitle`

```bash
rawback videos subtitle upload --id <id> --language <en|zh> --file <path>
rawback videos subtitle view --id <id> --language <en|zh> [--format srt|vtt|text] [--output <path>]
rawback videos subtitle delete --id <id> --language <en|zh>
```

A video has at most one uploaded subtitle per language (`en`, `zh`); uploading
again replaces it. `upload` takes an SRT or WebVTT file, UTF-8, up to 1 MiB, and
the server rejects one whose cues do not parse. `view` prints SRT by default,
WebVTT with `--format vtt`, or the words alone with `--format text`, to stdout or
to `--output`. These are separate from the server's generated transcript. All
three accept `--json`.

### `videos audio`

```bash
rawback videos audio upload --id <id> --language <en|zh> --file <path> [--label <text>]
rawback videos audio delete --id <id> --language <en|zh>
```

Attaches an audio-only file — narration, a dub, the soundtrack — to a completed
video, one per language; uploading again replaces it. It is played and
downloaded on its own and never mixed into the video. MP3, M4A, AAC, WAV, FLAC,
Ogg, Opus and WebM are accepted, up to 2 GiB; the file is streamed to a
presigned URL and charged against the account's storage once confirmed.
`delete` releases that storage. Both accept `--json`.

### `videos delete`

```bash
rawback videos delete --id <id>
```

Deletes the video with its poster frame, subtitles and audio attachments, and
releases the storage against the account quota. This cannot be undone.

## `rawback dream`

Lists, inspects, and retries daily AI-generated photo recaps. Lists contain
dreams owned by the authenticated account; `get` can also inspect a dream shared
directly with that account.

### `dream list`

Lists dream summaries newest first:

```bash
rawback dream list [--page <number>] [--page-size <number>] [--json]
```

| Option                 | Description                            | Default |
| ---------------------- | -------------------------------------- | ------- |
| `--page <number>`      | Positive result page                   | `1`     |
| `--page-size <number>` | Results per page, from 1 through 100   | `30`    |
| `--json`               | Print machine-readable dream summaries | `false` |

JSON output contains `dreams` and `pageInfo` fields. Each summary includes the
dream ID, date, status, title, cover URL, photo count, and creation timestamp.

### `dream get` and `dream view`

Shows complete dream metadata plus a rate-first page of contributing photos.
`view` is an alias of `get`:

```bash
rawback dream get <dream-id> [--page <number>] [--page-size <number>] [--json]
rawback dream view <dream-id> [--page <number>] [--page-size <number>] [--json]
```

| Option                 | Description                              | Default |
| ---------------------- | ---------------------------------------- | ------- |
| `--page <number>`      | Positive contributing-photo page         | `1`     |
| `--page-size <number>` | Photos per page, from 1 through 100      | `24`    |
| `--json`               | Print machine-readable dream information | `false` |

Human output includes status or failure details, stored Markdown, cover
metadata, places, cameras, and a photo table. JSON output contains `dream`,
`photos`, and `pageInfo` fields and normalizes missing values to `null`.

### `dream retry`

Retries a failed dream owned by the authenticated account:

```bash
rawback dream retry <dream-id> [--force] [--json]
```

Retrying can consume 30 AI credits. The command asks for confirmation unless
`--force` is supplied; `--force` is required for non-interactive automation.
The server rejects missing, shared, pending, or completed dreams. JSON output
reports `retried`, `id`, and `status`; a declined retry reports `status: null`
without making an API request.

## `rawback journey`

Manages journeys belonging to the authenticated account. Journey and nested
article commands use numeric journey IDs; no user-domain argument is needed.

A journey is what Rawback used to call an album. `rawback album …` still works
as an alias of every command in this section, with the same options. It is left
out of the help, and its `--json` output keeps the old key names (`albums`,
`album`, `albumId`) where `rawback journey` prints `journeys`, `journey` and
`journeyId`, so existing scripts keep working. Use `rawback journey` in new ones.

### `journey list`

Lists journeys as a table or as a `journeys` and `pageInfo` JSON object:

```bash
rawback journey list [--search <name>] [--page <number>] [--page-size <number>] [--json]
```

| Option                 | Description                                | Default |
| ---------------------- | ------------------------------------------ | ------- |
| `--search <text>`      | Search non-secret journeys by name         | —       |
| `--page <number>`      | Positive result page                       | `1`     |
| `--page-size <number>` | Results per page, from 1 through 100       | `20`    |
| `--json`               | Print machine-readable journey information | `false` |

### `journey view`

Shows journey metadata and a page of its photos:

```bash
rawback journey view <journey-id> [--page <number>] [--page-size <number>] [--json]
```

The default image page is `1` with `24` images. JSON output contains `journey`,
`images`, and `pageInfo` fields.

### `journey create`

Creates a non-secret journey. The name is required and visibility defaults to
`private`:

```bash
rawback journey create --name <name> [options]
```

| Option                  | Description                                        | Default   |
| ----------------------- | -------------------------------------------------- | --------- |
| `--name <name>`         | Required journey name, up to 100 characters        | —         |
| `--description <text>`  | Description, up to 500 characters                  | —         |
| `--permission <value>`  | `private`, `protected`, or `public`                | `private` |
| `--tag-id <id>`         | Smart-filter tag ID; repeat or comma-separate      | —         |
| `--date-from <date>`    | Smart-filter start, as YYYY-MM-DD or RFC3339       | —         |
| `--date-to <date>`      | Smart-filter end, as YYYY-MM-DD or RFC3339         | —         |
| `--timezone <timezone>` | IANA timezone used to interpret smart-filter dates | —         |
| `--camera-id <id>`      | Smart-filter camera ID                             | —         |
| `--lens-id <id>`        | Smart-filter lens ID                               | —         |
| `--json`                | Print the created journey as machine-readable JSON | `false`   |

A journey whose only smart filter is a date range also collects your videos
recorded inside it. Tag, camera and lens filters match photos only, so a
journey with one of those collects no videos by rule.

For example:

```bash
rawback journey create \
  --name "Iceland" \
  --tag-id 3,8 \
  --date-from 2026-01-01 \
  --date-to 2026-01-31 \
  --timezone Atlantic/Reykjavik
```

### `journey edit`

Updates journey metadata, cover image, or smart filters. At least one change option
is required:

```bash
rawback journey edit <journey-id> [options]
```

`journey edit` accepts the create metadata options without applying create
defaults, plus these options:

| Option                  | Description                             |
| ----------------------- | --------------------------------------- |
| `--cover-image-id <id>` | Set an owned photo as the journey cover |
| `--clear-tags`          | Remove all smart-filter tags            |
| `--clear-date-from`     | Clear the smart-filter start date       |
| `--clear-date-to`       | Clear the smart-filter end date         |
| `--clear-timezone`      | Clear the smart-filter timezone         |
| `--clear-camera`        | Clear the smart-filter camera           |
| `--clear-lens`          | Clear the smart-filter lens             |

A set option and its matching clear option cannot be combined. Supplying one or
more `--tag-id` values replaces the complete smart-filter tag set; use the
`journey tag` commands for incremental changes. Pass `--description ""` to clear
the description. Smart-filter changes can temporarily put the journey into the
`collecting` state while its photo membership is recalculated.

### `journey delete`

Deletes a journey after confirmation:

```bash
rawback journey delete <journey-id> [--force] [--json]
```

`--force` skips confirmation and is required in non-interactive use. JSON output
reports `{ "deleted": <boolean>, "id": <journey-id> }`.

### `journey refresh`

Re-runs a journey's smart filter and recollects its matching photos:

```bash
rawback journey refresh <journey-id> [--json]
```

Recollection is not destructive, so no confirmation is required. The command
returns as soon as the server accepts the request; the journey reports the
`collecting` status while its photo membership is recalculated. JSON output is
the same journey object printed by `journey create` and `journey edit`.

### `journey image`

Adds or removes one or more photos in one request:

```bash
rawback journey image add <journey-id> <image-id> [image-id...] [--json]
rawback journey image remove <journey-id> <image-id> [image-id...] [--force] [--json]
```

Image IDs may be separated by spaces or commas (`108 109,110`). IDs must be
positive integers, duplicates are ignored, and one command accepts at most 500
IDs. Adding a photo that is already in the journey is not an error; the summary
reports how many were already there.

Valid photos are applied even when other IDs in the same command cannot be:
photos that are not in your library when adding, or not in the journey when
removing. The command then prints its normal result, lists the failed IDs on
stderr, and exits with status 1.

`--json` prints the journey object with two extra fields: `addedCount` (or
`removedCount`) for the photos whose membership changed, and `failedImageIds`
for the IDs that were skipped.

Removing a photo only changes journey membership; it does not delete the photo.
Removal asks for one confirmation for the whole batch unless `--force` is
supplied. A declined removal prints `{ "journeyId", "imageIds", "removed": false }`
with `--json`.

### `journey tag`

Incrementally adds or removes one or more smart-filter tags in one request:

```bash
rawback journey tag add <journey-id> <tag-id> [tag-id...] [--json]
rawback journey tag remove <journey-id> <tag-id> [tag-id...] [--json]
```

IDs must be positive integers and duplicates are ignored. Changing tags causes
the journey's matching photos to be recalculated.

### `journey article list`

Lists the authenticated account's journey articles, newest updates first:

```bash
rawback journey article list [--page <number>] [--page-size <number>] [--json]
```

The defaults are page `1` and `12` articles per page. JSON output contains
`articles` and `pageInfo`; each article names its `journey`.

### `journey article view`

Views the single article associated with a journey:

```bash
rawback journey article view <journey-id> [--content-only | --json]
```

Human output includes article metadata and stored Markdown. `--content-only`
prints only the stored Markdown for round trips through a file or pipe and
cannot be combined with `--json`.

### `journey article edit`

Creates an article when the journey has none, or updates the existing article:

```bash
rawback journey article edit <journey-id> \
  [--title <title>] \
  [--content-file <path|->] \
  [--json]
```

At least one of `--title` and `--content-file` is required. Use `-` as the path
to read UTF-8 Markdown from stdin. A title-only edit preserves the current
content and image associations. An empty content file clears both.

Journey photos can be embedded with canonical image tokens:

```markdown
![Optional alt text](rawback://image/108)
```

When content is supplied, the CLI extracts valid token IDs in document order,
removes duplicates, and sends them as the article's image associations. The
photo must belong to the journey; the service ignores IDs that do not. New
articles start as drafts, while editing an existing article preserves its
status.

One useful round-trip workflow is:

```bash
rawback journey article view 42 --content-only > story.md
rawback journey article edit 42 --title "Iceland in winter" --content-file story.md
```

### Article status and deletion

Publish, return to draft, or delete the article belonging to a journey:

```bash
rawback journey article publish <journey-id> [--json]
rawback journey article unpublish <journey-id> [--json]
rawback journey article delete <journey-id> [--force] [--json]
```

The CLI resolves the backend article ID internally. These commands report an
actionable error when the journey has no article. Deletion asks for confirmation
unless `--force` is supplied; JSON deletion output includes `journeyId`,
`articleId`, and `deleted`.

## `rawback shares`

Browses direct shares in both directions and manages existing photo or journey
link shares. Direct shares grant another Rawback user access to a photo, journey,
or dream. Link shares have a public/restricted URL and numeric share ID.

### `shares list`

Lists content you shared by default. Use `--scope with-me` for resources other
users shared directly with you:

```bash
rawback shares list [options]
rawback shares list --scope with-me --type dream
rawback shares list --status archived
```

| Option                 | Description                                                 | Default  |
| ---------------------- | ----------------------------------------------------------- | -------- |
| `--scope <value>`      | `by-me` or `with-me`                                        | `by-me`  |
| `--type <value>`       | `photo`, `journey`, or `dream`                              | —        |
| `--kind <value>`       | Outgoing `link` or `direct` shares                          | —        |
| `--status <value>`     | Outgoing `active` or `archived` shares                      | `active` |
| `--enabled`            | Include only enabled link shares                            | —        |
| `--no-enabled`         | Include only disabled link shares                           | —        |
| `--access <value>`     | Link access type: `public` or `restricted`                  | —        |
| `--expiry <value>`     | Link expiration: `valid`, `expired`, or `never`             | —        |
| `--after <time>`       | Created on/after an ISO value or Unix timestamp in seconds  | —        |
| `--before <time>`      | Created on/before an ISO value or Unix timestamp in seconds | —        |
| `--page <number>`      | Positive result page                                        | `1`      |
| `--page-size <number>` | Results per page, from 1 through 100                        | `20`     |
| `--json`               | Print `{ scope, shares, pageInfo }` JSON                    | `false`  |

Dates apply to when the share or direct grant was created. A date without a
time covers the corresponding UTC day, and both boundaries are inclusive.
Filters unsupported by the API are applied after loading matching pages so
filtered totals and pagination remain accurate.

`--type album` is accepted as the old name of `--type journey`. In JSON output a
journey's `resourceType` is that old name whichever of the two the API answers,
so scripts keep reading one value. A link share's `shareType` is the value the API
reports, which is still `album`.

Incoming shares are always direct, while archived, enabled, access, and expiry
filters apply only to outgoing link shares. Dreams can be shared directly but
cannot have link shares. Incompatible combinations fail before an API request.

### `shares get` and `shares view`

Shows an existing link share's resource, URL, access settings, enabled/archive
state, expiration, permissions, views, and recipient count. `view` is an alias
of `get`:

```bash
rawback shares get <share-id> [--json]
rawback shares view <share-id> [--json]
```

### Link state actions

Archive, restore, enable, or disable a numeric link share ID:

```bash
rawback shares archive <share-id> [--json]
rawback shares unarchive <share-id> [--json]
rawback shares enable <share-id> [--json]
rawback shares disable <share-id> [--json]
```

Archiving is organizational and does not disable the URL. Likewise, enabling or
disabling a share does not change its archive status. Expired shares cannot be
enabled; changing their expiration remains available in the web application.

### Recipients and links

List the email recipients associated with a restricted link share, or print its
URL:

```bash
rawback shares recipients <share-id> [--json]
rawback shares link <share-id> [--copy] [--json]
```

Recipient output includes recipient ID, email, added time, and last access time;
access tokens are never exposed. `shares link` prints only the raw URL unless
`--copy` or `--json` is used. Clipboard copying uses `pbcopy` on macOS,
`clip.exe` on Windows, or an installed `wl-copy`, `xclip`, or `xsel` on Linux.

### `shares delete`

Permanently removes a link share and its email recipients:

```bash
rawback shares delete <share-id> [--force] [--json]
```

Deletion asks for confirmation. `--force` skips confirmation and is required in
non-interactive use. JSON reports `{ "deleted": <boolean>, "id": <share-id> }`.

## `rawback uploads`

Lists upload sessions: FTP and SFTP uploads, app uploads, and Google Photos
imports (source `GOOGLE PHOTOS`):

```bash
rawback uploads [options]
```

| Option                 | Description                                   | Default |
| ---------------------- | --------------------------------------------- | ------- |
| `--status <status>`    | `in_progress`, `completed`, or `failed`       | —       |
| `--page <number>`      | Positive result page                          | `1`     |
| `--page-size <number>` | Results per page, from 1 through 100          | `20`    |
| `--json`               | Print an `uploads` and `pageInfo` JSON object | `false` |

## `rawback import google`

Imports photos you pick in Google Photos:

```bash
rawback import google [--yes] [--no-wait] [--json]
```

1. Checks the Google Photos link. Without a linked account, with one Google no
   longer accepts, or with one that never granted the import permission, it
   prints an authorization link on standard error, opens it in the browser, and
   waits until Google's consent screen is done (at most ten minutes). Nothing is
   stored locally: the grant lives on the server.
2. Opens Google Photos' own picker the same way and waits until you select
   Done. One pick holds up to 2,000 items.
3. Shows how many photos were picked and how many videos will be skipped, then
   asks to confirm.
4. Starts the import and shows its progress until it finishes.

The import runs on the server through the same pipeline as an SFTP upload: it
appears in [`rawback uploads`](#rawback-uploads), and photos already in your
library (same filename and capture time) are skipped. Videos are not imported.
Google withholds location metadata from downloads, so imported photos arrive
without GPS. Only one import runs at a time; a running one is reported with its
job ID before the picker opens.

| Option      | Description                                               | Default |
| ----------- | --------------------------------------------------------- | ------- |
| `--yes`     | Import what you pick without asking to confirm            | `false` |
| `--no-wait` | Print the started job and exit instead of watching it     | waits   |
| `--json`    | Print `{ "picked", "job", "finished" }`; requires `--yes` | `false` |

Without `--yes` the command needs an interactive terminal, and says so before
anything opens. Declining, or Ctrl-C while the picker is open, ends the picker
session and imports nothing. Ctrl-C while the import is being watched stops
watching and exits `130`; the import keeps running on the server and can be
followed with `rawback google job <id> --watch`. The command exits `1` when
the job fails, is cancelled, or finishes with failed items.

`picked` is `{ "total", "photos", "videos" }`. `job` is the job as
[`rawback google jobs`](#rawback-google-jobs) reports it, and `finished` is
`false` under `--no-wait` or when watching was interrupted.

## `rawback export google`

Exports library photos to Google Photos:

```bash
rawback export google [selection] [options]
```

Choose at most one selection; without one, every photo is exported.

| Selection                      | Exports                                                               |
| ------------------------------ | --------------------------------------------------------------------- |
| `--all`                        | Every photo (the default)                                             |
| `--from <date>`, `--to <date>` | Photos captured — or, without a capture time, uploaded — in the range |
| `--journey <id>`               | Photos in these journeys; repeat or comma-separate, up to 100         |
| `--image <id>`                 | These photos; repeat or comma-separate                                |
| `--images-file <path>`         | Photo IDs from a file, one per line (`-` reads standard input)        |

Dates are `YYYY-MM-DD`, which covers that whole UTC day, or an RFC3339
timestamp. Either bound may be omitted. `--image` and `--images-file` combine.
`--album <id>` is accepted as the old name of `--journey <id>`. Under `--json`
the `input` object still names the selection `scope: "albums"` and `albumIds`.
An error about the journey IDs names the flag they were typed under, and
`--journey` when both were used.

| Option                  | Description                                                                                    | Default    |
| ----------------------- | ---------------------------------------------------------------------------------------------- | ---------- |
| `--include-secret`      | Also export photos a secret journey hides from the library                                     | `false`    |
| `--include-archived`    | Also export archived photos                                                                    | `false`    |
| `--no-skip-exported`    | Send photos an earlier export already sent to this Google account                              | skips them |
| `--album-title <title>` | Google Photos album to add the photos to, created on first use and reused after                | `Rawback`  |
| `--no-album`            | Add the photos to the Google Photos library only                                               | —          |
| `--file <file>`         | `original` (the stored file, RAW included) or `fullsize` (a full-resolution AVIF for RAW/HEIC) | `original` |
| `--dry-run`             | Show the count, size, and already-exported photos, and stop                                    | `false`    |
| `--yes`                 | Export without asking to confirm                                                               | `false`    |
| `--no-wait`             | Print the started job and exit instead of watching it                                          | waits      |
| `--json`                | Print `{ "dryRun", "input", "preview", "job", "finished" }`; requires `--yes` or `--dry-run`   | `false`    |

The command validates the selection before any request, connects the Google
account the same way `rawback import google` does when it cannot export yet,
then previews the selection and asks to confirm. `--dry-run` needs no linked
account. One export sends at most 50,000 photos, and only one export runs at a
time. `fullsize` sends the AVIF rendition kept for RAW and HEIC originals, which
Google Photos always opens; other photos still send their original.

`input` is the selection exactly as sent to the server, `preview` is
`{ "count", "totalBytes", "alreadyExported" }`, and `job` is `null` for a dry
run or when nothing matched. Interruption, `--no-wait` and exit codes behave as
for `rawback import google`.

## `rawback google`

Manages the Google Photos link and its transfers. `import google` and
`export google` connect on their own; these commands are for everything around
them.

```bash
rawback google status [--json]
rawback google connect [--json]
rawback google disconnect [--yes] [--json]
rawback google jobs [--kind import|export] [--limit <n>] [--offset <n>] [--json]
rawback google job <id> [--items <status>] [--limit <n>] [--offset <n>] [--watch] [--json]
rawback google cancel <id> [--json]
```

### `google status`

Shows whether the server offers Google Photos, the linked account and what it
may do (import, export), the running import and export, and the limits. A server
without the feature is reported, not treated as an error. JSON:
`{ "available", "account", "activeImport", "activeExport", "maxPickerItems", "maxExportItems" }`.

### `google connect`

Links a Google account, or repairs one Google no longer accepts or that is
missing a permission, by printing an authorization link on standard error and
opening it. An account that already works is left alone; to switch Google
accounts, disconnect first. JSON: `{ "account", "connected" }`.

### `google disconnect`

Revokes Rawback's access at Google and cancels running imports and exports.
Asks to confirm unless `--yes` is given; `--json` requires `--yes`. JSON:
`{ "disconnected" }`.

### `google jobs`

Lists imports and exports, newest first.

| Option         | Description                      | Default |
| -------------- | -------------------------------- | ------- |
| `--kind`       | `import` or `export`             | both    |
| `--limit <n>`  | Jobs to show, from 1 through 100 | `20`    |
| `--offset <n>` | Jobs to skip                     | `0`     |
| `--json`       | Print `{ "jobs": [...] }`        | `false` |

Each job carries `id`, `kind`, `status` (`pending`, `running`, `completed`,
`failed`, `cancelled`), `totalItems`, `doneItems`, `skippedItems`,
`failedItems`, `transferredBytes`, `albumTitle`, `albumUrl`, `exportFile`,
`error`, `pausedUntil` (set while the job waits out Google's request quota; it
stays `running`), `createdAt`, `startedAt`, `completedAt`, and `upload` (the
import's upload session).

### `google job <id>`

Shows one job and a page of its items, each with its status, file, size, the
library photo, the Google Photos link for an export, and the reason for a skip
or failure (`duplicate`, `unsupported_type`, `already_exported`, …).

| Option             | Description                                                        | Default |
| ------------------ | ------------------------------------------------------------------ | ------- |
| `--items <status>` | Only `pending`, `done`, `skipped`, or `failed` items               | all     |
| `--limit <n>`      | Items to show, from 1 through 200                                  | `50`    |
| `--offset <n>`     | Items to skip                                                      | `0`     |
| `--watch`          | Follow the job until it finishes; exits `1` if it does not succeed | `false` |
| `--json`           | Print `{ "job" }` with an `items` array                            | `false` |

### `google cancel <id>`

Stops a running import or export and prints the job. A job that already finished
is left as it is. JSON: `{ "job" }`.

## `rawback usage`

Shows a compact overview of the account: tier, and a quota meter for storage, AI
credits, and face recognition with the amount remaining and the next reset date.
Meters turn yellow past 90% and red once a quota is reached.

```bash
rawback usage [--detail] [--json]
```

Add `--detail` for the last 30 days of storage, AI credit, and face recognition
activity as terminal charts, plus the largest photos, recent AI operations,
operation costs, and top face matches.

| Option     | Description                                                | Default |
| ---------- | ---------------------------------------------------------- | ------- |
| `--detail` | Add daily charts, recent AI operations, and top lists      | `false` |
| `--json`   | Print a full `usage` JSON object; unaffected by `--detail` | `false` |

## `rawback pricing`

Shows Rawback plans and add-ons. This command does not require authentication.

```bash
rawback pricing [--interval all|month|year] [--json]
```

The default interval is `all`. Free plans remain visible when filtering monthly
or yearly plans.

## `rawback web`

Validates the session and opens the authenticated profile in the system browser:

```bash
rawback web
```

The URL uses `webHost` from `~/.rawback/config.yml`, or
`https://rawback.app` by default.

## `rawback social`

Lists Rawback's social media accounts. It needs no sign-in and makes no network
request:

```bash
rawback social
rawback social --open
rawback social --json
```

| Option   | Description                                         | Default |
| -------- | --------------------------------------------------- | ------- |
| `--open` | Open every link in the system browser               | `false` |
| `--json` | Print `{ "links": [{ "network", "name", "url" }] }` | `false` |

`--open` and `--json` cannot be combined.

## `rawback logs`

Read and clear the diagnostic logs the CLI and the Desktop app write to
`~/.rawback/logs/`. One JSON object per line — pino's format — so `jq` and
`pino-pretty` work on them directly.

```bash
rawback logs path
rawback logs show --lines 100 --level warn
rawback logs purge --yes
```

### `rawback logs path`

Prints the log directory and every file in it with its size and modification
time. Files are numbered (`cli.1.log`, `cli.2.log`, …) and the highest number
is the one currently being written.

| Option   | Description                  |
| -------- | ---------------------------- |
| `--json` | Output machine-readable JSON |

### `rawback logs show`

Prints the most recent records from the file currently being written, oldest
first. Only the tail is read, so this stays fast on a ten-megabyte log.

| Option            | Description                                      |
| ----------------- | ------------------------------------------------ |
| `--lines <n>`     | How many records to show, 1–10000 (default `50`) |
| `--level <level>` | Show only records at this level or above         |
| `--app <name>`    | `cli` (default) or `desktop`                     |
| `--json`          | Output machine-readable JSON                     |

A line that cannot be parsed is shown as-is rather than dropped — a torn record
is evidence too. `--json` emits `{ "file", "lines" }`, where an unparseable line
appears as `{ "raw": "…" }`.

### `rawback logs purge`

Deletes the log files. Only files this tool writes are removed and the directory
itself is left in place, so a custom `logging.directory` holding other files is
safe.

| Option         | Description                          |
| -------------- | ------------------------------------ |
| `--app <name>` | `all` (default), `cli`, or `desktop` |
| `--yes`        | Skip the confirmation prompt         |
| `--json`       | Output machine-readable JSON         |

Without `--yes` it asks first, and fails with a message naming `--yes` when the
terminal is not interactive. The default `--app all` includes the Desktop app's
log, because both share one directory. A file that cannot be deleted is reported
rather than thrown — on Windows the Desktop app holds `desktop.log` open — and
the command exits `1` when any file was left behind.

## Scripting and exit behavior

Use `--json` when available instead of parsing human-readable tables. JSON is
written to standard output. Errors and warnings are written to standard error.
Human output uses responsive Ink layouts, so lower-priority table columns may be
omitted in narrow terminals, and charts and quota meters scale to the terminal
width. Human output is also the only thing `rawback usage --detail` changes: the
`--json` payload is always complete. Interactive terminals show transient activity
indicators; redirected output is deterministic and contains no cursor-control
sequences. JSON, `--content-only`, and version output are never decorated with
icons or prose.

Diagnostic logs go to `~/.rawback/logs/cli.log`, never to standard output or
standard error, so raising the verbosity with `-v` cannot disturb a script
parsing `--json`.

The CLI exits with status `0` on success, `1` for validation, API, filesystem, or
upload failures, and `130` when an interactive prompt is cancelled or Ctrl-C
stops a command that is waiting on a browser or a server-side transfer. Scripts
should check the exit status before consuming output.

## Article languages

`rawback journey article versions 42 --json` lists available languages and revisions.
Use `view 42 --language fr` or `edit 42 --language fr --content-file story.md`.
`translate 42 --from en --to fr` saves a translation for **10 credits**, immediately
sharing the article's publication settings. Existing targets require `--overwrite`.
Use `default 42 --language fr`, `label 42 --from und --to en`, or
`delete-version 42 --language fr` under `rawback journey article` to manage versions.
The default version cannot be deleted. All commands support `--json`.
