import { solveOls } from "../usCpi/model";
import {
  asOfPreRelease, buildDataset, errorBand, errorStats, firstRelease, isCovid, pastChangesAsOf, runBacktest,
  type BacktestPoint, type NfpModelInputs, type RevisionLedger,
} from "./model";

export type AdpIndustryObservation = { month: string; asOf: string; manufacturing: number; pulse?: number };
export type HistoricalNfpConsensus = { month: string; asOf: string; value: number };

export function rollingCoverage(points: readonly BacktestPoint[], from: string) {
  let n = 0;
  let covered = 0;
  for (const point of points) {
    if (point.month < from || isCovid(point.month)) continue;
    const earlier = points.filter((p) => p.month < point.month && p.releaseAt <= point.asOf && !isCovid(p.month));
    if (earlier.length < 24) continue;
    const { lower, upper } = errorBand(earlier);
    n++;
    if (point.y >= point.forecast + lower && point.y <= point.forecast + upper) covered++;
  }
  return { n, rate: n ? covered / n : null };
}

export function evaluateNfpCandidates(
  inputs: NfpModelInputs,
  components: { privatePayrolls: RevisionLedger; government: RevisionLedger; manufacturing: RevisionLedger },
  adp: readonly AdpIndustryObservation[],
  consensus: readonly HistoricalNfpConsensus[] = [],
  from = "2016-01-01",
) {
  const dataset = buildDataset(inputs, asOfPreRelease);
  const benchmark = runBacktest(dataset, from).filter((p) => !isCovid(p.month));
  const sectorObservations = [...adp].sort((left, right) => right.asOf.localeCompare(left.asOf));
  const sectorRows = dataset.flatMap((row) => {
    const observed = sectorObservations.find((item) => item.month === row.month && item.asOf.slice(0, 10) <= row.asOf);
    const manufacturing = firstRelease(components.manufacturing, row.month);
    const privatePayrolls = firstRelease(components.privatePayrolls, row.month);
    const government = pastChangesAsOf(components.government, row.month, row.asOf, 6);
    const otherPrivate = pastChangesAsOf(components.privatePayrolls, row.month, row.asOf, 6);
    const priorManufacturing = pastChangesAsOf(components.manufacturing, row.month, row.asOf, 6);
    if (!observed || manufacturing?.at !== row.releaseAt || privatePayrolls?.at !== row.releaseAt
        || [government, otherPrivate, priorManufacturing].some((series) => series.length !== 6)) return [];
    const average = (series: number[]) => series.reduce((sum, v) => sum + v, 0) / series.length;
    return [{
      ...row,
      xIndustry: [1, observed.manufacturing, average(priorManufacturing)],
      pulse: observed.pulse,
      yIndustry: manufacturing.change,
      yOtherPrivate: privatePayrolls.change - manufacturing.change,
      xOtherPrivate: [1, average(otherPrivate) - average(priorManufacturing), row.x.icLvl],
      govtForecast: average(government),
    }];
  });

  const score = (predict: (p: BacktestPoint) => number | undefined) => {
    const pairs = benchmark.flatMap((p) => {
      const forecast = predict(p);
      return forecast != null && Number.isFinite(forecast) ? [{ ...p, candidate: forecast }] : [];
    });
    const y = pairs.map((p) => p.y);
    return {
      baseline: errorStats(pairs.map((p) => p.forecast), y),
      mean6: errorStats(pairs.map((p) => p.nfp6), y),
      candidate: errorStats(pairs.map((p) => p.candidate), y),
      coverage: rollingCoverage(pairs.map((p) => ({ ...p, forecast: p.candidate })), from),
    };
  };

  const sectorForecast = (p: BacktestPoint, withPulse: boolean) => {
    const current = sectorRows.find((row) => row.month === p.month);
    if (!current || (withPulse && current.pulse == null)) return;
    const train = sectorRows.filter((row) => row.month < p.month && row.releaseAt <= p.asOf && !isCovid(row.month)
      && (!withPulse || row.pulse != null)).slice(-96);
    if (train.length < 24) return;
    const industryInputs = (row: typeof current) => withPulse ? [...row.xIndustry, row.pulse!] : row.xIndustry;
    const industry = solveOls(train.map(industryInputs), train.map((row) => row.yIndustry));
    const other = solveOls(train.map((row) => row.xOtherPrivate), train.map((row) => row.yOtherPrivate));
    if (!industry || !other) return;
    return current.govtForecast
      + industry.reduce((sum, beta, i) => sum + beta * industryInputs(current)[i]!, 0)
      + other.reduce((sum, beta, i) => sum + beta * current.xOtherPrivate[i]!, 0);
  };

  const consensusByTime = [...consensus].sort((a, b) => b.asOf.localeCompare(a.asOf));
  const consensusPairs = benchmark.flatMap((point) => {
    const observation = consensusByTime.find((row) => row.month === point.month && row.asOf.slice(0, 10) <= point.asOf);
    return observation ? [{ ...point, consensus: observation.value }] : [];
  });
  const consensusActuals = consensusPairs.map((p) => p.y);

  return {
    baselineCoverage: rollingCoverage(runBacktest(dataset, "2004-01-01"), from),
    consensus: {
      model: errorStats(consensusPairs.map((p) => p.forecast), consensusActuals),
      market: errorStats(consensusPairs.map((p) => p.consensus), consensusActuals),
      mean6: errorStats(consensusPairs.map((p) => p.nfp6), consensusActuals),
    },
    shortTrend: score((p) => {
      const train = dataset.filter((row) => row.month < p.month && row.releaseAt <= p.asOf && !isCovid(row.month)).slice(-96);
      const regressors = ({ x, nfp6 }: Pick<BacktestPoint, "x" | "nfp6">) => [1, x.nfp12, x.icLvl, nfp6 - x.nfp12];
      const beta = solveOls(train.map(regressors), train.map((row) => row.y));
      return beta?.reduce((sum, weight, i) => sum + weight * regressors(p)[i]!, 0);
    }),
    industry: score((point) => sectorForecast(point, false)),
    industryWithPulse: score((point) => sectorForecast(point, true)),
  };
}
