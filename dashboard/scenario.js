(function () {
  'use strict';

  function calculate(input) {
    const { capital, fees, minutes, hourly, reward, lossPercent } = input;
    if ([capital, fees, minutes, hourly, reward, lossPercent].some(value => !Number.isFinite(value) || value < 0)
      || lossPercent > 100) return null;
    const timeCost = minutes / 60 * hourly;
    const capitalLoss = capital * (lossPercent / 100);
    const cost = fees + timeCost;
    const breakEven = cost + capitalLoss;
    if (![timeCost, capitalLoss, cost, breakEven].every(Number.isFinite)) return null;
    return {
      timeCost, capitalLoss,
      noReward: cost ? -cost : 0,
      noRewardStress: breakEven ? -breakEven : 0,
      rewardNet: reward - cost,
      stressNet: reward - breakEven,
      breakEven,
      breakEvenNoLoss: cost,
    };
  }

  window.RadarScenario = { calculate };
})();
