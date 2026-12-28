(function () {
  const descriptorCaches = new WeakMap();

  function descriptor(styles, id) {
    let cache = descriptorCaches.get(styles);
    if (!cache) {
      cache = new Map();
      descriptorCaches.set(styles, cache);
    }
    if (!cache.has(id)) cache.set(id, Object.freeze({ id, ...styles[id] }));
    return cache.get(id);
  }

  function duration(source, baseDuration, options = {}) {
    return baseDuration * (1 + (source?.item?.statusDurationBonusPct || 0) + (options.favoriteBonusPct || 0) * 0.75 + (options.arenaBonus || 0));
  }

  function cooldownDelayResistance(unit, options = {}) {
    if (!unit || unit.dead) return 0;
    let resistance = unit.item?.statusDurationReductionPct || 0;
    const freshStage = options.freshStage || 0;
    if (freshStage > 0) resistance += [0, 0.15, 0.25, 0.4][freshStage] || 0.4;
    return Math.min(0.7, resistance);
  }

  function appliedCooldownDelay(amount, resistance) {
    return Number(Math.max(0, amount * (1 - resistance)).toFixed(3));
  }

  function negativeStatusStep(dt, options = {}) {
    let step = dt * (1 + (options.itemReductionPct || 0)) * (options.arenaMultiplier || 1);
    const freshStage = options.freshStage || 0;
    if (freshStage > 0) step *= 1 + ([0, 0.15, 0.25, 0.4][freshStage] || 0.4);
    return step;
  }

  function applyBurn(target, options = {}) {
    if (!target || target.dead || (typeof target.hp === "number" && target.hp <= 0)) return null;
    const remaining = Math.max(0, Number(options.remaining) || 0);
    const damage = Math.max(1, Math.round(Number(options.damage) || 0));
    if (remaining <= 0) return target.burn || null;
    const existing = target.burn;
    if (existing) {
      const tick = Number.isFinite(existing.tick) ? existing.tick : 1;
      const keepExistingStrength = (existing.damage || 0) > damage;
      target.burn = {
        remaining: Math.max(existing.remaining || 0, remaining),
        tick,
        damage: keepExistingStrength ? existing.damage : damage,
        source: keepExistingStrength ? (existing.source || options.source || null) : (options.source || existing.source || null),
      };
      return target.burn;
    }
    target.burn = {
      remaining,
      tick: 1,
      damage,
      source: options.source || null,
    };
    return target.burn;
  }

  function setTimedPctStatus(unit, key, pct, duration) {
    if (!unit || unit.dead || !key) return null;
    const rem = Math.max(0, Number(duration) || 0);
    const strength = Math.max(0, Number(pct) || 0);
    if (rem <= 0 || strength <= 0) return unit[key] || null;
    const current = unit[key];
    unit[key] = {
      remaining: Math.max(current?.remaining || 0, rem),
      pct: Math.max(current?.pct || 0, strength),
    };
    return unit[key];
  }

  function setTimedRemaining(unit, key, duration) {
    if (!unit || unit.dead || !key) return null;
    const rem = Math.max(0, Number(duration) || 0);
    if (rem <= 0) return unit[key] || null;
    const current = unit[key];
    unit[key] = {
      remaining: Math.max(current?.remaining || 0, rem),
    };
    return unit[key];
  }

  function setTimedMark(unit, options = {}) {
    if (!unit || unit.dead) return null;
    const rem = Math.max(0, Number(options.remaining) || 0);
    const damagePct = Math.max(0, Number(options.damagePct) || 0);
    if (rem <= 0 || damagePct <= 0) return unit.mark || null;
    const existing = unit.mark;
    if (existing) {
      const keepExisting = (existing.damagePct || 0) > damagePct;
      unit.mark = {
        sourceUid: keepExisting ? existing.sourceUid : (options.sourceUid ?? existing.sourceUid),
        remaining: Math.max(existing.remaining || 0, rem),
        damagePct: keepExisting ? existing.damagePct : damagePct,
      };
      return unit.mark;
    }
    unit.mark = {
      sourceUid: options.sourceUid,
      remaining: rem,
      damagePct,
    };
    return unit.mark;
  }

  function setTimedAntiSupport(unit, options = {}) {
    if (!unit || unit.dead) return null;
    const rem = Math.max(0, Number(options.remaining) || 0);
    const reductionPct = Math.max(0, Number(options.reductionPct) || 0);
    if (rem <= 0 || reductionPct <= 0) return unit.antiSupport || null;
    const existing = unit.antiSupport;
    unit.antiSupport = {
      remaining: Math.max(existing?.remaining || 0, rem),
      reductionPct: Math.max(existing?.reductionPct || 0, reductionPct),
    };
    return unit.antiSupport;
  }

  function activeEffects(unit, styles, options = {}) {
    const effects = [];
    if (unit.burn) effects.push(descriptor(styles, "burn"));
    if (unit.mark) effects.push(descriptor(styles, "mark"));
    if (unit.teamVulnerable) effects.push(descriptor(styles, "teamVulnerable"));
    if (unit.taunt) effects.push(descriptor(styles, "taunt"));
    if (unit.haste) effects.push(descriptor(styles, "haste"));
    if (unit.attackBoost) effects.push(descriptor(styles, "attackBoost"));
    if (unit.attackSlow) effects.push(descriptor(styles, "attackSlow"));
    if (unit.antiSupport) effects.push(descriptor(styles, "antiSupport"));
    if (unit.slowed) effects.push(descriptor(styles, "slowed"));
    if (unit.lateFightStacks > 0) effects.push(descriptor(styles, "lateFightStacks"));
    if (unit.moldStacks > 0 && options.moldEffect) effects.push(options.moldEffect);
    return effects;
  }

  window.FoodAnimalsStatusRuntime = {
    activeEffects,
    appliedCooldownDelay,
    applyBurn,
    cooldownDelayResistance,
    duration,
    negativeStatusStep,
    setTimedAntiSupport,
    setTimedMark,
    setTimedPctStatus,
    setTimedRemaining,
  };
})();
