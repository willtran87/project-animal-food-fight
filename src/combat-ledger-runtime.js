(function () {
  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  const FLOW_KEYS = Object.freeze(["damageDealt", "damageTaken", "statusDamage", "healing", "shielding", "kos", "losses"]);
  const RATE_KEYS = Object.freeze(["dps", "effectiveDps", "dotPerTick", "incomingPerSecond", "sustainPerSecond"]);

  // Team stats keep unrounded rates so display code rounds exactly once.
  // Use this for exported or serialized copies that should stay compact.
  function roundedTeamStatRates(stats) {
    if (!stats) return stats;
    const rounded = { ...stats };
    RATE_KEYS.forEach((key) => {
      if (key in rounded) rounded[key] = teamStatNumber(rounded[key], 1);
    });
    return rounded;
  }

  // Display text for a rate, rounded exactly once: to 0.1, then to a whole number from 10 up.
  // The branch is chosen from the 0.1-rounded value, so 9.96 shows "10", not "10.0".
  function formatRate(value) {
    const safe = finiteOrZero(value);
    const tenths = Math.round(safe * 10) / 10;
    return Math.abs(tenths) >= 10 ? String(Math.round(safe)) : tenths.toFixed(1);
  }

  function ledgerUnits(ledger) {
    return Array.isArray(ledger?.units) ? ledger.units : Object.values(ledger?.units || {});
  }

  function finiteOrZero(value) {
    return Number.isFinite(value) ? value : 0;
  }

  function teamStatNumber(value, digits = 0) {
    return Number(finiteOrZero(value).toFixed(digits));
  }

  function ledgerUnitSide(ledger, uid) {
    if (uid == null) return null;
    return ledgerUnits(ledger).find((unit) => unit.uid === uid)?.side || null;
  }

  function combatLedgerTeamStats(ledger) {
    if (!ledger) return null;
    const duration = Math.max(0.1, ledger.duration || 0.1);
    const events = ledger.events || [];
    const allyStatusDamage = Number.isFinite(ledger.ally?.statusDamageDealt)
      ? ledger.ally.statusDamageDealt
      : events.reduce((total, event) => {
          const targetSide = ledgerUnitSide(ledger, event.targetUid);
          const hostile = event.sourceUid !== event.targetUid && (!targetSide || targetSide !== "ally");
          return event.type === "damage" && event.kind === "status" && ledgerUnitSide(ledger, event.sourceUid) === "ally" && hostile
            ? total + (event.amount || 0)
            : total;
        }, 0);
    const shieldAbsorbed = Number.isFinite(ledger.ally?.shieldAbsorbed)
      ? ledger.ally.shieldAbsorbed
      : events.reduce((total, event) => (
          event.type === "damage" && ledgerUnitSide(ledger, event.targetUid) === "ally"
            ? total + (event.shieldDamage || 0)
            : total
        ), 0);
    const sustain = (ledger.ally?.healingReceived || 0) + (ledger.ally?.shieldingReceived || 0);
    const damageTaken = ledger.ally?.damageTaken || 0;
    return {
      mode: "actual",
      result: ledger.result,
      duration,
      damageDealt: ledger.ally?.damageDealt || 0,
      damageTaken,
      dps: finiteOrZero((ledger.ally?.damageDealt || 0) / duration),
      incomingPerSecond: finiteOrZero(damageTaken / duration),
      statusDamage: Math.round(allyStatusDamage),
      healingReceived: ledger.ally?.healingReceived || 0,
      shieldingReceived: ledger.ally?.shieldingReceived || 0,
      sustain,
      sustainPerSecond: finiteOrZero(sustain / duration),
      shieldAbsorbed,
      netSurvival: sustain - damageTaken,
      kos: ledger.ally?.kos || 0,
      losses: ledger.ally?.losses || 0,
    };
  }

  function combatLedgerFrameTeamStats(ledger, frameIndex = -1) {
    if (!ledger) return null;
    const frames = ledger.frames || [];
    if (!frames.length) return null;
    const index = clamp(Number.isInteger(frameIndex) && frameIndex >= 0 ? frameIndex : frames.length - 1, 0, frames.length - 1);
    const frame = frames[index];
    const stats = {
      index,
      t: frame.t,
      damageDealt: 0,
      damageTaken: 0,
      statusDamage: 0,
      healing: 0,
      shielding: 0,
      kos: 0,
      losses: 0,
    };
    // Frames captured with running totals stay exact after old events are trimmed.
    if (frame.allyFlow && typeof frame.allyFlow === "object") {
      FLOW_KEYS.forEach((key) => {
        stats[key] = Number.isFinite(frame.allyFlow[key]) ? frame.allyFlow[key] : 0;
      });
      stats.sustain = stats.healing + stats.shielding;
      stats.netSurvival = stats.sustain - stats.damageTaken;
      return stats;
    }
    // Legacy ledgers: recount the retained events in (previous frame t, frame t].
    const prev = frames[index - 1] || null;
    const from = prev ? prev.t : -0.001;
    const to = frame.t ?? 0;
    const events = (ledger.events || []).filter((event) => (event.t || 0) > from && (event.t || 0) <= to);
    events.forEach((event) => {
      const sourceSide = ledgerUnitSide(ledger, event.sourceUid);
      const targetSide = ledgerUnitSide(ledger, event.targetUid);
      const hostile = event.sourceUid !== event.targetUid && (!targetSide || sourceSide !== targetSide);
      if (event.type === "damage") {
        if (sourceSide === "ally" && hostile) {
          stats.damageDealt += event.amount || 0;
          if (event.kind === "status") stats.statusDamage += event.amount || 0;
        }
        if (targetSide === "ally") stats.damageTaken += event.amount || 0;
      } else if (event.type === "support" && targetSide === "ally") {
        if (event.kind === "heal") stats.healing += event.amount || 0;
        else stats.shielding += event.amount || 0;
      } else if (event.type === "ko") {
        const targetUnit = event.targetUid != null ? ledgerUnits(ledger).find((unit) => unit.uid === event.targetUid) : null;
        if (targetUnit?.isDecoy || event.targetIsDecoy) return;
        if (sourceSide === "ally" && hostile) stats.kos += 1;
        if (targetSide === "ally") stats.losses += 1;
      }
    });
    stats.sustain = stats.healing + stats.shielding;
    stats.netSurvival = stats.sustain - stats.damageTaken;
    return stats;
  }

  function defaultEventTypeFilters() {
    return { damage: true, support: true, ko: true, control: true };
  }

  function defaultReviewState() {
    return {
      open: false,
      unitUid: "all",
      filter: "all",
      frameIndex: -1,
      logScrollOffset: 0,
      participantScrollOffset: 0,
      focusedEventSeq: null,
      eventTypeFilters: defaultEventTypeFilters(),
      bigMomentsOnly: false,
    };
  }

  function reviewUnits(ledger) {
    return [
      { uid: "all", side: "all", short: "All", name: "All participants" },
      ...ledgerUnits(ledger).slice().sort((a, b) => {
        const sideDelta = (a.side === "ally" ? 0 : 1) - (b.side === "ally" ? 0 : 1);
        return sideDelta || String(a.short || a.name).localeCompare(String(b.short || b.name));
      }),
    ];
  }

  function currentFrameIndex(ledger, review) {
    const frames = ledger?.frames || [];
    if (!frames.length) return -1;
    if (!Number.isInteger(review.frameIndex) || review.frameIndex < 0) review.frameIndex = frames.length - 1;
    review.frameIndex = clamp(review.frameIndex, 0, frames.length - 1);
    return review.frameIndex;
  }

  function eventTypeId(event) {
    if (event?.type === "damage") return "damage";
    if (event?.type === "support") return "support";
    if (event?.type === "ko") return "ko";
    return "control";
  }

  function normalizeEventTypeFilters(filters, definitions = []) {
    const normalized = defaultEventTypeFilters();
    const ids = definitions.length ? definitions.map((filter) => filter.id) : Object.keys(normalized);
    ids.forEach((id) => {
      normalized[id] = filters?.[id] !== false;
    });
    return Object.values(normalized).some(Boolean) ? normalized : defaultEventTypeFilters();
  }

  function eventTypeEnabled(event, review, definitions) {
    return normalizeEventTypeFilters(review.eventTypeFilters, definitions)[eventTypeId(event)] !== false;
  }

  function importantEvent(event, ledger) {
    if (!event) return false;
    if (event.type === "ko" || event.type === "control") return true;
    if (event.type === "damage") {
      // Capture stores amount = hpDamage + shieldDamage; older events may only carry the parts.
      const amount = event.amount || (event.hpDamage || 0) + (event.shieldDamage || 0);
      const target = event.targetUid != null ? ledgerUnits(ledger).find((unit) => unit.uid === event.targetUid) : null;
      const scale = Math.max(18, Math.round((target?.damageTaken || target?.maxHp || 60) * 0.18));
      return amount >= scale;
    }
    if (event.type === "support") return (event.amount || 0) >= 20;
    return event.type === "battleStart";
  }

  function directionalFiltersEnabled(review) {
    return (review.unitUid || "all") !== "all";
  }

  function effectiveFilterId(review) {
    if (!directionalFiltersEnabled(review) && review.filter !== "all") return "all";
    return review.filter || "all";
  }

  function filterEvents(ledger, review, definitions = []) {
    const selectedUid = review.unitUid || "all";
    const filter = effectiveFilterId(review);
    review.eventTypeFilters = normalizeEventTypeFilters(review.eventTypeFilters, definitions);
    return (ledger?.events || []).filter((event) => {
      if (!eventTypeEnabled(event, review, definitions)) return false;
      if (review.bigMomentsOnly && !importantEvent(event, ledger)) return false;
      if (selectedUid === "all") return true;
      if (filter === "output") return event.sourceUid === selectedUid;
      if (filter === "input") return event.targetUid === selectedUid;
      return event.sourceUid === selectedUid || event.targetUid === selectedUid;
    });
  }

  function toggleEventTypeFilter(review, typeId, definitions) {
    const filters = { ...normalizeEventTypeFilters(review.eventTypeFilters, definitions) };
    if (!(typeId in filters)) return filters;
    filters[typeId] = !filters[typeId];
    review.eventTypeFilters = Object.values(filters).some(Boolean) ? filters : defaultEventTypeFilters();
    review.logScrollOffset = 0;
    review.focusedEventSeq = null;
    return review.eventTypeFilters;
  }

  function toggleBigMoments(review) {
    review.bigMomentsOnly = !review.bigMomentsOnly;
    review.logScrollOffset = 0;
    review.focusedEventSeq = null;
    return review.bigMomentsOnly;
  }

  function eventKey(event) {
    return event?.id ?? event?.seq ?? null;
  }

  function logScrollOffset(review, events, visibleRows) {
    const maxOffset = Math.max(0, (events?.length || 0) - visibleRows);
    const raw = Number.isFinite(review.logScrollOffset) ? review.logScrollOffset : 0;
    review.logScrollOffset = clamp(Math.round(raw), 0, maxOffset);
    return review.logScrollOffset;
  }

  function setLogScrollOffset(review, offset, events, visibleRows) {
    const maxOffset = Math.max(0, (events?.length || 0) - visibleRows);
    review.logScrollOffset = clamp(Math.round(offset || 0), 0, maxOffset);
    return review.logScrollOffset;
  }

  // The frame that owns an event: the first frame at or after it, matching the
  // (previous frame t, frame t] window frameTeamStats counts. Events after the
  // last frame fall back to the last frame.
  function frameIndexForEvent(ledger, event) {
    const frames = ledger?.frames || [];
    if (!frames.length || !event) return -1;
    const t = event.t || 0;
    const index = frames.findIndex((frame) => (frame.t || 0) >= t);
    return index < 0 ? frames.length - 1 : index;
  }

  function centeredLogOffset(events, event, visibleRows) {
    const index = events.findIndex((entry) => eventKey(entry) === eventKey(event));
    if (index < 0 || events.length <= visibleRows) return 0;
    const end = clamp(index + Math.ceil(visibleRows / 2), visibleRows, events.length);
    return events.length - end;
  }

  function focusEvent(review, event) {
    review.focusedEventSeq = eventKey(event);
    return review.focusedEventSeq;
  }

  function nearestEventForFrame(ledger, review, events) {
    const frames = ledger?.frames || [];
    const frame = frames[currentFrameIndex(ledger, review)];
    if (!frame || !events?.length) return null;
    // Prefer the event inside this frame's window closest to the frame time.
    const index = frames.indexOf(frame);
    const from = index > 0 ? frames[index - 1].t || 0 : -Infinity;
    const to = frame.t || 0;
    const inside = events.filter((event) => (event.t || 0) > from && (event.t || 0) <= to);
    if (inside.length) return inside.reduce((best, event) => ((event.t || 0) >= (best.t || 0) ? event : best));
    // Otherwise the nearest event; ties go to the later one, like the in-window rule, so a
    // frame sharing its timestamp with the previous frame focuses the same event.
    let best = events[0];
    let bestDelta = Infinity;
    events.forEach((event) => {
      const delta = Math.abs((event.t || 0) - (frame.t || 0));
      if (delta <= bestDelta) {
        best = event;
        bestDelta = delta;
      }
    });
    return best;
  }

  window.FoodAnimalsCombatLedgerRuntime = {
    teamStats: combatLedgerTeamStats,
    frameTeamStats: combatLedgerFrameTeamStats,
    statNumber: teamStatNumber,
    roundedTeamStatRates,
    formatRate,
    centeredLogOffset,
    currentFrameIndex,
    defaultEventTypeFilters,
    defaultReviewState,
    directionalFiltersEnabled,
    effectiveFilterId,
    eventKey,
    eventTypeEnabled,
    eventTypeId,
    filterEvents,
    focusEvent,
    frameIndexForEvent,
    importantEvent,
    logScrollOffset,
    nearestEventForFrame,
    normalizeEventTypeFilters,
    reviewUnits,
    setLogScrollOffset,
    toggleBigMoments,
    toggleEventTypeFilter,
  };
})();
