import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {
  checkCiWorkflow,
  checkCiWorkflowSource,
  checkMaintenanceDrillSource,
  checkWorkflowContextPrivacy,
  CiWorkflowError,
} from "../../scripts/quality/lib/ci-workflow.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CANONICAL = readFileSync(
  resolve(ROOT, ".github/workflows/ci.yml"),
  "utf8",
);
const MAINTENANCE = readFileSync(resolve(ROOT, ".github/workflows/maintenance.yml"), "utf8");
const MAINTENANCE_HELPER = readFileSync(resolve(ROOT, "ops/monitor/workflow_context.py"), "utf8");
const TAT_READ_ONLY = readFileSync(resolve(ROOT, ".github/workflows/tat-read-only.yml"), "utf8");
const JOB_NAMES = Object.freeze([
  "website-quality",
  "node-minimum",
  "production-artifact",
]);
const BUILD_JOB_NAMES = Object.freeze([
  "website-quality",
  "node-minimum",
]);
const PREREQUISITE_JOB_NAMES = Object.freeze([
  "website-quality",
  "node-minimum",
]);
const PRIMARY_NODE_JOB_NAMES = Object.freeze([
  "website-quality",
  "production-artifact",
]);
const PRIVATE_RUNTIME_JOB_NAMES = Object.freeze([
  "website-quality",
  "node-minimum",
  "production-artifact",
]);
const JOB_ANCHORS = Object.freeze({
  "website-quality": "      - name: Frozen dependency install",
  "node-minimum": "      - name: Frozen dependency install",
  "production-artifact": "      - name: Frozen dependency install",
});
const JOB_TIMEOUTS = Object.freeze({
  "website-quality": 45,
  "node-minimum": 45,
  "production-artifact": 60,
});
const JOB_RUN_COMMANDS = Object.freeze({
  "website-quality": "node scripts/quality/run-isolated-npm.mjs ci",
  "node-minimum": "node scripts/quality/run-isolated-npm.mjs ci",
  "production-artifact": "node scripts/quality/check-production-artifact-outputs.mjs",
});

function replaceOnce(source, search, replacement) {
  const index = source.indexOf(search);
  assert.notEqual(index, -1, `fixture mutation target missing: ${search}`);
  return `${source.slice(0, index)}${replacement}${source.slice(index + search.length)}`;
}

function replaceInJob(source, jobName, search, replacement) {
  const header = `  ${jobName}:\n`;
  const jobStart = source.indexOf(header);
  assert.notEqual(jobStart, -1, `fixture job missing: ${jobName}`);
  const bodyStart = jobStart + header.length;
  const nextJob = /^  [a-z][a-z0-9-]*:\n/mu.exec(source.slice(bodyStart));
  const jobEnd = nextJob === null ? source.length : bodyStart + nextJob.index;
  const jobSource = source.slice(jobStart, jobEnd);
  const targetIndex = jobSource.indexOf(search);
  assert.notEqual(
    targetIndex,
    -1,
    `fixture mutation target missing from ${jobName}: ${search}`,
  );
  assert.equal(
    jobSource.indexOf(search, targetIndex + search.length),
    -1,
    `fixture mutation target is ambiguous in ${jobName}: ${search}`,
  );
  const absoluteIndex = jobStart + targetIndex;
  return `${source.slice(0, absoluteIndex)}${replacement}${source.slice(absoluteIndex + search.length)}`;
}

function expectCode(source, code) {
  assert.throws(
    () => checkCiWorkflowSource(source),
    (error) => error instanceof CiWorkflowError && error.code === code,
  );
}

function withTemporaryRoot(callback) {
  const root = mkdtempSync(join(tmpdir(), "axial-muse-ci-workflow-"));
  try {
    return callback(root);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

test("CODE-020 canonical CI topology passes with deploy job and pinned Actions", () => {
  assert.deepEqual(checkCiWorkflowSource(CANONICAL), {
    actionCount: 10,
    jobCount: 4,
  });
});

test("敏感标识的上下文契约独立于 workflow 字节摘要", () => {
  const sources = {ci: CANONICAL, maintenance: MAINTENANCE, inventory: TAT_READ_ONLY};
  assert.deepEqual(checkWorkflowContextPrivacy(sources), {ok: true});
  const mutations = [
    ["ci", "${{ secrets.AXIAL_TAT_COMMAND_ID }}", "${{ vars.AXIAL_TAT_COMMAND_ID }}"],
    ["ci", "${{ secrets.AXIAL_TAT_INSTANCE_ID }}", "${{ vars['AXIAL_TAT_INSTANCE_ID'] }}"],
    ["maintenance", "${{ secrets.MONITOR_TAT_COMMAND_ID }}", "${{ vars.MONITOR_TAT_COMMAND_ID }}"],
    ["maintenance", "${{ secrets.MONITOR_TAT_INSTANCE_ID }}", "${{ secrets.MONITOR_TAT_INSTANCE_ID || vars.MONITOR_TAT_INSTANCE_ID }}"],
    ["inventory", "${{ secrets.MONITOR_TAT_INSTANCE_ID }}", "${{ vars.MONITOR_TAT_INSTANCE_ID }}"],
    ["inventory", "              instance = os.environ[\"TAT_INSTANCE_ID\"]", "              print(os.environ[\"TAT_INSTANCE_ID\"])"],
    ["ci", "          AXIAL_TAT_REGION: ${{ vars.AXIAL_TAT_REGION }}", "          AXIAL_TAT_REGION: ${{ toJSON(vars) }}"],
    ["maintenance", "          MONITOR_POLICY_JSON: ${{ vars.MONITOR_POLICY_JSON }}", "          MONITOR_POLICY_JSON: ${{ toJSON(secrets) }}"],
    ["maintenance", "          MONITOR_TAT_COMMAND_ID: ${{ secrets.MONITOR_TAT_COMMAND_ID }}\n", ""],
    ["ci", "          AXIAL_TAT_COMMAND_ID: ${{ secrets.AXIAL_TAT_COMMAND_ID }}\n", "          AXIAL_TAT_COMMAND_ID: ${{ secrets.AXIAL_TAT_COMMAND_ID }}\n          AXIAL_TAT_COMMAND_ID: ${{ secrets.AXIAL_TAT_COMMAND_ID }}\n"],
  ];
  for (const [name, search, replacement] of mutations) {
    const changed = {...sources, [name]: replaceOnce(sources[name], search, replacement)};
    assert.throws(
      () => checkWorkflowContextPrivacy(changed),
      (error) => error instanceof CiWorkflowError && error.code === "CI_WORKFLOW_PRIVACY",
    );
  }
});

test("CODE-020 repository workflow file set is closed and maintenance is immutable", () => {
  withTemporaryRoot((root) => {
    const directory = join(root, ".github", "workflows");
    mkdirSync(directory, {recursive: true});
    mkdirSync(join(root, "ops/monitor"), {recursive: true});
    writeFileSync(join(directory, "ci.yml"), CANONICAL, "utf8");
    writeFileSync(join(directory, "maintenance.yml"), MAINTENANCE, "utf8");
    writeFileSync(join(directory, "tat-read-only.yml"), TAT_READ_ONLY, "utf8");
    writeFileSync(join(root, "ops/monitor/workflow_context.py"), MAINTENANCE_HELPER, "utf8");
    assert.deepEqual(checkCiWorkflow(root), {
      actionCount: 10,
      jobCount: 4,
    });
    for (const module of [
      "test_retirement_commands",
      "test_resource_drill",
      "test_resource_alerts",
      "test_resource_incident",
      "test_tat_read_only_workflow",
      "test_release_commands",
      "test_fetch_artifact",
      "test_public_nginx_acceptance",
      "test_release_nginx_acceptance",
    ]) {
      const monitorJob = MAINTENANCE.split("  monitor-tests:\n")[1].split("\n  maintenance:")[0];
      assert.ok(monitorJob.includes(module), `missing PR regression: ${module}`);
      writeFileSync(join(directory, "maintenance.yml"), replaceOnce(MAINTENANCE, module, ""));
      assert.throws(
        () => checkCiWorkflow(root),
        (error) => error instanceof CiWorkflowError && error.code === "CI_WORKFLOW_MAINTENANCE",
      );
    }
    writeFileSync(join(directory, "maintenance.yml"), MAINTENANCE.replace("17 0 * * *", "18 0 * * *"));
    assert.throws(
      () => checkCiWorkflow(root),
      (error) => error instanceof CiWorkflowError && error.code === "CI_WORKFLOW_MAINTENANCE",
    );
    writeFileSync(join(directory, "maintenance.yml"), MAINTENANCE, "utf8");
    writeFileSync(join(root, "ops/monitor/workflow_context.py"), `${MAINTENANCE_HELPER}\n`);
    assert.throws(
      () => checkCiWorkflow(root),
      (error) => error instanceof CiWorkflowError && error.code === "CI_WORKFLOW_MAINTENANCE",
    );
    writeFileSync(join(root, "ops/monitor/workflow_context.py"), MAINTENANCE_HELPER, "utf8");
    for (const [search, replacement] of [
      ["workflow_dispatch:", "push:"],
      ["contents: read", "contents: write"],
      ["environment: maintenance", "environment: production"],
      ["github.ref == 'refs/heads/main'", "true"],
      ["ref: ${{ github.sha }}", "ref: dev"],
      ["persist-credentials: false", "persist-credentials: true"],
      ["DescribeInvocationTasks", "InvokeCommand"],
      ["\"HideOutput\": True", "\"HideOutput\": False"],
      ["offset += len(page)", "offset = total"],
    ]) {
      writeFileSync(join(directory, "tat-read-only.yml"), replaceOnce(TAT_READ_ONLY, search, replacement));
      assert.throws(
        () => checkCiWorkflow(root),
        (error) => error instanceof CiWorkflowError && error.code === "CI_WORKFLOW_TAT_READ_ONLY",
      );
    }
    writeFileSync(join(directory, "tat-read-only.yml"), TAT_READ_ONLY, "utf8");
    writeFileSync(
      join(directory, "release.yml"),
      "name: bypass\non: push\njobs: {}\n",
      "utf8",
    );
    assert.throws(
      () => checkCiWorkflow(root),
      (error) => (
        error instanceof CiWorkflowError
        && error.code === "CI_WORKFLOW_FILE_SET"
      ),
    );
  });
  withTemporaryRoot((root) => {
    const directory = join(root, ".github", "workflows");
    mkdirSync(directory, {recursive: true});
    const target = join(root, "ci-target.yml");
    writeFileSync(target, CANONICAL, "utf8");
    symlinkSync(target, join(directory, "ci.yml"));
    writeFileSync(join(directory, "maintenance.yml"), MAINTENANCE, "utf8");
    assert.throws(
      () => checkCiWorkflow(root),
      (error) => (
        error instanceof CiWorkflowError
        && error.code === "CI_WORKFLOW_FILE_SET"
      ),
    );
  });
});

test("monitor network drill remains opt-in and is excluded from scheduled runs", () => {
  assert.deepEqual(checkMaintenanceDrillSource(MAINTENANCE), {ok: true});
  for (const [search, replacement] of [
    ["        default: false\n", "        default: true\n"],
    ["github.event_name == 'workflow_dispatch' && inputs.network_drill", "inputs.network_drill"],
    ["inputs.network_drill && '1' || '0'", "inputs.network_drill && '0' || '1'"],
    ["test_network_drill", "test_missing_drill"],
  ]) {
    const changed = replaceOnce(MAINTENANCE, search, replacement);
    assert.throws(() => checkMaintenanceDrillSource(changed),
      (error) => error instanceof CiWorkflowError && error.code === "CI_WORKFLOW_NETWORK_DRILL");
  }
});

test("#34 main runs remain live while other CI runs can cancel", () => {
  expectCode(
    replaceOnce(
      CANONICAL,
      "  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}",
      "  cancel-in-progress: true",
    ),
    "CI_WORKFLOW_HEADER",
  );
});

test("#34 active deploy job cannot gain wider scope or skip Secret gate", () => {
  expectCode(
    replaceInJob(
      CANONICAL,
      "deploy-production",
      "      actions: read\n",
      "      actions: write\n",
    ),
    "CI_WORKFLOW_DEPLOY",
  );
  expectCode(
    replaceInJob(
      CANONICAL,
      "deploy-production",
      "        run: node scripts/deploy/check-production-deploy-identity.mjs\n",
      "        run: true\n",
    ),
    "CI_WORKFLOW_DEPLOY",
  );
});

test("D-097 pull request、dev 与 main 触发器缺一不可", () => {
  for (const [search, replacement] of [
    ["  pull_request:\n", ""],
    ["      - main\n", "      - release\n"],
    ["      - dev\n", "      - feature\n"],
  ]) {
    expectCode(
      replaceOnce(CANONICAL, search, replacement),
      "CI_WORKFLOW_HEADER",
    );
  }
});

test("D-097 exact job set rejects a renamed minimum job", () => {
  expectCode(
    replaceOnce(CANONICAL, "  node-minimum:", "  node-floor:"),
    "CI_WORKFLOW_JOBS",
  );
});

test("D-097 floating and unapproved Action references fail", () => {
  for (const jobName of JOB_NAMES) {
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09",
        "actions/checkout@v5",
      ),
      "CI_WORKFLOW_ACTION_PIN",
    );
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09",
        "actions/checkout@0000000000000000000000000000000000000000",
      ),
      "CI_WORKFLOW_ACTION_SET",
    );
  }
  for (const jobName of JOB_NAMES) {
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444",
        "actions/setup-node@v5",
      ),
      "CI_WORKFLOW_ACTION_PIN",
    );
  }
  expectCode(
    replaceInJob(
      CANONICAL,
      "website-quality",
      "actions/setup-java@03ad4de0992f5dab5e18fcb136590ce7c4a0ac95",
      "actions/setup-java@v5",
    ),
    "CI_WORKFLOW_ACTION_PIN",
  );
  expectCode(
    replaceInJob(
      CANONICAL,
      "production-artifact",
      "actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a",
      "actions/upload-artifact@v7",
    ),
    "CI_WORKFLOW_ACTION_PIN",
  );
  expectCode(
    replaceInJob(
      CANONICAL,
      "production-artifact",
      "actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a",
      "actions/upload-artifact@0000000000000000000000000000000000000000",
    ),
    "CI_WORKFLOW_ACTION_SET",
  );
});

test("E-013 both quality jobs require full history and no persisted credentials", () => {
  for (const jobName of BUILD_JOB_NAMES) {
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "          fetch-depth: 0",
        "          fetch-depth: 1",
      ),
      "CI_WORKFLOW_JOB_STEPS",
    );
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "          persist-credentials: false",
        "          persist-credentials: true",
      ),
      "CI_WORKFLOW_JOB_STEPS",
    );
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "          fetch-depth: 0\n          persist-credentials: false",
        "          fetch-depth: 0\n          persist-credentials: false\n          ref: ${{ github.sha }}",
      ),
      "CI_WORKFLOW_JOB_STEPS",
    );
  }
});

test("E-015 producer checks out the exact full SHA without partial checkout", () => {
  for (const [search, replacement] of [
    ["          ref: ${{ github.sha }}", "          ref: main"],
    ["          fetch-depth: 0", "          fetch-depth: 1"],
    [
      "          persist-credentials: false",
      "          persist-credentials: true",
    ],
    [
      "          fetch-depth: 0\n          persist-credentials: false",
      "          fetch-depth: 0\n          persist-credentials: false\n          sparse-checkout: src",
    ],
  ]) {
    expectCode(
      replaceInJob(
        CANONICAL,
        "production-artifact",
        search,
        replacement,
      ),
      "CI_WORKFLOW_JOB_STEPS",
    );
  }
});

test("E-015 producer runs the zero-dependency fresh workspace preflight", () => {
  expectCode(
    replaceInJob(
      CANONICAL,
      "production-artifact",
      "node scripts/quality/check-production-artifact-workspace.mjs",
      "git status --porcelain",
    ),
    "CI_WORKFLOW_JOB_STEPS",
  );
});

test("D-067 primary and minimum Node endpoints cannot drift", () => {
  for (const jobName of PRIMARY_NODE_JOB_NAMES) {
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "          node-version-file: \".nvmrc\"",
        "          node-version: \"24\"",
      ),
      "CI_WORKFLOW_JOB_STEPS",
    );
  }
  expectCode(
    replaceInJob(
      CANONICAL,
      "node-minimum",
      "          node-version: \"24.16.0\"",
      "          node-version: \"24.17.0\"",
    ),
    "CI_WORKFLOW_JOB_STEPS",
  );
  expectCode(
    replaceInJob(
      CANONICAL,
      "website-quality",
      "process.versions.node + \"\\n\"",
      "process.versions.node",
    ),
    "CI_WORKFLOW_JOB_STEPS",
  );
});

test("E-010 setup-node cache and shared cache Actions are rejected", () => {
  for (const jobName of JOB_NAMES) {
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "          package-manager-cache: false",
        "          package-manager-cache: false\n          cache: npm",
      ),
      "CI_WORKFLOW_CACHE",
    );
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        JOB_ANCHORS[jobName],
        `      - name: Restore cache\n        uses: actions/cache@0000000000000000000000000000000000000000\n\n${JOB_ANCHORS[jobName]}`,
      ),
      "CI_WORKFLOW_CACHE",
    );
  }
});

test("D-102 isolated install, zero-dependency quality, history and shared workloads are mandatory", () => {
  for (const jobName of BUILD_JOB_NAMES) {
    for (const [command, replacement] of [
      [
        "node scripts/quality/run-isolated-npm.mjs ci",
        "npm ci",
      ],
      [
        "node scripts/quality/run-isolated-npm.mjs run-script quality",
        "node scripts/quality/run-quality.mjs",
      ],
      [
        "node scripts/quality/run-content-history.mjs",
        "node scripts/quality/check-content-history.mjs",
      ],
      [
        "node scripts/quality/run-isolated-npm.mjs run-script typecheck",
        "node --version",
      ],
      [
        "node scripts/quality/run-isolated-npm.mjs run-script test",
        "node --test",
      ],
      [
        "node scripts/quality/run-isolated-npm.mjs run-script build",
        "node --version",
      ],
    ]) {
      expectCode(
        replaceInJob(CANONICAL, jobName, command, replacement),
        "CI_WORKFLOW_JOB_STEPS",
      );
    }
  }
});

test("E-015 producer reruns the full primary workload before adjacent release commands", () => {
  for (const [command, replacement] of [
    [
      "node scripts/quality/run-isolated-npm.mjs ci",
      "npm ci",
    ],
    [
      "node scripts/quality/run-isolated-npm.mjs run-script quality",
      "node scripts/quality/run-quality.mjs",
    ],
    [
      "node scripts/quality/run-content-history.mjs",
      "node scripts/quality/check-content-history.mjs",
    ],
    [
      "node scripts/quality/run-isolated-npm.mjs run-script typecheck",
      "node --version",
    ],
    [
      "node scripts/quality/run-isolated-npm.mjs run-script test",
      "node --test",
    ],
    [
      "node scripts/quality/run-isolated-npm.mjs run-script build",
      "node --version",
    ],
    [
      "node scripts/quality/run-isolated-npm.mjs run-script package:artifact",
      "node scripts/release/package-site.mjs",
    ],
    [
      "node scripts/quality/run-isolated-npm.mjs run-script check:artifact",
      "node scripts/quality/check-release-package.mjs",
    ],
    [
      "node scripts/quality/prepare-production-artifact-upload.mjs",
      "echo upload-seal",
    ],
  ]) {
    expectCode(
      replaceInJob(
        CANONICAL,
        "production-artifact",
        command,
        replacement,
      ),
      "CI_WORKFLOW_JOB_STEPS",
    );
  }
});

test("CODE-020 upload immediately follows the single release digest check", () => {
  expectCode(
    replaceInJob(
      CANONICAL,
      "production-artifact",
      "\n\n      - name: Upload production artifact",
      `\n\n      - name: Replace checked release
        run: cp -R other-release dist/release

      - name: Upload production artifact`,
    ),
    "CI_WORKFLOW_JOB_STEPS",
  );
  expectCode(
    replaceInJob(
      CANONICAL,
      "production-artifact",
      "      - name: Package production artifact",
      `      - name: Second production build
        run: node scripts/quality/run-isolated-npm.mjs run-script build

      - name: Package production artifact`,
    ),
    "CI_WORKFLOW_JOB_STEPS",
  );
});

test("CODE-020 upload is single, exact, immutable and ZIP-shaped", () => {
  for (const [search, replacement] of [
    [
      "          name: axial-muse-site-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}",
      "          name: axial-muse-site-latest",
    ],
    ["          path: dist/release/", "          path: dist/**"],
    ["          if-no-files-found: error", "          if-no-files-found: warn"],
    ["          retention-days: 30", "          retention-days: 90"],
    ["          compression-level: 6", "          compression-level: 0"],
    ["          overwrite: false", "          overwrite: true"],
    [
      "          include-hidden-files: false",
      "          include-hidden-files: true",
    ],
    ["          archive: true", "          archive: false"],
  ]) {
    expectCode(
      replaceInJob(
        CANONICAL,
        "production-artifact",
        search,
        replacement,
      ),
      "CI_WORKFLOW_JOB_STEPS",
    );
  }
  expectCode(
    replaceInJob(
      CANONICAL,
      "production-artifact",
      "      - name: Validate production artifact outputs",
      `      - name: Upload production artifact again
        uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1
        with:
          name: duplicate
          path: dist/release/

      - name: Validate production artifact outputs`,
    ),
    "CI_WORKFLOW_ACTION_SET",
  );
});

test("CODE-020 job outputs come only from the validated identity step", () => {
  for (const [search, replacement] of [
    [
      "      artifact-id: ${{ steps.identity.outputs.artifact-id }}",
      "      artifact-id: ${{ steps.upload.outputs.artifact-id }}",
    ],
    [
      "      artifact-digest: ${{ steps.identity.outputs.artifact-digest }}",
      "      artifact-digest: ${{ steps.upload.outputs.artifact-digest }}",
    ],
    [
      "      release-content-sha256: ${{ steps.identity.outputs.release-content-sha256 }}",
      "      release-content-sha256: ${{ steps.release.outputs.release-content-sha256 }}",
    ],
    [
      "          AXIAL_ARTIFACT_ID: ${{ steps.upload.outputs.artifact-id }}",
      "          AXIAL_ARTIFACT_ID: ${{ steps.upload.outputs.artifact-url }}",
    ],
    [
      "          AXIAL_ARTIFACT_DIGEST: ${{ steps.upload.outputs.artifact-digest }}",
      "          AXIAL_ARTIFACT_DIGEST: ${{ steps.release.outputs.release-content-sha256 }}",
    ],
    [
      "          AXIAL_BUILD_OPERATIONAL_SHA256: ${{ steps.release.outputs.build-operational-sha256 }}",
      "          AXIAL_BUILD_OPERATIONAL_SHA256: ${{ steps.upload.outputs.artifact-digest }}",
    ],
    [
      "          AXIAL_RELEASE_CONTENT_SHA256: ${{ steps.release.outputs.release-content-sha256 }}",
      "          AXIAL_RELEASE_CONTENT_SHA256: ${{ steps.upload.outputs.artifact-digest }}",
    ],
    [
      "          AXIAL_RELEASE_OPERATIONAL_SHA256: ${{ steps.release.outputs.release-operational-sha256 }}",
      "          AXIAL_RELEASE_OPERATIONAL_SHA256: ${{ steps.release.outputs.release-content-sha256 }}",
    ],
    [
      "          AXIAL_REPOSITORY: ${{ github.repository }}",
      "          AXIAL_REPOSITORY: fork/AxialMuseWebsite",
    ],
    [
      "          AXIAL_RUN_ID: ${{ github.run_id }}",
      "          AXIAL_RUN_ID: ${{ github.run_number }}",
    ],
    [
      "          AXIAL_RUN_ATTEMPT: ${{ github.run_attempt }}\n          AXIAL_COMMIT_SHA: ${{ github.sha }}",
      "          AXIAL_RUN_ATTEMPT: ${{ github.run_attempt }}\n          AXIAL_COMMIT_SHA: ${{ github.event.after }}",
    ],
    [
      "      repository: ${{ steps.identity.outputs.repository }}",
      "      repository: ${{ github.repository }}",
    ],
    [
      "      run-id: ${{ steps.identity.outputs.run-id }}",
      "      run-id: ${{ github.run_id }}",
    ],
    [
      "      run-attempt: ${{ steps.identity.outputs.run-attempt }}",
      "      run-attempt: ${{ github.run_attempt }}",
    ],
    [
      "      commit-sha: ${{ steps.identity.outputs.commit-sha }}",
      "      commit-sha: ${{ github.sha }}",
    ],
    [
      "        run: node scripts/quality/check-production-artifact-outputs.mjs",
      "        run: echo accepted",
    ],
  ]) {
    expectCode(
      replaceInJob(
        CANONICAL,
        "production-artifact",
        search,
        replacement,
      ),
      search.startsWith("      artifact-")
        || search.startsWith("      release-content")
        || search.startsWith("      repository")
        || search.startsWith("      run-")
        || search.startsWith("      commit-")
        ? "CI_WORKFLOW_JOB_SHAPE"
        : "CI_WORKFLOW_JOB_STEPS",
    );
  }
});

test("D-099 static supply-chain evidence stays in quality without duplicate or live job", () => {
  const quality = readFileSync(resolve(ROOT, "scripts/quality/run-quality.mjs"), "utf8");
  assert.equal(quality.split('["scripts/quality/check-supply-chain.mjs"]').length - 1, 1);
  assert.equal(CANONICAL.includes("node scripts/quality/check-supply-chain.mjs"), false);
  assert.equal(CANONICAL.includes("node scripts/quality/run-supply-chain-audit.mjs"), false);
  expectCode(
    replaceInJob(
      CANONICAL,
      "website-quality",
      "      - name: Type check",
      `      - name: Live dependency audit
        run: node scripts/quality/run-supply-chain-audit.mjs

      - name: Type check`,
    ),
    "CI_WORKFLOW_JOB_STEPS",
  );
});

test("D-097 failure bypass, matrix and unapproved conditions are rejected", () => {
  for (const jobName of JOB_NAMES) {
    const timeout = `    timeout-minutes: ${JOB_TIMEOUTS[jobName]}`;
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        timeout,
        `${timeout}\n    continue-on-error: true`,
      ),
      "CI_WORKFLOW_FAILURE_BYPASS",
    );
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        timeout,
        `${timeout}\n    if: \${{ always() }}`,
      ),
      "CI_WORKFLOW_FAILURE_BYPASS",
    );
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        timeout,
        `${timeout}\n    if: github.ref == 'refs/heads/dev'`,
      ),
      "CI_WORKFLOW_FAILURE_BYPASS",
    );
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        timeout,
        `${timeout}\n    strategy:\n      matrix:\n        node: [24]`,
      ),
      "CI_WORKFLOW_MATRIX",
    );
  }
});

// 独立读取实际 YAML 的受控子集，验证调度语义，不复用检查器的条件常量或 JOBS。
function planWorkflow(source, event, outcomes = {}) {
  const header = source.slice(0, source.indexOf("jobs:\n"));
  const branches = [...header.matchAll(/^      - (.+)$/gmu)].map((match) => match[1]);
  if (
    !(event.event_name === "pull_request" && header.includes("  pull_request:\n"))
    && !(event.event_name === "push" && branches.includes(event.ref.replace("refs/heads/", "")))
  ) return new Map();
  const jobSource = source.slice(source.indexOf("jobs:\n") + "jobs:\n".length);
  const matches = [...jobSource.matchAll(/^  ([a-z][a-z0-9-]*):$/gmu)];
  const conditionMatches = (condition) => condition === undefined || condition.split(" || ").some((group) => (
    group.split(" && ").every((term) => {
      const match = /^github\.(event_name|ref|repository) == '([^']+)'$/u.exec(term);
      assert.ok(match, `调度 fixture 不支持该条件：${term}`);
      return event[match[1]] === match[2];
    })
  ));
  const plan = new Map();
  for (const [index, match] of matches.entries()) {
    const block = jobSource.slice(match.index, matches[index + 1]?.index ?? jobSource.length);
    const prefix = block.slice(0, block.indexOf("    steps:\n"));
    const condition = /^    if: (.+)$/mu.exec(prefix)?.[1];
    const needs = /^    needs: (.+)$/mu.exec(prefix)?.[1];
    const prerequisites = needs === undefined
      ? [...prefix.matchAll(/^      - (.+)$/gmu)].map((item) => item[1])
      : [needs];
    const active = conditionMatches(condition)
      && prerequisites.every((name) => plan.get(name)?.status === "success");
    const steps = [...block.matchAll(/^      - name: (.+)$/gmu)];
    plan.set(match[1], {
      status: active ? (outcomes[match[1]] ?? "success") : "skipped",
      steps: active ? steps.flatMap((step, stepIndex) => {
        const body = block.slice(step.index, steps[stepIndex + 1]?.index ?? block.length);
        return conditionMatches(/^        if: (.+)$/mu.exec(body)?.[1]) ? [step[1]] : [];
      }) : [],
    });
  }
  return plan;
}

const COMMON_WORKLOAD = Object.freeze([
  "Materialize private Node runtime",
  "Frozen dependency install",
  "Quality gates",
  "Content history",
  "Type check",
  "Tests",
  "Production build",
]);
const PRIMARY_PREFIX = Object.freeze([
  "Checkout full history", "Set up primary Node", "Assert primary Node runtime",
]);
const DIAGRAM_WORKLOAD = Object.freeze([
  "Set up Java", "Download pinned plantuml.jar", "Check diagrams compile",
]);
const MAIN_EVENT = Object.freeze({
  event_name: "push", ref: "refs/heads/main", repository: "lyty1997/AxialMuseWebsite",
});

test("#61 event golden: dev has one complete primary integration and no diagrams/artifact", () => {
  const plan = planWorkflow(CANONICAL, {...MAIN_EVENT, ref: "refs/heads/dev"});
  assert.deepEqual([...plan].filter(([, job]) => job.status === "success").map(([name]) => name), ["website-quality"]);
  assert.deepEqual(plan.get("website-quality").steps, [...PRIMARY_PREFIX, ...COMMON_WORKLOAD]);
});

test("#61 event golden: every PR uses both complete Node endpoints and compiles diagrams", () => {
  for (const repository of [MAIN_EVENT.repository, "fork/AxialMuseWebsite"]) {
    const plan = planWorkflow(CANONICAL, {
      event_name: "pull_request", ref: "refs/pull/99/merge", repository,
    });
    assert.deepEqual([...plan].filter(([, job]) => job.status === "success").map(([name]) => name), ["website-quality", "node-minimum"]);
    assert.deepEqual(plan.get("website-quality").steps, [...PRIMARY_PREFIX, ...COMMON_WORKLOAD, ...DIAGRAM_WORKLOAD]);
    assert.deepEqual(plan.get("node-minimum").steps, ["Checkout full history", "Set up minimum Node", ...COMMON_WORKLOAD]);
  }
});

test("#61 event golden: main keeps diagrams, full minimum and exact producer without duplicate primary build", () => {
  const plan = planWorkflow(CANONICAL, MAIN_EVENT);
  assert.deepEqual([...plan.values()].map((job) => job.status), ["success", "success", "success", "success"]);
  assert.deepEqual(plan.get("website-quality").steps, [...PRIMARY_PREFIX, ...DIAGRAM_WORKLOAD]);
  assert.deepEqual(plan.get("node-minimum").steps, ["Checkout full history", "Set up minimum Node", ...COMMON_WORKLOAD]);
  assert.deepEqual(plan.get("production-artifact").steps, [
    "Checkout exact production commit", "Set up primary Node", "Assert fresh production checkout",
    ...COMMON_WORKLOAD, "Package production artifact", "Check release package",
    "Upload production artifact", "Validate production artifact outputs",
  ]);
  assert.deepEqual(plan.get("deploy-production").steps, [
    "Checkout exact production commit", "Set up primary Node",
    "Verify production deploy identity before CAM Secret access",
    "Reverify identity and invoke fixed TAT command",
  ]);
});

test("#61 foreign main cannot publish; topic push and manual events have no workflow", () => {
  const fork = planWorkflow(CANONICAL, {...MAIN_EVENT, repository: "fork/AxialMuseWebsite"});
  assert.equal(fork.get("production-artifact").status, "skipped");
  assert.equal(fork.get("deploy-production").status, "skipped");
  assert.equal(planWorkflow(CANONICAL, {...MAIN_EVENT, ref: "refs/heads/topic"}).size, 0);
  assert.equal(planWorkflow(CANONICAL, {...MAIN_EVENT, event_name: "workflow_dispatch"}).size, 0);
});

test("#61 main failure, cancel or skip blocks producer/upload and deployment", () => {
  for (const job of ["website-quality", "node-minimum"]) {
    for (const status of ["failure", "cancelled", "skipped"]) {
      const plan = planWorkflow(CANONICAL, MAIN_EVENT, {[job]: status});
      assert.deepEqual(plan.get("production-artifact"), {status: "skipped", steps: []});
      assert.deepEqual(plan.get("deploy-production"), {status: "skipped", steps: []});
    }
  }
  assert.equal(planWorkflow(CANONICAL, MAIN_EVENT, {"production-artifact": "failure"}).get("deploy-production").status, "skipped");
});

test("#61 each approved condition rejects removal, widening and event drift", () => {
  const conditions = [...CANONICAL.matchAll(/^\s+if: .+$/gmu)];
  for (const match of conditions) {
    const condition = match[0];
    for (const replacement of ["", condition.replace(/if: .+$/u, "if: true"), condition.replace("pull_request", "workflow_dispatch").replace("refs/heads/main", "refs/heads/topic").replace("refs/heads/dev", "refs/heads/topic")]) {
      if (replacement === condition) continue;
      const mutated = CANONICAL.slice(0, match.index) + replacement + CANONICAL.slice(match.index + condition.length);
      assert.throws(() => checkCiWorkflowSource(mutated), CiWorkflowError);
    }
  }
  for (const job of ["diagrams", "supply-chain"]) {
    expectCode(`${CANONICAL}\n  ${job}:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Duplicate\n        run: true\n`, "CI_WORKFLOW_JOBS");
  }
  expectCode(replaceOnce(CANONICAL, "  pull_request:\n", "  pull_request:\n    paths: ['src/**']\n"), "CI_WORKFLOW_HEADER");
});

test("E-015 producer directly needs every prerequisite exactly once", () => {
  for (const [search, replacement] of [
    ["      - website-quality\n", ""],
    ["      - node-minimum\n", "      - website-quality\n"],
    ["      - node-minimum\n", "      - diagrams\n"],
    ["      - node-minimum\n", "      - deploy-production\n"],
  ]) {
    expectCode(
      replaceInJob(
        CANONICAL,
        "production-artifact",
        search,
        replacement,
      ),
      "CI_WORKFLOW_JOB_SHAPE",
    );
  }
  expectCode(
    replaceInJob(
      CANONICAL,
      "production-artifact",
      "    needs:",
      "    dependencies:",
    ),
    "CI_WORKFLOW_NEEDS",
  );
});

test("E-015 producer predicate allows only canonical main push", () => {
  const predicate = "    if: github.repository == 'lyty1997/AxialMuseWebsite' && github.event_name == 'push' && github.ref == 'refs/heads/main'";
  for (const replacement of [
    "    if: github.repository == 'fork/AxialMuseWebsite' && github.event_name == 'push' && github.ref == 'refs/heads/main'",
    "    if: github.repository == 'lyty1997/AxialMuseWebsite' && github.event_name == 'pull_request' && github.ref == 'refs/heads/main'",
    "    if: github.repository == 'lyty1997/AxialMuseWebsite' && github.event_name == 'push' && github.ref == 'refs/heads/dev'",
    "    if: github.repository == 'lyty1997/AxialMuseWebsite' && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'",
    "    if: always()",
  ]) {
    expectCode(
      replaceInJob(
        CANONICAL,
        "production-artifact",
        predicate,
        replacement,
      ),
      "CI_WORKFLOW_FAILURE_BYPASS",
    );
  }
  expectCode(
    replaceOnce(
      CANONICAL,
      "on:\n  pull_request:",
      "on:\n  workflow_dispatch:\n  pull_request:",
    ),
    "CI_WORKFLOW_HEADER",
  );
});

test("D-097 producer jobs cannot receive environments, Secrets or write scopes", () => {
  for (const jobName of JOB_NAMES) {
    const timeout = `    timeout-minutes: ${JOB_TIMEOUTS[jobName]}`;
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        timeout,
        `${timeout}\n    environment: production`,
      ),
      "CI_WORKFLOW_EXTERNAL_STATE",
    );
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        `        run: ${JOB_RUN_COMMANDS[jobName]}`,
        "        run: echo ${{ secrets.CAM_SECRET }}",
      ),
      "CI_WORKFLOW_EXTERNAL_STATE",
    );
  }
  expectCode(
    replaceOnce(CANONICAL, "  contents: read", "  contents: write"),
    "CI_WORKFLOW_HEADER",
  );
});

test("CODE-020 prerequisite jobs cannot upload and no job can download", () => {
  for (const jobName of PREREQUISITE_JOB_NAMES) {
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        JOB_ANCHORS[jobName],
        `      - name: Upload\n        uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1\n\n${JOB_ANCHORS[jobName]}`,
      ),
      "CI_WORKFLOW_ACTION_SET",
    );
  }
  for (const jobName of JOB_NAMES) {
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        JOB_ANCHORS[jobName],
        `      - name: Download\n        uses: actions/download-artifact@0000000000000000000000000000000000000000\n\n${JOB_ANCHORS[jobName]}`,
      ),
      "CI_WORKFLOW_ARTIFACT",
    );
  }
});

test("D-097 timeout and private runtime materialization are mandatory", () => {
  for (const jobName of JOB_NAMES) {
    const replacement = JOB_TIMEOUTS[jobName] === 60 ? 61 : 60;
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        `    timeout-minutes: ${JOB_TIMEOUTS[jobName]}`,
        `    timeout-minutes: ${replacement}`,
      ),
      "CI_WORKFLOW_JOB_SHAPE",
    );
  }
  for (const jobName of PRIVATE_RUNTIME_JOB_NAMES) {
    expectCode(
      replaceInJob(
        CANONICAL,
        jobName,
        "          umask 077",
        "          umask 022",
      ),
      "CI_WORKFLOW_JOB_STEPS",
    );
  }
});
