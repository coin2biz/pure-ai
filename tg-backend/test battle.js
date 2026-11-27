import {
  checkBattleEligibility,
  calculateBattleSettlement,
  calculateCardUpgrade,
} from "./battleLogic.js";

console.log("Eligibility:", checkBattleEligibility({
  tierKey: "starter_duel",
  cardLevel: 1,
  balance: 5000,
  battlesToday: 2,
  lastBattleAtMs: Date.now() - 20 * 60 * 1000,
  opponentBattlesLastHour: 0,
}));

console.log("Settlement:", calculateBattleSettlement("starter_duel"));
console.log("Upgrade Lv.1 -> Lv.2:", calculateCardUpgrade(1));
