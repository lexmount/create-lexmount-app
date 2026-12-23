import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  authorizeWithBrowser,
  discoverCredentials,
  isOfficialCloudApiBaseUrl,
  openExternalUrl,
  parseEnvFile,
  resolveCloudEnvironment,
  resolveConnectBaseUrl,
} from '../bin/auth.js';

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const cliPath = path.join(repositoryRoot, 'bin', 'create-lexmount-app.js');
const expectedSdkRange = '^0.12.0';
const packageVersion = JSON.parse(
  readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')
).version;

function withTemporaryDirectory(run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'create-lexmount-app-'));
  try {
    return run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runCli(cwd, args, extraEnv = {}) {
  const env = { ...process.env };
  for (const name of [
    'LEXMOUNT_API_KEY',
    'LEXMOUNT_PROJECT_ID',
    'LEXMOUNT_BASE_URL',
    'LEXMOUNT_WEBFETCH_BASE_URL',
    'LEXMOUNT_REGION',
    'LEXMOUNT_HOME_URL',
    'LEXMOUNT_BROWSER_CREDENTIALS_FILE',
    'LEXMOUNT_WEBFETCH_CREDENTIALS_FILE',
    'XDG_CONFIG_HOME',
  ]) {
    delete env[name];
  }
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...env, XDG_CONFIG_HOME: path.join(cwd, 'empty-config'), ...extraEnv },
  });
}

function testCredentials(cwd, overrides = {}) {
  return {
    LEXMOUNT_API_KEY: 'sk_test_not_a_real_secret',
    LEXMOUNT_PROJECT_ID: 'project_test',
    LEXMOUNT_BASE_URL: 'https://api.lexmount.cn',
    XDG_CONFIG_HOME: path.join(cwd, 'empty-config'),
    ...overrides,
  };
}

function createFakeNpm(cwd, { checkCloudEnv = false } = {}) {
  const binDirectory = path.join(cwd, 'bin');
  const logPath = path.join(cwd, 'package-manager.log');
  mkdirSync(binDirectory);
  const npmPath = path.join(
    binDirectory,
    process.platform === 'win32' ? 'npm.cmd' : 'npm'
  );
  const guard = !checkCloudEnv ? '' : process.platform === 'win32'
    ? 'set LEXMOUNT_ >nul 2>&1 && exit /b 1\r\n'
    : 'if env | grep -q "^LEXMOUNT_"; then exit 1; fi\n';
  const contents =
    process.platform === 'win32'
      ? `@echo off\r\n${guard}>>"%FAKE_NPM_LOG%" echo %*\r\nexit /b 0\r\n`
      : `#!/bin/sh\n${guard}printf "%s\\n" "$*" >> "$FAKE_NPM_LOG"\n`;
  writeFileSync(npmPath, contents);
  if (process.platform !== 'win32') chmodSync(npmPath, 0o755);
  return { binDirectory, logPath };
}

test('generates the local network template with automatic credential setup and no default target', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, [
      '--template', 'local-network-access', '--language', 'typescript',
      '--cloud', 'cn', '--no-install',
    ], testCredentials(cwd));
    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-local-network-access');
    const metadata = JSON.parse(readFileSync(path.join(destination, 'package.json'), 'utf8'));
    assert.equal(metadata.name, 'lexmount-local-network-access');
    assert.equal(metadata.dependencies.lexmount, expectedSdkRange);
    assert.equal(metadata.scripts.start, 'tsx src/index.ts');
    const env = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(env, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.doesNotMatch(env, /^TARGET_URL=/m);
    assert.doesNotMatch(result.stdout + result.stderr, /sk_test_not_a_real_secret/);
    assert.ok(existsSync(path.join(destination, 'test', 'lifecycle.test.ts')));
    if (process.platform !== 'win32') assert.equal(statSync(path.join(destination, '.env')).mode & 0o777, 0o600);
  });
});

test('installs and runs local network access without supplying a public target or manual setup', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);
    const result = runCli(cwd, [
      '--template', 'local-network-access', '--language', 'typescript', '--cloud', 'cn',
    ], testCredentials(cwd, {
      FAKE_NPM_LOG: logPath,
      PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
      npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
    }));
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(logPath, 'utf8').trim().split(/\r?\n/), ['install', 'run start --']);
    assert.doesNotMatch(result.stdout, /Add LEXMOUNT_API_KEY|not run automatically/);
  });
});

test('local network access supports TypeScript only', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, ['--template', 'local-network-access', '--language', 'python', '--no-auth']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Supported languages: typescript/);
  });
});

test('generates the screenshot TypeScript template and a protected local env', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, [
      '--template',
      'screenshot',
      '--language',
      'typescript',
      '--no-install',
    ], testCredentials(cwd));

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-screenshot');
    const generatedPackage = JSON.parse(
      readFileSync(path.join(destination, 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'lexmount-screenshot');
    assert.equal(generatedPackage.scripts.screenshot, 'tsx src/index.ts');
    assert.equal(generatedPackage.dependencies.lexmount, expectedSdkRange);
    const generatedSource = readFileSync(
      path.join(destination, 'src', 'index.ts'),
      'utf8'
    );
    assert.match(generatedSource, /client\.sessions\.create/);
    assert.match(
      generatedSource,
      /new Lexmount\(region \? \{ region \} : \{\}\)/
    );
    assert.match(generatedSource, /page\.goto\(targetUrl/);
    assert.match(
      generatedSource,
      /page\.screenshot\(\{[^}]*timeout: 90_000\b/
    );
    const inspectLogIndex = generatedSource.indexOf(
      'console.log(`Inspect URL: ${session.inspectUrl}`)'
    );
    assert.ok(inspectLogIndex >= 0);
    assert.ok(inspectLogIndex < generatedSource.indexOf('chromium.connectOverCDP'));
    assert.ok(inspectLogIndex < generatedSource.indexOf('page.goto(targetUrl'));
    assert.doesNotMatch(
      generatedSource,
      /EXPECTED_TEXT|matched|recording/
    );
    assert.match(
      readFileSync(path.join(destination, '.env.example'), 'utf8'),
      /LEXMOUNT_PROJECT_ID=/
    );
    assert.doesNotMatch(
      readFileSync(path.join(destination, '.env.example'), 'utf8'),
      /^LEXMOUNT_REGION=/m
    );
    assert.match(
      readFileSync(path.join(destination, '.env.example'), 'utf8'),
      /^# LEXMOUNT_REGION=your_catalog_region_id$/m
    );
    assert.match(
      readFileSync(path.join(destination, '.gitignore'), 'utf8'),
      /artifacts\//
    );
    const generatedEnv = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(generatedEnv, /^LEXMOUNT_PROJECT_ID=project_test$/m);
    assert.match(generatedEnv, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.match(generatedEnv, /^LEXMOUNT_BASE_URL=https:\/\/api\.lexmount\.cn$/m);
    if (process.platform !== 'win32') {
      assert.equal(statSync(path.join(destination, '.env')).mode & 0o777, 0o600);
    }
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
    assert.match(result.stdout, /API key hidden/);
  });
});

test('generates the WebFetch webpage-to-json TypeScript template', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      [
        '--template',
        'webpage-to-json',
        '--language',
        'typescript',
        '--no-install',
      ],
      testCredentials(cwd)
    );

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-webpage-to-json');
    const generatedPackage = JSON.parse(
      readFileSync(path.join(destination, 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'lexmount-webpage-to-json');
    assert.equal(generatedPackage.scripts.extract, 'tsx src/index.ts');
    assert.equal(generatedPackage.dependencies.dotenv, '^16.5.0');
    assert.equal(generatedPackage.dependencies.lexmount, undefined);
    assert.equal(generatedPackage.dependencies.playwright, undefined);
    assert.equal(generatedPackage.allowScripts.esbuild, true);

    const generatedSource = readFileSync(
      path.join(destination, 'src', 'index.ts'),
      'utf8'
    );
    assert.match(generatedSource, /\/v1\/extract/);
    assert.match(generatedSource, /'X-API-Key': apiKey/);
    assert.match(generatedSource, /'X-Project-Id': projectId/);
    assert.match(generatedSource, /main_text: result\.main_text/);
    assert.match(generatedSource, /links: result\.links/);
    assert.match(generatedSource, /images: result\.images/);
    assert.doesNotMatch(generatedSource, /sessions\.create|connectOverCDP|playwright/);

    const generatedEnv = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(generatedEnv, /^LEXMOUNT_PROJECT_ID=project_test$/m);
    assert.match(generatedEnv, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.match(
      readFileSync(path.join(destination, '.gitignore'), 'utf8'),
      /^\.env$/m
    );
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
  });
});

test('generates the search-results-to-json TypeScript template', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      [
        '--template',
        'search-results-to-json',
        '--language',
        'typescript',
        '--no-install',
      ],
      testCredentials(cwd)
    );

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-search-results-to-json');
    const generatedPackage = JSON.parse(
      readFileSync(path.join(destination, 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'lexmount-search-results-to-json');
    assert.equal(generatedPackage.scripts.search, 'tsx src/index.ts');
    assert.equal(generatedPackage.scripts.test, 'tsx --test tests/config.test.ts');
    assert.equal(generatedPackage.dependencies.lexmount, expectedSdkRange);
    assert.equal(generatedPackage.dependencies.playwright, '^1.52.0');
    assert.equal(generatedPackage.allowScripts.esbuild, true);

    const generatedConfig = JSON.parse(
      readFileSync(path.join(destination, 'config', 'baidu.json'), 'utf8')
    );
    assert.equal(generatedConfig.search.input.by, 'role');
    assert.equal(generatedConfig.search.submit.role, 'button');
    assert.equal(generatedConfig.results.item.by, 'css');

    const generatedSource = readFileSync(
      path.join(destination, 'src', 'index.ts'),
      'utf8'
    );
    assert.match(generatedSource, /client\.sessions\.create/);
    assert.match(generatedSource, /chromium\.connectOverCDP/);
    assert.match(generatedSource, /session\?\.close/);
    assert.match(generatedSource, /session_id/);
    assert.match(generatedSource, /elapsed_ms/);

    const generatedEnv = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(generatedEnv, /^LEXMOUNT_PROJECT_ID=project_test$/m);
    assert.match(generatedEnv, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.match(
      readFileSync(path.join(destination, '.gitignore'), 'utf8'),
      /^artifacts\/$/m
    );
    assert.match(
      result.stdout,
      /npm run search -- --query "Playwright 浏览器自动化" --limit 3/
    );
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
  });
});

test('generates the web-check TypeScript template', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      ['--template', 'web-check', '--language', 'typescript', '--no-install'],
      testCredentials(cwd)
    );

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-web-check');
    const generatedPackage = JSON.parse(
      readFileSync(path.join(destination, 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'lexmount-web-check');
    assert.equal(generatedPackage.scripts['check:web'], 'tsx src/index.ts');
    assert.equal(generatedPackage.dependencies.lexmount, expectedSdkRange);
    assert.equal(generatedPackage.dependencies.playwright, '^1.52.0');
    assert.equal(generatedPackage.allowScripts.esbuild, true);

    const generatedChecks = JSON.parse(
      readFileSync(path.join(destination, 'inputs', 'checks.json'), 'utf8')
    );
    assert.equal(generatedChecks.checks.length, 7);
    assert.equal(generatedChecks.url, 'https://lexmount.cn/');
    assert.equal(generatedChecks.checks[3].action, 'click');
    assert.match(generatedChecks.checks[3].selector, /browser\.lexmount\.cn\/docs/);

    const generatedSource = readFileSync(
      path.join(destination, 'src', 'index.ts'),
      'utf8'
    );
    assert.match(generatedSource, /recording: \{ persistent: true \}/);
    assert.match(generatedSource, /chromium\.connectOverCDP/);
    assert.match(generatedSource, /persistEvidenceAndClose/);
    assert.match(
      generatedSource,
      /const region = process\.env\.LEXMOUNT_REGION\?\.trim\(\);/
    );
    assert.match(generatedSource, /report\.session\.region = region \|\| null;/);
    assert.match(
      generatedSource,
      /new Lexmount\(region \? \{ region \} : \{\}\)/
    );
    assert.match(
      generatedSource,
      /report\.session\.region = session\.regionId \|\| region \|\| null;/
    );
    assert.doesNotMatch(generatedSource, /nanjing-1/);

    const generatedEnv = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(generatedEnv, /^LEXMOUNT_PROJECT_ID=project_test$/m);
    assert.match(generatedEnv, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.match(
      generatedEnv,
      /^# LEXMOUNT_REGION=your_catalog_region_id$/m
    );
    assert.doesNotMatch(generatedEnv, /^LEXMOUNT_REGION=/m);
    assert.match(
      readFileSync(path.join(destination, '.gitignore'), 'utf8'),
      /^artifacts\/\*\.json$/m
    );
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
  });
});

test('generates the persistent-login-state TypeScript template', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      [
        '--template',
        'persistent-login-state',
        '--language',
        'typescript',
        '--no-install',
      ],
      testCredentials(cwd)
    );

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-persistent-login-state');
    const generatedPackage = JSON.parse(
      readFileSync(path.join(destination, 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'lexmount-persistent-login-state');
    assert.equal(generatedPackage.scripts.demo, 'tsx src/index.ts demo');
    assert.equal(generatedPackage.scripts.cleanup, 'tsx src/index.ts cleanup');
    assert.equal(generatedPackage.dependencies.lexmount, expectedSdkRange);
    assert.equal(generatedPackage.dependencies.playwright, '^1.52.0');

    const generatedSource = readFileSync(
      path.join(destination, 'src', 'index.ts'),
      'utf8'
    );
    assert.match(generatedSource, /client\.contexts\.create/);
    assert.match(generatedSource, /context: \{ id: contextId, mode \}/);
    assert.match(generatedSource, /login_state_reused/);
    assert.match(generatedSource, /LOGIN_SUCCESS_SELECTOR/);
    assert.doesNotMatch(generatedSource, /DEMO_COOKIE|DEMO_STORAGE/);
    assert.match(generatedSource, /client\.contexts\.delete/);

    const generatedEnv = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(generatedEnv, /^LEXMOUNT_PROJECT_ID=project_test$/m);
    assert.match(generatedEnv, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.match(
      readFileSync(path.join(destination, '.gitignore'), 'utf8'),
      /^\.lexmount\/$/m
    );
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
  });
});

test('generates the parallel-browser-sessions TypeScript template', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      [
        '--template',
        'parallel-browser-sessions',
        '--language',
        'typescript',
        '--no-install',
      ],
      testCredentials(cwd)
    );

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-parallel-browser-sessions');
    const generatedPackage = JSON.parse(
      readFileSync(path.join(destination, 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'lexmount-parallel-browser-sessions');
    assert.equal(generatedPackage.scripts.browse, 'tsx src/index.ts');
    assert.equal(generatedPackage.dependencies.lexmount, expectedSdkRange);
    assert.equal(generatedPackage.dependencies.playwright, '^1.52.0');

    const generatedInput = JSON.parse(
      readFileSync(path.join(destination, 'inputs', 'urls.json'), 'utf8')
    );
    assert.equal(generatedInput.urls.length, 3);

    const generatedSource = readFileSync(
      path.join(destination, 'src', 'index.ts'),
      'utf8'
    );
    assert.match(generatedSource, /allSettledWithConcurrency/);
    assert.match(generatedSource, /client\.sessions\.create/);
    assert.match(generatedSource, /client\.sessions\.delete/);
    assert.match(generatedSource, /successful_results|aggregateResults/);

    const generatedEnv = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(generatedEnv, /^LEXMOUNT_PROJECT_ID=project_test$/m);
    assert.match(generatedEnv, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.match(
      readFileSync(path.join(destination, '.gitignore'), 'utf8'),
      /^artifacts\/$/m
    );
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
  });
});

test('generates the human-in-the-loop TypeScript template', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      ['--template', 'human-in-the-loop', '--language', 'typescript', '--no-install'],
      testCredentials(cwd)
    );

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-human-in-the-loop');
    const generatedPackage = JSON.parse(
      readFileSync(path.join(destination, 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'lexmount-human-in-the-loop');
    assert.equal(generatedPackage.scripts.handoff, 'tsx src/index.ts');
    assert.equal(generatedPackage.dependencies.lexmount, expectedSdkRange);
    assert.equal(generatedPackage.dependencies.playwright, '^1.52.0');

    const generatedSource = readFileSync(
      path.join(destination, 'src', 'index.ts'),
      'utf8'
    );
    assert.match(generatedSource, /Remote View:/);
    assert.match(generatedSource, /waitForHumanCompletion/);
    assert.match(generatedSource, /session_preserved_during_handoff/);
    assert.match(generatedSource, /session\.close/);
    assert.match(generatedSource, /complete the login/);
    assert.doesNotMatch(generatedSource, /page\.setContent/);

    const generatedHandoff = readFileSync(
      path.join(destination, 'src', 'handoff.ts'),
      'utf8'
    );
    assert.match(generatedHandoff, /https:\/\/gitee\.com\/login/);
    assert.match(generatedHandoff, /https:\/\/gitee\.com\/dashboard\/projects/);
    assert.match(generatedHandoff, /must not contain credentials/);

    const generatedEnv = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(generatedEnv, /^LEXMOUNT_PROJECT_ID=project_test$/m);
    assert.match(generatedEnv, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
  });
});

for (const cloud of ['cn', 'global', 'na']) {
  test(`generates the website auto-captcha template for ${cloud} with manual instructions when installation is skipped`, () => {
    withTemporaryDirectory((cwd) => {
      const { apiBaseUrl } = resolveCloudEnvironment(cloud);
      const result = runCli(
        cwd,
        ['--template', 'auto-captcha', '--language', 'typescript', '--cloud', cloud, '--no-install'],
        testCredentials(cwd, { LEXMOUNT_BASE_URL: apiBaseUrl })
      );
      assert.equal(result.status, 0, result.stderr);
      const destination = path.join(cwd, 'lexmount-auto-captcha');
      const metadata = JSON.parse(readFileSync(path.join(destination, 'package.json'), 'utf8'));
      assert.equal(metadata.name, 'lexmount-auto-captcha');
      assert.equal(metadata.scripts.start, 'tsx src/index.ts');
      assert.equal(metadata.dependencies.lexmount, expectedSdkRange);
      const generatedEnv = parseEnvFile(readFileSync(path.join(destination, '.env'), 'utf8'));
      assert.equal(generatedEnv.LEXMOUNT_BASE_URL, apiBaseUrl);
      assert.equal(generatedEnv.LEXMOUNT_PROJECT_ID, 'project_test');
      assert.match(readFileSync(path.join(destination, '.gitignore'), 'utf8'), /^artifacts\/$/m);
      assert.match(result.stdout, /CAPTCHA allowance/);
      assert.match(result.stdout, /npm run start|npm start/);
      assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
      assert.equal(existsSync(path.join(destination, 'src', 'index.ts')), true);
    });
  });
}

test('generates the download-files TypeScript template', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      ['--template', 'download-files', '--language', 'typescript', '--no-install'],
      testCredentials(cwd)
    );

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-download-files');
    const generatedPackage = JSON.parse(
      readFileSync(path.join(destination, 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'lexmount-download-files');
    assert.equal(generatedPackage.scripts.download, 'tsx src/index.ts');
    assert.equal(generatedPackage.dependencies.lexmount, expectedSdkRange);
    assert.equal(generatedPackage.dependencies.playwright, '^1.52.0');

    const generatedSource = readFileSync(
      path.join(destination, 'src', 'index.ts'),
      'utf8'
    );
    assert.match(generatedSource, /downloads: \{ enabled: true \}/);
    assert.match(generatedSource, /Browser\.setDownloadBehavior/);
    assert.match(generatedSource, /sessions\.downloads\.list/);
    assert.match(generatedSource, /session\.close/);

    const generatedDownloads = readFileSync(
      path.join(destination, 'src', 'downloads.ts'),
      'utf8'
    );
    assert.match(generatedDownloads, /resource\.get/);
    assert.match(generatedDownloads, /resource\.archive/);
    assert.match(generatedDownloads, /sha256Hex/);

    const generatedEnv = readFileSync(path.join(destination, '.env'), 'utf8');
    assert.match(generatedEnv, /^LEXMOUNT_PROJECT_ID=project_test$/m);
    assert.match(generatedEnv, /^LEXMOUNT_API_KEY=sk_test_not_a_real_secret$/m);
    assert.match(
      readFileSync(path.join(destination, '.gitignore'), 'utf8'),
      /^artifacts\/$/m
    );
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
  });
});

test('supports a custom destination and renders a valid package name', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, [
      'My Browser Check',
      '--template=screenshot',
      '--language=typescript',
      '--no-install',
    ], testCredentials(cwd));

    assert.equal(result.status, 0, result.stderr);
    const generatedPackage = JSON.parse(
      readFileSync(path.join(cwd, 'My Browser Check', 'package.json'), 'utf8')
    );
    assert.equal(generatedPackage.name, 'my-browser-check');
  });
});

test('rejects unsupported languages with a useful message', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, [
      '--template',
      'screenshot',
      '--language',
      'python',
      '--no-install',
    ], testCredentials(cwd));

    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unsupported language for screenshot: python/);
    assert.match(result.stderr, /Supported languages: typescript/);
  });
});

test('rejects an unknown template name', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, [
      '--template',
      'unknown-template',
      '--language',
      'typescript',
      '--no-install',
    ], testCredentials(cwd));

    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unsupported template: unknown-template/);
    assert.match(
      result.stderr,
      /Supported templates: local-network-access, screenshot, webpage-to-json, search-results-to-json, web-check, persistent-login-state, parallel-browser-sessions, human-in-the-loop, download-files/
    );
  });
});

test('refuses to overwrite a non-empty destination', () => {
  withTemporaryDirectory((cwd) => {
    const destination = path.join(cwd, 'existing');
    writeFileSync(destination, 'not a directory');

    const result = runCli(cwd, [
      'existing',
      '--template',
      'screenshot',
      '--language',
      'typescript',
      '--no-install',
    ], testCredentials(cwd));

    assert.equal(result.status, 1);
    assert.match(result.stderr, /exists and is not a directory/);
  });
});

test('--no-auth supports offline generation without creating .env', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, [
      '--template',
      'screenshot',
      '--language',
      'typescript',
      '--no-install',
      '--no-auth',
    ]);

    assert.equal(result.status, 0, result.stderr);
    const destination = path.join(cwd, 'lexmount-screenshot');
    assert.equal(existsSync(path.join(destination, '.env')), false);
    assert.match(result.stdout, /cp \.env\.example \.env/);
  });
});

test('installs and immediately runs the generated screenshot example', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);

    const result = runCli(
      cwd,
      ['--template', 'screenshot', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      readFileSync(logPath, 'utf8').trim().split(/\r?\n/),
      [
        'install',
        'run screenshot -- --url https://semi.design/zh-CN/basic/button',
      ]
    );
    assert.match(result.stdout, /Running screenshot example/);
    assert.doesNotMatch(result.stdout, /Next steps:/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  });
});

test('installs and immediately runs the generated WebFetch example', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);

    const result = runCli(
      cwd,
      ['--template', 'webpage-to-json', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(logPath, 'utf8').trim().split(/\r?\n/), [
      'install',
      'run extract -- --url https://cn.vuejs.org/guide/introduction',
    ]);
    assert.match(result.stdout, /Running WebFetch extraction example/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  });
});

test('installs and immediately runs the generated search results example', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);

    const result = runCli(
      cwd,
      ['--template', 'search-results-to-json', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    const commands = readFileSync(logPath, 'utf8').trim().split(/\r?\n/);
    assert.equal(commands[0], 'install');
    assert.match(
      commands[1],
      /^run search -- --query "?Playwright 浏览器自动化"? --limit 3$/
    );
    assert.match(result.stdout, /Running search results extraction example/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  });
});

test('installs and immediately runs the generated web check example', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);

    const result = runCli(
      cwd,
      ['--template', 'web-check', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(logPath, 'utf8').trim().split(/\r?\n/), [
      'install',
      'run check:web --',
    ]);
    assert.match(result.stdout, /Running recorded web check example/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  });
});

test('installs and immediately runs the generated persistent login state example', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);

    const result = runCli(
      cwd,
      ['--template', 'persistent-login-state', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(logPath, 'utf8').trim().split(/\r?\n/), [
      'install',
      'run demo -- --url https://tdesign.tencent.com/starter/vue-next/login',
    ]);
    assert.match(result.stdout, /Running persistent login state example/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  });
});

test('installs and immediately runs the generated parallel browser sessions example', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);

    const result = runCli(
      cwd,
      ['--template', 'parallel-browser-sessions', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(logPath, 'utf8').trim().split(/\r?\n/), [
      'install',
      'run browse --',
    ]);
    assert.match(result.stdout, /Running parallel browser sessions example/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  });
});

test('installs but leaves the generated human handoff for an explicit manual run', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);

    const result = runCli(
      cwd,
      ['--template', 'human-in-the-loop', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(logPath, 'utf8').trim().split(/\r?\n/), [
      'install',
    ]);
    assert.match(result.stdout, /human handoff example was not run automatically/);
    assert.match(result.stdout, /npm run handoff/);
    assert.doesNotMatch(result.stdout, /Running human handoff example/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  });
});

test('installs and immediately runs the generated file download example', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);

    const result = runCli(
      cwd,
      ['--template', 'download-files', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(logPath, 'utf8').trim().split(/\r?\n/), [
      'install',
      'run download -- --url https://mirrors.tuna.tsinghua.edu.cn/nodejs-release/v24.1.0/ --locator a[href="node-v24.1.0-headers.tar.xz"]',
    ]);
    assert.match(result.stdout, /Running remote file download example/);
    assert.doesNotMatch(result.stderr, /DEP0190/);
  });
});

test('installs and immediately runs the automatic CAPTCHA example', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd);
    const result = runCli(
      cwd,
      ['--template', 'auto-captcha', '--language', 'typescript'],
      testCredentials(cwd, {
        FAKE_NPM_LOG: logPath,
        PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
        npm_config_user_agent: 'npm/10.0.0 node/v22.0.0',
      })
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(logPath, 'utf8').trim().split(/\r?\n/), [
      'install',
      'run start --',
    ]);
    assert.match(result.stdout, /CAPTCHA allowance/);
    assert.match(result.stdout, /Running automatic CAPTCHA example/);
    assert.doesNotMatch(result.stdout, /was not run automatically/);
    assert.doesNotMatch(result.stdout, /sk_test_not_a_real_secret/);
  });
});

test('prints help and version without requiring template flags', () => {
  const help = runCli(repositoryRoot, ['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--template <name>/);
  assert.match(help.stdout, /--cloud <cloud>/);
  assert.match(help.stdout, /supported: cn, global, na/);
  assert.match(help.stdout, /--language typescript --cloud na/);
  assert.match(help.stdout, /webpage-to-json/);
  assert.match(help.stdout, /search-results-to-json/);
  assert.match(help.stdout, /web-check/);
  assert.match(help.stdout, /persistent-login-state/);
  assert.match(help.stdout, /parallel-browser-sessions/);
  assert.match(help.stdout, /human-in-the-loop/);
  assert.match(help.stdout, /download-files/);

  const version = runCli(repositoryRoot, ['--version']);
  assert.equal(version.status, 0, version.stderr);
  assert.equal(version.stdout.trim(), packageVersion);
});

test('--cloud selects the matching API environment for generated projects', () => {
  withTemporaryDirectory((cwd) => {
    const credentialsWithoutBaseUrl = {
      LEXMOUNT_API_KEY: 'sk_test_not_a_real_secret',
      LEXMOUNT_PROJECT_ID: 'project_test',
      XDG_CONFIG_HOME: path.join(cwd, 'empty-config'),
    };
    const globalResult = runCli(
      cwd,
      [
        'global-project',
        '--template',
        'screenshot',
        '--language',
        'typescript',
        '--cloud',
        'global',
        '--no-install',
      ],
      credentialsWithoutBaseUrl
    );
    const cnResult = runCli(
      cwd,
      [
        'cn-project',
        '--template',
        'screenshot',
        '--language',
        'typescript',
        '--cloud=cn',
        '--no-install',
      ],
      credentialsWithoutBaseUrl
    );

    assert.equal(globalResult.status, 0, globalResult.stderr);
    assert.equal(cnResult.status, 0, cnResult.stderr);
    assert.match(
      readFileSync(path.join(cwd, 'global-project', '.env'), 'utf8'),
      /^LEXMOUNT_BASE_URL=https:\/\/api\.lexmount\.com$/m
    );
    assert.match(
      readFileSync(path.join(cwd, 'cn-project', '.env'), 'utf8'),
      /^LEXMOUNT_BASE_URL=https:\/\/api\.lexmount\.cn$/m
    );
  });
});

for (const [cloud, suffix] of [['cn', 'cn'], ['global', 'com']]) {
  test(`--cloud ${cloud} keeps offline templates on the selected API and console`, () => {
    withTemporaryDirectory((cwd) => {
      const templates = readdirSync(path.join(repositoryRoot, 'templates'), {
        withFileTypes: true,
      }).filter((entry) => entry.isDirectory());
      for (const { name } of templates) {
        const result = runCli(cwd, [
          '--template', name, '--language', 'typescript',
          '--cloud', cloud, '--no-auth', '--no-install',
        ]);
        assert.equal(result.status, 0, result.stderr);
        const directory = path.join(cwd, `lexmount-${name}`);
        const example = parseEnvFile(
          readFileSync(path.join(directory, '.env.example'), 'utf8')
        );
        assert.equal(example.LEXMOUNT_BASE_URL, `https://api.lexmount.${suffix}`, name);
        if (name === 'web-check') {
          assert.equal(example.LEXMOUNT_HOME_URL, `https://browser.lexmount.${suffix}`);
        }
        assert.equal(existsSync(path.join(directory, '.env')), false);
      }
    });
  });
}

const webHopsApi = 'https://api.webhops.io';
const webHopsConsole = 'https://www.webhops.io';

test('--cloud na prepares every TypeScript template for WebHops', () => {
  withTemporaryDirectory((cwd) => {
    const templates = readdirSync(path.join(repositoryRoot, 'templates'), {
      withFileTypes: true,
    }).filter((entry) => entry.isDirectory());
    for (const { name } of templates) {
      const result = runCli(
        cwd,
        ['--template', name, '--language', 'typescript', '--cloud=na', '--no-install'],
        testCredentials(cwd, { LEXMOUNT_BASE_URL: webHopsApi })
      );
      assert.equal(result.status, 0, result.stderr);
      assert.doesNotMatch(result.stdout + result.stderr, /sk_test_not_a_real_secret/);
      const directory = path.join(cwd, `lexmount-${name}`);
      for (const file of ['.env', '.env.example']) {
        const values = parseEnvFile(readFileSync(path.join(directory, file), 'utf8'));
        assert.equal(values.LEXMOUNT_BASE_URL, webHopsApi, name);
        assert.equal(values.LEXMOUNT_REGION, undefined);
        if (name === 'web-check') assert.equal(values.LEXMOUNT_HOME_URL, webHopsConsole);
        if (file === '.env.example') assert.equal(values.LEXMOUNT_API_KEY, 'your_api_key_here');
      }
      const entry = readFileSync(path.join(directory, 'src', 'index.ts'), 'utf8');
      assert.ok(entry.startsWith("import './webhops-env.js';"));
      const setup = readFileSync(path.join(directory, 'src', 'webhops-env.ts'), 'utf8');
      assert.ok(setup.includes(webHopsApi) && setup.includes(webHopsConsole));
      if (name === 'auto-captcha') {
        assert.ok(entry.includes("'api.webhops.io': 'https://www.webhops.io'"));
      }
    }
  });
});

test('--cloud na --no-auth keeps the offline API and Replay settings without a key', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, [
      '--template', 'web-check', '--language', 'typescript',
      '--cloud', 'na', '--no-auth', '--no-install',
    ]);
    assert.equal(result.status, 0, result.stderr);
    const directory = path.join(cwd, 'lexmount-web-check');
    assert.equal(existsSync(path.join(directory, '.env')), false);
    const example = parseEnvFile(readFileSync(path.join(directory, '.env.example'), 'utf8'));
    assert.equal(example.LEXMOUNT_BASE_URL, webHopsApi);
    assert.equal(example.LEXMOUNT_HOME_URL, webHopsConsole);
  });
});

test('WebHops never borrows credentials from a different or unspecified cloud', () => {
  withTemporaryDirectory((cwd) => {
    const options = { cwd, homeDirectory: cwd, requestedApiBaseUrl: webHopsApi };
    writeFileSync(path.join(cwd, '.env'), 'LEXMOUNT_API_KEY=old\nLEXMOUNT_PROJECT_ID=old\n');
    writeFileSync(path.join(cwd, '.env.local'), `LEXMOUNT_BASE_URL=${webHopsApi}\n`);
    for (const url of [undefined, 'bad-url', 'https://api.lexmount.com', webHopsApi + '.invalid']) {
      const env = testCredentials(cwd, { LEXMOUNT_BASE_URL: url });
      const result = discoverCredentials({ ...options, env });
      assert.equal(result.apiBaseUrl, webHopsApi);
      assert.equal(result.credentials, undefined);
    }
    const env = testCredentials(cwd, {
      LEXMOUNT_BASE_URL: webHopsApi,
      LEXMOUNT_WEBFETCH_BASE_URL: 'https://api.lexmount.com',
    });
    assert.equal(discoverCredentials({ ...options, env }).credentials, undefined);
    const placeholder = testCredentials(cwd, {
      LEXMOUNT_BASE_URL: webHopsApi,
      LEXMOUNT_API_KEY: 'your_api_key_here',
      LEXMOUNT_PROJECT_ID: 'your_project_id_here',
    });
    assert.equal(discoverCredentials({ ...options, env: placeholder }).credentials, undefined);
    writeFileSync(path.join(cwd, '.env.local'),
      `LEXMOUNT_BASE_URL=${webHopsApi}/\nLEXMOUNT_API_KEY=na-key\nLEXMOUNT_PROJECT_ID=na-id\n`);
    const result = discoverCredentials({ ...options, env });
    assert.equal(result.credentials.projectId, 'na-id');
    assert.equal(result.credentials.source, '.env.local');
  });
});

test('WebHops respects the preferred CLI, explicit profile paths and expiration', () => {
  withTemporaryDirectory((cwd) => {
    const env = { XDG_CONFIG_HOME: cwd };
    const options = { cwd, env, requestedApiBaseUrl: webHopsApi };
    function profile(cli, name, extra = {}) {
      const directory = path.join(cwd, 'lexmount', cli);
      mkdirSync(directory, { recursive: true });
      const file = path.join(directory, name);
      writeFileSync(file, JSON.stringify({
        kind: cli === 'browser-cli' ? 'api_key' : undefined,
        api_key: 'fake-key', project_id: cli, api_base_url: webHopsApi, ...extra,
      }));
      return file;
    }
    profile('browser-cli', 'credentials-webhops-na.json');
    profile('webfetch-cli', 'credentials-webhops-na.json');
    profile('browser-cli', 'credentials.json', { project_id: 'default' });
    assert.equal(discoverCredentials(options).credentials.projectId, 'browser-cli');
    assert.equal(discoverCredentials({ ...options, preferredCli: 'webfetch-cli' })
      .credentials.projectId, 'webfetch-cli');
    env.LEXMOUNT_BROWSER_CREDENTIALS_FILE = profile('browser-cli', 'old.json', {
      expires_at: '2001-01-01T00:00:00Z',
    });
    assert.equal(discoverCredentials(options).credentials.projectId, 'webfetch-cli');
    env.LEXMOUNT_WEBFETCH_CREDENTIALS_FILE = profile('webfetch-cli', 'other.json', {
      api_base_url: 'https://api.lexmount.cn',
    });
    assert.equal(discoverCredentials(options).credentials, undefined);
  });
});

test('--cloud na keeps other cloud settings out of install and first run', () => {
  withTemporaryDirectory((cwd) => {
    const { binDirectory, logPath } = createFakeNpm(cwd, { checkCloudEnv: true });
    const profile = path.join(cwd, 'webfetch.json');
    const original = JSON.stringify({
      project_id: 'webhops-project', api_key: 'fixture-key', api_base_url: webHopsApi,
    });
    writeFileSync(profile, original);
    const result = runCli(cwd, [
      '--template', 'webpage-to-json', '--language', 'typescript', '--cloud', 'na',
    ], testCredentials(cwd, {
      PATH: binDirectory + path.delimiter + process.env.PATH,
      npm_config_user_agent: 'npm/10',
      FAKE_NPM_LOG: logPath,
      LEXMOUNT_WEBFETCH_CREDENTIALS_FILE: profile,
      LEXMOUNT_WEBFETCH_BASE_URL: 'https://api.lexmount.com',
      LEXMOUNT_REGION: 'other-region',
      LEXMOUNT_HOME_URL: 'https://browser.lexmount.cn',
    }));
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(logPath, 'utf8'), /^install\r?\nrun extract /);
    assert.equal(readFileSync(profile, 'utf8'), original);
    const env = parseEnvFile(readFileSync(path.join(cwd, 'lexmount-webpage-to-json', '.env'), 'utf8'));
    assert.equal(env.LEXMOUNT_PROJECT_ID, 'webhops-project');
    assert.equal(env.LEXMOUNT_BASE_URL, webHopsApi);
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-key|sk_test_not_a_real_secret/);
  });
});

test('WebHops authorization opens the correct console and requires a matching API', async () => {
  for (const origin of [webHopsApi, 'https://api.lexmount.com', undefined]) {
    const authorization = authorizeWithBrowser({
      ...resolveCloudEnvironment('na'),
      timeoutMs: 2000,
      openUrl: async (url) => {
        const start = new URL(url);
        assert.equal(start.origin + start.pathname, webHopsConsole + '/connect/codex');
        const callback = new URL(start.searchParams.get('redirect_uri'));
        callback.searchParams.set('code', 'fake-code');
        callback.searchParams.set('state', start.searchParams.get('state'));
        await (await fetch(callback)).text();
        return true;
      },
      fetchImpl: async (url) => {
        assert.equal(url, webHopsConsole + '/api/connect/codex/exchange');
        return Response.json({ credential: {
          project_id: 'na-project', api_key: 'fake-key', api_base_url: origin,
        } });
      },
    });
    if (origin === webHopsApi) {
      assert.equal((await authorization).apiBaseUrl, webHopsApi);
    } else {
      await assert.rejects(authorization, /different API environment|did not return an API address/);
    }
  }
});

test('--cloud rejects unsupported values and conflicting legacy configuration', () => {
  withTemporaryDirectory((cwd) => {
    const unsupported = runCli(cwd, [
      '--template',
      'screenshot',
      '--language',
      'typescript',
      '--cloud',
      'eu',
      '--no-install',
    ]);
    assert.equal(unsupported.status, 1);
    assert.match(
      unsupported.stderr,
      /Unsupported cloud: eu\. Supported clouds: cn, global, na/
    );

    const inheritedProperty = runCli(cwd, [
      '--template',
      'screenshot',
      '--language',
      'typescript',
      '--cloud',
      'toString',
      '--no-install',
    ]);
    assert.equal(inheritedProperty.status, 1);
    assert.match(
      inheritedProperty.stderr,
      /Unsupported cloud: toString\. Supported clouds: cn, global/
    );

    const conflicting = runCli(
      cwd,
      [
        '--template',
        'screenshot',
        '--language',
        'typescript',
        '--cloud',
        'global',
        '--no-install',
      ],
      testCredentials(cwd)
    );
    assert.equal(conflicting.status, 1);
    assert.match(
      conflicting.stderr,
      /selected cloud uses https:\/\/api\.lexmount\.com/
    );
    assert.match(
      conflicting.stderr,
      /LEXMOUNT_BASE_URL is configured as https:\/\/api\.lexmount\.cn/
    );
  });
});

test('--cloud cannot be combined with a custom authorization console', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(cwd, [
      '--template',
      'screenshot',
      '--language',
      'typescript',
      '--cloud',
      'cn',
      '--connect-base-url',
      'https://example.com',
      '--no-install',
    ]);

    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /--cloud cannot be combined with --connect-base-url/
    );
  });
});

test('legacy base URL selection remains compatible and prints a migration warning', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      [
        '--template',
        'screenshot',
        '--language',
        'typescript',
        '--no-install',
      ],
      testCredentials(cwd, {
        LEXMOUNT_BASE_URL: 'https://api.lexmount.com',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      readFileSync(path.join(cwd, 'lexmount-screenshot', '.env'), 'utf8'),
      /^LEXMOUNT_BASE_URL=https:\/\/api\.lexmount\.com$/m
    );
    assert.match(result.stderr, /LEXMOUNT_BASE_URL is deprecated/);
  });
});

test('custom legacy environments remain supported without an official-cloud warning', () => {
  withTemporaryDirectory((cwd) => {
    const result = runCli(
      cwd,
      [
        '--template',
        'screenshot',
        '--language',
        'typescript',
        '--no-install',
      ],
      testCredentials(cwd, {
        LEXMOUNT_BASE_URL: 'https://apitest.local.lexmount.net',
      })
    );

    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /LEXMOUNT_BASE_URL is deprecated/);
  });
});

test('parses exported and quoted dotenv credentials', () => {
  assert.deepEqual(
    parseEnvFile(
      'export LEXMOUNT_API_KEY="secret"\nLEXMOUNT_PROJECT_ID=project-1\n'
    ),
    {
      LEXMOUNT_API_KEY: 'secret',
      LEXMOUNT_PROJECT_ID: 'project-1',
    }
  );
});

test('discovers matching browser-cli credentials without exposing values', () => {
  withTemporaryDirectory((cwd) => {
    const configRoot = path.join(cwd, 'config');
    const credentialsDirectory = path.join(
      configRoot,
      'lexmount',
      'browser-cli'
    );
    mkdirSync(credentialsDirectory, { recursive: true });
    writeFileSync(
      path.join(credentialsDirectory, 'credentials.json'),
      JSON.stringify({
        kind: 'api_key',
        api_key: 'file-secret',
        project_id: 'file-project',
        api_base_url: 'https://api.lexmount.com',
      })
    );

    const discovered = discoverCredentials({
      cwd,
      env: { XDG_CONFIG_HOME: configRoot },
      homeDirectory: cwd,
    });
    assert.equal(discovered.credentials.source, 'browser-cli credentials');
    assert.equal(discovered.credentials.projectId, 'file-project');
    assert.equal(discovered.apiBaseUrl, 'https://api.lexmount.com');
  });
});

test('discovers webfetch-cli credentials', () => {
  withTemporaryDirectory((cwd) => {
    const configRoot = path.join(cwd, 'config');
    const browserCredentialsDirectory = path.join(
      configRoot,
      'lexmount',
      'browser-cli'
    );
    const credentialsDirectory = path.join(
      configRoot,
      'lexmount',
      'webfetch-cli'
    );
    mkdirSync(browserCredentialsDirectory, { recursive: true });
    mkdirSync(credentialsDirectory, { recursive: true });
    writeFileSync(
      path.join(browserCredentialsDirectory, 'credentials.json'),
      JSON.stringify({
        kind: 'api_key',
        api_key: 'browser-secret',
        project_id: 'browser-project',
        api_base_url: 'https://api.lexmount.cn',
      })
    );
    writeFileSync(
      path.join(credentialsDirectory, 'credentials.json'),
      JSON.stringify({
        api_key: 'webfetch-secret',
        project_id: 'webfetch-project',
        api_base_url: 'https://api.lexmount.com',
      })
    );

    const discovered = discoverCredentials({
      cwd,
      env: { XDG_CONFIG_HOME: configRoot },
      homeDirectory: cwd,
      preferredCli: 'webfetch-cli',
    });
    assert.equal(discovered.credentials.source, 'webfetch-cli credentials');
    assert.equal(discovered.credentials.projectId, 'webfetch-project');
    assert.equal(discovered.apiBaseUrl, 'https://api.lexmount.com');
  });
});

test('maps office and qcloud-hk API hosts to their authorization consoles', () => {
  assert.equal(
    resolveConnectBaseUrl('https://apitest.local.lexmount.net'),
    'https://test.local.lexmount.net'
  );
  assert.equal(
    resolveConnectBaseUrl('https://api.lexmount.com'),
    'https://browser.lexmount.com'
  );
  assert.equal(
    resolveConnectBaseUrl('https://api.lexmount.cn'),
    'https://browser.lexmount.cn'
  );
});

test('maps supported cloud names to fixed API and authorization origins', () => {
  assert.deepEqual(resolveCloudEnvironment('cn'), {
    apiBaseUrl: 'https://api.lexmount.cn',
    connectBaseUrl: 'https://browser.lexmount.cn',
  });
  assert.deepEqual(resolveCloudEnvironment('global'), {
    apiBaseUrl: 'https://api.lexmount.com',
    connectBaseUrl: 'https://browser.lexmount.com',
  });
  assert.deepEqual(resolveCloudEnvironment('na'), {
    apiBaseUrl: webHopsApi,
    connectBaseUrl: webHopsConsole,
  });
  assert.equal(isOfficialCloudApiBaseUrl(webHopsApi), true);
  assert.equal(resolveConnectBaseUrl(webHopsApi + '/'), webHopsConsole);
  assert.equal(isOfficialCloudApiBaseUrl('https://api.lexmount.cn'), true);
  assert.equal(isOfficialCloudApiBaseUrl('https://api.lexmount.com/'), true);
  assert.equal(
    isOfficialCloudApiBaseUrl('https://apitest.local.lexmount.net'),
    false
  );
});

test('browser opener returns after spawn without waiting for the opener to exit', async () => {
  const child = new EventEmitter();
  let unrefCalled = false;
  child.unref = () => {
    unrefCalled = true;
  };

  const opened = openExternalUrl('https://browser.lexmount.cn/connect/codex', {
    platform: 'linux',
    spawnImpl: (command, args, options) => {
      assert.equal(command, 'xdg-open');
      assert.deepEqual(args, [
        'https://browser.lexmount.cn/connect/codex',
      ]);
      assert.equal(options.detached, true);
      assert.equal(options.stdio, 'ignore');
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
  });

  assert.equal(await opened, true);
  assert.equal(unrefCalled, true);
});

test('completes loopback PKCE authorization and exchanges credentials', async () => {
  let exchangeBody;
  let callbackConnectionHeader;
  const callbackAgent = new http.Agent({ keepAlive: true });
  const progress = [];
  const exchangeServer = http.createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      exchangeBody = JSON.parse(body);
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          ok: true,
          credential: {
            api_key: 'authorized-secret',
            project_id: 'authorized-project',
            api_base_url: exchangeBaseUrl,
          },
        })
      );
    });
  });
  await new Promise((resolve) => exchangeServer.listen(0, '127.0.0.1', resolve));
  const address = exchangeServer.address();
  assert.ok(address && typeof address !== 'string');
  const exchangeBaseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const authorizationStartedAt = Date.now();
    const credentials = await authorizeWithBrowser({
      apiBaseUrl: exchangeBaseUrl,
      connectBaseUrl: exchangeBaseUrl,
      intent: 'scaffold-webfetch-example',
      scopes: ['browser:read'],
      timeoutMs: 2_000,
      openUrl: async (url) => {
        const connectUrl = new URL(url);
        assert.equal(connectUrl.searchParams.get('intent'), 'scaffold-webfetch-example');
        assert.equal(connectUrl.searchParams.get('scope'), 'browser:read');
        const callbackUrl = new URL(connectUrl.searchParams.get('redirect_uri'));
        callbackUrl.searchParams.set('code', 'one-time-code');
        callbackUrl.searchParams.set('state', connectUrl.searchParams.get('state'));
        await new Promise((resolve, reject) => {
          const request = http.get(
            callbackUrl,
            { agent: callbackAgent },
            (response) => {
              callbackConnectionHeader = response.headers.connection;
              response.resume();
              response.once('end', resolve);
            }
          );
          request.once('error', reject);
        });
        return true;
      },
      onProgress: (message) => progress.push(message),
    });
    const authorizationDurationMs = Date.now() - authorizationStartedAt;

    assert.equal(credentials.projectId, 'authorized-project');
    assert.equal(credentials.apiKey, 'authorized-secret');
    assert.equal(credentials.apiBaseUrl, exchangeBaseUrl);
    assert.equal(exchangeBody.code, 'one-time-code');
    assert.match(exchangeBody.code_verifier, /^[A-Za-z0-9_-]{43,128}$/);
    assert.match(exchangeBody.redirect_uri, /^http:\/\/127\.0\.0\.1:/);
    assert.equal(callbackConnectionHeader, 'close');
    assert.ok(
      authorizationDurationMs < 1_000,
      `authorization took ${authorizationDurationMs}ms`
    );
    assert.deepEqual(progress, [
      'Authorization callback received. Exchanging credentials...',
      'Lexmount credentials received. Preparing project...',
    ]);
  } finally {
    callbackAgent.destroy();
    exchangeServer.closeIdleConnections?.();
    exchangeServer.closeAllConnections?.();
    await new Promise((resolve) => exchangeServer.close(resolve));
  }
});
