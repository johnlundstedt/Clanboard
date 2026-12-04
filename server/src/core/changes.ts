// Portable, dependency-free change log backing the /api/changes polling
// endpoint. Every mutation bumps the revision for its clan and records the
// table it touched. Pollers ask "what changed in my clan after revision N?"
// and we answer with the distinct tables touched since then — or "*" when we
// can't reconcile (different server generation/epoch, or the revision fell out
// of the ring window), meaning "refresh everything".
//
// Revisions are per clan. A change in another clan never advances the cursor a
// client sends back, so foreign activity cannot trigger or skip its refreshes.
//
// Portable and pure: no imports. Same code runs in the Node container (where
// this complements ws) and the Workers entry (where /api/changes is the
// primary realtime mechanism).

export interface ChangesEntry {
  rev: number;
  table: string;
  clanId: number;
}

export interface ChangesRequest {
  /** Highest revision the client has seen, or undefined for a fresh client. */
  since?: number;
  /** Epoch the client's `since` belongs to, or undefined for a fresh client. */
  sinceEpoch?: number;
}

export interface ChangesSnapshot {
  epoch: number;
  rev: number;
  /** Tables changed after `since`; "*" means "refresh everything". */
  tables: string[] | "*";
}

const RING_CAPACITY = 256;

export class ChangeLog {
  // Bumped at boot. A client whose revision numbers belong to an older
  // generation/epoch can't trust them, so it must refresh everything.
  private epoch = 0;
  // Independent monotonic revision counters, one per clan.
  private revByClan = new Map<number, number>();
  // Ring buffers of recent entries, one per clan, oldest first.
  private entriesByClan = new Map<number, ChangesEntry[]>();

  // Call once at boot, before handling any requests.
  begin(): void {
    this.epoch += 1;
    this.revByClan.clear();
    this.entriesByClan.clear();
  }

  currentEpoch(): number {
    return this.epoch;
  }

  currentRev(clanId = 1): number {
    return this.revByClan.get(clanId) ?? 0;
  }

  // Record a change to `table` in `clanId`; advances that clan's revision.
  record(table: string, clanId = 1): number {
    const rev = this.currentRev(clanId) + 1;
    this.revByClan.set(clanId, rev);
    const entries = this.entriesByClan.get(clanId) ?? [];
    entries.push({ rev, table, clanId });
    if (entries.length > RING_CAPACITY) entries.shift();
    this.entriesByClan.set(clanId, entries);
    return rev;
  }

  // Compute what changed after `since` on `sinceEpoch` for one clan. Each
  // clan's ring holds every rev from `oldest` through its current rev, so a
  // `since` of `oldest-1` is the farthest back we can answer precisely; below
  // that (or a mismatched epoch) the client must refresh everything.
  snapshot(req: ChangesRequest, clanId = 1): ChangesSnapshot {
    const { since, sinceEpoch } = req;
    const rev = this.currentRev(clanId);

    // Fresh client (no since): it recently fetched everything at mount, so it
    // needs no extra work now — just hand it the current epoch+rev to anchor.
    if (since === undefined || sinceEpoch === undefined) {
      return { epoch: this.epoch, rev, tables: [] };
    }

    // Already fully up to date: nothing changed, same rev.
    if (since === rev && sinceEpoch === this.epoch) {
      return { epoch: this.epoch, rev, tables: [] };
    }

    const entries = this.entriesByClan.get(clanId) ?? [];
    const oldest = entries[0]?.rev ?? rev + 1;
    if (sinceEpoch !== this.epoch || since < oldest - 1 || since > rev) {
      return { epoch: this.epoch, rev, tables: "*" };
    }

    const tables = new Set(
      entries.filter((entry) => entry.rev > since).map((entry) => entry.table)
    );
    return { epoch: this.epoch, rev, tables: [...tables] };
  }
}

// Shared instance for the server. Same instance powers /api/changes in both
// the container and the future Workers entry.
export const changeLog = new ChangeLog();
