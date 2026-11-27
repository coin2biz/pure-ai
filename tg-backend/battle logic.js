import fs from "fs";

const config = JSON.parse(
  fs.readFileSync(new URL("./battleConfig.json", import.meta.url), "utf8")
);

/**
 * 1. Check if a player can enter a battle tier right now
 */
export function checkBattleEligibility({
  tierKey,
  cardLevel,
  balance,
  battlesToday,
  lastBattleAtMs,
  opponentBattlesLastHour,
  nowMs = Date.now(),
}) {
  const tier = config.tiers[tierKey];
  if (!tier) {
    return { allowed: false, reason: "Invalid battle tier" };
  }

  if (cardLevel < tier.minCardLevel || cardLevel > tier.maxCardLevel) {
    return {
      allowed: false,
      reason: `Card level ${cardLevel} not allowed for ${tier.name} (requires Lv.${tier.minCardLevel}-${tier.maxCardLevel})`,
    };
  }

  if (balance < tier.entryFee) {
    return {
      allowed: false,
      reason: `Insufficient PURE balance. Required: ${tier.entryFee}`,
    };
  }

  if (battlesToday >= config.dailyBattleCap) {
    return {
      allowed: false,
      reason: `Daily battle limit (${config.dailyBattleCap}) reached`,
    };
  }

  const levelCfg = config.cardLevels[String(cardLevel)] || config.cardLevels["1"];
  const effectiveCooldownMin = Math.max(
    5,
    tier.cooldownMinutes - (levelCfg.cooldownReductionMinutes || 0)
  );
  const cooldownMs = effectiveCooldownMin * 60 * 1000;

  if (lastBattleAtMs && nowMs - lastBattleAtMs < cooldownMs) {
    const remainingSec = Math.ceil((cooldownMs - (nowMs - lastBattleAtMs)) / 1000);
    return {
      allowed: false,
      reason: `Cooldown active. Wait ${remainingSec}s`,
      remainingSec,
    };
  }

  if (opponentBattlesLastHour >= config.sameOpponentMaxMatchesPerWindow) {
    return {
      allowed: false,
      reason: `Same-opponent hourly limit (${config.sameOpponentMaxMatchesPerWindow}) reached`,
    };
  }

  return {
    allowed: true,
    entryFee: tier.entryFee,
    effectiveCooldownMin,
  };
}

/**
 * 2. Calculate 1v1 Battle Payouts (75% Winner / 15% Loser / 5% Burn / 5% Reserve)
 * Uses integer rounding and assigns any rounding remainder to reserve
 */
export function calculateBattleSettlement(tierKey) {
  const tier = config.tiers[tierKey];
  if (!tier) {
    throw new Error(`Unknown tier: ${tierKey}`);
  }

  const totalPool = tier.entryFee * 2;
  const { winnerShare, loserShare, burnShare } = config.rewardSplit;

  const winnerPayout = Math.floor(totalPool * winnerShare);
  const loserPayout = Math.floor(totalPool * loserShare);
  const burnAmount = Math.floor(totalPool * burnShare);
  const reserveAmount = totalPool - (winnerPayout + loserPayout + burnAmount);

  return {
    tier: tier.name,
    entryFeePerPlayer: tier.entryFee,
    totalPool,
    winnerPayout,
    loserPayout,
    burnAmount,
    reserveAmount,
  };
}

/**
 * 3. Calculate Card Level Upgrade cost & burn amount
 */
export function calculateCardUpgrade(currentLevel) {
  const levelKey = String(currentLevel);
  const currentCfg = config.cardLevels[levelKey];

  if (!currentCfg) {
    return { canUpgrade: false, reason: "Invalid card level" };
  }

  if (currentCfg.upgradeCostToNext === null) {
    return { canUpgrade: false, reason: "Card is already at max level" };
  }

  const nextLevel = currentLevel + 1;
  const nextCfg = config.cardLevels[String(nextLevel)];
  const cost = currentCfg.upgradeCostToNext;
  const burnAmount = Math.floor(cost * (currentCfg.burnRatioOnUpgrade || 0));
  const treasuryOrPoolAmount = cost - burnAmount;

  return {
    canUpgrade: true,
    fromLevel: currentLevel,
    toLevel: nextLevel,
    cost,
    burnAmount,
    treasuryOrPoolAmount,
    newPowerMultiplier: nextCfg?.powerMultiplier ?? currentCfg.powerMultiplier,
  };
}
