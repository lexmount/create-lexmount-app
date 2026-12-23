# create-lexmount-app

Scaffold runnable Lexmount Browser and WebFetch examples from the Templates
catalog.

## Quick start

```bash
# Lexmount China Cloud
npx create-lexmount-app --template screenshot --language typescript --cloud cn

# Lexmount Global Cloud
npx create-lexmount-app --template screenshot --language typescript --cloud global

# WebHops North America
npx create-lexmount-app --template screenshot --language typescript --cloud na
```

The remaining examples use `--cloud cn`. Use `--cloud global` for Lexmount
Global Cloud or `--cloud na` for WebHops North America.

The command creates `lexmount-screenshot/`, configures local Lexmount
credentials, installs dependencies, and immediately runs the generated
full-page screenshot example against Semi Design's public Button documentation.
Credential setup uses this
order:

1. current `LEXMOUNT_API_KEY` + `LEXMOUNT_PROJECT_ID` environment variables;
2. `.env.local` or `.env` in the current directory;
3. the local browser-cli or webfetch-cli credentials file;
4. a browser-based loopback + PKCE authorization flow using the permissions
   required by the selected template.

With `--cloud na`, the CLI opens `https://www.webhops.io` for authorization
unless it finds a complete key and project ID explicitly associated with
`https://api.webhops.io` in the same source. It checks each dotenv file
separately. For each CLI it checks `credentials-webhops-na.json` before
`credentials.json`, unless an explicit credentials file is configured.
Other profiles are left untouched. The generated project uses its own `.env`
on both the first run and subsequent manual runs, even in a terminal configured
for another cloud.

The generated `.env` is ignored by Git, written with mode `0600` on POSIX, and
the API key is never printed. To choose another destination directory, pass it
as the first positional argument:

```bash
npx create-lexmount-app my-screenshot \
  --template screenshot \
  --language typescript \
  --cloud cn
```

To run it again with another URL:

```bash
cd lexmount-screenshot
npm run screenshot -- --url https://semi.design/zh-CN/basic/button
```

Leave `LEXMOUNT_REGION` unset to let the SDK and API automatically select an
available region. Set it in `.env` only when targeting a specific region ID
from the API catalog. `--no-install` and `--no-auth` skip automatic execution
and print the manual command instead.

The generated app uses the official Lexmount SDK to create a temporary browser
session, prints its inspect URL before connecting or navigating, navigates with
Playwright, writes `artifacts/screenshot.png`, and prints the title, final URL,
and screenshot path as structured JSON.

For structured content without browser interaction, generate the WebFetch
template instead:

```bash
npx create-lexmount-app --template webpage-to-json --language typescript --cloud cn
```

This creates `lexmount-webpage-to-json/`, sends one WebFetch request for Vue's
public Chinese introduction guide, and prints structured JSON containing the
title, main text, links, images, and related metadata. It does not create a
Browser Session or install Playwright.

For a page that must be searched interactively, generate the browser search
template:

```bash
npx create-lexmount-app --template search-results-to-json --language typescript --cloud cn
```

This creates `lexmount-search-results-to-json/`, opens Baidu in a temporary
Lexmount Browser Session, searches for `Playwright 浏览器自动化` through
Playwright, waits for the results page, and saves the first three
title/link/summary records to `artifacts/search-results.json`. Edit
`config/baidu.json` to target another site or replace its role, label, text,
CSS, and wait rules.

For a repeatable browser check with a replayable Recording, generate the web
check template:

```bash
npx create-lexmount-app --template web-check --language typescript --cloud cn
```

This creates `lexmount-web-check/`, verifies Lexmount's production homepage,
follows its public **开发文档** link, saves a machine-readable report to
`artifacts/`, and closes the Session after preserving its persistent Recording
for Replay.

To prove that login state can survive across separate browser Sessions,
generate the persistent Context template:

```bash
npx create-lexmount-app --template persistent-login-state --language typescript --cloud cn
```

This creates `lexmount-persistent-login-state/`, signs in to the public TDesign
Starter demo in one Session, verifies the dashboard remains logged in from a
second Session, and keeps the Context available for later tasks. Run
`npm run cleanup` when you no longer need that demo Context.

To process several public pages at the same time without sharing browser state,
generate the parallel Sessions template:

```bash
npx create-lexmount-app --template parallel-browser-sessions --language typescript --cloud cn
```

This creates `lexmount-parallel-browser-sessions/`, checks the Alibaba Cloud,
Tencent Cloud, and Baidu AI Cloud public health dashboards in isolated Sessions
with bounded concurrency, and saves reachability, metadata, timing, failures,
and Session lifecycle counts as JSON.

For a workflow that must pause until a person approves it, generate the human
handoff template:

```bash
npx create-lexmount-app --template human-in-the-loop --language typescript --cloud cn
```

This creates `lexmount-human-in-the-loop/` and prints the manual command instead
of starting it automatically. When run, it opens Gitee login, pauses one
Session, prints its Remote View URL, waits for a person to complete login, and
then resumes automation in that same Session. Credentials are entered only in
Remote View and never stored by the template.

To retrieve files created inside a remote browser Session, generate the
downloads template:

```bash
npx create-lexmount-app --template download-files --language typescript --cloud cn
```

This creates `lexmount-download-files/`, downloads a small Node.js headers
archive from Tsinghua University's public mirror in a downloads-enabled
Session, retrieves the file and ZIP through the Downloads API, verifies their
metadata, and writes an auditable JSON manifest locally. `--demo` remains
available as a controlled built-in fallback without a third-party file host.

During browser authorization, the CLI prints progress when the loopback
callback arrives and when credential exchange finishes. The callback response
closes its localhost connection explicitly, so a browser keep-alive connection
cannot delay dependency installation.

## Supported templates

To open a company intranet or VPN website through your own computer's network:

```bash
npx create-lexmount-app --template local-network-access --language typescript --cloud cn
```

The launcher handles authorization and dependency installation, then prompts for
the target URL. The SDK maintains a local tunnel while you use the cloud browser
from the console. Keep the terminal and VPN running; stop the session in the
console when finished. The script then closes its tunnel and exits. Interrupting
the local script does **not** stop the cloud session or its billing. No Inspect
URL, screenshot or page report is printed. Localhost/loopback targets are not
supported. See the [template guide](templates/local-network-access/typescript/README.md).

| Template | Language | Description |
| --- | --- | --- |
| `local-network-access` | `typescript` | Keep a cloud browser connected to a company intranet/VPN through a local SDK tunnel; stop it from the console. |
| `screenshot` | `typescript` | Navigate to a URL and capture a full-page screenshot. |
| `webpage-to-json` | `typescript` | Extract structured JSON from a public webpage with WebFetch. |
| `search-results-to-json` | `typescript` | Search a page and save the first N results as structured JSON. |
| `web-check` | `typescript` | Run a JSON web checklist and keep a persistent Recording for replay. |
| `persistent-login-state` | `typescript` | Reuse a real demo site's login state across separate browser Sessions. |
| `parallel-browser-sessions` | `typescript` | Process a URL batch in isolated Sessions with bounded concurrency. |
| `human-in-the-loop` | `typescript` | Pause for a human login and resume automation in the same Session. |
| `download-files` | `typescript` | Download remote browser files locally with a manifest and ZIP archive. |
| `auto-captcha` | `typescript` | Complete Google's reCAPTCHA v2 demo through recaptcha.net and verify server acceptance in the same Session. Requires CAPTCHA allowance. |

To run the automatic CAPTCHA example:

```bash
npx create-lexmount-app@latest --template auto-captcha --language typescript --cloud cn
```

The command configures credentials, installs dependencies, and runs the example
automatically. The selected project needs CAPTCHA eligibility and remaining
allowance. It uses
Google's `recaptcha.net` demo, which was verified from China Cloud's Nanjing
region without an official proxy. Success requires the demo server to return
`Verification Success`; receiving a CAPTCHA response alone does not pass the
task. See its [setup and validation status](templates/auto-captcha/typescript/README.md).

The cloud Session and page remain available after the task or an interruption.
The terminal prints the Session ID and console link; stop the Session in the
console when finished. It continues to use session quota until stopped or ended
by the service.

## CLI options

```text
create-lexmount-app [directory] --template <name> --language <language>

--cloud <cloud>  Select a cloud (cn, global, na)
--no-install   Generate files without installing dependencies or running the example
--no-auth      Skip credential discovery and browser authorization
--connect-base-url <url>
               Override the Lexmount console used for authorization
--help, -h     Show help
--version, -v  Show the package version
```

The destination defaults to `lexmount-<template>`. The CLI refuses to write
into a non-empty directory and never overwrites an existing project.

`--cloud` selects both the API and authorization console through a fixed
official mapping:

| Cloud | API | Authorization console |
| --- | --- | --- |
| `cn` | `https://api.lexmount.cn` | `https://browser.lexmount.cn` |
| `global` | `https://api.lexmount.com` | `https://browser.lexmount.com` |
| `na` | `https://api.webhops.io` | `https://www.webhops.io` |

The previous environment-variable form remains temporarily available for
compatibility:

```bash
export LEXMOUNT_BASE_URL=https://apitest.local.lexmount.net # office
export LEXMOUNT_BASE_URL=https://api.lexmount.com           # qcloud-hk
```

Use `--cloud` for all three official deployments in new commands.
The authorization console is inferred from the API URL only for this
legacy or a custom environment. `--cloud` cannot be combined with
`--connect-base-url`. For offline generation or CI packaging, pass `--no-auth`,
then copy `.env.example` to `.env` yourself.

## Development

```bash
npm test
npm run test:release
npm pack --dry-run
```

## Publishing

Publishing follows the Lexmount Node.js SDK release workflow. A published
GitHub Release triggers `.github/workflows/publish.yml`, which checks that the
version is new, installs from the lockfile, runs the test/package validation,
and publishes to npm.

Because `create-lexmount-app` is a new package, the first version must be
published once by an authorized npm account. After that bootstrap publish,
configure npm trusted publishing for GitHub repository
`lexmount/create-lexmount-app`, workflow `publish.yml`, and the `npm publish`
action. Future releases use GitHub OIDC (`id-token: write`) and do not store a
long-lived npm token.

One-time bootstrap after this repository is merged:

```bash
npm login
npm publish --access public
npm trust github create-lexmount-app \
  --repo lexmount/create-lexmount-app \
  --file publish.yml \
  --allow-publish
```

The authenticated maintainer must complete npm's required 2FA. The first
automated release must use the next unpublished version because the bootstrap
command publishes the current one.

Before creating an automated release, bump `package.json` and
`package-lock.json` to the same unpublished stable version. The workflow
rejects prereleases and requires the GitHub Release tag to be exactly
`v<version>` or `<version>`. Trusted publishing generates npm provenance
automatically.
