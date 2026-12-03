import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  D185_CANIUSE_OBLIGATION,
  D185_SWC_OBLIGATION,
  validateSpdxLicenseClosure,
} from "../../scripts/quality/lib/supply-chain/admission.mjs";
import { NpmIsolationError } from "../../scripts/quality/lib/supply-chain/errors.mjs";
import {
  d185MitGapAdmissionClarification,
  readAndValidateDependencyLicenseEvidence,
} from "../../scripts/quality/lib/supply-chain/license-evidence.mjs";
import {
  createNoticeRecordFromTarballInspection,
  packageEvidenceSha256,
  parseThirdPartyNotices,
  renderThirdPartyNotices,
  validateNoticesClosure,
} from "../../scripts/quality/lib/supply-chain/notices.mjs";
import { EXPECTED_DEPENDENCY_POLICY } from "../../scripts/quality/lib/supply-chain/policy.mjs";
import { canonicalJsonBytes } from "../../scripts/quality/lib/supply-chain/spdx.mjs";

const PLATFORMS = [
  "darwin-arm64", "darwin-x64", "linux-arm64-gnu", "linux-arm64-musl",
  "linux-ppc64-gnu", "linux-s390x-gnu", "linux-x64-gnu", "linux-x64-musl",
  "win32-arm64-msvc", "win32-ia32-msvc", "win32-x64-msvc",
];
const GAPS = new Set(["linux-ppc64-gnu", "linux-s390x-gnu", "win32-ia32-msvc"]);
const GAP_LIMITATION = "MIT license text was not found in this exact tarball's LICENSE or README; this accepted evidence gap does not prove that MIT terms or obligations are absent.";
const CANIUSE = "caniuse-lite@1.0.30001829";
const SRI = `sha512-${Buffer.alloc(64, 0x47).toString("base64")}`;

function expectCode(action, code) {
  assert.throws(action, (error) => error instanceof NpmIsolationError && error.code === code);
}

function fixture() {
  const evidence = { legalEvidence: {}, licenseDecisions: {} };
  const lockedPackages = [];
  const packages = [];
  const admissions = { packages: {} };
  for (const platform of PLATFORMS) {
    const name = `@swc/html-${platform}`;
    const version = "1.16.22";
    const identity = `${name}@${version}`;
    const resolved = `https://registry.npmjs.org/${name}/-/html-${platform}-${version}.tgz`;
    const gap = GAPS.has(platform);
    const record = {
      decisionId: "D-185",
      evidenceType: gap ? "mit-text-gap" : "tarball-additional-section",
      integrity: SRI,
      licenseDeclared: "Apache-2.0 AND MIT",
      licenseConcluded: "Apache-2.0 AND MIT",
      limitations: gap ? GAP_LIMITATION : "Synthetic reviewed section.",
      resolved,
      source: gap ? { risk: "missing-mit-license-text" } : {},
    };
    evidence.legalEvidence[identity] = record;
    lockedPackages.push({ identity, name, version, resolved, integrity: SRI, hasInstallScript: false });
    packages.push({ name, versionInfo: version, packageFileName: `node_modules/${name}`, licenseDeclared: record.licenseDeclared });
    admissions.packages[identity] = {
      decisionId: "D-185",
      evidenceSha256: "1".repeat(64),
      licenseClarification: gap ? d185MitGapAdmissionClarification(record) : "Synthetic exact reviewed license.",
      obligations: [D185_SWC_OBLIGATION],
      purpose: "Synthetic platform dependency.",
      scriptDisposition: "absent",
    };
  }
  const name = "caniuse-lite";
  const version = "1.0.30001829";
  const resolved = `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`;
  evidence.licenseDecisions[CANIUSE] = {
    decisionId: "D-185", integrity: SRI, licenseDeclared: "CC-BY-4.0",
    licenseConcluded: "CC-BY-4.0", resolved,
  };
  lockedPackages.push({ identity: CANIUSE, name, version, resolved, integrity: SRI, hasInstallScript: false });
  packages.push({ name, versionInfo: version, packageFileName: `node_modules/${name}`, licenseDeclared: "CC-BY-4.0" });
  admissions.packages[CANIUSE] = {
    decisionId: "D-185", evidenceSha256: "2".repeat(64),
    licenseClarification: "Synthetic exact CC-BY review.", obligations: [D185_CANIUSE_OBLIGATION],
    purpose: "Synthetic browser data.", scriptDisposition: "absent",
  };
  return { document: { packages }, lockedPackages, admissions, licenseEvidence: evidence, policy: EXPECTED_DEPENDENCY_POLICY };
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

test("D-185 binds each reviewed identity, obligation and accepted evidence gap", async (suite) => {
  await suite.test("accepts all twelve exact reviewed identities", () => {
    const input = fixture();
    const result = validateSpdxLicenseClosure(input);
    assert.equal(Object.keys(result).length, 12);
    for (const value of Object.values(result)) assert.equal(value.classification, "review-required");
    for (const platform of GAPS) {
      const clarification = input.admissions.packages[`@swc/html-${platform}@1.16.22`].licenseClarification;
      assert.match(clarification, /D-185/u);
      assert.ok(clarification.includes(GAP_LIMITATION));
    }
  });

  await suite.test("rejects missing or modified disclosure for each of the three gaps", () => {
    for (const platform of GAPS) {
      const identity = `@swc/html-${platform}@1.16.22`;
      for (const edit of [() => "", (value) => value.replace("does not prove", "proves")]) {
        const input = fixture();
        const admission = input.admissions.packages[identity];
        admission.licenseClarification = edit(admission.licenseClarification);
        expectCode(() => validateSpdxLicenseClosure(input), "SUPPLY_CHAIN_LICENSE_D185_RISK");
      }
    }
  });

  await suite.test("rejects decision identity drift on any of the twelve admissions", () => {
    const identities = Object.keys(fixture().admissions.packages);
    for (const identity of identities) {
      const input = fixture();
      input.admissions.packages[identity].decisionId = "D-082";
      expectCode(() => validateSpdxLicenseClosure(input), "SUPPLY_CHAIN_LICENSE_D185_OBLIGATION");
    }
  });

  await suite.test("rejects decision identity drift in each of the twelve exact evidence records", () => {
    const original = JSON.parse(readFileSync(new URL("../../docs/contracts/dependency-license-evidence.json", import.meta.url), "utf8"));
    const expected = [...PLATFORMS.map((platform) => `@swc/html-${platform}@1.16.22`), CANIUSE];
    const root = mkdtempSync("/tmp/axial-muse-d185-evidence-test-");
    const target = join(root, "docs", "contracts", "dependency-license-evidence.json");
    mkdirSync(join(root, "docs", "contracts"), { recursive: true });
    try {
      writeFileSync(target, canonicalJsonBytes(original));
      assert.doesNotThrow(() => readAndValidateDependencyLicenseEvidence(root));
      for (const identity of expected) {
        const altered = structuredClone(original);
        const group = identity === CANIUSE ? altered.licenseDecisions : altered.legalEvidence;
        assert.equal(group[identity].decisionId, "D-185");
        group[identity].decisionId = "D-082";
        writeFileSync(target, canonicalJsonBytes(altered));
        expectCode(
          () => readAndValidateDependencyLicenseEvidence(root),
          identity === CANIUSE ? "SUPPLY_CHAIN_LICENSE_EVIDENCE_SCOPE" : "SUPPLY_CHAIN_LICENSE_EVIDENCE_DECISION",
        );
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  await suite.test("rejects omission of Apache or MIT obligations for every SWC package", () => {
    for (const platform of PLATFORMS) {
      for (const omitted of ["Apache-2.0", "MIT", "copyright notices", "attribution"]) {
        const input = fixture();
        const changed = D185_SWC_OBLIGATION.replace(omitted, "");
        assert.notEqual(changed, D185_SWC_OBLIGATION);
        input.admissions.packages[`@swc/html-${platform}@1.16.22`].obligations = [changed];
        expectCode(() => validateSpdxLicenseClosure(input), "SUPPLY_CHAIN_LICENSE_D185_OBLIGATION");
      }
    }
  });

  await suite.test("rejects incomplete CC-BY attribution and disclosure obligations", () => {
    for (const omitted of ["Ben Briggs", "upstream data attribution", "https://github.com/browserslist/caniuse-lite", "https://creativecommons.org/licenses/by/4.0/", "disclaimers", "indication of changes"]) {
      const input = fixture();
      const changed = D185_CANIUSE_OBLIGATION.replace(omitted, "");
      assert.notEqual(changed, D185_CANIUSE_OBLIGATION);
      input.admissions.packages[CANIUSE].obligations = [changed];
      expectCode(() => validateSpdxLicenseClosure(input), "SUPPLY_CHAIN_LICENSE_D185_OBLIGATION");
    }
  });

  await suite.test("rejects applying an approval to the same name at a new version", () => {
    const input = fixture();
    const old = input.lockedPackages.find((entry) => entry.identity === "@swc/html-linux-ppc64-gnu@1.16.22");
    const oldIdentity = old.identity;
    old.version = "1.16.23";
    old.identity = `${old.name}@${old.version}`;
    old.resolved = old.resolved.replace("1.16.22", old.version);
    const spdx = input.document.packages.find((entry) => entry.name === old.name);
    spdx.versionInfo = old.version;
    input.admissions.packages[old.identity] = input.admissions.packages[oldIdentity];
    delete input.admissions.packages[oldIdentity];
    expectCode(() => validateSpdxLicenseClosure(input), "SUPPLY_CHAIN_LICENSE_COMPOUND");
  });

  await suite.test("NOTICE retains each gap disclosure and rejects its removal", () => {
    const input = fixture();
    for (const platform of GAPS) {
      const identity = `@swc/html-${platform}@1.16.22`;
      const locked = input.lockedPackages.find((entry) => entry.identity === identity);
      const admission = input.admissions.packages[identity];
      const text = "Synthetic Apache license text.\n";
      const inspection = {
        bindingGyp: false, description: null, gypfile: null, homepage: "NOASSERTION",
        identity, implicitNodeGyp: false, effectiveInstallScripts: {}, integrity: locked.integrity,
        licenseDeclared: "Apache-2.0 AND MIT",
        licenseFiles: [{ path: "package/LICENSE", rawSha256: sha256(text), text }],
        noticeFiles: [], packageJsonSha256: "3".repeat(64),
      };
      const record = createNoticeRecordFromTarballInspection({ admission, inspection, lockedPackage: locked });
      admission.evidenceSha256 = packageEvidenceSha256(record);
      const document = { packages: [input.document.packages.find((entry) => entry.name === locked.name)] };
      const admissions = { packages: { [identity]: admission } };
      const bytes = renderThirdPartyNotices([record]);
      assert.equal(parseThirdPartyNotices(bytes)[0].licenseClarification, admission.licenseClarification);
      assert.ok(bytes.includes(GAP_LIMITATION));
      assert.equal(validateNoticesClosure({ bytes, lockedPackages: [locked], document, admissions }).length, 1);
      const altered = { ...record, licenseClarification: "Synthetic incomplete statement." };
      expectCode(() => validateNoticesClosure({
        bytes: renderThirdPartyNotices([altered]), lockedPackages: [locked], document, admissions,
      }), "SUPPLY_CHAIN_NOTICE_ADMISSION");
    }
  });
});
