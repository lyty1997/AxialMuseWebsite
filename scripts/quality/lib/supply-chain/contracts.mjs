export const OFFICIAL_REGISTRY = "https://registry.npmjs.org/";

// D-187 精确绑定经准入的传递覆盖；任何新增键、嵌套或版本变化都重新决策。
export const ROOT_DEPENDENCY_OVERRIDES = Object.freeze({
  "serialize-javascript": "7.1.3",
  tinypool: "2.1.2",
  uuid: "11.1.1",
  "websocket-driver": "0.8.3",
});

export const PROJECT_NPM_CONFIG = Object.freeze({
  registry: OFFICIAL_REGISTRY,
  "replace-registry-host": "never",
  "strict-ssl": "true",
  "ignore-scripts": "true",
  audit: "false",
  fund: "false",
  "update-notifier": "false",
  "package-lock": "true",
  "lockfile-version": "3",
});

// Node 版本只从 .nvmrc 与 engines 下界读取；D-073 单独固定各角色随附的 npm。
export const NPM_VERSIONS_BY_ROLE = Object.freeze({
  primary: "11.16.0",
  minimum: "11.13.0",
});

export const RUN_SCRIPT_COMMANDS = Object.freeze({
  quality: Object.freeze(["node scripts/quality/run-quality.mjs"]),
  typecheck: Object.freeze(["tsc --noEmit"]),
  test: Object.freeze(["node scripts/quality/run-tests.mjs"]),
  build: Object.freeze(["node scripts/build/build-site.mjs --mode production"]),
  "package:artifact": Object.freeze(["node scripts/release/package-site.mjs"]),
  "check:artifact": Object.freeze([
    "node scripts/quality/check-release-package.mjs",
  ]),
});

export const RUN_SCRIPT_ALLOWLIST = Object.freeze(Object.keys(RUN_SCRIPT_COMMANDS));

// 本轮获准的告警包、解除 qs 版本约束所需的父包及 D-186 审计发现。
export const UPDATE_LOCK_ALLOWLIST = Object.freeze([
  "@swc/html", "baseline-browser-mapping", "body-parser", "brace-expansion",
  "browserslist", "colord", "compression", "cross-spawn", "express", "fast-uri",
  "follow-redirects", "http-proxy-middleware", "image-size", "joi", "js-yaml",
  "launch-editor", "nanoid", "postcss", "postcss-selector-parser", "proxy-addr",
  "qs", "serialize-javascript", "shell-quote", "source-map-js", "svgo", "terser", "tinypool",
  "webpack-dev-middleware", "websocket-driver", "ws",
]);

export const PROFILE_NAMES = Object.freeze([
  "resolve-lock",
  "update-lock",
  "ci",
  "audit",
  "sbom-native",
  "run-script",
]);

export const BLOCKED_ENVIRONMENT_KEYS = Object.freeze([
  "node_env",
  "node_extra_ca_certs",
  "ssl_cert_file",
  "ssl_cert_dir",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
]);
