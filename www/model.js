(function (global) {
  'use strict';

  const GAMES = {
    ssq: {
      id: 'ssq', name: '双色球', en: 'UNION LOTTO', mainName: '红球', specialName: '蓝球',
      mainMax: 33, mainCount: 6, specialMax: 16, specialCount: 1,
      mainZones: [11, 22, 33], specialZones: [5, 11, 16], drawDays: [0, 2, 4],
      drawTime: '21:15', headPrizeOdds: 17721088, sourceUrl: 'https://www.cwl.gov.cn/ygkj/ssq/kjgg/list.shtml'
    },
    dlt: {
      id: 'dlt', name: '超级大乐透', en: 'SUPER LOTTO', mainName: '前区', specialName: '后区',
      mainMax: 35, mainCount: 5, specialMax: 12, specialCount: 2,
      mainZones: [12, 24, 35], specialZones: [4, 8, 12], drawDays: [1, 3, 6],
      drawTime: '21:10', headPrizeOdds: 21425712, sourceUrl: 'https://m.lottery.gov.cn/mkjdlt/'
    }
  };

  const STRATEGIES = {
    balanced: { id: 'balanced', name: '多维均衡', description: '典型频率 + 历史结构', structureWeight: 0.58 },
    hot: { id: 'hot', name: '近期活跃', description: '衰减频率权重更高', structureWeight: 0.38 },
    cold: { id: 'cold', name: '冷号观察', description: '低频率与遗漏权重更高', structureWeight: 0.38 }
  };

  function pad(number) {
    return String(number).padStart(2, '0');
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  }

  function standardDeviation(values) {
    if (values.length < 2) return 1;
    const avg = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + Math.pow(value - avg, 2), 0) / (values.length - 1)) || 1;
  }

  function zoneIndex(number, boundaries) {
    if (number <= boundaries[0]) return 0;
    if (number <= boundaries[1]) return 1;
    return 2;
  }

  function sortedDraws(draws) {
    return draws.slice().sort((a, b) => a.date === b.date ? b.issue.localeCompare(a.issue) : b.date.localeCompare(a.date));
  }

  function buildNumberStats(draws, max, pickCount, key) {
    const theoreticalRate = pickCount / max;
    const expectedGap = 1 / theoreticalRate;
    const halfLife = 30;
    const weights = draws.map((_, index) => Math.pow(0.5, index / halfLife));
    const weightSum = weights.reduce((sum, value) => sum + value, 0);
    const weightSquareSum = weights.reduce((sum, value) => sum + value * value, 0);
    const effectiveN = weightSquareSum ? weightSum * weightSum / weightSquareSum : 1;
    const result = [];

    for (let number = 1; number <= max; number += 1) {
      let count = 0;
      let weightedCount = 0;
      let omission = draws.length;
      draws.forEach((draw, drawIndex) => {
        if (draw[key].includes(number)) {
          count += 1;
          weightedCount += weights[drawIndex];
          if (omission === draws.length && !draws.slice(0, drawIndex).some(item => item[key].includes(number))) {
            omission = drawIndex;
          }
        }
      });
      const recentRate = weightedCount / weightSum;
      const standardError = Math.sqrt(theoreticalRate * (1 - theoreticalRate) / Math.max(draws.length, 1));
      const recentStandardError = Math.sqrt(theoreticalRate * (1 - theoreticalRate) / Math.max(effectiveN, 1));
      result.push({
        number,
        count,
        rate: count / Math.max(draws.length, 1),
        theoreticalRate,
        omission,
        expectedGap,
        recentRate,
        z: standardError ? (count / draws.length - theoreticalRate) / standardError : 0,
        recentZ: recentStandardError ? (recentRate - theoreticalRate) / recentStandardError : 0
      });
    }
    return result;
  }

  function distributionStats(draws, config) {
    const sums = draws.map(draw => draw.main.reduce((sum, number) => sum + number, 0));
    const specialSums = draws.map(draw => draw.special.reduce((sum, number) => sum + number, 0));
    const oddCounts = draws.map(draw => draw.main.filter(number => number % 2).length);
    const consecutiveCounts = draws.map(draw => countConsecutive(draw.main));
    const repeatCounts = draws.slice(1).map((draw, index) => intersection(draw.main, draws[index].main).length);
    const zoneCoverage = draws.map(draw => new Set(draw.main.map(number => zoneIndex(number, config.mainZones))).size);
    return {
      mainSumMean: mean(sums), mainSumStd: standardDeviation(sums),
      specialSumMean: mean(specialSums), specialSumStd: standardDeviation(specialSums),
      oddMean: mean(oddCounts), consecutiveMean: mean(consecutiveCounts),
      repeatMean: mean(repeatCounts), zoneCoverageMean: mean(zoneCoverage)
    };
  }

  function analyze(draws, game, sampleSize) {
    const config = GAMES[game];
    if (!config) throw new Error('未知彩种');
    const sample = sortedDraws(draws).slice(0, Math.min(sampleSize || 100, draws.length));
    if (sample.length < 10) throw new Error('有效历史开奖不足 10 期，无法进行统计分析');
    const mainStats = buildNumberStats(sample, config.mainMax, config.mainCount, 'main');
    const specialStats = buildNumberStats(sample, config.specialMax, config.specialCount, 'special');
    return {
      game,
      sampleSize: sample.length,
      latestIssue: sample[0].issue,
      latestDate: sample[0].date,
      mainStats,
      specialStats,
      distribution: distributionStats(sample, config),
      hotMain: mainStats.slice().sort((a, b) => b.count - a.count || b.recentRate - a.recentRate || a.number - b.number),
      coldMain: mainStats.slice().sort((a, b) => a.count - b.count || a.recentRate - b.recentRate || a.number - b.number),
      hotSpecial: specialStats.slice().sort((a, b) => b.count - a.count || b.recentRate - a.recentRate || a.number - b.number)
    };
  }

  function signal(stat, strategy) {
    const long = clamp(stat.z / 2.5, -1.5, 1.5);
    const recent = clamp(stat.recentZ / 2.5, -1.5, 1.5);
    const omission = clamp((stat.omission - stat.expectedGap) / stat.expectedGap, -1, 3);
    if (strategy === 'hot') return 0.46 * long + 0.42 * recent - 0.04 * omission;
    if (strategy === 'cold') return -0.34 * long - 0.26 * recent + 0.28 * omission;
    return -0.26 * Math.abs(long) - 0.20 * Math.abs(recent) - 0.06 * Math.abs(omission);
  }

  function intersection(a, b) {
    const setB = new Set(b);
    return a.filter(number => setB.has(number));
  }

  function countConsecutive(numbers) {
    let count = 0;
    for (let index = 1; index < numbers.length; index += 1) {
      if (numbers[index] === numbers[index - 1] + 1) count += 1;
    }
    return count;
  }

  function getCombinationStats(combination, config, latestDraw) {
    const sum = combination.reduce((total, number) => total + number, 0);
    const odd = combination.filter(number => number % 2).length;
    const zones = [0, 0, 0];
    combination.forEach(number => { zones[zoneIndex(number, config.mainZones)] += 1; });
    return {
      sum,
      odd,
      even: combination.length - odd,
      oddText: odd + ':' + (combination.length - odd),
      zones,
      zoneText: zones.join(':'),
      span: combination[combination.length - 1] - combination[0],
      consecutive: countConsecutive(combination),
      repeat: latestDraw ? intersection(combination, latestDraw.main).length : 0,
      zoneCoverage: zones.filter(Boolean).length
    };
  }

  function mainStructureScore(combination, analysis, config, latestDraw) {
    const stats = getCombinationStats(combination, config, latestDraw);
    const distribution = analysis.distribution;
    const sumDistance = Math.abs(stats.sum - distribution.mainSumMean) / distribution.mainSumStd;
    return -0.30 * Math.min(sumDistance, 3)
      -0.13 * Math.abs(stats.odd - distribution.oddMean)
      -0.10 * Math.abs(stats.consecutive - distribution.consecutiveMean)
      -0.11 * Math.abs(stats.repeat - distribution.repeatMean)
      -0.12 * Math.abs(stats.zoneCoverage - distribution.zoneCoverageMean);
  }

  function enumerateCombinations(pool, pickCount, scoreCombination) {
    const results = [];
    const current = [];
    function visit(start) {
      if (current.length === pickCount) {
        results.push({ numbers: current.slice(), score: scoreCombination(current) });
        return;
      }
      const remaining = pickCount - current.length;
      for (let index = start; index <= pool.length - remaining; index += 1) {
        current.push(pool[index]);
        visit(index + 1);
        current.pop();
      }
    }
    visit(0);
    results.sort((a, b) => b.score - a.score || a.numbers.join(',').localeCompare(b.numbers.join(',')));
    return results;
  }

  function pickDiverse(candidates, count) {
    const selected = [];
    const shortlist = candidates.slice(0, Math.min(1800, candidates.length));
    while (selected.length < count && selected.length < shortlist.length) {
      let best = null;
      let bestAdjustedScore = -Infinity;
      shortlist.forEach(candidate => {
        if (selected.some(item => item.numbers.join(',') === candidate.numbers.join(','))) return;
        const overlapPenalty = selected.reduce((sum, item) => sum + intersection(item.numbers, candidate.numbers).length, 0) * 0.055;
        const adjusted = candidate.score - overlapPenalty;
        if (adjusted > bestAdjustedScore) {
          bestAdjustedScore = adjusted;
          best = candidate;
        }
      });
      if (!best) break;
      selected.push(best);
    }
    return selected;
  }

  function recommend(draws, game, options) {
    const config = GAMES[game];
    const settings = Object.assign({ strategy: 'balanced', sampleSize: 100, count: 3 }, options);
    const analysis = analyze(draws, game, settings.sampleSize);
    const strategy = STRATEGIES[settings.strategy] || STRATEGIES.balanced;
    const orderedDraws = sortedDraws(draws).slice(0, analysis.sampleSize);
    const latestDraw = orderedDraws[0];
    const scoredMain = analysis.mainStats.map(stat => ({ stat, score: signal(stat, settings.strategy) }));
    scoredMain.sort((a, b) => b.score - a.score || a.stat.number - b.stat.number);
    const poolSize = Math.min(config.mainMax, game === 'ssq' ? 21 : 19);
    const pool = scoredMain.slice(0, poolSize).map(item => item.stat.number);
    const scoreLookup = new Map(scoredMain.map(item => [item.stat.number, item.score]));

    const candidates = enumerateCombinations(pool, config.mainCount, combination => {
      const individualScore = mean(combination.map(number => scoreLookup.get(number)));
      const structureScore = mainStructureScore(combination, analysis, config, latestDraw);
      return individualScore * (1 - strategy.structureWeight) + structureScore * strategy.structureWeight;
    });
    const mainSelections = pickDiverse(candidates, settings.count);

    const scoredSpecial = analysis.specialStats.map(stat => ({ stat, score: signal(stat, settings.strategy) }));
    scoredSpecial.sort((a, b) => b.score - a.score || a.stat.number - b.stat.number);
    const specialPool = scoredSpecial.slice(0, Math.min(config.specialMax, 10)).map(item => item.stat.number);
    const specialScoreLookup = new Map(scoredSpecial.map(item => [item.stat.number, item.score]));
    const specialCandidates = enumerateCombinations(specialPool, config.specialCount, combination => {
      const sum = combination.reduce((total, number) => total + number, 0);
      const sumDistance = Math.abs(sum - analysis.distribution.specialSumMean) / analysis.distribution.specialSumStd;
      return mean(combination.map(number => specialScoreLookup.get(number))) - 0.08 * Math.min(sumDistance, 3);
    });
    const specialSelections = pickDiverse(specialCandidates, settings.count);

    return mainSelections.map((selection, index) => {
      const main = selection.numbers.slice().sort((a, b) => a - b);
      const special = (specialSelections[index] || specialSelections[0]).numbers.slice().sort((a, b) => a - b);
      const stats = getCombinationStats(main, config, latestDraw);
      return {
        id: [game, analysis.latestIssue, settings.strategy, analysis.sampleSize, main.join('-'), special.join('-')].join('_'),
        game,
        main,
        special,
        stats,
        score: selection.score,
        basis: {
          issue: analysis.latestIssue,
          date: analysis.latestDate,
          sampleSize: analysis.sampleSize,
          strategy: settings.strategy
        }
      };
    });
  }

  function nextDrawDate(game, fromDate) {
    const config = GAMES[game];
    const now = fromDate || new Date();
    for (let offset = 0; offset <= 7; offset += 1) {
      const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      const [hour, minute] = config.drawTime.split(':').map(Number);
      const drawMoment = new Date(candidate.getFullYear(), candidate.getMonth(), candidate.getDate(), hour, minute);
      if (config.drawDays.includes(candidate.getDay()) && drawMoment > now) return candidate;
    }
    return null;
  }

  global.LotteryModel = { GAMES, STRATEGIES, analyze, recommend, getCombinationStats, nextDrawDate, pad, mean };
})(window);
