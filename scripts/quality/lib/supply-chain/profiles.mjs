import { PROFILE_NAMES, RUN_SCRIPT_ALLOWLIST, UPDATE_LOCK_ALLOWLIST } from "./contracts.mjs";
import { fail } from "./errors.mjs";

export function validateUpdateLockTargets(targets) {
  if (
    !Array.isArray(targets)
    || targets.length === 0
    || targets.length > UPDATE_LOCK_ALLOWLIST.length
    || targets.some((target) => typeof target !== "string" || !UPDATE_LOCK_ALLOWLIST.includes(target))
    || new Set(targets).size !== targets.length
  ) {
    fail("NPM_UPDATE_TARGETS", "update-lock 只接受本轮白名单中的非空、不重复裸包名。" );
  }
  return [...targets].sort();
}

export function parseProfileArguments(arguments_) {
  if (!Array.isArray(arguments_) || arguments_.length === 0) {
    fail("NPM_PROFILE_REQUIRED", `必须选择封闭 profile：${PROFILE_NAMES.join(", ")}。`);
  }
  const [profile, ...rest] = arguments_;
  if (!PROFILE_NAMES.includes(profile)) {
    fail("NPM_PROFILE_UNKNOWN", "未知 npm 隔离 profile。" );
  }

  if (profile === "run-script") {
    if (rest.length !== 1 || !RUN_SCRIPT_ALLOWLIST.includes(rest[0])) {
      fail("NPM_PROFILE_SCRIPT", `run-script 只接受：${RUN_SCRIPT_ALLOWLIST.join(", ")}。`);
    }
    return { profile, scriptName: rest[0] };
  }
  if (profile === "update-lock") {
    return { profile, scriptName: null, updateTargets: validateUpdateLockTargets(rest) };
  }
  if (rest.length !== 0) {
    fail("NPM_PROFILE_ARGUMENTS", `${profile} 不接受调用者参数。`);
  }
  return { profile, scriptName: null };
}

export function buildProfileArguments({ profile, scriptName, runtimeRole, manifest, updateTargets = null }) {
  if (profile !== "update-lock" && updateTargets !== null) {
    fail("NPM_UPDATE_TARGETS", "update-lock 以外的 profile 不接受更新目标。" );
  }
  switch (profile) {
    case "resolve-lock":
      if (runtimeRole !== "primary") {
        fail("NPM_PROFILE_PRIMARY_ONLY", "resolve-lock 只允许 D-073 主 npm 端点执行。" );
      }
      return [
        "install",
        "--package-lock-only",
        "--ignore-scripts",
        "--audit=false",
        "--fund=false",
        "--allow-git=none",
        "--allow-file=none",
        "--allow-directory=none",
        "--allow-remote=none",
      ];
    case "update-lock": {
      if (runtimeRole !== "primary") {
        fail("NPM_PROFILE_PRIMARY_ONLY", "update-lock 只允许 D-073 主 npm 端点执行。" );
      }
      if (scriptName !== null && scriptName !== undefined) {
        fail("NPM_PROFILE_ARGUMENTS", "update-lock 不接受脚本名称。" );
      }
      const targets = validateUpdateLockTargets(updateTargets);
      return [
        "update", ...targets, "--package-lock-only", "--save=false", "--ignore-scripts",
        "--audit=false", "--fund=false", "--allow-git=none", "--allow-file=none",
        "--allow-directory=none", "--allow-remote=none",
      ];
    }
    case "ci":
      return ["ci", "--ignore-scripts", "--audit=false", "--fund=false"];
    case "audit":
      return ["audit", "--include=dev", "--audit-level=moderate", "--json"];
    case "sbom-native":
      return [
        "sbom",
        "--package-lock-only",
        "--sbom-format=spdx",
        "--sbom-type=application",
        "--offline",
      ];
    case "run-script":
      if (!RUN_SCRIPT_ALLOWLIST.includes(scriptName)) {
        fail("NPM_PROFILE_SCRIPT", `run-script 只接受：${RUN_SCRIPT_ALLOWLIST.join(", ")}。`);
      }
      if (!Object.hasOwn(manifest.scripts ?? {}, scriptName)) {
        fail("NPM_PROFILE_SCRIPT_MISSING", `package.json 未声明受控脚本 ${scriptName}。`);
      }
      return scriptName === "check:artifact"
        ? ["run", "--silent", scriptName]
        : ["run", scriptName];
    default:
      fail("NPM_PROFILE_UNKNOWN", "未知 npm 隔离 profile。" );
  }
}

export function profileRequiresLockfile(profile) {
  return profile === "ci" || profile === "audit" || profile === "sbom-native" || profile === "update-lock";
}
