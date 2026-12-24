export { AuditFileStore } from "./audit/file-store.js";
export {
  GENESIS_HASH,
  HashChainAuditLog,
  type AuditEntry,
  type AuditEntryInput,
} from "./audit/hash-chain.js";
export {
  AxTreeDistiller,
  diffSnapshots,
  type AxInputNode,
  type AxSnapshot,
  type AxSnapshotDiff,
  type DistillOptions,
  type DistilledNode,
  type UidFingerprint,
} from "./axtree/distiller.js";
export {
  DEFAULT_SENSITIVE_DENYLIST,
  DomainPolicyEngine,
  matchesDomainPattern,
  type DomainDecision,
  type DomainPolicyConfig,
  type PolicyMode,
} from "./policy/domain-policy.js";
export {
  PolicyEnforcementPoint,
  type PepConfig,
  type PolicyDecision,
  type PolicyEvaluationInput,
  type RiskTier,
} from "./policy/pep.js";
export {
  validateUrlScheme,
  type SchemeValidationOptions,
  type SchemeValidationResult,
} from "./policy/scheme-firewall.js";
export {
  TaintTracker,
  type ExfiltrationCheckOptions,
  type ExfiltrationCheckResult,
  type TaintRecord,
  type TaintSensitivity,
} from "./policy/taint-tracker.js";
export {
  computeRedactionBoxes,
  isSensitiveField,
  maskFieldValue,
  type BoundingRect,
  type FieldMetadata,
} from "./redactor/input-masker.js";
export {
  redactCookie,
  redactHeaders,
  scrubSecrets,
  type CookieLike,
  type RedactedCookie,
} from "./redactor/secret-redactor.js";
export {
  UntrustedContentFramer,
  stripHiddenText,
  type FrameMetadata,
} from "./sanitizer/untrusted-frame.js";
