export type WindowOwner = "user" | "this_session" | "other_agent" | "orphaned_agent";

export interface TabLease {
  tabId: string;
  ownerId: string;
  ownerKind: WindowOwner;
  acquiredAt: number;
  expiresAt: number;
}

export interface TabLeaseManagerOptions {
  /** Default lease duration in milliseconds. Defaults to 30_000 ms. */
  defaultTtlMs?: number;
  /** Clock provider for deterministic testing. Defaults to Date.now. */
  now?: () => number;
  /** Optional session identifier used to classify ownerKind on stored leases. */
  sessionId?: string;
}

const DEFAULT_TTL_MS = 30_000;

export class TabLeaseManager {
  private readonly leases = new Map<string, TabLease>();
  private readonly defaultTtlMs: number;
  private readonly now: () => number;
  private readonly sessionId?: string;

  constructor(options: TabLeaseManagerOptions = {}) {
    this.defaultTtlMs = options.defaultTtlMs ?? DEFAULT_TTL_MS;
    this.now = options.now ?? (() => Date.now());
    this.sessionId = options.sessionId;
  }

  /**
   * Registers a tab as user-owned so agents cannot acquire or close it.
   */
  registerUserTab(tabId: string): TabLease {
    const timestamp = this.now();
    const lease: TabLease = {
      tabId,
      ownerId: "user",
      ownerKind: "user",
      acquiredAt: timestamp,
      expiresAt: Number.POSITIVE_INFINITY,
    };
    this.leases.set(tabId, lease);
    return { ...lease };
  }

  /**
   * Acquires or idempotently renews a lease on a tab for the given ownerId.
   * Rejects concurrent claims by a different owner and rejects user-owned tabs.
   */
  acquire(tabId: string, ownerId: string, ttlMs?: number): TabLease {
    if (!tabId) {
      throw new Error("Cannot acquire lease: tabId must be non-empty");
    }
    if (!ownerId) {
      throw new Error("Cannot acquire lease: ownerId must be non-empty");
    }

    const effectiveTtl = ttlMs ?? this.defaultTtlMs;
    if (!Number.isFinite(effectiveTtl) || effectiveTtl <= 0) {
      throw new Error(`Invalid lease TTL for tab "${tabId}": expected positive finite number`);
    }

    const currentTime = this.now();
    const existing = this.leases.get(tabId);
    const resolvedKind: WindowOwner =
      this.sessionId !== undefined
        ? ownerId === this.sessionId
          ? "this_session"
          : "other_agent"
        : "this_session";

    if (existing) {
      if (existing.ownerKind === "user") {
        throw new Error(`Cannot acquire tab "${tabId}": tab is owned by user`);
      }

      if (existing.ownerId === ownerId) {
        const renewed: TabLease = {
          tabId,
          ownerId,
          ownerKind: resolvedKind,
          acquiredAt: existing.acquiredAt,
          expiresAt: currentTime + effectiveTtl,
        };
        this.leases.set(tabId, renewed);
        return { ...renewed };
      }

      const isExpired =
        existing.ownerKind === "orphaned_agent" || existing.expiresAt <= currentTime;
      if (!isExpired) {
        throw new Error(
          `Cannot acquire tab "${tabId}": already leased by "${existing.ownerId}" until ${existing.expiresAt}`,
        );
      }
    }

    const lease: TabLease = {
      tabId,
      ownerId,
      ownerKind: resolvedKind,
      acquiredAt: currentTime,
      expiresAt: currentTime + effectiveTtl,
    };
    this.leases.set(tabId, lease);
    return { ...lease };
  }

  /**
   * Releases a lease held by ownerId. Returns false if no lease exists.
   * Throws if the tab is owned by the user or a different agent.
   */
  release(tabId: string, ownerId: string): boolean {
    const existing = this.leases.get(tabId);
    if (!existing) {
      return false;
    }
    if (existing.ownerKind === "user") {
      throw new Error(`Cannot release tab "${tabId}": tab is owned by user`);
    }
    if (existing.ownerId !== ownerId) {
      throw new Error(
        `Cannot release tab "${tabId}": leased by "${existing.ownerId}", not "${ownerId}"`,
      );
    }
    this.leases.delete(tabId);
    return true;
  }

  /**
   * Resolves the effective ownership category of a tab relative to requesterId.
   * Unknown tabs default to "user" (fail-safe).
   */
  getOwnership(tabId: string, requesterId?: string): WindowOwner {
    const existing = this.leases.get(tabId);
    if (!existing) {
      return "user";
    }
    if (existing.ownerKind === "user") {
      return "user";
    }
    if (existing.ownerKind === "orphaned_agent" || existing.expiresAt <= this.now()) {
      return "orphaned_agent";
    }
    if (requesterId !== undefined) {
      return existing.ownerId === requesterId ? "this_session" : "other_agent";
    }
    return existing.ownerKind;
  }

  /**
   * Throws a clear error if closing the tab would disrupt the user or another agent.
   */
  assertCanClose(tabId: string, ownerId: string): void {
    const ownership = this.getOwnership(tabId, ownerId);
    if (ownership === "user") {
      throw new Error(`Refusing to close tab "${tabId}": ownership is "user"`);
    }
    if (ownership === "other_agent") {
      const existing = this.leases.get(tabId);
      const holder = existing ? existing.ownerId : "unknown";
      throw new Error(
        `Refusing to close tab "${tabId}": ownership is "other_agent" (leased by "${holder}")`,
      );
    }
  }

  /**
   * Marks expired agent leases as "orphaned_agent", removes them from the active table,
   * and returns the cleaned leases.
   */
  gcExpired(now?: number): TabLease[] {
    const currentTime = now ?? this.now();
    const cleaned: TabLease[] = [];

    for (const [tabId, lease] of this.leases.entries()) {
      if (lease.ownerKind === "user") {
        continue;
      }
      if (lease.expiresAt <= currentTime) {
        cleaned.push({ ...lease, ownerKind: "orphaned_agent" });
        this.leases.delete(tabId);
      }
    }

    return cleaned;
  }

  getLease(tabId: string): TabLease | undefined {
    const lease = this.leases.get(tabId);
    return lease ? { ...lease } : undefined;
  }

  listLeases(): TabLease[] {
    return Array.from(this.leases.values(), (lease) => ({ ...lease }));
  }
}
