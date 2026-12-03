import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkSupplyChain,
  validateSupplyChainClosure,
} from "../../scripts/quality/lib/supply-chain/check.mjs";
import {
  NPM_VERSIONS_BY_ROLE,
  PROJECT_NPM_CONFIG,
} from "../../scripts/quality/lib/supply-chain/contracts.mjs";
import {
  DUAL_ENDPOINT_CI_RUNTIME,
} from "../../scripts/quality/lib/supply-chain/dual-endpoint-ci.mjs";
import { deriveNpmCli } from "../../scripts/quality/lib/supply-chain/environment.mjs";
import { NpmIsolationError } from "../../scripts/quality/lib/supply-chain/errors.mjs";
import { generateReviewedSupplyChainArtifacts } from "../../scripts/quality/lib/supply-chain/formal-generation.mjs";
import { collectLockedPackages } from "../../scripts/quality/lib/supply-chain/lockfile.mjs";
import {
  packageEvidenceSha256FromTarballInspection,
  parseThirdPartyNotices,
  renderThirdPartyNotices,
} from "../../scripts/quality/lib/supply-chain/notices.mjs";
import { EXPECTED_DEPENDENCY_POLICY } from "../../scripts/quality/lib/supply-chain/policy.mjs";
import { generateSupplyChainArtifacts } from "../../scripts/quality/lib/supply-chain/sbom-artifacts.mjs";
import { canonicalJsonBytes } from "../../scripts/quality/lib/supply-chain/spdx.mjs";
import { historicalDependencyLicenseEvidence } from "./supply-chain-license-evidence-fixture.mjs";

const TEST_DIRECTORY = resolve(fileURLToPath(new URL(".", import.meta.url)));
const SPDX_FIXTURES = resolve(TEST_DIRECTORY, "../fixtures/supply-chain/spdx");
const CREATED_AT = "2026-07-20T10:11:12Z";
const CURRENT_RUNTIME = Object.freeze({
  nodeVersion: process.versions.node,
  npmVersion: deriveNpmCli(process.execPath).npmVersion,
});
const MIGRATION_CI_RUNTIMES = Object.freeze([
  Object.freeze({ nodeVersion: "22.22.0", npmVersion: "10.9.4" }),
  Object.freeze({ nodeVersion: "22.23.1", npmVersion: "10.9.8" }),
]);

function currentRuntimeKind() {
  for (const role of ["primary", "minimum"]) {
    const runtime = DUAL_ENDPOINT_CI_RUNTIME[role];
    if (
      runtime.nodeVersion === CURRENT_RUNTIME.nodeVersion
      && runtime.npmVersion === CURRENT_RUNTIME.npmVersion
    ) {
      return role;
    }
  }
  if (MIGRATION_CI_RUNTIMES.some((runtime) => (
    runtime.nodeVersion === CURRENT_RUNTIME.nodeVersion
    && runtime.npmVersion === CURRENT_RUNTIME.npmVersion
  ))) {
    return "migration";
  }
  assert.fail(
    `未审查供应链生成测试运行时 ${CURRENT_RUNTIME.nodeVersion}/npm${CURRENT_RUNTIME.npmVersion}。`,
  );
}

const CURRENT_RUNTIME_KIND = currentRuntimeKind();

function clone(value) {
  return structuredClone(value);
}

async function expectCode(action, code) {
  await assert.rejects(
    action,
    (error) => error instanceof NpmIsolationError && error.code === code,
  );
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function expectedNpmrc() {
  return `${Object.entries(PROJECT_NPM_CONFIG)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n")}\n`;
}

function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}

function writeCanonicalJson(path, value) {
  writeText(path, canonicalJsonBytes(value));
}

function writeJson(path, value) {
  writeText(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function withWorkingDirectory(path, action) {
  const previous = process.cwd();
  process.chdir(path);
  try {
    return await action();
  } finally {
    process.chdir(previous);
  }
}

function manifestFixture({ targetRuntime = false } = {}) {
  const minimumNodeVersion = DUAL_ENDPOINT_CI_RUNTIME.minimum.nodeVersion;
  const primaryNodeVersion = DUAL_ENDPOINT_CI_RUNTIME.primary.nodeVersion;
  const currentMajor = Number(process.versions.node.split(".")[0]);
  const targetUpperMajor = Number(primaryNodeVersion.split(".")[0]) + 1;
  return {
    dependencies: { alpha: "1.2.3" },
    devDependencies: { "@scope/beta": "2.0.0" },
    engines: {
      node: targetRuntime
        ? `>=${minimumNodeVersion} <${targetUpperMajor}`
        : `>=${process.versions.node} <${currentMajor + 1}`,
    },
    name: "e011-fixture",
    private: true,
    type: "module",
    version: "1.0.0",
  };
}

function lockfileFixture(manifest) {
  return {
    lockfileVersion: 3,
    name: manifest.name,
    packages: {
      "": {
        dependencies: clone(manifest.dependencies),
        devDependencies: clone(manifest.devDependencies),
        name: manifest.name,
        version: manifest.version,
      },
      "node_modules/@scope/beta": {
        integrity: `sha512-${Buffer.alloc(64, 0xbb).toString("base64")}`,
        license: "Apache-2.0",
        resolved: "https://registry.npmjs.org/@scope/beta/-/beta-2.0.0.tgz",
        version: "2.0.0",
      },
      "node_modules/alpha": {
        integrity: `sha512-${Buffer.alloc(64, 0xaa).toString("base64")}`,
        license: "MIT",
        resolved: "https://registry.npmjs.org/alpha/-/alpha-1.2.3.tgz",
        version: "1.2.3",
      },
    },
    version: manifest.version,
  };
}

function legalFile(path, text) {
  const bytes = Buffer.from(text, "utf8");
  return {
    path,
    rawSha256: sha256(bytes),
    size: bytes.length,
    text,
  };
}

function inspectionFor(lockedPackage, overrides = {}) {
  const isAlpha = lockedPackage.identity === "alpha@1.2.3";
  const scripts = {};
  return {
    actualHasInstallScript: false,
    bindingGyp: false,
    description: isAlpha ? "Synthetic alpha package" : null,
    effectiveInstallScripts: {},
    entryCount: 3,
    gypfile: null,
    homepage: isAlpha ? "https://example.test/alpha" : "NOASSERTION",
    identity: lockedPackage.identity,
    implicitNodeGyp: false,
    integrity: lockedPackage.integrity,
    integritySha512: Buffer.from(
      lockedPackage.integrity.slice("sha512-".length),
      "base64",
    ).toString("hex"),
    licenseDeclared: isAlpha ? "MIT" : "Apache-2.0",
    licenseFiles: [legalFile(
      "package/LICENSE",
      isAlpha ? "Synthetic MIT license text.\n" : "Synthetic Apache-2.0 license text.\n",
    )],
    noticeFiles: isAlpha
      ? []
      : [legalFile("package/NOTICE", "Synthetic NOTICE text.\n")],
    packageJsonSha256: sha256(`package.json:${lockedPackage.identity}`),
    scripts,
    scriptsSha256: sha256(`${JSON.stringify(scripts, null, 2)}\n`),
    ...overrides,
  };
}

function admissionsFixture(lockedPackages, inspections) {
  const inspectionByIdentity = new Map(inspections.map((inspection) => [
    inspection.identity,
    inspection,
  ]));
  const packages = {};
  for (const lockedPackage of lockedPackages) {
    const inspection = inspectionByIdentity.get(lockedPackage.identity);
    packages[lockedPackage.identity] = {
      decisionId: "D-077",
      evidenceSha256: packageEvidenceSha256FromTarballInspection({
        inspection,
        lockedPackage,
      }),
      licenseClarification: "Synthetic package metadata and legal files agree.",
      obligations: ["Retain copyright and license text."],
      purpose: "Synthetic formal generation fixture.",
      scriptDisposition: "absent",
    };
  }
  return {
    kind: "axial_muse_dependency_admissions",
    owner: "AxialMuseWebsite",
    packages,
    status: "active",
    version: "0.1.0",
  };
}

function nativeDocuments(npmVersion) {
  return ["native-a.json", "native-b.json"].map((name) => {
    const document = JSON.parse(readFileSync(join(SPDX_FIXTURES, name), "utf8"));
    document.creationInfo.creators = [`Tool: npm/cli-${npmVersion}`];
    for (const package_ of document.packages) {
      if (package_.packageFileName === "") continue;
      delete package_.description;
      package_.homepage = "NOASSERTION";
    }
    return document;
  });
}

function createFixture({ licenseByIdentity = {}, targetRuntime = false } = {}) {
  const outer = mkdtempSync("/tmp/axial-muse-d077-generation-");
  const root = join(outer, "project");
  mkdirSync(root);
  const manifest = manifestFixture({ targetRuntime });
  const lockfile = lockfileFixture(manifest);
  const lockedPackages = collectLockedPackages(lockfile, manifest);
  const inspections = lockedPackages.map((lockedPackage) => inspectionFor(
    lockedPackage,
    Object.hasOwn(licenseByIdentity, lockedPackage.identity)
      ? { licenseDeclared: licenseByIdentity[lockedPackage.identity] }
      : {},
  ));
  const admissions = admissionsFixture(lockedPackages, inspections);
  writeJson(join(root, "package.json"), manifest);
  writeJson(join(root, "package-lock.json"), lockfile);
  writeText(join(root, ".npmrc"), expectedNpmrc());
  writeText(
    join(root, ".nvmrc"),
    `${targetRuntime ? DUAL_ENDPOINT_CI_RUNTIME.primary.nodeVersion : process.versions.node}\n`,
  );
  writeCanonicalJson(
    join(root, "docs/contracts/dependency-policy.json"),
    EXPECTED_DEPENDENCY_POLICY,
  );
  const licenseEvidence = historicalDependencyLicenseEvidence();
  writeCanonicalJson(
    join(root, "docs/contracts/dependency-license-evidence.json"),
    licenseEvidence,
  );
  writeCanonicalJson(
    join(root, "docs/contracts/dependency-admissions.json"),
    admissions,
  );
  const npmVersion = CURRENT_RUNTIME.npmVersion;
  return {
    admissions,
    inspections,
    licenseEvidence,
    lockfile,
    lockedPackages,
    manifest,
    npmVersion,
    npmVersionsByRole: targetRuntime
      ? NPM_VERSIONS_BY_ROLE
      : { minimum: npmVersion, primary: npmVersion },
    outer,
    root,
  };
}

function validateGeneratedFixtureClosure(fixture, result) {
  return validateSupplyChainClosure({
    admissions: fixture.admissions,
    evidenceBytes: result.evidenceBytes,
    lockfile: fixture.lockfile,
    licenseEvidence: fixture.licenseEvidence,
    manifest: fixture.manifest,
    noticeBytes: result.noticeBytes,
    npmVersion: fixture.npmVersion,
    policy: EXPECTED_DEPENDENCY_POLICY,
    sbomBytes: result.bytes,
  });
}

function assertProductionStaticBoundary(fixture) {
  if (CURRENT_RUNTIME_KIND === "primary") return checkSupplyChain({ root: fixture.root });
  assert.throws(
    () => checkSupplyChain({ root: fixture.root }),
    (error) => error instanceof NpmIsolationError && error.code === "SPDX_CREATOR_MISMATCH",
  );
  return null;
}

function createNativeStub(fixture) {
  const documents = nativeDocuments(fixture.npmVersion);
  const state = { calls: 0 };
  state.runIsolated = () => {
    const document = documents[state.calls];
    state.calls += 1;
    return {
      runtime: {
        nodeVersion: process.versions.node,
        npmVersion: fixture.npmVersion,
        role: "primary",
      },
      stdout: `${JSON.stringify(document)}\n`,
    };
  };
  return state;
}

async function runFormalGeneration(fixture, nativeState = null, reviewState = null) {
  const options = {
    createdAt: CREATED_AT,
    download: async () => {
      throw new Error("synthetic review must not download");
    },
    npmVersionsByRole: fixture.npmVersionsByRole,
    reviewTarballs: async ({ lockedPackages }) => {
      if (reviewState !== null) reviewState.calls += 1;
      assert.deepEqual(lockedPackages, fixture.lockedPackages);
      return clone(fixture.inspections).reverse();
    },
    root: fixture.root,
    temporaryParent: fixture.outer,
  };
  if (nativeState !== null) options.runIsolated = nativeState.runIsolated;
  return withWorkingDirectory(
    fixture.root,
    () => generateReviewedSupplyChainArtifacts(options),
  );
}

test("D-077 formal supply-chain generation closure", async (suite) => {
  await suite.test("passes only active historical evidence to tarball inspection", async () => {
    const fixture = createFixture();
    const historical = historicalDependencyLicenseEvidence();
    const record = historical.legalEvidence["boolbase@1.0.0"];
    fixture.manifest.dependencies.boolbase = "1.0.0";
    fixture.lockfile.packages[""].dependencies.boolbase = "1.0.0";
    fixture.lockfile.packages["node_modules/boolbase"] = {
      version: "1.0.0", resolved: record.resolved, integrity: record.integrity,
    };
    fixture.admissions.packages["boolbase@1.0.0"] = clone(fixture.admissions.packages["alpha@1.2.3"]);
    writeJson(join(fixture.root, "package.json"), fixture.manifest);
    writeJson(join(fixture.root, "package-lock.json"), fixture.lockfile);
    writeCanonicalJson(join(fixture.root, "docs/contracts/dependency-admissions.json"), fixture.admissions);
    let reviews = 0;
    let generates = 0;
    const run = () => withWorkingDirectory(fixture.root, () => generateReviewedSupplyChainArtifacts({
      root: fixture.root,
      npmVersionsByRole: fixture.npmVersionsByRole,
      reviewTarballs: async ({ licenseEvidence }) => {
        reviews += 1;
        assert.deepEqual(Object.keys(licenseEvidence.legalEvidence), ["boolbase@1.0.0"]);
        assert.deepEqual(Object.keys(licenseEvidence.licenseDecisions), []);
        return [];
      },
      generate: async ({ licenseEvidence }) => {
        generates += 1;
        assert.deepEqual(licenseEvidence, historical);
        return "checked";
      },
    }));
    try {
      assert.equal(await run(), "checked");
      fixture.lockfile.packages["node_modules/boolbase"].integrity =
        `sha512-${Buffer.alloc(64, 0x44).toString("base64")}`;
      writeJson(join(fixture.root, "package-lock.json"), fixture.lockfile);
      await expectCode(run, "SUPPLY_CHAIN_LICENSE_EVIDENCE_DRIFT");
      assert.equal(reviews, 1);
      assert.equal(generates, 1);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("recovers killed formal, native and publication locks before reading the old triplet", async () => {
    const fixture = createFixture();
    try {
      const baseline = await runFormalGeneration(fixture, createNativeStub(fixture));
      const module = new URL("../../scripts/quality/lib/supply-chain/formal-generation.mjs", import.meta.url).href;
      const options = {root: fixture.root, createdAt: null, npmVersionsByRole: fixture.npmVersionsByRole};
      const documents = nativeDocuments(fixture.npmVersion);
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import {generateReviewedSupplyChainArtifacts} from ${JSON.stringify(module)};
        process.chdir(${JSON.stringify(fixture.root)});
        const docs = ${JSON.stringify(documents)};
        let calls = 0;
        await generateReviewedSupplyChainArtifacts({...${JSON.stringify(options)},
          reviewTarballs: async () => ${JSON.stringify(fixture.inspections)},
          runIsolated: () => ({runtime: {nodeVersion: process.versions.node,
            npmVersion: ${JSON.stringify(fixture.npmVersion)}, role: 'primary'}, stdout: JSON.stringify(docs[calls++]) + '\\n'}),
          afterActivate() {process.kill(process.pid, 'SIGKILL');}
        });`], {encoding: "utf8", timeout: 10000});
      assert.equal(child.signal, "SIGKILL", child.stderr);
      const parent = join(fixture.root, "docs/generated");
      for (const name of [".supply-chain.formal.lock", ".supply-chain.generation.lock",
        ".supply-chain.publication.generation.lock", ".supply-chain.transaction.json"]) {
        assert.equal(existsSync(join(parent, name)), true, name);
      }
      const native = createNativeStub(fixture);
      await withWorkingDirectory(fixture.root, () => generateReviewedSupplyChainArtifacts({...options,
        reviewTarballs: async () => {
          assert.equal(existsSync(join(parent, ".supply-chain.transaction.json")), false);
          assert.equal(readFileSync(join(parent, "supply-chain/sbom.spdx.json"), "utf8"), baseline.bytes);
          assert.equal(readFileSync(join(fixture.root, "THIRD_PARTY_NOTICES"), "utf8"), baseline.noticeBytes);
          return clone(fixture.inspections);
        }, runIsolated: native.runIsolated}));
      assert.equal(native.calls, 2);
      assert.equal(existsSync(join(parent, ".supply-chain.formal.lock")), false);
    } finally { rmSync(fixture.outer, {recursive: true, force: true}); }
  });

  await suite.test("publishes SPDX JSON, evidence and NOTICE from one reviewed tarball set", async () => {
    const fixture = createFixture();
    const nativeState = createNativeStub(fixture);
    try {
      const result = await runFormalGeneration(fixture, nativeState);
      const artifactDirectory = join(fixture.root, "docs/generated/supply-chain");
      assert.equal(nativeState.calls, 2);
      assert.equal(
        readFileSync(join(artifactDirectory, "sbom.spdx.json"), "utf8"),
        result.bytes,
      );
      assert.equal(
        readFileSync(join(artifactDirectory, "dependency-evidence.json"), "utf8"),
        result.evidenceBytes,
      );
      assert.equal(readFileSync(join(fixture.root, "THIRD_PARTY_NOTICES"), "utf8"), result.noticeBytes);
      const sbom = JSON.parse(result.bytes);
      const alpha = sbom.packages.find((package_) => package_.name === "alpha");
      assert.equal(alpha.homepage, "NOASSERTION");
      assert.equal(Object.hasOwn(alpha, "description"), false);
      assert.match(result.noticeBytes, /Homepage: https:\/\/example\.test\/alpha/u);
      assert.match(result.noticeBytes, /Description-Bytes: 23\nSynthetic alpha package/u);

      const closure = validateGeneratedFixtureClosure(fixture, result);
      const productionClosure = assertProductionStaticBoundary(fixture);
      if (productionClosure !== null) {
        assert.equal(productionClosure.notices.length, closure.notices.length);
      }
      assert.deepEqual(
        closure.lockedPackages.map(({ identity }) => identity),
        ["@scope/beta@2.0.0", "alpha@1.2.3"],
      );
      assert.deepEqual(Object.keys(closure.licenses).sort(), [
        "@scope/beta@2.0.0",
        "alpha@1.2.3",
      ]);
      assert.equal(closure.notices.length, 2);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("static closure binds active evidence and ignores only historical identities", async () => {
    const fixture = createFixture();
    try {
      const result = await runFormalGeneration(fixture, createNativeStub(fixture));
      const alpha = fixture.lockedPackages.find(({ identity }) => identity === "alpha@1.2.3");
      fixture.licenseEvidence.licenseDecisions[alpha.identity] = {
        decisionId: "D-082",
        integrity: alpha.integrity,
        licenseConcluded: "MIT",
        licenseDeclared: "MIT",
        resolved: alpha.resolved,
      };
      const closure = validateGeneratedFixtureClosure(fixture, result);
      assert.equal(closure.licenses[alpha.identity].classification, "review-required");
      fixture.licenseEvidence.licenseDecisions[alpha.identity].integrity =
        `sha512-${Buffer.alloc(64, 0x44).toString("base64")}`;
      assert.throws(
        () => validateGeneratedFixtureClosure(fixture, result),
        (error) => error instanceof NpmIsolationError
          && error.code === "SUPPLY_CHAIN_LICENSE_EVIDENCE_DRIFT",
      );
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("rejects an old canonical NOTICE/SPDX source mismatch before native work", async () => {
    const fixture = createFixture();
    try {
      await runFormalGeneration(fixture, createNativeStub(fixture));
      const noticePath = join(fixture.root, "THIRD_PARTY_NOTICES");
      const artifactDirectory = join(fixture.root, "docs/generated/supply-chain");
      const oldSbom = readFileSync(join(artifactDirectory, "sbom.spdx.json"), "utf8");
      const records = parseThirdPartyNotices(readFileSync(noticePath));
      records.find(({ identity }) => identity === "alpha@1.2.3").resolved =
        "https://registry.npmjs.org/alpha/-/alpha-1.2.3-repacked.tgz";
      const driftedNotice = renderThirdPartyNotices(records);
      writeFileSync(noticePath, driftedNotice, "utf8");
      const nativeState = createNativeStub(fixture);
      const reviewState = { calls: 0 };
      await expectCode(
        () => runFormalGeneration(fixture, nativeState, reviewState),
        "SUPPLY_CHAIN_NOTICE_SOURCE",
      );
      assert.equal(reviewState.calls, 0);
      assert.equal(nativeState.calls, 0);
      assert.equal(readFileSync(noticePath, "utf8"), driftedNotice);
      assert.equal(
        readFileSync(join(artifactDirectory, "sbom.spdx.json"), "utf8"),
        oldSbom,
      );
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("rejects an incomplete old triplet before downloading and preserves it", async () => {
    const fixture = createFixture();
    try {
      await runFormalGeneration(fixture, createNativeStub(fixture));
      const noticePath = join(fixture.root, "THIRD_PARTY_NOTICES");
      const sbomPath = join(fixture.root, "docs/generated/supply-chain/sbom.spdx.json");
      const oldSbom = readFileSync(sbomPath, "utf8");
      unlinkSync(noticePath);
      const nativeState = createNativeStub(fixture);
      const reviewState = { calls: 0 };
      await expectCode(() => runFormalGeneration(fixture, nativeState, reviewState), "SPDX_EVIDENCE_INVALID");
      assert.equal(reviewState.calls, 0);
      assert.equal(nativeState.calls, 0);
      assert.equal(existsSync(noticePath), false);
      assert.equal(readFileSync(sbomPath, "utf8"), oldSbom);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("rechecks old triplet after preflight if it drifts during review", async () => {
    const fixture = createFixture();
    try {
      await runFormalGeneration(fixture, createNativeStub(fixture));
      const noticePath = join(fixture.root, "THIRD_PARTY_NOTICES");
      const records = parseThirdPartyNotices(readFileSync(noticePath));
      records.find(({ identity }) => identity === "alpha@1.2.3").resolved =
        "https://registry.npmjs.org/alpha/-/alpha-1.2.3-repacked.tgz";
      const driftedNotice = renderThirdPartyNotices(records);
      const nativeState = createNativeStub(fixture);
      let reviews = 0;
      await expectCode(() => withWorkingDirectory(fixture.root, () => generateReviewedSupplyChainArtifacts({
        root: fixture.root,
        createdAt: CREATED_AT,
        npmVersionsByRole: fixture.npmVersionsByRole,
        runIsolated: nativeState.runIsolated,
        temporaryParent: fixture.outer,
        reviewTarballs: async () => {
          reviews += 1;
          writeFileSync(noticePath, driftedNotice, "utf8");
          return clone(fixture.inspections).reverse();
        },
      })), "SUPPLY_CHAIN_NOTICE_SOURCE");
      assert.equal(reviews, 1);
      assert.equal(nativeState.calls, 0);
      assert.equal(readFileSync(noticePath, "utf8"), driftedNotice);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("rejects replacing a coherent old file with the same bytes during review", async () => {
    const fixture = createFixture();
    try {
      await runFormalGeneration(fixture, createNativeStub(fixture));
      const noticePath = join(fixture.root, "THIRD_PARTY_NOTICES");
      const original = readFileSync(noticePath);
      const replacement = `${noticePath}.replacement`;
      const nativeState = createNativeStub(fixture);
      let reviews = 0;
      await expectCode(() => withWorkingDirectory(fixture.root, () => generateReviewedSupplyChainArtifacts({
        root: fixture.root,
        createdAt: CREATED_AT,
        npmVersionsByRole: fixture.npmVersionsByRole,
        runIsolated: nativeState.runIsolated,
        temporaryParent: fixture.outer,
        reviewTarballs: async () => {
          reviews += 1;
          writeFileSync(replacement, original);
          renameSync(replacement, noticePath);
          return clone(fixture.inspections).reverse();
        },
      })), "SPDX_ARTIFACT_CONCURRENT_CHANGE");
      assert.equal(reviews, 1);
      assert.equal(nativeState.calls, 0);
      assert.deepEqual(readFileSync(noticePath), original);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("rejects same-inode A-B-A changes to each old triplet object during review", async () => {
    for (const relative of [
      "THIRD_PARTY_NOTICES",
      "docs/generated/supply-chain/sbom.spdx.json",
      "docs/generated/supply-chain/dependency-evidence.json",
      "docs/generated/supply-chain",
    ]) {
      const fixture = createFixture();
      try {
        await runFormalGeneration(fixture, createNativeStub(fixture));
        const path = join(fixture.root, relative);
        const before = lstatSync(path, { bigint: true });
        const original = before.isDirectory() ? null : readFileSync(path);
        const nativeState = createNativeStub(fixture);
        let reviews = 0;
        await expectCode(() => withWorkingDirectory(fixture.root, () => generateReviewedSupplyChainArtifacts({
          root: fixture.root,
          createdAt: CREATED_AT,
          npmVersionsByRole: fixture.npmVersionsByRole,
          runIsolated: nativeState.runIsolated,
          temporaryParent: fixture.outer,
          reviewTarballs: async () => {
            reviews += 1;
            if (original === null) {
              const mode = Number(before.mode & 0o777n);
              chmodSync(path, mode ^ 0o040);
              chmodSync(path, mode);
            } else {
              writeFileSync(path, "temporary mutation");
              writeFileSync(path, original);
            }
            const after = lstatSync(path, { bigint: true });
            assert.equal(after.ino, before.ino);
            assert.ok(after.ctimeNs !== before.ctimeNs || after.mtimeNs !== before.mtimeNs);
            return clone(fixture.inspections).reverse();
          },
        })), "SPDX_ARTIFACT_CONCURRENT_CHANGE");
        assert.equal(reviews, 1);
        assert.equal(nativeState.calls, 0);
        if (original !== null) assert.deepEqual(readFileSync(path), original);
      } finally {
        rmSync(fixture.outer, { recursive: true, force: true });
      }
    }
  });

  await suite.test("binds the first preflight through generator and publication lock handoffs", async () => {
    for (const stage of ["generate", "publish"]) {
      for (const mutation of ["replace", "aba"]) {
        const fixture = createFixture();
        try {
          await runFormalGeneration(fixture, createNativeStub(fixture));
          const path = join(fixture.root, "THIRD_PARTY_NOTICES");
          const original = readFileSync(path);
          const nativeState = createNativeStub(fixture);
          const mutate = () => {
            if (mutation === "replace") {
              writeFileSync(`${path}.replacement`, original);
              renameSync(`${path}.replacement`, path);
            } else {
              writeFileSync(path, "temporary mutation");
              writeFileSync(path, original);
            }
          };
          await expectCode(() => withWorkingDirectory(fixture.root, () => generateReviewedSupplyChainArtifacts({
            root: fixture.root,
            createdAt: null,
            npmVersionsByRole: fixture.npmVersionsByRole,
            temporaryParent: fixture.outer,
            reviewTarballs: async () => clone(fixture.inspections).reverse(),
            generate: (options) => {
              if (stage === "generate") mutate();
              return generateSupplyChainArtifacts({
                ...options,
                runIsolated: (...args) => {
                  const result = nativeState.runIsolated(...args);
                  if (stage === "publish" && nativeState.calls === 2) mutate();
                  return result;
                },
              });
            },
          })), "SPDX_ARTIFACT_CONCURRENT_CHANGE");
          assert.equal(nativeState.calls, stage === "generate" ? 0 : 2);
          assert.deepEqual(readFileSync(path), original);
        } finally {
          rmSync(fixture.outer, { recursive: true, force: true });
        }
      }
    }
  });

  await suite.test("preserves the first error while attempting all handle and lock cleanups", async () => {
    const fixture = createFixture();
    try {
      await runFormalGeneration(fixture, createNativeStub(fixture));
      writeFileSync(join(fixture.root, "THIRD_PARTY_NOTICES"), "invalid notice\n");
      const moduleUrl = new URL("../../scripts/quality/lib/supply-chain/sbom-artifacts.mjs", import.meta.url).href;
      const source = `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const originalClose = fs.closeSync;
        const seen = new Set();
        fs.closeSync = (fd) => {
          let path = '';
          try { path = fs.readlinkSync('/proc/self/fd/' + fd); } catch {}
          const stack = new Error().stack;
          const handle = stack.includes('releasePublishedPath') && path.startsWith(${JSON.stringify(fixture.root)});
          const lock = stack.includes('cleanupGenerationLockPath') && path.includes('.generation.lock');
          if ((handle || lock) && !seen.has(path)) {
            seen.add(path);
            originalClose(fd);
            throw new Error('synthetic private cleanup detail');
          }
          return originalClose(fd);
        };
        syncBuiltinESMExports();
        const { preflightPreviousSupplyChainArtifacts } = await import(${JSON.stringify(moduleUrl)});
        try { preflightPreviousSupplyChainArtifacts({ root: ${JSON.stringify(fixture.root)}, npmVersion: ${JSON.stringify(CURRENT_RUNTIME.npmVersion)} }); }
        catch (error) { console.log(JSON.stringify({ code: error.code, message: error.message, seen: [...seen] })); }
      `;
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", source], { encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const result = JSON.parse(child.stdout);
      assert.equal(result.code, "SPDX_PREFLIGHT_CLEANUP_AFTER_FAILURE");
      assert.match(result.message, /SUPPLY_CHAIN_NOTICE_PARSE/u);
      assert.doesNotMatch(result.message, /synthetic private cleanup detail/u);
      assert.ok(result.seen.some((path) => path.endsWith("THIRD_PARTY_NOTICES")));
      assert.ok(result.seen.some((path) => path.endsWith("sbom.spdx.json")));
      assert.ok(result.seen.some((path) => path.endsWith("dependency-evidence.json")));
      assert.equal(result.seen.filter((path) => path.includes(".generation.lock.cleanup-")).length, 2);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("does not expose untrusted first-error codes during cleanup", async () => {
    const fixture = createFixture();
    try {
      await runFormalGeneration(fixture, createNativeStub(fixture));
      writeFileSync(join(fixture.root, "THIRD_PARTY_NOTICES"), "invalid notice\n");
      const moduleUrl = new URL("../../scripts/quality/lib/supply-chain/sbom-artifacts.mjs", import.meta.url).href;
      const errorUrl = new URL("../../scripts/quality/lib/supply-chain/errors.mjs", import.meta.url).href;
      const source = `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const originalClose = fs.closeSync;
        let injected = false;
        fs.closeSync = (fd) => {
          if (!injected && new Error().stack.includes('releasePublishedPath')) {
            injected = true; originalClose(fd); throw new Error('synthetic private cleanup detail');
          }
          return originalClose(fd);
        };
        syncBuiltinESMExports();
        const { NpmIsolationError } = await import(${JSON.stringify(errorUrl)});
        const assigned = new WeakMap();
        Object.defineProperty(NpmIsolationError.prototype, 'preflightFirstFailureCode', {
          get() { return assigned.has(this) ? assigned.get(this) : 'synthetic private first failure'; },
          set(value) { assigned.set(this, value); },
        });
        const { preflightPreviousSupplyChainArtifacts } = await import(${JSON.stringify(moduleUrl)});
        try { preflightPreviousSupplyChainArtifacts({ root: ${JSON.stringify(fixture.root)}, npmVersion: ${JSON.stringify(CURRENT_RUNTIME.npmVersion)} }); }
        catch (error) { console.log(JSON.stringify({ code: error.code, message: error.message, first: error.preflightFirstFailureCode })); }
      `;
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", source], { encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const result = JSON.parse(child.stdout);
      assert.equal(result.code, "SPDX_PREFLIGHT_CLEANUP_AFTER_FAILURE");
      assert.equal(result.first, "SPDX_PREFLIGHT_INTERNAL");
      assert.match(result.message, /SPDX_PREFLIGHT_INTERNAL/u);
      assert.doesNotMatch(result.message, /synthetic private/u);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("preserves the first error when a partial old snapshot cleanup also fails", async () => {
    const fixture = createFixture();
    try {
      await runFormalGeneration(fixture, createNativeStub(fixture));
      writeFileSync(join(fixture.root, "docs/generated/supply-chain/unexpected"), "extra");
      const moduleUrl = new URL("../../scripts/quality/lib/supply-chain/sbom-artifacts.mjs", import.meta.url).href;
      const source = `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const originalClose = fs.closeSync;
        const seen = new Set();
        fs.closeSync = (fd) => {
          let path = '';
          try { path = fs.readlinkSync('/proc/self/fd/' + fd); } catch {}
          if (new Error().stack.includes('releasePublishedPath') && path.startsWith(${JSON.stringify(fixture.root)}) && !seen.has(path)) {
            seen.add(path); originalClose(fd); throw new Error('synthetic private cleanup detail');
          }
          return originalClose(fd);
        };
        syncBuiltinESMExports();
        const { preflightPreviousSupplyChainArtifacts } = await import(${JSON.stringify(moduleUrl)});
        try { preflightPreviousSupplyChainArtifacts({ root: ${JSON.stringify(fixture.root)}, npmVersion: ${JSON.stringify(CURRENT_RUNTIME.npmVersion)} }); }
        catch (error) { console.log(JSON.stringify({ code: error.code, message: error.message, seen: [...seen] })); }
      `;
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", source], { encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const result = JSON.parse(child.stdout);
      assert.equal(result.code, "SPDX_PREFLIGHT_CLEANUP_AFTER_FAILURE");
      assert.match(result.message, /SPDX_EVIDENCE_INVALID/u);
      assert.doesNotMatch(result.message, /synthetic private cleanup detail/u);
      assert.ok(result.seen.some((path) => path.endsWith("sbom.spdx.json")));
      assert.ok(result.seen.some((path) => path.endsWith("dependency-evidence.json")));
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("正式主端点消费真实 npm 元数据，其他 runner 在生成前失败关闭", async () => {
    const fixture = createFixture({ targetRuntime: true });
    try {
      if (CURRENT_RUNTIME_KIND === "primary") {
        const result = await runFormalGeneration(fixture);
        assert.equal(
          readFileSync(join(fixture.root, "docs/generated/supply-chain/sbom.spdx.json"), "utf8"),
          result.bytes,
        );
        assert.equal(checkSupplyChain({ root: fixture.root }).notices.length, 2);
      } else {
        await expectCode(
          () => runFormalGeneration(fixture),
          CURRENT_RUNTIME_KIND === "minimum" ? "SPDX_PRIMARY_ONLY" : "NPM_RUNTIME_NODE",
        );
        assert.equal(existsSync(join(fixture.root, "docs/generated/supply-chain")), false);
        assert.equal(existsSync(join(fixture.root, "THIRD_PARTY_NOTICES")), false);
        assert.equal(existsSync(join(fixture.root, "docs/generated")), false);
        assert.equal(
          existsSync(join(fixture.root, "docs/generated/.supply-chain.formal.lock")),
          false,
        );
      }
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("rejects admission evidence drift before any native npm work", async () => {
    const fixture = createFixture();
    const nativeState = createNativeStub(fixture);
    try {
      fixture.admissions.packages["alpha@1.2.3"].evidenceSha256 = "0".repeat(64);
      writeCanonicalJson(
        join(fixture.root, "docs/contracts/dependency-admissions.json"),
        fixture.admissions,
      );
      await expectCode(
        () => runFormalGeneration(fixture, nativeState),
        "SUPPLY_CHAIN_NOTICE_EVIDENCE",
      );
      assert.equal(nativeState.calls, 0);
      assert.equal(existsSync(join(fixture.root, "docs/generated/supply-chain")), false);
      assert.equal(existsSync(join(fixture.root, "THIRD_PARTY_NOTICES")), false);
      assert.equal(
        existsSync(join(fixture.root, "docs/generated/.supply-chain.formal.lock")),
        false,
      );
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("blocks a denied license before any native npm work", async () => {
    const fixture = createFixture({
      licenseByIdentity: { "alpha@1.2.3": "GPL-3.0-only" },
    });
    const nativeState = createNativeStub(fixture);
    try {
      await expectCode(
        () => runFormalGeneration(fixture, nativeState),
        "SUPPLY_CHAIN_LICENSE_DENIED",
      );
      assert.equal(nativeState.calls, 0);
      assert.equal(existsSync(join(fixture.root, "docs/generated/supply-chain")), false);
      assert.equal(existsSync(join(fixture.root, "THIRD_PARTY_NOTICES")), false);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("rejects a non-root working directory before review or download", async () => {
    const fixture = createFixture();
    let reviewCalls = 0;
    let downloadCalls = 0;
    try {
      await expectCode(
        () => generateReviewedSupplyChainArtifacts({
          createdAt: CREATED_AT,
          download: async () => {
            downloadCalls += 1;
            return Buffer.alloc(1);
          },
          npmVersionsByRole: fixture.npmVersionsByRole,
          reviewTarballs: async () => {
            reviewCalls += 1;
            return [];
          },
          root: fixture.root,
        }),
        "NPM_ROOT_CWD",
      );
      assert.equal(reviewCalls, 0);
      assert.equal(downloadCalls, 0);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("rejects a competing formal lock before review or download", async () => {
    const fixture = createFixture();
    const lockPath = join(fixture.root, "docs/generated/.supply-chain.formal.lock");
    let reviewCalls = 0;
    let downloadCalls = 0;
    try {
      writeText(lockPath, "competing formal generator\n");
      await withWorkingDirectory(fixture.root, () => expectCode(
        () => generateReviewedSupplyChainArtifacts({
          download: async () => {
            downloadCalls += 1;
            return Buffer.alloc(1);
          },
          npmVersionsByRole: fixture.npmVersionsByRole,
          reviewTarballs: async () => {
            reviewCalls += 1;
            return [];
          },
          root: fixture.root,
        }),
        "SPDX_FORMAL_GENERATION_LOCKED",
      ));
      assert.equal(reviewCalls, 0);
      assert.equal(downloadCalls, 0);
      assert.equal(readFileSync(lockPath, "utf8"), "competing formal generator\n");
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("preserves a formal lock replaced while the generator is running", async () => {
    const fixture = createFixture();
    const generatedParent = join(fixture.root, "docs/generated");
    const lockPath = join(generatedParent, ".supply-chain.formal.lock");
    try {
      await withWorkingDirectory(fixture.root, () => expectCode(
        () => generateReviewedSupplyChainArtifacts({
          download: async () => {
            throw new Error("synthetic review must not download");
          },
          generate: async () => {
            unlinkSync(lockPath);
            writeFileSync(lockPath, "external formal lock owner\n", "utf8");
            return { status: "synthetic" };
          },
          npmVersionsByRole: fixture.npmVersionsByRole,
          reviewTarballs: async () => clone(fixture.inspections),
          root: fixture.root,
        }),
        "SPDX_FORMAL_GENERATION_LOCK_CLEANUP",
      ));
      assert.equal(
        readFileSync(lockPath, "utf8"),
        "external formal lock owner\n",
      );
      assert.equal(
        readdirSync(generatedParent).some((entry) => (
          entry.startsWith("..supply-chain.formal.lock.cleanup-")
        )),
        false,
      );
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });

  await suite.test("erases downloaded bytes and releases the lock on input drift", async () => {
    const fixture = createFixture();
    const lockPath = join(fixture.root, "docs/generated/.supply-chain.formal.lock");
    const downloadOptions = Object.freeze({ agent: Object.freeze({ task: "formal" }) });
    let downloaded;
    try {
      await withWorkingDirectory(fixture.root, () => expectCode(
        () => generateReviewedSupplyChainArtifacts({
          download: async (_lockedPackage, actualOptions) => {
            assert.equal(actualOptions, downloadOptions);
            downloaded = Buffer.from("sensitive tarball bytes");
            const manifestPath = join(fixture.root, "package.json");
            writeFileSync(
              manifestPath,
              `${readFileSync(manifestPath, "utf8")}\n`,
              "utf8",
            );
            return downloaded;
          },
          npmVersionsByRole: fixture.npmVersionsByRole,
          reviewTarballs: async ({ download, lockedPackages }) => {
            await download(lockedPackages[0], downloadOptions);
            return [];
          },
          root: fixture.root,
        }),
        "SPDX_INPUT_CONCURRENT_CHANGE",
      ));
      assert.ok(downloaded.every((byte) => byte === 0));
      assert.equal(existsSync(lockPath), false);
    } finally {
      rmSync(fixture.outer, { recursive: true, force: true });
    }
  });
});
